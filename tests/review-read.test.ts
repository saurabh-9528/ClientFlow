import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { DELETE as revokeReviewLinkDelete } from "../src/app/api/projects/[projectId]/review-links/[linkId]/route";
import { POST as createReviewLinkPost } from "../src/app/api/projects/[projectId]/review-links/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import { POST as createProjectPost } from "../src/app/api/projects/route";
import { GET as getReviewByToken } from "../src/app/api/review/[token]/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";
import { hashReviewToken } from "../src/lib/review-token";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "ReviewRead-Test-Password-99!";

const OWNER_A = {
  email: `rr-a-${RUN_ID}@clientflow.test`,
  name: "ReviewRead Agency A",
};
const OWNER_B = {
  email: `rr-b-${RUN_ID}@clientflow.test`,
  name: "ReviewRead Agency B",
};

const createdUserIds: string[] = [];
let ownerAId = "";
let ownerACookie = "";
let ownerBCookie = "";
let projectAId = "";
let versionA1Id = "";
let projectBTitle = "";
let v1Token = "";
let v1LinkId = "";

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

describe("Client Review Token Validation & Read API (Task 3.1)", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;

  before(async () => {
    await resetLoginRateLimiter();
    process.env.APP_BASE_URL = "https://app.clientflow.test";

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

    // Project A with v1 + review link
    const projARes = await createProjectPost(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          title: `Client Portal Site ${RUN_ID}`,
          clientName: "Acme Client",
          clientEmail: "secret-client-email@acme.test",
        }),
      }),
    );
    assert.equal(projARes.status, 201);
    const { project: projA } = (await projARes.json()) as {
      project: { id: string };
    };
    projectAId = projA.id;

    const v1Res = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectAId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          previewUrl: "https://preview-v1.acme.test/home",
          releaseNotes: "Initial v1 preview",
        }),
      }),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(v1Res.status, 201);
    const { version: v1 } = (await v1Res.json()) as { version: { id: string } };
    versionA1Id = v1.id;

    const linkRes = await createReviewLinkPost(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerACookie,
          },
          body: JSON.stringify({ versionId: versionA1Id, label: "Client" }),
        },
      ),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(linkRes.status, 201);
    const linkBody = (await linkRes.json()) as { id: string; reviewUrl: string };
    v1LinkId = linkBody.id;
    v1Token = linkBody.reviewUrl.replace("https://app.clientflow.test/review/", "");

    // Project B (isolation target)
    projectBTitle = `Isolated Project B ${RUN_ID}`;
    const projBRes = await createProjectPost(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerBCookie,
        },
        body: JSON.stringify({
          title: projectBTitle,
          clientName: "Beta Client",
        }),
      }),
    );
    assert.equal(projBRes.status, 201);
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

  it("returns sanitized project, linkedVersion, and no-store headers for a valid active link", async () => {
    const res = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${v1Token}`),
      { params: Promise.resolve({ token: v1Token }) },
    );
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/i);

    const rawText = await res.text();
    assert.ok(!rawText.includes(ownerAId));
    assert.ok(!rawText.includes("secret-client-email@acme.test"));
    assert.ok(!rawText.includes(v1Token));
    assert.ok(!rawText.includes(hashReviewToken(v1Token)));
    assert.ok(!rawText.includes(projectBTitle));

    const body = JSON.parse(rawText) as {
      project: { title: string; clientName: string; status: string };
      linkedVersion: {
        id: string;
        versionNumber: number;
        previewUrl: string;
        releaseNotes: string;
      };
      priorVersions: Array<{ id: string }>;
      canSubmitDecision: boolean;
      handoverRecord: unknown;
    };
    assert.equal(body.project.title, `Client Portal Site ${RUN_ID}`);
    assert.equal(body.project.clientName, "Acme Client");
    assert.equal(body.project.status, "in_review");
    assert.equal(body.linkedVersion.id, versionA1Id);
    assert.equal(body.linkedVersion.versionNumber, 1);
    assert.equal(
      body.linkedVersion.previewUrl,
      "https://preview-v1.acme.test/home",
    );
    assert.equal(body.priorVersions.length, 1);
    assert.equal(body.canSubmitDecision, true);
    assert.equal(body.handoverRecord, null);
  });

  it("returns 404 with no-store for malformed and unknown tokens without leaking data", async () => {
    const malformed = ["short", "invalid!token", "a".repeat(44)];
    for (const token of malformed) {
      const res = await getReviewByToken(
        new Request(`http://localhost:3000/api/review/${token}`),
        { params: Promise.resolve({ token }) },
      );
      assert.equal(res.status, 404);
      assert.match(res.headers.get("cache-control") ?? "", /no-store/i);
      const text = await res.text();
      assert.ok(!text.includes("Acme Client"));
    }

    const unknownToken = crypto.randomBytes(32).toString("base64url");
    const unknownRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${unknownToken}`),
      { params: Promise.resolve({ token: unknownToken }) },
    );
    assert.equal(unknownRes.status, 404);
    assert.match(unknownRes.headers.get("cache-control") ?? "", /no-store/i);
  });

  it("returns 410 for expired links (TC-06) and 403 for revoked links (TC-07) with no-store", async () => {
    // Expired link
    const expiredToken = crypto.randomBytes(32).toString("base64url");
    await prisma.reviewLink.create({
      data: {
        projectId: projectAId,
        versionId: versionA1Id,
        tokenHash: hashReviewToken(expiredToken),
        expiresAt: new Date(Date.now() - 60_000),
        createdById: ownerAId,
      },
    });
    const expiredRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${expiredToken}`),
      { params: Promise.resolve({ token: expiredToken }) },
    );
    assert.equal(expiredRes.status, 410);
    assert.match(expiredRes.headers.get("cache-control") ?? "", /no-store/i);
    const expiredText = await expiredRes.text();
    assert.ok(!expiredText.includes("Acme Client"));

    // Revoked link
    const revokableRes = await createReviewLinkPost(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerACookie,
          },
          body: JSON.stringify({ versionId: versionA1Id }),
        },
      ),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(revokableRes.status, 201);
    const { id: revokableId, reviewUrl: revokableUrl } =
      (await revokableRes.json()) as { id: string; reviewUrl: string };
    const revokableToken = revokableUrl.replace(
      "https://app.clientflow.test/review/",
      "",
    );

    const delRes = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectAId}/review-links/${revokableId}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerACookie,
          },
        },
      ),
      { params: Promise.resolve({ projectId: projectAId, linkId: revokableId }) },
    );
    assert.equal(delRes.status, 200);

    const revokedRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${revokableToken}`),
      { params: Promise.resolve({ token: revokableToken }) },
    );
    assert.equal(revokedRes.status, 403);
    assert.match(revokedRes.headers.get("cache-control") ?? "", /no-store/i);
    const revokedText = await revokedRes.text();
    assert.ok(!revokedText.includes("Acme Client"));
  });

  it("keeps a stale v1 link in read-only mode without exposing a newer v2 preview or release notes (TC-19)", async () => {
    await prisma.reviewDecision.create({
      data: {
        projectId: projectAId,
        versionId: versionA1Id,
        reviewLinkId: v1LinkId,
        decision: "changes_requested",
        reviewerName: "Acme Reviewer",
        comment: "Please update hero text.",
      },
    });
    await prisma.project.update({
      where: { id: projectAId },
      data: { status: "changes_requested" },
    });

    const v2Res = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectAId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          previewUrl: "https://v2-only-secret-preview.invalid/v2",
          releaseNotes: "v2 confidential release notes",
        }),
      }),
      { params: Promise.resolve({ projectId: projectAId }) },
    );
    assert.equal(v2Res.status, 201);
    const { version: v2 } = (await v2Res.json()) as { version: { id: string } };

    const staleRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${v1Token}`),
      { params: Promise.resolve({ token: v1Token }) },
    );
    assert.equal(staleRes.status, 200);
    assert.match(staleRes.headers.get("cache-control") ?? "", /no-store/i);

    const staleText = await staleRes.text();
    assert.ok(!staleText.includes("https://v2-only-secret-preview.invalid/v2"));
    assert.ok(!staleText.includes("v2 confidential release notes"));
    assert.ok(!staleText.includes(v2.id));
    assert.ok(!staleText.includes(projectBTitle));

    const staleBody = JSON.parse(staleText) as {
      linkedVersion: { id: string; versionNumber: number };
      priorVersions: Array<{
        id: string;
        decision: { decision: string; comment: string | null } | null;
      }>;
      canSubmitDecision: boolean;
    };
    assert.equal(staleBody.linkedVersion.id, versionA1Id);
    assert.equal(staleBody.linkedVersion.versionNumber, 1);
    assert.equal(staleBody.canSubmitDecision, false);
    assert.equal(staleBody.priorVersions.length, 1);
    assert.equal(
      staleBody.priorVersions[0].decision?.decision,
      "changes_requested",
    );
    assert.equal(
      staleBody.priorVersions[0].decision?.comment,
      "Please update hero text.",
    );
  });
});
