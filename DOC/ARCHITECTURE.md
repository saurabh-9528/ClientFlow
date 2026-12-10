# System Architecture (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline (Undecided choices marked as proposals)  
**Date:** 2026-12-09  

---

## 1. Architectural Goals

1. **Simplicity & Maintainability:** Single cohesive full-stack application for MVP rather than premature microservices.
2. **Strict Workflow & Data Integrity:** Enforce `Draft → In Review → Changes Requested → In Review → Approved → Handed Over` in server-side domain services backed by relational database constraints.
3. **Clear Actor Separation:** Separate authenticated agency routes (`/app/*`, `/api/projects/*`) from token-scoped client review routes (`/review/:token`, `/api/review/:token/*`).
4. **Zero Secret Storage:** Architectural boundary preventing passwords/secrets from entering ClientFlow storage.

---

## 2. Proposed System Components

```text
┌─────────────────────────────────────────────────────────────────┐
│                        Browser Clients                          │
│   Agency Workspace UI (/app/*)    Client Review Portal (/review)│
└───────────────┬───────────────────────────────┬─────────────────┘
                │ Session Cookie                │ Scoped Review Token
                ▼                               ▼
┌─────────────────────────────────────────────────────────────────┐
│                 ClientFlow Application Server                   │
│  ┌─────────────────┐  ┌──────────────────┐  ┌────────────────┐  │
│  │ Agency Auth &   │  │ Review Token     │  │ Workflow       │  │
│  │ RBAC Middleware │  │ Guard & Limiter  │  │ Domain Service │  │
│  └────────┬────────┘  └────────┬─────────┘  └───────┬────────┘  │
│           └────────────────────┼────────────────────┘           │
│                                ▼                                │
│                  Data Access / ORM Layer                        │
└────────────────────────────────┬────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────┐
│                   Relational Database (PostgreSQL)              │
│   Users, Projects, WebsiteVersions, ReviewLinks,                │
│   ReviewDecisions, HandoverRecords, AuditEvents                 │
└─────────────────────────────────────────────────────────────────┘
```

### Core Modules
1. **Web UI (Agency & Client Views):** Server-rendered + interactive client components for project management, version submission, review portal, and handover checklist.
2. **Auth & Access Guard (`FR-12`, `NFR-01`, `NFR-06`):**
   - Agency authentication via email and password (salted `scrypt` hashes), local CLI provisioning (public registration deferred), and opaque `HttpOnly` session cookies (`SHA-256` token hash + expiry stored in `AgencySession`) per `AD-09`–`AD-11`.
   - Client review token validation (opaque token hashed with SHA-256 and checked for expiry/revocation).
3. **Workflow Domain Service:** Single source of truth for state transitions, version numbering, optimistic concurrency checks, and audit event emission.
4. **Notification Adapter (Proposed / Optional for MVP):** Async email hook triggered after transaction commit on state changes.

---

## 3. Data Flow (Key Journeys)

1. **Version Submission (`Draft` or `Changes Requested` → `In Review`):**
   - Agency submits `{ previewUrl, releaseNotes }`.
   - Server validates agency ownership, project state, and URL format (`http:`/`https:`).
   - Inside a DB transaction: inserts `WebsiteVersion`, updates `Project.status = 'in_review'` and `Project.active_version_id`, inserts `AuditEvent`.
2. **Client Decision (`In Review` → `Changes Requested` or `Approved`):**
   - Client loads `/review/:token`. Server hashes token, verifies `ReviewLink` is active and not expired, and returns project summary + active version + historical timeline.
   - Client submits decision `{ versionId, decision, comment }`.
   - Inside a DB transaction: verifies `Project.status == 'in_review'` and `Project.active_version_id == versionId`, inserts `ReviewDecision`, updates `Project.status` (and `approved_version_id` if approved), inserts `AuditEvent`.
3. **Handover Recording (`Approved` → `Handed Over`):**
   - Agency submits handover payload referencing `versionId`.
   - Inside a DB transaction: verifies `Project.status == 'approved'` and `Project.approved_version_id == versionId`, inserts `HandoverRecord`, updates `Project.status = 'handed_over'`, inserts `AuditEvent`.

---

## 4. Approved Stack & Implementation Choices

> [!NOTE]
> The core stack and client access mechanism below are **Approved** (`AD-03`, `AD-05`, `AD-06` in [DECISIONS.md](./DECISIONS.md)).

### Approved Application Stack (`AD-03`)
- **Framework:** [Next.js App Router](https://nextjs.org/docs/app) with TypeScript in a single cohesive application.
- **Database & ORM:** [PostgreSQL](https://www.postgresql.org/docs/) with [Prisma](https://prisma.io/docs) (`prisma/schema.prisma`, `prisma/migrations/`, and `prisma.config.ts`).
- **Driver Adapter:** `@prisma/adapter-pg` with `pg` for PostgreSQL connectivity, keeping local development provider-independent (`AD-06`).
- **Package Manager:** `npm` with `package-lock.json`.
- **Testing:** Node.js built-in test runner (`node --test` / `tsx`) or Vitest for unit tests on the pure workflow domain module (`src/domain/workflow.ts`).

### Approved Client Access Mechanism (`AD-05`)
- **Version-Specific Opaque Review Link (`/review/<token>`):** High-entropy opaque token bound to a specific `WebsiteVersion` with `expiresAt` and `revokedAt`. Only `SHA-256(token)` is stored in `ReviewLink.tokenHash`. Possession of the link authorizes scoped review of that version and does not verify the reviewer's identity.

### Deferred / Not Selected
- Separate Python/FastAPI backend + React/Vite SPA was not selected.
- Email notifications (`FR-11`) and multi-seat agency teams (`agency_member`) are deferred to post-MVP (`AD-04`, `AD-07`).

---

## 5. Project Directory Structure

```text
ClientFlow/
├── DOC/                        # Project documentation
├── prisma/
│   ├── schema.prisma           # PostgreSQL + Prisma data model
│   └── migrations/             # Versioned SQL migrations
├── prisma.config.ts            # Prisma CLI & datasource config
├── src/
│   ├── app/                    # Next.js App Router pages, layouts & route handlers
│   ├── domain/
│   │   └── workflow.ts         # Pure deterministic workflow state machine
│   └── lib/
│       └── prisma.ts           # Prisma client singleton (Phase 2+ runtime)
└── tests/
    └── workflow.test.ts        # Pure workflow unit tests
```
