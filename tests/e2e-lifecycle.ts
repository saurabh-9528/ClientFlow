import "dotenv/config";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { chromium, type Browser, type Page } from "playwright";
import { hashPassword } from "../src/lib/password";

const PORT = Number(process.env.E2E_PORT ?? 3198);
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;

interface ViewportSpec {
  name: "desktop" | "mobile";
  width: number;
  height: number;
}

const VIEWPORTS: ViewportSpec[] = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 375, height: 812 },
];

function assertSafeDatabaseTarget(connectionString: string | undefined): void {
  assert.ok(connectionString, "DATABASE_URL must be set.");
  const parsed = new URL(connectionString);
  const target = `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
  assert.equal(
    target,
    "localhost:5432/clientflow_test",
    `Refusing to run E2E against unexpected database target "${target}". Expected "localhost:5432/clientflow_test".`,
  );
  console.log(`[E2E] Confirmed database target: ${target}`);
}

async function assertMigrationsCurrent(pool: Pool): Promise<void> {
  const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
  const localMigrations = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  assert.ok(localMigrations.length > 0, "No Prisma migrations found locally.");

  const { rows } = await pool.query<{
    migration_name: string;
    finished_at: Date | null;
    rolled_back_at: Date | null;
  }>(
    `SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`,
  );

  const applied = new Set(
    rows
      .filter((r) => r.finished_at !== null && r.rolled_back_at === null)
      .map((r) => r.migration_name),
  );

  const pending = localMigrations.filter((name) => !applied.has(name));
  assert.equal(
    pending.length,
    0,
    `Pending Prisma migrations detected (${pending.join(", ")}). Run "npx prisma migrate deploy" before "npm run test:e2e".`,
  );
  console.log(
    `[E2E] Confirmed Prisma migrations current (${localMigrations.length} applied).`,
  );
}

async function assertPortAvailable(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tester = net.createServer();
    tester.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        reject(
          new Error(
            `Port ${port} on ${host} is already in use. Stop the existing server or set E2E_PORT to a free port.`,
          ),
        );
        return;
      }
      reject(err);
    });
    tester.once("listening", () => {
      tester.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve();
      });
    });
    tester.listen(port, host);
  });
}

async function waitForServerHealth(
  url: string,
  serverProc: ChildProcess,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverProc.exitCode !== null) {
      throw new Error(
        `Temporary Next.js server exited prematurely with code ${serverProc.exitCode}.`,
      );
    }
    try {
      const res = await fetch(`${url}/api/health`, { cache: "no-store" });
      if (res.status === 200) {
        return;
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for server health at ${url}/api/health`);
}

async function stopOwnedServer(serverProc: ChildProcess | null): Promise<void> {
  if (!serverProc || serverProc.killed || serverProc.exitCode !== null) {
    return;
  }
  serverProc.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 5000);
    serverProc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function checkNoHorizontalOverflow(
  page: Page,
  label: string,
): Promise<void> {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.clientWidth,
    `${label}: horizontal overflow detected (scrollWidth=${dims.scrollWidth} > clientWidth=${dims.clientWidth})`,
  );
}

