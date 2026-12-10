# ClientFlow — Website Approval & Handover Documentation

**Status:** Initial Documentation Baseline (Proposals pending owner sign-off)  
**Baseline Date:** 2026-12-09  

ClientFlow helps freelancers and web agencies share website previews, collect client feedback, approve a specific website version, and record the final handover.

> [!NOTE]
> All scope items, technology stack choices, hosting options, and client access mechanisms documented in this baseline are **proposed** unless explicitly marked as **Approved** in [DECISIONS.md](./DECISIONS.md).

---

## Suggested Reading Order

1. **Product & Scope**
   - [PRD.md](./PRD.md) — Problem statement, target users, roles, proposed MVP scope, exclusions, and success criteria.
   - [WORKFLOW.md](./WORKFLOW.md) — End-to-end state machine (`Draft → In Review → Changes Requested → In Review → Approved → Handed Over`), allowed actors, and transition rules.
   - [SRS.md](./SRS.md) — Numbered functional (`FR-*`) and non-functional (`NFR-*`) requirements with testable acceptance criteria.

2. **Architecture & Contracts**
   - [ARCHITECTURE.md](./ARCHITECTURE.md) — Proposed system components, data flow, directory structure, and stack options.
   - [DATA_MODEL.md](./DATA_MODEL.md) — Proposed entities, relationships, constraints, and lifecycle rules.
   - [API_SPEC.md](./API_SPEC.md) — Proposed HTTP endpoints, authorization, payloads, and error conditions.

3. **Experience, Security & Quality**
   - [DESIGN.md](./DESIGN.md) — Screen inventory, agency and client journeys, responsive behavior, empty states, and error states.
   - [SECURITY.md](./SECURITY.md) — Project-level access control, review-link expiry/revocation, approval history, and handover secret-exclusion rules.
   - [TEST_PLAN.md](./TEST_PLAN.md) — Acceptance, permissions, workflow, and edge-case test cases mapped to `SRS.md` requirement IDs.

4. **Delivery & Governance**
   - [DEPLOYMENT.md](./DEPLOYMENT.md) — Proposed environments, configuration categories, and release verification steps.
   - [TASKS.md](./TASKS.md) — Ordered implementation phases with prerequisites, deliverables, and completion criteria.
   - [DECISIONS.md](./DECISIONS.md) — User-approved decisions, working assumptions, and open questions.
   - [CHANGELOG.md](./CHANGELOG.md) — Documentation baseline history.

---

## Document Inventory

| Document | Purpose | Status |
| --- | --- | --- |
| [README.md](./README.md) | Documentation index and reading order | Baseline (2026-12-09) |
| [PRD.md](./PRD.md) | Product requirements, roles, and proposed MVP scope | Proposed |
| [SRS.md](./SRS.md) | Testable functional and non-functional specifications | Proposed |
| [WORKFLOW.md](./WORKFLOW.md) | State machine, actors, and version-bound decision rules | Proposed |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System components, data flow, and stack proposals | Proposed |
| [DATA_MODEL.md](./DATA_MODEL.md) | Entities, constraints, and immutability rules | Proposed |
| [API_SPEC.md](./API_SPEC.md) | REST/HTTP endpoint contracts and error model | Proposed |
| [DESIGN.md](./DESIGN.md) | UI screens, user journeys, and UI states | Proposed |
| [SECURITY.md](./SECURITY.md) | Access control, token lifecycle, and secret exclusion | Proposed |
| [TEST_PLAN.md](./TEST_PLAN.md) | Verification matrix mapped to SRS IDs | Proposed |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Environments, config categories, and release checks | Proposed |
| [TASKS.md](./TASKS.md) | Phased implementation roadmap | Proposed |
| [DECISIONS.md](./DECISIONS.md) | Decision log, assumptions, and open questions | Active |
| [CHANGELOG.md](./CHANGELOG.md) | Versioned record of documentation changes | Active |
