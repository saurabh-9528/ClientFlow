import { NextResponse } from "next/server";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { isAgencyAuthError, requireAgencySession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<NextResponse> {
  const requestId = createRequestId();

  let session;
  try {
    session = await requireAgencySession(request);
  } catch (err) {
    if (isAgencyAuthError(err)) {
      logSanitizedEvent("warn", "projects.detail.unauthorized", { requestId });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "projects.detail.auth_error", {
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

  const { projectId } = await context.params;
  if (!UUID_REGEX.test(projectId)) {
    logSanitizedEvent("warn", "projects.detail.not_found", {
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

  try {
    const record = await prisma.project.findFirst({
      where: {
        id: projectId,
        ownerId: session.userId,
      },
      include: {
        versions: {
          orderBy: { versionNumber: "asc" },
        },
        decisions: {
          orderBy: { decidedAt: "asc" },
        },
        reviewLinks: {
          where: { revokedAt: null },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            projectId: true,
            versionId: true,
            label: true,
            expiresAt: true,
            revokedAt: true,
            createdById: true,
            createdAt: true,
          },
        },
        handover: true,
        auditEvents: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!record) {
      logSanitizedEvent("warn", "projects.detail.not_found", {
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

    const {
      versions,
      decisions,
      reviewLinks,
      handover,
      auditEvents,
      ...project
    } = record;

    return NextResponse.json(
      {
        project,
        versions,
        decisions,
        reviewLinks,
        handoverRecord: handover,
        auditEvents,
      },
      { status: 200 },
    );
  } catch (err) {
    logSanitizedEvent("error", "projects.detail.error", {
      requestId,
      userId: session.userId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to retrieve project.",
      requestId,
    );
  }
}
