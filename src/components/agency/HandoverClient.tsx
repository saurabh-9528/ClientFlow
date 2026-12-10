"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SerializedProjectDetail } from "@/lib/agency-project-data";

interface HandoverClientProps {
  userName: string;
  initialDetail: SerializedProjectDetail;
}

interface ChecklistDraft {
  key: string;
  label: string;
  completed: boolean;
  note: string;
}

interface ArtifactDraft {
  label: string;
  url: string;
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

export function HandoverClient({
  userName,
  initialDetail,
}: HandoverClientProps) {
  const router = useRouter();
  const [detail, setDetail] = useState<SerializedProjectDetail>(initialDetail);

  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [credentialsConfirmed, setCredentialsConfirmed] = useState(false);
  const [checklist, setChecklist] = useState<ChecklistDraft[]>([
    { key: "dns", label: "DNS cutover verified", completed: false, note: "" },
    { key: "repo", label: "Repository access transferred", completed: false, note: "" },
    { key: "docs", label: "CMS & maintenance guide shared", completed: false, note: "" },
  ]);
  const [artifactLinks, setArtifactLinks] = useState<ArtifactDraft[]>([
    { label: "", url: "" },
  ]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const { project, versions, decisions, handoverRecord } = detail;
  const approvedVersion = versions.find(
    (v) => v.id === project.approvedVersionId,
  );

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

  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (isSubmitting || project.status !== "approved" || !project.approvedVersionId) {
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);

    const trimmedRecipient = recipientName.trim();
    if (!trimmedRecipient) {
      setErrorMessage("Recipient name is required.");
      return;
    }

    const sanitizedChecklist = checklist
      .filter((item) => item.label.trim().length > 0)
      .map((item) => ({
        key: item.key,
        label: item.label.trim(),
        completed: item.completed,
        ...(item.note.trim() ? { note: item.note.trim() } : {}),
      }));

    const sanitizedArtifacts = artifactLinks
      .filter((link) => link.label.trim().length > 0 || link.url.trim().length > 0)
      .map((link) => ({
        label: link.label.trim(),
        url: link.url.trim(),
      }));

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/handover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          approvedVersionId: project.approvedVersionId,
          recipientName: trimmedRecipient,
          recipientEmail: recipientEmail.trim() || undefined,
          credentialsTransferredExternally: credentialsConfirmed,
          checklist: sanitizedChecklist,
          artifactLinks: sanitizedArtifacts,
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
        setErrorMessage(err?.error?.message ?? "Unable to record handover.");
        if (res.status === 409) {
          await refreshProjectDetail();
        }
        return;
      }

      await refreshProjectDetail();
      setStatusMessage("Final handover recorded. Project is now Handed Over.");
    } catch {
      setErrorMessage("Network error while recording handover.");
    } finally {
      setIsSubmitting(false);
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

  return (
    <div className="cf-agency-page">
      <header className="cf-agency-header">
        <div className="cf-agency-header-inner">
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            <Link href="/app" className="cf-brand cf-link-btn">
              ClientFlow
            </Link>
            <Link
              href={`/app/projects/${project.id}`}
              className="cf-muted cf-link-btn"
            >
              ← Back to Project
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
              <h1 className="cf-heading-lg">Handover — {project.title}</h1>
              <span className={`cf-badge cf-badge-${project.status}`}>
                {project.status === "handed_over"
                  ? "Handed Over"
                  : project.status === "approved"
                    ? "Approved"
                    : project.status}
              </span>
            </div>
            <p className="cf-muted" style={{ margin: "0.25rem 0 0 0" }}>
              Client: {project.clientName}
              {approvedVersion
                ? ` · Approved Version: v${approvedVersion.versionNumber}`
                : ""}
            </p>
          </div>
        </div>

        <div className="cf-banner cf-banner-warning" role="note">
          <strong>Zero-Secret Policy:</strong> Do not enter passwords, API
          keys, or private keys here. Transfer credentials separately through an
          external password manager or hosting provider invite.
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

        {project.status === "handed_over" && handoverRecord ? (
          <div className="cf-detail-grid">
            <section className="cf-card" aria-labelledby="handover-summary-title">
              <h2
                id="handover-summary-title"
                className="cf-heading-md"
                style={{ marginBottom: "1rem" }}
              >
                Recorded Handover Summary
              </h2>
              <dl style={{ margin: 0, display: "grid", gap: "0.75rem" }}>
                <div>
                  <dt className="cf-muted">Approved Version</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>
                    Version v{approvedVersion?.versionNumber ?? "?"}
                  </dd>
                </div>
                <div>
                  <dt className="cf-muted">Recipient</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>
                    {handoverRecord.recipientName}
                    {handoverRecord.recipientEmail
                      ? ` (${handoverRecord.recipientEmail})`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt className="cf-muted">External Credential Transfer</dt>
                  <dd style={{ margin: 0 }}>
                    {handoverRecord.credentialsTransferredExternally
                      ? "Confirmed via external channel"
                      : "Not confirmed"}
                  </dd>
                </div>
                <div>
                  <dt className="cf-muted">Handed Over At</dt>
                  <dd className="cf-tabular" style={{ margin: 0 }}>
                    {formatDate(handoverRecord.handedOverAt)}
                  </dd>
                </div>
              </dl>

              {handoverRecord.checklistJson.length > 0 && (
                <div style={{ marginTop: "1.25rem" }}>
                  <h3 className="cf-heading-md" style={{ marginBottom: "0.5rem" }}>
                    Checklist
                  </h3>
                  <ul className="cf-list-reset">
                    {handoverRecord.checklistJson.map((item) => (
                      <li key={item.key} className="cf-list-row">
                        <div>
                          <strong>{item.completed ? "✓ " : "○ "}</strong>
                          {item.label}
                        </div>
                        {item.note && (
                          <div className="cf-muted">{item.note}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {handoverRecord.artifactLinksJson.length > 0 && (
                <div style={{ marginTop: "1.25rem" }}>
                  <h3 className="cf-heading-md" style={{ marginBottom: "0.5rem" }}>
                    Non-Secret Artifact Links
                  </h3>
                  <ul className="cf-list-reset">
                    {handoverRecord.artifactLinksJson.map((link, idx) => (
                      <li key={`${link.label}-${idx}`} className="cf-list-row">
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                        >
                          {link.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <aside className="cf-card" aria-labelledby="preserved-history-title">
              <h2
                id="preserved-history-title"
                className="cf-heading-md"
                style={{ marginBottom: "1rem" }}
              >
                Preserved Approval History
              </h2>
              <ol className="cf-list-reset">
                {versions.map((ver) => {
                  const dec = decisions.find((d) => d.versionId === ver.id);
                  return (
                    <li key={ver.id} className="cf-list-row">
                      <strong>Version v{ver.versionNumber}</strong>
                      {dec && (
                        <div className="cf-muted">
                          {dec.decision === "approved"
                            ? "Approved"
                            : "Changes Requested"}{" "}
                          by {dec.reviewerName} on {formatDate(dec.decidedAt)}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </aside>
          </div>
        ) : project.status !== "approved" || !approvedVersion ? (
          <section className="cf-card" role="status">
            <h2 className="cf-heading-md">Approval Required Before Handover</h2>
            <p className="cf-muted" style={{ margin: "0.5rem 0 1rem 0" }}>
              Handover can only be recorded after a client approves a website
              version.
            </p>
            <Link
              href={`/app/projects/${project.id}`}
              className="cf-btn cf-btn-secondary cf-link-btn"
            >
              Return to Project Detail
            </Link>
          </section>
        ) : (
          <section className="cf-card" aria-labelledby="handover-form-title">
            <h2
              id="handover-form-title"
              className="cf-heading-md"
              style={{ marginBottom: "1rem" }}
            >
              Record Final Handover (Version v{approvedVersion.versionNumber})
            </h2>

            <form onSubmit={handleSubmit} noValidate>
              <div className="cf-field-grid">
                <div className="cf-field">
                  <label htmlFor="handover-recipient-name" className="cf-label">
                    Recipient Name
                  </label>
                  <input
                    id="handover-recipient-name"
                    name="recipientName"
                    type="text"
                    className="cf-input"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    disabled={isSubmitting}
                    required
                    maxLength={120}
                    placeholder="e.g., Jane Doe"
                  />
                </div>

                <div className="cf-field">
                  <label htmlFor="handover-recipient-email" className="cf-label">
                    Recipient Email (optional)
                  </label>
                  <input
                    id="handover-recipient-email"
                    name="recipientEmail"
                    type="email"
                    className="cf-input"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    disabled={isSubmitting}
                    placeholder="jane@acme.example"
                  />
                </div>
              </div>

              <div className="cf-field">
                <label
                  htmlFor="handover-creds-confirmed"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    fontSize: "0.875rem",
                    fontWeight: 500,
                    cursor: "pointer",
                  }}
                >
                  <input
                    id="handover-creds-confirmed"
                    type="checkbox"
                    className="cf-checkbox"
                    checked={credentialsConfirmed}
                    onChange={(e) => setCredentialsConfirmed(e.target.checked)}
                    disabled={isSubmitting}
                  />
                  Credentials transferred externally via password manager /
                  hosting invite
                </label>
              </div>

              <div style={{ marginTop: "1.25rem" }}>
                <h3 className="cf-heading-md" style={{ marginBottom: "0.75rem" }}>
                  Handover Checklist
                </h3>
                {checklist.map((item, idx) => (
                  <div
                    key={item.key}
                    style={{
                      padding: "0.75rem",
                      border: "1px solid #e2e8f0",
                      borderRadius: "0.5rem",
                      marginBottom: "0.75rem",
                    }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.5rem",
                        fontWeight: 500,
                        fontSize: "0.875rem",
                        marginBottom: "0.5rem",
                      }}
                    >
                      <input
                        type="checkbox"
                        className="cf-checkbox"
                        checked={item.completed}
                        onChange={(e) => {
                          const next = [...checklist];
                          next[idx] = { ...item, completed: e.target.checked };
                          setChecklist(next);
                        }}
                        disabled={isSubmitting}
                      />
                      {item.label}
                    </label>
                    <input
                      type="text"
                      className="cf-input"
                      aria-label={`Non-secret note for ${item.label}`}
                      value={item.note}
                      onChange={(e) => {
                        const next = [...checklist];
                        next[idx] = { ...item, note: e.target.value };
                        setChecklist(next);
                      }}
                      disabled={isSubmitting}
                      placeholder="Optional non-secret note..."
                    />
                  </div>
                ))}
              </div>

              <div style={{ marginTop: "1.25rem" }}>
                <h3 className="cf-heading-md" style={{ marginBottom: "0.75rem" }}>
                  Non-Secret Artifact Links (optional)
                </h3>
                {artifactLinks.map((link, idx) => (
                  <div key={idx} className="cf-field-grid" style={{ marginBottom: "0.75rem" }}>
                    <div>
                      <label
                        htmlFor={`artifact-label-${idx}`}
                        className="cf-label"
                      >
                        Link Label
                      </label>
                      <input
                        id={`artifact-label-${idx}`}
                        type="text"
                        className="cf-input"
                        value={link.label}
                        onChange={(e) => {
                          const next = [...artifactLinks];
                          next[idx] = { ...link, label: e.target.value };
                          setArtifactLinks(next);
                        }}
                        disabled={isSubmitting}
                        placeholder="e.g., GitHub Repository"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`artifact-url-${idx}`}
                        className="cf-label"
                      >
                        URL (http:// or https://)
                      </label>
                      <input
                        id={`artifact-url-${idx}`}
                        type="url"
                        className="cf-input"
                        value={link.url}
                        onChange={(e) => {
                          const next = [...artifactLinks];
                          next[idx] = { ...link, url: e.target.value };
                          setArtifactLinks(next);
                        }}
                        disabled={isSubmitting}
                        placeholder="https://github.com/acme/site"
                      />
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="cf-btn cf-btn-secondary"
                  onClick={() =>
                    setArtifactLinks([...artifactLinks, { label: "", url: "" }])
                  }
                  disabled={isSubmitting}
                >
                  Add Artifact Link
                </button>
              </div>

              <div style={{ marginTop: "1.5rem" }}>
                <button
                  type="submit"
                  className="cf-btn cf-btn-primary"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Recording Handover..." : "Complete Handover"}
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
