/**
 * Pure deterministic workflow state machine for ClientFlow.
 * Enforces: Draft -> In Review -> Changes Requested -> In Review -> Approved -> Handed Over.
 * Independent of HTTP, sessions, and database access.
 */

export type ProjectStatus =
  | "draft"
  | "in_review"
  | "changes_requested"
  | "approved"
  | "handed_over";

export type ActorRole = "agency_owner" | "client_reviewer";

export type DecisionType = "changes_requested" | "approved";

export type WorkflowErrorCode =
  | "UNAUTHORIZED_ACTOR"
  | "INVALID_STATE_TRANSITION"
  | "INVALID_PREVIEW_URL"
  | "STALE_VERSION"
  | "DUPLICATE_DECISION"
  | "MISSING_FEEDBACK"
  | "HANDOVER_NOT_APPROVED"
  | "HANDOVER_VERSION_MISMATCH"
  | "ALREADY_HANDED_OVER"
  | "LINK_EXPIRED"
  | "LINK_REVOKED"
  | "LINK_PROJECT_MISMATCH";

export class WorkflowError extends Error {
  public readonly code: WorkflowErrorCode;

  constructor(code: WorkflowErrorCode, message: string) {
    super(message);
    this.name = "WorkflowError";
    this.code = code;
  }
}

export interface VersionRecord {
  id: string;
  versionNumber: number;
  previewUrl: string;
  releaseNotes: string;
  submittedById: string;
  submittedAt: Date;
}

export interface DecisionRecord {
  id: string;
  versionId: string;
  reviewLinkId: string;
  decision: DecisionType;
  reviewerName: string;
  comment: string | null;
  decidedAt: Date;
}

export interface HandoverChecklistItem {
  key: string;
  label: string;
  completed: boolean;
  note?: string;
}

export interface HandoverArtifactLink {
  label: string;
  url: string;
}

export interface HandoverState {
  approvedVersionId: string;
  recipientName: string;
  recipientEmail: string | null;
  credentialsTransferredExternally: boolean;
  checklist: readonly HandoverChecklistItem[];
  artifactLinks: readonly HandoverArtifactLink[];
  handedOverById: string;
  handedOverAt: Date;
}

export interface ProjectWorkflowState {
  id: string;
  ownerId: string;
  status: ProjectStatus;
  activeVersionId: string | null;
  approvedVersionId: string | null;
  versions: readonly VersionRecord[];
  decisions: readonly DecisionRecord[];
  handover: HandoverState | null;
}

export interface ScopedReviewLink {
  id: string;
  projectId: string;
  versionId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface SubmitVersionInput {
  actorRole: ActorRole;
  actorId: string;
  versionId: string;
  previewUrl: string;
  releaseNotes?: string;
  submittedAt: Date;
}

export interface SubmitDecisionInput {
  actorRole: ActorRole;
  decisionId: string;
  reviewLink: ScopedReviewLink;
  decision: DecisionType;
  reviewerName: string;
  comment?: string | null;
  now: Date;
}

export interface RecordHandoverInput {
  actorRole: ActorRole;
  actorId: string;
  approvedVersionId: string;
  recipientName: string;
  recipientEmail?: string | null;
  credentialsTransferredExternally: boolean;
  checklist: readonly HandoverChecklistItem[];
  artifactLinks: readonly HandoverArtifactLink[];
  handedOverAt: Date;
}

export function createProjectState(params: {
  id: string;
  ownerId: string;
}): ProjectWorkflowState {
  return {
    id: params.id,
    ownerId: params.ownerId,
    status: "draft",
    activeVersionId: null,
    approvedVersionId: null,
    versions: [],
    decisions: [],
    handover: null,
  };
}

export function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return false;
    }
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function submitVersion(
  state: ProjectWorkflowState,
  input: SubmitVersionInput
): ProjectWorkflowState {
  if (input.actorRole !== "agency_owner") {
    throw new WorkflowError(
      "UNAUTHORIZED_ACTOR",
      "Only the agency owner can submit website versions."
    );
  }

  if (input.actorId !== state.ownerId) {
    throw new WorkflowError(
      "UNAUTHORIZED_ACTOR",
      "Only the project owner can submit versions for this project."
    );
  }

  if (state.status !== "draft" && state.status !== "changes_requested") {
    throw new WorkflowError(
      "INVALID_STATE_TRANSITION",
      `Cannot submit a version when project status is "${state.status}".`
    );
  }

  if (!isValidHttpUrl(input.previewUrl)) {
    throw new WorkflowError(
      "INVALID_PREVIEW_URL",
      "Preview URL must be a valid http:// or https:// URL."
    );
  }

  const nextVersionNumber = state.versions.length + 1;
  const newVersion: VersionRecord = {
    id: input.versionId,
    versionNumber: nextVersionNumber,
    previewUrl: input.previewUrl.trim(),
    releaseNotes: (input.releaseNotes ?? "").trim(),
    submittedById: input.actorId,
    submittedAt: input.submittedAt,
  };

  return {
    ...state,
    status: "in_review",
    activeVersionId: newVersion.id,
    versions: [...state.versions, newVersion],
  };
}

