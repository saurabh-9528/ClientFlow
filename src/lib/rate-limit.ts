import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";

export const WINDOW_MS = 15 * 60 * 1000;
export const PENDING_RESERVATION_TTL_MS = 60 * 1000;
export const MAX_ATTEMPTS_PER_IP = 15;
export const MAX_ATTEMPTS_PER_EMAIL = 5;
const GLOBAL_PRUNE_BATCH_SIZE = 100;

export class LoginRateLimiterError extends Error {
  constructor(message = "Login rate limiter store unavailable.") {
    super(message);
    this.name = "LoginRateLimiterError";
  }
}

export interface LimiterOptions {
  db?: PrismaClient;
  now?: Date;
}

export type LoginReservationResult =
  | {
      allowed: true;
      attemptGroupId: string;
      reservedAt: Date;
    }
  | {
      allowed: false;
      retryAfterSeconds: number;
    };

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

function getBucketKeys(ip: string, normalizedEmail: string): {
  ipKey: string;
  emailKey: string;
  orderedKeys: [string, string];
} {
  const ipKey = `ip:${ip}`;
  const emailKey = `email:${normalizedEmail}`;
  // Deterministic lexicographical ordering ("email:..." < "ip:...") prevents deadlocks.
  const orderedKeys: [string, string] =
    emailKey <= ipKey ? [emailKey, ipKey] : [ipKey, emailKey];
  return { ipKey, emailKey, orderedKeys };
}

export async function reserveLoginAttempt(
  ip: string,
  normalizedEmail: string,
  options: LimiterOptions = {},
): Promise<LoginReservationResult> {
  const db = options.db ?? defaultPrisma;
  const now = options.now ?? new Date();
  const { ipKey, emailKey, orderedKeys } = getBucketKeys(ip, normalizedEmail);

  try {
    return await db.$transaction(async (tx) => {
      for (const key of orderedKeys) {
        await tx.$executeRaw`
          INSERT INTO "login_rate_limit_buckets" ("key", "updated_at")
          VALUES (${key}, ${now})
          ON CONFLICT ("key") DO UPDATE SET "updated_at" = EXCLUDED."updated_at"
        `;
      }

      await tx.$queryRaw`
        SELECT "key"
        FROM "login_rate_limit_buckets"
        WHERE "key" = ANY(${orderedKeys}::text[])
        ORDER BY "key" ASC
        FOR UPDATE
      `;

      // Prune expired attempts for these buckets plus a bounded global batch.
      await tx.$executeRaw`
        DELETE FROM "login_rate_limit_attempts"
        WHERE "bucket_key" = ANY(${orderedKeys}::text[])
          AND "expires_at" <= ${now}
      `;
      await tx.$executeRaw`
        DELETE FROM "login_rate_limit_attempts"
        WHERE "id" IN (
          SELECT "id"
          FROM "login_rate_limit_attempts"
          WHERE "expires_at" <= ${now}
          LIMIT ${GLOBAL_PRUNE_BATCH_SIZE}
        )
      `;

      // Prune a bounded batch of inactive empty buckets without blocking concurrent callers.
      const bucketCutoff = new Date(now.getTime() - WINDOW_MS);
      await tx.$executeRaw`
        DELETE FROM "login_rate_limit_buckets"
        WHERE "key" IN (
          SELECT b."key"
          FROM "login_rate_limit_buckets" b
          WHERE b."updated_at" <= ${bucketCutoff}
            AND NOT EXISTS (
              SELECT 1
              FROM "login_rate_limit_attempts" a
              WHERE a."bucket_key" = b."key"
            )
          ORDER BY b."key" ASC
          LIMIT ${GLOBAL_PRUNE_BATCH_SIZE}
          FOR UPDATE OF b SKIP LOCKED
        )
      `;

      const activeAttempts = await tx.loginRateLimitAttempt.findMany({
        where: {
          bucketKey: { in: orderedKeys },
          expiresAt: { gt: now },
        },
        select: {
          bucketKey: true,
          expiresAt: true,
        },
        orderBy: { expiresAt: "asc" },
      });

      const ipActive = activeAttempts.filter((a) => a.bucketKey === ipKey);
      const emailActive = activeAttempts.filter((a) => a.bucketKey === emailKey);

      const ipBlocked = ipActive.length >= MAX_ATTEMPTS_PER_IP;
      const emailBlocked = emailActive.length >= MAX_ATTEMPTS_PER_EMAIL;

      if (ipBlocked || emailBlocked) {
        const candidateExpiries: number[] = [];
        if (ipBlocked && ipActive[0]) {
          candidateExpiries.push(ipActive[0].expiresAt.getTime());
        }
        if (emailBlocked && emailActive[0]) {
          candidateExpiries.push(emailActive[0].expiresAt.getTime());
        }
        const earliestExpiryMs = Math.min(...candidateExpiries);
        const retryAfterMs = Math.max(1000, earliestExpiryMs - now.getTime());
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }

      const attemptGroupId = crypto.randomUUID();
      const pendingExpiresAt = new Date(
        now.getTime() + PENDING_RESERVATION_TTL_MS,
      );

      await tx.loginRateLimitAttempt.createMany({
        data: [
          {
            id: crypto.randomUUID(),
            bucketKey: emailKey,
            attemptGroupId,
            status: "pending",
            createdAt: now,
            expiresAt: pendingExpiresAt,
          },
          {
            id: crypto.randomUUID(),
            bucketKey: ipKey,
            attemptGroupId,
            status: "pending",
            createdAt: now,
            expiresAt: pendingExpiresAt,
          },
        ],
      });

      return {
        allowed: true,
        attemptGroupId,
        reservedAt: now,
      };
    });
  } catch {
    throw new LoginRateLimiterError();
  }
}

