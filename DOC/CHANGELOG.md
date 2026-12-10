# Documentation Changelog

All notable changes to the ClientFlow documentation baseline are recorded in this file.

---

## [2026-12-10] — Phase 5 Follow-up: Empty Login Rate-Limit Bucket Cleanup

### Changed
- `src/lib/rate-limit.ts` — Added bounded cleanup (`LIMIT 100`) for inactive empty `login_rate_limit_buckets` rows (`updated_at <= now - 15m` and `NOT EXISTS` attempts) using `ORDER BY key ASC ... FOR UPDATE OF b SKIP LOCKED` on the existing `0003_login_rate_limits` schema.
- `tests/rate-limit.test.ts` — Added test verifying bounded batch pruning of eligible empty buckets, active bucket preservation, and combined limit enforcement during concurrent admission.
- `DOC/SECURITY.md`, `DOC/TASKS.md` — Documented bounded empty-bucket cleanup while keeping live proxy-header checks on the staging checklist.

### Verified
- `test:rate-limit` (7/7), `test:auth` (7/7), `test:e2e` (desktop `1280x800` & mobile `375x812`), `typecheck`, `lint`, and `build` — all passed against `localhost:5432/clientflow_test`.

---

## [2026-12-10] — Task 5.3: Reproducible Repository E2E Suite

### Added
- `tests/e2e-lifecycle.ts`, `npm run test:e2e`, and pinned `"playwright": "1.65.2"` devDependency (`package.json`, `package-lock.json`) — Reproducible repository Playwright E2E runner verifying `localhost:5432/clientflow_test`, current Prisma migrations, `.next/BUILD_ID`, and free `127.0.0.1:3198` port before launching an owned loopback `next start` server, waiting for `/api/health`, executing the full `1280x800` and `375x812` agency/client lifecycle, and cleaning up only synthetic fixtures (`remainingUsers=0`, `remainingProjects=0`, `remainingBuckets=0`).

### Changed
- `DOC/DEPLOYMENT.md`, `DOC/TEST_PLAN.md`, `DOC/TASKS.md` — Documented fresh-checkout Chromium/E2E setup (`npm ci`, `npx playwright install chromium`, `npx prisma migrate deploy`, `npm run build`, `npm run test:e2e`), added `TC-30`, and carried forward empty `login_rate_limit_buckets` cleanup, hosted proxy-header verification, and deferred `FR-11`.

### Verified
- Two consecutive `npm run test:e2e` runs against `localhost:5432/clientflow_test` — both passed (`desktop 1280x800` & `mobile 375x812`, zero leftover fixtures).
- `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 5.2: Health Endpoint & Production Env Hardening

### Added
- `src/lib/health.ts`, `src/app/api/health/route.ts` — Added `GET /api/health` executing a bounded-timeout (`3000ms`) `SELECT 1` probe via Prisma and returning minimal `200` or sanitized `503` (`SERVICE_UNAVAILABLE`) with `Cache-Control: no-store, max-age=0`.
- `src/lib/env.ts` — Added `isHostedRuntime()` (`VERCEL` / `VERCEL_ENV`) and `resolveAppBaseUrl()` preserving local `http://localhost:3000` fallback (including local `next start`) while enforcing valid `https://` `APP_BASE_URL` (origin-only, no credentials) in hosted runtimes.
- `tests/health-env.test.ts` (`npm run test:health-env`, `TC-29`) — Added tests for `/api/health` (`200`, `503`, timeout, `no-store`), local vs. hosted `APP_BASE_URL` validation, and zero-DB-write rejection on invalid hosted config.

### Changed
- `src/app/api/projects/[projectId]/review-links/route.ts` — Switched to `resolveAppBaseUrl()` from `src/lib/env.ts` before transaction execution.
- `.env.example`, `DOC/DEPLOYMENT.md`, `DOC/API_SPEC.md`, `DOC/SECURITY.md`, `DOC/TEST_PLAN.md`, `DOC/TASKS.md`, `package.json` — Removed stale `AUTH_SECRET` / `DEFAULT_REVIEW_LINK_EXPIRY_DAYS` instructions, documented Vercel proxy-header policy and staging checks, recorded Task 5.1 empty-bucket cleanup follow-up, and added `test:health-env`.

