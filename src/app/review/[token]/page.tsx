import type { Metadata } from "next";
import { loadScopedReviewPortalData } from "@/lib/review-token";
import {
  ReviewPortalClient,
  type SerializedReviewPortalData,
} from "@/components/review/ReviewPortalClient";
import "./review-portal.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Client Review — ClientFlow",
  robots: {
    index: false,
    follow: false,
  },
};

function renderNeutralError(title: string, description: string) {
  return (
    <div className="cf-review-page">
      <header className="cf-review-header">
        <div className="cf-review-header-inner">
          <span className="cf-brand">ClientFlow</span>
        </div>
      </header>
      <main className="cf-review-main">
        <section className="cf-error-card" role="alert">
          <h1 className="cf-version-heading">{title}</h1>
          <p className="cf-muted" style={{ marginTop: "0.75rem" }}>
            {description}
          </p>
        </section>
      </main>
    </div>
  );
}

export default async function ClientReviewPage(props: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await props.params;
  const result = await loadScopedReviewPortalData(token);

  if (!result.ok) {
    if (result.status === 410) {
      return renderNeutralError(
        "Review Link Expired",
        "This review link has expired. Please request a new link from your agency.",
      );
    }
    if (result.status === 403) {
      return renderNeutralError(
        "Review Link Inactive",
        "This review link is no longer active.",
      );
    }
    return renderNeutralError(
      "Review Link Not Found",
      "This review link is invalid. Please contact your agency for a valid link.",
    );
  }

  const serialized: SerializedReviewPortalData = {
    project: result.data.project,
    linkedVersion: {
      ...result.data.linkedVersion,
      submittedAt: result.data.linkedVersion.submittedAt.toISOString(),
      decision: result.data.linkedVersion.decision
        ? {
            ...result.data.linkedVersion.decision,
            decidedAt:
              result.data.linkedVersion.decision.decidedAt.toISOString(),
          }
        : null,
    },
    priorVersions: result.data.priorVersions.map((ver) => ({
      ...ver,
      submittedAt: ver.submittedAt.toISOString(),
      decision: ver.decision
        ? {
            ...ver.decision,
            decidedAt: ver.decision.decidedAt.toISOString(),
          }
        : null,
    })),
    canSubmitDecision: result.data.canSubmitDecision,
    handoverRecord: result.data.handoverRecord
      ? {
          approvedVersionId: result.data.handoverRecord.approvedVersionId,
          recipientName: result.data.handoverRecord.recipientName,
          credentialsTransferredExternally:
            result.data.handoverRecord.credentialsTransferredExternally,
          checklist: Array.isArray(result.data.handoverRecord.checklist)
            ? (result.data.handoverRecord.checklist as Array<{
                key: string;
                label: string;
                completed: boolean;
                note?: string;
              }>)
            : [],
          artifactLinks: Array.isArray(
            result.data.handoverRecord.artifactLinks,
          )
            ? (result.data.handoverRecord.artifactLinks as Array<{
                label: string;
                url: string;
              }>)
            : [],
          handedOverAt: result.data.handoverRecord.handedOverAt.toISOString(),
        }
      : null,
  };

  return <ReviewPortalClient token={token} initialData={serialized} />;
}
