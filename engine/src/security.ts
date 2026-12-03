import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import dns from "node:dns";
import net from "node:net";
import path from "node:path";

const PERMANENTLY_BLOCKED_DOMAINS = [
  "metadata.google.internal",
  "metadata.goog",
] as const;

const LOOPBACK_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

export class SecurityValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecurityValidationError";
  }
}

export interface ValidateUrlOptions {
  allowPrivate?: boolean;
  lookupFn?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

function normalizeHost(hostname: string): string {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (lower.startsWith("[") && lower.endsWith("]")) {
    return lower.slice(1, -1);
  }
  return lower;
}

function isBlockedMetadataDomain(host: string): boolean {
  return PERMANENTLY_BLOCKED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function expandIpv6(rawIp: string): number[] | null {
  const noZone = normalizeHost(rawIp).split("%")[0];
  if (net.isIPv6(noZone) === false) {
    return null;
  }

  let working = noZone;
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const ipv4Part = working.slice(lastColon + 1);
    if (!net.isIPv4(ipv4Part)) {
      return null;
    }
    const n = ipv4ToInt(ipv4Part);
    const hi = ((n >>> 16) & 0xffff).toString(16);
    const lo = (n & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dblIdx = working.indexOf("::");
  let head: string[] = [];
  let tail: string[] = [];
  if (dblIdx !== -1) {
    const left = working.slice(0, dblIdx);
    const right = working.slice(dblIdx + 2);
    head = left ? left.split(":") : [];
    tail = right ? right.split(":") : [];
    const missing = 8 - (head.length + tail.length);
    if (missing < 1) {
      return null;
    }
    const zeros = new Array<string>(missing).fill("0");
    const full = [...head, ...zeros, ...tail];
    return full.map((h) => Number.parseInt(h, 16));
  }

  const parts = working.split(":");
  if (parts.length !== 8) {
    return null;
  }
  return parts.map((h) => Number.parseInt(h, 16));
}

function extractEmbeddedIpv4s(hextets: readonly number[]): string[] {
  const out: string[] = [];
  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;

  // IPv4-mapped (::ffff:0:0/96)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    out.push(hextetsToIpv4(h6, h7));
  }
  // IPv4-compatible (::/96, excluding :: and ::1)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && (h6 !== 0 || h7 > 1)) {
    out.push(hextetsToIpv4(h6, h7));
  }
  // IPv4-translated (::ffff:0:0:0/96)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    out.push(hextetsToIpv4(h6, h7));
  }
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (h0 === 0x0064 && h1 === 0xff9b && ((h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) || h2 === 0x0001)) {
    out.push(hextetsToIpv4(h6, h7));
  }
  // 6to4 (2002::/16)
  if (h0 === 0x2002) {
    out.push(hextetsToIpv4(h1, h2));
  }
  // Teredo (2001:0000::/32)
  if (h0 === 0x2001 && h1 === 0x0000) {
    out.push(hextetsToIpv4(h6 ^ 0xffff, h7 ^ 0xffff));
  }
  return out;
}

function isMetadataIpv4(ip: string): boolean {
  return ip === "169.254.169.254" || ip === "100.100.100.200";
}

export function isMetadataIp(ip: string): boolean {
  const normalized = normalizeHost(ip).split("%")[0];
  if (net.isIPv4(normalized)) {
    return isMetadataIpv4(normalized);
  }
  const hextets = expandIpv6(normalized);
  if (!hextets) {
    return false;
  }
  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
  // AWS IMDSv2 IPv6 (fd00:ec2::254)
  if (h0 === 0xfd00 && h1 === 0x0ec2 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0 && h7 === 0x0254) {
    return true;
  }
  // Link-local metadata mirror (fe80::a9fe:a9fe)
  if (h0 === 0xfe80 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0xa9fe && h7 === 0xa9fe) {
    return true;
  }
  return extractEmbeddedIpv4s(hextets).some((embedded) => isMetadataIpv4(embedded));
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = normalizeHost(rawIp).split("%")[0];
  const ipType = net.isIP(ip);
  if (ipType === 0) {
    return false;
  }

  if (ipType === 4) {
    const n = ipv4ToInt(ip);
    const inCidr = (base: string, maskBits: number): boolean => {
      const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    };
    return (
      inCidr("0.0.0.0", 8) ||
      inCidr("10.0.0.0", 8) ||
      inCidr("100.64.0.0", 10) ||
      inCidr("127.0.0.0", 8) ||
      inCidr("169.254.0.0", 16) ||
      inCidr("172.16.0.0", 12) ||
      inCidr("192.0.0.0", 24) ||
      inCidr("192.168.0.0", 16) ||
      inCidr("198.18.0.0", 15) ||
      inCidr("224.0.0.0", 4) ||
      inCidr("240.0.0.0", 4)
    );
  }

  const hextets = expandIpv6(ip);
  if (!hextets) {
    return true;
  }
  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
  // Unspecified :: and loopback ::1
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0 && (h7 === 0 || h7 === 1)) {
    return true;
  }
  // ULA fc00::/7, Link-local fe80::/10, Site-local fec0::/10, Multicast ff00::/8
  if ((h0 & 0xfe00) === 0xfc00) return true;
  if ((h0 & 0xffc0) === 0xfe80) return true;
  if ((h0 & 0xffc0) === 0xfec0) return true;
  if ((h0 & 0xff00) === 0xff00) return true;
  // Discard-only 100::/64 and Benchmarking 2001:2::/48
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0) return true;

  if (extractEmbeddedIpv4s(hextets).some((embedded) => isPrivateOrReservedIp(embedded))) {
    return true;
  }
  return false;
}

