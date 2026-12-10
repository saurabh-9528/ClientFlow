import type { ProjectStatus } from "@/domain/workflow";
import { prisma } from "./prisma";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SerializedProjectDetail {
  project: {
    id: string;
    title: string;
    clientName: string;
    clientEmail: string | null;
    targetDomain: string | null;
    status: ProjectStatus;
    activeVersionId: string | null;
    approvedVersionId: string | null;
    createdAt: string;
    updatedAt: string;
  };
  versions: Array<{
    id: string;
    versionNumber: number;
    previewUrl: string;
    releaseNotes: string;
    submittedAt: string;
  }>;
  decisions: Array<{
    id: string;
    versionId: string;
    decision: "changes_requested" | "approved";
    reviewerName: string;
    comment: string | null;
    decidedAt: string;
  }>;
  reviewLinks: Array<{
    id: string;
    versionId: string;
    label: string | null;
    expiresAt: string;
    revokedAt: string | null;
    createdAt: string;
  }>;
  handoverRecord: {
    id: string;
    approvedVersionId: string;
    recipientName: string;
    recipientEmail: string | null;
    credentialsTransferredExternally: boolean;
    checklistJson: Array<{
      key: string;
      label: string;
      completed: boolean;
      note?: string;
    }>;
    artifactLinksJson: Array<{
      label: string;
      url: string;
    }>;
    handedOverAt: string;
  } | null;
}

export async function loadOwnerProjectDetail(
  projectId: string,
  ownerId: string,
): Promise<SerializedProjectDetail | null> {
  if (!UUID_REGEX.test(projectId)) {
    return null;
  }

  const record = await prisma.project.findFirst({
    where: {
      id: projectId,
      ownerId,
    },
    include: {
      versions: {
        orderBy: { versionNumber: "asc" },
        select: {
          id: true,
          versionNumber: true,
          previewUrl: true,
          releaseNotes: true,
          submittedAt: true,
        },
      },
      decisions: {
        orderBy: { decidedAt: "asc" },
        select: {
          id: true,
          versionId: true,
          decision: true,
          reviewerName: true,
          comment: true,
          decidedAt: true,
        },
      },
      reviewLinks: {
        where: { revokedAt: null },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          versionId: true,
          label: true,
          expiresAt: true,
          revokedAt: true,
          createdAt: true,
        },
      },
      handover: {
        select: {
          id: true,
          approvedVersionId: true,
          recipientName: true,
          recipientEmail: true,
          credentialsTransferredExternally: true,
          checklistJson: true,
          artifactLinksJson: true,
          handedOverAt: true,
        },
      },
    },
  });

  if (!record) {
    return null;
  }

  return {
    project: {
      id: record.id,
      title: record.title,
      clientName: record.clientName,
      clientEmail: record.clientEmail,
      targetDomain: record.targetDomain,
      status: record.status,
      activeVersionId: record.activeVersionId,
      approvedVersionId: record.approvedVersionId,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    },
    versions: record.versions.map((v) => ({
      ...v,
      submittedAt: v.submittedAt.toISOString(),
    })),
    decisions: record.decisions.map((d) => ({
      ...d,
      decidedAt: d.decidedAt.toISOString(),
    })),
    reviewLinks: record.reviewLinks.map((l) => ({
      ...l,
      expiresAt: l.expiresAt.toISOString(),
      revokedAt: l.revokedAt ? l.revokedAt.toISOString() : null,
      createdAt: l.createdAt.toISOString(),
    })),
    handoverRecord: record.handover
      ? {
          id: record.handover.id,
          approvedVersionId: record.handover.approvedVersionId,
          recipientName: record.handover.recipientName,
          recipientEmail: record.handover.recipientEmail,
          credentialsTransferredExternally:
            record.handover.credentialsTransferredExternally,
          checklistJson: Array.isArray(record.handover.checklistJson)
            ? (record.handover.checklistJson as Array<{
                key: string;
                label: string;
                completed: boolean;
                note?: string;
              }>)
            : [],
          artifactLinksJson: Array.isArray(record.handover.artifactLinksJson)
            ? (record.handover.artifactLinksJson as Array<{
                label: string;
                url: string;
              }>)
            : [],
          handedOverAt: record.handover.handedOverAt.toISOString(),
        }
      : null,
  };
}
