/**
 * Only allow same-site relative redirects (prevents open-redirect attacks via ?callbackUrl=).
 */
export function safeCallbackUrl(url: string | null | undefined, fallback = "/") {
  if (!url) return fallback;
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\")) {
    return fallback;
  }
  return url;
}
