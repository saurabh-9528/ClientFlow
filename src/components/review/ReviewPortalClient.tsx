"use client";

import { useState } from "react";
import type { ClientReviewPortalPayload } from "@/lib/review-token";

interface SerializedDecision {
  decision: "changes_requested" | "approved";
  reviewerName: string;
  comment: string | null;
  decidedAt: string;
}

interface SerializedVersion {
  id: string;
  versionNumber: number;
  previewUrl: string;
  releaseNotes: string;
  submittedAt: string;
  decision: SerializedDecision | null;
}

interface SerializedHandover {
  approvedVersionId: string;
  recipientName: string;
  credentialsTransferredExternally: boolean;
  checklist: Array<{
    key: string;
    label: string;
    completed: boolean;
    note?: string;
  }>;
  artifactLinks: Array<{ label: string; url: string }>;
  handedOverAt: string;
}

export interface SerializedReviewPortalData {
  project: ClientReviewPortalPayload["project"];
  linkedVersion: SerializedVersion;
  priorVersions: SerializedVersion[];
  canSubmitDecision: boolean;
  handoverRecord: SerializedHandover | null;
}

interface ReviewPortalClientProps {
  token: string;
  initialData: SerializedReviewPortalData;
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case "in_review":
      return "In Review";
    case "changes_requested":
      return "Changes Requested";
    case "approved":
      return "Approved";
    case "handed_over":
      return "Handed Over";
    default:
      return "Draft";
  }
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

