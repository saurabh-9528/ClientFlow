# ClientFlow — Website Approval & Handover

ClientFlow is a full-stack web application for freelancers and web agencies to share website previews, collect version-bound client feedback, record formal approvals, and document final project handovers without storing passwords or secrets.

> [!NOTE]
> **Status:** Verified locally across all unit, database integration, security, and Playwright end-to-end suites. Hosted cloud provisioning and deployment are currently paused.

---

## Workflow Overview

ClientFlow enforces a deterministic project lifecycle in PostgreSQL and the domain state machine:

```text
Draft ──► In Review ──► Changes Requested ──► In Review ──► Approved ──► Handed Over
              │                                    ▲             ▲
              └────────────────────────────────────┴─────────────┘
                    (Direct approval on v1 or after revisions)
```

1. **Draft:** Agency creates a project and prepares the first preview.
2. **In Review (`v1`):** Agency submits a preview URL (`http://` / `https://`) with release notes and generates a version-scoped review link.
3. **Changes Requested:** Client opens the review link (no client account required) and submits required feedback bound to `v1`.
4. **Revised Submission (`v2`):** Agency submits `v2` and shares a new review link; `v1` and its feedback remain immutable in the timeline.
5. **Approved:** Client approves `v2`; the approval is locked and `v1` links remain read-only without exposing newer versions.
6. **Handed Over:** Agency records the final handover against the approved `v2` (checklist, non-secret artifact links, and external credential-transfer confirmation).

---

## Tech Stack

- **Framework:** Next.js App Router (TypeScript, React 19)
- **Database & ORM:** PostgreSQL + Prisma 7 (`@prisma/adapter-pg`, `pg`)
- **Security & Auth:** Salted `scrypt` password hashing, `HttpOnly` `SameSite=Lax` opaque session cookies (`SHA-256` hashed in `AgencySession`), `Origin`/`Referer` CSRF protection, `SHA-256` hashed review tokens with expiry/revocation, and a PostgreSQL-backed sliding-window login rate limiter
- **Testing:** Node.js test runner (`tsx --test`) + Playwright Chromium (`1280x800` desktop & `375x812` mobile)

---

## Main Features

- **Agency Workspace (`/login`, `/app`, `/app/projects/:id`, `/app/projects/:id/handover`):**
  - Owner-isolated project list with status filters and `Draft` creation.
  - Version submission (`v1`, `v2`, ...) with `http:`/`https:` URL validation.
  - One-time shareable review-link generation (`SHA-256` hash stored) and instant revocation.
  - `Approved`-gated handover form with zero-secret guardrails (`SECRET_PATTERN_DETECTED` rejection) and preserved approval history.
- **Client Review Portal (`/review/:token`):**
  - Token-scoped, `no-store` / `noindex` / `no-referrer` portal showing the linked version, live preview link, release notes, and chronological history.
  - **Request Changes** (requires feedback) or **Approve Version** (`vN`), switching to read-only mode once decided or superseded.
- **Operations:**
  - `GET /api/health` bounded-timeout PostgreSQL connectivity probe.

---

## Screenshot Gallery

### Agency Login & Projects Dashboard
| Agency Sign In (Desktop) | Projects Dashboard (Desktop) | Projects Dashboard (Mobile) |
| --- | --- | --- |
| ![Agency Sign In screen](website/img/agency-login-desktop.png) | ![Agency Projects Dashboard on desktop](website/img/agency-dashboard-desktop.png) | ![Agency Projects Dashboard on mobile](website/img/agency-dashboard-mobile.png) |

### Project Detail & Client Review Portal
| Project Detail & Links (Desktop) | Client Review Portal — Active (Desktop) | Client Review Portal — Active (Mobile) |
| --- | --- | --- |
| ![Agency Project Detail with v1 change request and v2 in review](website/img/agency-project-detail-desktop.png) | ![Client Review Portal active decision view on desktop](website/img/client-review-active-desktop.png) | ![Client Review Portal active decision view on mobile](website/img/client-review-mobile.png) |

### Approval & Handover
| Client Review Portal — Read-Only (Desktop) | Handover Form (Desktop) | Handover Form (Mobile) |
| --- | --- | --- |
| ![Client Review Portal read-only approved state](website/img/client-review-readonly-desktop.png) | ![Agency Handover Form on desktop](website/img/agency-handover-form-desktop.png) | ![Agency Handover Form on mobile](website/img/agency-handover-form-mobile.png) |

| Completed Handover Summary (Desktop) |
| --- |
| ![Completed Handed Over summary with preserved approval history](website/img/agency-handover-summary-desktop.png) |

---

## Local Setup

### Prerequisites
- Node.js 22+ and `npm`
- Local PostgreSQL instance

### 1. Install Dependencies & Configure Environment
```bash
npm ci
cp .env.example .env
```

Required environment variable names (see [`.env.example`](.env.example)):
- `DATABASE_URL` — PostgreSQL connection string for local development/testing.
- `APP_BASE_URL` — Base URL used to build client review links (defaults to `http://localhost:3000` locally; `https://` required in hosted Vercel runtimes).

### 2. Apply Migrations & Provision First Agency Account
```bash
npx prisma migrate deploy
npm run agency:create
```

### 3. Run Locally
```bash
npm run dev
```

Or run the production build locally:
```bash
npm run build
npm run start
```

---

## Verification & Test Commands

All automated checks below are verified against the local repository and `localhost:5432/clientflow_test`:

| Command | Scope |
| --- | --- |
| `npm run typecheck` | TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | ESLint (`eslint.config.mjs`) |
| `npm run build` | Next.js production build |
| `npm run test` | Pure workflow state machine unit tests (`tests/workflow.test.ts`) |
| `npm run test:auth` | Agency auth, sessions, CSRF & logout (`tests/auth.test.ts`) |
| `npm run test:rate-limit` | PostgreSQL-backed shared login rate limiter (`tests/rate-limit.test.ts`) |
| `npm run test:projects` | Project creation, listing & owner isolation (`tests/projects.test.ts`) |
| `npm run test:versions` | Version submission & concurrency (`tests/versions.test.ts`) |
| `npm run test:review-links` | Review-link generation & revocation (`tests/review-links.test.ts`) |
| `npm run test:phase2` | Phase 2 end-to-end API integration (`tests/phase2-integration.test.ts`) |
| `npm run test:review-read` | Scoped client review read API (`tests/review-read.test.ts`) |
| `npm run test:review-decisions` | Client decision API & concurrency (`tests/review-decisions.test.ts`) |
| `npm run test:phase3` | Phase 3 multi-version approval flow (`tests/phase3-integration.test.ts`) |
| `npm run test:handover` | Handover recording API & zero-secret checks (`tests/handover.test.ts`) |
| `npm run test:health-env` | `/api/health` & hosted `APP_BASE_URL` hardening (`tests/health-env.test.ts`) |
| `npm run test:e2e` | Playwright Chromium full lifecycle at `1280x800` & `375x812` (`tests/e2e-lifecycle.ts`; run `npx playwright install chromium` and `npm run build` first) |

---

## Documentation

For architecture, data model, API contracts, security design, test plan, deployment checklist, and implementation history, see the documentation index at [`DOC/README.md`](DOC/README.md).
