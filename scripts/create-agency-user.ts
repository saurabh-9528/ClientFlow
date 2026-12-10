import "dotenv/config";
import readline from "node:readline";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import {
  DuplicateAgencyUserError,
  MIN_AGENCY_PASSWORD_LENGTH,
  provisionAgencyUser,
} from "../src/lib/agency-provisioning";

function createCliPrisma(): { prisma: PrismaClient; pool: Pool } {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set.");
  }
  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  return { prisma: new PrismaClient({ adapter }), pool };
}

function promptLine(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function promptMasked(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      reject(
        new Error(
          "Masked password input requires an interactive TTY terminal.",
        ),
      );
      return;
    }

    stdout.write(question);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let value = "";

    const cleanup = () => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };

    const onData = (chunk: Buffer) => {
      const str = chunk.toString("utf8");
      for (const ch of str) {
        if (ch === "\r" || ch === "\n") {
          stdout.write("\n");
          cleanup();
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdout.write("\n");
          cleanup();
          reject(new Error("Aborted by user."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }
        value += ch;
        stdout.write("*");
      }
    };

    stdin.on("data", onData);
  });
}

async function main(): Promise<void> {
  if (process.argv.length > 2) {
    console.error(
      "Error: Do not pass email or password via CLI arguments. Run without arguments for interactive masked input.",
    );
    process.exit(1);
  }

  const email = await promptLine("Agency email: ");
  const name = await promptLine("Display name: ");
  const password = await promptMasked(
    `Password (min ${MIN_AGENCY_PASSWORD_LENGTH} chars): `,
  );
  const confirm = await promptMasked("Confirm password: ");

  if (password !== confirm) {
    console.error("Error: Passwords do not match.");
    process.exit(1);
  }

  const { prisma, pool } = createCliPrisma();
  try {
    const created = await provisionAgencyUser({ email, name, password }, prisma);
    console.log(
      JSON.stringify(
        {
          created: {
            id: created.id,
            email: created.email,
            name: created.name,
            createdAt: created.createdAt.toISOString(),
          },
        },
        null,
        2,
      ),
    );
  } catch (err) {
    if (err instanceof DuplicateAgencyUserError) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
    const message = err instanceof Error ? err.message : "Provisioning failed.";
    console.error(`Error: ${message}`);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : "Unexpected CLI error.";
  console.error(`Error: ${message}`);
  process.exit(1);
});
