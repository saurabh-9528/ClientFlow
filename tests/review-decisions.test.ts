import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { DELETE as revokeReviewLinkDelete } from "../src/app/api/projects/[projectId]/review-links/[linkId]/route";
import { POST as createReviewLinkPost } from "../src/app/api/projects/[projectId]/review-links/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import { POST as createProjectPost } from "../src/app/api/projects/route";
import { POST as submitDecisionPost } from "../src/app/api/review/[token]/decisions/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";
import { hashReviewToken } from "../src/lib/review-token";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "ReviewDecision-Test-Password-99!";
const OWNER = {
  email: `rd-${RUN_ID}@clientflow.test`,
  name: "ReviewDecision Agency",
};

const createdUserIds: string[] = [];
let ownerId = "";
let ownerCookie = "";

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

async function setupInReviewProject(title: string): Promise<{
  projectId: string;
  versionId: string;
  linkId: string;
  token: string;
}> {
  const projRes = await createProjectPost(
    new Request("http://localhost:3000/api/projects", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie: ownerCookie,
      },
      body: JSON.stringify({ title, clientName: "Acme Client" }),
    }),
  );
  assert.equal(projRes.status, 201);
  const { project } = (await projRes.json()) as { project: { id: string } };

  const verRes = await submitVersionPost(
    new Request(`http://localhost:3000/api/projects/${project.id}/versions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie: ownerCookie,
      },
      body: JSON.stringify({ previewUrl: "https://preview.acme.test/v1" }),
    }),
    { params: Promise.resolve({ projectId: project.id }) },
  );
  assert.equal(verRes.status, 201);
  const { version } = (await verRes.json()) as { version: { id: string } };

  const linkRes = await createReviewLinkPost(
    new Request(
      `http://localhost:3000/api/projects/${project.id}/review-links`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ versionId: version.id, label: "Primary" }),
      },
    ),
    { params: Promise.resolve({ projectId: project.id }) },
  );
  assert.equal(linkRes.status, 201);
  const linkBody = (await linkRes.json()) as { id: string; reviewUrl: string };
  const token = linkBody.reviewUrl.replace(
    "https://app.clientflow.test/review/",
    "",
  );
  return { projectId: project.id, versionId: version.id, linkId: linkBody.id, token };
}

