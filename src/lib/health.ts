import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";

export const DEFAULT_HEALTH_TIMEOUT_MS = 3000;

export class HealthCheckTimeoutError extends Error {
  constructor() {
    super("Health check timed out.");
    this.name = "HealthCheckTimeoutError";
  }
}

export async function checkDatabaseHealth(options: {
  db?: PrismaClient;
  timeoutMs?: number;
} = {}): Promise<{ ok: true } | { ok: false; reason: "timeout" | "error" }> {
  const db = options.db ?? defaultPrisma;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const probePromise = db.$queryRaw`SELECT 1`;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new HealthCheckTimeoutError());
      }, timeoutMs);
    });

    await Promise.race([probePromise, timeoutPromise]);
    return { ok: true };
  } catch (err) {
    if (err instanceof HealthCheckTimeoutError) {
      return { ok: false, reason: "timeout" };
    }
    return { ok: false, reason: "error" };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
