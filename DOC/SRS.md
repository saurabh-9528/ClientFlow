# Software Requirements Specification (SRS)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Functional Requirements

### `FR-01` — Project Creation & Management
- **Description:** Authenticated agency users shall create and manage website projects containing title, client name, client email (optional/proposed), and target production URL (optional).
- **Acceptance Criteria:**
  - Creating a project with a valid title and client name initializes it in `Draft` status with `version_count = 0`.
  - Missing required fields return HTTP `400` / validation error.
  - Only authenticated agency users belonging to the project's workspace/owner scope can view or modify it.

### `FR-02` — Website Version Submission (`Draft → In Review`)
- **Description:** An agency user shall submit a website version (`v1`) with a valid HTTP/HTTPS preview URL and release notes, transitioning a `Draft` project to `In Review`.
- **Acceptance Criteria:**
  - Submitting `v1` assigns `version_number = 1`, records `submitted_by` and `submitted_at`, and updates project status from `Draft` to `In Review`.
  - Non-HTTP/HTTPS URLs (e.g., `javascript:`, malformed strings) are rejected.

### `FR-03` — Scoped Version-Specific Client Review Link Lifecycle
- **Description:** An agency user shall generate, view, and revoke **version-specific** review links with a configurable expiration timestamp (`AD-05`).
- **Acceptance Criteria:**
  - Generating a review link binds it to a specific `WebsiteVersion` of the project and produces a high-entropy opaque token whose hash (not raw token) is persisted.
  - Possession of a valid link authorizes scoped review of that version without verifying the reviewer's identity.
  - Accessing an expired or revoked link returns `403` or `410` with a clear expired/revoked state and never exposes project data.
  - Revoking a link immediately invalidates subsequent client requests using that token.

### `FR-04` — Client Review & Change Request (`In Review → Changes Requested`)
- **Description:** A client reviewer accessing a valid review link for an `In Review` project shall be able to submit a change request bound to the active version, including one or more feedback items.
- **Acceptance Criteria:**
  - Submitting a change request requires non-empty feedback text and references the active `version_id`.
  - Project status transitions from `In Review` to `Changes Requested`.
  - Attempting to submit a change request when the project is not `In Review` (e.g., `Draft`, `Approved`, `Handed Over`) is rejected with `409 Conflict`.

### `FR-05` — Revised Version Submission (`Changes Requested → In Review`)
- **Description:** An agency user shall submit a new website version (`v(n+1)`) when a project is in `Changes Requested`, transitioning the project back to `In Review` while preserving all prior versions and feedback.
- **Acceptance Criteria:**
  - Submitting a revision creates a new version record with `version_number = previous + 1`.
  - Prior versions (`v1..vn`), their change requests, and timestamps remain unmodified and queryable.
  - Project status transitions from `Changes Requested` to `In Review`.

### `FR-06` — Version-Specific Client Approval (`In Review → Approved`)
- **Description:** A client reviewer shall be able to approve the active `In Review` version, recording reviewer identity/label, timestamp, and optional sign-off note.
- **Acceptance Criteria:**
  - Approval records `decision = approved`, `version_id`, `decided_at`, and `reviewer_identifier`.
  - Project status transitions from `In Review` to `Approved`, and `approved_version_id` is set on the project.
  - Once `Approved`, no further change requests or approvals can be recorded against that version (or the project, unless an explicit reopen policy is approved later).

### `FR-07` — Final Handover Recording (`Approved → Handed Over`)
- **Description:** An agency user shall record the final handover for an `Approved` project, explicitly referencing the `approved_version_id`.
- **Acceptance Criteria:**
  - Handover creation fails with `409 Conflict` if the project status is not `Approved` or if the referenced `version_id` is not the project's `approved_version_id`.
  - Successful handover records `handed_over_at`, `handed_over_by`, `recipient_name`, `recipient_email`, and transitions project status to `Handed Over`.
  - A project can have at most one active handover record.