function makeDecisionRequest(
  token: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`http://localhost:3000/api/review/${token}/decisions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("Client Decision Submission API (Task 3.2)", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;

  before(async () => {
    await resetLoginRateLimiter();
    process.env.APP_BASE_URL = "https://app.clientflow.test";

    const user = await provisionAgencyUser(
      { email: OWNER.email, name: OWNER.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(user.id);
    ownerId = user.id;

    const loginRes = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ email: OWNER.email, password: PASSWORD }),
      }),
    );
    assert.equal(loginRes.status, 200);
    ownerCookie = extractSessionCookie(loginRes);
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

  it("handles v1 changes_requested -> v2 submission -> v2 approved while preserving v1 history (TC-08, TC-10, TC-11)", async () => {
    const { projectId, versionId: v1Id, token: v1Token } =
      await setupInReviewProject(`Lifecycle ${RUN_ID}`);

    const crRes = await submitDecisionPost(
      makeDecisionRequest(v1Token, {
        decision: "changes_requested",
        reviewerName: "Jane Doe",
        comment: "Increase footer contrast.",
      }),
      { params: Promise.resolve({ token: v1Token }) },
    );
    assert.equal(crRes.status, 201);
    assert.match(crRes.headers.get("cache-control") ?? "", /no-store/i);

    const crBody = (await crRes.json()) as {
      decision: { versionId: string; decision: string; comment: string | null };
      project: { status: string; approvedVersionId: string | null };
    };
    assert.equal(crBody.decision.versionId, v1Id);
    assert.equal(crBody.decision.decision, "changes_requested");
    assert.equal(crBody.decision.comment, "Increase footer contrast.");
    assert.equal(crBody.project.status, "changes_requested");
    assert.equal(crBody.project.approvedVersionId, null);

    // Agency submits v2
    const v2Res = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ previewUrl: "https://preview.acme.test/v2" }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(v2Res.status, 201);
    const { version: v2 } = (await v2Res.json()) as { version: { id: string } };

    // Stale v1 link cannot submit a decision once v2 is active (TC-12)
    const staleRes = await submitDecisionPost(
      makeDecisionRequest(v1Token, {
        decision: "approved",
        reviewerName: "Jane Doe",
      }),
      { params: Promise.resolve({ token: v1Token }) },
    );
    assert.equal(staleRes.status, 409);

    // Issue v2 link and approve
    const v2LinkRes = await createReviewLinkPost(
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
          body: JSON.stringify({ versionId: v2.id }),
        },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(v2LinkRes.status, 201);
    const { reviewUrl: v2Url } = (await v2LinkRes.json()) as {
      reviewUrl: string;
    };
    const v2Token = v2Url.replace("https://app.clientflow.test/review/", "");

    const approveRes = await submitDecisionPost(
      makeDecisionRequest(v2Token, {
        decision: "approved",
        reviewerName: "Jane Doe",
        comment: "Looks great!",
      }),
      { params: Promise.resolve({ token: v2Token }) },
    );
    assert.equal(approveRes.status, 201);
    const approveBody = (await approveRes.json()) as {
      decision: { versionId: string; decision: string };
      project: { status: string; approvedVersionId: string | null };
    };
    assert.equal(approveBody.decision.versionId, v2.id);
    assert.equal(approveBody.decision.decision, "approved");
    assert.equal(approveBody.project.status, "approved");
    assert.equal(approveBody.project.approvedVersionId, v2.id);

    // Repeat decision on approved version -> 409
    const repeatRes = await submitDecisionPost(
      makeDecisionRequest(v2Token, {
        decision: "changes_requested",
        reviewerName: "Jane Doe",
        comment: "Wait",
      }),
      { params: Promise.resolve({ token: v2Token }) },
    );
    assert.equal(repeatRes.status, 409);

    // Verify v1 and v2 decisions & audit events preserved without raw tokens
    const decisions = await prisma.reviewDecision.findMany({
      where: { projectId },
      orderBy: { decidedAt: "asc" },
    });
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0].versionId, v1Id);
    assert.equal(decisions[1].versionId, v2.id);

    const audits = await prisma.auditEvent.findMany({
      where: {
        projectId,
        eventType: { in: ["decision.changes_requested", "decision.approved"] },
      },
    });
    assert.equal(audits.length, 2);
    assert.ok(!JSON.stringify(audits).includes(v1Token));
    assert.ok(!JSON.stringify(audits).includes(v2Token));
  });

  it("rejects blank feedback (TC-09), CSRF, invalid/expired/revoked tokens without partial DB writes", async () => {
    const { projectId, versionId, token } = await setupInReviewProject(
      `Validation ${RUN_ID}`,
    );

    const blankRes = await submitDecisionPost(
      makeDecisionRequest(token, {
        decision: "changes_requested",
        reviewerName: "Jane Doe",
        comment: "   ",
      }),
      { params: Promise.resolve({ token }) },
    );
    assert.equal(blankRes.status, 400);
    assert.match(blankRes.headers.get("cache-control") ?? "", /no-store/i);

    const csrfRes = await submitDecisionPost(
      makeDecisionRequest(
        token,
        { decision: "approved", reviewerName: "Jane Doe" },
        { origin: "https://evil.example" },
      ),
      { params: Promise.resolve({ token }) },
    );
    assert.equal(csrfRes.status, 403);

    const unknownToken = crypto.randomBytes(32).toString("base64url");
    const unknownRes = await submitDecisionPost(
      makeDecisionRequest(unknownToken, {
        decision: "approved",
        reviewerName: "Jane Doe",
      }),
      { params: Promise.resolve({ token: unknownToken }) },
    );
    assert.equal(unknownRes.status, 404);

    const expiredToken = crypto.randomBytes(32).toString("base64url");
    await prisma.reviewLink.create({
      data: {
        projectId,
        versionId,
        tokenHash: hashReviewToken(expiredToken),
        expiresAt: new Date(Date.now() - 60_000),
        createdById: ownerId,
      },
    });
    const expiredRes = await submitDecisionPost(
      makeDecisionRequest(expiredToken, {
        decision: "approved",
        reviewerName: "Jane Doe",
      }),
      { params: Promise.resolve({ token: expiredToken }) },
    );
    assert.equal(expiredRes.status, 410);

    assert.equal(
      await prisma.reviewDecision.count({ where: { projectId } }),
      0,
    );
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    assert.equal(project.status, "in_review");
  });

  it("serializes simultaneous decisions across two different valid links to the same version (TC-13)", async () => {
    const { projectId, versionId, token: token1 } =
      await setupInReviewProject(`Concurrent ${RUN_ID}`);

    const link2Res = await createReviewLinkPost(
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
          body: JSON.stringify({ versionId, label: "Secondary" }),
        },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(link2Res.status, 201);
    const { reviewUrl: url2 } = (await link2Res.json()) as {
      reviewUrl: string;
    };
    const token2 = url2.replace("https://app.clientflow.test/review/", "");

    const [res1, res2] = await Promise.all([
      submitDecisionPost(
        makeDecisionRequest(token1, {
          decision: "approved",
          reviewerName: "Reviewer One",
        }),
        { params: Promise.resolve({ token: token1 }) },
      ),
      submitDecisionPost(
        makeDecisionRequest(token2, {
          decision: "changes_requested",
          reviewerName: "Reviewer Two",
          comment: "Conflicting concurrent change request",
        }),
        { params: Promise.resolve({ token: token2 }) },
      ),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const decisions = await prisma.reviewDecision.findMany({
      where: { versionId },
    });
    assert.equal(decisions.length, 1);

    const decisionAudits = await prisma.auditEvent.findMany({
      where: {
        projectId,
        eventType: { in: ["decision.approved", "decision.changes_requested"] },
      },
    });
    assert.equal(decisionAudits.length, 1);
  });

  it("handles both decision-versus-revocation orderings cleanly", async () => {
    // Ordering 1: Revocation wins -> decision rejected with 403, project unchanged
    const race1 = await setupInReviewProject(`RevokeWins ${RUN_ID}`);
    const del1 = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${race1.projectId}/review-links/${race1.linkId}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerCookie,
          },
        },
      ),
      {
        params: Promise.resolve({
          projectId: race1.projectId,
          linkId: race1.linkId,
        }),
      },
    );
    assert.equal(del1.status, 200);

    const decAfterRevoke = await submitDecisionPost(
      makeDecisionRequest(race1.token, {
        decision: "approved",
        reviewerName: "Late Client",
      }),
      { params: Promise.resolve({ token: race1.token }) },
    );
    assert.equal(decAfterRevoke.status, 403);
    const proj1 = await prisma.project.findUniqueOrThrow({
      where: { id: race1.projectId },
    });
    assert.equal(proj1.status, "in_review");
    assert.equal(
      await prisma.reviewDecision.count({ where: { projectId: race1.projectId } }),
      0,
    );

    // Ordering 2: Decision wins -> decision preserved after subsequent revocation
    const race2 = await setupInReviewProject(`DecisionWins ${RUN_ID}`);
    const decFirst = await submitDecisionPost(
      makeDecisionRequest(race2.token, {
        decision: "approved",
        reviewerName: "Fast Client",
      }),
      { params: Promise.resolve({ token: race2.token }) },
    );
    assert.equal(decFirst.status, 201);

    const delAfterDec = await revokeReviewLinkDelete(
      new Request(
        `http://localhost:3000/api/projects/${race2.projectId}/review-links/${race2.linkId}`,
        {
          method: "DELETE",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: ownerCookie,
          },
        },
      ),
      {
        params: Promise.resolve({
          projectId: race2.projectId,
          linkId: race2.linkId,
        }),
      },
    );
    assert.equal(delAfterDec.status, 200);

    const proj2 = await prisma.project.findUniqueOrThrow({
      where: { id: race2.projectId },
    });
    assert.equal(proj2.status, "approved");
    assert.equal(proj2.approvedVersionId, race2.versionId);
    assert.equal(
      await prisma.reviewDecision.count({ where: { projectId: race2.projectId } }),
      1,
    );
  });
});
