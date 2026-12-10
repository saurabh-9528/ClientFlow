import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ProjectDetailClient } from "@/components/agency/ProjectDetailClient";
import { loadOwnerProjectDetail } from "@/lib/agency-project-data";
import { getOptionalAgencySession } from "@/lib/auth";
import "../../../agency.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Project Detail — ClientFlow",
  robots: { index: false, follow: false },
};

export default async function ProjectDetailPage(props: {
  params: Promise<{ projectId: string }>;
}) {
  const session = await getOptionalAgencySession();
  if (!session) {
    redirect("/login");
  }

  const { projectId } = await props.params;
  const detail = await loadOwnerProjectDetail(projectId, session.userId);

  if (!detail) {
    return (
      <div className="cf-agency-page">
        <header className="cf-agency-header">
          <div className="cf-agency-header-inner">
            <Link href="/app" className="cf-brand cf-link-btn">
              ClientFlow
            </Link>
          </div>
        </header>
        <main className="cf-agency-main">
          <section className="cf-card" role="alert">
            <h1 className="cf-heading-lg">Project Not Found</h1>
            <p className="cf-muted" style={{ margin: "0.5rem 0 1rem 0" }}>
              This project does not exist or you do not have access to it.
            </p>
            <Link href="/app" className="cf-btn cf-btn-secondary cf-link-btn">
              Back to Projects
            </Link>
          </section>
        </main>
      </div>
    );
  }

  return <ProjectDetailClient userName={session.name} initialDetail={detail} />;
}
