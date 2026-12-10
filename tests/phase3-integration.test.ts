import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as createReviewLinkPost } from "../src/app/api/projects/[projectId]/review-links/route";
import { GET as getProjectDetail } from "../src/app/api/projects/[projectId]/route";
import { POST as submitVersionPost } from "../src/app/api/projects/[projectId]/versions/route";
import { POST as createProjectPost } from "../src/app/api/projects/route";
import { POST as submitDecisionPost } from "../src/app/api/review/[token]/decisions/route";
import { GET as getReviewByToken } from "../src/app/api/review/[token]/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "Phase3-Integration-Password-99!";
const AGENCY = {
  email: `p3-${RUN_ID}@clientflow.test`,
  name: "Phase 3 Agency",
};

const createdUserIds: string[] = [];
let agencyCookie = "";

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

describe("Phase 3 End-to-End Review Lifecycle", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;

  before(async () => {
    await resetLoginRateLimiter();
    process.env.APP_BASE_URL = "https://app.clientflow.test";

    const user = await provisionAgencyUser(
      { email: AGENCY.email, name: AGENCY.name, password: PASSWORD },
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
        body: JSON.stringify({ email: AGENCY.email, password: PASSWORD }),
      }),
    );
    assert.equal(loginRes.status, 200);
    agencyCookie = extractSessionCookie(loginRes);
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

  it("completes v1 change request -> v2 approval, preserves v1 feedback, keeps v1 link read-only, and blocks duplicate v2 decision (TC-08..TC-13, TC-19)", async () => {
    // 1. Create project
    const projRes = await createProjectPost(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: agencyCookie,
        },
        body: JSON.stringify({
          title: `Phase 3 Site ${RUN_ID}`,
          clientName: "Northstar Goods",
        }),
      }),
    );
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { id: string } };
    const projectId = project.id;

    // 2. Submit v1 & issue v1 link
    const v1Res = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: agencyCookie,
        },
        body: JSON.stringify({
          previewUrl: "https://preview.northstar.test/v1",
          releaseNotes: "Initial v1 build",
        }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(v1Res.status, 201);
    const { version: v1 } = (await v1Res.json()) as { version: { id: string } };

    const link1Res = await createReviewLinkPost(
      new Request(
        `http://localhost:3000/api/projects/${projectId}/review-links`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: agencyCookie,
          },
          body: JSON.stringify({ versionId: v1.id }),
        },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(link1Res.status, 201);
    const { reviewUrl: url1 } = (await link1Res.json()) as {
      reviewUrl: string;
    };
    const token1 = url1.replace("https://app.clientflow.test/review/", "");

    // 3. Request changes on v1
    const crRes = await submitDecisionPost(
      new Request(`http://localhost:3000/api/review/${token1}/decisions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          decision: "changes_requested",
          reviewerName: "Alex Rivera",
          comment: "Tighten mobile header spacing.",
        }),
      }),
      { params: Promise.resolve({ token: token1 }) },
    );
    assert.equal(crRes.status, 201);

    // 4. Submit v2 & issue v2 link
    const v2Res = await submitVersionPost(
      new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: agencyCookie,
        },
        body: JSON.stringify({
          previewUrl: "https://preview.northstar.test/v2-confidential",
          releaseNotes: "v2 mobile header spacing fixed",
        }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(v2Res.status, 201);
    const { version: v2 } = (await v2Res.json()) as { version: { id: string } };

    const link2Res = await createReviewLinkPost(
      new Request(
        `http://localhost:3000/api/projects/${projectId}/review-links`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
            cookie: agencyCookie,
          },
          body: JSON.stringify({ versionId: v2.id }),
        },
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(link2Res.status, 201);
    const { reviewUrl: url2 } = (await link2Res.json()) as {
      reviewUrl: string;
    };
    const token2 = url2.replace("https://app.clientflow.test/review/", "");

    // 5. Approve v2
    const approveRes = await submitDecisionPost(
      new Request(`http://localhost:3000/api/review/${token2}/decisions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          decision: "approved",
          reviewerName: "Alex Rivera",
          comment: "Approved for launch.",
        }),
      }),
      { params: Promise.resolve({ token: token2 }) },
    );
    assert.equal(approveRes.status, 201);

    // 6. Verify project detail shows v2 approved and v1 decision preserved
    const detailRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${projectId}`, {
        headers: { cookie: agencyCookie },
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as {
      project: { status: string; approvedVersionId: string | null };
      decisions: Array<{
        versionId: string;
        decision: string;
        comment: string | null;
      }>;
    };
    assert.equal(detail.project.status, "approved");
    assert.equal(detail.project.approvedVersionId, v2.id);
    assert.equal(detail.decisions.length, 2);
    assert.equal(detail.decisions[0].versionId, v1.id);
    assert.equal(detail.decisions[0].decision, "changes_requested");
    assert.equal(detail.decisions[0].comment, "Tighten mobile header spacing.");
    assert.equal(detail.decisions[1].versionId, v2.id);
    assert.equal(detail.decisions[1].decision, "approved");

    // 7. Reopen v1 link -> read-only and no v2 preview/notes exposed
    const v1ReadRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${token1}`),
      { params: Promise.resolve({ token: token1 }) },
    );
    assert.equal(v1ReadRes.status, 200);
    const v1ReadText = await v1ReadRes.text();
    assert.ok(!v1ReadText.includes("https://preview.northstar.test/v2-confidential"));
    assert.ok(!v1ReadText.includes("v2 mobile header spacing fixed"));
    const v1ReadBody = JSON.parse(v1ReadText) as { canSubmitDecision: boolean };
    assert.equal(v1ReadBody.canSubmitDecision, false);

    // 8. Second decision on v2 rejected with 409
    const secondV2Res = await submitDecisionPost(
      new Request(`http://localhost:3000/api/review/${token2}/decisions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          decision: "changes_requested",
          reviewerName: "Alex Rivera",
          comment: "Second decision attempt",
        }),
      }),
      { params: Promise.resolve({ token: token2 }) },
    );
    assert.equal(secondV2Res.status, 409);
  });
});
