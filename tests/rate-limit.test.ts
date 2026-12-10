import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import {
  completeFailedLoginAttempt,
  completeSuccessfulLoginAttempt,
  LoginRateLimiterError,
  MAX_ATTEMPTS_PER_EMAIL,
  MAX_ATTEMPTS_PER_IP,
  PENDING_RESERVATION_TTL_MS,
  reserveLoginAttempt,
  WINDOW_MS,
} from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const IP_PREFIX = `203.0.113.${RUN_ID}`;
const EMAIL_DOMAIN = `rl-${RUN_ID}.clientflow.test`;
const TEST_PASSWORD = "RateLimit-Password-12345!";

const createdUserIds: string[] = [];
const createdKeys = new Set<string>();

function trackKeys(ip: string, email: string): { ip: string; email: string } {
  createdKeys.add(`ip:${ip}`);
  createdKeys.add(`email:${email}`);
  return { ip, email };
}

function createIsolatedPrismaClient(): {
  client: PrismaClient;
  close: () => Promise<void>;
} {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must be set");
  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });
  return {
    client,
    close: async () => {
      await client.$disconnect();
      await pool.end();
    },
  };
}

describe("PostgreSQL-Backed Shared Login Rate Limiter (Task 5.1, TC-28)", () => {
  let userEmail = "";

  before(async () => {
    userEmail = `owner-${RUN_ID}@${EMAIL_DOMAIN}`;
    const user = await provisionAgencyUser(
      {
        email: userEmail,
        name: "Rate Limit Test Owner",
        password: TEST_PASSWORD,
      },
      prisma,
    );
    createdUserIds.push(user.id);
    trackKeys("198.51.100.1", userEmail);
  });

  after(async () => {
    if (createdKeys.size > 0) {
      const keys = Array.from(createdKeys);
      await prisma.loginRateLimitAttempt.deleteMany({
        where: { bucketKey: { in: keys } },
      });
      await prisma.loginRateLimitBucket.deleteMany({
        where: { key: { in: keys } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.agencySession.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.agencyUser.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  });

  it("enforces independent email limit (5) with exact boundary and Retry-After", async () => {
    const { ip, email } = trackKeys(`${IP_PREFIX}.1`, `email-limit@${EMAIL_DOMAIN}`);
    const otherEmail = `other-${RUN_ID}@${EMAIL_DOMAIN}`;
    trackKeys(ip, otherEmail);
    const t0 = new Date("2026-12-10T12:00:00.000Z");

    for (let i = 0; i < MAX_ATTEMPTS_PER_EMAIL; i++) {
      const res = await reserveLoginAttempt(ip, email, {
        now: new Date(t0.getTime() + i * 1000),
      });
      assert.equal(res.allowed, true);
      if (res.allowed) {
        await completeFailedLoginAttempt(res.attemptGroupId, {
          now: new Date(t0.getTime() + i * 1000),
        });
      }
    }

    const blocked = await reserveLoginAttempt(ip, email, {
      now: new Date(t0.getTime() + 10_000),
    });
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) {
      assert.ok(blocked.retryAfterSeconds >= 880 && blocked.retryAfterSeconds <= 900);
    }

    // Same IP, different email is still allowed (email bucket is independent)
    const otherAllowed = await reserveLoginAttempt(ip, otherEmail, {
      now: new Date(t0.getTime() + 10_000),
    });
    assert.equal(otherAllowed.allowed, true);
  });

  it("enforces independent IP limit (15) across distinct emails and allows other IPs", async () => {
    const ip = `${IP_PREFIX}.2`;
    const otherIp = `${IP_PREFIX}.3`;
    const t0 = new Date("2026-12-10T12:00:00.000Z");

    for (let i = 0; i < MAX_ATTEMPTS_PER_IP; i++) {
      const email = `ip-user-${i}@${EMAIL_DOMAIN}`;
      trackKeys(ip, email);
      const res = await reserveLoginAttempt(ip, email, {
        now: new Date(t0.getTime() + i * 1000),
      });
      assert.equal(res.allowed, true);
      if (res.allowed) {
        await completeFailedLoginAttempt(res.attemptGroupId, {
          now: new Date(t0.getTime() + i * 1000),
        });
      }
    }

    const blockedEmail = `ip-user-16@${EMAIL_DOMAIN}`;
    trackKeys(ip, blockedEmail);
    const blocked = await reserveLoginAttempt(ip, blockedEmail, {
      now: new Date(t0.getTime() + 20_000),
    });
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) {
      assert.ok(blocked.retryAfterSeconds >= 870 && blocked.retryAfterSeconds <= 900);
    }

    // Different IP is unaffected
    trackKeys(otherIp, blockedEmail);
    const allowedOtherIp = await reserveLoginAttempt(otherIp, blockedEmail, {
      now: new Date(t0.getTime() + 20_000),
    });
    assert.equal(allowedOtherIp.allowed, true);
  });

  it("expires failed attempts after 15m and abandoned pending reservations after 60s", async () => {
    const { ip, email } = trackKeys(`${IP_PREFIX}.4`, `expiry@${EMAIL_DOMAIN}`);
    const t0 = new Date("2026-12-10T12:00:00.000Z");

    // Fill email bucket with 4 failed + 1 abandoned pending reservation
    for (let i = 0; i < 4; i++) {
      const res = await reserveLoginAttempt(ip, email, { now: t0 });
      assert.equal(res.allowed, true);
      if (res.allowed) {
        await completeFailedLoginAttempt(res.attemptGroupId, { now: t0 });
      }
    }
    const abandoned = await reserveLoginAttempt(ip, email, { now: t0 });
    assert.equal(abandoned.allowed, true);

    // At t0 + 30s, pending reservation still counts -> 6th attempt blocked
    const blockedAt30s = await reserveLoginAttempt(ip, email, {
      now: new Date(t0.getTime() + 30_000),
    });
    assert.equal(blockedAt30s.allowed, false);

    // At t0 + 61s, abandoned pending reservation expired -> 1 slot freed
    const allowedAt61s = await reserveLoginAttempt(ip, email, {
      now: new Date(t0.getTime() + PENDING_RESERVATION_TTL_MS + 1000),
    });
    assert.equal(allowedAt61s.allowed, true);
    if (allowedAt61s.allowed) {
      await completeFailedLoginAttempt(allowedAt61s.attemptGroupId, {
        now: new Date(t0.getTime() + PENDING_RESERVATION_TTL_MS + 1000),
      });
    }

    // After WINDOW_MS + 1s from t0, initial 4 failures have expired
    const afterWindow = await reserveLoginAttempt(ip, email, {
      now: new Date(t0.getTime() + WINDOW_MS + 1000),
    });
    assert.equal(afterWindow.allowed, true);
  });

  it("preserves IP failures and newer email failures when an older login succeeds", async () => {
    const { ip, email } = trackKeys(`${IP_PREFIX}.5`, `overlap@${EMAIL_DOMAIN}`);
    const t0 = new Date("2026-12-10T12:00:00.000Z");

    // Pre-existing failure at t0
    const prior = await reserveLoginAttempt(ip, email, { now: t0 });
    assert.equal(prior.allowed, true);
    if (prior.allowed) {
      await completeFailedLoginAttempt(prior.attemptGroupId, { now: t0 });
    }

    // Request A reserves at t0 + 1000ms (will succeed later)
    const reqA = await reserveLoginAttempt(ip, email, {
      now: new Date(t0.getTime() + 1000),
    });
    assert.equal(reqA.allowed, true);

    // Request B reserves at t0 + 2000ms and fails
    const reqB = await reserveLoginAttempt(ip, email, {
      now: new Date(t0.getTime() + 2000),
    });
    assert.equal(reqB.allowed, true);
    if (reqB.allowed) {
      await completeFailedLoginAttempt(reqB.attemptGroupId, {
        now: new Date(t0.getTime() + 2500),
      });
    }

    // Request A now completes successfully at t0 + 3000ms
    if (reqA.allowed) {
      await completeSuccessfulLoginAttempt(
        reqA.attemptGroupId,
        email,
        reqA.reservedAt,
      );
    }

    // Email bucket must have cleared `prior` (<= t0+1000) AND reqA,
    // while preserving reqB's newer failure (createdAt = t0+2000)
    const emailRemaining = await prisma.loginRateLimitAttempt.count({
      where: { bucketKey: `email:${email}` },
    });
    assert.equal(emailRemaining, 1);

    // IP bucket must preserve both `prior` and `reqB` failures (2 total),
    // while removing `reqA`'s reservation
    const ipRemaining = await prisma.loginRateLimitAttempt.count({
      where: { bucketKey: `ip:${ip}` },
    });
    assert.equal(ipRemaining, 2);
  });

  it("serializes concurrent attempts across independent callers within threshold", async () => {
    const callerA = createIsolatedPrismaClient();
    const callerB = createIsolatedPrismaClient();

    try {
      // 1. Concurrent email-bucket race (10 requests across 2 independent DB clients -> max 5 admitted)
      const { ip, email } = trackKeys(`${IP_PREFIX}.6`, `race-email@${EMAIL_DOMAIN}`);
      const emailResults = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          reserveLoginAttempt(ip, email, {
            db: idx % 2 === 0 ? callerA.client : callerB.client,
          }),
        ),
      );
      const emailAdmitted = emailResults.filter((r) => r.allowed).length;
      const emailRejected = emailResults.filter((r) => !r.allowed).length;
      assert.equal(emailAdmitted, MAX_ATTEMPTS_PER_EMAIL);
      assert.equal(emailRejected, 10 - MAX_ATTEMPTS_PER_EMAIL);

      // 2. Concurrent IP-bucket race (20 distinct-email requests across 2 clients -> max 15 admitted)
      const ipRace = `${IP_PREFIX}.7`;
      const ipResults = await Promise.all(
        Array.from({ length: 20 }, (_, idx) => {
          const e = `race-ip-${idx}@${EMAIL_DOMAIN}`;
          trackKeys(ipRace, e);
          return reserveLoginAttempt(ipRace, e, {
            db: idx % 2 === 0 ? callerA.client : callerB.client,
          });
        }),
      );
      const ipAdmitted = ipResults.filter((r) => r.allowed).length;
      const ipRejected = ipResults.filter((r) => !r.allowed).length;
      assert.equal(ipAdmitted, MAX_ATTEMPTS_PER_IP);
      assert.equal(ipRejected, 20 - MAX_ATTEMPTS_PER_IP);
    } finally {
      await callerA.close();
      await callerB.close();
    }
  });

  it("fails closed with 503 RATE_LIMITER_UNAVAILABLE and issues no session on store failure", async () => {
    const brokenDb = {
      $transaction: async () => {
        throw new Error("Simulated PostgreSQL connection drop");
      },
      loginRateLimitAttempt: {
        updateMany: async () => {
          throw new Error("Simulated PostgreSQL connection drop");
        },
      },
    } as unknown as PrismaClient;

    await assert.rejects(
      () =>
        reserveLoginAttempt(`${IP_PREFIX}.8`, `fail@${EMAIL_DOMAIN}`, {
          db: brokenDb,
        }),
      LoginRateLimiterError,
    );

    const originalTx = prisma.$transaction.bind(prisma);
    (prisma as unknown as { $transaction: unknown }).$transaction = async () => {
      throw new Error("Simulated PostgreSQL outage");
    };

    try {
      const sessionsBefore = await prisma.agencySession.count({
        where: { userId: { in: createdUserIds } },
      });

      const res = await loginPost(
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            "x-forwarded-for": `${IP_PREFIX}.9`,
          },
          body: JSON.stringify({
            email: userEmail,
            password: TEST_PASSWORD,
          }),
        }),
      );

      assert.equal(res.status, 503);
      const body = (await res.json()) as {
        error: { code: string; message: string };
      };
      assert.equal(body.error.code, "RATE_LIMITER_UNAVAILABLE");
      assert.ok(!body.error.message.includes("Simulated"));
      assert.ok(!body.error.message.includes("postgres"));

      const setCookie = res.headers.get("set-cookie") ?? "";
      assert.ok(!setCookie.includes(SESSION_COOKIE_NAME));

      const sessionsAfter = await prisma.agencySession.count({
        where: { userId: { in: createdUserIds } },
      });
      assert.equal(sessionsAfter, sessionsBefore);
    } finally {
      (prisma as unknown as { $transaction: unknown }).$transaction = originalTx;
    }
  });

  it("prunes eligible empty buckets in bounded batches without removing active buckets or breaking concurrent limits", async () => {
    const t0 = new Date("2026-12-10T12:00:00.000Z");
    const staleUpdatedAt = new Date(t0.getTime() - WINDOW_MS - 1000);

    // 1. Seed 105 inactive empty buckets + 1 active bucket with an active attempt
    const staleKeys = Array.from({ length: 105 }, (_, i) => {
      const k = `email:stale-${RUN_ID}-${i}@${EMAIL_DOMAIN}`;
      createdKeys.add(k);
      return k;
    });
    await prisma.loginRateLimitBucket.createMany({
      data: staleKeys.map((key) => ({ key, updatedAt: staleUpdatedAt })),
    });

    const activePair = trackKeys(`${IP_PREFIX}.10`, `active-${RUN_ID}@${EMAIL_DOMAIN}`);
    const activeRes = await reserveLoginAttempt(activePair.ip, activePair.email, {
      now: t0,
    });
    assert.equal(activeRes.allowed, true);
    if (activeRes.allowed) {
      await completeFailedLoginAttempt(activeRes.attemptGroupId, { now: t0 });
    }

    // First cleanup pass (triggered by activeRes): bounded to 100 empty buckets, leaving 5
    const remainingAfterPass1 = await prisma.loginRateLimitBucket.count({
      where: { key: { in: staleKeys } },
    });
    assert.equal(remainingAfterPass1, 5);

    // Active bucket must still exist with its active attempt
    const activeBucketCount = await prisma.loginRateLimitBucket.count({
      where: { key: `email:${activePair.email}` },
    });
    assert.equal(activeBucketCount, 1);

    // Second cleanup pass: removes remaining 5 stale buckets
    const trigger2 = trackKeys(`${IP_PREFIX}.12`, `trigger2-${RUN_ID}@${EMAIL_DOMAIN}`);
    await reserveLoginAttempt(trigger2.ip, trigger2.email, { now: t0 });

    const remainingAfterPass2 = await prisma.loginRateLimitBucket.count({
      where: { key: { in: staleKeys } },
    });
    assert.equal(remainingAfterPass2, 0);

    // 2. Concurrent admission while 25 stale empty buckets exist
    const raceStaleKeys = Array.from({ length: 25 }, (_, i) => {
      const k = `email:race-stale-${RUN_ID}-${i}@${EMAIL_DOMAIN}`;
      createdKeys.add(k);
      return k;
    });
    await prisma.loginRateLimitBucket.createMany({
      data: raceStaleKeys.map((key) => ({ key, updatedAt: staleUpdatedAt })),
    });

    const callerA = createIsolatedPrismaClient();
    const callerB = createIsolatedPrismaClient();
    try {
      const racePair = trackKeys(`${IP_PREFIX}.13`, `cleanup-race-${RUN_ID}@${EMAIL_DOMAIN}`);
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          reserveLoginAttempt(racePair.ip, racePair.email, {
            db: idx % 2 === 0 ? callerA.client : callerB.client,
            now: t0,
          }),
        ),
      );
      assert.equal(results.filter((r) => r.allowed).length, MAX_ATTEMPTS_PER_EMAIL);
      assert.equal(
        results.filter((r) => !r.allowed).length,
        10 - MAX_ATTEMPTS_PER_EMAIL,
      );
      assert.equal(
        await prisma.loginRateLimitBucket.count({
          where: { key: { in: raceStaleKeys } },
        }),
        0,
      );
    } finally {
      await callerA.close();
      await callerB.close();
    }
  });
});
