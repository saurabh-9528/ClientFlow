# Deployment & Operations Guide (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline (Hosting & stack choices pending approval)  
**Date:** 2026-12-09  

---

## 1. Proposed Environments

| Environment | Purpose | Database | Notes |
| --- | --- | --- | --- |
| **Local Development** | Developer machine testing | Local PostgreSQL (Docker or local service) | Uses `.env.local` (never committed). |
| **Staging / Preview** | Pre-release QA and workflow verification | Isolated managed PostgreSQL instance | Mirrors production config; seeded test data only. |
| **Production** | Live agency & client usage | Managed PostgreSQL with automated daily backups / PITR | HTTPS-only; strict secret management. |

### Approved Hosting Direction (`AD-06`)
- **Production Direction:** Vercel (Next.js App Router) + managed PostgreSQL (**specific managed PostgreSQL provider remains TBD**; provisioning and deployment are outside Phase 1).
- **Local Development:** Provider-independent local PostgreSQL via `DATABASE_URL` in `.env` (never committed to Git).
- **Package Manager & Commands:** `npm ci` / `npm install`, `npx prisma validate`, `npx prisma generate`, `npm run lint`, `npm test`, `npm run build`.
- **Fresh-Checkout E2E Setup (`npm run test:e2e`):**
  1. `npm ci`
  2. `npx playwright install chromium`
  3. `npx prisma migrate deploy` (against `localhost:5432/clientflow_test`)
  4. `npm run build`
  5. `npm run test:e2e` (launches an isolated `127.0.0.1:3198` server; override port via `E2E_PORT` if needed)

---

## 2. Configuration Categories

All runtime configuration is supplied via environment variables (no secrets in Git):

1. **Database:** `DATABASE_URL` (TLS-enabled connection string in staging/production).
2. **Application & URLs:**
   - `APP_BASE_URL`: Used to construct client review link origins (`${origin}/review/<token>`). Local development and local `next start` fall back to `http://localhost:3000` when unset; hosted Vercel runtimes (`VERCEL=1`/`true` or `VERCEL_ENV=production|preview`) require a valid `https://` URL without embedded credentials and fail before persisting a review link or audit event if missing or invalid.
   - `NODE_ENV`: Controls `Secure` cookie flag (`production` in `src/lib/auth.ts`) and Prisma client singleton caching (`src/lib/prisma.ts`).
   - `VERCEL`, `VERCEL_ENV`: Injected automatically by Vercel to distinguish hosted runtimes from local `next start` builds.
3. **Notifications (Deferred to Post-MVP per `AD-07`):** `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM_ADDRESS`.

> [!NOTE]
> `AUTH_SECRET` and `DEFAULT_REVIEW_LINK_EXPIRY_DAYS` are **not** used in code: agency sessions use opaque 256-bit DB-backed tokens (`AD-11`), and review link expiry defaults to `14` days in `src/app/api/projects/[projectId]/review-links/route.ts`.

### Proxy Header Trust Policy (Vercel)
Per official Vercel Edge Network documentation, Vercel standardizes and forwards:
- `x-forwarded-for` (leftmost IP is the client's public IP when Vercel is the outermost edge) and `x-real-ip` (identical to `x-forwarded-for` on Vercel), read by `extractClientIp()` in `src/lib/rate-limit.ts`.
- `x-forwarded-host` (originally requested host, matching `host`), read by `verifySameOrigin()` in `src/lib/csrf.ts`.
- Placing an external CDN/reverse proxy in front of Vercel alters `x-forwarded-for` unless configured otherwise; local tests do not establish live Vercel proxy behavior, so staging verification is required.

---

## 3. Release Verification Checklist

Before promoting a release to Production:

1. **Database Migrations:** Run pending schema migrations cleanly against staging; verify rollback/recovery plan.
2. **Automated Tests:** All unit, permission, and workflow integration tests in [TEST_PLAN.md](./TEST_PLAN.md) pass.
3. **Health Check:** Verify `/api/health` (or equivalent) returns `200 OK` and confirms database connectivity.
4. **Smoke Test Core Flow:**
   - Agency login & project creation (`Draft`)
   - Submit `v1` (`In Review`) and generate review link
   - Client change request (`Changes Requested`) and `v2` submission (`In Review`)
   - Client approval (`Approved`) and handover record (`Handed Over`)
5. **Security Sanity Check:** Confirm HTTPS enforcement, `HttpOnly`/`Secure` cookies, and no sensitive tokens in application logs.