export async function validateOutboundUrl(
  rawUrl: string,
  options: ValidateUrlOptions = {},
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SecurityValidationError(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SecurityValidationError(`Blocked URL scheme '${parsed.protocol}': only http/https allowed`);
  }

  if (parsed.username || parsed.password) {
    throw new SecurityValidationError("Blocked URL containing userinfo credentials");
  }

  const host = normalizeHost(parsed.hostname);
  if (!host) {
    throw new SecurityValidationError("Blocked URL with empty hostname");
  }

  if (isBlockedMetadataDomain(host) || isMetadataIp(host)) {
    throw new SecurityValidationError(`Blocked cloud metadata target: ${host}`);
  }

  if (!options.allowPrivate) {
    if (LOOPBACK_HOSTNAMES.has(host) || host.endsWith(".local") || host.endsWith(".internal")) {
      throw new SecurityValidationError(`Blocked local/internal hostname: ${host}`);
    }
    if (net.isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
      throw new SecurityValidationError(`Blocked private/reserved IP target: ${host}`);
    }
  }

  if (net.isIP(host) === 0 && options.lookupFn) {
    const records = await options.lookupFn(host);
    for (const rec of records) {
      if (isMetadataIp(rec.address)) {
        throw new SecurityValidationError(`Blocked DNS resolution to metadata IP: ${rec.address}`);
      }
      if (!options.allowPrivate && isPrivateOrReservedIp(rec.address)) {
        throw new SecurityValidationError(`Blocked DNS resolution to private/reserved IP: ${rec.address}`);
      }
    }
  }

  return parsed.toString();
}

export async function defaultDnsLookup(hostname: string): Promise<Array<{ address: string; family: number }>> {
  return dns.promises.lookup(hostname, { all: true });
}

export function wrapUntrustedWebData(sourceUrl: string, payload: string): string {
  const safeSource = sourceUrl.replace(/[\r\n"<>]/g, "");
  const escaped = payload.replace(
    /<\s*\/?\s*untrusted-web-data\b(?:[^>"']|"[^"]*"|'[^']*')*>?/gi,
    (match) => match.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  );
  return `<untrusted-web-data source="${safeSource}">\n${escaped}\n</untrusted-web-data>`;
}

export function redactSecrets(text: string): string {
  return text
    .replace(/((?:Bearer|Basic|Token)\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]")
    .replace(/((?:X-Api-Key|X-Subscription-Token|Proxy-Authorization)\s*:\s*)(?:(?:Bearer|Basic|Token)\s+)?([^\s\r\n,;]+)/gi, "$1[REDACTED]")
    .replace(/((?:Cookie|Set-Cookie)\s*:\s*)([^\r\n]+)/gi, "$1[REDACTED]")
    .replace(/\b(tvly|fc|sk|ghp|gho|ghs|ghu|github_pat|glpat|pplx|xai|exa|bsky|AIza)[-_]?[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_TOKEN]")
    .replace(
      /("[A-Za-z0-9_-]*(?:api_?key|access_?token|auth_?token|token|secret|password)"\s*:\s*")([^"]+)(")/gi,
      "$1[REDACTED]$3",
    )
    .replace(
      /([A-Z0-9_]*(?:API_KEY|APIKEY|ACCESS_TOKEN|AUTH_TOKEN|TOKEN|SECRET|PASSWORD)\s*=\s*)([^\s"'&)]+)/gi,
      "$1[REDACTED]",
    );
}

export function ensureSecureDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  chmodSync(dirPath, 0o700);
}

export function writeSecureFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  ensureSecureDir(dir);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  writeFileSync(tmpPath, content, { encoding: "utf-8", mode: 0o600 });
  chmodSync(tmpPath, 0o600);
  renameSync(tmpPath, filePath);
  chmodSync(filePath, 0o600);
}