### Verified
- `test:health-env` (4/4), `test:review-links` (3/3), `test:auth` (7/7), `test:rate-limit` (6/6), `test` (8/8), `typecheck`, `lint`, and `build` — all passed against `localhost:5432/clientflow_test`.

---

## [2026-12-10] — Task 5.1: PostgreSQL-Backed Shared Login Rate Limiter

### Added
- `prisma/migrations/0003_login_rate_limits/migration.sql`, `prisma/schema.prisma` — Added `LoginRateLimitBucket` (`login_rate_limit_buckets`) and `LoginRateLimitAttempt` (`login_rate_limit_attempts`) tables and indexes while preserving `0001_init` and `0002_agency_sessions`.
- `tests/rate-limit.test.ts` (`npm run test:rate-limit`, `TC-28`) — Added integration tests covering independent email (5) & IP (15) limits, `Retry-After`, 15m failure expiry & 60s abandoned reservation expiry, overlapping older success preserving newer failures, concurrent admission across two independent `PrismaClient` instances, and fail-closed `503 RATE_LIMITER_UNAVAILABLE` with no session issued.

### Changed
- `src/lib/rate-limit.ts`, `src/app/api/auth/login/route.ts` — Replaced in-memory `Map` with atomic PostgreSQL admission (`reserveLoginAttempt`, `completeFailedLoginAttempt`, `completeSuccessfulLoginAttempt`, `releaseLoginAttemptReservation`, `resetLoginRateLimiter`), deterministic `email:...` → `ip:...` `FOR UPDATE` locking, 60s `"pending"` in-flight reservations outside `scrypt` verification, bounded expired-row pruning, and fail-closed `503` handling without sensitive logs.
- `tests/auth.test.ts`, `tests/projects.test.ts`, `tests/versions.test.ts`, `tests/review-links.test.ts`, `tests/phase2-integration.test.ts`, `tests/review-read.test.ts`, `tests/review-decisions.test.ts`, `tests/phase3-integration.test.ts`, `tests/handover.test.ts` — Updated `resetLoginRateLimiter()` calls to `await resetLoginRateLimiter()`.
- `DOC/SECURITY.md`, `DOC/API_SPEC.md`, `DOC/TEST_PLAN.md`, `DOC/TASKS.md`, `package.json` — Documented Task 5.1 limiter behavior, `503` contract, `TC-28`, and `test:rate-limit` script; kept hosted proxy-header trust verification on the Phase 5 roadmap.

### Verified
- `prisma migrate deploy` & `prisma migrate status` against `localhost:5432/clientflow_test` (`Database schema is up to date!`, 3 migrations).
- `test:rate-limit` (6/6), `test:auth` (7/7), `test:projects` (5/5), `test:versions` (4/4), `test:review-links` (3/3), `test:phase2` (1/1), `test:review-read` (4/4), `test:review-decisions` (4/4), `test:phase3` (1/1), `test:handover` (3/3), `test` (8/8), `prisma:validate`, `typecheck`, `lint`, and `build` — all passed.

---

## [2026-12-10] — Task 4.4: Phase 4 Closed (End-to-End Verification Passed)

### Verified
- Executed full-lifecycle Playwright Chromium verification against a temporary production server (`http://127.0.0.1:3198`, `localhost:5432/clientflow_test`) with separate `agencyContext` and `clientContext` (zero agency cookies in client context) at desktop (`1280x800`) and mobile (`375x812`), using isolated synthetic fixtures per run (`remainingUsers=0`, `remainingProjects=0` after cleanup; temporary server stopped):
  - Agency sign-in → `Draft` project creation → Project Detail → `v1` submission & review-link issuance → client `v1` change request → agency `v2` submission & review-link issuance → client `v2` approval (`v1` decision/feedback preserved in timeline; `v1` link read-only with no `v2` preview details exposed) → agency handover against `v2` (`Handed Over` status & recorded summary persisted after reload) → `v2` client link showing only documented handover summary while `v1` link cannot see it.
  - Keyboard `Tab` navigation with visible focus indicators, readable timelines, and zero horizontal overflow (`scrollWidth <= clientWidth`) verified on both desktop and mobile viewports.
