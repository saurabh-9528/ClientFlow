import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import { POST as createProjectPost } from "../src/app/api/projects/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "Version-Test-Password-99!";

const OWNER_A = {
  email: `ver-a-${RUN_ID}@clientflow.test`,
  name: "Version Agency A",
};
const OWNER_B = {
  email: `ver-b-${RUN_ID}@clientflow.test`,
  name: "Version Agency B",
};

const createdUserIds: string[] = [];
let ownerAId = "";
let ownerACookie = "";
let ownerBCookie = "";

function extractSessionCookie(res: Response): string {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const cookies =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  const sessionHeader = cookies.find((c) =>
    c.startsWith(`${SESSION_COOKIE_NAME}=`),
  );
  assert.ok(sessionHeader, "Expected session Set-Cookie header");
  const rawToken = parseCookieValue(
    sessionHeader.split(";")[0],
    SESSION_COOKIE_NAME,
  );
  assert.ok(rawToken);
  return `${SESSION_COOKIE_NAME}=${rawToken}`;
}

async function createTestProject(
  cookie: string,
  title: string,
): Promise<string> {
  const res = await createProjectPost(
    new Request("http://localhost:3000/api/projects", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie,
      },
      body: JSON.stringify({ title, clientName: "Test Client" }),
    }),
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { project: { id: string } };
  return body.project.id;
}

