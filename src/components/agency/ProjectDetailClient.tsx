"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProjectStatus } from "@/domain/workflow";
import type { SerializedProjectDetail } from "@/lib/agency-project-data";

interface ProjectDetailClientProps {
  userName: string;
  initialDetail: SerializedProjectDetail;
}

function formatStatusLabel(status: ProjectStatus | string): string {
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

export function ProjectDetailClient({
  userName,
  initialDetail,
}: ProjectDetailClientProps) {
  const router = useRouter();
  const [detail, setDetail] = useState<SerializedProjectDetail>(initialDetail);

  const [previewUrl, setPreviewUrl] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("");
  const [isSubmittingVersion, setIsSubmittingVersion] = useState(false);

  const [linkLabel, setLinkLabel] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("14");
  const [isIssuingLink, setIsIssuingLink] = useState(false);
  const [issuedLink, setIssuedLink] = useState<{
    id: string;
    reviewUrl: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [revokingLinkId, setRevokingLinkId] = useState<string | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const { project, versions, decisions, reviewLinks } = detail;
  const canSubmitVersion =
    project.status === "draft" || project.status === "changes_requested";
  const canIssueLink =
    project.status === "in_review" && project.activeVersionId !== null;
  const activeVersion = versions.find((v) => v.id === project.activeVersionId);

  async function refreshProjectDetail(): Promise<void> {
    const res = await fetch(`/api/projects/${project.id}`, {
      method: "GET",
      cache: "no-store",
    });
    if (res.status === 401) {
      router.push("/login");
      router.refresh();
      return;
    }
    if (res.ok) {
      const fresh = (await res.json()) as SerializedProjectDetail;
      setDetail(fresh);
    }
  }

  async function handleSubmitVersion(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isSubmittingVersion || !canSubmitVersion) return;

    setErrorMessage(null);
    setStatusMessage(null);

    const trimmedUrl = previewUrl.trim();
    if (!trimmedUrl) {
      setErrorMessage("Preview URL is required.");
      return;
    }

    setIsSubmittingVersion(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          previewUrl: trimmedUrl,
          releaseNotes: releaseNotes.trim(),
        }),
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      if (res.status !== 201) {
        const err = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setErrorMessage(err?.error?.message ?? "Unable to submit version.");
        if (res.status === 409) {
          await refreshProjectDetail();
        }
        return;
      }

      const created = (await res.json()) as {
        version: { versionNumber: number };
      };
      setPreviewUrl("");
      setReleaseNotes("");
      setIssuedLink(null);
      await refreshProjectDetail();
      setStatusMessage(
        `Version v${created.version.versionNumber} submitted for review.`,
      );
    } catch {
      setErrorMessage("Network error while submitting version.");
    } finally {
      setIsSubmittingVersion(false);
    }
  }

  async function handleIssueReviewLink(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isIssuingLink || !canIssueLink || !project.activeVersionId) return;

    setErrorMessage(null);
    setStatusMessage(null);
    setCopiedLink(false);

    const days = Number(expiresInDays);
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      setErrorMessage("Expiration must be a whole number between 1 and 90 days.");
      return;
    }

    setIsIssuingLink(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/review-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          versionId: project.activeVersionId,
          label: linkLabel.trim() || undefined,
          expiresInDays: days,
        }),
      });

      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }

      if (res.status !== 201) {
        const err = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setErrorMessage(err?.error?.message ?? "Unable to issue review link.");
        if (res.status === 409) {
          await refreshProjectDetail();
        }
        return;
      }

      const created = (await res.json()) as {
        id: string;
        reviewUrl: string;
      };
      setIssuedLink({ id: created.id, reviewUrl: created.reviewUrl });
      setLinkLabel("");
      await refreshProjectDetail();
      setStatusMessage(
        "Review link generated. Copy it now—it will not be shown again.",
      );
    } catch {
      setErrorMessage("Network error while generating review link.");
    } finally {
      setIsIssuingLink(false);
    }
  }

  async function handleCopyIssuedLink(): Promise<void> {
    if (!issuedLink) return;
    try {
      await navigator.clipboard.writeText(issuedLink.reviewUrl);
      setCopiedLink(true);
    } catch {
      setCopiedLink(false);
    }
  }

  async function handleRevokeLink(linkId: string): Promise<void> {
    if (revokingLinkId) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setRevokingLinkId(linkId);
    try {
      const res = await fetch(
        `/api/projects/${project.id}/review-links/${linkId}`,
        {
          method: "DELETE",
          cache: "no-store",
        },
      );
      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setErrorMessage(err?.error?.message ?? "Unable to revoke review link.");
        return;
      }
      if (issuedLink?.id === linkId) {
        setIssuedLink(null);
      }
      await refreshProjectDetail();
      setStatusMessage("Review link revoked.");
    } catch {
      setErrorMessage("Network error while revoking review link.");
    } finally {
      setRevokingLinkId(null);
    }
  }

  async function handleSignOut(): Promise<void> {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  const orderedVersions = [...versions].sort(
    (a, b) => b.versionNumber - a.versionNumber,
  );

  return (
    <div className="cf-agency-page">
      <header className="cf-agency-header">
        <div className="cf-agency-header-inner">
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            <Link href="/app" className="cf-brand cf-link-btn">
              ClientFlow
            </Link>
            <Link href="/app" className="cf-muted cf-link-btn">
              ← Back to Projects
            </Link>
          </div>
          <div className="cf-header-user">
            <span>{userName}</span>
            <button
              type="button"
              className="cf-btn cf-btn-secondary"
              onClick={handleSignOut}
              disabled={isSigningOut}
            >
              {isSigningOut ? "Signing out..." : "Sign Out"}
            </button>
          </div>
        </div>
      </header>

      <main className="cf-agency-main">
        <div className="cf-toolbar">
          <div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.75rem",
              }}
            >
              <h1 className="cf-heading-lg">{project.title}</h1>
              <span className={`cf-badge cf-badge-${project.status}`}>
                {formatStatusLabel(project.status)}
              </span>
            </div>
            <p className="cf-muted" style={{ margin: "0.25rem 0 0 0" }}>
              Client: {project.clientName}
              {project.targetDomain ? ` · ${project.targetDomain}` : ""}
              {activeVersion
                ? ` · Active: v${activeVersion.versionNumber}`
                : ""}
            </p>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.75rem",
            }}
          >
            {project.status === "approved" ? (
              <Link
                href={`/app/projects/${project.id}/handover`}
                className="cf-btn cf-btn-primary cf-link-btn"
              >
                Record Handover
              </Link>
            ) : project.status === "handed_over" ? (
              <Link
                href={`/app/projects/${project.id}/handover`}
                className="cf-btn cf-btn-secondary cf-link-btn"
              >
                View Handover Summary
              </Link>
            ) : (
              <>
                <button
                  type="button"
                  className="cf-btn cf-btn-primary"
                  disabled
                  aria-describedby="handover-prereq-note"
                >
                  Record Handover
                </button>
                <span id="handover-prereq-note" className="cf-muted">
                  Handover is unlocked after a client approves a version.
                </span>
              </>
            )}
          </div>
        </div>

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

        <div className="cf-detail-grid">
          <section>
            {canSubmitVersion && (
              <div className="cf-card" aria-labelledby="submit-version-heading">
                <h2
                  id="submit-version-heading"
                  className="cf-heading-md"
                  style={{ marginBottom: "1rem" }}
                >
                  Submit Website Version v{versions.length + 1}
                </h2>
                <form onSubmit={handleSubmitVersion} noValidate>
                  <div className="cf-field">
                    <label htmlFor="version-preview-url" className="cf-label">
                      Preview URL (http:// or https://)
                    </label>
                    <input
                      id="version-preview-url"
                      name="previewUrl"
                      type="url"
                      className="cf-input"
                      value={previewUrl}
                      onChange={(e) => setPreviewUrl(e.target.value)}
                      disabled={isSubmittingVersion}
                      required
                      placeholder="https://preview.example.com/v1"
                    />
                  </div>
                  <div className="cf-field">
                    <label htmlFor="version-release-notes" className="cf-label">
                      Release Notes
                    </label>
                    <textarea
                      id="version-release-notes"
                      name="releaseNotes"
                      className="cf-textarea"
                      value={releaseNotes}
                      onChange={(e) => setReleaseNotes(e.target.value)}
                      disabled={isSubmittingVersion}
                      placeholder="Summarize what changed in this version..."
                    />
                  </div>
                  <button
                    type="submit"
                    className="cf-btn cf-btn-primary"
                    disabled={isSubmittingVersion}
                  >
                    {isSubmittingVersion
                      ? "Submitting..."
                      : `Submit Version v${versions.length + 1}`}
                  </button>
                </form>
              </div>
            )}

            <div className="cf-card" aria-labelledby="review-links-heading">
              <h2
                id="review-links-heading"
                className="cf-heading-md"
                style={{ marginBottom: "0.75rem" }}
              >
                Client Review Links
              </h2>

              {canIssueLink && activeVersion ? (
                <form
                  onSubmit={handleIssueReviewLink}
                  noValidate
                  style={{ marginBottom: "1.25rem" }}
                >
                  <div className="cf-field-grid">
                    <div className="cf-field">
                      <label htmlFor="link-label" className="cf-label">
                        Label (optional)
                      </label>
                      <input
                        id="link-label"
                        name="label"
                        type="text"
                        className="cf-input"
                        value={linkLabel}
                        onChange={(e) => setLinkLabel(e.target.value)}
                        disabled={isIssuingLink}
                        maxLength={120}
                        placeholder="e.g., Primary Client Lead"
                      />
                    </div>
                    <div className="cf-field">
                      <label htmlFor="link-expiry-days" className="cf-label">
                        Expires In (Days, 1–90)
                      </label>
                      <input
                        id="link-expiry-days"
                        name="expiresInDays"
                        type="number"
                        min={1}
                        max={90}
                        className="cf-input"
                        value={expiresInDays}
                        onChange={(e) => setExpiresInDays(e.target.value)}
                        disabled={isIssuingLink}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="cf-btn cf-btn-primary"
                    disabled={isIssuingLink}
                  >
                    {isIssuingLink
                      ? "Generating..."
                      : `Create Review Link (v${activeVersion.versionNumber})`}
                  </button>
                </form>
              ) : (
                <p className="cf-muted" style={{ marginTop: 0 }}>
                  Review links can be issued while the project is in{" "}
                  <strong>In Review</strong> status.
                </p>
              )}

              {issuedLink && (
                <div
                  className="cf-banner cf-banner-info"
                  role="region"
                  aria-label="Generated review URL"
                >
                  <p style={{ margin: "0 0 0.5rem 0", fontWeight: 600 }}>
                    One-time shareable review URL (not stored or retrievable
                    later):
                  </p>
                  <div className="cf-code-box">{issuedLink.reviewUrl}</div>
                  <div style={{ marginTop: "0.75rem" }}>
                    <button
                      type="button"
                      className="cf-btn cf-btn-secondary"
                      onClick={handleCopyIssuedLink}
                    >
                      {copiedLink ? "Copied!" : "Copy Link"}
                    </button>
                  </div>
                </div>
              )}

              {reviewLinks.length === 0 ? (
                <p className="cf-muted" style={{ margin: 0 }}>
                  No active review links.
                </p>
              ) : (
                <ul className="cf-list-reset">
                  {reviewLinks.map((link) => {
                    const ver = versions.find((v) => v.id === link.versionId);
                    return (
                      <li
                        key={link.id}
                        className="cf-list-row"
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "0.75rem",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {link.label || "Client Review Link"}{" "}
                            <span className="cf-muted cf-tabular">
                              (v{ver?.versionNumber ?? "?"})
                            </span>
                          </div>
                          <div className="cf-muted cf-tabular">
                            Expires {formatDate(link.expiresAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="cf-btn cf-btn-secondary"
                          disabled={revokingLinkId === link.id}
                          onClick={() => handleRevokeLink(link.id)}
                        >
                          {revokingLinkId === link.id ? "Revoking..." : "Revoke"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          <aside className="cf-card" aria-labelledby="versions-timeline-heading">
            <h2
              id="versions-timeline-heading"
              className="cf-heading-md"
              style={{ marginBottom: "1rem" }}
            >
              Version &amp; Decision History
            </h2>

            {orderedVersions.length === 0 ? (
              <p className="cf-muted" style={{ margin: 0 }}>
                No versions submitted yet. Submit v1 with a preview URL to
                invite client review.
              </p>
            ) : (
              <ol className="cf-list-reset">
                {orderedVersions.map((ver) => {
                  const decision = decisions.find((d) => d.versionId === ver.id);
                  return (
                    <li key={ver.id} className="cf-list-row">
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "0.5rem",
                        }}
                      >
                        <strong className="cf-tabular">
                          Version v{ver.versionNumber}
                        </strong>
                        <span
                          className={`cf-badge ${
                            decision
                              ? `cf-badge-${decision.decision}`
                              : "cf-badge-in_review"
                          }`}
                        >
                          {decision
                            ? formatStatusLabel(decision.decision)
                            : "Awaiting Review"}
                        </span>
                      </div>
                      <p className="cf-muted cf-tabular" style={{ margin: "0.25rem 0" }}>
                        Submitted {formatDate(ver.submittedAt)}
                      </p>
                      <p style={{ margin: "0.25rem 0", fontSize: "0.875rem" }}>
                        <a
                          href={ver.previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                        >
                          {ver.previewUrl}
                        </a>
                      </p>
                      {ver.releaseNotes && (
                        <p
                          className="cf-muted"
                          style={{
                            margin: "0.375rem 0 0 0",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {ver.releaseNotes}
                        </p>
                      )}
                      {decision && (
                        <div
                          style={{
                            marginTop: "0.5rem",
                            padding: "0.625rem 0.75rem",
                            backgroundColor: "#f8fafc",
                            border: "1px solid #e2e8f0",
                            borderRadius: "0.375rem",
                            fontSize: "0.875rem",
                          }}
                        >
                          <div>
                            <strong>{decision.reviewerName}</strong> —{" "}
                            {formatDate(decision.decidedAt)}
                          </div>
                          {decision.comment && (
                            <p
                              style={{
                                margin: "0.25rem 0 0 0",
                                whiteSpace: "pre-wrap",
                              }}
                            >
                              {decision.comment}
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
