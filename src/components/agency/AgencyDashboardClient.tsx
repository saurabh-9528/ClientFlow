"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProjectStatus } from "@/domain/workflow";

export interface DashboardProjectItem {
  id: string;
  title: string;
  clientName: string;
  clientEmail: string | null;
  targetDomain: string | null;
  status: ProjectStatus;
  latestVersionNumber: number | null;
  updatedAt: string;
}

interface AgencyDashboardClientProps {
  user: {
    name: string;
    email: string;
  };
  initialProjects: DashboardProjectItem[];
}

type FilterValue = "all" | ProjectStatus;

const STATUS_FILTERS: ReadonlyArray<{ value: FilterValue; label: string }> = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "in_review", label: "In Review" },
  { value: "changes_requested", label: "Changes Requested" },
  { value: "approved", label: "Approved" },
  { value: "handed_over", label: "Handed Over" },
];

function formatStatusLabel(status: ProjectStatus): string {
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

export function AgencyDashboardClient({
  user,
  initialProjects,
}: AgencyDashboardClientProps) {
  const router = useRouter();
  const [projects, setProjects] =
    useState<DashboardProjectItem[]>(initialProjects);
  const [hasAnyProjects, setHasAnyProjects] = useState(
    initialProjects.length > 0,
  );
  const [activeFilter, setActiveFilter] = useState<FilterValue>("all");
  const [isLoading, setIsLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [targetDomain, setTargetDomain] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  async function fetchProjects(filter: FilterValue): Promise<void> {
    setIsLoading(true);
    setListError(null);
    try {
      const query =
        filter === "all" ? "" : `?status=${encodeURIComponent(filter)}`;
      const res = await fetch(`/api/projects${query}`, {
        method: "GET",
        cache: "no-store",
      });
      if (res.status === 401) {
        router.push("/login");
        router.refresh();
        return;
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setListError(err?.error?.message ?? "Unable to load projects.");
        return;
      }
      const data = (await res.json()) as {
        projects: DashboardProjectItem[];
      };
      setProjects(data.projects);
      if (filter === "all") {
        setHasAnyProjects(data.projects.length > 0);
      } else if (data.projects.length > 0) {
        setHasAnyProjects(true);
      }
    } catch {
      setListError("Network error while loading projects.");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleFilterChange(filter: FilterValue): Promise<void> {
    setActiveFilter(filter);
    await fetchProjects(filter);
  }

  async function handleCreateProject(
    e: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();
    if (isCreating) return;

    setFormError(null);
    setStatusMessage(null);

    const trimmedTitle = title.trim();
    const trimmedClient = clientName.trim();
    if (!trimmedTitle || !trimmedClient) {
      setFormError("Project title and client name are required.");
      return;
    }

    setIsCreating(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          title: trimmedTitle,
          clientName: trimmedClient,
          clientEmail: clientEmail.trim() || undefined,
          targetDomain: targetDomain.trim() || undefined,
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
        setFormError(err?.error?.message ?? "Unable to create project.");
        return;
      }

      setHasAnyProjects(true);
      setTitle("");
      setClientName("");
      setClientEmail("");
      setTargetDomain("");
      setShowCreateForm(false);
      setStatusMessage(`Project "${trimmedTitle}" created in Draft status.`);
      await fetchProjects(activeFilter);
    } catch {
      setFormError("Network error while creating project.");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        cache: "no-store",
      });
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  return (
    <div className="cf-agency-page">
      <header className="cf-agency-header">
        <div className="cf-agency-header-inner">
          <span className="cf-brand">ClientFlow</span>
          <div className="cf-header-user">
            <span>{user.name}</span>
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
            <h1 className="cf-heading-lg">Projects</h1>
            <p className="cf-muted" style={{ margin: "0.25rem 0 0 0" }}>
              Track website previews, client approvals, and final handovers.
            </p>
          </div>
          <button
            type="button"
            className="cf-btn cf-btn-primary"
            onClick={() => {
              setFormError(null);
              setShowCreateForm((prev) => !prev);
            }}
            aria-expanded={showCreateForm}
          >
            {showCreateForm ? "Cancel" : "New Project"}
          </button>
        </div>

        {statusMessage && (
          <div className="cf-banner cf-banner-success" role="status">
            {statusMessage}
          </div>
        )}

        {showCreateForm && (
          <section
            className="cf-card"
            aria-labelledby="new-project-heading"
            style={{ marginBottom: "1.5rem" }}
          >
            <h2
              id="new-project-heading"
              className="cf-heading-md"
              style={{ marginBottom: "1rem" }}
            >
              Create Website Project
            </h2>

            {formError && (
              <div className="cf-banner cf-banner-error" role="alert">
                {formError}
              </div>
            )}

            <form onSubmit={handleCreateProject} noValidate>
              <div className="cf-field-grid">
                <div className="cf-field">
                  <label htmlFor="project-title" className="cf-label">
                    Project Title
                  </label>
                  <input
                    id="project-title"
                    name="title"
                    type="text"
                    className="cf-input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={isCreating}
                    required
                    maxLength={200}
                    placeholder="e.g., Acme Marketing Site"
                  />
                </div>

                <div className="cf-field">
                  <label htmlFor="client-name" className="cf-label">
                    Client Name
                  </label>
                  <input
                    id="client-name"
                    name="clientName"
                    type="text"
                    className="cf-input"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    disabled={isCreating}
                    required
                    maxLength={200}
                    placeholder="e.g., Acme Corp"
                  />
                </div>

                <div className="cf-field">
                  <label htmlFor="client-email" className="cf-label">
                    Client Email (optional)
                  </label>
                  <input
                    id="client-email"
                    name="clientEmail"
                    type="email"
                    className="cf-input"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    disabled={isCreating}
                    maxLength={320}
                    placeholder="ops@acme.example"
                  />
                </div>

                <div className="cf-field">
                  <label htmlFor="target-domain" className="cf-label">
                    Target Domain (optional)
                  </label>
                  <input
                    id="target-domain"
                    name="targetDomain"
                    type="text"
                    className="cf-input"
                    value={targetDomain}
                    onChange={(e) => setTargetDomain(e.target.value)}
                    disabled={isCreating}
                    maxLength={253}
                    placeholder="acme.example"
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.5rem" }}>
                <button
                  type="submit"
                  className="cf-btn cf-btn-primary"
                  disabled={isCreating}
                >
                  {isCreating ? "Creating..." : "Create Project"}
                </button>
              </div>
            </form>
          </section>
        )}

        <div
          className="cf-filter-row"
          role="group"
          aria-label="Filter projects by status"
        >
          {STATUS_FILTERS.map((item) => {
            const isActive = activeFilter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={isActive}
                className={`cf-filter-pill ${
                  isActive ? "cf-filter-pill-active" : ""
                }`}
                onClick={() => handleFilterChange(item.value)}
                disabled={isLoading}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {listError && (
          <div className="cf-banner cf-banner-error" role="alert">
            {listError}
          </div>
        )}

        {isLoading ? (
          <div className="cf-empty-box" role="status">
            <p className="cf-muted" style={{ margin: 0 }}>
              Loading projects...
            </p>
          </div>
        ) : projects.length === 0 ? (
          hasAnyProjects && activeFilter !== "all" ? (
            <div className="cf-empty-box">
              <p style={{ margin: "0 0 0.75rem 0", fontWeight: 500 }}>
                No projects match the selected status filter.
              </p>
              <button
                type="button"
                className="cf-btn cf-btn-secondary"
                onClick={() => handleFilterChange("all")}
              >
                Show All Projects
              </button>
            </div>
          ) : (
            <div className="cf-empty-box">
              <p style={{ margin: "0 0 0.75rem 0", fontWeight: 500 }}>
                No website projects yet. Create your first project to start
                tracking previews and approvals.
              </p>
              {!showCreateForm && (
                <button
                  type="button"
                  className="cf-btn cf-btn-primary"
                  onClick={() => setShowCreateForm(true)}
                >
                  New Project
                </button>
              )}
            </div>
          )
        ) : (
          <>
            <div className="cf-table-wrap">
              <table className="cf-table">
                <thead>
                  <tr>
                    <th scope="col">Website / Project</th>
                    <th scope="col">Client</th>
                    <th scope="col">Latest Version</th>
                    <th scope="col">Status</th>
                    <th scope="col">Updated</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((proj) => (
                    <tr key={proj.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{proj.title}</div>
                        {proj.targetDomain && (
                          <div className="cf-muted">{proj.targetDomain}</div>
                        )}
                      </td>
                      <td>{proj.clientName}</td>
                      <td className="cf-tabular">
                        {proj.latestVersionNumber !== null
                          ? `v${proj.latestVersionNumber}`
                          : "—"}
                      </td>
                      <td>
                        <span className={`cf-badge cf-badge-${proj.status}`}>
                          {formatStatusLabel(proj.status)}
                        </span>
                      </td>
                      <td className="cf-muted cf-tabular">
                        {formatDate(proj.updatedAt)}
                      </td>
                      <td>
                        <Link
                          href={`/app/projects/${proj.id}`}
                          className="cf-btn cf-btn-secondary cf-link-btn"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="cf-mobile-list">
              {projects.map((proj) => (
                <article key={proj.id} className="cf-card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "0.75rem",
                    }}
                  >
                    <div>
                      <h2 className="cf-heading-md">{proj.title}</h2>
                      <p className="cf-muted" style={{ margin: "0.25rem 0 0 0" }}>
                        {proj.clientName}
                      </p>
                    </div>
                    <span className={`cf-badge cf-badge-${proj.status}`}>
                      {formatStatusLabel(proj.status)}
                    </span>
                  </div>
                  <div
                    className="cf-muted cf-tabular"
                    style={{
                      marginTop: "0.75rem",
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>
                      Version:{" "}
                      {proj.latestVersionNumber !== null
                        ? `v${proj.latestVersionNumber}`
                        : "—"}
                    </span>
                    <span>Updated {formatDate(proj.updatedAt)}</span>
                  </div>
                  <div style={{ marginTop: "0.75rem" }}>
                    <Link
                      href={`/app/projects/${proj.id}`}
                      className="cf-btn cf-btn-secondary cf-link-btn"
                      style={{ width: "100%", boxSizing: "border-box" }}
                    >
                      Open
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
