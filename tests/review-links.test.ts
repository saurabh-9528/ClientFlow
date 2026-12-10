import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { DELETE as revokeReviewLinkDelete } from "../src/app/api/projects/[projectId]/review-links/[linkId]/route";
import { POST as createReviewLinkPost } from "../src/app/api/projects/[projectId]/review-links/route";
import { GET as getProjectDetail } from "../src/app/api/projects/[projectId]/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import { POST as createProjectPost } from "../src/app/api/projects/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "ReviewLink-Test-Password-99!";

const OWNER_A = {
  email: `rl-a-${RUN_ID}@clientflow.test`,
  name: "ReviewLink Agency A",
};
const OWNER_B = {
  email: `rl-b-${RUN_ID}@clientflow.test`,
  name: "ReviewLink Agency B",
};

const createdUserIds: string[] = [];
let ownerACookie = "";
let ownerBCookie = "";
let projectAId = "";
let versionA1Id = "";
let projectBId = "";
let versionB1Id = "";
let createdLinkId = "";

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

async function createAndSubmitProject(
  cookie: string,
  title: string,
): Promise<{ projectId: string; versionId: string }> {
  const createRes = await createProjectPost(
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
  assert.equal(createRes.status, 201);
  const { project } = (await createRes.json()) as { project: { id: string } };

  const verRes = await submitVersionPost(
    new Request(`http://localhost:3000/api/projects/${project.id}/versions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie,
      },
      body: JSON.stringify({ previewUrl: "https://preview.example.test/v1" }),
    }),
    { params: Promise.resolve({ projectId: project.id }) },
  );
  assert.equal(verRes.status, 201);
  const { version } = (await verRes.json()) as { version: { id: string } };
  return { projectId: project.id, versionId: version.id };
}

function makeCreateLinkRequest(
  projectId: string,
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(
    `http://localhost:3000/api/projects/${projectId}/review-links`,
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

describe("Review Link Generation & Revocation (Task 2.4)", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;

  before(async () => {
    await resetLoginRateLimiter();
    process.env.APP_BASE_URL = "https://app.clientflow.test/";

    const userA = await provisionAgencyUser(
      { email: OWNER_A.email, name: OWNER_A.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userA.id);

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

    const projA = await createAndSubmitProject(
      ownerACookie,
      `RL Proj A ${RUN_ID}`,
    );
    projectAId = projA.projectId;
    versionA1Id = projA.versionId;

    const projB = await createAndSubmitProject(
      ownerBCookie,
      `RL Proj B ${RUN_ID}`,
    );
    projectBId = projB.projectId;
    versionB1Id = projB.versionId;
  });

  after(async () => {
    if (previousAppBaseUrl === undefined) {
      delete process.env.APP_BASE_URL;
    } else {
      process.env.APP_BASE_URL = previousAppBaseUrl;
    }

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

  it("issues a 256-bit base64url review link, stores only SHA-256 hash, disables caching, and omits raw token from DB/audit/reads (TC-05)", async () => {
    const res = await createReviewLinkPost(
      makeCreateLinkRequest(
        projectAId,
        { versionId: versionA1Id, label: "Primary Client", expiresInDays: 7 },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(res.status, 201);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/i);

    const body = (await res.json()) as {
      id: string;
      versionId: string;
      label: string | null;
      reviewUrl: string;
      expiresAt: string;
    };
    createdLinkId = body.id;
    assert.equal(body.versionId, versionA1Id);
    assert.equal(body.label, "Primary Client");
    assert.ok(body.reviewUrl.startsWith("https://app.clientflow.test/review/"));

    const rawToken = body.reviewUrl.replace(
      "https://app.clientflow.test/review/",
      "",
    );
    assert.equal(Buffer.from(rawToken, "base64url").length, 32);

    const expectedHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");
    const dbLink = await prisma.reviewLink.findUniqueOrThrow({
      where: { id: createdLinkId },
    });
    assert.equal(dbLink.tokenHash, expectedHash);
    assert.notEqual(dbLink.tokenHash, rawToken);
    assert.equal(dbLink.versionId, versionA1Id);
    assert.equal(dbLink.revokedAt, null);

    const msUntilExpiry = dbLink.expiresAt.getTime() - Date.now();
    assert.ok(msUntilExpiry > 6 * 86_400_000 && msUntilExpiry <= 7 * 86_400_000);

    const auditEvents = await prisma.auditEvent.findMany({
      where: { projectId: projectAId, eventType: "review_link.created" },
    });
    assert.equal(auditEvents.length, 1);
    assert.ok(!JSON.stringify(auditEvents[0]).includes(rawToken));

    const detailRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${projectAId}`, {
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(detailRes.status, 200);
    const detailText = await detailRes.text();
    assert.ok(!detailText.includes(rawToken));
    assert.ok(!detailText.includes(expectedHash));
  });

  it("rejects unauthenticated, CSRF, cross-owner, cross-project version, invalid expiry, and ineligible version requests without DB writes", async () => {
    const beforeLinks = await prisma.reviewLink.count({
      where: { projectId: projectAId },
    });
    const beforeAudits = await prisma.auditEvent.count({
      where: { projectId: projectAId, eventType: "review_link.created" },
    });

    // Missing session -> 401
    const unauthRes = await createReviewLinkPost(
      makeCreateLinkRequest(projectAId, { versionId: versionA1Id }),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(unauthRes.status, 401);

    // CSRF -> 403
    const csrfRes = await createReviewLinkPost(
      makeCreateLinkRequest(
        projectAId,
        { versionId: versionA1Id },
        ownerACookie,
        { origin: "https://evil.example" },
      ),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(csrfRes.status, 403);

    // Cross-owner -> 404
    const crossOwnerRes = await createReviewLinkPost(
      makeCreateLinkRequest(projectAId, { versionId: versionA1Id }, ownerBCookie),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(crossOwnerRes.status, 404);

    // Version from another project -> 404
    const crossVersionRes = await createReviewLinkPost(
      makeCreateLinkRequest(projectAId, { versionId: versionB1Id }, ownerACookie),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(crossVersionRes.status, 404);

    // Invalid expiresInDays -> 400
    const badExpiryRes = await createReviewLinkPost(
      makeCreateLinkRequest(
        projectAId,
        { versionId: versionA1Id, expiresInDays: 91 },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(badExpiryRes.status, 400);

    // Ineligible project status (changes_requested) -> 409
    await prisma.project.update({
      where: { id: projectAId },
      data: { status: "changes_requested" },
    });
    const ineligibleRes = await createReviewLinkPost(
      makeCreateLinkRequest(projectAId, { versionId: versionA1Id }, ownerACookie),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(ineligibleRes.status, 409);

    // Restore projectA to in_review for subsequent revocation test
    await prisma.project.update({
      where: { id: projectAId },
      data: { status: "in_review" },
    });

    const afterLinks = await prisma.reviewLink.count({
      where: { projectId: projectAId },
    });
    const afterAudits = await prisma.auditEvent.count({
      where: { projectId: projectAId, eventType: "review_link.created" },
    });
    assert.equal(afterLinks, beforeLinks);
    assert.equal(afterAudits, beforeAudits);
  });

  it("revokes a review link, preserves the record, and handles repeat revocation idempotently without duplicate audit events", async () => {
    // Unauth & cross-owner checks
    const unauthDel = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links/${createdLinkId}`,
        {
          method: "DELETE",
          headers: { host: "localhost:3000", origin: "http://localhost:3000" },
        },
      ),
      { params: Promise.resolve({ projectId: projectAId, linkId: createdLinkId }) },
    );
    assert.equal(unauthDel.status, 401);

    const crossOwnerDel = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links/${createdLinkId}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerBCookie,
          },
        },
      ),
      { params: Promise.resolve({ projectId: projectAId, linkId: createdLinkId }) },
    );
    assert.equal(crossOwnerDel.status, 404);

    // First revocation
    const delRes1 = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links/${createdLinkId}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerACookie,
          },
        },
      ),
      { params: Promise.resolve({ projectId: projectAId, linkId: createdLinkId }) },
    );
    assert.equal(delRes1.status, 200);
    const body1 = (await delRes1.json()) as { revokedAt: string };
    assert.ok(body1.revokedAt);

    // Repeat revocation (idempotent, no duplicate AuditEvent)
    const delRes2 = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links/${createdLinkId}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerACookie,
          },
        },
      ),
      { params: Promise.resolve({ projectId: projectAId, linkId: createdLinkId }) },
    );
    assert.equal(delRes2.status, 200);
    const body2 = (await delRes2.json()) as { revokedAt: string };
    assert.equal(body2.revokedAt, body1.revokedAt);

    const preserved = await prisma.reviewLink.findUniqueOrThrow({
      where: { id: createdLinkId },
    });
    assert.ok(preserved.revokedAt !== null);

    const revokeAudits = await prisma.auditEvent.findMany({
      where: { projectId: projectAId, eventType: "review_link.revoked" },
    });
    assert.equal(revokeAudits.length, 1);

    // Unused variable guard
    assert.ok(projectBId);
  });
});