- Mapped `TC-14`–`TC-17`, `TC-20`, and `TC-21` to actual evidence (`tests/handover.test.ts`, `tests/workflow.test.ts`, Playwright E2E runs, and Phase 1 PostgreSQL composite FK checks).
- Confirmed all static, database, and regression checks against `localhost:5432/clientflow_test`: `prisma:validate`, `prisma migrate status` (`Database schema is up to date!`, 2 migrations), `typecheck`, `lint`, `build`, `test` (8/8), `test:auth` (7/7), `test:projects` (5/5), `test:versions` (4/4), `test:review-links` (3/3), `test:phase2` (1/1), `test:review-read` (4/4), `test:review-decisions` (4/4), `test:phase3` (1/1), and `test:handover` (3/3) — all passed.

### Changed
- `DOC/TASKS.md` — Recorded Task 4.4 verification evidence and marked Phase 4 **Closed** while keeping the shared login rate limiter on the Phase 5 roadmap.

---

## [2026-12-10] — Task 4.3: Project Detail & Handover UI

### Added
- `src/lib/agency-project-data.ts` — Owner-scoped `loadOwnerProjectDetail()` helper excluding `tokenHash` and returning `null` for invalid/missing/cross-owner projects.
- `src/app/app/projects/[projectId]/page.tsx`, `src/components/agency/ProjectDetailClient.tsx` — Project Detail UI with version submission (`POST .../versions`), review-link issuance (one-time Copy URL in React state only, zero browser storage) & revocation (`DELETE .../review-links/:linkId`), timeline, and `Approved`-gated **Record Handover** CTA.
- `src/app/app/projects/[projectId]/handover/page.tsx`, `src/components/agency/HandoverClient.tsx` — Handover UI enforcing server-side `Approved` gate, persistent zero-secret warning, `POST .../handover` submission with validation/conflict refresh, and read-only `Handed Over` summary preserving approval history.

### Changed
- `src/components/agency/AgencyDashboardClient.tsx`, `src/app/agency.css` — Connected `/app` **Open** links to `/app/projects/:projectId` and added detail/handover styles.
- `DOC/DESIGN.md`, `DOC/TASKS.md` — Recorded Task 4.3 scope and completion.

### Verified
- Playwright Chromium checks against `http://localhost:3198` (`localhost:5432/clientflow_test`, synthetic fixtures cleaned up): 8/8 passed (`TC-03`–`TC-05`, `TC-14`–`TC-17`, `TC-20`, desktop `1280x800` & mobile `375x812`, keyboard focus, cross-owner `Project Not Found`).
- `test:handover` (3/3), `test:versions` (4/4), `test:review-links` (3/3), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all passed.

---

## [2026-12-10] — Task 4.2: Agency Login & Projects Dashboard UI

### Added
- `src/app/agency.css`, `src/app/login/page.tsx`, `src/components/agency/LoginForm.tsx` — Accessible `/login` page with `POST /api/auth/login` integration, invalid-credential/rate-limit/error feedback, and redirect to `/app`.
- `src/app/app/page.tsx`, `src/components/agency/AgencyDashboardClient.tsx` — Server-gated `/app` Projects Dashboard redirecting unauthenticated users to `/login` before querying project data, displaying owner-scoped projects with latest version, status filter, distinct empty vs. no-match states, **New Project** form (`POST /api/projects`), **Sign Out** (`POST /api/auth/logout`), and responsive desktop table / mobile cards (`375px`) without dead Task 4.3 links.

### Changed
- `next.config.ts` — Added `Cache-Control: no-store, max-age=0`, `Pragma: no-cache`, and `X-Robots-Tag: noindex, nofollow` headers on `/app/:path*` and `/login`.
- `src/app/api/projects/route.ts` — Added `latestVersionNumber` to `GET /api/projects` items.
- `DOC/DESIGN.md`, `DOC/TASKS.md` — Recorded Task 4.2 scope and completion.

### Verified
- Playwright Chromium checks against `http://localhost:3198` (`localhost:5432/clientflow_test`, synthetic fixtures cleaned up): 9/9 passed (`TC-01`, `TC-02`, `TC-20`, desktop `1280x800` & mobile `375x812`, keyboard focus, login/logout, route protection, owner isolation).
- `test:projects` (5/5), `test:auth` (7/7), `test:handover` (3/3), `test` (8/8), `typecheck`, `lint`, and `build` — all passed.

---

## [2026-12-10] — Task 4.1: Handover Recording API

