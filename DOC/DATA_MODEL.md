# Data Model Specification (Proposed)

**Product:** ClientFlow — Website Approval & Handover  
**Status:** Proposed Baseline  
**Date:** 2026-12-09  

---

## 1. Entity Relationship Overview

```text
AgencyUser     1──* AgencySession
AgencyUser     1──* Project
Project        1──* WebsiteVersion
WebsiteVersion 1──* ReviewLink       (scoped to project_id + version_id)
WebsiteVersion 1──0..1 ReviewDecision (at most one decision per version)
Project        0..1 HandoverRecord   (references same-project WebsiteVersion)
Project        1──* AuditEvent
```

---

## 2. Proposed Entities & Attributes

### 2.1 `AgencyUser`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | Immutable user identifier |
| `email` | `TEXT` | Unique, Not Null | Normalized lowercase |
| `name` | `TEXT` | Not Null | Display name |
| `password_hash` | `TEXT` | Nullable | Salted `scrypt` hash (`scrypt$N$r$p$salt$hash`); nullable at schema level, required for password login (`AD-09`) |
| `created_at` | `TIMESTAMPTZ` | Not Null | UTC |

### 2.2 `Project`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | |
| `owner_id` | `UUID` | FK → `AgencyUser.id`, Not Null | Project-level isolation boundary |
| `title` | `TEXT` | Not Null | e.g., `"Acme Corp Marketing Site"` |
| `client_name` | `TEXT` | Not Null | Client organization or contact name |
| `client_email` | `TEXT` | Nullable | Optional contact email |
| `target_domain` | `TEXT` | Nullable | Intended production domain |
| `status` | `ENUM` | Not Null, Default `'draft'` | `'draft' \| 'in_review' \| 'changes_requested' \| 'approved' \| 'handed_over'` |
| `active_version_id` | `UUID` | FK → `WebsiteVersion.id`, Nullable | Current version under review or revised |
| `approved_version_id` | `UUID` | FK → `WebsiteVersion.id`, Nullable | Set only upon `'approved'` transition |
| `created_at` | `TIMESTAMPTZ` | Not Null | |
| `updated_at` | `TIMESTAMPTZ` | Not Null | |

### 2.3 `WebsiteVersion`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | |
| `project_id` | `UUID` | FK → `Project.id`, Not Null | |
| `version_number` | `INTEGER` | Not Null | Monotonic per project (`1, 2, 3...`); Unique `(project_id, version_number)` |
| `preview_url` | `TEXT` | Not Null | Validated `http://` or `https://` URL |
| `release_notes` | `TEXT` | Not Null, Default `''` | Summary of changes in this version |
| `submitted_by_id` | `UUID` | FK → `AgencyUser.id`, Not Null | |
| `submitted_at` | `TIMESTAMPTZ` | Not Null | Immutable after creation |

### 2.4 `ReviewLink`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | |
| `project_id` | `UUID` | FK → `Project.id`, Not Null | Scoped strictly to one project |
| `version_id` | `UUID` | Composite FK `(project_id, version_id)` → `WebsiteVersion(project_id, id)`, Not Null | Version-specific review link (`AD-05`) |
| `token_hash` | `TEXT` | Unique, Not Null | SHA-256 hash of opaque high-entropy token; raw token never stored |
| `label` | `TEXT` | Nullable | e.g., `"Primary Client Stakeholder"` |
| `expires_at` | `TIMESTAMPTZ` | Not Null | Default proposed: +14 days from creation |
| `revoked_at` | `TIMESTAMPTZ` | Nullable | Non-null means immediately invalid |
| `created_by_id` | `UUID` | FK → `AgencyUser.id`, Not Null | |
| `created_at` | `TIMESTAMPTZ` | Not Null | |

### 2.5 `ReviewDecision`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | |
| `project_id` | `UUID` | FK → `Project.id`, Not Null | |
| `version_id` | `UUID` | Unique, Composite FK `(project_id, version_id)` → `WebsiteVersion(project_id, id)`, Not Null | At most one decision per version |
| `review_link_id` | `UUID` | FK → `ReviewLink.id`, Not Null | Traces which link was used |
| `decision` | `ENUM` | Not Null | `'changes_requested' \| 'approved'` |
| `reviewer_name` | `TEXT` | Not Null | Client-provided label (unverified per `AD-05`) |
| `comment` | `TEXT` | Nullable | Required when `decision = 'changes_requested'`; optional for `'approved'` |
| `decided_at` | `TIMESTAMPTZ` | Not Null | Immutable (`AD-08`) |

