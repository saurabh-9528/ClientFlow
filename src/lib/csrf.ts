export function verifySameOrigin(request: Request): boolean {
  const hostHeader =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");

  const origin = request.headers.get("origin");
  if (origin) {
    if (!hostHeader) return false;
    try {
      const parsedOrigin = new URL(origin);
      return parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase();
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    if (!hostHeader) return false;
    try {
      const parsedReferer = new URL(referer);
      return parsedReferer.host.toLowerCase() === hostHeader.toLowerCase();
    } catch {
      return false;
    }
  }

  return true;
}