async function checkKeyboardAndFocus(page: Page, label: string): Promise<void> {
  let sawVisibleFocus = false;
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const focusInfo = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) {
        return { tag: "BODY", visible: false };
      }
      const style = window.getComputedStyle(el);
      const hasOutline =
        style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      const hasBoxShadow = style.boxShadow !== "none";
      return {
        tag: el.tagName,
        visible: hasOutline || hasBoxShadow,
      };
    });
    if (focusInfo.tag !== "BODY" && focusInfo.visible) {
      sawVisibleFocus = true;
      break;
    }
  }
  assert.ok(
    sawVisibleFocus,
    `${label}: expected visible keyboard focus indicator on Tab`,
  );
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  assertSafeDatabaseTarget(connectionString);
  assert.ok(
    fs.existsSync(path.join(process.cwd(), ".next", "BUILD_ID")),
    'Production build missing (.next/BUILD_ID). Run "npm run build" before "npm run test:e2e".',
  );

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  const runTag = crypto.randomBytes(4).toString("hex");
  const createdUserIds: string[] = [];
  const createdBucketKeys: string[] = [];
  let serverProc: ChildProcess | null = null;
  let browser: Browser | null = null;

  try {
    await assertMigrationsCurrent(pool);
    await assertPortAvailable(HOST, PORT);

    serverProc = spawn(
      process.execPath,
      [
        path.join(
          process.cwd(),
          "node_modules",
          "next",
          "dist",
          "bin",
          "next",
        ),
        "start",
        "-p",
        String(PORT),
        "-H",
        HOST,
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          APP_BASE_URL: BASE_URL,
          NODE_ENV: "production",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    await waitForServerHealth(BASE_URL, serverProc);
    console.log(`[E2E] Temporary loopback server ready on ${BASE_URL}`);

    browser = await chromium.launch({ headless: true });

    for (const vp of VIEWPORTS) {
      const email = `e2e-${vp.name}-${runTag}@synthetic.example`;
      const password = `SynthPass!${runTag}${vp.name}`;
      const passwordHash = await hashPassword(password);

      const user = await prisma.agencyUser.create({
        data: {
          email,
          name: `Agency ${vp.name} ${runTag}`,
          passwordHash,
        },
      });
      createdUserIds.push(user.id);
      createdBucketKeys.push(`email:${email}`);

      const agencyContext = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const clientContext = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });

      try {
        const agencyPage = await agencyContext.newPage();
        const clientPage = await clientContext.newPage();

        assert.equal(
          (await clientContext.cookies()).length,
          0,
          `${vp.name}: client context must start with no cookies`,
        );

        // 1. Agency signs in
        await agencyPage.goto(`${BASE_URL}/login`, {
          waitUntil: "networkidle",
        });
        await checkNoHorizontalOverflow(agencyPage, `${vp.name} /login`);
        await checkKeyboardAndFocus(agencyPage, `${vp.name} /login`);

        await agencyPage.fill("#login-email", email);
        await agencyPage.fill("#login-password", password);
        await Promise.all([
          agencyPage.waitForURL(`${BASE_URL}/app`),
          agencyPage.click('button[type="submit"]'),
        ]);
        await agencyPage.waitForLoadState("networkidle");
        await checkNoHorizontalOverflow(agencyPage, `${vp.name} /app`);

        // 2. Agency creates Draft project and opens Project Detail
        const projectTitle = `Synthetic Site ${vp.name} ${runTag}`;
        const clientName = `Synthetic Client ${vp.name}`;
        await agencyPage.click('button:has-text("New Project")');
        await agencyPage.fill("#project-title", projectTitle);
        await agencyPage.fill("#client-name", clientName);
        await agencyPage.fill(
          "#client-email",
          `client-${vp.name}@synthetic.example`,
        );
        await agencyPage.fill(
          "#target-domain",
          `synthetic-${vp.name}.example`,
        );
        await agencyPage.click('button[type="submit"]:has-text("Create Project")');

        await agencyPage.waitForSelector(`text=${projectTitle}`);
        await agencyPage.waitForSelector("text=Draft");

        await Promise.all([
          agencyPage.waitForURL(/\/app\/projects\/[0-9a-f-]+$/),
          agencyPage.locator('a:has-text("Open"):visible').first().click(),
        ]);
        await agencyPage.waitForLoadState("networkidle");
        await checkNoHorizontalOverflow(
          agencyPage,
          `${vp.name} /app/projects/:id (Draft)`,
        );
        await checkKeyboardAndFocus(agencyPage, `${vp.name} /app/projects/:id`);

        const disabledHandover = agencyPage.locator(
          'button:has-text("Record Handover")',
        );
        assert.equal(await disabledHandover.isDisabled(), true);

        // 3. Agency submits v1 & generates v1 review link
        const v1Url = `https://v1-${vp.name}-${runTag}.example.com`;
        const v1Notes = `Initial v1 build (${vp.name})`;
        await agencyPage.fill("#version-preview-url", v1Url);
        await agencyPage.fill("#version-release-notes", v1Notes);
        await agencyPage.click('button:has-text("Submit Version v1")');
        await agencyPage.waitForSelector(
          'span.cf-badge-in_review:has-text("In Review")',
        );

        await agencyPage.fill("#link-label", `Client Lead v1 (${vp.name})`);
        await agencyPage.click('button:has-text("Create Review Link (v1)")');
        await agencyPage.waitForSelector(".cf-code-box");
        const v1ReviewUrl = (
          await agencyPage.locator(".cf-code-box").innerText()
        ).trim();
        assert.ok(v1ReviewUrl.startsWith(`${BASE_URL}/review/`));

        // 4. Client opens v1 link (no agency cookie) and requests changes
        assert.equal(
          (await clientContext.cookies()).length,
          0,
          `${vp.name}: client context must have no agency session cookie`,
        );
        await clientPage.goto(v1ReviewUrl, { waitUntil: "networkidle" });
        assert.equal(
          (await clientContext.cookies()).length,
          0,
          `${vp.name}: client portal must not set agency cookies`,
        );
        await checkNoHorizontalOverflow(clientPage, `${vp.name} /review/:v1`);
        await checkKeyboardAndFocus(clientPage, `${vp.name} /review/:v1`);

        const v1Feedback = `Please improve hero contrast on ${vp.name}.`;
        await clientPage.fill("#reviewer-name", "Jordan Client");
        await clientPage.fill("#review-comment", v1Feedback);
        await clientPage.click('button:has-text("Request Changes")');
        await clientPage.waitForSelector(
          'span.cf-badge-changes_requested:has-text("Changes Requested")',
        );
        await clientPage.waitForSelector("text=Review Status (Read-Only)");

        // 5. Agency sees decision and submits v2 with a new review link
        await agencyPage.reload({ waitUntil: "networkidle" });
        await agencyPage.waitForSelector(
          'span.cf-badge-changes_requested:has-text("Changes Requested")',
        );
        const agencyBodyAfterV1 = await agencyPage.locator("body").innerText();
        assert.ok(
          agencyBodyAfterV1.includes(v1Feedback),
          `${vp.name}: agency timeline must show v1 feedback`,
        );

        const v2Url = `https://v2-${vp.name}-${runTag}.example.com`;
        const v2Notes = `Updated v2 contrast (${vp.name})`;
        await agencyPage.fill("#version-preview-url", v2Url);
        await agencyPage.fill("#version-release-notes", v2Notes);
        await agencyPage.click('button:has-text("Submit Version v2")');
        await agencyPage.waitForSelector(
          'span.cf-badge-in_review:has-text("In Review")',
        );

        await agencyPage.fill("#link-label", `Client Lead v2 (${vp.name})`);
        await agencyPage.click('button:has-text("Create Review Link (v2)")');
        await agencyPage.waitForSelector(".cf-code-box");
        const v2ReviewUrl = (
          await agencyPage.locator(".cf-code-box").innerText()
        ).trim();
        assert.ok(v2ReviewUrl.startsWith(`${BASE_URL}/review/`));
        assert.notEqual(v2ReviewUrl, v1ReviewUrl);

        // 6. Client approves v2 through the portal
        await clientPage.goto(v2ReviewUrl, { waitUntil: "networkidle" });
        await checkNoHorizontalOverflow(clientPage, `${vp.name} /review/:v2`);

        const v2TimelineText = await clientPage
          .locator('aside[aria-labelledby="timeline-heading"]')
          .innerText();
        assert.ok(
          v2TimelineText.includes(v1Feedback),
          `${vp.name}: v2 timeline must preserve v1 feedback`,
        );
        assert.ok(
          v2TimelineText.includes("Changes Requested"),
          `${vp.name}: v2 timeline must preserve v1 decision`,
        );

        await clientPage.fill("#reviewer-name", "Jordan Client");
        await clientPage.fill("#review-comment", "Looks great, approved.");
        await clientPage.click('button:has-text("Approve Version v2")');
        await clientPage.waitForSelector(
          'span.cf-badge-approved:has-text("Approved")',
        );
        await clientPage.waitForSelector("text=Review Status (Read-Only)");

        // Confirm original v1 link is read-only and exposes NO v2 preview details
        await clientPage.goto(v1ReviewUrl, { waitUntil: "networkidle" });
        await clientPage.waitForSelector("text=Review Status (Read-Only)");
        const v1Html = await clientPage.content();
        const v1Text = await clientPage.locator("body").innerText();
        assert.ok(
          !v1Html.includes(v2Url) && !v1Text.includes(v2Url),
          `${vp.name}: v1 link must not expose v2 previewUrl`,
        );
        assert.ok(
          !v1Html.includes(v2Notes) && !v1Text.includes(v2Notes),
          `${vp.name}: v1 link must not expose v2 releaseNotes`,
        );

        // 7. Agency records handover against approved v2
        await agencyPage.reload({ waitUntil: "networkidle" });
        await agencyPage.waitForSelector(
          'span.cf-badge-approved:has-text("Approved")',
        );
        await Promise.all([
          agencyPage.waitForURL(/\/app\/projects\/[0-9a-f-]+\/handover$/),
          agencyPage.click('a:has-text("Record Handover")'),
        ]);
        await agencyPage.waitForLoadState("networkidle");
        await checkNoHorizontalOverflow(
          agencyPage,
          `${vp.name} /app/projects/:id/handover`,
        );
        await checkKeyboardAndFocus(
          agencyPage,
          `${vp.name} /app/projects/:id/handover`,
        );

        await agencyPage.fill("#handover-recipient-name", "Jordan Client");
        await agencyPage.fill(
          "#handover-recipient-email",
          `jordan-${vp.name}@synthetic.example`,
        );
        await agencyPage.check("#handover-creds-confirmed");
        const checklistBoxes = agencyPage.locator(
          'h3:has-text("Handover Checklist") ~ div input[type="checkbox"]',
        );
        const boxCount = await checklistBoxes.count();
        for (let i = 0; i < boxCount; i++) {
          await checklistBoxes.nth(i).check();
        }
        await agencyPage.fill("#artifact-label-0", "GitHub Repository");
        await agencyPage.fill(
          "#artifact-url-0",
          `https://github.com/acme/synthetic-${vp.name}`,
        );
        await agencyPage.click('button:has-text("Complete Handover")');
        await agencyPage.waitForSelector(
          'span.cf-badge-handed_over:has-text("Handed Over")',
        );
        await agencyPage.waitForSelector("text=Recorded Handover Summary");

        // Confirm Handed Over status and recorded summary persist after reload
        await agencyPage.reload({ waitUntil: "networkidle" });
        await agencyPage.waitForSelector(
          'span.cf-badge-handed_over:has-text("Handed Over")',
        );
        await agencyPage.waitForSelector("text=Recorded Handover Summary");
        const reloadedHandoverText = await agencyPage
          .locator("body")
          .innerText();
        assert.ok(
          reloadedHandoverText.includes("Jordan Client") &&
            reloadedHandoverText.includes("Version v2") &&
            reloadedHandoverText.includes("GitHub Repository"),
          `${vp.name}: handover summary must persist after reload`,
        );

        // 8. Check valid v2 client link shows only documented handover summary, and v1 link cannot see it
        await clientPage.goto(v2ReviewUrl, { waitUntil: "networkidle" });
        await clientPage.waitForSelector(
          'span.cf-badge-handed_over:has-text("Handed Over")',
        );
        await clientPage.waitForSelector("text=Final Handover Summary");
        const v2HandoverCard = await clientPage
          .locator('div[aria-labelledby="handover-summary-heading"]')
          .innerText();
        assert.ok(
          v2HandoverCard.includes("Handed over to Jordan Client on"),
          `${vp.name}: v2 link must show documented handover summary`,
        );
        const v2FullText = await clientPage.locator("body").innerText();
        assert.ok(
          !v2FullText.includes(`jordan-${vp.name}@synthetic.example`),
          `${vp.name}: v2 client link must not expose agency-only recipientEmail`,
        );

        await clientPage.goto(v1ReviewUrl, { waitUntil: "networkidle" });
        const v1HandoverCount = await clientPage
          .locator("#handover-summary-heading")
          .count();
        assert.equal(
          v1HandoverCount,
          0,
          `${vp.name}: v1 link must NOT see Final Handover Summary`,
        );
        const v1AfterHandoverHtml = await clientPage.content();
        assert.ok(
          !v1AfterHandoverHtml.includes(v2Url) &&
            !v1AfterHandoverHtml.includes(v2Notes),
          `${vp.name}: v1 link must still not expose v2 preview details after handover`,
        );

        console.log(
          `[E2E] PASS ${vp.name} (${vp.width}x${vp.height}): full lifecycle, isolation, keyboard/focus, and zero overflow verified.`,
        );
      } finally {
        await agencyContext.close();
        await clientContext.close();
      }
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    await stopOwnedServer(serverProc);
    if (createdUserIds.length > 0) {
      const projects = await prisma.project.findMany({
        where: { ownerId: { in: createdUserIds } },
        select: { id: true },
      });
      const projectIds = projects.map((p) => p.id);
      if (projectIds.length > 0) {
        await prisma.auditEvent.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await prisma.handoverRecord.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await prisma.reviewDecision.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await prisma.reviewLink.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await prisma.project.updateMany({
          where: { id: { in: projectIds } },
          data: { activeVersionId: null, approvedVersionId: null },
        });
        await prisma.websiteVersion.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await prisma.project.deleteMany({
          where: { id: { in: projectIds } },
        });
      }
      await prisma.agencySession.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.agencyUser.deleteMany({
        where: { id: { in: createdUserIds } },
      });

      if (createdBucketKeys.length > 0) {
        await prisma.loginRateLimitAttempt.deleteMany({
          where: { bucketKey: { in: createdBucketKeys } },
        });
        await prisma.loginRateLimitBucket.deleteMany({
          where: { key: { in: createdBucketKeys } },
        });
      }

      const remainingUsers = await prisma.agencyUser.count({
        where: { id: { in: createdUserIds } },
      });
      const remainingProjects =
        projectIds.length > 0
          ? await prisma.project.count({ where: { id: { in: projectIds } } })
          : 0;
      const remainingBuckets =
        createdBucketKeys.length > 0
          ? await prisma.loginRateLimitBucket.count({
              where: { key: { in: createdBucketKeys } },
            })
          : 0;
      console.log(
        `[E2E] Cleanup verified: remainingUsers=${remainingUsers}, remainingProjects=${remainingProjects}, remainingBuckets=${remainingBuckets}`,
      );
    }
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