### `FR-08` — Handover Checklist & Non-Secret Artifact References
- **Description:** The handover record shall support structured checklist items (e.g., DNS cutover, repository transfer, CMS training) and non-secret reference links (docs URL, repo URL, asset archive URL).
- **Acceptance Criteria:**
  - Checklist items record label, completion status (`true`/`false`), and optional non-secret note.
  - UI and API documentation explicitly warn against entering passwords or secrets; no dedicated password/secret fields exist in the schema.
  - Credential transfer is tracked only as a boolean/status confirmation (e.g., *"Credentials transferred via external password manager: Confirmed"*).

### `FR-09` — Immutable Decision & Activity History
- **Description:** ClientFlow shall maintain an append-only timeline of project events (creation, version submissions, review link creation/revocation, change requests, approvals, and handover).
- **Acceptance Criteria:**
  - All state transitions emit an immutable audit/event record with actor, timestamp, and target `version_id` (where applicable).
  - Both agency and client (read-only) can view version history and decision outcomes for the project.

### `FR-10` — Project & Version Status Visibility
- **Description:** Agency users shall see a dashboard of projects filterable by status; clients shall see the current project status, active version preview link, and prior decision history.
- **Acceptance Criteria:**
  - Dashboard displays project title, client name, current status badge, active version number, and last updated timestamp.
  - Client portal clearly distinguishes between `In Review` (actionable), `Changes Requested` (awaiting agency revision), `Approved` (locked), and `Handed Over` (completed).

### `FR-11` — Transition Notifications *(Deferred — Post-MVP per `AD-07`)*
- **Description:** ClientFlow may send email notifications when a version is submitted for review, changes are requested, a version is approved, or handover is completed.
- **Acceptance Criteria:**
  - Deferred to post-MVP (`AD-07`). In MVP, agencies copy and share review links manually.
  - When implemented post-MVP, notification delivery failures must not roll back or block core state transitions.

### `FR-12` — Project-Level Authorization & Isolation
- **Description:** Every API endpoint and UI route shall enforce strict project-level access control for the single agency owner (`AD-04`) and version-scoped token access for client reviewers (`AD-05`).
- **Acceptance Criteria:**
  - An agency user cannot read or mutate projects owned by another agency account (`403 Forbidden` or `404 Not Found`).
  - A client review token grants access **only** to the single project and version it was issued for.

---

## 2. Non-Functional Requirements

### `NFR-01` — Security & Secret Exclusion
- Review tokens must use cryptographically random generation (at least 128 bits of entropy, e.g., 32-byte hex/base64url) and be stored hashed (e.g., SHA-256) in the database, following [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) principles.
- No plaintext or encrypted client passwords, API tokens, or private keys shall be persisted in ClientFlow.

### `NFR-02` — Data Integrity & Immutability
- Historical `WebsiteVersion`, `ReviewDecision`, and `HandoverRecord` rows shall never be overwritten on subsequent revisions.
- State transitions must execute within atomic database transactions so `project.status` and `audit_event` cannot diverge.

### `NFR-03` — Performance (Proposed Targets)
- Standard API reads/writes should complete in `< 300ms` at p95 under normal load.
- Client review page initial render should complete in `< 2.0s` on broadband connections.

### `NFR-04` — Accessibility
- Agency and client interfaces shall target [WCAG 2.2](https://www.w3.org/TR/WCAG22/) Level AA compliance: keyboard navigation, semantic landmarks, sufficient color contrast for status badges, and accessible form error messages.

### `NFR-05` — Reliability & Backups
- Production database shall have automated daily backups with point-in-time recovery (PITR) where supported by the chosen managed PostgreSQL provider.

### `NFR-06` — Observability
- All failed authorization checks, invalid state transitions, and 5xx errors shall be logged with request ID, timestamp, and sanitized context (never logging raw review tokens or session cookies).
