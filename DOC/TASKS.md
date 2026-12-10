# Implementation Roadmap & Tasks (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

> [!IMPORTANT]
> Implementation has **not** started. Phase 1 requires owner sign-off on the open architecture and scope decisions in [DECISIONS.md](./DECISIONS.md).

---

## Phase 1 — Foundation, Schema & Core Workflow Domain *(Closed — 2026-12-10)*
- **Prerequisites:** Owner approvals `AD-03`–`AD-08` recorded in [DECISIONS.md](./DECISIONS.md).
- **Deliverables:**
  - Local Git repository initialized (`git init`, no commits/remotes) and Next.js App Router + TypeScript + `npm` (`package-lock.json`) foundation scaffolded.
  - Prisma schema (`prisma/schema.prisma`), `prisma.config.ts`, and initial SQL migration (`prisma/migrations/0001_init/migration.sql`) covering `AgencyUser`, `Project`, `WebsiteVersion`, `ReviewLink`, `ReviewDecision`, `HandoverRecord`, and `AuditEvent`.
  - Pure deterministic workflow state machine (`src/domain/workflow.ts`) enforcing `Draft → In Review → Changes Requested → In Review → Approved → Handed Over`.
  - Unit tests (`tests/workflow.test.ts`) covering the full happy path and invalid/edge cases (`TC-03`, `TC-04`, `TC-06`–`TC-16`, `TC-18`, `TC-19`).
- **Verification & Closure (2026-12-10):**
  - Application & Build: `prisma validate`, `prisma generate`, `npm run test` (8/8 pass), `npm run typecheck`, `npm run lint`, `npm run build` — all **Passed**.
  - Live PostgreSQL (`localhost:5432/clientflow_test`): Stripped UTF-8 BOM from `0001_init/migration.sql`, ran `migrate deploy` and `migrate status` (`Database schema is up to date!`, `0001_init` applied).
  - PostgreSQL Constraint Checks: All 8 synthetic fixture checks passed (positive multi-project `v1`, `23505` uniqueness rejections for version/project, token hash, decision/version, handover/project, and `23503` cross-project FK rejections for `ReviewLink`, `ReviewDecision`, and `HandoverRecord`). Phase 1 is **Closed**.

