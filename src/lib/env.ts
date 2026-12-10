export class AppBaseUrlConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppBaseUrlConfigError";
  }
}

export function isHostedRuntime(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const vercel = env.VERCEL?.trim().toLowerCase();
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  return (
    vercel === "1" ||
    vercel === "true" ||
    vercelEnv === "production" ||
    vercelEnv === "preview"
  );
}

export function resolveAppBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const hosted = isHostedRuntime(env);
  const configured = env.APP_BASE_URL?.trim() ?? "";

  if (hosted && configured.length === 0) {
    throw new AppBaseUrlConfigError(
      "APP_BASE_URL is required in hosted environments.",
    );
  }

  const rawUrl = configured.length > 0 ? configured : "http://localhost:3000";

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppBaseUrlConfigError("APP_BASE_URL must be a valid URL.");
  }

  if (parsed.username || parsed.password) {
    throw new AppBaseUrlConfigError(
      "APP_BASE_URL must not contain embedded credentials.",
    );
  }

  if (hosted) {
    if (parsed.protocol !== "https:") {
      throw new AppBaseUrlConfigError(
        "APP_BASE_URL must use https:// in hosted environments.",
      );
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppBaseUrlConfigError(
      "APP_BASE_URL must use http:// or https://.",
    );
  }

  return parsed.origin;
}
