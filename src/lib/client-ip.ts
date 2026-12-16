import { isIP } from "node:net";

/**
 * Trusted client-IP resolution.
 *
 * Whether a forwarding header can be believed depends ENTIRELY on the infrastructure in front of the
 * app, so the source is an explicit setting (IP_SOURCE) and the safe default is to trust nothing:
 *
 *  vercel           Vercel overwrites x-forwarded-for, so its first value is the real client.
 *                   (Default when the VERCEL env var is present.)
 *  cloudflare       Use CF-Connecting-IP. ONLY safe if the origin accepts traffic from Cloudflare
 *                   alone; otherwise anyone can send a forged header.
 *  forwarded-hops   For proxies that APPEND to x-forwarded-for (AWS ALB, nginx $proxy_add_x_forwarded_for,
 *                   most load balancers). Takes the Nth entry from the RIGHT, N = TRUSTED_PROXY_HOPS
 *                   (the number of proxies you operate in front of the app). Everything to the left of it
 *                   can be forged by the client and is ignored.
 *  unsafe-xff-first Trusts the leftmost x-forwarded-for value. Spoofable. Only for local tests.
 *  none             Ignore all forwarding headers (default elsewhere). The IP is "unknown"; per-IP limits
 *                   are switched off and per-account / per-email limits still apply.
 */
export type IpSource =
  | "vercel"
  | "cloudflare"
  | "forwarded-hops"
  | "unsafe-xff-first"
  | "none";

export const IP_UNKNOWN = "unknown";

export type IpConfig = { source: IpSource; hops: number; error?: string };

const SOURCES: IpSource[] = ["vercel", "cloudflare", "forwarded-hops", "unsafe-xff-first", "none"];

export function resolveIpConfig(
  env: Record<string, string | undefined> = process.env
): IpConfig {
  const raw = (env.IP_SOURCE || "").trim().toLowerCase();
  if (!raw) return { source: env.VERCEL ? "vercel" : "none", hops: 0 };
  if (!SOURCES.includes(raw as IpSource)) {
    return { source: "none", hops: 0, error: `Unknown IP_SOURCE "${raw}" (use: ${SOURCES.join(", ")})` };
  }
  if (raw === "forwarded-hops") {
    const hops = Number(env.TRUSTED_PROXY_HOPS);
    if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
      return { source: "none", hops: 0, error: "IP_SOURCE=forwarded-hops needs TRUSTED_PROXY_HOPS between 1 and 10" };
    }
    return { source: "forwarded-hops", hops };
  }
  return { source: raw as IpSource, hops: 0 };
}

/** Validates an address and normalises it so equivalent spellings share one rate-limit bucket. */
export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null;
  let v = value.trim();
  // "1.2.3.4:5678" and "[2001:db8::1]:443" (some gateways append the port)
  const v4port = v.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (v4port) v = v4port[1];
  const v6port = v.match(/^\[([0-9a-fA-F:.]+)\](?::\d+)?$/);
  if (v6port) v = v6port[1];
  v = v.split("%")[0]; // zone id
  const kind = isIP(v);
  if (kind === 4) return v;
  if (kind === 6) return ipv6Bucket(v);
  return null;
}

// IPv6: one customer typically owns a whole /64, so bucket by /64 (otherwise rotating
// addresses inside it would bypass per-IP limits). IPv4-mapped addresses become plain IPv4.
function ipv6Bucket(ip: string): string {
  const addr = ip.toLowerCase();
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  const [head, tail] = addr.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map((x) => x.padStart(4, "0")).join(":") + "::/64";
}

const xffList = (headers: Headers) =>
  (headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);

let warnedUnknown = false;

/** The trusted client IP, or "unknown" when it cannot be determined safely. */
export function clientIpFromHeaders(
  headers: Headers,
  config: IpConfig = resolveIpConfig()
): string {
  let candidate: string | null | undefined;
  switch (config.source) {
    case "vercel":
      candidate = xffList(headers)[0] ?? headers.get("x-real-ip");
      break;
    case "cloudflare":
      candidate = headers.get("cf-connecting-ip");
      break;
    case "forwarded-hops": {
      const list = xffList(headers);
      candidate = list.length >= config.hops ? list[list.length - config.hops] : null;
      break;
    }
    case "unsafe-xff-first":
      candidate = xffList(headers)[0] ?? headers.get("x-real-ip");
      break;
    default:
      candidate = null;
  }
  const ip = normalizeIp(candidate);
  if (!ip && process.env.NODE_ENV === "production" && !warnedUnknown) {
    warnedUnknown = true;
    console.warn(
      `[client-ip] could not determine the client IP (IP_SOURCE=${config.source}${config.error ? `; ${config.error}` : ""}). Per-IP rate limits are disabled. See docs/OPERATIONS.md.`
    );
  }
  return ip ?? IP_UNKNOWN;
}

/** Problems with the current setup, for the diagnostics endpoint and `npm run check:env`. */
export function ipConfigWarnings(
  config: IpConfig,
  headers: Headers | null,
  env: Record<string, string | undefined> = process.env
): string[] {
  const w: string[] = [];
  const prod = env.NODE_ENV === "production";
  if (config.error) w.push(config.error);
  if (config.source === "unsafe-xff-first") w.push(prod ? "CRITICAL: IP_SOURCE=unsafe-xff-first in production; clients can forge their IP and bypass per-IP limits" : "IP_SOURCE=unsafe-xff-first is for local testing only");
  if (config.source === "none" && prod) w.push("IP_SOURCE is not set: per-IP rate limits are disabled (per-account and per-email limits still apply). Set it for your host, see docs/OPERATIONS.md");
  if (config.source === "vercel" && !env.VERCEL && env.IP_SOURCE) w.push("IP_SOURCE=vercel but this does not look like Vercel (no VERCEL env var). Behind another proxy x-forwarded-for may be forgeable");
  if (headers) {
    if (config.source === "cloudflare" && !headers.get("cf-connecting-ip")) w.push("IP_SOURCE=cloudflare but this request has no CF-Connecting-IP: it did not come through Cloudflare (origin reachable directly?)");
    if (config.source === "forwarded-hops" && xffList(headers).length < config.hops) w.push(`TRUSTED_PROXY_HOPS=${config.hops} but x-forwarded-for has only ${xffList(headers).length} entr${xffList(headers).length === 1 ? "y" : "ies"}`);
    if (config.source === "vercel" && xffList(headers).length > 1) w.push("x-forwarded-for has several entries on 'vercel': a proxy sits in front of Vercel, so the first value may be forgeable. Re-check your setup");
  }
  return w;
}
