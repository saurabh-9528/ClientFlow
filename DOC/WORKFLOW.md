# Workflow & State Machine Specification

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Canonical Lifecycle

ClientFlow enforces the following proposed workflow across all projects:

```text
Draft ──► In Review ──► Changes Requested ──► In Review ──► Approved ──► Handed Over
              │                                    ▲             ▲
              └────────────────────────────────────┴─────────────┘
                    (Direct approval on v1 or after revisions)
```

- **Linear progression with revision loop:** `Draft → In Review → Changes Requested → In Review → Approved → Handed Over`.
- Every decision (`Changes Requested` or `Approved`) is **strictly attached to a specific `WebsiteVersion`**.
- Submitting a revision creates a **new** `WebsiteVersion` (`v2`, `v3`, ...) and preserves all prior versions, feedback, and decisions.
- Recording a handover **strictly requires** the project to be `Approved` and references the exact `approved_version_id`.

---

## 2. State Definitions

| State | Meaning | Active Version State | Allowed Next States |
| --- | --- | --- | --- |
| `Draft` | Project created; agency is preparing the first preview version (`v1`). | None submitted yet (or `v1` draft). | `In Review` |
| `In Review` | Agency has submitted a version (`vN`) and shared/enabled client review. | `vN` is active and awaiting client decision. | `Changes Requested`, `Approved` |
| `Changes Requested` | Client rejected `vN` with structured feedback. Agency is preparing `v(N+1)`. | `vN` has decision `changes_requested`. | `In Review` |
| `Approved` | Client formally approved `vN`. Version is locked for handover. | `vN` has decision `approved`. | `Handed Over` |
| `Handed Over` | Agency has recorded final handover referencing approved `vN`. | `vN` is handed over (terminal). | None (Terminal) |

---

## 3. State Transition Table

| Transition | Trigger Action | Allowed Actor(s) | Preconditions | Side Effects / Postconditions |
| --- | --- | --- | --- | --- |
| `(none) → Draft` | Create Project | `agency_owner` | Valid title & client name. | Project created with `status = Draft`. Audit event logged. |
| `Draft → In Review` | Submit Initial Version (`v1`) | `agency_owner` | Project is `Draft`; valid HTTP(S) `preview_url` provided. | Creates `WebsiteVersion(v1)`. Sets `active_version_id = v1`, `status = In Review`. Audit event logged. |
| `In Review → Changes Requested` | Submit Change Request | `client_reviewer` (via valid version-specific review link) | Project is `In Review`; non-blank feedback provided; link targets `active_version_id`. | Creates `ReviewDecision(changes_requested)` on `vN`. Sets `status = Changes Requested`. Audit event logged. |
| `Changes Requested → In Review` | Submit Revised Version (`v(N+1)`) | `agency_owner` | Project is `Changes Requested`; valid HTTP(S) `preview_url` provided. | Creates `WebsiteVersion(v(N+1))`. Prior `vN` and its decisions remain immutable. Sets `active_version_id = v(N+1)`, `status = In Review`. Audit event logged. |
| `In Review → Approved` | Approve Active Version | `client_reviewer` (via valid version-specific review link) | Project is `In Review`; link targets `active_version_id`. | Creates `ReviewDecision(approved)` on `vN`. Sets `approved_version_id = vN`, `status = Approved`. Decision is immutable (`AD-08`). Audit event logged. |
| `Approved → Handed Over` | Record Final Handover | `agency_owner` | Project is `Approved`; `approved_version_id` is set and matches handover `version_id`; no passwords/secrets included. | Creates `HandoverRecord` referencing `approved_version_id`. Sets `status = Handed Over`. Audit event logged. |

---

## 4. End-to-End Walkthrough

### Step 1: Project Creation (`Draft`)
1. Agency user creates project *"Acme Corp Marketing Site"* for client *"Acme Corp"*.
2. Project starts in `Draft`. No client review link is active yet (or link shows *"Preview not yet submitted"*).

### Step 2: Initial Version Submission (`Draft → In Review`)
1. Agency user deploys preview to `https://preview-v1.acme.example.com` and submits `v1` in ClientFlow with release notes.
2. Project transitions to `In Review`. Agency generates and sends a scoped review link to the client.

### Step 3: Change Request (`In Review → Changes Requested`)
1. Client opens the review link, inspects `v1`, and submits a Change Request: *"Update hero headline contrast and fix mobile nav padding."*
2. Decision is permanently recorded against `v1`. Project transitions to `Changes Requested`.

### Step 4: Revised Submission (`Changes Requested → In Review`)
1. Agency fixes the issues, deploys `https://preview-v2.acme.example.com`, and submits `v2` in ClientFlow.
2. `v1` and its change request remain intact in history. Project transitions back to `In Review` with `active_version_id = v2`.

### Step 5: Approval (`In Review → Approved`)
1. Client opens the same (or refreshed) review link, inspects `v2`, and clicks **Approve Version v2**.
2. Approval decision is permanently recorded against `v2`. `approved_version_id = v2`. Project transitions to `Approved`.

### Step 6: Final Handover (`Approved → Handed Over`)
1. Agency completes external credential transfer (via password manager) and records the Handover in ClientFlow:
   - References `approved_version_id = v2`.
   - Checks off handover checklist items (DNS cutover, repo access, CMS guide, external credential transfer confirmed).
   - Stores only non-secret documentation/repository URLs.
2. Project transitions to `Handed Over` (terminal state).

---

## 5. Forbidden Transitions & Edge-Case Rules

- **Cannot skip `Approved`:** `In Review → Handed Over` or `Draft → Handed Over` is strictly forbidden (`409 Conflict`).
- **Cannot approve a stale version:** Client decisions must match the current `active_version_id`. If `v2` is active, submitting a decision for `v1` is rejected (`409 Conflict`).
- **Cannot mutate after `Approved` or `Handed Over`:** Client cannot submit change requests once a version is `Approved` or `Handed Over` (`409 Conflict`). An approved version's decision is immutable (`AD-08`).
- **Concurrent client submissions:** Handled via atomic transaction / optimistic concurrency check on `project.status` and `active_version_id` so two simultaneous clicks cannot create conflicting `Approved` and `Changes Requested` decisions for the same version.
