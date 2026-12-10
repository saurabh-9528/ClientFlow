import { NextResponse } from "next/server";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import {
  loadScopedReviewPortalData,
  NO_STORE_HEADERS,
} from "@/lib/review-token";

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const requestId = createRequestId();
  const { token } = await context.params;

  try {
    const result = await loadScopedReviewPortalData(token);

    if (!result.ok) {
      logSanitizedEvent("warn", "review.read.rejected", {
        requestId,
        status: result.status,
        code: result.code,
        reviewLinkId: result.reviewLinkId,
        projectId: result.projectId,
      });
      return apiErrorResponse(
        result.status,
        result.code,
        result.message,
        requestId,
        NO_STORE_HEADERS,
      );
    }

    logSanitizedEvent("info", "review.read.succeeded", {
      requestId,
      reviewLinkId: result.reviewLinkId,
      projectId: result.projectId,
      versionId: result.versionId,
      canSubmitDecision: result.data.canSubmitDecision,
    });

    return NextResponse.json(result.data, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (err) {
    logSanitizedEvent("error", "review.read.error", {
      requestId,
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return apiErrorResponse(
      500,
      "INTERNAL_ERROR",
      "Unable to load review link.",
      requestId,
      NO_STORE_HEADERS,
    );
  }
}