function makeVersionRequest(
  projectId: string,
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(
    `http://localhost:3000/api/projects/${projectId}/versions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    },
  );
}

describe("Website Version Submission API (Task 2.3)", () => {
  before(async () => {
    await resetLoginRateLimiter();
    const userA = await provisionAgencyUser(
      { email: OWNER_A.email, name: OWNER_A.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userA.id);
    ownerAId = userA.id;

    const userB = await provisionAgencyUser(
      { email: OWNER_B.email, name: OWNER_B.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userB.id);

    const loginA = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: OWNER_A.email, password: PASSWORD }),
      }),
    );
    assert.equal(loginA.status, 200);
    ownerACookie = extractSessionCookie(loginA);

    const loginB = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: OWNER_B.email, password: PASSWORD }),
      }),
    );
    assert.equal(loginB.status, 200);
    ownerBCookie = extractSessionCookie(loginB);
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await prisma.project.updateMany({
        where: { ownerId: { in: createdUserIds } },
        data: { activeVersionId: null, approvedVersionId: null },
      });
      await prisma.project.deleteMany({
        where: { ownerId: { in: createdUserIds } },
      });
      await prisma.agencyUser.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("enforces auth, CSRF, and cross-owner 404 isolation", async () => {
    const projectId = await createTestProject(ownerACookie, `Auth Check ${RUN_ID}`);

    const unauthRes = await submitVersionPost(
      makeVersionRequest(projectId, {
        previewUrl: "https://v1.example.test",
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(unauthRes.status, 401);

    const csrfRes = await submitVersionPost(
      makeVersionRequest(
        projectId,
        { previewUrl: "https://v1.example.test" },
        ownerACookie,
        { origin: "https://evil.example" },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(csrfRes.status, 403);

    const crossOwnerRes = await submitVersionPost(
      makeVersionRequest(
        projectId,
        { previewUrl: "https://v1.example.test" },
        ownerBCookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    const missingRes = await submitVersionPost(
      makeVersionRequest(
        crypto.randomUUID(),
        { previewUrl: "https://v1.example.test" },
        ownerBCookie,
      ),
      { params: Promise.resolve({ projectId: crypto.randomUUID() }) },
    );
    assert.equal(crossOwnerRes.status, 404);
    assert.equal(missingRes.status, 404);
  });

  it("rejects malformed, non-HTTP(S), and credential-embedded previewUrls without DB writes (TC-04)", async () => {
    const projectId = await createTestProject(ownerACookie, `URL Check ${RUN_ID}`);
    const invalidUrls = [
      "",
      "not-a-url",
      "/relative/path",
      "javascript:alert(1)",
      "data:text/html,<h1>hi</h1>",
      "ftp://files.example.test/site",
      "https://user:secret@preview.example.test",
      "https://user@preview.example.test",
    ];

    for (const previewUrl of invalidUrls) {
      const res = await submitVersionPost(
        makeVersionRequest(projectId, { previewUrl }, ownerACookie),
        { params: Promise.resolve({ projectId }) },
      );
      assert.equal(res.status, 400, `Expected 400 for URL: ${previewUrl}`);
    }

    const versionCount = await prisma.websiteVersion.count({
      where: { projectId },
    });
    assert.equal(versionCount, 0);

    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    assert.equal(project.status, "draft");
    assert.equal(project.activeVersionId, null);

    const auditCount = await prisma.auditEvent.count({
      where: { projectId, eventType: "version.submitted" },
    });
    assert.equal(auditCount, 0);
  });

  it("transitions Draft -> v1 (In Review) and Changes Requested -> v2 while preserving v1 and its decision (TC-03, TC-10)", async () => {
    const projectId = await createTestProject(
      ownerACookie,
      `Lifecycle ${RUN_ID}`,
    );

    // Draft -> v1 (unreached domain proves URL is stored without fetching)
    const v1Res = await submitVersionPost(
      makeVersionRequest(
        projectId,
        {
          previewUrl: "https://unreached-preview.invalid/v1",
          releaseNotes: "Initial v1 build",
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(v1Res.status, 201);
    const v1Body = (await v1Res.json()) as {
      version: {
        id: string;
        versionNumber: number;
        previewUrl: string;
        releaseNotes: string;
      };
      project: { status: string; activeVersionId: string | null };
    };
    assert.equal(v1Body.version.versionNumber, 1);
    assert.equal(
      v1Body.version.previewUrl,
      "https://unreached-preview.invalid/v1",
    );
    assert.equal(v1Body.version.releaseNotes, "Initial v1 build");
    assert.equal(v1Body.project.status, "in_review");
    assert.equal(v1Body.project.activeVersionId, v1Body.version.id);

    // Reject submission while In Review
    const inReviewRes = await submitVersionPost(
      makeVersionRequest(
        projectId,
        { previewUrl: "https://unreached-preview.invalid/v2" },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(inReviewRes.status, 409);

    // Simulate client changes_requested decision on v1
    const link = await prisma.reviewLink.create({
      data: {
        projectId,
        versionId: v1Body.version.id,
        tokenHash: crypto.randomBytes(32).toString("hex"),
        expiresAt: new Date(Date.now() + 86_400_000),
        createdById: ownerAId,
      },
    });
    const decision = await prisma.reviewDecision.create({
      data: {
        projectId,
        versionId: v1Body.version.id,
        reviewLinkId: link.id,
        decision: "changes_requested",
        reviewerName: "Client Reviewer",
        comment: "Adjust header spacing.",
      },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { status: "changes_requested" },
    });

    // Changes Requested -> v2
    const v2Res = await submitVersionPost(
      makeVersionRequest(
        projectId,
        {
          previewUrl: "https://unreached-preview.invalid/v2",
          releaseNotes: "Fixed header spacing",
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(v2Res.status, 201);
    const v2Body = (await v2Res.json()) as {
      version: { id: string; versionNumber: number };
      project: { status: string; activeVersionId: string | null };
    };
    assert.equal(v2Body.version.versionNumber, 2);
    assert.equal(v2Body.project.status, "in_review");
    assert.equal(v2Body.project.activeVersionId, v2Body.version.id);

    // Verify v1, its decision, and both version.submitted audit events
    const versions = await prisma.websiteVersion.findMany({
      where: { projectId },
      orderBy: { versionNumber: "asc" },
    });
    assert.equal(versions.length, 2);
    assert.equal(versions[0].id, v1Body.version.id);
    assert.equal(versions[1].id, v2Body.version.id);

    const preservedDecision = await prisma.reviewDecision.findUniqueOrThrow({
      where: { id: decision.id },
    });
    assert.equal(preservedDecision.versionId, v1Body.version.id);
    assert.equal(preservedDecision.comment, "Adjust header spacing.");

    const auditEvents = await prisma.auditEvent.findMany({
      where: { projectId, eventType: "version.submitted" },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(auditEvents.length, 2);
    assert.equal(auditEvents[0].versionId, v1Body.version.id);
    assert.equal(auditEvents[1].versionId, v2Body.version.id);

    // Reject submission from Approved and Handed Over
    await prisma.project.update({
      where: { id: projectId },
      data: { status: "approved", approvedVersionId: v2Body.version.id },
    });
    const approvedRes = await submitVersionPost(
      makeVersionRequest(
        projectId,
        { previewUrl: "https://unreached-preview.invalid/v3" },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(approvedRes.status, 409);

    await prisma.project.update({
      where: { id: projectId },
      data: { status: "handed_over" },
    });
    const handedOverRes = await submitVersionPost(
      makeVersionRequest(
        projectId,
        { previewUrl: "https://unreached-preview.invalid/v3" },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(handedOverRes.status, 409);
  });

  it("serializes concurrent submissions so only one succeeds (201) and the other returns 409", async () => {
    const projectId = await createTestProject(
      ownerACookie,
      `Concurrency ${RUN_ID}`,
    );

    const [res1, res2] = await Promise.all([
      submitVersionPost(
        makeVersionRequest(
          projectId,
          { previewUrl: "https://concurrent-a.invalid/v1" },
          ownerACookie,
        ),
        { params: Promise.resolve({ projectId }) },
      ),
      submitVersionPost(
        makeVersionRequest(
          projectId,
          { previewUrl: "https://concurrent-b.invalid/v1" },
          ownerACookie,
        ),
        { params: Promise.resolve({ projectId }) },
      ),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const versions = await prisma.websiteVersion.findMany({
      where: { projectId },
    });
    assert.equal(versions.length, 1);
    assert.equal(versions[0].versionNumber, 1);

    const submitEvents = await prisma.auditEvent.findMany({
      where: { projectId, eventType: "version.submitted" },
    });
    assert.equal(submitEvents.length, 1);
    assert.equal(submitEvents[0].versionId, versions[0].id);
  });
});
