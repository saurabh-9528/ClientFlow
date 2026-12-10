# Security Specification (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Security Objectives

1. **Strict Project-Level Isolation:** Prevent cross-tenant/cross-project data access across both agency and client endpoints, aligned with the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
2. **Safe Review-Link Lifecycle:** Protect unauthenticated/low-friction client review links using high-entropy tokens, hashed storage, expiration, and instant revocation.
3. **Verifiable Approval History:** Preserve an immutable audit trail of who approved which exact version and when.
4. **Zero-Secret Handover Boundary:** Keep passwords, API keys, and private credentials completely out of ClientFlow records, aligned with the [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).

---

## 2. Agency Authentication & Project-Level Access Control (`FR-12`, `NFR-01`, `NFR-06`)

- **Agency Credentials & Provisioning (`AD-09`, `AD-10`):**
  - Agency accounts are provisioned via a local CLI (`npm run agency:create`) that reads the password from masked terminal input; credentials are never accepted via CLI flags, files, or logs.
  - Passwords are hashed using Node's `crypto.scrypt` with a 16-byte random salt (`scrypt$N$r$p$salt$hash`) and verified with `crypto.timingSafeEqual`.
  - `POST /api/auth/login` returns a uniform `401` (`INVALID_CREDENTIALS`) response regardless of whether the email exists.
- **Agency Sessions (`AD-11`):**
  - Login issues a fresh 256-bit (`crypto.randomBytes(32)`) opaque token stored in an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie (`Secure` in `production`).
  - PostgreSQL (`AgencySession`) persists only `SHA-256(token)`, `expires_at`, and `revoked_at`. Raw tokens, passwords, and `DATABASE_URL` are never logged or returned in API responses (`NFR-06`).
  - `requireAgencySession()` validates cookie presence, `SHA-256` lookup, `revoked_at IS NULL`, and `expires_at > NOW()` on the server.
  - `POST /api/auth/logout` revokes the server session (`revoked_at = NOW()`) and clears the cookie (`Max-Age=0`).
- **Login Throttling & CSRF Controls:**
  - `POST /api/auth/login` enforces a PostgreSQL-backed 15-minute rolling-window rate limit per client IP (15 attempts) and per normalized email (5 attempts), returning `429 Too Many Requests` (`Retry-After`) on excessive attempts.
  - Admission is atomic across both buckets (`email:...` locked before `ip:...` in deterministic order) before `scrypt` password verification, reserving short-lived (`60s`) `"pending"` slots so concurrent requests cannot bypass limits while keeping password hashing outside DB locks. Abandoned reservations expire automatically after 60 seconds, and bounded expired-row pruning keeps storage bounded.
  - On failed login, the reservation is promoted to `"failed"` (`15m` expiry). On successful login, the request's reservation is cleared from the IP bucket and only email failures created at or before the successful request's reservation timestamp are cleared (preventing an older success from erasing newer failures).
  - Bounded empty-bucket cleanup (`src/lib/rate-limit.ts`) prunes up to `100` inactive `login_rate_limit_buckets` rows (`updated_at <= now - 15m` and `NOT EXISTS` attempts) per admission using `ORDER BY key ASC ... FOR UPDATE OF b SKIP LOCKED`, preventing unbounded table growth without blocking or deadlocking concurrent callers.
  - If the limiter store is unavailable, `POST /api/auth/login` fails closed with `503 Service Unavailable` (`RATE_LIMITER_UNAVAILABLE`) without issuing a session or logging sensitive details. Hosted proxy-header trust (`x-forwarded-for` / `x-real-ip` on Vercel) requires staging verification.
  - Cookie-authenticated state-changing endpoints (`POST /api/auth/login`, `POST /api/auth/logout`) rely on `SameSite=Lax` cookies, `Content-Type: application/json` (for login), and `Origin`/`Referer` host verification (rejecting cross-origin browser requests with `403 CSRF_REJECTED`).
- **Agency Routes (`/api/projects/*`):**
  - Require an authenticated session via `requireAgencySession()`.
  - Every query and mutation scopes by `project.owner_id == session.userId` (`AD-04`).
  - Return `404` or `403` consistently without leaking project existence to unauthorized users.
- **Client Routes (`/api/review/:token/*`):**
  - Token grants access **only** to `reviewLink.project_id` and `reviewLink.version_id` (`AD-05`). Possession of the link authorizes the scoped review and does not verify the reviewer's identity.
  - Clients can only read sanitized project/version/decision views and submit a `ReviewDecision` when `project.status == 'in_review'` and `reviewLink.version_id == project.active_version_id`. Clients cannot create versions, revoke links, or record handovers.

---

## 3. Review-Link Entropy, Expiry & Revocation

- **Generation:** At least 256 bits (32 bytes) of cryptographically secure randomness (`crypto.randomBytes(32)`), encoded as URL-safe base64url.
- **Storage:** Only `SHA-256(raw_token)` is stored in `ReviewLink.token_hash`. Raw tokens are displayed once upon creation and never logged or retrievable afterward.
- **Expiry:** Every link has a mandatory `expires_at` (proposed default: 14 days; configurable max e.g. 90 days). Expired links return `410 Gone`.
- **Revocation:** Agency owners can revoke any link at any time (`revoked_at = NOW()`). Revoked links immediately return `403 Forbidden`.
- **Rate Limiting (Proposed):** Apply IP-based rate limiting on `/api/review/:token` and `/review/:token` to mitigate brute-force or abuse.

---

## 4. Approval History Integrity

- `WebsiteVersion`, `ReviewDecision`, `HandoverRecord`, and `AuditEvent` are append-only.
- Decisions are permanently bound to `version_id` and `review_link_id` so the agency can prove which link and which version were used for sign-off.
- `preview_url` validation enforces `http:` or `https:` schemes only, blocking `javascript:` and `data:` XSS vectors.

---

## 5. Secure Handling of Handover Information

- **Credential Transfer Separation:** Credential transfer is an **out-of-band activity** (e.g., via 1Password, Bitwarden, or hosting provider invite).
- **Schema Enforcement:** `HandoverRecord` contains `credentials_transferred_externally` (boolean), `checklist_json`, and `artifact_links_json` — **no password or secret fields**.
- **UI & Validation Guardrails:**
  - Handover UI displays an explicit warning prohibiting passwords/secrets.
  - Optional server-side heuristic warning/rejection if common secret patterns (e.g., `-----BEGIN PRIVATE KEY-----`) are pasted into handover notes.
