import { NextResponse } from "next/server";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { createAgencySession, setSessionCookie } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/csrf";
import { isValidEmail, normalizeEmail, verifyPassword } from "@/lib/password";
import { prisma } from "@/lib/prisma";
import {
  completeFailedLoginAttempt,
  completeSuccessfulLoginAttempt,
  extractClientIp,
  LoginRateLimiterError,
  releaseLoginAttemptReservation,
  reserveLoginAttempt,
} from "@/lib/rate-limit";

const DUMMY_SCRYPT_HASH =
  "scrypt$16384$8$1$00000000000000000000000000000000$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";

export async function POST(request: Request): Promise<NextResponse> {
  const requestId = createRequestId();

  if (!verifySameOrigin(request)) {
    logSanitizedEvent("warn", "auth.login.csrf_rejected", { requestId });
    return apiErrorResponse(
      403,
      "CSRF_REJECTED",
      "Cross-origin request rejected.",
      requestId,
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Content-Type must be application/json.",
      requestId,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Request body must be valid JSON.",
      requestId,
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    typeof (body as Record<string, unknown>).email !== "string" ||
    typeof (body as Record<string, unknown>).password !== "string"
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Email and password are required.",
      requestId,
    );
  }

  const rawEmail = (body as Record<string, string>).email;
  const password = (body as Record<string, string>).password;
  const normalizedEmail = normalizeEmail(rawEmail);

  if (!isValidEmail(normalizedEmail) || password.length === 0) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "A valid email and non-empty password are required.",
      requestId,
    );
  }

  const ip = extractClientIp(request);
  let reservation;
  try {
    reservation = await reserveLoginAttempt(ip, normalizedEmail);
  } catch (err) {
    if (err instanceof LoginRateLimiterError) {
      logSanitizedEvent("error", "auth.login.rate_limiter_unavailable", {
        requestId,
      });
      return apiErrorResponse(
        503,
        "RATE_LIMITER_UNAVAILABLE",
        "Authentication service is temporarily unavailable. Please try again later.",
        requestId,
      );
    }
    throw err;
  }

  if (!reservation.allowed) {
    logSanitizedEvent("warn", "auth.login.rate_limited", {
      requestId,
      retryAfterSeconds: reservation.retryAfterSeconds,
    });
    return apiErrorResponse(
      429,
      "RATE_LIMITED",
      "Too many login attempts. Please try again later.",
      requestId,
      { "Retry-After": String(reservation.retryAfterSeconds) },
    );
  }

  try {
    const user = await prisma.agencyUser.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        email: true,
        name: true,
        passwordHash: true,
      },
    });

    const hashToVerify = user?.passwordHash ?? DUMMY_SCRYPT_HASH;
    const passwordMatches = await verifyPassword(password, hashToVerify);

    if (!user || !user.passwordHash || !passwordMatches) {
      await completeFailedLoginAttempt(reservation.attemptGroupId);
      logSanitizedEvent("warn", "auth.login.failed", {
        requestId,
        reason: "invalid_credentials",
      });
      return apiErrorResponse(
        401,
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
        requestId,
      );
    }

    await completeSuccessfulLoginAttempt(
      reservation.attemptGroupId,
      normalizedEmail,
      reservation.reservedAt,
    );
    const { rawToken, expiresAt } = await createAgencySession(user.id);

    logSanitizedEvent("info", "auth.login.succeeded", {
      requestId,
      userId: user.id,
    });

    const response = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
        },
      },
      { status: 200 },
    );
    setSessionCookie(response, rawToken, expiresAt);
    return response;
  } catch (err) {
    if (err instanceof LoginRateLimiterError) {
      logSanitizedEvent("error", "auth.login.rate_limiter_unavailable", {
        requestId,
      });
      return apiErrorResponse(
        503,
        "RATE_LIMITER_UNAVAILABLE",
        "Authentication service is temporarily unavailable. Please try again later.",
        requestId,
      );
    }
    await releaseLoginAttemptReservation(reservation.attemptGroupId);
    logSanitizedEvent("error", "auth.login.error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to process login request.",
      requestId,
    );
  }
}
