# Product Requirements Document (PRD)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Problem Statement

Freelancers and small-to-midsize web agencies routinely share staging or preview URLs with clients over scattered channels (email threads, chat messages, spreadsheets). This creates three recurring failure modes:

1. **Ambiguous Feedback:** Client change requests are detached from the specific preview build they reviewed, making it unclear whether an issue was raised against `v1` or `v2`.
2. **Unverifiable Approval:** "Looks good!" in a chat message is hard to audit later when scope disputes arise over which exact version was approved for launch.
3. **Chaotic Handover:** Agencies lack a structured handover record that links the approved website version to completed handover checklist items without mixing sensitive credentials into project notes.

ClientFlow solves this by providing a single, version-aware approval and handover ledger connecting website preview submissions, client decisions, and final handover records.

---

## 2. Target Users & Roles

| Role | Description | Primary Goals |
| --- | --- | --- |
| **Agency Owner / Freelancer** (`agency_owner`) | Creator and manager of client website projects (single-owner MVP). | Create projects, submit preview versions, share review links, address change requests, and record final handover. |
| **Agency Collaborator** (`agency_member`, *Deferred*) | Developer or designer on the agency team. | Deferred to post-MVP per `AD-04`. |
| **Client Reviewer** (`client_reviewer`) | Possessor of a valid version-specific review link. | Open the preview, inspect release notes, submit change requests, or approve the linked version. |

> [!NOTE]
> Multi-seat agency teams (`agency_member`) are **deferred to post-MVP** (`AD-04` in [DECISIONS.md](./DECISIONS.md)).

---

## 3. Proposed MVP Scope

All items below are **proposed** pending project owner approval:

1. **Project Management (Agency)**
   - Create and view website projects with client name, project title, and target domain/URL metadata.
   - View project status across the lifecycle: `Draft → In Review → Changes Requested → In Review → Approved → Handed Over`.
2. **Versioned Preview Submissions**
   - Submit numbered website versions (`v1`, `v2`, `v3`, ...) with a preview URL, summary/release notes, and optional screenshot/artifact reference.
   - Submitting a version transitions the project from `Draft` or `Changes Requested` to `In Review`.
   - Prior versions, feedback, and decisions remain preserved and read-only.
3. **Scoped Version-Specific Client Review Access**
   - Generate time-bound, revocable review links scoped to a **specific website version** (`AD-05`).
   - Possession of a valid link authorizes scoped review of that version without requiring client login or identity verification.
   - Agencies copy and share review links manually (`AD-07`).
4. **Version-Bound Client Decisions**
   - Client reviews the active `In Review` version and records either:
     - **Request Changes** (requires structured feedback/comment) → transitions project to `Changes Requested`.
     - **Approve Version** (optional sign-off note) → transitions project to `Approved` and locks that version as the approved baseline.
5. **Structured Handover Record**
   - Available **only** when the project has an `Approved` version.
   - Records handover completion against the specific `Approved` version ID, handover date, recipient name/email, checklist items (e.g., domain/DNS verified, hosting transfer confirmed, analytics/CMS access confirmed), and non-secret documentation/repository links.
   - Transitions the project to `Handed Over`.
6. **Immutable Decision & Handover History**
   - Chronological audit log showing every submission, change request, approval, review-link event, and handover record.

---

## 4. Explicit Exclusions (Out of Scope for MVP)

To keep the MVP focused and secure, the following are **excluded**:

- **Secret & Password Storage:** ClientFlow **must not** store plaintext or encrypted passwords, API keys, SSH keys, database credentials, or registrar login secrets. Credential transfer must occur via a dedicated password manager or external secret-sharing mechanism.
- **Website Hosting / File Bundling:** ClientFlow does not host client websites or act as a static/dynamic web server; it references preview URLs hosted elsewhere (e.g., Vercel, Netlify, staging servers).
- **Visual Pin-on-Screenshot Annotation Canvas:** Freehand drawing or DOM-injected pixel overlays on live third-party URLs are excluded from MVP (structured text feedback per version is in scope).
- **Billing, Invoicing & Payments:** No Stripe/invoice generation or milestone payment gating in MVP.
- **Real-time Chat / Video Calls:** Communication is structured around version submissions and formal review decisions.

---

## 5. Success Criteria (Proposed)

| Metric | Target (Proposed) | How Measured |
| --- | --- | --- |
| **Version-Decision Traceability** | 100% of approvals and change requests linked to a specific `version_id` | Database constraint & audit log check |
| **Handover Integrity** | 0 handovers recorded without an `Approved` version | API/DB state enforcement |
| **Zero Secret Exposure** | 0 passwords/secrets stored in handover or project records | Schema rules, UI warnings, and security review |
| **Client Review Friction** | Client can open preview and submit a decision in ≤ 3 clicks from a valid review link | End-to-end UX walkthrough |
| **Workflow Determinism** | 0 invalid state transitions accepted by API | Automated workflow & permission test suite |
