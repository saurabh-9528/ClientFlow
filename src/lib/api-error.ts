import crypto from "node:crypto";
import { NextResponse } from "next/server";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}

export function createRequestId(): string {
  return `req_${crypto.randomBytes(12).toString("hex")}`;
}

export function apiErrorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string = createRequestId(),
  headers?: HeadersInit,
): NextResponse<ApiErrorBody> {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        requestId,
      },
    },
    { status, headers },
  );
}

export function logSanitizedEvent(
  level: "info" | "warn" | "error",
  event: string,
  context: Record<string, string | number | boolean | undefined>,
): void {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...context,
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}
