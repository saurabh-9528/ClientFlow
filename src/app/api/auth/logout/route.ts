import { NextResponse } from "next/server";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import {
  clearSessionCookie,
  parseCookieValue,
  revokeAgencySessionByToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { verifySameOrigin } from "@/lib/csrf";

export async function POST(request: Request): Promise<NextResponse> {
  const requestId = createRequestId();

  if (!verifySameOrigin(request)) {
    logSanitizedEvent("warn", "auth.logout.csrf_rejected", { requestId });
    return apiErrorResponse(
      403,
      "CSRF_REJECTED",
      "Cross-origin request rejected.",
      requestId,
    );
  }

  try {
    const rawToken = parseCookieValue(
      request.headers.get("cookie"),
      SESSION_COOKIE_NAME,
    );
    const revoked = await revokeAgencySessionByToken(rawToken);

    logSanitizedEvent("info", "auth.logout.completed", {
      requestId,
      revoked,
    });

    const response = NextResponse.json({ ok: true }, { status: 200 });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    logSanitizedEvent("error", "auth.logout.error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to process logout request.",
      requestId,
    );
  }
}