### Added
- `src/app/api/projects/[projectId]/handover/route.ts` — Session-authenticated, CSRF-checked `POST /api/projects/:projectId/handover` endpoint locking the owned project (`FOR UPDATE`), enforcing `recordHandover()` rules (`Approved` status and `approvedVersionId` match), validating allowlisted checklist/HTTP(S) artifact-link fields, rejecting secret patterns (`400 SECRET_PATTERN_DETECTED`) without echoing submitted values, and atomically creating `HandoverRecord`, updating `Project.status = "handed_over"`, and emitting `handover.recorded` `AuditEvent` (`201`).
- `tests/handover.test.ts` (`npm run test:handover`) — Integration tests (`TC-14`–`TC-17`, `TC-21` API checks) covering `201` handover + full chronological audit timeline, `v2`-only client review handover summary scoping, `409`/`404`/`400` rejections with zero DB writes, and concurrent handover serialization (`201` + `409`).

### Changed
- `DOC/API_SPEC.md`, `DOC/TASKS.md`, `package.json` — Documented `POST /api/projects/:projectId/handover` contract, added `test:handover` script, and marked Task 4.1 complete.

### Verified
- `test:handover` (3/3), `test:phase3` (1/1), `test:review-decisions` (4/4), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all passed.

---

## [2026-12-10] — Task 3.4: Phase 3 Closed (TC-20 Browser & Lifecycle Verification Passed)

### Verified
- Executed `TC-20` in Playwright Chromium (isolated ephemeral context against `http://localhost:3198`, synthetic fixtures on `localhost:5432/clientflow_test` cleaned up afterward):
  - Desktop (`1280x800`, `scrollWidth=1280`) and Mobile (`375x812`, `scrollWidth=375`) layouts: **Passed** (no horizontal overflow, readable timeline, `no-referrer` preview link).
  - Keyboard focus & `Tab` order (5/5 controls with visible focus outlines) and blank-feedback `role="alert"` validation: **Passed**.
  - Interactive UI `v1` change request → agency API `v2` submission → interactive UI `v2` approval (`Approved` badge, timeline refresh, `Review Status (Read-Only)`): **Passed**.
  - Stale `v1` read-only check (no `v2` preview/notes in DOM or HTML) and neutral invalid/expired/revoked screens: **Passed**.
- Updated `DOC/TASKS.md` to mark Task 3.4 and Phase 3 **Closed**.

---

## [2026-12-10] — Task 3.4: Phase 3 Verification (TC-20 Browser Check Pending)

### Added
- `tests/phase3-integration.test.ts` (`npm run test:phase3`) — Integrated Phase 3 lifecycle suite verifying `v1` change request → `v2` submission → `v2` approval (`approvedVersionId = v2`), `v1` feedback preservation, read-only `v1` link without `v2` leakage, and `409` rejection of duplicate `v2` decisions.

### Changed
- `package.json`, `DOC/TASKS.md` — Added `test:phase3` script and recorded Phase 3 automated verification results while keeping `TC-20` and Phase 3 closure pending.

