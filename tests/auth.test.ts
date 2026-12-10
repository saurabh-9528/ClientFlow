import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, beforeEach, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as logoutPost } from "../src/app/api/auth/logout/route";
import {
  DuplicateAgencyUserError,
  provisionAgencyUser,
} from "../src/lib/agency-provisioning";
import {
  AgencyAuthError,
  hashSessionToken,
  parseCookieValue,
  requireAgencySession,
  SESSION_COOKIE_NAME,
} from "../src/lib/auth";
import { verifyPassword } from "../src/lib/password";
import { prisma } from "../src/lib/prisma";
import { resetLoginRateLimiter } from "../src/lib/rate-limit";

const RUN_ID = crypto.randomBytes(6).toString("hex");
const TEST_EMAIL = `auth-test-${RUN_ID}@clientflow.test`;
const TEST_NAME = "Auth Test Agency";
const TEST_PASSWORD = "Correct-Horse-Battery-Staple-99!";
const createdUserIds: string[] = [];

function makeJsonRequest(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(url, {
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

function getSetCookieHeaders(response: Response): string[] {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

describe("Agency Authentication & Session Middleware (Task 2.1)", () => {
  beforeEach(async () => {
    await resetLoginRateLimiter();
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await prisma.agencyUser.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("provisions a synthetic agency account with salted scrypt hash and rejects duplicates", async () => {
    const created = await provisionAgencyUser(
      {
        email: `  ${TEST_EMAIL.toUpperCase()}  `,
        name: TEST_NAME,
        password: TEST_PASSWORD,
      },
      prisma,
    );
    createdUserIds.push(created.id);

    assert.equal(created.email, TEST_EMAIL);
    assert.equal(created.name, TEST_NAME);

    const dbUser = await prisma.agencyUser.findUniqueOrThrow({
      where: { id: created.id },
    });
    assert.ok(dbUser.passwordHash?.startsWith("scrypt$"));
    assert.notEqual(dbUser.passwordHash, TEST_PASSWORD);
    assert.equal(
      await verifyPassword(TEST_PASSWORD, dbUser.passwordHash!),
      true,
    );

    await assert.rejects(
      () =>
        provisionAgencyUser(
          {
            email: TEST_EMAIL,
            name: "Duplicate Attempt",
            password: "Another-Valid-Password-1234!",
          },
          prisma,
        ),
      DuplicateAgencyUserError,
    );

    const unchanged = await prisma.agencyUser.findUniqueOrThrow({
      where: { id: created.id },
    });
    assert.equal(unchanged.passwordHash, dbUser.passwordHash);
    assert.equal(unchanged.name, TEST_NAME);
  });

  it("issues an HttpOnly SameSite=Lax session cookie on valid login and stores only the token hash", async () => {
    const res = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
      }),
    );

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      user: { id: string; email: string; name: string };
    };
    assert.equal(json.user.email, TEST_EMAIL);
    assert.equal(json.user.name, TEST_NAME);

    const setCookies = getSetCookieHeaders(res);
    const sessionCookie = setCookies.find((c) =>
      c.startsWith(`${SESSION_COOKIE_NAME}=`),
    );
    assert.ok(sessionCookie, "Expected session Set-Cookie header");
    assert.match(sessionCookie, /HttpOnly/i);
    assert.match(sessionCookie, /SameSite=Lax/i);
    assert.match(sessionCookie, /Path=\//i);
    assert.doesNotMatch(sessionCookie, /;\s*Secure/i);

    const rawToken = parseCookieValue(sessionCookie.split(";")[0], SESSION_COOKIE_NAME);
    assert.ok(rawToken && rawToken.length >= 32);

    const dbSession = await prisma.agencySession.findUnique({
      where: { tokenHash: hashSessionToken(rawToken) },
    });
    assert.ok(dbSession, "Session hash should be persisted in PostgreSQL");
    assert.notEqual(dbSession.tokenHash, rawToken);
    assert.equal(dbSession.revokedAt, null);
    assert.ok(dbSession.expiresAt.getTime() > Date.now());
  });

  it("sets Secure cookie flag when NODE_ENV is production", async () => {
    const env = process.env as Record<string, string | undefined>;
    const prevNodeEnv = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      const res = await loginPost(
        makeJsonRequest("https://clientflow.example/api/auth/login", {
          email: TEST_EMAIL,
          password: TEST_PASSWORD,
        }, {
          host: "clientflow.example",
          origin: "https://clientflow.example",
        }),
      );
      assert.equal(res.status, 200);
      const sessionCookie = getSetCookieHeaders(res).find((c) =>
        c.startsWith(`${SESSION_COOKIE_NAME}=`),
      );
      assert.ok(sessionCookie);
      assert.match(sessionCookie, /;\s*Secure/i);
    } finally {
      env.NODE_ENV = prevNodeEnv;
    }
  });

  it("returns identical 401 responses for wrong password and unknown email", async () => {
    const wrongPassRes = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: TEST_EMAIL,
        password: "Wrong-Password-123456!",
      }),
    );
    const unknownEmailRes = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: `nonexistent-${RUN_ID}@clientflow.test`,
        password: "Wrong-Password-123456!",
      }),
    );

    assert.equal(wrongPassRes.status, 401);
    assert.equal(unknownEmailRes.status, 401);

    const wrongBody = (await wrongPassRes.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    const unknownBody = (await unknownEmailRes.json()) as {
      error: { code: string; message: string; requestId: string };
    };

    assert.equal(wrongBody.error.code, "INVALID_CREDENTIALS");
    assert.equal(unknownBody.error.code, "INVALID_CREDENTIALS");
    assert.equal(wrongBody.error.message, unknownBody.error.message);
    assert.ok(wrongBody.error.requestId.startsWith("req_"));
    assert.ok(unknownBody.error.requestId.startsWith("req_"));
  });

  it("enforces requireAgencySession() for valid, missing, and expired sessions", async () => {
    await assert.rejects(
      () =>
        requireAgencySession(
          new Request("http://localhost:3000/api/projects"),
        ),
      AgencyAuthError,
    );

    await assert.rejects(
      () =>
        requireAgencySession(
          new Request("http://localhost:3000/api/projects", {
            headers: { cookie: `${SESSION_COOKIE_NAME}=invalid-token-value-12345` },
          }),
        ),
      AgencyAuthError,
    );

    const loginRes = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
      }),
    );
    assert.equal(loginRes.status, 200);
    const setCookie = getSetCookieHeaders(loginRes)[0];
    const rawToken = parseCookieValue(
      setCookie.split(";")[0],
      SESSION_COOKIE_NAME,
    )!;

    const authed = await requireAgencySession(
      new Request("http://localhost:3000/api/projects", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${rawToken}` },
      }),
    );
    assert.equal(authed.email, TEST_EMAIL);
    assert.equal(authed.name, TEST_NAME);

    // Expire the session server-side
    await prisma.agencySession.update({
      where: { tokenHash: hashSessionToken(rawToken) },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await assert.rejects(
      () =>
        requireAgencySession(
          new Request("http://localhost:3000/api/projects", {
            headers: { cookie: `${SESSION_COOKIE_NAME}=${rawToken}` },
          }),
        ),
      AgencyAuthError,
    );
  });

  it("revokes session on logout, clears cookie, and blocks token replay", async () => {
    const loginRes = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
      }),
    );
    assert.equal(loginRes.status, 200);
    const setCookie = getSetCookieHeaders(loginRes)[0];
    const rawToken = parseCookieValue(
      setCookie.split(";")[0],
      SESSION_COOKIE_NAME,
    )!;

    const logoutRes = await logoutPost(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        },
      }),
    );
    assert.equal(logoutRes.status, 200);
    const clearedCookie = getSetCookieHeaders(logoutRes).find((c) =>
      c.startsWith(`${SESSION_COOKIE_NAME}=`),
    );
    assert.ok(clearedCookie);
    assert.match(clearedCookie, /Max-Age=0/i);

    const dbSession = await prisma.agencySession.findUniqueOrThrow({
      where: { tokenHash: hashSessionToken(rawToken) },
    });
    assert.ok(dbSession.revokedAt !== null);

    // Replay of the revoked token must fail
    await assert.rejects(
      () =>
        requireAgencySession(
          new Request("http://localhost:3000/api/projects", {
            headers: { cookie: `${SESSION_COOKIE_NAME}=${rawToken}` },
          }),
        ),
      AgencyAuthError,
    );
  });

  it("enforces CSRF origin checks and login rate limiting", async () => {
    const csrfLoginRes = await loginPost(
      makeJsonRequest(
        "http://localhost:3000/api/auth/login",
        { email: TEST_EMAIL, password: TEST_PASSWORD },
        { origin: "https://evil.example" },
      ),
    );
    assert.equal(csrfLoginRes.status, 403);

    const csrfLogoutRes = await logoutPost(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "https://evil.example",
        },
      }),
    );
    assert.equal(csrfLogoutRes.status, 403);

    for (let i = 0; i < 5; i += 1) {
      const failRes = await loginPost(
        makeJsonRequest("http://localhost:3000/api/auth/login", {
          email: TEST_EMAIL,
          password: "Wrong-Password-123456!",
        }),
      );
      assert.equal(failRes.status, 401);
    }

    const throttledRes = await loginPost(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
      }),
    );
    assert.equal(throttledRes.status, 429);
    assert.ok(throttledRes.headers.get("retry-after"));
  });
});
