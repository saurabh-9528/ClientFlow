import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { GET as healthGet } from "../src/app/api/health/route";
import { POST as createReviewLinkPost } from "../src/app/api/projects/[projectId]/review-links/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import { POST as createProjectPost } from "../src/app/api/projects/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import {
  AppBaseUrlConfigError,
  isHostedRuntime,
  resolveAppBaseUrl,
} from "../src/lib/env";
import { checkDatabaseHealth } from "../src/lib/health";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const TEST_EMAIL = `he-${RUN_ID}@clientflow.test`;
const TEST_PASSWORD = "HealthEnv-Password-123!";

const createdUserIds: string[] = [];
const createdProjectIds: string[] = [];

function extractSessionCookie(res: Response): string {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const cookies =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  const sessionHeader = cookies.find((c) =>
    c.startsWith(`${SESSION_COOKIE_NAME}=`),
  );
  assert.ok(sessionHeader);
  const rawToken = parseCookieValue(
    sessionHeader.split(";")[0],
    SESSION_COOKIE_NAME,
  );
  assert.ok(rawToken);
  return `${SESSION_COOKIE_NAME}=${rawToken}`;
}

describe("Health Endpoint & Production Env Hardening (Task 5.2, TC-29)", () => {
  let ownerCookie = "";
  let projectId = "";
  let versionId = "";

  before(async () => {
    await resetLoginRateLimiter();
    const user = await provisionAgencyUser(
      {
        email: TEST_EMAIL,
        name: "Health Env Owner",
        password: TEST_PASSWORD,
      },
      prisma,
    );
    createdUserIds.push(user.id);

    const loginRes = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
      }),
    );
    assert.equal(loginRes.status, 200);
    ownerCookie = extractSessionCookie(loginRes);

    const projRes = await createProjectPost(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          title: `Health Env Site ${RUN_ID}`,
          clientName: "Health Env Client",
        }),
      }),
    );
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { id: string } };
    projectId = project.id;
    createdProjectIds.push(projectId);

    const verRes = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          previewUrl: "https://preview.example.com/v1",
          releaseNotes: "v1",
        }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(verRes.status, 201);
    const { version } = (await verRes.json()) as { version: { id: string } };
    versionId = version.id;
  });

  after(async () => {
    await resetLoginRateLimiter();
    if (createdProjectIds.length > 0) {
      await prisma.auditEvent.deleteMany({
        where: { projectId: { in: createdProjectIds } },
      });
      await prisma.reviewLink.deleteMany({
        where: { projectId: { in: createdProjectIds } },
      });
      await prisma.project.updateMany({
        where: { id: { in: createdProjectIds } },
        data: { activeVersionId: null, approvedVersionId: null },
      });
      await prisma.websiteVersion.deleteMany({
        where: { projectId: { in: createdProjectIds } },
      });
      await prisma.project.deleteMany({
        where: { id: { in: createdProjectIds } },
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

  it("returns 200 with Cache-Control: no-store when database is reachable", async () => {
    const res = await healthGet();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store, max-age=0");
    const body = (await res.json()) as { status: string; database: string };
    assert.deepEqual(body, { status: "ok", database: "reachable" });
  });

  it("returns sanitized 503 with Cache-Control: no-store on database failure and handles timeout", async () => {
    const slowDb = {
      $queryRaw: () => new Promise(() => undefined),
    } as unknown as PrismaClient;
    const timeoutResult = await checkDatabaseHealth({
      db: slowDb,
      timeoutMs: 25,
    });
    assert.deepEqual(timeoutResult, { ok: false, reason: "timeout" });

    const originalQueryRaw = prisma.$queryRaw.bind(prisma);
    (prisma as unknown as { $queryRaw: unknown }).$queryRaw = async () => {
      throw new Error("postgresql://secret:pass@db.internal:5432/prod failed");
    };

    try {
      const res = await healthGet();
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("cache-control"), "no-store, max-age=0");
      const rawText = await res.text();
      assert.ok(!rawText.includes("postgresql://"));
      assert.ok(!rawText.includes("secret"));
      assert.ok(!rawText.includes("db.internal"));
      const body = JSON.parse(rawText) as {
        error: { code: string; message: string; requestId: string };
      };
      assert.equal(body.error.code, "SERVICE_UNAVAILABLE");
      assert.equal(body.error.message, "Service unavailable.");
      assert.ok(body.error.requestId.startsWith("req_"));
    } finally {
      (prisma as unknown as { $queryRaw: unknown }).$queryRaw = originalQueryRaw;
    }
  });

  it("distinguishes local next start from hosted runtimes and validates APP_BASE_URL", () => {
    // Local production build (next start): NODE_ENV=production, no VERCEL/VERCEL_ENV
    assert.equal(isHostedRuntime({ NODE_ENV: "production" }), false);
    assert.equal(
      resolveAppBaseUrl({ NODE_ENV: "production" }),
      "http://localhost:3000",
    );
    assert.equal(
      resolveAppBaseUrl({
        NODE_ENV: "production",
        APP_BASE_URL: "http://127.0.0.1:3198/ignored-path",
      }),
      "http://127.0.0.1:3198",
    );

    // Hosted Vercel runtime: requires valid https:// APP_BASE_URL
    assert.equal(isHostedRuntime({ VERCEL: "1" }), true);
    assert.equal(isHostedRuntime({ VERCEL_ENV: "preview" }), true);
    assert.throws(
      () => resolveAppBaseUrl({ VERCEL: "1" }),
      AppBaseUrlConfigError,
    );
    assert.throws(
      () =>
        resolveAppBaseUrl({
          VERCEL_ENV: "production",
          APP_BASE_URL: "http://app.clientflow.example",
        }),
      AppBaseUrlConfigError,
    );
    assert.throws(
      () =>
        resolveAppBaseUrl({
          VERCEL: "1",
          APP_BASE_URL: "https://user:pass@app.clientflow.example",
        }),
      AppBaseUrlConfigError,
    );
    assert.equal(
      resolveAppBaseUrl({
        VERCEL: "1",
        APP_BASE_URL: "https://app.clientflow.example/trailing/",
      }),
      "https://app.clientflow.example",
    );
  });

  it("rejects invalid hosted APP_BASE_URL before persisting review link or audit event, and uses origin when valid", async () => {
    const prevVercel = process.env.VERCEL;
    const prevVercelEnv = process.env.VERCEL_ENV;
    const prevBaseUrl = process.env.APP_BASE_URL;

    try {
      const linksBefore = await prisma.reviewLink.count({
        where: { projectId },
      });
      const auditsBefore = await prisma.auditEvent.count({
        where: { projectId, eventType: "review_link.created" },
      });

      // Hosted with missing APP_BASE_URL -> fails with 500 and zero DB writes
      process.env.VERCEL = "1";
      delete process.env.APP_BASE_URL;
      const failRes = await createReviewLinkPost(
        new Request(
          `http://localhost:3000/api/projects/${projectId}/review-links`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              host: "localhost:3000",
              origin: "http://localhost:3000",
              cookie: ownerCookie,
            },
            body: JSON.stringify({ versionId, label: "Should fail" }),
          },
        ),
        { params: Promise.resolve({ projectId }) },
      );
      assert.equal(failRes.status, 500);
      assert.equal(
        await prisma.reviewLink.count({ where: { projectId } }),
        linksBefore,
      );
      assert.equal(
        await prisma.auditEvent.count({
          where: { projectId, eventType: "review_link.created" },
        }),
        auditsBefore,
      );

      // Hosted with valid https:// APP_BASE_URL -> generates origin-based reviewUrl with no-store
      process.env.APP_BASE_URL = "https://review.clientflow.example/subpath";
      const okRes = await createReviewLinkPost(
        new Request(
          `http://localhost:3000/api/projects/${projectId}/review-links`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              host: "localhost:3000",
              origin: "http://localhost:3000",
              cookie: ownerCookie,
            },
            body: JSON.stringify({ versionId, label: "Hosted OK" }),
          },
        ),
        { params: Promise.resolve({ projectId }) },
      );
      assert.equal(okRes.status, 201);
      assert.equal(okRes.headers.get("cache-control"), "no-store, max-age=0");
      const okBody = (await okRes.json()) as { reviewUrl: string };
      assert.ok(
        okBody.reviewUrl.startsWith("https://review.clientflow.example/review/"),
      );
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercelEnv;
      if (prevBaseUrl === undefined) delete process.env.APP_BASE_URL;
      else process.env.APP_BASE_URL = prevBaseUrl;
    }
  });
});