### Verified & Blocked
- **Passed:** `prisma migrate status` (`localhost:5432/clientflow_test`: `Database schema is up to date!`), `prisma validate`, `test:phase3` (1/1), `test:review-decisions` (4/4), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build`.
- **Blocked (`TC-20` & Phase 3 Closure Pending):** `chrome_devtools` MCP could not connect to Chrome (`Could not find DevToolsActivePort` at `C:\Users\karti\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`).

---

## [2026-12-10] — Task 3.3: Client Review Portal UI

### Added
- Stitch screen `ClientFlow — Client Review Portal (/review/:token)` (`projects/15143312240961127748/screens/faf156c999c8497daf61770e1ac877a2`) with fictional data, desktop + mobile preview, and read-only variant.
- `src/app/review/[token]/page.tsx`, `src/app/review/[token]/review-portal.css`, `src/components/review/ReviewPortalClient.tsx` — Server-rendered `/review/:token` portal reusing `loadScopedReviewPortalData()` and `POST /api/review/:token/decisions`, `no-referrer` external preview link, `canSubmitDecision` gating, `409` auto-refresh + conflict banner, `404`/`410`/`403` neutral error states, responsive desktop/mobile layout, and accessible labels/focus/live-region feedback.

### Changed
- `next.config.ts` — Added `Cache-Control: no-store, max-age=0`, `Pragma: no-cache`, `X-Robots-Tag: noindex, nofollow`, and `Referrer-Policy: no-referrer` headers on `/review/:path*`.
- `DOC/DESIGN.md`, `DOC/TASKS.md` — Recorded `/review/:token` states and Task 3.3 completion.

### Verified
- `next start` SSR & header probe passed for active, invalid, expired, revoked, and stale `/review/:token` states; `test:review-decisions` (4/4), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all passed. Live interactive browser/keyboard walkthrough (`TC-20`) was not run.

---

## [2026-12-10] — Task 3.2: Client Decision Submission API

### Added
- `src/app/api/review/[token]/decisions/route.ts` — `POST /api/review/:token/decisions` endpoint validating `decision`, self-reported `reviewerName`, non-blank feedback for `changes_requested` (`400 MISSING_FEEDBACK`), and same-origin requests (`403 CSRF_REJECTED`). Locks `Project` (`FOR UPDATE`) before `ReviewLink` (`FOR UPDATE`) to match agency revocation lock order, rechecks link/state/active-version/uniqueness, atomically inserts `ReviewDecision`, updates `Project.status` (and `approvedVersionId` on approval), emits `decision.changes_requested`/`decision.approved` `AuditEvent`, and returns `201` with `Cache-Control: no-store` without logging tokens or hashes.
- `tests/review-decisions.test.ts` (`npm run test:review-decisions`) — Integration tests (`TC-08`–`TC-13`) covering `v1` change request → `v2` revision → `v2` approval with `v1` history preserved, blank feedback/CSRF/invalid/expired/revoked/stale rejections with zero partial writes, simultaneous decisions across two distinct valid links to the same version, and both decision-versus-revocation orderings.

### Changed
- `DOC/API_SPEC.md`, `DOC/TASKS.md`, `package.json` — Documented `POST /api/review/:token/decisions` contract, added `test:review-decisions` script, and marked Task 3.2 complete.

### Verified
- `npm run test:review-decisions` (4/4), `npm run test:review-read` (4/4), `npm run test:phase2` (1/1), `npm run test:review-links` (3/3), `npm run test:versions` (4/4), `npm run test:projects` (5/5), `npm run test:auth` (7/7), `npm run test` (8/8), `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 3.1: Client Review Token Validation & Read API

### Added
- `src/lib/review-token.ts` — 32-byte `base64url` token format validation, `SHA-256` token hashing, `NO_STORE_HEADERS`, and `loadScopedReviewPortalData()` returning sanitized project summary, `linkedVersion`, `priorVersions` (`versionNumber <= linkedVersion.versionNumber`), `canSubmitDecision`, and `handoverRecord` (only when `handed_over` and matching `linkedVersion.id`), while excluding `ownerId`, `clientEmail`, `tokenHash`, other `ReviewLink`s, internal `AuditEvent`s, and newer versions.
- `src/app/api/review/[token]/route.ts` — Read-only `GET /api/review/:token` endpoint returning `200` on valid/stale links and `404` (`REVIEW_LINK_NOT_FOUND`), `403` (`LINK_REVOKED`), `410` (`LINK_EXPIRED`) with `Cache-Control: no-store, max-age=0` and sanitized `NFR-06` logging.
- `tests/review-read.test.ts` (`npm run test:review-read`) — Integration tests (`TC-06`, `TC-07`, `TC-19`) covering valid active links, malformed/unknown tokens, expired/revoked links, `no-store` headers, field sanitization, cross-project isolation, and stale `v1` read-only mode without leaking `v2` preview URLs or release notes.

### Changed
- `DOC/API_SPEC.md`, `DOC/TASKS.md`, `package.json` — Aligned `GET /api/review/:token` contract, added `test:review-read` script, and marked Task 3.1 complete.

