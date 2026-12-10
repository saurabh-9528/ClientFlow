import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createProjectState,
  recordHandover,
  submitClientDecision,
  submitVersion,
  WorkflowError,
  type ScopedReviewLink,
} from "../src/domain/workflow";

const OWNER_ID = "agency-1";
const PROJECT_ID = "proj-1";
const T0 = new Date("2026-12-09T10:00:00Z");
const T1 = new Date("2026-12-09T11:00:00Z");
const T2 = new Date("2026-12-09T12:00:00Z");
const T3 = new Date("2026-12-09T13:00:00Z");
const EXPIRES_FUTURE = new Date("2026-12-23T10:00:00Z");

function makeLink(versionId: string, overrides: Partial<ScopedReviewLink> = {}): ScopedReviewLink {
  return {
    id: `link-${versionId}`,
    projectId: PROJECT_ID,
    versionId,
    expiresAt: EXPIRES_FUTURE,
    revokedAt: null,
    ...overrides,
  };
}

function assertWorkflowError(fn: () => unknown, expectedCode: string): void {
  assert.throws(fn, (err: unknown) => {
    return err instanceof WorkflowError && err.code === expectedCode;
  });
}

describe("ClientFlow Pure Workflow State Machine", () => {
  it("completes the full happy path: Draft -> In Review -> Changes Requested -> In Review -> Approved -> Handed Over (TC-03, TC-08, TC-10, TC-11, TC-14)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    assert.equal(draft.status, "draft");

    // Agency submits v1 (Draft -> In Review)
    const inReviewV1 = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://preview-v1.acme.example",
      releaseNotes: "Initial homepage",
      submittedAt: T0,
    });
    assert.equal(inReviewV1.status, "in_review");
    assert.equal(inReviewV1.activeVersionId, "v1");
    assert.equal(inReviewV1.versions.length, 1);
    assert.equal(inReviewV1.versions[0]?.versionNumber, 1);

    // Client requests changes on v1 (In Review -> Changes Requested)
    const changesRequested = submitClientDecision(inReviewV1, {
      actorRole: "client_reviewer",
      decisionId: "dec-1",
      reviewLink: makeLink("v1"),
      decision: "changes_requested",
      reviewerName: "Jane Doe",
      comment: "Increase contrast on hero CTA.",
      now: T1,
    });
    assert.equal(changesRequested.status, "changes_requested");
    assert.equal(changesRequested.decisions.length, 1);
    assert.equal(changesRequested.decisions[0]?.versionId, "v1");

    // Agency submits v2 (Changes Requested -> In Review), preserving v1 and its decision
    const inReviewV2 = submitVersion(changesRequested, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v2",
      previewUrl: "https://preview-v2.acme.example",
      releaseNotes: "Updated hero CTA contrast",
      submittedAt: T2,
    });
    assert.equal(inReviewV2.status, "in_review");
    assert.equal(inReviewV2.activeVersionId, "v2");
    assert.equal(inReviewV2.versions.length, 2);
    assert.equal(inReviewV2.versions[1]?.versionNumber, 2);
    assert.equal(inReviewV2.decisions.length, 1);

    // Client approves v2 (In Review -> Approved)
    const approved = submitClientDecision(inReviewV2, {
      actorRole: "client_reviewer",
      decisionId: "dec-2",
      reviewLink: makeLink("v2"),
      decision: "approved",
      reviewerName: "Jane Doe",
      comment: "Looks great!",
      now: T2,
    });
    assert.equal(approved.status, "approved");
    assert.equal(approved.approvedVersionId, "v2");
    assert.equal(approved.decisions.length, 2);

    // Agency records final handover referencing v2 (Approved -> Handed Over)
    const handedOver = recordHandover(approved, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      approvedVersionId: "v2",
      recipientName: "Jane Doe",
      recipientEmail: "jane@acme.example",
      credentialsTransferredExternally: true,
      checklist: [{ key: "dns", label: "DNS cutover verified", completed: true }],
      artifactLinks: [{ label: "Repository", url: "https://github.com/acme/site" }],
      handedOverAt: T3,
    });
    assert.equal(handedOver.status, "handed_over");
    assert.equal(handedOver.handover?.approvedVersionId, "v2");
    assert.equal(handedOver.handover?.credentialsTransferredExternally, true);
  });

  it("rejects invalid preview URLs (TC-04)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    assertWorkflowError(
      () =>
        submitVersion(draft, {
          actorRole: "agency_owner",
          actorId: OWNER_ID,
          versionId: "v1",
          previewUrl: "javascript:alert(1)",
          submittedAt: T0,
        }),
      "INVALID_PREVIEW_URL"
    );
  });

  it("requires nonblank feedback when requesting changes (TC-09)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    const inReview = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://v1.acme.example",
      submittedAt: T0,
    });

    assertWorkflowError(
      () =>
        submitClientDecision(inReview, {
          actorRole: "client_reviewer",
          decisionId: "dec-1",
          reviewLink: makeLink("v1"),
          decision: "changes_requested",
          reviewerName: "Jane Doe",
          comment: "   ",
          now: T1,
        }),
      "MISSING_FEEDBACK"
    );
  });

  it("rejects decisions for stale versions (TC-12)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    const v1 = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://v1.acme.example",
      submittedAt: T0,
    });
    const cr = submitClientDecision(v1, {
      actorRole: "client_reviewer",
      decisionId: "dec-1",
      reviewLink: makeLink("v1"),
      decision: "changes_requested",
      reviewerName: "Jane Doe",
      comment: "Fix spacing",
      now: T1,
    });
    const v2 = submitVersion(cr, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v2",
      previewUrl: "https://v2.acme.example",
      submittedAt: T2,
    });

    assertWorkflowError(
      () =>
        submitClientDecision(v2, {
          actorRole: "client_reviewer",
          decisionId: "dec-stale",
          reviewLink: makeLink("v1"),
          decision: "approved",
          reviewerName: "Jane Doe",
          now: T2,
        }),
      "STALE_VERSION"
    );
  });

  it("rejects duplicate decisions and mutations on approved versions (TC-13)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    const v1 = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://v1.acme.example",
      submittedAt: T0,
    });
    const approved = submitClientDecision(v1, {
      actorRole: "client_reviewer",
      decisionId: "dec-1",
      reviewLink: makeLink("v1"),
      decision: "approved",
      reviewerName: "Jane Doe",
      now: T1,
    });

    assertWorkflowError(
      () =>
        submitClientDecision(approved, {
          actorRole: "client_reviewer",
          decisionId: "dec-2",
          reviewLink: makeLink("v1"),
          decision: "changes_requested",
          reviewerName: "Jane Doe",
          comment: "Wait, change one thing",
          now: T2,
        }),
      "INVALID_STATE_TRANSITION"
    );
  });

  it("rejects expired, revoked, and cross-project review links (TC-06, TC-07, TC-19)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    const v1 = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://v1.acme.example",
      submittedAt: T0,
    });

    assertWorkflowError(
      () =>
        submitClientDecision(v1, {
          actorRole: "client_reviewer",
          decisionId: "dec-1",
          reviewLink: makeLink("v1", { expiresAt: T0 }),
          decision: "approved",
          reviewerName: "Jane Doe",
          now: T1,
        }),
      "LINK_EXPIRED"
    );

    assertWorkflowError(
      () =>
        submitClientDecision(v1, {
          actorRole: "client_reviewer",
          decisionId: "dec-1",
          reviewLink: makeLink("v1", { revokedAt: T0 }),
          decision: "approved",
          reviewerName: "Jane Doe",
          now: T1,
        }),
      "LINK_REVOKED"
    );

    assertWorkflowError(
      () =>
        submitClientDecision(v1, {
          actorRole: "client_reviewer",
          decisionId: "dec-1",
          reviewLink: makeLink("v1", { projectId: "other-project" }),
          decision: "approved",
          reviewerName: "Jane Doe",
          now: T1,
        }),
      "LINK_PROJECT_MISMATCH"
    );
  });

  it("rejects early handover and handover referencing non-approved version (TC-15, TC-16)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });
    const v1 = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://v1.acme.example",
      submittedAt: T0,
    });

    // Early handover while In Review
    assertWorkflowError(
      () =>
        recordHandover(v1, {
          actorRole: "agency_owner",
          actorId: OWNER_ID,
          approvedVersionId: "v1",
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
          handedOverAt: T1,
        }),
      "HANDOVER_NOT_APPROVED"
    );

    // Approve v2 after v1 changes requested, then try handover with v1
    const cr = submitClientDecision(v1, {
      actorRole: "client_reviewer",
      decisionId: "dec-1",
      reviewLink: makeLink("v1"),
      decision: "changes_requested",
      reviewerName: "Jane Doe",
      comment: "Fix nav",
      now: T1,
    });
    const v2 = submitVersion(cr, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v2",
      previewUrl: "https://v2.acme.example",
      submittedAt: T2,
    });
    const approvedV2 = submitClientDecision(v2, {
      actorRole: "client_reviewer",
      decisionId: "dec-2",
      reviewLink: makeLink("v2"),
      decision: "approved",
      reviewerName: "Jane Doe",
      now: T2,
    });

    assertWorkflowError(
      () =>
        recordHandover(approvedV2, {
          actorRole: "agency_owner",
          actorId: OWNER_ID,
          approvedVersionId: "v1",
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
          handedOverAt: T3,
        }),
      "HANDOVER_VERSION_MISMATCH"
    );
  });

  it("rejects invalid actor actions and changes after handover (TC-18)", () => {
    const draft = createProjectState({ id: PROJECT_ID, ownerId: OWNER_ID });

    // Client cannot submit versions
    assertWorkflowError(
      () =>
        submitVersion(draft, {
          actorRole: "client_reviewer",
          actorId: OWNER_ID,
          versionId: "v1",
          previewUrl: "https://v1.acme.example",
          submittedAt: T0,
        }),
      "UNAUTHORIZED_ACTOR"
    );

    // Different agency user cannot submit versions
    assertWorkflowError(
      () =>
        submitVersion(draft, {
          actorRole: "agency_owner",
          actorId: "other-agency",
          versionId: "v1",
          previewUrl: "https://v1.acme.example",
          submittedAt: T0,
        }),
      "UNAUTHORIZED_ACTOR"
    );

    const v1 = submitVersion(draft, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      versionId: "v1",
      previewUrl: "https://v1.acme.example",
      submittedAt: T0,
    });

    // Agency cannot submit client decision
    assertWorkflowError(
      () =>
        submitClientDecision(v1, {
          actorRole: "agency_owner",
          decisionId: "dec-1",
          reviewLink: makeLink("v1"),
          decision: "approved",
          reviewerName: "Agency",
          now: T1,
        }),
      "UNAUTHORIZED_ACTOR"
    );

    const approved = submitClientDecision(v1, {
      actorRole: "client_reviewer",
      decisionId: "dec-1",
      reviewLink: makeLink("v1"),
      decision: "approved",
      reviewerName: "Jane Doe",
      now: T1,
    });

    // Client cannot record handover
    assertWorkflowError(
      () =>
        recordHandover(approved, {
          actorRole: "client_reviewer",
          actorId: OWNER_ID,
          approvedVersionId: "v1",
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
          handedOverAt: T2,
        }),
      "UNAUTHORIZED_ACTOR"
    );

    const handedOver = recordHandover(approved, {
      actorRole: "agency_owner",
      actorId: OWNER_ID,
      approvedVersionId: "v1",
      recipientName: "Jane Doe",
      credentialsTransferredExternally: true,
      checklist: [],
      artifactLinks: [],
      handedOverAt: T2,
    });

    // No changes after handover
    assertWorkflowError(
      () =>
        submitVersion(handedOver, {
          actorRole: "agency_owner",
          actorId: OWNER_ID,
          versionId: "v2",
          previewUrl: "https://v2.acme.example",
          submittedAt: T3,
        }),
      "INVALID_STATE_TRANSITION"
    );

    assertWorkflowError(
      () =>
        submitClientDecision(handedOver, {
          actorRole: "client_reviewer",
          decisionId: "dec-2",
          reviewLink: makeLink("v1"),
          decision: "changes_requested",
          reviewerName: "Jane Doe",
          comment: "Too late",
          now: T3,
        }),
      "ALREADY_HANDED_OVER"
    );
  });
});
