import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getOptionalAgencySession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  AgencyDashboardClient,
  type DashboardProjectItem,
} from "@/components/agency/AgencyDashboardClient";
import "../agency.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Projects Dashboard — ClientFlow",
  robots: { index: false, follow: false },
};

export default async function AgencyDashboardPage() {
  const session = await getOptionalAgencySession();
  if (!session) {
    redirect("/login");
  }

  const rows = await prisma.project.findMany({
    where: { ownerId: session.userId },
    include: {
      versions: {
        orderBy: { versionNumber: "desc" },
        take: 1,
        select: { versionNumber: true },
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  const initialProjects: DashboardProjectItem[] = rows.map(
    ({ versions, ...project }) => ({
      id: project.id,
      title: project.title,
      clientName: project.clientName,
      clientEmail: project.clientEmail,
      targetDomain: project.targetDomain,
      status: project.status,
      latestVersionNumber: versions[0]?.versionNumber ?? null,
      updatedAt: project.updatedAt.toISOString(),
    }),
  );

  return (
    <AgencyDashboardClient
      user={{ name: session.name, email: session.email }}
      initialProjects={initialProjects}
    />
  );
}