### Verified
- `npm run test:review-read` (4/4), `npm run test:phase2` (1/1), `npm run test:review-links` (3/3), `npm run test:versions` (4/4), `npm run test:projects` (5/5), `npm run test:auth` (7/7), `npm run test` (8/8), `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 2.5: Phase 2 Integration Verification & Closure

### Added
- `tests/phase2-integration.test.ts` (`npm run test:phase2`) — End-to-end Phase 2 agency integration suite covering Agency A login → `Draft` project creation → `v1` submission (`In Review`, `activeVersionId = v1`) → `v1`-bound review link issuance → Agency B cross-owner isolation (`GET`, `POST`, `DELETE` denied with `404` and zero DB side effects) → link revocation (`revokedAt` persisted) → logout and `401` rejection of replayed session cookies on protected routes (`TC-01`–`TC-05`, `TC-18`).

### Changed
- `package.json`, `DOC/TASKS.md` — Added `test:phase2` script, recorded `TC-01`–`TC-05` and `TC-18` test mapping, and marked Phase 2 **Closed**.

### Verified
- `prisma migrate status` (`localhost:5432/clientflow_test`: `Database schema is up to date!`), `prisma validate`, `npm run test:phase2` (1/1), `npm run test:review-links` (3/3), `npm run test:versions` (4/4), `npm run test:projects` (5/5), `npm run test:auth` (7/7), `npm run test` (8/8), `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 2.4: Review Link Generation & Revocation

### Added
- `src/app/api/projects/[projectId]/review-links/route.ts` — Session-authenticated, CSRF-checked `POST /api/projects/:projectId/review-links` locking the project row (`FOR UPDATE`), verifying project ownership (`404`), version membership (`404`), and eligibility (`project.status === "in_review"` && `activeVersionId === versionId`, else `409`), generating a 32-byte base64url token, persisting only `SHA-256(token)` + expiry, building `reviewUrl` from `APP_BASE_URL`, emitting `review_link.created` `AuditEvent` (without token/hash), and returning `201` with `Cache-Control: no-store, max-age=0`.
- `src/app/api/projects/[projectId]/review-links/[linkId]/route.ts` — Session-authenticated, CSRF-checked `DELETE /api/projects/:projectId/review-links/:linkId` revoking `revokedAt` and emitting `review_link.revoked` `AuditEvent` in one transaction, with idempotent `200` handling on repeat revocation (no duplicate audit events).
- `tests/review-links.test.ts` (`npm run test:review-links`) — Integration tests (`TC-05`) covering token entropy, SHA-256 hash persistence, `Cache-Control: no-store`, absence of raw tokens from DB/audit/reads, `401`/`403`/`404`/`400`/`409` rejections with zero DB writes, and idempotent revocation.

### Changed
- `.env.example`, `DOC/API_SPEC.md`, `DOC/TASKS.md`, `package.json` — Documented `APP_BASE_URL`, aligned Task 2.4 contract, added `test:review-links` script, and marked Task 2.4 & Phase 2 complete.

### Verified
- `npm run test:review-links` (3/3), `npm run test:versions` (4/4), `npm run test:projects` (5/5), `npm run test:auth` (7/7), `npm run test` (8/8), `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 2.3: Website Version Submission API

### Added
- `src/app/api/projects/[projectId]/versions/route.ts` — Session-authenticated, CSRF-checked `POST /api/projects/:projectId/versions` endpoint enforcing owner isolation (`404` uniform response), strict `http://`/`https://` `previewUrl` validation (rejecting malformed URLs, other schemes, and embedded credentials without fetching), and `SELECT ... FOR UPDATE` row-level locking inside `prisma.$transaction` to serialize concurrent submissions (`201` winner / `409` loser) and atomically create `WebsiteVersion`, update `Project.status = "in_review"` + `activeVersionId`, and emit `version.submitted` `AuditEvent`.
- `tests/versions.test.ts` (`npm run test:versions`) — Integration tests (`TC-03`, `TC-04`, `TC-10`) covering auth/CSRF/cross-owner `404`, invalid URL rejection with zero DB writes, `Draft → v1` and `Changes Requested → v2` with preservation of `v1` and its decision, `409` from `In Review`/`Approved`/`Handed Over`, and concurrent submission serialization.

### Changed
- `src/domain/workflow.ts` — Tightened `isValidHttpUrl()` to reject embedded credentials (`username`/`password`) and empty hostnames.
- `DOC/TASKS.md`, `DOC/API_SPEC.md`, `package.json` — Documented Task 2.3 scope, concurrency safeguard, and added `test:versions` script; kept the shared login rate-limiter replacement on the Phase 5 roadmap.

