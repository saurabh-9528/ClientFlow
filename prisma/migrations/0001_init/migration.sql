-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('draft', 'in_review', 'changes_requested', 'approved', 'handed_over');

-- CreateEnum
CREATE TYPE "DecisionType" AS ENUM ('changes_requested', 'approved');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('agency_owner', 'client_reviewer', 'system');

-- CreateTable
CREATE TABLE "agency_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agency_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "client_name" TEXT NOT NULL,
    "client_email" TEXT,
    "target_domain" TEXT,
    "status" "ProjectStatus" NOT NULL DEFAULT 'draft',
    "active_version_id" UUID,
    "approved_version_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_versions" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "preview_url" TEXT NOT NULL,
    "release_notes" TEXT NOT NULL DEFAULT '',
    "submitted_by_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "website_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_links" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "label" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_decisions" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "review_link_id" UUID NOT NULL,
    "decision" "DecisionType" NOT NULL,
    "reviewer_name" TEXT NOT NULL,
    "comment" TEXT,
    "decided_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handover_records" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "approved_version_id" UUID NOT NULL,
    "recipient_name" TEXT NOT NULL,
    "recipient_email" TEXT,
    "credentials_transferred_externally" BOOLEAN NOT NULL DEFAULT false,
    "checklist_json" JSONB NOT NULL,
    "artifact_links_json" JSONB NOT NULL,
    "handed_over_by_id" UUID NOT NULL,
    "handed_over_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handover_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "version_id" UUID,
    "actor_type" "AuditActorType" NOT NULL,
    "actor_identifier" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_users_email_key" ON "agency_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "projects_active_version_id_key" ON "projects"("active_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_approved_version_id_key" ON "projects"("approved_version_id");

-- CreateIndex
CREATE INDEX "projects_owner_id_status_idx" ON "projects"("owner_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "website_versions_project_id_version_number_key" ON "website_versions"("project_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "website_versions_project_id_id_key" ON "website_versions"("project_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "review_links_token_hash_key" ON "review_links"("token_hash");

-- CreateIndex
CREATE INDEX "review_links_project_id_version_id_idx" ON "review_links"("project_id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "review_decisions_version_id_key" ON "review_decisions"("version_id");

-- CreateIndex
CREATE INDEX "review_decisions_project_id_decided_at_idx" ON "review_decisions"("project_id", "decided_at");

-- CreateIndex
CREATE UNIQUE INDEX "review_decisions_project_id_version_id_key" ON "review_decisions"("project_id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "handover_records_project_id_key" ON "handover_records"("project_id");

-- CreateIndex
CREATE INDEX "audit_events_project_id_created_at_idx" ON "audit_events"("project_id", "created_at");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "agency_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_active_version_id_fkey" FOREIGN KEY ("active_version_id") REFERENCES "website_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_approved_version_id_fkey" FOREIGN KEY ("approved_version_id") REFERENCES "website_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_versions" ADD CONSTRAINT "website_versions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_versions" ADD CONSTRAINT "website_versions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "agency_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_project_id_version_id_fkey" FOREIGN KEY ("project_id", "version_id") REFERENCES "website_versions"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_links" ADD CONSTRAINT "review_links_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "agency_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_decisions" ADD CONSTRAINT "review_decisions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_decisions" ADD CONSTRAINT "review_decisions_project_id_version_id_fkey" FOREIGN KEY ("project_id", "version_id") REFERENCES "website_versions"("project_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_decisions" ADD CONSTRAINT "review_decisions_review_link_id_fkey" FOREIGN KEY ("review_link_id") REFERENCES "review_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_records" ADD CONSTRAINT "handover_records_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_records" ADD CONSTRAINT "handover_records_project_id_approved_version_id_fkey" FOREIGN KEY ("project_id", "approved_version_id") REFERENCES "website_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_records" ADD CONSTRAINT "handover_records_handed_over_by_id_fkey" FOREIGN KEY ("handed_over_by_id") REFERENCES "agency_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "website_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