## Phase 2 — Agency Authentication & Project/Version APIs *(Closed — 2026-12-10)*
- **Prerequisites:** Phase 1 complete.
- **Deliverables:**
  - **Task 2.1 — Agency Authentication & Session Middleware (`FR-12`, `NFR-01`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - Decisions `AD-09`–`AD-11` recorded in [DECISIONS.md](./DECISIONS.md) and aligned across `ARCHITECTURE.md`, `DATA_MODEL.md`, `API_SPEC.md`, `SECURITY.md`, and `TEST_PLAN.md`.
    - `AgencySession` model + `0002_agency_sessions` Prisma migration applied to `localhost:5432/clientflow_test` (`Database schema is up to date!`).
    - Local CLI provisioning (`npm run agency:create` -> `scripts/create-agency-user.ts`) with masked password input and duplicate rejection without overwriting existing credentials.
    - `POST /api/auth/login`, `POST /api/auth/logout`, reusable `requireAgencySession()` guard, sliding-window login throttling, and `SameSite=Lax` + `Origin`/`Referer` CSRF controls.
    - Verification: `npm run test` (8/8 pass), `npm run test:auth` (7/7 pass against `localhost:5432/clientflow_test`), `npm run prisma:validate`, `npm run typecheck`, `npm run lint`, and `npm run build` — all **Passed** (note: `test:auth`, `migrate deploy`, and `next build` require running outside the Windows sandbox for local PostgreSQL TCP and Turbopack junction creation).
  - **Task 2.2 — Project APIs & Owner Isolation (`FR-01`, `FR-09`, `FR-10`, `FR-12`, `NFR-02`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - `POST /api/projects` (session-authenticated, CSRF-checked, transactional `Project` creation in `draft` + `project.created` `AuditEvent`).
    - `GET /api/projects` (owner-scoped list with optional `?status=` filter).
    - `GET /api/projects/:projectId` (owner-scoped detail returning uniform `404` for missing or cross-owner projects).
    - Verification: `npm run test:projects` (5/5 pass against `localhost:5432/clientflow_test`), `npm run test:auth` (7/7 pass), `npm run test` (8/8 pass), `npm run typecheck`, `npm run lint`, and `npm run build` — all **Passed**.
  - **Task 2.3 — Website Version Submission API (`FR-02`, `FR-05`, `FR-09`, `NFR-01`, `NFR-02`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - `POST /api/projects/:projectId/versions` (session-authenticated, CSRF-checked, owner-scoped with uniform `404`, strict `http:`/`https:` `previewUrl` validation without embedded credentials or fetching, `SELECT ... FOR UPDATE` concurrency guard returning `409` on conflict, atomic `WebsiteVersion` + `Project` + `version.submitted` `AuditEvent`).
    - Verification: `npm run test:versions` (4/4 pass against `localhost:5432/clientflow_test`), `npm run test:projects` (5/5 pass), `npm run test:auth` (7/7 pass), `npm run test` (8/8 pass), `npm run typecheck`, `npm run lint`, and `npm run build` — all **Passed**.
  - **Task 2.4 — Review Link Generation & Revocation (`FR-03`, `FR-09`, `FR-12`, `NFR-01`, `NFR-02`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - `POST /api/projects/:projectId/review-links` (32-byte base64url token, `SHA-256` hash persisted, `APP_BASE_URL` link, `Cache-Control: no-store`, transactional `FOR UPDATE` eligibility check + `review_link.created` `AuditEvent`).
    - `DELETE /api/projects/:projectId/review-links/:linkId` (transactional revocation + `review_link.revoked` `AuditEvent`, idempotent repeat revocation without duplicate audit events).
    - Verification: `npm run test:review-links` (3/3 pass against `localhost:5432/clientflow_test`), `npm run test:versions` (4/4 pass), `npm run test:projects` (5/5 pass), `npm run test:auth` (7/7 pass), `npm run test` (8/8 pass), `npm run typecheck`, `npm run lint`, and `npm run build` — all **Passed**.
  - **Task 2.5 — Phase 2 Integration Verification & Closure *(Closed — 2026-12-10)*:**
    - Added end-to-end integration suite (`tests/phase2-integration.test.ts`, `npm run test:phase2`) verifying Agency A login → project creation (`Draft`) → `v1` submission (`In Review`, `activeVersionId = v1`) → review-link issuance → Agency B cross-owner isolation (zero DB side effects) → link revocation → logout & post-logout cookie replay rejection (`401`).
    - Requirement test mapping: `TC-01` (`test:projects`, `test:phase2`), `TC-02` (`test:projects`), `TC-03` (`test:versions`, `test:phase2`, `test`), `TC-04` (`test:versions`, `test`), `TC-05` (`test:review-links`, `test:phase2`), `TC-18` (`test:projects`, `test:versions`, `test:review-links`, `test:phase2`, `test`).
    - Full Phase 2 verification against `localhost:5432/clientflow_test`: `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `prisma validate`, `prisma migrate status` (`Database schema is up to date!`), `typecheck`, `lint`, and `build` — all **Passed**. Phase 2 is **Closed**.
- **Completion Criteria:** Agency can create projects, submit `v1`, and manage review links; cross-tenant access is blocked. *(Met — 2026-12-10)*

## Phase 3 — Client Review Portal & Decision Flow *(Closed — 2026-12-10)*
- **Prerequisites:** Phase 2 complete.
- **Deliverables:**
  - **Task 3.1 — Client Review Token Validation & Read API (`FR-03`, `FR-09`, `FR-10`, `FR-12`, `NFR-01`, `NFR-06`) *(In Progress)*:**
    - `GET /api/review/:token` (32-byte `base64url` validation, `SHA-256` lookup, `404`/`403`/`410` neutral errors, `Cache-Control: no-store`, sanitized project summary + `linkedVersion` + `priorVersions` with `versionNumber <= linkedVersion.versionNumber`, read-only mode for stale links without exposing newer versions).
    - Integration tests (`TC-06`, `TC-07`, `TC-19`).
  - **Task 3.2 — Client Decision Submission API (`FR-04`, `FR-06`, `FR-09`, `FR-12`, `NFR-01`, `NFR-02`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - `POST /api/review/:token/decisions` (`src/app/api/review/[token]/decisions/route.ts`): same-origin check, `no-store` headers, `Project FOR UPDATE` → `ReviewLink FOR UPDATE` lock order, atomic `ReviewDecision` + `Project` + `AuditEvent`.
    - Verification: `npm run test:review-decisions` (4/4 pass covering `TC-08`–`TC-13`, concurrent decisions across links, and both decision-vs-revocation orderings against `localhost:5432/clientflow_test`), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all **Passed**.
  - **Task 3.3 — Client Review Portal UI (`FR-03`, `FR-04`, `FR-06`, `FR-09`, `FR-10`, `NFR-04`) *(Complete — 2026-12-10)*:**
    - Stitch Client Review Portal screen created in project `15143312240961127748` (`screens/faf156c999c8497daf61770e1ac877a2`).
    - Next.js `/review/:token` (`next.config.ts`, `src/app/review/[token]/page.tsx`, `src/app/review/[token]/review-portal.css`, `src/components/review/ReviewPortalClient.tsx`): reuses `loadScopedReviewPortalData()` and `POST /api/review/:token/decisions`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `rel="noopener noreferrer"` + `referrerPolicy="no-referrer"` on preview link, text-only notes/comments, `canSubmitDecision` gating, `409` refresh + explanation, `404`/`410`/`403` states, visible labels, `:focus-visible`, and `role="alert"`/`role="status"`.
    - Verification: `next start` SSR & header probe passed for active, invalid, expired, revoked, and stale routes; `test:review-decisions` (4/4), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all **Passed** (live interactive browser/keyboard walkthrough `TC-20` not run).
  - **Task 3.4 — Phase 3 Verification & Closure *(Closed — 2026-12-10)*:**
    - Integrated lifecycle suite (`tests/phase3-integration.test.ts`, `npm run test:phase3`) **Passed** (1/1): `v1` change request → `v2` submission → `v2` approval (`approvedVersionId = v2`), `v1` decision/feedback preserved, `v1` link read-only without exposing `v2` preview/notes, duplicate `v2` decision rejected `409`.
    - `TC-20` real-browser verification (Playwright Chromium in isolated profile against `http://localhost:3198`) **All 8/8 Passed**:
      - Desktop (`1280x800`, `scrollWidth=1280`) and Mobile (`375x812`, `scrollWidth=375`) layouts with zero horizontal overflow, readable timeline, and `no-referrer` preview link.
      - Keyboard focus & `Tab` order across all 5 interactive controls with visible focus outlines; blank-feedback `role="alert"` validation.
      - UI `v1` change request → `v2` API submission → UI `v2` approval (`Approved` badge, timeline refresh, `Review Status (Read-Only)` lock).
      - Stale `v1` read-only view without exposing `v2` preview/notes; neutral `404`/`410`/`403` error screens.
    - All automated regression checks against `localhost:5432/clientflow_test` **Passed**: `test:phase3` (1/1), `test:review-decisions` (4/4), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `prisma validate`, `prisma migrate status` (`Database schema is up to date!`), `typecheck`, `lint`, and `build`. Phase 3 is **Closed**.
- **Completion Criteria:** Client can request changes (`v1`), agency can submit `v2`, and client can approve `v2` with full history preserved. *(Met — 2026-12-10)*

## Phase 4 — Handover Record & Agency Dashboard UI *(Closed — 2026-12-10)*
- **Prerequisites:** Phase 3 complete.
- **Deliverables:**
  - **Task 4.1 — Handover Recording API (`FR-07`, `FR-08`, `FR-09`, `FR-12`, `NFR-01`, `NFR-02`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - `POST /api/projects/:projectId/handover` (`src/app/api/projects/[projectId]/handover/route.ts`): session/CSRF/owner checks, `FOR UPDATE` lock, `recordHandover()` rules, strict allowlist for checklist & HTTP(S) artifact links, secret-pattern rejection (`400 SECRET_PATTERN_DETECTED`) without echoing submitted values, atomic `HandoverRecord` + `Project.status = "handed_over"` + `handover.recorded` `AuditEvent`.
    - Verification (`TC-14`–`TC-17`, `TC-21` API checks): `test:handover` (3/3), `test:phase3` (1/1), `test:review-decisions` (4/4), `test:review-read` (4/4), `test:phase2` (1/1), `test:review-links` (3/3), `test:versions` (4/4), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all **Passed** (UI checks reserved for Tasks 4.2–4.4).
  - **Task 4.2 — Agency Login & Projects Dashboard UI (`FR-01`, `FR-10`, `FR-12`, `NFR-04`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - `/login` (`src/app/login/page.tsx`, `src/components/agency/LoginForm.tsx`) with accessible email/password form (`POST /api/auth/login`), invalid-credential/rate-limit/error feedback, and redirect to `/app`.
    - `/app` (`src/app/app/page.tsx`, `src/components/agency/AgencyDashboardClient.tsx`) server-gated via `getOptionalAgencySession()` (`redirect('/login')` when unauthenticated), `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow` headers, **Sign Out** (`POST /api/auth/logout`), owner-scoped project list with `latestVersionNumber`, status filter, distinct empty vs. no-match states, and **New Project** creation (`POST /api/projects`), without dead links to Task 4.3 Project Detail.
    - Verification (`TC-01`, `TC-02`, `TC-20`): Playwright Chromium checks against `http://localhost:3198` (`localhost:5432/clientflow_test`) **All 9/9 Passed** (unauthenticated redirect, keyboard focus + invalid login `role="alert"`, valid login, empty state, blank project `role="alert"`, `Draft` creation + display, status filter + no-match distinction, `1280x800` & `375x812` zero overflow, logout & cross-owner isolation); `test:projects` (5/5), `test:auth` (7/7), `test:handover` (3/3), `test` (8/8), `typecheck`, `lint`, and `build` — all **Passed**.
  - **Task 4.3 — Project Detail & Handover UI (`FR-02`, `FR-03`, `FR-05`, `FR-07`–`FR-10`, `NFR-04`) *(Complete — 2026-12-10)*:**
    - Connected `/app` **Open** action to `/app/projects/:projectId`.
    - `/app/projects/:projectId` (`src/lib/agency-project-data.ts`, `src/app/app/projects/[projectId]/page.tsx`, `src/components/agency/ProjectDetailClient.tsx`): server-gated + owner-scoped (`Project Not Found` neutral state for missing/cross-owner), version submission (`POST .../versions`), review-link issuance (one-time copyable URL in React state only, never browser storage/logs) + metadata-only revocation (`DELETE .../review-links/:linkId`), timeline, and **Record Handover** CTA gated to `Approved`.
    - `/app/projects/:projectId/handover` (`src/app/app/projects/[projectId]/handover/page.tsx`, `src/components/agency/HandoverClient.tsx`): server-gated + owner-scoped + `Approved` gate, persistent zero-secret warning, recipient/checklist/artifact-links/external-transfer form (`POST .../handover`), conflict refresh, and read-only `Handed Over` summary.
    - Verification (`TC-03`–`TC-05`, `TC-14`–`TC-17`, `TC-20`): Playwright Chromium checks against `http://localhost:3198` (`localhost:5432/clientflow_test`) **All 8/8 Passed** (dashboard → detail nav, approval gate on detail & direct `/handover`, `v1` submission, one-time link issuance/zero browser storage/revocation, `1280x800` & `375x812` zero overflow + focus, blank & secret-pattern rejection without echoing secrets, valid handover completion & preserved approval history, cross-owner `Project Not Found` on direct URLs); `test:handover` (3/3), `test:versions` (4/4), `test:review-links` (3/3), `test:projects` (5/5), `test:auth` (7/7), `test` (8/8), `typecheck`, `lint`, and `build` — all **Passed**.
  - **Task 4.4 — Phase 4 End-to-End Verification & Closure *(Closed — 2026-12-10)*:**
    - Full lifecycle Playwright Chromium verification against temporary `next start` (`http://127.0.0.1:3198`, `localhost:5432/clientflow_test`) with separate `agencyContext` and `clientContext` (zero agency session cookies in client context) at desktop (`1280x800`) and mobile (`375x812`), using isolated synthetic fixtures per run (cleaned up afterward: `remainingUsers=0`, `remainingProjects=0`; temporary server stopped):
      - Agency sign-in → `Draft` project creation → Project Detail → `v1` submission & review-link generation → client `v1` change request → agency `v2` submission & review-link generation → client `v2` approval (`v1` decision/feedback preserved in timeline; `v1` link read-only with no `v2` preview details exposed) → agency handover against `v2` (`Handed Over` status & recorded summary persisted after reload) → `v2` client link showing only documented handover summary while `v1` link cannot see it.
      - Keyboard `Tab` access with visible focus indicators, readable timelines, and zero horizontal overflow (`scrollWidth <= clientWidth`) verified on both viewports.
    - Requirement test mapping: `TC-14` (`test:handover`, `test`, Playwright E2E), `TC-15` (`test:handover`, `test`, Playwright E2E `Draft` gate), `TC-16` (`test:handover`, `test`), `TC-17` (`test:handover`, Playwright E2E timeline), `TC-20` (Playwright desktop `1280x800` & mobile `375x812` keyboard/focus & zero-overflow checks), `TC-21` (`test:handover`, Phase 1 PostgreSQL composite FK checks).
    - Full Phase 4 regression & build verification against `localhost:5432/clientflow_test`: `prisma:validate`, `prisma migrate status` (`Database schema is up to date!`, 2 migrations), `typecheck`, `lint`, `build`, `test` (8/8), `test:auth` (7/7), `test:projects` (5/5), `test:versions` (4/4), `test:review-links` (3/3), `test:phase2` (1/1), `test:review-read` (4/4), `test:review-decisions` (4/4), `test:phase3` (1/1), and `test:handover` (3/3) — all **Passed**. Phase 4 is **Closed**.
- **Completion Criteria:** Full end-to-end lifecycle (`Draft` → `Handed Over`) works across desktop and mobile viewports. *(Met — 2026-12-10)*

## Phase 5 — Staging Verification, Notifications (Optional) & Production Launch
- **Prerequisites:** Phase 4 complete.
- **Deliverables:**
  - **Task 5.1 — PostgreSQL-Backed Shared Login Rate Limiter (`NFR-01`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - Added `LoginRateLimitBucket` and `LoginRateLimitAttempt` to `prisma/schema.prisma` and applied `prisma/migrations/0003_login_rate_limits/migration.sql` to `localhost:5432/clientflow_test` (`Database schema is up to date!`, 3 migrations; `0001_init` and `0002_agency_sessions` preserved).
    - Replaced in-memory `Map` in `src/lib/rate-limit.ts` with atomic PostgreSQL admission (`reserveLoginAttempt()`, `completeFailedLoginAttempt()`, `completeSuccessfulLoginAttempt()`, `releaseLoginAttemptReservation()`, `resetLoginRateLimiter()`), deterministic `FOR UPDATE` bucket lock ordering (`email:...` before `ip:...`), 60s `"pending"` in-flight reservations outside `scrypt` password verification, 15m `"failed"` rolling window (15/IP, 5/normalized email, `429` + `Retry-After`), `createdAt <= reservedAt` email clearing on success so older successes cannot erase newer failures, bounded expired-row pruning, and fail-closed `503 RATE_LIMITER_UNAVAILABLE` in `src/app/api/auth/login/route.ts` when the limiter store is unavailable.
    - Verification (`TC-27`, `TC-28` against `localhost:5432/clientflow_test`): `test:rate-limit` (6/6), `test:auth` (7/7), `test:projects` (5/5), `test:versions` (4/4), `test:review-links` (3/3), `test:phase2` (1/1), `test:review-read` (4/4), `test:review-decisions` (4/4), `test:phase3` (1/1), `test:handover` (3/3), `test` (8/8), `prisma:validate`, `typecheck`, `lint`, and `build` — all **Passed**.
    - Hosted proxy-header trust (`x-forwarded-for` / `x-real-ip` on Vercel) remains on the Phase 5 staging verification roadmap.
  - **Task 5.2 — Health Endpoint & Production Env Hardening (`NFR-01`, `NFR-06`) *(Complete — 2026-12-10)*:**
    - Added `GET /api/health` (`src/app/api/health/route.ts`, `src/lib/health.ts`) running a bounded-timeout (`3000ms`) `SELECT 1` probe via Prisma, returning minimal `200` (`{ status: "ok", database: "reachable" }`) or sanitized `503` (`SERVICE_UNAVAILABLE`) with `Cache-Control: no-store, max-age=0` on both outcomes.
    - Hardened `APP_BASE_URL` (`src/lib/env.ts`, `src/app/api/projects/[projectId]/review-links/route.ts`): preserves `http://localhost:3000` fallback for local dev/test and local `next start` (`NODE_ENV=production` without `VERCEL`/`VERCEL_ENV`), requires valid `https://` `APP_BASE_URL` without credentials in hosted Vercel runtimes (`VERCEL=1`/`true` or `VERCEL_ENV=production|preview`) before persisting any `ReviewLink` or `AuditEvent`, and generates review URLs from `parsed.origin`.
    - Reconciled `.env.example`, `DOC/DEPLOYMENT.md`, `DOC/API_SPEC.md`, `DOC/SECURITY.md`, and `DOC/TEST_PLAN.md` (removed stale `AUTH_SECRET` and `DEFAULT_REVIEW_LINK_EXPIRY_DAYS` setup instructions, documented Vercel proxy-header trust policy, and recorded the Task 5.1 empty-bucket cleanup follow-up for `login_rate_limit_buckets`).
    - Verification (`TC-29` against `localhost:5432/clientflow_test`): `test:health-env` (4/4), `test:review-links` (3/3), `test:auth` (7/7), `test:rate-limit` (6/6), `test` (8/8), `typecheck`, `lint`, and `build` — all **Passed**.
  - **Task 5.3 — Reproducible Repository E2E Suite (`TC-01`, `TC-03`, `TC-05`, `TC-08`, `TC-10`, `TC-11`, `TC-14`, `TC-17`, `TC-20`) *(Complete — 2026-12-10)*:**
    - Added pinned `"playwright": "1.65.2"` devDependency in `package.json` / `package-lock.json`, `tests/e2e-lifecycle.ts`, and `npm run test:e2e`.
    - Runner verifies `DATABASE_URL` targets `localhost:5432/clientflow_test`, confirms Prisma migrations are current without auto-applying, checks `.next/BUILD_ID`, checks loopback port `127.0.0.1:3198` availability (failing clearly on conflict), launches a temporary `next start -H 127.0.0.1 -p 3198` server, waits for `GET /api/health` (`200`), runs separate `agencyContext` and `clientContext` at `1280x800` and `375x812` across the full lifecycle (`login` → `Draft` → `v1` changes → `v2` approval → `Handed Over` + reload + `v2`-only summary / `v1` read-only isolation + keyboard focus & zero horizontal overflow), cleans up only synthetic fixtures (`remainingUsers=0`, `remainingProjects=0`, `remainingBuckets=0`), and stops only its own server in `finally`.
    - Verification: two consecutive `npm run test:e2e` runs **Passed** (desktop `1280x800` & mobile `375x812`); `typecheck`, `lint`, and `build` — all **Passed**.
  - **Phase 5 Follow-up — Empty Login Rate-Limit Bucket Cleanup *(Complete — 2026-12-10)*:**
    - Added bounded empty-bucket cleanup (`LIMIT 100`, `updated_at <= now - 15m`, `NOT EXISTS` attempts) in `src/lib/rate-limit.ts` using `ORDER BY key ASC ... FOR UPDATE OF b SKIP LOCKED` on the existing `0003_login_rate_limits` schema (no new migration).
    - Verification against `localhost:5432/clientflow_test`: `test:rate-limit` (7/7, including bounded batch pruning, active bucket preservation, and concurrent admission under cleanup), `test:auth` (7/7), `test:e2e` (desktop & mobile), `typecheck`, `lint`, and `build` — all **Passed**.
    - Carried forward: hosted proxy-header trust verification on staging, and `FR-11` remaining deferred (`AD-07`).
  - Optional email notification adapter (`FR-11`, deferred per `AD-07`).
  - Staging deployment and full release verification checklist ([DEPLOYMENT.md](./DEPLOYMENT.md)), including hosted proxy-header trust verification.
- **Completion Criteria:** All `TEST_PLAN.md` checks pass on staging; production environment live with automated backups.
