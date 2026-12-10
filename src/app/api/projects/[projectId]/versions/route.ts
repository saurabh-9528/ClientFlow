import { NextResponse } from "next/server";
import { isValidHttpUrl } from "@/domain/workflow";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { isAgencyAuthError, requireAgencySession } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PREVIEW_URL_LENGTH = 2048;
const MAX_RELEASE_NOTES_LENGTH = 10000;

class ProjectNotFoundError extends Error {
  constructor() {
    super("Project not found.");
    this.name = "ProjectNotFoundError";
  }
}

class VersionConflictError extends Error {
  constructor(status: string) {
    super(`Cannot submit a version when project status is "${status}".`);
    this.name = "VersionConflictError";
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<NextResponse> {
  const requestId = createRequestId();

  let session;
  try {
    session = await requireAgencySession(request);
  } catch (err) {
    if (isAgencyAuthError(err)) {
      logSanitizedEvent("warn", "versions.submit.unauthorized", { requestId });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "versions.submit.auth_error", {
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
    logSanitizedEvent("warn", "versions.submit.csrf_rejected", {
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

  const { projectId } = await context.params;
  if (!UUID_REGEX.test(projectId)) {
    logSanitizedEvent("warn", "versions.submit.not_found", {
      requestId,
      userId: session.userId,
      reason: "invalid_id",
    });
    return apiErrorResponse(
      404,
      "PROJECT_NOT_FOUND",
      "Project not found.",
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
  if (typeof payload.previewUrl !== "string") {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "previewUrl is required and must be a string.",
      requestId,
    );
  }

  const previewUrl = payload.previewUrl.trim();
  if (
    previewUrl.length === 0 ||
    previewUrl.length > MAX_PREVIEW_URL_LENGTH ||
    !isValidHttpUrl(previewUrl)
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "previewUrl must be a valid absolute http:// or https:// URL without embedded credentials.",
      requestId,
    );
  }

  let releaseNotes = "";
  if (payload.releaseNotes !== undefined && payload.releaseNotes !== null) {
    if (typeof payload.releaseNotes !== "string") {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "releaseNotes must be a string.",
        requestId,
      );
    }
    releaseNotes = payload.releaseNotes.trim();
    if (releaseNotes.length > MAX_RELEASE_NOTES_LENGTH) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        `releaseNotes must be at most ${MAX_RELEASE_NOTES_LENGTH} characters.`,
        requestId,
      );
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockedProjects = await tx.$queryRaw<
        Array<{ id: string; status: string }>
      >`
        SELECT id, status::text AS status
        FROM projects
        WHERE id = ${projectId}::uuid AND owner_id = ${session.userId}::uuid
        FOR UPDATE
      `;

      if (lockedProjects.length === 0) {
        throw new ProjectNotFoundError();
      }

      const currentStatus = lockedProjects[0].status;
      if (currentStatus !== "draft" && currentStatus !== "changes_requested") {
        throw new VersionConflictError(currentStatus);
      }

      const agg = await tx.websiteVersion.aggregate({
        where: { projectId },
        _max: { versionNumber: true },
      });
      const nextVersionNumber = (agg._max.versionNumber ?? 0) + 1;

      const version = await tx.websiteVersion.create({
        data: {
          projectId,
          versionNumber: nextVersionNumber,
          previewUrl,
          releaseNotes,
          submittedById: session.userId,
        },
      });

      const project = await tx.project.update({
        where: { id: projectId },
        data: {
          status: "in_review",
          activeVersionId: version.id,
        },
      });

      await tx.auditEvent.create({
        data: {
          projectId,
          versionId: version.id,
          actorType: "agency_owner",
          actorIdentifier: session.userId,
          eventType: "version.submitted",
          metadataJson: {
            versionNumber: version.versionNumber,
            previewUrl: version.previewUrl,
          },
        },
      });

      return { version, project };
    });

    logSanitizedEvent("info", "versions.submit.succeeded", {
      requestId,
      userId: session.userId,
      projectId,
      versionId: result.version.id,
      versionNumber: result.version.versionNumber,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof ProjectNotFoundError) {
      logSanitizedEvent("warn", "versions.submit.not_found", {
        requestId,
        userId: session.userId,
      });
      return apiErrorResponse(
        404,
        "PROJECT_NOT_FOUND",
        "Project not found.",
        requestId,
      );
    }

    if (err instanceof VersionConflictError) {
      logSanitizedEvent("warn", "versions.submit.conflict", {
        requestId,
        userId: session.userId,
        projectId,
      });
      return apiErrorResponse(
        409,
        "INVALID_STATE_TRANSITION",
        err.message,
        requestId,
      );
    }

    logSanitizedEvent("error", "versions.submit.error", {
      requestId,
      userId: session.userId,
      projectId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to submit website version.",
      requestId,
    );
  }
}