### Verified
- `npm run test:versions` (4/4), `npm run test:projects` (5/5), `npm run test:auth` (7/7), `npm run test` (8/8), `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 2.2: Project APIs & Owner Isolation

### Added
- `src/app/api/projects/route.ts` — Session-authenticated `POST /api/projects` (CSRF-checked, validates `title`, `clientName`, optional `clientEmail` and `targetDomain`, creates `Project` in `draft` + `project.created` `AuditEvent` in one transaction) and `GET /api/projects` (owner-scoped list with optional `?status=` filter).
- `src/app/api/projects/[projectId]/route.ts` — Session-authenticated `GET /api/projects/:projectId` querying by both `id` and `ownerId`, returning uniform `404` (`PROJECT_NOT_FOUND`) for missing, invalid, or cross-owner projects, and excluding `ReviewLink.tokenHash`.
- `tests/projects.test.ts` (`npm run test:projects`) — Integration tests (`TC-01`, `TC-02`, `TC-18`) covering `401` on all three routes, `201` transactional creation + `AuditEvent`, `400`/`403` rejection with zero DB side effects, owner-only listing + `?status=` filtering, and `404` cross-owner isolation.

### Changed
- `DOC/TASKS.md`, `DOC/API_SPEC.md`, `package.json` — Aligned `:projectId` route parameter naming, documented `POST/GET /api/projects` and `GET /api/projects/:projectId` behavior, and added `test:projects` script.

### Verified
- `npm run test:projects` (5/5), `npm run test:auth` (7/7), `npm run test` (8/8), `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Task 2.1: Agency Authentication & Session Middleware

### Added
- `DOC/DECISIONS.md` — Recorded `AD-09` (salted `scrypt` password hashing), `AD-10` (local CLI provisioning with masked input; public registration deferred; single-owner model allows separate agency accounts), and `AD-11` (opaque 256-bit `HttpOnly` session cookie with `SHA-256` hash + expiry in PostgreSQL).
- `prisma/migrations/0002_agency_sessions/migration.sql` — Added `agency_sessions` table (`token_hash` unique, `user_id` FK to `agency_users`, `expires_at`, `revoked_at`) while preserving `0001_init`.
- `src/lib/api-error.ts`, `src/lib/password.ts`, `src/lib/rate-limit.ts`, `src/lib/csrf.ts`, `src/lib/auth.ts`, `src/lib/agency-provisioning.ts` — Auth foundation, `requireAgencySession()` guard, sliding-window login throttling, `Origin`/`Referer` CSRF checks, and sanitized `NFR-06` logging.
- `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts` — Agency login and logout endpoints using the documented API error envelope.
- `scripts/create-agency-user.ts` (`npm run agency:create`) — Interactive local CLI for provisioning agency accounts with masked password input and duplicate-account rejection.
- `tests/auth.test.ts` (`npm run test:auth`) — Integration tests (`TC-23`–`TC-27`) covering provisioning, cookie flags (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production), uniform `401` on wrong password/unknown email, `requireAgencySession()` on valid/missing/expired sessions, logout + replay blocking, CSRF, and throttling.

### Changed
- `DOC/ARCHITECTURE.md`, `DOC/DATA_MODEL.md`, `DOC/API_SPEC.md`, `DOC/SECURITY.md`, `DOC/TEST_PLAN.md`, `DOC/TASKS.md` — Aligned with `AD-09`–`AD-11` and mapped Task 2.1 to `FR-12`, `NFR-01`, `NFR-06`.
- `prisma/schema.prisma`, `package.json` — Added `AgencySession` model, `agency:create` script, and `test:auth` script.

### Verified
- Applied `0002_agency_sessions` to `localhost:5432/clientflow_test` (`prisma migrate deploy` + `prisma migrate status`: `Database schema is up to date!`).
- `npm run test` (8/8), `npm run test:auth` (7/7), `npm run prisma:validate`, `npm run typecheck`, `npm run lint`, and `npm run build` — all passed.

---

## [2026-12-10] — Phase 1 Closed (PostgreSQL Migration & Constraints Verified)

### Fixed
- `prisma/migrations/0001_init/migration.sql` — Stripped UTF-8 BOM so PostgreSQL executes the migration cleanly.

