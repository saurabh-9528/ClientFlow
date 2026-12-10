import { NextResponse } from "next/server";
import type { DecisionType } from "@/domain/workflow";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { verifySameOrigin } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import {
  hashReviewToken,
  isValidReviewTokenFormat,
  NO_STORE_HEADERS,
} from "@/lib/review-token";

const MAX_REVIEWER_NAME_LENGTH = 120;
const MAX_COMMENT_LENGTH = 5000;

class ReviewDecisionHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ReviewDecisionHttpError";
    this.status = status;
    this.code = code;
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const requestId = createRequestId();
  const { token } = await context.params;

  if (!verifySameOrigin(request)) {
    logSanitizedEvent("warn", "review.decision.csrf_rejected", { requestId });
    return apiErrorResponse(
      403,
      "CSRF_REJECTED",
      "Cross-origin request rejected.",
      requestId,
      NO_STORE_HEADERS,
    );
  }

  if (!isValidReviewTokenFormat(token)) {
    logSanitizedEvent("warn", "review.decision.rejected", {
      requestId,
      status: 404,
      code: "REVIEW_LINK_NOT_FOUND",
    });
    return apiErrorResponse(
      404,
      "REVIEW_LINK_NOT_FOUND",
      "Review link not found.",
      requestId,
      NO_STORE_HEADERS,
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Content-Type must be application/json.",
      requestId,
      NO_STORE_HEADERS,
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
      NO_STORE_HEADERS,
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Request body must be a JSON object.",
      requestId,
      NO_STORE_HEADERS,
    );
  }

  const payload = body as Record<string, unknown>;
  if (
    payload.decision !== "changes_requested" &&
    payload.decision !== "approved"
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "decision must be either 'changes_requested' or 'approved'.",
      requestId,
      NO_STORE_HEADERS,
    );
  }
  const decision: DecisionType = payload.decision;

  if (
    typeof payload.reviewerName !== "string" ||
    payload.reviewerName.trim().length === 0 ||
    payload.reviewerName.trim().length > MAX_REVIEWER_NAME_LENGTH
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      `reviewerName is required and must be between 1 and ${MAX_REVIEWER_NAME_LENGTH} characters.`,
      requestId,
      NO_STORE_HEADERS,
    );
  }
  const reviewerName = payload.reviewerName.trim();

  let comment: string | null = null;
  if (payload.comment !== undefined && payload.comment !== null) {
    if (typeof payload.comment !== "string") {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "comment must be a string.",
        requestId,
        NO_STORE_HEADERS,
      );
    }
    const trimmedComment = payload.comment.trim();
    if (trimmedComment.length > MAX_COMMENT_LENGTH) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        `comment must be at most ${MAX_COMMENT_LENGTH} characters.`,
        requestId,
        NO_STORE_HEADERS,
      );
    }
    comment = trimmedComment.length > 0 ? trimmedComment : null;
  }

  if (decision === "changes_requested" && comment === null) {
    return apiErrorResponse(
      400,
      "MISSING_FEEDBACK",
      "Non-blank feedback is required when requesting changes.",
      requestId,
      NO_STORE_HEADERS,
    );
  }

  const tokenHash = hashReviewToken(token);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const linkMeta = await tx.reviewLink.findUnique({
        where: { tokenHash },
        select: { id: true, projectId: true },
      });

      if (!linkMeta) {
        throw new ReviewDecisionHttpError(
          404,
          "REVIEW_LINK_NOT_FOUND",
          "Review link not found.",
        );
      }

      // Lock Project first, then ReviewLink, matching DELETE /review-links/:linkId
      const lockedProjects = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          activeVersionId: string | null;
        }>
      >`
        SELECT
          id,
          status::text AS status,
          active_version_id::text AS "activeVersionId"
        FROM projects
        WHERE id = ${linkMeta.projectId}::uuid
        FOR UPDATE
      `;

      const lockedLinks = await tx.$queryRaw<
        Array<{
          id: string;
          projectId: string;
          versionId: string;
          expiresAt: Date;
          revokedAt: Date | null;
        }>
      >`
        SELECT
          id,
          project_id::text AS "projectId",
          version_id::text AS "versionId",
          expires_at AS "expiresAt",
          revoked_at AS "revokedAt"
        FROM review_links
        WHERE id = ${linkMeta.id}::uuid
        FOR UPDATE
      `;

      const project = lockedProjects[0];
      const link = lockedLinks[0];

      if (!project || !link) {
        throw new ReviewDecisionHttpError(
          404,
          "REVIEW_LINK_NOT_FOUND",
          "Review link not found.",
        );
      }

      if (link.revokedAt !== null) {
        throw new ReviewDecisionHttpError(
          403,
          "LINK_REVOKED",
          "This review link is no longer active.",
        );
      }

      if (Date.now() >= new Date(link.expiresAt).getTime()) {
        throw new ReviewDecisionHttpError(
          410,
          "LINK_EXPIRED",
          "This review link has expired.",
        );
      }

      if (project.status === "handed_over") {
        throw new ReviewDecisionHttpError(
          409,
          "ALREADY_HANDED_OVER",
          "Cannot submit decisions after the project has been handed over.",
        );
      }

      if (project.status !== "in_review") {
        throw new ReviewDecisionHttpError(
          409,
          "INVALID_STATE_TRANSITION",
          `Cannot submit a decision when project status is "${project.status}".`,
        );
      }

      if (project.activeVersionId !== link.versionId) {
        throw new ReviewDecisionHttpError(
          409,
          "STALE_VERSION",
          "Review link targets a stale version that is no longer active for review.",
        );
      }

      const existingDecision = await tx.reviewDecision.findUnique({
        where: { versionId: link.versionId },
        select: { id: true },
      });
      if (existingDecision) {
        throw new ReviewDecisionHttpError(
          409,
          "DUPLICATE_DECISION",
          "A decision has already been recorded for this version.",
        );
      }

      const createdDecision = await tx.reviewDecision.create({
        data: {
          projectId: link.projectId,
          versionId: link.versionId,
          reviewLinkId: link.id,
          decision,
          reviewerName,
          comment,
        },
        select: {
          id: true,
          versionId: true,
          decision: true,
          reviewerName: true,
          comment: true,
          decidedAt: true,
        },
      });

      const updatedProject = await tx.project.update({
        where: { id: link.projectId },
        data: {
          status: decision === "approved" ? "approved" : "changes_requested",
          ...(decision === "approved"
            ? { approvedVersionId: link.versionId }
            : {}),
        },
        select: {
          status: true,
          approvedVersionId: true,
        },
      });

      await tx.auditEvent.create({
        data: {
          projectId: link.projectId,
          versionId: link.versionId,
          actorType: "client_reviewer",
          actorIdentifier: reviewerName,
          eventType:
            decision === "approved"
              ? "decision.approved"
              : "decision.changes_requested",
          metadataJson: {
            decisionId: createdDecision.id,
            reviewLinkId: link.id,
            decision,
          },
        },
      });

      return {
        projectId: link.projectId,
        reviewLinkId: link.id,
        decision: createdDecision,
        project: updatedProject,
      };
    });

    logSanitizedEvent("info", "review.decision.succeeded", {
      requestId,
      reviewLinkId: result.reviewLinkId,
      projectId: result.projectId,
      versionId: result.decision.versionId,
      decisionId: result.decision.id,
      decision: result.decision.decision,
    });

    return NextResponse.json(
      {
        decision: result.decision,
        project: result.project,
      },
      {
        status: 201,
        headers: NO_STORE_HEADERS,
      },
    );
  } catch (err) {
    if (err instanceof ReviewDecisionHttpError) {
      logSanitizedEvent("warn", "review.decision.rejected", {
        requestId,
        status: err.status,
        code: err.code,
      });
      return apiErrorResponse(
        err.status,
        err.code,
        err.message,
        requestId,
        NO_STORE_HEADERS,
      );
    }

    logSanitizedEvent("error", "review.decision.error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to record review decision.",
      requestId,
      NO_STORE_HEADERS,
    );
  }
}
