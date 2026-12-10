import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { resolveAppBaseUrl } from "@/lib/env";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { isAgencyAuthError, requireAgencySession } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_EXPIRES_IN_DAYS = 14;
const MAX_EXPIRES_IN_DAYS = 90;
const MAX_LABEL_LENGTH = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

class ProjectNotFoundError extends Error {
  constructor() {
    super("Project not found.");
    this.name = "ProjectNotFoundError";
  }
}

class VersionNotFoundError extends Error {
  constructor() {
    super("Website version not found for this project.");
    this.name = "VersionNotFoundError";
  }
}

class VersionIneligibleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VersionIneligibleError";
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
      logSanitizedEvent("warn", "review_links.create.unauthorized", {
        requestId,
      });
      return apiErrorResponse(401, err.code, err.message, requestId);
    }
    logSanitizedEvent("error", "review_links.create.auth_error", {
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
    logSanitizedEvent("warn", "review_links.create.csrf_rejected", {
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

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "Request body must be a JSON object.",
      requestId,
    );
  }

  const payload = body as Record<string, unknown>;
  if (
    typeof payload.versionId !== "string" ||
    !UUID_REGEX.test(payload.versionId)
  ) {
    return apiErrorResponse(
      400,
      "INVALID_INPUT",
      "versionId is required and must be a valid UUID.",
      requestId,
    );
  }
  const versionId = payload.versionId;

  let label: string | null = null;
  if (payload.label !== undefined && payload.label !== null) {
    if (typeof payload.label !== "string") {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        "label must be a string.",
        requestId,
      );
    }
    const trimmedLabel = payload.label.trim();
    if (trimmedLabel.length > MAX_LABEL_LENGTH) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        `label must be at most ${MAX_LABEL_LENGTH} characters.`,
        requestId,
      );
    }
    label = trimmedLabel.length > 0 ? trimmedLabel : null;
  }

  let expiresInDays = DEFAULT_EXPIRES_IN_DAYS;
  if (payload.expiresInDays !== undefined && payload.expiresInDays !== null) {
    if (
      typeof payload.expiresInDays !== "number" ||
      !Number.isInteger(payload.expiresInDays) ||
      payload.expiresInDays < 1 ||
      payload.expiresInDays > MAX_EXPIRES_IN_DAYS
    ) {
      return apiErrorResponse(
        400,
        "INVALID_INPUT",
        `expiresInDays must be an integer between 1 and ${MAX_EXPIRES_IN_DAYS}.`,
        requestId,
      );
    }
    expiresInDays = payload.expiresInDays;
  }

  let appBaseUrl: string;
  try {
    appBaseUrl = resolveAppBaseUrl();
  } catch (err) {
    logSanitizedEvent("error", "review_links.create.config_error", {
      requestId,
      errorName: err instanceof Error ? err.name : "ConfigError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Server configuration error.",
      requestId,
    );
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + expiresInDays * DAY_MS);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const lockedProjects = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          activeVersionId: string | null;
        }>
      >`
        SELECT
          id,
          status::text AS status,
          active_version_id::text AS "activeVersionId"
        FROM projects
        WHERE id = ${projectId}::uuid AND owner_id = ${session.userId}::uuid
        FOR UPDATE
      `;

      if (lockedProjects.length === 0) {
        throw new ProjectNotFoundError();
      }

      const project = lockedProjects[0];

      const version = await tx.websiteVersion.findFirst({
        where: { id: versionId, projectId },
        select: { id: true },
      });
      if (!version) {
        throw new VersionNotFoundError();
      }

      if (
        project.status !== "in_review" ||
        project.activeVersionId !== versionId
      ) {
        throw new VersionIneligibleError(
          "Review links can only be issued for the active version while the project is in_review.",
        );
      }

      const link = await tx.reviewLink.create({
        data: {
          projectId,
          versionId,
          tokenHash,
          label,
          expiresAt,
          createdById: session.userId,
        },
        select: {
          id: true,
          versionId: true,
          label: true,
          expiresAt: true,
        },
      });

      await tx.auditEvent.create({
        data: {
          projectId,
          versionId,
          actorType: "agency_owner",
          actorIdentifier: session.userId,
          eventType: "review_link.created",
          metadataJson: {
            reviewLinkId: link.id,
            label: link.label,
            expiresAt: link.expiresAt.toISOString(),
          },
        },
      });

      return link;
    });

    logSanitizedEvent("info", "review_links.create.succeeded", {
      requestId,
      userId: session.userId,
      projectId,
      versionId,
      reviewLinkId: created.id,
    });

    return NextResponse.json(
      {
        id: created.id,
        versionId: created.versionId,
        label: created.label,
        reviewUrl: `${appBaseUrl}/review/${rawToken}`,
        expiresAt: created.expiresAt,
      },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
        },
      },
    );
  } catch (err) {
    if (err instanceof ProjectNotFoundError) {
      return apiErrorResponse(
        404,
        "PROJECT_NOT_FOUND",
        "Project not found.",
        requestId,
      );
    }
    if (err instanceof VersionNotFoundError) {
      return apiErrorResponse(
        404,
        "VERSION_NOT_FOUND",
        "Website version not found for this project.",
        requestId,
      );
    }
    if (err instanceof VersionIneligibleError) {
      return apiErrorResponse(
        409,
        "INVALID_STATE_TRANSITION",
        err.message,
        requestId,
      );
    }

    logSanitizedEvent("error", "review_links.create.error", {
      requestId,
      userId: session.userId,
      projectId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to generate review link.",
      requestId,
    );
  }
}
