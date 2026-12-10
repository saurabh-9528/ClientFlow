import { NextResponse } from "next/server";
import type { ProjectStatus } from "@/domain/workflow";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { isAgencyAuthError, requireAgencySession } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/csrf";
import { isValidEmail, normalizeEmail } from "@/lib/password";
import { prisma } from "@/lib/prisma";

const VALID_PROJECT_STATUSES: ReadonlySet<string> = new Set<ProjectStatus>([
  "draft",
  "in_review",
  "changes_requested",
  "approved",
  "handed_over",
]);

function validateOptionalTrimmedString(
  value: unknown,
  fieldName: string,
  maxLength: number,
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, message: `${fieldName} must be a string.` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      message: `${fieldName} must be at most ${maxLength} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

export async function POST(request: Request): Promise<NextResponse> {
  const requestId = createRequestId();

  let session;
  try {
    session = await requireAgencySession(request);
  } catch (err) {
    if (isAgencyAuthError(err)) {
      logSanitizedEvent("warn", "projects.create.unauthorized", { requestId });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "projects.create.auth_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to verify session.",
      requestId,
    );
  }

  if (!verifySameOrigin(request)) {
    logSanitizedEvent("warn", "projects.create.csrf_rejected", {
      requestId,
      userId: session.userId,
    });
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

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Request body must be a JSON object.",
      requestId,
    );
  }

  const payload = body as Record<string, unknown>;
  if (
    typeof payload.title !== "string" ||
    payload.title.trim().length === 0 ||
    payload.title.trim().length > 200
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "title is required and must be between 1 and 200 characters.",
      requestId,
    );
  }

  if (
    typeof payload.clientName !== "string" ||
    payload.clientName.trim().length === 0 ||
    payload.clientName.trim().length > 200
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "clientName is required and must be between 1 and 200 characters.",
      requestId,
    );
  }

  const emailCheck = validateOptionalTrimmedString(
    payload.clientEmail,
    "clientEmail",
    320,
  );
  if (!emailCheck.ok) {
    return apiErrorResponse(400, "INVALID_INPUT", emailCheck.message, requestId);
  }
  const normalizedClientEmail =
    emailCheck.value !== null ? normalizeEmail(emailCheck.value) : null;
  if (normalizedClientEmail !== null && !isValidEmail(normalizedClientEmail)) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "clientEmail must be a valid email address.",
      requestId,
    );
  }

  const domainCheck = validateOptionalTrimmedString(
    payload.targetDomain,
    "targetDomain",
    253,
  );
  if (!domainCheck.ok) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      domainCheck.message,
      requestId,
    );
  }
  if (domainCheck.value !== null && /\s/.test(domainCheck.value)) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "targetDomain must not contain whitespace.",
      requestId,
    );
  }

  const title = payload.title.trim();
  const clientName = payload.clientName.trim();

  try {
    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          ownerId: session.userId,
          title,
          clientName,
          clientEmail: normalizedClientEmail,
          targetDomain: domainCheck.value,
          status: "draft",
        },
      });

      await tx.auditEvent.create({
        data: {
          projectId: created.id,
          actorType: "agency_owner",
          actorIdentifier: session.userId,
          eventType: "project.created",
          metadataJson: {
            title: created.title,
            clientName: created.clientName,
          },
        },
      });

      return created;
    });

    logSanitizedEvent("info", "projects.create.succeeded", {
      requestId,
      userId: session.userId,
      projectId: project.id,
    });

    return NextResponse.json({ project }, { status: 201 });
  } catch (err) {
    logSanitizedEvent("error", "projects.create.error", {
      requestId,
      userId: session.userId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to create project.",
      requestId,
    );
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  const requestId = createRequestId();

  let session;
  try {
    session = await requireAgencySession(request);
  } catch (err) {
    if (isAgencyAuthError(err)) {
      logSanitizedEvent("warn", "projects.list.unauthorized", { requestId });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "projects.list.auth_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to verify session.",
      requestId,
    );
  }

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  let statusFilter: ProjectStatus | undefined;
  if (statusParam !== null && statusParam.length > 0) {
    if (!VALID_PROJECT_STATUSES.has(statusParam)) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "Invalid status filter.",
        requestId,
      );
    }
    statusFilter = statusParam as ProjectStatus;
  }

  try {
    const rows = await prisma.project.findMany({
      where: {
        ownerId: session.userId,
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          select: { versionNumber: true },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    const projects = rows.map(({ versions, ...project }) => ({
      ...project,
      latestVersionNumber: versions[0]?.versionNumber ?? null,
    }));

    return NextResponse.json({ projects }, { status: 200 });
  } catch (err) {
    logSanitizedEvent("error", "projects.list.error", {
      requestId,
      userId: session.userId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to list projects.",
      requestId,
    );
  }
}
