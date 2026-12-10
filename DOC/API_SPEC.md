# API Specification (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

All endpoints follow [RFC 9110 HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110) and exchange JSON (`application/json`).

---

## 1. Error Envelope

All `4xx`/`5xx` responses return a consistent JSON structure:

```json
{
  "error": {
    "code": "INVALID_STATE_TRANSITION",
    "message": "Cannot record handover before a version is approved.",
    "requestId": "req_01J..."
  }
}
```

Common HTTP status codes:
- `400 Bad Request` — Validation failure (missing fields, invalid URL, empty change-request comment).
- `401 Unauthorized` — Missing or expired agency session.
- `403 Forbidden` — Authenticated agency user does not own project, or review link is revoked.
- `404 Not Found` — Project/version does not exist (or hidden for isolation).
- `409 Conflict` — State transition not allowed (e.g., handover before approval, decision on stale version).
- `410 Gone` — Review link has expired.
- `429 Too Many Requests` — Rate limit exceeded (e.g., login throttling).

---

## 1.1 Agency Authentication Endpoints (`FR-12`, `NFR-01`, `NFR-06`)

### `POST /api/auth/login`
- **Actor:** `agency_owner` (unauthenticated)
- **Input:** `{ "email": "owner@agency.example", "password": "..." }` (`Content-Type: application/json`)
- **Behavior:** Normalizes `email` to lowercase, verifies salted `scrypt` password hash, enforces login rate limiting, issues a fresh 256-bit opaque session token (`AgencySession` stores `SHA-256(token)` + `expires_at`), and sets `Set-Cookie` with `HttpOnly; SameSite=Lax; Path=/` (plus `Secure` when `NODE_ENV === "production"`).
- **Output (`200`):** `{ "user": { "id": "...", "email": "...", "name": "..." } }`
- **Errors:**
  - `400 Bad Request` (`INVALID_INPUT`) — Missing/invalid email or password format, or non-JSON content type.
  - `401 Unauthorized` (`INVALID_CREDENTIALS`) — Uniform response for both unknown email and wrong password.
  - `403 Forbidden` (`CSRF_REJECTED`) — Cross-origin `Origin`/`Referer` mismatch.
  - `429 Too Many Requests` (`RATE_LIMITED`) — Login throttling triggered; includes `Retry-After` header.
  - `503 Service Unavailable` (`RATE_LIMITER_UNAVAILABLE`) — Shared limiter store unavailable (fail-closed; no session issued).

### `POST /api/auth/logout`
- **Actor:** `agency_owner` (authenticated or unauthenticated)
- **Authorization / CSRF:** Validates `Origin`/`Referer` against the request host for cookie-authenticated mutations.
- **Behavior:** If a session cookie is present, hashes the token and sets `revoked_at = NOW()` on the matching `AgencySession` row. Always clears the session cookie (`Max-Age=0; HttpOnly; SameSite=Lax; Path=/`).
- **Output (`200`):** `{ "ok": true }`
- **Errors:** `403 Forbidden` (`CSRF_REJECTED`) on cross-origin mismatch.

---

## 2. Agency Endpoints (Session Authenticated)

### `POST /api/projects`
- **Actor:** `agency_owner`
- **Authorization:** Valid agency session + same-origin CSRF check.
- **Input:** `{ "title": "Acme Site", "clientName": "Acme Corp", "clientEmail": "ops@acme.example", "targetDomain": "acme.example" }` (`clientEmail` and `targetDomain` optional).
- **Behavior:** Derives `ownerId` from the authenticated session, creates `Project` in `draft` status, and writes the `project.created` `AuditEvent` in the same database transaction.
- **Output (`201`):** `{ "project": { ... } }` with `status: "draft"`.
- **Errors:** `400` (`INVALID_INPUT`), `401` (`UNAUTHORIZED`), `403` (`CSRF_REJECTED`).

### `GET /api/projects`
- **Actor:** `agency_owner`
- **Authorization:** Returns only projects where `owner_id == session.userId`.
- **Query Params (Optional):** `?status=in_review` (`draft | in_review | changes_requested | approved | handed_over`)
- **Output (`200`):** `{ "projects": [...] }`
- **Errors:** `400` (`INVALID_INPUT` for invalid `status`), `401` (`UNAUTHORIZED`).

### `GET /api/projects/:projectId`
- **Actor:** `agency_owner`
- **Authorization:** Queries by both `id == projectId` and `owner_id == session.userId`; returns uniform `404` (`PROJECT_NOT_FOUND`) for missing, malformed UUID, or cross-owner projects.
- **Output (`200`):** `{ "project": { ... }, "versions": [...], "decisions": [...], "reviewLinks": [...], "handoverRecord": null | { ... }, "auditEvents": [...] }` (`reviewLinks` metadata only, never raw tokens or `tokenHash`).
- **Errors:** `401` (`UNAUTHORIZED`), `404` (`PROJECT_NOT_FOUND`).

