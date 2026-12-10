import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as logoutPost } from "../src/app/api/auth/logout/route";
import { DELETE as revokeReviewLinkDelete } from "../src/app/api/projects/[projectId]/review-links/[linkId]/route";
import { POST as createReviewLinkPost } from "../src/app/api/projects/[projectId]/review-links/route";
import { GET as getProjectDetail } from "../src/app/api/projects/[projectId]/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import {
  GET as listProjects,
  POST as createProjectPost,
} from "../src/app/api/projects/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "Phase2-Integration-Password-99!";

const AGENCY_A = {
  email: `p2-a-${RUN_ID}@clientflow.test`,
  name: "Phase 2 Agency A",
};
const AGENCY_B = {
  email: `p2-b-${RUN_ID}@clientflow.test`,
  name: "Phase 2 Agency B",
};

const createdUserIds: string[] = [];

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

describe("Phase 2 End-to-End Agency Integration", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;

  before(async () => {
    await resetLoginRateLimiter();
    process.env.APP_BASE_URL = "https://app.clientflow.test";

    const userA = await provisionAgencyUser(
      { email: AGENCY_A.email, name: AGENCY_A.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userA.id);

    const userB = await provisionAgencyUser(
      { email: AGENCY_B.email, name: AGENCY_B.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userB.id);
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

  it("completes the integrated agency flow, enforces cross-owner isolation, and blocks post-logout cookie replay (TC-01..TC-05, TC-18)", async () => {
    // 1. Agency A logs in
    const loginARes = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: AGENCY_A.email, password: PASSWORD }),
      }),
    );
    assert.equal(loginARes.status, 200);
    const cookieA = extractSessionCookie(loginARes);

    // 2. Agency A creates project (Draft)
    const createRes = await createProjectPost(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: cookieA,
        },
        body: JSON.stringify({
          title: `Phase 2 Site ${RUN_ID}`,
          clientName: "Acme Corp",
        }),
      }),
    );
    assert.equal(createRes.status, 201);
    const { project: createdProject } = (await createRes.json()) as {
      project: { id: string; status: string; activeVersionId: string | null };
    };
    assert.equal(createdProject.status, "draft");
    assert.equal(createdProject.activeVersionId, null);
    const projectId = createdProject.id;

    // 3. Agency A submits v1 (Draft -> In Review, activeVersionId = v1.id)
    const submitRes = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: cookieA,
        },
        body: JSON.stringify({
          previewUrl: "https://preview.acme.test/v1",
          releaseNotes: "Initial v1 preview",
        }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(submitRes.status, 201);
    const { version: v1, project: inReviewProject } =
      (await submitRes.json()) as {
        version: { id: string; versionNumber: number };
        project: { status: string; activeVersionId: string | null };
      };
    assert.equal(v1.versionNumber, 1);
    assert.equal(inReviewProject.status, "in_review");
    assert.equal(inReviewProject.activeVersionId, v1.id);

    // 4. Agency A issues a review link bound to v1
    const linkRes = await createReviewLinkPost(
      new Request(
        `http://localhost:3000/api/projects/${projectId}/review-links`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: cookieA,
          },
          body: JSON.stringify({ versionId: v1.id, label: "Acme Lead" }),
        },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(linkRes.status, 201);
    const createdLink = (await linkRes.json()) as {
      id: string;
      versionId: string;
      reviewUrl: string;
    };
    assert.equal(createdLink.versionId, v1.id);
    assert.ok(
      createdLink.reviewUrl.startsWith("https://app.clientflow.test/review/"),
    );
    const rawToken = createdLink.reviewUrl.replace(
      "https://app.clientflow.test/review/",
      "",
    );

    const dbLink = await prisma.reviewLink.findUniqueOrThrow({
      where: { id: createdLink.id },
    });
    assert.equal(dbLink.versionId, v1.id);
    assert.notEqual(dbLink.tokenHash, rawToken);
    assert.equal(
      dbLink.tokenHash,
      crypto.createHash("sha256").update(rawToken).digest("hex"),
    );

    const auditsBeforeB = await prisma.auditEvent.findMany({
      where: { projectId },
    });
    assert.ok(!JSON.stringify(auditsBeforeB).includes(rawToken));

    // 5. Agency B logs in and attempts to access/mutate Agency A's project
    const loginBRes = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: AGENCY_B.email, password: PASSWORD }),
      }),
    );
    assert.equal(loginBRes.status, 200);
    const cookieB = extractSessionCookie(loginBRes);

    const listBRes = await listProjects(
      new Request("http://localhost:3000/api/projects", {
        headers: { cookie: cookieB },
      }),
    );
    assert.equal(listBRes.status, 200);
    const listBBody = (await listBRes.json()) as {
      projects: Array<{ id: string }>;
    };
    assert.ok(!listBBody.projects.some((p) => p.id === projectId));

    const detailBRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${projectId}`, {
        headers: { cookie: cookieB },
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(detailBRes.status, 404);

    const submitBRes = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: cookieB,
        },
        body: JSON.stringify({ previewUrl: "https://evil.example/v2" }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(submitBRes.status, 404);

    const linkBRes = await createReviewLinkPost(
      new Request(
        `http://localhost:3000/api/projects/${projectId}/review-links`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: cookieB,
          },
          body: JSON.stringify({ versionId: v1.id }),
        },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(linkBRes.status, 404);

    const revokeBRes = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectId}/review-links/${createdLink.id}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: cookieB,
          },
        },
      ),
      { params: Promise.resolve({ projectId, linkId: createdLink.id }) },
    );
    assert.equal(revokeBRes.status, 404);

    // Verify B's denied writes left zero DB side effects
    assert.equal(
      await prisma.websiteVersion.count({ where: { projectId } }),
      1,
    );
    assert.equal(await prisma.reviewLink.count({ where: { projectId } }), 1);
    const linkStillActive = await prisma.reviewLink.findUniqueOrThrow({
      where: { id: createdLink.id },
    });
    assert.equal(linkStillActive.revokedAt, null);
    assert.equal(
      await prisma.auditEvent.count({ where: { projectId } }),
      auditsBeforeB.length,
    );

    // 6. Agency A revokes the review link
    const revokeARes = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${projectId}/review-links/${createdLink.id}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: cookieA,
          },
        },
      ),
      { params: Promise.resolve({ projectId, linkId: createdLink.id }) },
    );
    assert.equal(revokeARes.status, 200);
    const revokedLink = await prisma.reviewLink.findUniqueOrThrow({
      where: { id: createdLink.id },
    });
    assert.ok(revokedLink.revokedAt !== null);

    // 7. Agency A logs out and replaying the same cookie on protected routes returns 401
    const logoutRes = await logoutPost(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: cookieA,
        },
      }),
    );
    assert.equal(logoutRes.status, 200);

    const replayListRes = await listProjects(
      new Request("http://localhost:3000/api/projects", {
        headers: { cookie: cookieA },
      }),
    );
    assert.equal(replayListRes.status, 401);

    const replayDetailRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${projectId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(replayDetailRes.status, 401);
  });
});
