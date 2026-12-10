import { NextResponse } from "next/server";
import {
  apiErrorResponse,
  createRequestId,
  logSanitizedEvent,
} from "@/lib/api-error";
import { checkDatabaseHealth } from "@/lib/health";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

export async function GET(): Promise<NextResponse> {
  const requestId = createRequestId();
  const result = await checkDatabaseHealth();

  if (!result.ok) {
    logSanitizedEvent("error", "health.check.failed", {
      requestId,
      reason: result.reason,
    });
    return apiErrorResponse(
      503,
      "SERVICE_UNAVAILABLE",
      "Service unavailable.",
      requestId,
      NO_STORE_HEADERS,
    );
  }

  return NextResponse.json(
    { status: "ok", database: "reachable" },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