### `POST /api/projects/:projectId/versions`
- **Actor:** `agency_owner`
- **Authorization:** Valid agency session, same-origin CSRF check, and project owner check (`404 PROJECT_NOT_FOUND` for missing or cross-owner project). Project `status` must be `'draft'` or `'changes_requested'` (enforced with row-level `FOR UPDATE` locking).
- **Input:** `{ "previewUrl": "https://v1.acme.example", "releaseNotes": "Initial homepage and pricing" }` (`releaseNotes` optional; `previewUrl` must be an absolute `http://` or `https://` URL with no embedded credentials, stored without fetching).
- **Behavior:** Inside one database transaction, locks the project row, assigns `versionNumber = max + 1`, creates `WebsiteVersion`, updates `Project.status = "in_review"` and `Project.activeVersionId`, and writes a `version.submitted` `AuditEvent`. Prior versions and decisions remain untouched.
- **Output (`201`):** `{ "version": { ... }, "project": { ... } }` (`versionNumber: 1` or `N+1`, `project.status: "in_review"`).
- **Errors:** `400` (`INVALID_INPUT` / invalid `previewUrl`), `401` (`UNAUTHORIZED`), `403` (`CSRF_REJECTED`), `404` (`PROJECT_NOT_FOUND`), `409` (`INVALID_STATE_TRANSITION` if `in_review`, `approved`, `handed_over`, or lost concurrent race).

### `POST /api/projects/:projectId/review-links`
- **Actor:** `agency_owner`
- **Authorization:** Valid agency session, same-origin CSRF check, and project owner check (`404 PROJECT_NOT_FOUND`). Inside a `FOR UPDATE` transaction on the project, `versionId` must belong to `projectId` (`404 VERSION_NOT_FOUND`), `project.status` must be `'in_review'`, and `project.activeVersionId === versionId` (`409 INVALID_STATE_TRANSITION`).
- **Input:** `{ "versionId": "ver_uuid", "label": "Client Lead", "expiresInDays": 14 }` (`label` optional; `expiresInDays` optional integer `1..90`, default `14`).
- **Behavior:** Generates a 32-byte base64url token, stores only `SHA-256(token)` in `ReviewLink.tokenHash`, builds `reviewUrl` from `APP_BASE_URL`, writes a `review_link.created` `AuditEvent` (without token/hash) in the same transaction, and sets `Cache-Control: no-store`.
- **Output (`201`):** `{ "id": "...", "versionId": "ver_uuid", "label": "...", "reviewUrl": "<APP_BASE_URL>/review/<raw-token>", "expiresAt": "..." }` *(raw token returned once at creation)*.
- **Errors:** `400` (`INVALID_INPUT`), `401` (`UNAUTHORIZED`), `403` (`CSRF_REJECTED`), `404` (`PROJECT_NOT_FOUND` / `VERSION_NOT_FOUND`), `409` (`INVALID_STATE_TRANSITION`).

### `DELETE /api/projects/:projectId/review-links/:linkId`
- **Actor:** `agency_owner`
- **Authorization:** Valid agency session, same-origin CSRF check, project owner check (`404 PROJECT_NOT_FOUND`), and link belongs to `projectId` (`404 REVIEW_LINK_NOT_FOUND`).
- **Behavior:** Sets `revokedAt = NOW()` and writes a `review_link.revoked` `AuditEvent` in the same transaction. Repeated revocation on an already-revoked link is idempotent (`200` with the original `revokedAt`) without duplicating `AuditEvent` rows.
- **Output (`200`):** `{ "revokedAt": "..." }`
- **Errors:** `401` (`UNAUTHORIZED`), `403` (`CSRF_REJECTED`), `404` (`PROJECT_NOT_FOUND` / `REVIEW_LINK_NOT_FOUND`).

### `POST /api/projects/:projectId/handover`
- **Actor:** `agency_owner`
- **Authorization:** Valid agency session, same-origin CSRF check, and project owner check (`404 PROJECT_NOT_FOUND`). Locks the project row (`FOR UPDATE`); project `status` must be `'approved'` (`409 HANDOVER_NOT_APPROVED` / `ALREADY_HANDED_OVER`) and `approvedVersionId` must match `project.approved_version_id` (`409 HANDOVER_VERSION_MISMATCH`).
- **Input:**
  ```json
  {
    "approvedVersionId": "ver_uuid",
    "recipientName": "Jane Doe",
    "recipientEmail": "jane@acme.example",
    "credentialsTransferredExternally": true,
    "checklist": [
      { "key": "dns", "label": "DNS cutover verified", "completed": true, "note": "Optional non-secret note" }
    ],
    "artifactLinks": [
      { "label": "GitHub Repo", "url": "https://github.com/acme/site" }
    ]
  }
  ```
  *(Only allowed fields are accepted; `artifactLinks[].url` must be HTTP(S) without embedded credentials; secret-pattern inputs are rejected with `400 SECRET_PATTERN_DETECTED` without echoing submitted values.)*