### 2.6 `HandoverRecord`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | |
| `project_id` | `UUID` | FK → `Project.id`, Unique, Not Null | At most one handover per project |
| `approved_version_id` | `UUID` | Composite FK `(project_id, approved_version_id)` → `WebsiteVersion(project_id, id)`, Not Null | Prevents referencing another project's version |
| `recipient_name` | `TEXT` | Not Null | |
| `recipient_email` | `TEXT` | Nullable | |
| `credentials_transferred_externally` | `BOOLEAN` | Not Null, Default `false` | Tracks external transfer only; **no secrets stored** |
| `checklist_json` | `JSONB` | Not Null | Array of `{ key, label, completed, note? }` |
| `artifact_links_json` | `JSONB` | Not Null | Non-secret URLs (repo, docs, asset archive) |
| `handed_over_by_id` | `UUID` | FK → `AgencyUser.id`, Not Null | |
| `handed_over_at` | `TIMESTAMPTZ` | Not Null | Immutable |

### 2.7 `AuditEvent`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | |
| `project_id` | `UUID` | FK → `Project.id`, Not Null | |
| `version_id` | `UUID` | FK → `WebsiteVersion.id`, Nullable | |
| `actor_type` | `ENUM` | Not Null | `'agency_user' \| 'client_reviewer' \| 'system'` |
| `actor_identifier` | `TEXT` | Not Null | User ID or sanitized reviewer label |
| `event_type` | `TEXT` | Not Null | e.g., `'project.created'`, `'version.submitted'`, `'decision.approved'`, `'handover.recorded'` |
| `metadata_json` | `JSONB` | Not Null, Default `'{}'` | Non-secret event details |
| `created_at` | `TIMESTAMPTZ` | Not Null | Append-only |

### 2.8 `AgencySession`
| Field | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `UUID` | PK | Immutable session identifier |
| `user_id` | `UUID` | FK → `AgencyUser.id`, Not Null | Cascade delete on user removal |
| `token_hash` | `TEXT` | Unique, Not Null | SHA-256 hash of opaque 256-bit session token; raw token never stored (`AD-11`) |
| `expires_at` | `TIMESTAMPTZ` | Not Null | Server-enforced expiration timestamp |
| `revoked_at` | `TIMESTAMPTZ` | Nullable | Non-null means session is invalidated (logout) |
| `created_at` | `TIMESTAMPTZ` | Not Null | UTC |

---

## 3. Lifecycle & Integrity Constraints

### Database-Enforced Invariants (Schema & Migration)
1. **Unique Version Number per Project:** `UNIQUE (project_id, version_number)` on `WebsiteVersion`.
2. **Unique Review & Session Token Hashes:** `UNIQUE (token_hash)` on `ReviewLink` and `UNIQUE (token_hash)` on `AgencySession`; raw tokens are never stored.
3. **At Most One Decision per Version:** `UNIQUE (version_id)` on `ReviewDecision`.
4. **At Most One Handover per Project:** `UNIQUE (project_id)` on `HandoverRecord`.
5. **Same-Project Version Integrity:** Composite foreign keys `(project_id, version_id)` on `ReviewLink` and `ReviewDecision`, and `(project_id, approved_version_id)` on `HandoverRecord`, referencing `WebsiteVersion(project_id, id)` prevent cross-project version references.
6. **Zero-Secret Schema:** No columns exist for passwords, API keys, SSH keys, or recovery codes in `HandoverRecord` or `Project`.

### Transactional Write-Path Invariants (Domain & Service Layer)
1. **State Machine Transitions:** Only valid transitions (`Draft → In Review → Changes Requested → In Review → Approved → Handed Over`) are permitted within atomic database transactions.
2. **Approval Eligibility & Stale Version Rejection:** A `ReviewDecision` can only be recorded when `Project.status == 'in_review'` and `ReviewLink.version_id == Project.active_version_id`.
3. **Decision Immutability (`AD-08`):** Application services never update or delete `ReviewDecision`, `WebsiteVersion`, `HandoverRecord`, or `AuditEvent` rows.
4. **Handover Approval Gate:** `HandoverRecord` creation requires `Project.status == 'approved'` and `approved_version_id == Project.approved_version_id`.
5. **Non-Blank Change-Request Feedback:** `decision == 'changes_requested'` requires non-blank `comment.trim().length > 0`.
