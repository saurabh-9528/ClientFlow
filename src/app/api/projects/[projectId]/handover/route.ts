import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import {
  isValidHttpUrl,
  recordHandover,
  WorkflowError,
  type HandoverArtifactLink,
  type HandoverChecklistItem,
  type HandoverState,
  type ProjectStatus,
} from "@/domain/workflow";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { isAgencyAuthError, requireAgencySession } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/csrf";
import { isValidEmail, normalizeEmail } from "@/lib/password";
import { prisma } from "@/lib/prisma";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_BODY_KEYS = new Set([
  "approvedVersionId",
  "recipientName",
  "recipientEmail",
  "credentialsTransferredExternally",
  "checklist",
  "artifactLinks",
]);
const ALLOWED_CHECKLIST_KEYS = new Set(["key", "label", "completed", "note"]);
const ALLOWED_ARTIFACT_KEYS = new Set(["label", "url"]);

const MAX_RECIPIENT_NAME = 120;
const MAX_CHECKLIST_ITEMS = 50;
const MAX_ARTIFACT_LINKS = 30;

const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
  /\b(password|passwd|passphrase|secret|api[_-]?key|access[_-]?token|private[_-]?key)\s*[:=]\s*\S+/i,
  /\b(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk_live_[A-Za-z0-9]{16,})\b/,
];

function containsSecretPattern(value: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(value));
}

function hasOnlyAllowedKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
): boolean {
  return Object.keys(obj).every((k) => allowed.has(k));
}

class HandoverHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HandoverHttpError";
    this.status = status;
    this.code = code;
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<NextResponse> {
  const requestId = createRequestId();

  let session;
  try {
    session = await requireAgencySession(request);
  } catch (err) {
    if (isAgencyAuthError(err)) {
      logSanitizedEvent("warn", "handover.create.unauthorized", { requestId });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "handover.create.auth_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to verify session.",
      requestId,
    );
  }

  if (!verifySameOrigin(request)) {
    logSanitizedEvent("warn", "handover.create.csrf_rejected", {
      requestId,
      userId: session.userId,
    });
    return apiErrorResponse(
      403,
      "CSRF_REJECTED",
      "Cross-origin request rejected.",
      requestId,
    );
  }

  const { projectId } = await context.params;
  if (!UUID_REGEX.test(projectId)) {
    return apiErrorResponse(
      404,
      "PROJECT_NOT_FOUND",
      "Project not found.",
      requestId,
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Content-Type must be application/json.",
      requestId,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Request body must be valid JSON.",
      requestId,
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    !hasOnlyAllowedKeys(body as Record<string, unknown>, ALLOWED_BODY_KEYS)
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Request body must be a JSON object with allowed handover fields only.",
      requestId,
    );
  }

  const payload = body as Record<string, unknown>;

  if (
    typeof payload.approvedVersionId !== "string" ||
    !UUID_REGEX.test(payload.approvedVersionId)
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "approvedVersionId is required and must be a valid UUID.",
      requestId,
    );
  }
  const approvedVersionId = payload.approvedVersionId;

  if (
    typeof payload.recipientName !== "string" ||
    payload.recipientName.trim().length === 0 ||
    payload.recipientName.trim().length > MAX_RECIPIENT_NAME
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      `recipientName is required and must be between 1 and ${MAX_RECIPIENT_NAME} characters.`,
      requestId,
    );
  }
  const recipientName = payload.recipientName.trim();

  let recipientEmail: string | null = null;
  if (payload.recipientEmail !== undefined && payload.recipientEmail !== null) {
    if (typeof payload.recipientEmail !== "string") {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "recipientEmail must be a string.",
        requestId,
      );
    }
    const trimmedEmail = payload.recipientEmail.trim();
    if (trimmedEmail.length > 0) {
      const normalized = normalizeEmail(trimmedEmail);
      if (!isValidEmail(normalized)) {
        return apiErrorResponse(
          400,
          "INVALID_INPUT",
          "recipientEmail must be a valid email address.",
          requestId,
        );
      }
      recipientEmail = normalized;
    }
  }

  if (typeof payload.credentialsTransferredExternally !== "boolean") {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "credentialsTransferredExternally must be a boolean.",
      requestId,
    );
  }
  const credentialsTransferredExternally =
    payload.credentialsTransferredExternally;

  if (
    !Array.isArray(payload.checklist) ||
    payload.checklist.length > MAX_CHECKLIST_ITEMS
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      `checklist must be an array of at most ${MAX_CHECKLIST_ITEMS} items.`,
      requestId,
    );
  }

  const checklist: HandoverChecklistItem[] = [];
  for (const rawItem of payload.checklist) {
    if (
      typeof rawItem !== "object" ||
      rawItem === null ||
      Array.isArray(rawItem) ||
      !hasOnlyAllowedKeys(
        rawItem as Record<string, unknown>,
        ALLOWED_CHECKLIST_KEYS,
      )
    ) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "Each checklist item must contain only allowed fields (key, label, completed, note).",
        requestId,
      );
    }
    const item = rawItem as Record<string, unknown>;
    if (
      typeof item.key !== "string" ||
      item.key.trim().length === 0 ||
      item.key.trim().length > 64 ||
      typeof item.label !== "string" ||
      item.label.trim().length === 0 ||
      item.label.trim().length > 200 ||
      typeof item.completed !== "boolean"
    ) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "Each checklist item requires non-empty key, label, and boolean completed.",
        requestId,
      );
    }
    let note: string | undefined;
    if (item.note !== undefined && item.note !== null) {
      if (typeof item.note !== "string" || item.note.trim().length > 500) {
        return apiErrorResponse(
          400,
          "INVALID_INPUT",
          "Checklist note must be a string of at most 500 characters.",
          requestId,
        );
      }
      const trimmedNote = item.note.trim();
      if (trimmedNote.length > 0) {
        note = trimmedNote;
      }
    }
    checklist.push({
      key: item.key.trim(),
      label: item.label.trim(),
      completed: item.completed,
      ...(note !== undefined ? { note } : {}),
    });
  }

  if (
    !Array.isArray(payload.artifactLinks) ||
    payload.artifactLinks.length > MAX_ARTIFACT_LINKS
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      `artifactLinks must be an array of at most ${MAX_ARTIFACT_LINKS} items.`,
      requestId,
    );
  }

  const artifactLinks: HandoverArtifactLink[] = [];
  for (const rawLink of payload.artifactLinks) {
    if (
      typeof rawLink !== "object" ||
      rawLink === null ||
      Array.isArray(rawLink) ||
      !hasOnlyAllowedKeys(
        rawLink as Record<string, unknown>,
        ALLOWED_ARTIFACT_KEYS,
      )
    ) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "Each artifact link must contain only label and url.",
        requestId,
      );
    }
    const link = rawLink as Record<string, unknown>;
    if (
      typeof link.label !== "string" ||
      link.label.trim().length === 0 ||
      link.label.trim().length > 120 ||
      typeof link.url !== "string" ||
      link.url.trim().length > 2048 ||
      !isValidHttpUrl(link.url)
    ) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "Each artifact link requires a non-empty label and an absolute http:// or https:// url without embedded credentials.",
        requestId,
      );
    }
    artifactLinks.push({
      label: link.label.trim(),
      url: link.url.trim(),
    });
  }

  const textFieldsToScan: string[] = [recipientName];
  if (recipientEmail) textFieldsToScan.push(recipientEmail);
  for (const item of checklist) {
    textFieldsToScan.push(item.key, item.label);
    if (item.note) textFieldsToScan.push(item.note);
  }
  for (const link of artifactLinks) {
    textFieldsToScan.push(link.label);
  }

  if (textFieldsToScan.some((text) => containsSecretPattern(text))) {
    logSanitizedEvent("warn", "handover.create.secret_pattern_rejected", {
      requestId,
      userId: session.userId,
      projectId,
    });
    return apiErrorResponse(
      400,
      "SECRET_PATTERN_DETECTED",
      "Handover payload appears to contain a password, private key, or secret token. Transfer credentials externally.",
      requestId,
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockedProjects = await tx.$queryRaw<
        Array<{
          id: string;
          ownerId: string;
          status: string;
          activeVersionId: string | null;
          approvedVersionId: string | null;
        }>
      >`
        SELECT
          id,
          owner_id::text AS "ownerId",
          status::text AS status,
          active_version_id::text AS "activeVersionId",
          approved_version_id::text AS "approvedVersionId"
        FROM projects
        WHERE id = ${projectId}::uuid AND owner_id = ${session.userId}::uuid
        FOR UPDATE
      `;

      const lockedProject = lockedProjects[0];
      if (!lockedProject) {
        throw new HandoverHttpError(
          404,
          "PROJECT_NOT_FOUND",
          "Project not found.",
        );
      }

      const existingHandover = await tx.handoverRecord.findUnique({
        where: { projectId },
        select: { id: true },
      });

      const nextState = recordHandover(
        {
          id: lockedProject.id,
          ownerId: lockedProject.ownerId,
          status: lockedProject.status as ProjectStatus,
          activeVersionId: lockedProject.activeVersionId,
          approvedVersionId: lockedProject.approvedVersionId,
          versions: [],
          decisions: [],
          handover: existingHandover
            ? ({} as HandoverState)
            : null,
        },
        {
          actorRole: "agency_owner",
          actorId: session.userId,
          approvedVersionId,
          recipientName,
          recipientEmail,
          credentialsTransferredExternally,
          checklist,
          artifactLinks,
          handedOverAt: new Date(),
        },
      );

      const handoverState = nextState.handover!;

      const handoverRecord = await tx.handoverRecord.create({
        data: {
          projectId,
          approvedVersionId: handoverState.approvedVersionId,
          recipientName: handoverState.recipientName,
          recipientEmail: handoverState.recipientEmail,
          credentialsTransferredExternally:
            handoverState.credentialsTransferredExternally,
          checklistJson:
            handoverState.checklist as unknown as Prisma.InputJsonValue,
          artifactLinksJson:
            handoverState.artifactLinks as unknown as Prisma.InputJsonValue,
          handedOverById: session.userId,
          handedOverAt: handoverState.handedOverAt,
        },
      });

      const updatedProject = await tx.project.update({
        where: { id: projectId },
        data: { status: "handed_over" },
      });

      await tx.auditEvent.create({
        data: {
          projectId,
          versionId: handoverState.approvedVersionId,
          actorType: "agency_owner",
          actorIdentifier: session.userId,
          eventType: "handover.recorded",
          metadataJson: {
            handoverRecordId: handoverRecord.id,
            approvedVersionId: handoverState.approvedVersionId,
            credentialsTransferredExternally:
              handoverState.credentialsTransferredExternally,
            checklistCount: handoverState.checklist.length,
            artifactLinkCount: handoverState.artifactLinks.length,
          },
        },
      });

      return { handoverRecord, project: updatedProject };
    });

    logSanitizedEvent("info", "handover.create.succeeded", {
      requestId,
      userId: session.userId,
      projectId,
      handoverRecordId: result.handoverRecord.id,
      approvedVersionId,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof HandoverHttpError) {
      return apiErrorResponse(err.status, err.code, err.message, requestId);
    }
    if (err instanceof WorkflowError) {
      const status =
        err.code === "UNAUTHORIZED_ACTOR"
          ? 403
          : err.code === "MISSING_FEEDBACK"
            ? 400
            : 409;
      logSanitizedEvent("warn", "handover.create.workflow_rejected", {
        requestId,
        userId: session.userId,
        projectId,
        code: err.code,
      });
      return apiErrorResponse(status, err.code, err.message, requestId);
    }

    logSanitizedEvent("error", "handover.create.error", {
      requestId,
      userId: session.userId,
      projectId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to record handover.",
      requestId,
    );
  }
}
