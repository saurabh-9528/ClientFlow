import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "./prisma";

const BASE64URL_32_BYTES_REGEX = /^[A-Za-z0-9_-]{43}$/;

export const NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

export function isValidReviewTokenFormat(rawToken: string): boolean {
  if (!BASE64URL_32_BYTES_REGEX.test(rawToken)) {
    return false;
  }
  return Buffer.from(rawToken, "base64url").length === 32;
}

export function hashReviewToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export interface ClientDecisionView {
  decision: "changes_requested" | "approved";
  reviewerName: string;
  comment: string | null;
  decidedAt: Date;
}

export interface ClientVersionView {
  id: string;
  versionNumber: number;
  previewUrl: string;
  releaseNotes: string;
  submittedAt: Date;
  decision: ClientDecisionView | null;
}

export interface ClientHandoverSummary {
  approvedVersionId: string;
  recipientName: string;
  credentialsTransferredExternally: boolean;
  checklist: unknown;
  artifactLinks: unknown;
  handedOverAt: Date;
}

export interface ClientReviewPortalPayload {
  project: {
    title: string;
    clientName: string;
    status: string;
  };
  linkedVersion: ClientVersionView;
  priorVersions: ClientVersionView[];
  canSubmitDecision: boolean;
  handoverRecord: ClientHandoverSummary | null;
}

export type ReviewReadResult =
  | {
      ok: true;
      reviewLinkId: string;
      projectId: string;
      versionId: string;
      data: ClientReviewPortalPayload;
    }
  | {
      ok: false;
      status: 403 | 404 | 410;
      code: "LINK_REVOKED" | "REVIEW_LINK_NOT_FOUND" | "LINK_EXPIRED";
      message: string;
      reviewLinkId?: string;
      projectId?: string;
    };

export async function loadScopedReviewPortalData(
  rawToken: string,
  db: PrismaClient = defaultPrisma,
): Promise<ReviewReadResult> {
  if (!isValidReviewTokenFormat(rawToken)) {
    return {
      ok: false,
      status: 404,
      code: "REVIEW_LINK_NOT_FOUND",
      message: "Review link not found.",
    };
  }

  const tokenHash = hashReviewToken(rawToken);
  const link = await db.reviewLink.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      projectId: true,
      versionId: true,
      expiresAt: true,
      revokedAt: true,
      project: {
        select: {
          title: true,
          clientName: true,
          status: true,
          activeVersionId: true,
          handover: {
            select: {
              approvedVersionId: true,
              recipientName: true,
              credentialsTransferredExternally: true,
              checklistJson: true,
              artifactLinksJson: true,
              handedOverAt: true,
            },
          },
        },
      },
      version: {
        select: {
          id: true,
          versionNumber: true,
          previewUrl: true,
          releaseNotes: true,
          submittedAt: true,
          decision: {
            select: {
              decision: true,
              reviewerName: true,
              comment: true,
              decidedAt: true,
            },
          },
        },
      },
    },
  });

  if (!link) {
    return {
      ok: false,
      status: 404,
      code: "REVIEW_LINK_NOT_FOUND",
      message: "Review link not found.",
    };
  }

  if (link.revokedAt !== null) {
    return {
      ok: false,
      status: 403,
      code: "LINK_REVOKED",
      message: "This review link is no longer active.",
      reviewLinkId: link.id,
      projectId: link.projectId,
    };
  }

  if (Date.now() >= link.expiresAt.getTime()) {
    return {
      ok: false,
      status: 410,
      code: "LINK_EXPIRED",
      message: "This review link has expired.",
      reviewLinkId: link.id,
      projectId: link.projectId,
    };
  }

  const priorVersions = await db.websiteVersion.findMany({
    where: {
      projectId: link.projectId,
      versionNumber: { lte: link.version.versionNumber },
    },
    orderBy: { versionNumber: "asc" },
    select: {
      id: true,
      versionNumber: true,
      previewUrl: true,
      releaseNotes: true,
      submittedAt: true,
      decision: {
        select: {
          decision: true,
          reviewerName: true,
          comment: true,
          decidedAt: true,
        },
      },
    },
  });

  const canSubmitDecision =
    link.project.status === "in_review" &&
    link.project.activeVersionId === link.version.id &&
    link.version.decision === null;

  const handover = link.project.handover;
  const handoverRecord: ClientHandoverSummary | null =
    link.project.status === "handed_over" &&
    handover &&
    handover.approvedVersionId === link.version.id
      ? {
          approvedVersionId: handover.approvedVersionId,
          recipientName: handover.recipientName,
          credentialsTransferredExternally:
            handover.credentialsTransferredExternally,
          checklist: handover.checklistJson,
          artifactLinks: handover.artifactLinksJson,
          handedOverAt: handover.handedOverAt,
        }
      : null;

  return {
    ok: true,
    reviewLinkId: link.id,
    projectId: link.projectId,
    versionId: link.version.id,
    data: {
      project: {
        title: link.project.title,
        clientName: link.project.clientName,
        status: link.project.status,
      },
      linkedVersion: link.version,
      priorVersions,
      canSubmitDecision,
      handoverRecord,
    },
  };
}
