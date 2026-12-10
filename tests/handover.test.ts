import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as recordHandoverPost } from "../src/app/api/projects/[projectId]/handover/route";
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
const PASSWORD = "Handover-Test-Password-99!";

const OWNER_A = {
  email: `ho-a-${RUN_ID}@clientflow.test`,
  name: "Handover Agency A",
};
const OWNER_B = {
  email: `ho-b-${RUN_ID}@clientflow.test`,
  name: "Handover Agency B",
};

const createdUserIds: string[] = [];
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
  assert.ok(sessionHeader);
  const rawToken = parseCookieValue(
    sessionHeader.split(";")[0],
    SESSION_COOKIE_NAME,
  );
  assert.ok(rawToken);
  return `${SESSION_COOKIE_NAME}=${rawToken}`;
}

function makeHandoverRequest(
  projectId: string,
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(
    `http://localhost:3000/api/projects/${projectId}/handover`,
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

async function createApprovedProject(
  cookie: string,
  title: string,
): Promise<{
  projectId: string;
  v1Id: string;
  v1Token: string;
  v2Id: string;
  v2Token: string;
}> {
  const projRes = await createProjectPost(
    new Request("http://localhost:3000/api/projects", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie,
      },
      body: JSON.stringify({ title, clientName: "Acme Client" }),
    }),
  );
  assert.equal(projRes.status, 201);
  const { project } = (await projRes.json()) as { project: { id: string } };
  const projectId = project.id;

  const v1Res = await submitVersionPost(
    new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie,
      },
      body: JSON.stringify({ previewUrl: "https://preview.acme.test/v1" }),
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
          cookie,
        },
        body: JSON.stringify({ versionId: v1.id }),
      },
    ),
    { params: Promise.resolve({ projectId }) },
  );
  assert.equal(link1Res.status, 201);
  const link1 = (await link1Res.json()) as { reviewUrl: string };
  const v1Token = link1.reviewUrl.replace(
    "https://app.clientflow.test/review/",
    "",
  );

  const crRes = await submitDecisionPost(
    new Request(`http://localhost:3000/api/review/${v1Token}/decisions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        decision: "changes_requested",
        reviewerName: "Jane Doe",
        comment: "Update footer contrast.",
      }),
    }),
    { params: Promise.resolve({ token: v1Token }) },
  );
  assert.equal(crRes.status, 201);

  const v2Res = await submitVersionPost(
    new Request(`http://localhost:3000/api/projects/${projectId}/versions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
        cookie,
      },
      body: JSON.stringify({ previewUrl: "https://preview.acme.test/v2" }),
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
          cookie,
        },
        body: JSON.stringify({ versionId: v2.id }),
      },
    ),
    { params: Promise.resolve({ projectId }) },
  );
  assert.equal(link2Res.status, 201);
  const link2 = (await link2Res.json()) as { reviewUrl: string };
  const v2Token = link2.reviewUrl.replace(
    "https://app.clientflow.test/review/",
    "",
  );

  const appRes = await submitDecisionPost(
    new Request(`http://localhost:3000/api/review/${v2Token}/decisions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        decision: "approved",
        reviewerName: "Jane Doe",
      }),
    }),
    { params: Promise.resolve({ token: v2Token }) },
  );
  assert.equal(appRes.status, 201);

  return { projectId, v1Id: v1.id, v1Token, v2Id: v2.id, v2Token };
}

describe("Handover Recording API (Task 4.1)", () => {
  const previousAppBaseUrl = process.env.APP_BASE_URL;

  before(async () => {
    await resetLoginRateLimiter();
    process.env.APP_BASE_URL = "https://app.clientflow.test";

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

  it("records handover on an Approved project, preserves audit timeline, and scopes client review summary to v2 only (TC-14, TC-17)", async () => {
    const { projectId, v1Token, v2Id, v2Token } = await createApprovedProject(
      ownerACookie,
      `Handover Success ${RUN_ID}`,
    );

    const res = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: v2Id,
          recipientName: "Jane Doe",
          recipientEmail: "  JANE@ACME.EXAMPLE ",
          credentialsTransferredExternally: true,
          checklist: [
            { key: "dns", label: "DNS cutover verified", completed: true },
          ],
          artifactLinks: [
            { label: "GitHub Repo", url: "https://github.com/acme/site" },
          ],
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(res.status, 201);

    const body = (await res.json()) as {
      handoverRecord: {
        approvedVersionId: string;
        recipientName: string;
        recipientEmail: string | null;
        credentialsTransferredExternally: boolean;
      };
      project: { status: string };
    };
    assert.equal(body.project.status, "handed_over");
    assert.equal(body.handoverRecord.approvedVersionId, v2Id);
    assert.equal(body.handoverRecord.recipientName, "Jane Doe");
    assert.equal(body.handoverRecord.recipientEmail, "jane@acme.example");
    assert.equal(body.handoverRecord.credentialsTransferredExternally, true);

    // Verify full chronological audit timeline (TC-17) and no submitted text in handover audit metadata
    const detailRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${projectId}`, {
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as {
      decisions: Array<{ versionId: string }>;
      auditEvents: Array<{ eventType: string; metadataJson: unknown }>;
    };
    assert.equal(detail.decisions.length, 2);
    const eventTypes = detail.auditEvents.map((e) => e.eventType);
    assert.ok(eventTypes.includes("project.created"));
    assert.ok(eventTypes.includes("version.submitted"));
    assert.ok(eventTypes.includes("decision.changes_requested"));
    assert.ok(eventTypes.includes("decision.approved"));
    assert.ok(eventTypes.includes("handover.recorded"));
    const handoverAudit = detail.auditEvents.find(
      (e) => e.eventType === "handover.recorded",
    );
    assert.ok(!JSON.stringify(handoverAudit?.metadataJson).includes("Jane Doe"));

    // Approved v2 link sees handoverRecord summary; older v1 link does not
    const v2ReadRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${v2Token}`),
      { params: Promise.resolve({ token: v2Token }) },
    );
    assert.equal(v2ReadRes.status, 200);
    const v2Read = (await v2ReadRes.json()) as {
      handoverRecord: { approvedVersionId: string } | null;
    };
    assert.equal(v2Read.handoverRecord?.approvedVersionId, v2Id);

    const v1ReadRes = await getReviewByToken(
      new Request(`http://localhost:3000/api/review/${v1Token}`),
      { params: Promise.resolve({ token: v1Token }) },
    );
    assert.equal(v1ReadRes.status, 200);
    const v1Read = (await v1ReadRes.json()) as {
      handoverRecord: unknown;
    };
    assert.equal(v1Read.handoverRecord, null);
  });

  it("rejects non-Approved state (TC-15), version mismatch (TC-16, TC-21), cross-owner, bad URLs, and secret patterns without DB writes", async () => {
    // Draft project -> 409 HANDOVER_NOT_APPROVED
    const draftProjRes = await createProjectPost(
      new Request("http://localhost:3000/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ title: `Draft ${RUN_ID}`, clientName: "Acme" }),
      }),
    );
    const { project: draftProj } = (await draftProjRes.json()) as {
      project: { id: string };
    };

    const draftHoRes = await recordHandoverPost(
      makeHandoverRequest(
        draftProj.id,
        {
          approvedVersionId: crypto.randomUUID(),
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId: draftProj.id }) },
    );
    assert.equal(draftHoRes.status, 409);

    // Approved project tests
    const { projectId, v1Id, v2Id } = await createApprovedProject(
      ownerACookie,
      `Validation ${RUN_ID}`,
    );

    // Wrong version (v1 instead of approved v2) -> 409 (TC-16)
    const wrongVerRes = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: v1Id,
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(wrongVerRes.status, 409);

    // Cross-project version ID -> 409 (TC-21)
    const crossVerRes = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: crypto.randomUUID(),
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(crossVerRes.status, 409);

    // Cross-owner -> 404
    const crossOwnerRes = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: v2Id,
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
        },
        ownerBCookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(crossOwnerRes.status, 404);

    // Disallowed artifact URL -> 400
    const badUrlRes = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: v2Id,
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [
            { label: "Bad", url: "javascript:alert(1)" },
          ],
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(badUrlRes.status, 400);

    // Extra unknown field -> 400
    const extraFieldRes = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: v2Id,
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [],
          artifactLinks: [],
          password: "should-never-be-accepted",
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(extraFieldRes.status, 400);

    // Secret pattern in checklist note -> 400 without echoing secret
    const secretSentinel = "-----BEGIN RSA PRIVATE KEY-----";
    const secretRes = await recordHandoverPost(
      makeHandoverRequest(
        projectId,
        {
          approvedVersionId: v2Id,
          recipientName: "Jane Doe",
          credentialsTransferredExternally: true,
          checklist: [
            {
              key: "ssh",
              label: "SSH key",
              completed: true,
              note: secretSentinel,
            },
          ],
          artifactLinks: [],
        },
        ownerACookie,
      ),
      { params: Promise.resolve({ projectId }) },
    );
    assert.equal(secretRes.status, 400);
    const secretText = await secretRes.text();
    assert.ok(!secretText.includes(secretSentinel));

    assert.equal(
      await prisma.handoverRecord.count({ where: { projectId } }),
      0,
    );
    assert.equal(
      await prisma.auditEvent.count({
        where: { projectId, eventType: "handover.recorded" },
      }),
      0,
    );
    const unchanged = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    assert.equal(unchanged.status, "approved");
  });

  it("serializes concurrent handover requests so only one succeeds (201) and the other returns 409", async () => {
    const { projectId, v2Id } = await createApprovedProject(
      ownerACookie,
      `Concurrent Handover ${RUN_ID}`,
    );

    const payload = {
      approvedVersionId: v2Id,
      recipientName: "Jane Doe",
      credentialsTransferredExternally: true,
      checklist: [{ key: "dns", label: "DNS cutover", completed: true }],
      artifactLinks: [
        { label: "Docs", url: "https://docs.acme.example/handover" },
      ],
    };

    const [res1, res2] = await Promise.all([
      recordHandoverPost(
        makeHandoverRequest(projectId, payload, ownerACookie),
        { params: Promise.resolve({ projectId }) },
      ),
      recordHandoverPost(
        makeHandoverRequest(projectId, payload, ownerACookie),
        { params: Promise.resolve({ projectId }) },
      ),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    assert.equal(
      await prisma.handoverRecord.count({ where: { projectId } }),
      1,
    );
    assert.equal(
      await prisma.auditEvent.count({
        where: { projectId, eventType: "handover.recorded" },
      }),
      1,
    );
  });
});
