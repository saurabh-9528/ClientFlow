# Test Plan (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Test Strategy

- **Unit Tests:** Workflow state machine transitions, URL scheme validation, token hashing/expiry logic, handover gate checks.
- **Integration / API Tests:** End-to-end HTTP endpoint behavior, database transaction atomicity, authorization boundaries, and concurrency conflicts.
- **UI / E2E Smoke Tests:** Agency and client journeys across desktop and mobile viewports, empty states, and error states.

---

## 2. Requirement-Mapped Test Matrix

| Test ID | Category | Scenario | Expected Result | Maps To |
| --- | --- | --- | --- | --- |
| `TC-01` | Acceptance | Agency creates project with valid title & client name | `201 Created`; project in `Draft` | `FR-01` |
| `TC-02` | Validation | Agency creates project with empty title | `400 Bad Request`; no project created | `FR-01` |
| `TC-03` | Workflow | Agency submits `v1` with `https://` URL on `Draft` project | `201 Created`; `v1` created; status → `In Review` | `FR-02` |
| `TC-04` | Validation | Agency submits version with `javascript:alert(1)` URL | `400 Bad Request`; rejected | `FR-02`, `NFR-01` |
| `TC-05` | Security | Agency generates review link; verify DB stores hash, not raw token | `token_hash != raw_token`; client can access via raw token | `FR-03`, `NFR-01` |
| `TC-06` | Security | Client accesses expired review link | `410 Gone`; no project data returned | `FR-03` |
| `TC-07` | Security | Agency revokes active review link; client retries access | `403 Forbidden`; immediate invalidation | `FR-03` |
| `TC-08` | Workflow | Client submits Change Request on `v1` (`In Review`) with comment | `201 Created`; decision bound to `v1`; status → `Changes Requested` | `FR-04` |
| `TC-09` | Validation | Client submits Change Request without comment | `400 Bad Request`; status remains `In Review` | `FR-04` |
| `TC-10` | Workflow | Agency submits `v2` on `Changes Requested` project | `201 Created`; `v2` active; `v1` and `v1` feedback preserved; status → `In Review` | `FR-05`, `NFR-02` |
| `TC-11` | Workflow | Client approves `v2` (`In Review`) | `201 Created`; `approved_version_id = v2`; status → `Approved` | `FR-06` |
| `TC-12` | Edge Case | Client attempts to approve `v1` while `v2` is active | `409 Conflict`; stale version rejected | `FR-06`, `NFR-02` |
| `TC-13` | Edge Case | Two concurrent client decisions submitted for `v2` | One succeeds (`201`), second fails (`409 Conflict`) | `FR-06`, `NFR-02` |
| `TC-14` | Workflow | Agency records handover on `Approved` project referencing `v2` | `201 Created`; `HandoverRecord` linked to `v2`; status → `Handed Over` | `FR-07`, `FR-08` |
| `TC-15` | Workflow | Agency attempts handover on `Draft`, `In Review`, or `Changes Requested` project | `409 Conflict`; handover blocked | `FR-07` |
| `TC-16` | Workflow | Agency attempts handover referencing `v1` when `v2` is the approved version | `409 Conflict`; version mismatch blocked | `FR-07` |
| `TC-17` | Audit | Inspect audit timeline after full lifecycle (`v1` → changes → `v2` → approve → handover) | All events present in chronological order with actors & `version_id` | `FR-09`, `FR-10` |
| `TC-18` | Permissions | Agency User B requests or mutates Agency User A's project | `403`/`404`; strict isolation enforced | `FR-12` |
| `TC-19` | Permissions | Client token for Project A used to query Project B | Only Project A accessible; Project B unreachable | `FR-12` |
| `TC-20` | Accessibility | Keyboard-only navigation & contrast check on Client Review Portal | Meets WCAG 2.2 AA baseline | `NFR-04` |
| `TC-21` | Integrity | Attempt handover referencing a version from another project | Database composite FK / domain check rejects cross-project version | `FR-07`, `NFR-02` |
| `TC-22` | Deferred (`AD-07`) | Email notifications on state transitions (`FR-11`) | Deferred to post-MVP; agencies share links manually | `FR-11` |
| `TC-23` | Auth / Security | Valid agency login via `POST /api/auth/login` | `200 OK`; sets `HttpOnly`, `SameSite=Lax`, `Path=/` (`Secure` in prod) cookie; `AgencySession` stores `SHA-256` hash only | `FR-12`, `NFR-01` |
| `TC-24` | Auth / Security | Invalid password or unknown email on `POST /api/auth/login` | Uniform `401 Unauthorized` (`INVALID_CREDENTIALS`); no user enumeration | `FR-12`, `NFR-01`, `NFR-06` |
| `TC-25` | Auth / Security | `requireAgencySession()` with missing, malformed, or expired session | Rejected (`401 Unauthorized` / `null` session); expired sessions enforced server-side | `FR-12`, `NFR-01` |
| `TC-26` | Auth / Security | `POST /api/auth/logout` followed by replay of prior session cookie | Logout returns `200 OK` and clears cookie; replaying old cookie fails `requireAgencySession()` | `FR-12`, `NFR-01` |
| `TC-27` | Auth / Security | Login throttling and CSRF origin mismatch checks | Excessive login attempts return `429` (`Retry-After`); cross-origin `Origin` returns `403` | `NFR-01`, `NFR-06` |
| `TC-28` | Auth / Security | Shared PostgreSQL login limiter: independent IP (15) & email (5) limits, concurrency, overlap, expiry & fail-closed `503` | Parallel callers stay within threshold; older success preserves newer failures; abandoned reservations expire; store failure returns `503` with no session | `NFR-01`, `NFR-06` |
| `TC-29` | Operations / Env | `GET /api/health` DB probe (200 / 503 / timeout, `no-store`) and hosted `APP_BASE_URL` enforcement | Health returns minimal `200`/`503` without diagnostics; hosted runtime rejects missing/non-HTTPS `APP_BASE_URL` before persisting review links or audit events | `NFR-01`, `NFR-06` |
| `TC-30` | E2E / Repeatability | Repository `npm run test:e2e` (`tests/e2e-lifecycle.ts`) at `1280x800` and `375x812` | Full lifecycle (`Draft` → `Handed Over`), separate agency/client contexts, keyboard focus, zero overflow, and clean teardown pass across consecutive runs | `FR-01`–`FR-10`, `NFR-04` |