- **Behavior:** Inside one transaction, creates `HandoverRecord`, updates `Project.status = "handed_over"`, and writes one `handover.recorded` `AuditEvent` (counts/IDs only, no submitted values).
- **Output (`201`):** `{ "handoverRecord": { ... }, "project": { ... } }` with `project.status: "handed_over"`.
- **Errors:** `400` (`INVALID_INPUT` / `SECRET_PATTERN_DETECTED`), `401` (`UNAUTHORIZED`), `403` (`CSRF_REJECTED`), `404` (`PROJECT_NOT_FOUND`), `409` (`HANDOVER_NOT_APPROVED` / `HANDOVER_VERSION_MISMATCH` / `ALREADY_HANDED_OVER`).

---

## 3. Client Review Endpoints (Scoped Review Token)

### `GET /api/review/:token`
- **Actor:** `client_reviewer`
- **Authorization:** Valid 32-byte `base64url` token matching `SHA-256(token)` in `ReviewLink`, non-revoked, and non-expired. Scoped strictly to `link.project_id` and `link.version_id` (`AD-05`). Response sets `Cache-Control: no-store, max-age=0` on both success and errors.
- **Output (`200`):**
  - `project`: sanitized summary `{ "title", "clientName", "status" }` (excludes `id`, `ownerId`, `clientEmail`, `activeVersionId`, `approvedVersionId`, `tokenHash`, other `ReviewLink`s, and internal `AuditEvent`s).
  - `linkedVersion`: `{ "id", "versionNumber", "previewUrl", "releaseNotes", "submittedAt", "decision" }` (always the version bound to this token, even if a newer version exists).
  - `priorVersions`: ordered array of versions with `versionNumber <= linkedVersion.versionNumber` (never exposing newer versions such as `v2` to a `v1` token) and their `decision` (`{ "decision", "reviewerName", "comment", "decidedAt" }` or `null`).
  - `canSubmitDecision`: boolean (`true` only when `project.status === "in_review"` and `project.activeVersionId === linkedVersion.id`; `false` for stale/decided/terminal links in read-only mode).
  - `handoverRecord`: sanitized summary (`{ "approvedVersionId", "recipientName", "credentialsTransferredExternally", "checklist", "artifactLinks", "handedOverAt" }`) only when `project.status === "handed_over"` and `handover.approvedVersionId === linkedVersion.id`, otherwise `null`.
- **Errors (`Cache-Control: no-store`):** `403` (`LINK_REVOKED`), `404` (`REVIEW_LINK_NOT_FOUND` for malformed or unknown token), `410` (`LINK_EXPIRED`). No project or version data returned.

### `POST /api/review/:token/decisions`
- **Actor:** `client_reviewer` (self-reported `reviewerName` per `AD-05`)
- **Authorization:** Valid 32-byte `base64url` `ReviewLink` (`SHA-256(token)`); same-origin check (`verifySameOrigin`). Inside one transaction, locks `Project` (`FOR UPDATE`) before `ReviewLink` (`FOR UPDATE`) and rechecks link existence, non-revocation, non-expiry, `project.status === 'in_review'`, `link.version_id === project.active_version_id`, and absence of a prior decision for `link.version_id`. All responses set `Cache-Control: no-store, max-age=0`.
- **Input:**
  ```json
  {
    "decision": "changes_requested",
    "reviewerName": "Jane Doe",
    "comment": "Please increase contrast on the footer links."
  }
  ```
- **Output (`201`):** `{ "decision": { "id", "versionId", "decision", "reviewerName", "comment", "decidedAt" }, "project": { "status", "approvedVersionId" } }` (`status` becomes `'changes_requested'` or `'approved'`; `approvedVersionId` set on approval).
- **Errors (`Cache-Control: no-store`):** `400` (`INVALID_INPUT` / `MISSING_FEEDBACK`), `403` (`LINK_REVOKED` / `CSRF_REJECTED`), `404` (`REVIEW_LINK_NOT_FOUND`), `410` (`LINK_EXPIRED`), `409` (`STALE_VERSION` / `DUPLICATE_DECISION` / `INVALID_STATE_TRANSITION`).

---

## 4. Operations Endpoints

### `GET /api/health`
- **Actor:** Public / platform health probe (unauthenticated)
- **Behavior:** Executes a bounded-timeout (`3000ms`) lightweight `SELECT 1` probe against PostgreSQL via Prisma. Sets `Cache-Control: no-store, max-age=0` on both `200` and `503`.
- **Output (`200`):** `{ "status": "ok", "database": "reachable" }`
- **Errors (`503`):** `SERVICE_UNAVAILABLE` (`{ "error": { "code": "SERVICE_UNAVAILABLE", "message": "Service unavailable.", "requestId": "..." } }`) with zero database details, connection strings, or stack traces.