export async function completeFailedLoginAttempt(
  attemptGroupId: string,
  options: LimiterOptions = {},
): Promise<void> {
  const db = options.db ?? defaultPrisma;
  const now = options.now ?? new Date();
  const failedExpiresAt = new Date(now.getTime() + WINDOW_MS);

  try {
    await db.loginRateLimitAttempt.updateMany({
      where: {
        attemptGroupId,
        status: "pending",
      },
      data: {
        status: "failed",
        expiresAt: failedExpiresAt,
      },
    });
  } catch {
    throw new LoginRateLimiterError();
  }
}

export async function completeSuccessfulLoginAttempt(
  attemptGroupId: string,
  normalizedEmail: string,
  reservedAt: Date,
  options: LimiterOptions = {},
): Promise<void> {
  const db = options.db ?? defaultPrisma;
  const emailKey = `email:${normalizedEmail}`;

  try {
    await db.$transaction(async (tx) => {
      // Remove this request's reservation from both IP and email buckets.
      await tx.loginRateLimitAttempt.deleteMany({
        where: { attemptGroupId },
      });

      // Clear only prior email failures at or before this request's reservation
      // so an older successful login cannot erase newer concurrent failures.
      await tx.loginRateLimitAttempt.deleteMany({
        where: {
          bucketKey: emailKey,
          status: "failed",
          createdAt: { lte: reservedAt },
        },
      });
    });
  } catch {
    throw new LoginRateLimiterError();
  }
}

export async function releaseLoginAttemptReservation(
  attemptGroupId: string,
  options: LimiterOptions = {},
): Promise<void> {
  const db = options.db ?? defaultPrisma;
  try {
    await db.loginRateLimitAttempt.deleteMany({
      where: {
        attemptGroupId,
        status: "pending",
      },
    });
  } catch {
    // Best-effort cleanup; abandoned pending rows expire after PENDING_RESERVATION_TTL_MS.
  }
}

export async function resetLoginRateLimiter(
  options: { db?: PrismaClient } = {},
): Promise<void> {
  const db = options.db ?? defaultPrisma;
  await db.$transaction(async (tx) => {
    await tx.loginRateLimitAttempt.deleteMany({});
    await tx.loginRateLimitBucket.deleteMany({});
  });
}
