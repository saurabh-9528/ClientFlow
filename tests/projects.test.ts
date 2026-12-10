import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { GET as getProjectDetail } from "../src/app/api/projects/[projectId]/route";
import {
  GET as listProjects,
  POST as createProject,
} from "../src/app/api/projects/route";
import { provisionAgencyUser } from "../src/lib/agency-provisioning";
import { parseCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const PASSWORD = "Project-Test-Password-99!";

const AGENCY_A = {
  email: `proj-a-${RUN_ID}@clientflow.test`,
  name: "Agency Alpha",
};
const AGENCY_B = {
  email: `proj-b-${RUN_ID}@clientflow.test`,
  name: "Agency Beta",
};

const createdUserIds: string[] = [];
let agencyAId = "";
let agencyBId = "";
let agencyACookie = "";
let agencyBCookie = "";
let agencyAProjectId = "";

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

function makeProjectPostRequest(
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request("http://localhost:3000/api/projects", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe("Project APIs & Owner Isolation (Task 2.2)", () => {
  before(async () => {
    await resetLoginRateLimiter();
    const userA = await provisionAgencyUser(
      { email: AGENCY_A.email, name: AGENCY_A.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userA.id);
    agencyAId = userA.id;

    const userB = await provisionAgencyUser(
      { email: AGENCY_B.email, name: AGENCY_B.name, password: PASSWORD },
      prisma,
    );
    createdUserIds.push(userB.id);
    agencyBId = userB.id;

    const loginA = await loginPost(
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
    assert.equal(loginA.status, 200);
    agencyACookie = extractSessionCookie(loginA);

    const loginB = await loginPost(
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
    assert.equal(loginB.status, 200);
    agencyBCookie = extractSessionCookie(loginB);
  });

  beforeEach(async () => {
    await resetLoginRateLimiter();
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await prisma.project.deleteMany({
        where: { ownerId: { in: createdUserIds } },
      });
      await prisma.agencyUser.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("rejects unauthenticated requests with 401 on all three project routes", async () => {
    const createRes = await createProject(
      makeProjectPostRequest({ title: "No Auth", clientName: "Client" }),
    );
    assert.equal(createRes.status, 401);
    const createErr = (await createRes.json()) as {
      error: { code: string; requestId: string };
    };
    assert.equal(createErr.error.code, "UNAUTHORIZED");
    assert.ok(createErr.error.requestId.startsWith("req_"));

    const listRes = await listProjects(
      new Request("http://localhost:3000/api/projects"),
    );
    assert.equal(listRes.status, 401);

    const detailRes = await getProjectDetail(
      new Request(
        `http://localhost:3000/api/projects/${crypto.randomUUID()}`,
      ),
      { params: Promise.resolve({ projectId: crypto.randomUUID() }) },
    );
    assert.equal(detailRes.status, 401);
  });

  it("creates a project in draft status with a transactional project.created audit event (TC-01)", async () => {
    const res = await createProject(
      makeProjectPostRequest(
        {
          title: `Acme Site ${RUN_ID}`,
          clientName: "Acme Corp",
          clientEmail: "  OPS@ACME.EXAMPLE ",
          targetDomain: "acme.example",
        },
        agencyACookie,
      ),
    );
    assert.equal(res.status, 201);

    const body = (await res.json()) as {
      project: {
        id: string;
        ownerId: string;
        title: string;
        clientName: string;
        clientEmail: string | null;
        targetDomain: string | null;
        status: string;
      };
    };
    assert.equal(body.project.ownerId, agencyAId);
    assert.equal(body.project.status, "draft");
    assert.equal(body.project.clientEmail, "ops@acme.example");
    assert.equal(body.project.targetDomain, "acme.example");
    agencyAProjectId = body.project.id;

    const events = await prisma.auditEvent.findMany({
      where: { projectId: agencyAProjectId },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].eventType, "project.created");
    assert.equal(events[0].actorType, "agency_owner");
    assert.equal(events[0].actorIdentifier, agencyAId);
  });

  it("rejects invalid project payloads with 400 and leaves no project or audit records (TC-02)", async () => {
    const beforeProjects = await prisma.project.count({
      where: { ownerId: agencyAId },
    });
    const beforeEvents = await prisma.auditEvent.count({
      where: { project: { ownerId: agencyAId } },
    });

    const emptyTitleRes = await createProject(
      makeProjectPostRequest(
        { title: "   ", clientName: "Acme Corp" },
        agencyACookie,
      ),
    );
    assert.equal(emptyTitleRes.status, 400);

    const badEmailRes = await createProject(
      makeProjectPostRequest(
        { title: "Valid", clientName: "Acme", clientEmail: "not-an-email" },
        agencyACookie,
      ),
    );
    assert.equal(badEmailRes.status, 400);

    const csrfRes = await createProject(
      makeProjectPostRequest(
        { title: "Valid", clientName: "Acme" },
        agencyACookie,
        { origin: "https://evil.example" },
      ),
    );
    assert.equal(csrfRes.status, 403);

    const afterProjects = await prisma.project.count({
      where: { ownerId: agencyAId },
    });
    const afterEvents = await prisma.auditEvent.count({
      where: { project: { ownerId: agencyAId } },
    });
    assert.equal(afterProjects, beforeProjects);
    assert.equal(afterEvents, beforeEvents);
  });

  it("enforces owner-only listing and optional status filtering", async () => {
    const createBRes = await createProject(
      makeProjectPostRequest(
        { title: `Beta Site ${RUN_ID}`, clientName: "Beta LLC" },
        agencyBCookie,
      ),
    );
    assert.equal(createBRes.status, 201);
    const { project: betaProject } = (await createBRes.json()) as {
      project: { id: string; ownerId: string };
    };
    assert.equal(betaProject.ownerId, agencyBId);

    const listARes = await listProjects(
      new Request("http://localhost:3000/api/projects", {
        headers: { cookie: agencyACookie },
      }),
    );
    assert.equal(listARes.status, 200);
    const listABody = (await listARes.json()) as {
      projects: Array<{ id: string; ownerId: string }>;
    };
    assert.ok(listABody.projects.some((p) => p.id === agencyAProjectId));
    assert.ok(listABody.projects.every((p) => p.ownerId === agencyAId));
    assert.ok(!listABody.projects.some((p) => p.id === betaProject.id));

    const draftOnlyRes = await listProjects(
      new Request("http://localhost:3000/api/projects?status=draft", {
        headers: { cookie: agencyACookie },
      }),
    );
    assert.equal(draftOnlyRes.status, 200);
    const draftOnlyBody = (await draftOnlyRes.json()) as {
      projects: Array<{ id: string }>;
    };
    assert.ok(draftOnlyBody.projects.some((p) => p.id === agencyAProjectId));

    const inReviewRes = await listProjects(
      new Request("http://localhost:3000/api/projects?status=in_review", {
        headers: { cookie: agencyACookie },
      }),
    );
    assert.equal(inReviewRes.status, 200);
    const inReviewBody = (await inReviewRes.json()) as {
      projects: Array<{ id: string }>;
    };
    assert.equal(inReviewBody.projects.length, 0);

    const badStatusRes = await listProjects(
      new Request("http://localhost:3000/api/projects?status=bogus", {
        headers: { cookie: agencyACookie },
      }),
    );
    assert.equal(badStatusRes.status, 400);
  });

  it("allows owner detail read and returns uniform 404 for cross-owner and missing projects (TC-18)", async () => {
    const ownerDetailRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${agencyAProjectId}`, {
        headers: { cookie: agencyACookie },
      }),
      { params: Promise.resolve({ projectId: agencyAProjectId }) },
    );
    assert.equal(ownerDetailRes.status, 200);
    const detailBody = (await ownerDetailRes.json()) as {
      project: { id: string; ownerId: string };
      versions: unknown[];
      decisions: unknown[];
      reviewLinks: unknown[];
      handoverRecord: unknown;
      auditEvents: Array<{ eventType: string }>;
    };
    assert.equal(detailBody.project.id, agencyAProjectId);
    assert.equal(detailBody.project.ownerId, agencyAId);
    assert.deepEqual(detailBody.versions, []);
    assert.deepEqual(detailBody.decisions, []);
    assert.deepEqual(detailBody.reviewLinks, []);
    assert.equal(detailBody.handoverRecord, null);
    assert.equal(detailBody.auditEvents.length, 1);
    assert.equal(detailBody.auditEvents[0].eventType, "project.created");

    const crossOwnerRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${agencyAProjectId}`, {
        headers: { cookie: agencyBCookie },
      }),
      { params: Promise.resolve({ projectId: agencyAProjectId }) },
    );
    const missingId = crypto.randomUUID();
    const missingRes = await getProjectDetail(
      new Request(`http://localhost:3000/api/projects/${missingId}`, {
        headers: { cookie: agencyBCookie },
      }),
      { params: Promise.resolve({ projectId: missingId }) },
    );

    assert.equal(crossOwnerRes.status, 404);
    assert.equal(missingRes.status, 404);

    const crossErr = (await crossOwnerRes.json()) as {
      error: { code: string; message: string };
    };
    const missingErr = (await missingRes.json()) as {
      error: { code: string; message: string };
    };
    assert.equal(crossErr.error.code, "PROJECT_NOT_FOUND");
    assert.equal(missingErr.error.code, "PROJECT_NOT_FOUND");
    assert.equal(crossErr.error.message, missingErr.error.message);
  });
});
