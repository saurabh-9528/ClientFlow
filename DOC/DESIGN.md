# UX & Design Specification (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Screen Inventory

| Screen | Actor | Route (Proposed) | Purpose |
| --- | --- | --- | --- |
| **Agency Login** | `agency_owner` | `/login` | Sign in to agency workspace via `POST /api/auth/login` with accessible validation, rate-limit/error feedback, and redirect to `/app`. |
| **Projects Dashboard** | `agency_owner` | `/app` | Server-gated (`redirect('/login')` when unauthenticated), `no-store` headers, owner-scoped project list with latest version, status filter, distinct empty vs. no-match states, **New Project** form (`POST /api/projects`), **Open** link to `/app/projects/:projectId`, and **Sign Out** (`POST /api/auth/logout`). |
| **Project Detail & Versions** | `agency_owner` | `/app/projects/:id` | Server-gated + owner-scoped (`notFound` neutral state for missing/cross-owner projects), shows status, active version, version/decision/audit timeline, version submission (`POST .../versions`), review-link issuance with one-time Copy URL + metadata-only list & revocation (`POST/DELETE .../review-links`), and **Record Handover** CTA enabled only when `Approved` (with prerequisite helper text when disabled). |
| **Handover Form & Summary** | `agency_owner` | `/app/projects/:id/handover` | Server-gated + owner-scoped + `Approved` gate on direct navigation; persistent zero-secret warning, approved version display, recipient/checklist/HTTP(S) artifact links/external credential confirmation (`POST .../handover`), conflict refresh, and read-only `Handed Over` summary preserving version & approval history. |
| **Client Review Portal** | `client_reviewer` | `/review/:token` | View active version preview link, release notes, version history, and submit **Request Changes** or **Approve Version**. Read-only mode when stale/decided/terminal; neutral `404`/`410`/`403` error states; `no-store` and `noindex` headers. |

---

## 2. Core User Journeys

### Agency Journey
1. **Create Project:** Click **New Project**, enter title and client name → lands on Project Detail (`Draft`).
2. **Submit Version:** Click **Submit Version v1**, paste staging URL (`https://...`), add release notes → status becomes `In Review`.
3. **Share Link:** Click **Create Review Link**, copy generated URL, send to client.
4. **Respond to Changes:** If status becomes `Changes Requested`, read client feedback attached to `v1`, fix the site, and click **Submit Revised Version v2** → status returns to `In Review`.
5. **Record Handover:** Once status is `Approved`, open **Record Handover**, confirm external credential transfer (without entering secrets), complete checklist, and submit → status becomes `Handed Over`.

### Client Journey
1. **Open Review Link:** Client opens `/review/:token` (no account creation required under proposed Option 1).
2. **Inspect Active Version:** Sees clear status banner (*"Version v2 is ready for your review"*), prominent **Open Live Preview** button (opens staging URL in new tab), and release notes.
3. **Decide:**
   - **Request Changes:** Enters reviewer name and specific feedback → confirms submission → sees `Changes Requested` confirmation state.
   - **Approve Version:** Enters reviewer name and optional note → confirms irreversible approval for `v2` → sees `Approved` badge and locked summary.

---

## 3. Responsive Behavior

- **Desktop (`>= 1024px`):** Two-column layout on Project Detail and Client Review Portal (main version/decision panel on left, chronological timeline & metadata on right).
- **Tablet & Mobile (`< 1024px`):** Single-column stacked layout; primary action buttons (**Open Preview**, **Approve**, **Request Changes**) remain easily reachable without horizontal scrolling.
- **Accessibility:** Target [WCAG 2.2](https://www.w3.org/TR/WCAG22/) Level AA: keyboard-accessible modals/forms, clear focus rings, and non-color-only status indicators (icon + text label).

---

## 4. Empty States

| Screen / Section | Empty State Copy & Action |
| --- | --- |
| **Projects Dashboard** | *"No website projects yet. Create your first project to start tracking previews and approvals."* + **Create Project** CTA. |
| **Project Detail (`Draft`, 0 versions)** | *"No versions submitted yet. Submit v1 with a preview URL to invite client review."* + **Submit Version v1** CTA. |
| **Review Links List** | *"No active review links. Generate a link to share this project with your client."* |
| **Version History (on v1)** | *"This is the first version submitted for review."* |

---

## 5. Error States

| Scenario | UI Behavior |
| --- | --- |
| **Invalid / Non-existent Review Token** | Neutral error page: *"This review link is invalid. Please contact your agency for a valid link."* (No project details leaked). |
| **Expired Review Link (`410`)** | *"This review link has expired. Please request a new link from your agency."* |
| **Revoked Review Link (`403`)** | *"This review link is no longer active."* |
| **Stale Version / Concurrent Decision (`409`)** | Banner: *"This version has already been updated or decided. Refreshing latest project state..."* |
| **Handover Attempted Before Approval** | Handover CTA disabled with tooltip/helper text: *"Handover is unlocked after a client approves a version."* |
| **Secret Warning in Handover Form** | Persistent info banner: *"Do not enter passwords, API keys, or private keys here. Transfer credentials separately via a password manager."* |
