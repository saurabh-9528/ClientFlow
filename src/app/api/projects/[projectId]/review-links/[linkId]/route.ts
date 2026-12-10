import { NextResponse } from "next/server";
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

class ProjectNotFoundError extends Error {
  constructor() {
    super("Project not found.");
    this.name = "ProjectNotFoundError";
  }
}

class ReviewLinkNotFoundError extends Error {
  constructor() {
    super("Review link not found.");
    this.name = "ReviewLinkNotFoundError";
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ projectId: string; linkId: string }> },
): Promise<NextResponse> {
  const requestId = createRequestId();

  let session;
  try {
    session = await requireAgencySession(request);
  } catch (err) {
    if (isAgencyAuthError(err)) {
      logSanitizedEvent("warn", "review_links.revoke.unauthorized", {
        requestId,
      });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "review_links.revoke.auth_error", {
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
    logSanitizedEvent("warn", "review_links.revoke.csrf_rejected", {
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

  const { projectId, linkId } = await context.params;
  if (!UUID_REGEX.test(projectId)) {
    return apiErrorResponse(
      404,
      "PROJECT_NOT_FOUND",
      "Project not found.",
      requestId,
    );
  }
  if (!UUID_REGEX.test(linkId)) {
    return apiErrorResponse(
      404,
      "REVIEW_LINK_NOT_FOUND",
      "Review link not found.",
      requestId,
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockedProjects = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM projects
        WHERE id = ${projectId}::uuid AND owner_id = ${session.userId}::uuid
        FOR UPDATE
      `;

      if (lockedProjects.length === 0) {
        throw new ProjectNotFoundError();
      }

      const existing = await tx.reviewLink.findFirst({
        where: { id: linkId, projectId },
        select: { id: true, versionId: true, revokedAt: true },
      });

      if (!existing) {
        throw new ReviewLinkNotFoundError();
      }

      if (existing.revokedAt !== null) {
        return { revokedAt: existing.revokedAt, alreadyRevoked: true };
      }

      const updated = await tx.reviewLink.update({
        where: { id: linkId },
        data: { revokedAt: new Date() },
        select: { id: true, revokedAt: true },
      });

      await tx.auditEvent.create({
        data: {
          projectId,
          versionId: existing.versionId,
          actorType: "agency_owner",
          actorIdentifier: session.userId,
          eventType: "review_link.revoked",
          metadataJson: {
            reviewLinkId: existing.id,
          },
        },
      });

      return { revokedAt: updated.revokedAt!, alreadyRevoked: false };
    });

    logSanitizedEvent("info", "review_links.revoke.succeeded", {
      requestId,
      userId: session.userId,
      projectId,
      linkId,
      alreadyRevoked: result.alreadyRevoked,
    });

    return NextResponse.json(
      { revokedAt: result.revokedAt },
      { status: 200 },
    );
  } catch (err) {
    if (err instanceof ProjectNotFoundError) {
      return apiErrorResponse(
        404,
        "PROJECT_NOT_FOUND",
        "Project not found.",
        requestId,
      );
    }
    if (err instanceof ReviewLinkNotFoundError) {
      return apiErrorResponse(
        404,
        "REVIEW_LINK_NOT_FOUND",
        "Review link not found.",
        requestId,
      );
    }

    logSanitizedEvent("error", "review_links.revoke.error", {
      requestId,
      userId: session.userId,
      projectId,
      linkId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to revoke review link.",
      requestId,
    );
  }
}
