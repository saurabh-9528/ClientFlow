import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "./prisma";

export const SESSION_COOKIE_NAME = "clientflow_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthenticatedAgencySession {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  expiresAt: Date;
}

export class AgencyAuthError extends Error {
  readonly status = 401;
  readonly code = "UNAUTHORIZED";

  constructor(message = "Authentication required.") {
    super(message);
    this.name = "AgencyAuthError";
  }
}

export function isAgencyAuthError(error: unknown): error is AgencyAuthError {
  return error instanceof AgencyAuthError;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function setSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
}

export function parseCookieValue(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key !== name) continue;
    const rawVal = pair.slice(idx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export async function createAgencySession(
  userId: string,
  db: PrismaClient = defaultPrisma,
): Promise<{ rawToken: string; expiresAt: Date; sessionId: string }> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const session = await db.agencySession.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  return {
    rawToken,
    expiresAt: session.expiresAt,
    sessionId: session.id,
  };
}

export async function revokeAgencySessionByToken(
  rawToken: string | null | undefined,
  db: PrismaClient = defaultPrisma,
): Promise<boolean> {
  if (!rawToken || rawToken.length < 16) {
    return false;
  }
  const tokenHash = hashSessionToken(rawToken);
  const result = await db.agencySession.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
  return result.count > 0;
}

export async function getAgencySessionFromToken(
  rawToken: string | null | undefined,
  db: PrismaClient = defaultPrisma,
): Promise<AuthenticatedAgencySession | null> {
  if (!rawToken || rawToken.length < 16) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const session = await db.agencySession.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
        },
      },
    },
  });

  if (!session || session.revokedAt !== null) {
    return null;
  }

  if (session.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  return {
    sessionId: session.id,
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    expiresAt: session.expiresAt,
  };
}

async function readSessionTokenFromContext(
  request?: Request,
): Promise<string | null> {
  if (request) {
    return parseCookieValue(
      request.headers.get("cookie"),
      SESSION_COOKIE_NAME,
    );
  }
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getOptionalAgencySession(
  request?: Request,
  db: PrismaClient = defaultPrisma,
): Promise<AuthenticatedAgencySession | null> {
  const rawToken = await readSessionTokenFromContext(request);
  return getAgencySessionFromToken(rawToken, db);
}

export async function requireAgencySession(
  request?: Request,
  db: PrismaClient = defaultPrisma,
): Promise<AuthenticatedAgencySession> {
  const session = await getOptionalAgencySession(request, db);
  if (!session) {
    throw new AgencyAuthError("Missing, expired, or revoked agency session.");
  }
  return session;
}