export function ReviewPortalClient({
  token,
  initialData,
}: ReviewPortalClientProps) {
  const [data, setData] = useState<SerializedReviewPortalData>(initialData);
  const [reviewerName, setReviewerName] = useState("");
  const [comment, setComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function refreshReviewData(): Promise<void> {
    const res = await fetch(`/api/review/${encodeURIComponent(token)}`, {
      method: "GET",
      cache: "no-store",
    });
    if (res.ok) {
      const fresh = (await res.json()) as SerializedReviewPortalData;
      setData(fresh);
    }
  }

  async function handleSubmit(decision: "changes_requested" | "approved") {
    if (isSubmitting || !data.canSubmitDecision) {
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);

    const trimmedName = reviewerName.trim();
    const trimmedComment = comment.trim();

    if (trimmedName.length === 0) {
      setErrorMessage("Please enter your name before submitting.");
      return;
    }

    if (decision === "changes_requested" && trimmedComment.length === 0) {
      setErrorMessage(
        "Please enter specific feedback when requesting changes.",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(
        `/api/review/${encodeURIComponent(token)}/decisions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          cache: "no-store",
          body: JSON.stringify({
            decision,
            reviewerName: trimmedName,
            comment: trimmedComment.length > 0 ? trimmedComment : undefined,
          }),
        },
      );

      if (res.status === 201) {
        await refreshReviewData();
        setComment("");
        setStatusMessage(
          decision === "approved"
            ? `Version v${data.linkedVersion.versionNumber} has been approved.`
            : `Change request submitted for Version v${data.linkedVersion.versionNumber}.`,
        );
        return;
      }

      const errBody = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string };
      } | null;
      const errMsg =
        errBody?.error?.message ?? "Unable to submit your decision.";

      if (res.status === 409) {
        await refreshReviewData();
        setErrorMessage(
          `${errMsg} The latest read-only state has been loaded.`,
        );
        return;
      }

      setErrorMessage(errMsg);
    } catch {
      setErrorMessage("Network error while submitting your decision.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const badgeClass = `cf-badge cf-badge-${data.project.status}`;
  const orderedHistory = [...data.priorVersions].sort(
    (a, b) => b.versionNumber - a.versionNumber,
  );

  return (
    <div className="cf-review-page">
      <header className="cf-review-header">
        <div className="cf-review-header-inner">
          <span className="cf-brand">ClientFlow</span>
          <div className="cf-project-meta">
            <h1 className="cf-project-title">{data.project.title}</h1>
            <span className="cf-client-name">
              Client: {data.project.clientName}
            </span>
            <span className={badgeClass}>
              {formatStatusLabel(data.project.status)}
            </span>
          </div>
        </div>
      </header>

      <main className="cf-review-main">
        <div className="cf-review-grid">
          <section aria-labelledby="active-version-heading">
            <div className="cf-card">
              <div className="cf-version-header">
                <div>
                  <h2
                    id="active-version-heading"
                    className="cf-version-heading"
                  >
                    Version v{data.linkedVersion.versionNumber}
                  </h2>
                  <p className="cf-muted">
                    Submitted {formatDate(data.linkedVersion.submittedAt)}
                  </p>
                </div>
                <a
                  href={data.linkedVersion.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="cf-preview-btn"
                >
                  Open Live Preview
                </a>
              </div>

              <div>
                <h3 className="cf-section-title">Release Notes</h3>
                <div className="cf-release-notes">
                  {data.linkedVersion.releaseNotes.trim().length > 0
                    ? data.linkedVersion.releaseNotes
                    : "No release notes provided for this version."}
                </div>
              </div>
            </div>

            <div className="cf-card" aria-labelledby="decision-section-heading">
              <h2 id="decision-section-heading" className="cf-section-title">
                {data.canSubmitDecision ? "Submit Your Decision" : "Review Status (Read-Only)"}
              </h2>

              {statusMessage && (
                <div className="cf-banner cf-banner-success" role="status">
                  {statusMessage}
                </div>
              )}

              {errorMessage && (
                <div className="cf-banner cf-banner-error" role="alert">
                  {errorMessage}
                </div>
              )}

              {data.canSubmitDecision ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                  }}
                  noValidate
                >
                  <div className="cf-field">
                    <label htmlFor="reviewer-name" className="cf-label">
                      Your Name
                    </label>
                    <input
                      id="reviewer-name"
                      name="reviewerName"
                      type="text"
                      className="cf-input"
                      value={reviewerName}
                      onChange={(e) => setReviewerName(e.target.value)}
                      disabled={isSubmitting}
                      required
                      maxLength={120}
                      placeholder="e.g., Jane Doe"
                    />
                  </div>

                  <div className="cf-field">
                    <label htmlFor="review-comment" className="cf-label">
                      Feedback / Notes (required when requesting changes)
                    </label>
                    <textarea
                      id="review-comment"
                      name="comment"
                      className="cf-textarea"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      disabled={isSubmitting}
                      maxLength={5000}
                      placeholder="Share specific feedback or an optional approval note..."
                    />
                  </div>

                  <div className="cf-actions">
                    <button
                      type="button"
                      className="cf-btn cf-btn-secondary"
                      disabled={isSubmitting}
                      onClick={() => handleSubmit("changes_requested")}
                    >
                      {isSubmitting ? "Submitting..." : "Request Changes"}
                    </button>
                    <button
                      type="button"
                      className="cf-btn cf-btn-primary"
                      disabled={isSubmitting}
                      onClick={() => handleSubmit("approved")}
                    >
                      {isSubmitting
                        ? "Submitting..."
                        : `Approve Version v${data.linkedVersion.versionNumber}`}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="cf-banner cf-banner-info">
                  {data.linkedVersion.decision
                    ? `Version v${data.linkedVersion.versionNumber} was marked "${formatStatusLabel(data.linkedVersion.decision.decision)}" by ${data.linkedVersion.decision.reviewerName} on ${formatDate(data.linkedVersion.decision.decidedAt)}.`
                    : `This review link for Version v${data.linkedVersion.versionNumber} is read-only because the project is currently "${formatStatusLabel(data.project.status)}".`}
                </div>
              )}
            </div>

            {data.handoverRecord && (
              <div className="cf-card" aria-labelledby="handover-summary-heading">
                <h2 id="handover-summary-heading" className="cf-section-title">
                  Final Handover Summary
                </h2>
                <p className="cf-muted">
                  Handed over to {data.handoverRecord.recipientName} on{" "}
                  {formatDate(data.handoverRecord.handedOverAt)}.
                </p>
              </div>
            )}
          </section>

          <aside className="cf-card" aria-labelledby="timeline-heading">
            <h2 id="timeline-heading" className="cf-section-title">
              Version &amp; Decision History
            </h2>
            {orderedHistory.length === 0 ? (
              <p className="cf-muted">No version history available.</p>
            ) : (
              <ol className="cf-timeline">
                {orderedHistory.map((ver) => (
                  <li key={ver.id} className="cf-timeline-item">
                    <div className="cf-timeline-top">
                      <strong>Version v{ver.versionNumber}</strong>
                      <span
                        className={`cf-badge ${
                          ver.decision
                            ? `cf-badge-${ver.decision.decision}`
                            : "cf-badge-in_review"
                        }`}
                      >
                        {ver.decision
                          ? formatStatusLabel(ver.decision.decision)
                          : "Awaiting Review"}
                      </span>
                    </div>
                    <p className="cf-muted">
                      Submitted {formatDate(ver.submittedAt)}
                    </p>
                    {ver.decision && (
                      <div className="cf-timeline-comment">
                        <div>
                          <strong>{ver.decision.reviewerName}</strong> —{" "}
                          {formatDate(ver.decision.decidedAt)}
                        </div>
                        {ver.decision.comment && (
                          <p style={{ margin: "0.375rem 0 0 0" }}>
                            {ver.decision.comment}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