export function submitClientDecision(
  state: ProjectWorkflowState,
  input: SubmitDecisionInput
): ProjectWorkflowState {
  if (input.actorRole !== "client_reviewer") {
    throw new WorkflowError(
      "UNAUTHORIZED_ACTOR",
      "Only a client reviewer can submit a review decision."
    );
  }

  const { reviewLink, now } = input;

  if (reviewLink.projectId !== state.id) {
    throw new WorkflowError(
      "LINK_PROJECT_MISMATCH",
      "Review link does not belong to this project."
    );
  }

  if (reviewLink.revokedAt !== null) {
    throw new WorkflowError(
      "LINK_REVOKED",
      "This review link has been revoked."
    );
  }

  if (now.getTime() >= reviewLink.expiresAt.getTime()) {
    throw new WorkflowError(
      "LINK_EXPIRED",
      "This review link has expired."
    );
  }

  if (state.status === "handed_over") {
    throw new WorkflowError(
      "ALREADY_HANDED_OVER",
      "Cannot submit decisions after the project has been handed over."
    );
  }

  if (state.status === "approved") {
    throw new WorkflowError(
      "INVALID_STATE_TRANSITION",
      "Approved version decisions are immutable."
    );
  }

  if (state.status !== "in_review") {
    throw new WorkflowError(
      "INVALID_STATE_TRANSITION",
      `Cannot submit a decision when project status is "${state.status}".`
    );
  }

  if (state.activeVersionId !== reviewLink.versionId) {
    throw new WorkflowError(
      "STALE_VERSION",
      "Review link targets a stale version that is no longer active for review."
    );
  }

  const existingDecision = state.decisions.find(
    (d) => d.versionId === reviewLink.versionId
  );
  if (existingDecision) {
    throw new WorkflowError(
      "DUPLICATE_DECISION",
      "A decision has already been recorded for this version."
    );
  }

  const normalizedComment = input.comment?.trim() ?? "";
  if (input.decision === "changes_requested" && normalizedComment.length === 0) {
    throw new WorkflowError(
      "MISSING_FEEDBACK",
      "Non-blank feedback is required when requesting changes."
    );
  }

  const normalizedReviewer = input.reviewerName.trim();
  if (normalizedReviewer.length === 0) {
    throw new WorkflowError(
      "MISSING_FEEDBACK",
      "Reviewer name is required."
    );
  }

  const newDecision: DecisionRecord = {
    id: input.decisionId,
    versionId: reviewLink.versionId,
    reviewLinkId: reviewLink.id,
    decision: input.decision,
    reviewerName: normalizedReviewer,
    comment: normalizedComment.length > 0 ? normalizedComment : null,
    decidedAt: now,
  };

  if (input.decision === "changes_requested") {
    return {
      ...state,
      status: "changes_requested",
      decisions: [...state.decisions, newDecision],
    };
  }

  return {
    ...state,
    status: "approved",
    approvedVersionId: reviewLink.versionId,
    decisions: [...state.decisions, newDecision],
  };
}

export function recordHandover(
  state: ProjectWorkflowState,
  input: RecordHandoverInput
): ProjectWorkflowState {
  if (input.actorRole !== "agency_owner") {
    throw new WorkflowError(
      "UNAUTHORIZED_ACTOR",
      "Only the agency owner can record the final handover."
    );
  }

  if (input.actorId !== state.ownerId) {
    throw new WorkflowError(
      "UNAUTHORIZED_ACTOR",
      "Only the project owner can record handover for this project."
    );
  }

  if (state.status === "handed_over" || state.handover !== null) {
    throw new WorkflowError(
      "ALREADY_HANDED_OVER",
      "Project has already been handed over."
    );
  }

  if (state.status !== "approved" || state.approvedVersionId === null) {
    throw new WorkflowError(
      "HANDOVER_NOT_APPROVED",
      "Cannot record handover before a version is approved."
    );
  }

  if (input.approvedVersionId !== state.approvedVersionId) {
    throw new WorkflowError(
      "HANDOVER_VERSION_MISMATCH",
      "Handover must reference the exact approved version."
    );
  }

  const recipientName = input.recipientName.trim();
  if (recipientName.length === 0) {
    throw new WorkflowError(
      "MISSING_FEEDBACK",
      "Recipient name is required for handover."
    );
  }

  return {
    ...state,
    status: "handed_over",
    handover: {
      approvedVersionId: input.approvedVersionId,
      recipientName,
      recipientEmail: input.recipientEmail?.trim() || null,
      credentialsTransferredExternally: input.credentialsTransferredExternally,
      checklist: [...input.checklist],
      artifactLinks: [...input.artifactLinks],
      handedOverById: input.actorId,
      handedOverAt: input.handedOverAt,
    },
  };
}