### Verified
- Applied `0001_init` to `localhost:5432/clientflow_test` via `prisma migrate deploy` and confirmed `Database schema is up to date!` via `prisma migrate status`.
- Verified all 8 PostgreSQL schema constraints with synthetic fixtures and transaction rollback (`website_versions_project_id_version_number_key`, `review_links_token_hash_key`, `review_decisions_version_id_key`, `handover_records_project_id_key`, and cross-project composite FKs on `ReviewLink`, `ReviewDecision`, and `HandoverRecord`).
- Updated `DOC/TASKS.md` to mark Phase 1 **Closed**.

---

## [2026-12-10] — Phase 1 Closure Check (PostgreSQL Verification Pending)

### Checked
- Verified local PostgreSQL installation (`C:\Program Files\PostgreSQL\16` and `19`) and readiness on `localhost:5432` (`pg_isready.exe` accepting connections).
- Confirmed `.env` and `DATABASE_URL` are not configured and no confirmed disposable local test database is authorized yet; stopped before any database write.
- Updated `DOC/TASKS.md` to keep Phase 1 PostgreSQL migration and constraint verification open until a disposable database target is configured.

---

## [2026-12-09] — Phase 1 Foundation, Schema & Pure Workflow

### Changed
- `DOC/DECISIONS.md` — Recorded owner-approved decisions `AD-03`–`AD-08` (`OQ-01`–`OQ-06`), keeping managed PostgreSQL provider explicitly TBD.
- `DOC/ARCHITECTURE.md`, `DOC/PRD.md`, `DOC/SRS.md`, `DOC/WORKFLOW.md`, `DOC/DATA_MODEL.md`, `DOC/API_SPEC.md`, `DOC/SECURITY.md`, `DOC/DEPLOYMENT.md`, `DOC/TEST_PLAN.md`, `DOC/TASKS.md` — Aligned with approved stack (Next.js App Router, TypeScript, PostgreSQL, Prisma), single-owner MVP, version-specific opaque review links, immutable approvals, and post-MVP deferral of `FR-11`.

### Added
- `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `.gitignore`, `.env.example`, `prisma.config.ts` — Minimal Next.js App Router, TypeScript, and Prisma foundation.
- `src/app/layout.tsx`, `src/app/page.tsx`, `src/lib/prisma.ts` — Minimal App Router entry and Prisma client singleton.
- `prisma/schema.prisma`, `prisma/migrations/migration_lock.toml`, `prisma/migrations/0001_init/migration.sql` — Relational schema and initial PostgreSQL migration SQL (validated via `prisma validate` and `prisma migrate diff`; live PostgreSQL application pending).
- `src/domain/workflow.ts`, `tests/workflow.test.ts` — Pure deterministic workflow state machine and unit tests.

---

## [2026-12-09] — Initial Documentation Baseline

### Added
- `DOC/README.md` — Documentation index, reading order, and document inventory.
- `DOC/PRD.md` — Product problem statement, roles, proposed MVP scope, exclusions, and success criteria.
- `DOC/SRS.md` — Numbered functional (`FR-01`–`FR-12`) and non-functional (`NFR-01`–`NFR-06`) requirements with acceptance criteria.
- `DOC/WORKFLOW.md` — Canonical lifecycle (`Draft → In Review → Changes Requested → In Review → Approved → Handed Over`), actors, and transition rules.
- `DOC/ARCHITECTURE.md` — Proposed system components, data flow, stack options, and directory structure.
- `DOC/DATA_MODEL.md` — Proposed relational entities, constraints, and immutability rules.
- `DOC/API_SPEC.md` — Proposed HTTP endpoints, authorization, payloads, and error responses.
- `DOC/DESIGN.md` — Screen inventory, agency/client journeys, responsive behavior, empty states, and error states.
- `DOC/SECURITY.md` — Project-level isolation, review-link token lifecycle, approval integrity, and zero-secret handover rules.
- `DOC/TEST_PLAN.md` — Requirement-mapped test cases (`TC-01`–`TC-20`).
- `DOC/DEPLOYMENT.md` — Proposed environments, configuration categories, and release verification checklist.
- `DOC/TASKS.md` — Phased implementation roadmap (`Phase 1`–`Phase 5`).
- `DOC/DECISIONS.md` — Approved decisions, working assumptions, and open questions.
- `DOC/CHANGELOG.md` — Documentation changelog initialized.
