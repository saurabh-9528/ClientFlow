# Decisions, Assumptions & Open Questions

**Product:** ClientFlow — Website Approval & Handover  
**Date:** 2026-12-09  

---

## 1. User-Approved Decisions

| ID | Decision | Approved By | Date |
| --- | --- | --- | --- |
| `AD-01` | **Core Product Purpose:** ClientFlow helps freelancers and web agencies share website previews, collect client feedback, approve a specific website version, and record the final handover. | Project Owner | 2026-12-09 |
| `AD-02` | **Documentation-Only Baseline:** Initial phase authorized `DOC/` baseline before Phase 1 implementation. | Project Owner | 2026-12-09 |
| `AD-03` | **Application Stack (`OQ-01`):** Next.js App Router, TypeScript, PostgreSQL, and Prisma in one application. | Project Owner | 2026-12-09 |
| `AD-04` | **Single-Owner MVP (`OQ-02`):** Each project belongs to one agency account (`agency_owner`). Team seats and shared ownership are deferred. | Project Owner | 2026-12-09 |
| `AD-05` | **Version-Specific Client Review Links (`OQ-03`):** Client review uses a version-specific, high-entropy opaque link with expiry and revocation. Store only a hash of the token. Possession of the link authorizes the scoped review and does not verify the reviewer's identity. | Project Owner | 2026-12-09 |
| `AD-06` | **Hosting Direction (`OQ-04`):** Vercel with managed PostgreSQL is the hosted direction. Local development remains provider-independent. Specific managed PostgreSQL provider is **TBD**; provisioning and deployment are outside Phase 1. | Project Owner | 2026-12-09 |
| `AD-07` | **Manual Link Sharing / Deferred Email (`OQ-05`):** Email notifications (`FR-11`) move to post-MVP. Agencies copy and share review links manually. | Project Owner | 2026-12-09 |
| `AD-08` | **Immutable Approval (`OQ-06`):** An approved version's decision is immutable. Reopening is deferred. | Project Owner | 2026-12-09 |
| `AD-09` | **Agency Password Hashing (`FR-12`, `NFR-01`):** Agency login uses normalized lowercase email and password verified against salted `scrypt` hashes (`crypto.scrypt` + `crypto.timingSafeEqual`). | Project Owner | 2026-12-10 |
| `AD-10` | **Local CLI Agency Provisioning (`AD-04`, `FR-12`, `NFR-01`):** Agency accounts are provisioned via a local CLI accepting the password through masked input. Public self-registration is deferred. Consistent with `AD-04`, separate agency accounts may exist, with each project belonging to one owner (`owner_id`). | Project Owner | 2026-12-10 |
| `AD-11` | **Opaque Agency Session Cookie (`FR-12`, `NFR-01`, `NFR-06`):** Agency sessions use a 256-bit opaque token stored in an `HttpOnly`, `SameSite=Lax`, `Path=/` (`Secure` in production) cookie. Only `SHA-256(token)`, expiry, and revocation timestamp are persisted in PostgreSQL (`AgencySession`). Logout revokes the server session and clears the cookie. | Project Owner | 2026-12-10 |

---

## 2. Working Assumptions

| ID | Assumption | Impact if Changed |
| --- | --- | --- |
| `ASM-01` | **Canonical Workflow:** `Draft → In Review → Changes Requested → In Review → Approved → Handed Over`. | Would require updating `WORKFLOW.md`, `DATA_MODEL.md`, and `API_SPEC.md`. |
| `ASM-02` | **Version-Bound Decisions:** Each decision attaches to a specific `WebsiteVersion`; revisions create `v(N+1)` and preserve prior versions/decisions. | Core value proposition; changing this would alter `DATA_MODEL.md`. |
| `ASM-03` | **Handover Gate & Zero-Secret Policy:** Handover requires an `Approved` version and never stores passwords or secrets in ClientFlow. | Removing zero-secret rule would significantly increase `SECURITY.md` compliance scope (encryption/KMS). |
| `ASM-04` | **External Preview Hosting:** Agencies host previews externally (Vercel, Netlify, staging URLs) and paste the URL into ClientFlow. | Hosting previews inside ClientFlow would add storage, build, and CDN infrastructure. |
| `ASM-05` | **One-Decision-Per-Version:** Once a client submits `changes_requested` or `approved` on `vN`, `vN` is locked and the next review requires `v(N+1)`. | Allowing multiple un-versioned comments before a formal decision would add a `ReviewComment` draft entity. |

---

## 3. Open Questions

| ID | Topic | Status | Notes | Needed Before |
| --- | --- | --- | --- | --- |
| `OQ-01` | **Technology Stack** | **Resolved (`AD-03`)** | Next.js App Router, TypeScript, PostgreSQL, and Prisma in one application. | Phase 1 |
| `OQ-02` | **Agency Team Seats** | **Resolved (`AD-04`)** | Single-owner MVP; team seats deferred to post-MVP. | Phase 1 |
| `OQ-03` | **Client Access Mechanism** | **Resolved (`AD-05`)** | Version-specific, high-entropy opaque link with expiry and revocation; token hash stored; possession authorizes scoped review without identity verification. | Phase 1 |
| `OQ-04` | **Hosting & Managed DB** | **Partially Resolved (`AD-06`)** | Vercel + managed PostgreSQL approved as hosted direction; **specific managed PostgreSQL provider remains TBD** and out of scope for Phase 1. | Phase 5 |
| `OQ-05` | **Email Notifications (`FR-11`)** | **Resolved (`AD-07`)** | Moved to post-MVP; agencies copy and share review links manually. | Post-MVP |
| `OQ-06` | **Post-Approval Reopen Policy** | **Resolved (`AD-08`)** | Approved version's decision is immutable; reopening is deferred. | Post-MVP |
