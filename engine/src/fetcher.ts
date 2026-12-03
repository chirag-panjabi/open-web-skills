import { createHash } from "node:crypto";
import type { spawnSync } from "node:child_process";
import { extractWithDefuddle, hasMatchingSelector, htmlToMarkdown, slicePassages } from "./html.ts";
import type { RankedPassage } from "./html.ts";
import { loadDomainQuirks, resolveQuirkForUrl } from "./quirks.ts";
import type { DomainQuirkRecipe, ResolvedDomainQuirk } from "./quirks.ts";
import {
  defaultDnsLookup,
  redactSecrets,
  SecurityValidationError,
  validateOutboundUrl,
  wrapUntrustedWebData,
} from "./security.ts";
import type { ValidateUrlOptions } from "./security.ts";
import type { SourceStatus } from "./source-status.ts";
import type { ResponseCache } from "./state-store.ts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SafeFetchOptions {
  allowPrivate?: boolean;
  lookupFn?: ValidateUrlOptions["lookupFn"];
  fetchFn?: FetchLike;
  spawnFn?: typeof spawnSync;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  cache?: ResponseCache;
  maxAgeHours?: number;
  noCache?: boolean;
  wrapUntrusted?: boolean;
  quirks?: readonly DomainQuirkRecipe[];
  disableQuirks?: boolean;
  useQuirkEndpoints?: boolean;
  useDefuddle?: boolean;
  query?: string;
  spans?: boolean;
}

export interface SpaInspection {
  isSpaShell: boolean;
  isChallengePage: boolean;
  reasons: string[];
  readableChars: number;
}

export interface SafeFetchResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  redirectChain: string[];
  httpStatus: number | null;
  sourceStatus: SourceStatus;
  contentType: string;
  fromCache: boolean;
  retryAfterMs: number | null;
  body: string;
  text: string;
  wrappedText?: string;
  extractor?: "defuddle" | "html-markdown" | "raw";
  tier0EndpointUsed?: string;
  passages?: RankedPassage[];
  sha256: string;
  jsonLd: unknown[];
  spa: SpaInspection;
  quirk: ResolvedDomainQuirk | null;
  error?: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_RETRY_AFTER_MS = 300_000;

export function parseRetryAfterMs(headerVal: string | null, nowMs: number = Date.now()): number | null {
  if (!headerVal) {
    return null;
  }
  const trimmed = headerVal.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return Math.min(Math.max(0, secs * 1000), MAX_RETRY_AFTER_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - nowMs), MAX_RETRY_AFTER_MS);
  }
  return null;
}

export function mapHttpStatusToSourceStatus(httpStatus: number): SourceStatus {
  if (httpStatus >= 200 && httpStatus < 300) return "ok";
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 434) return "auth-failed";
  if (httpStatus === 402) return "payment-required";
  if (httpStatus === 429) return "rate-limited";
  if (httpStatus === 408 || httpStatus === 504) return "timeout";
  if (httpStatus >= 500) return "unreachable";
  if (httpStatus === 404 || httpStatus === 410) return "no-results";
  return "error";
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const regex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      out.push(JSON.parse(raw));
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return out;
}

export function detectSpaShell(html: string, contentType: string = "text/html"): SpaInspection {
  const lowerCt = contentType.toLowerCase();
  if (!lowerCt.includes("html") && !/<html\b|<body\b|<div\b/i.test(html)) {
    return {
      isSpaShell: false,
      isChallengePage: false,
      reasons: [],
      readableChars: html.trim().length,
    };
  }

  const text = stripHtmlToText(html);
  const readableChars = text.length;
  const reasons: string[] = [];

  const isChallengePage =
    /<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(html) ||
    /cf-browser-verification|Checking your browser before accessing/i.test(html);
  if (isChallengePage) {
    reasons.push("interstitial-challenge");
  }

  if (readableChars < 500) {
    reasons.push("body-under-500-chars");
  }
  if (/<noscript\b[^>]*>[\s\S]*?javascript/i.test(html)) {
    reasons.push("noscript-js-warning");
  }
  if (/<div\s+id=["'](?:root|app)["'][^>]*>\s*<\/div>/i.test(html) && readableChars < 500) {
    reasons.push("empty-spa-root");
  }
  if (/(?:__NEXT_DATA__|data-reactroot|ng-app)/i.test(html) && readableChars < 500) {
    reasons.push("spa-hydration-marker-sparse-prose");
  }

  return {
    isSpaShell: reasons.some((r) => r !== "interstitial-challenge") && readableChars < 500,
    isChallengePage,
    reasons,
    readableChars,
  };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength.trim())) {
    const declared = Number.parseInt(contentLength.trim(), 10);
    if (declared > maxBytes) {
      throw new Error(`Response exceeded maxBytes limit (${declared} > ${maxBytes})`);
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf-8") > maxBytes) {
      throw new Error(`Response exceeded maxBytes limit (> ${maxBytes})`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`Response exceeded maxBytes limit (> ${maxBytes})`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks).toString("utf-8");
}

function isSensitiveHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === "authorization" ||
    lower === "proxy-authorization" ||
    lower === "cookie" ||
    lower === "x-api-key" ||
    lower === "x-auth-token"
  );
}

function stripSensitiveCrossOriginHeaders(headers: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!isSensitiveHeader(k)) {
      clean[k] = v;
    }
  }
  return clean;
}

async function fetchSingleCandidate(
  originalUrl: string,
  candidateUrl: string,
  quirk: ResolvedDomainQuirk | null,
  options: SafeFetchOptions,
  tier0EndpointUsed?: string,
): Promise<SafeFetchResult> {
  const allowPrivate = options.allowPrivate ?? false;
  const lookupFn = options.lookupFn ?? defaultDnsLookup;
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;

  const validatedCandidate = await validateOutboundUrl(candidateUrl, { allowPrivate, lookupFn });

  const redirectChain: string[] =
    validatedCandidate === originalUrl ? [originalUrl] : [originalUrl, validatedCandidate];
  const visited = new Set<string>([validatedCandidate]);
  let currentUrl = validatedCandidate;
  let currentHeaders: Record<string, string> = {
    "User-Agent": "open-web-skills/0.1 (ssrf-safe-fetch)",
    ...(quirk?.headers ?? {}),
    ...(options.headers ?? {}),
  };
  if (new URL(validatedCandidate).origin !== new URL(originalUrl).origin) {
    currentHeaders = stripSensitiveCrossOriginHeaders(currentHeaders);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Fetch timed out after ${timeoutMs}ms`)), timeoutMs);

  try {
    for (let hops = 0; hops <= maxRedirects; hops++) {
      const response = await fetchFn(currentUrl, {
        method: "GET",
        headers: currentHeaders,
        redirect: "manual",
        signal: controller.signal,
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location) {
          return {
            ok: false,
            url: originalUrl,
            finalUrl: currentUrl,
            redirectChain,
            httpStatus: response.status,
            sourceStatus: "unreachable",
            contentType: response.headers.get("content-type") ?? "",
            fromCache: false,
            retryAfterMs: null,
            body: "",
            text: "",
            tier0EndpointUsed,
            sha256: createHash("sha256").update("").digest("hex"),
            jsonLd: [],
            spa: { isSpaShell: false, isChallengePage: false, reasons: [], readableChars: 0 },
            quirk,
            error: `HTTP ${response.status} redirect missing Location header`,
          };
        }
        if (hops >= maxRedirects) {
          return {
            ok: false,
            url: originalUrl,
            finalUrl: currentUrl,
            redirectChain,
            httpStatus: response.status,
            sourceStatus: "unreachable",
            contentType: "",
            fromCache: false,
            retryAfterMs: null,
            body: "",
            text: "",
            tier0EndpointUsed,
            sha256: createHash("sha256").update("").digest("hex"),
            jsonLd: [],
            spa: { isSpaShell: false, isChallengePage: false, reasons: [], readableChars: 0 },
            quirk,
            error: `Exceeded maximum redirects (${maxRedirects})`,
          };
        }

        let resolvedNext: string;
        try {
          resolvedNext = new URL(location, currentUrl).toString();
        } catch {
          return {
            ok: false,
            url: originalUrl,
            finalUrl: currentUrl,
            redirectChain,
            httpStatus: response.status,
            sourceStatus: "unreachable",
            contentType: "",
            fromCache: false,
            retryAfterMs: null,
            body: "",
            text: "",
            tier0EndpointUsed,
            sha256: createHash("sha256").update("").digest("hex"),
            jsonLd: [],
            spa: { isSpaShell: false, isChallengePage: false, reasons: [], readableChars: 0 },
            quirk,
            error: `Invalid redirect Location header`,
          };
        }
        const validatedNext = await validateOutboundUrl(resolvedNext, { allowPrivate, lookupFn });
        if (visited.has(validatedNext)) {
          return {
            ok: false,
            url: originalUrl,
            finalUrl: currentUrl,
            redirectChain,
            httpStatus: response.status,
            sourceStatus: "unreachable",
            contentType: "",
            fromCache: false,
            retryAfterMs: null,
            body: "",
            text: "",
            tier0EndpointUsed,
            sha256: createHash("sha256").update("").digest("hex"),
            jsonLd: [],
            spa: { isSpaShell: false, isChallengePage: false, reasons: [], readableChars: 0 },
            quirk,
            error: `Redirect loop detected to ${validatedNext}`,
          };
        }

        if (new URL(validatedNext).origin !== new URL(currentUrl).origin) {
          currentHeaders = stripSensitiveCrossOriginHeaders(currentHeaders);
        }
        visited.add(validatedNext);
        redirectChain.push(validatedNext);
        currentUrl = validatedNext;
        continue;
      }

      const contentType = response.headers.get("content-type") ?? "text/plain";
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      const body = await readBoundedText(response, maxBytes);
      const isHtml = contentType.toLowerCase().includes("html") || /<html\b|<body\b/i.test(body);
      const jsonLd = isHtml ? extractJsonLd(body) : [];
      const spa = isHtml
        ? detectSpaShell(body, contentType)
        : { isSpaShell: false, isChallengePage: false, reasons: [], readableChars: body.trim().length };

      let text: string;
      let extractor: SafeFetchResult["extractor"] = "raw";
      if (isHtml) {
        const selectorsMatch = hasMatchingSelector(body, quirk?.selectors);
        const allowDefuddle =
          options.useDefuddle !== false &&
          (!options.fetchFn || Boolean(options.spawnFn)) &&
          !selectorsMatch &&
          !spa.isChallengePage;
        const defuddleOut = allowDefuddle
          ? extractWithDefuddle(currentUrl, { spawnFn: options.spawnFn, timeoutMs })
          : null;
        if (defuddleOut) {
          text = defuddleOut;
          extractor = "defuddle";
        } else {
          text = htmlToMarkdown(body, quirk?.selectors, currentUrl);
          extractor = "html-markdown";
        }
      } else {
        text = body.trim();
        extractor = "raw";
      }

      if (!isHtml) {
        spa.readableChars = text.length;
      }

      let sourceStatus = mapHttpStatusToSourceStatus(response.status);
      if (sourceStatus === "ok" && spa.isChallengePage) {
        sourceStatus = "auth-failed";
      }

      const ok = sourceStatus === "ok";
      const sha256 = createHash("sha256").update(text).digest("hex");
      const passages = options.spans && options.query ? slicePassages(text, options.query) : undefined;

      return {
        ok,
        url: originalUrl,
        finalUrl: currentUrl,
        redirectChain,
        httpStatus: response.status,
        sourceStatus,
        contentType,
        fromCache: false,
        retryAfterMs,
        body,
        text,
        wrappedText: options.wrapUntrusted ? wrapUntrustedWebData(currentUrl, text) : undefined,
        extractor,
        tier0EndpointUsed,
        passages,
        sha256,
        jsonLd,
        spa,
        quirk,
      };
    }

    throw new Error(`Exceeded maximum redirects (${maxRedirects})`);
  } catch (err) {
    if (err instanceof SecurityValidationError) {
      throw new SecurityValidationError(redactSecrets(err.message));
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg);
    const isAbort =
      (err instanceof Error && err.name === "AbortError") || /timed out|aborted/i.test(safeMsg);
    return {
      ok: false,
      url: originalUrl,
      finalUrl: currentUrl,
      redirectChain,
      httpStatus: null,
      sourceStatus: isAbort ? "timeout" : "unreachable",
      contentType: "",
      fromCache: false,
      retryAfterMs: null,
      body: "",
      text: "",
      tier0EndpointUsed,
      sha256: createHash("sha256").update("").digest("hex"),
      jsonLd: [],
      spa: { isSpaShell: false, isChallengePage: false, reasons: [], readableChars: 0 },
      quirk,
      error: safeMsg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const allowPrivate = options.allowPrivate ?? false;
  const lookupFn = options.lookupFn ?? defaultDnsLookup;
  const validatedStart = await validateOutboundUrl(rawUrl, { allowPrivate, lookupFn });

  const recipes = options.disableQuirks ? [] : (options.quirks ?? loadDomainQuirks());
  let quirk: ResolvedDomainQuirk | null = null;
  if (recipes.length > 0) {
    quirk = await resolveQuirkForUrl(validatedStart, recipes, { allowPrivate, lookupFn });
  }

  const useTier0 = !options.disableQuirks && options.useQuirkEndpoints !== false;
  const cacheKey = `fetch:${validatedStart}:${useTier0 ? "tier0" : "direct"}`;
  if (options.cache && !options.noCache) {
    const cached = options.cache.get<SafeFetchResult>(cacheKey, options.maxAgeHours);
    if (cached.hit) {
      const passages =
        options.spans && options.query ? slicePassages(cached.value.text, options.query) : cached.value.passages;
      const result: SafeFetchResult = {
        ...cached.value,
        fromCache: true,
        passages,
        wrappedText: options.wrapUntrusted
          ? wrapUntrustedWebData(cached.value.finalUrl, cached.value.text)
          : undefined,
      };
      return result;
    }
  }

  const resourceEndpoints = useTier0
    ? (quirk?.matchedEndpoints.filter((ep) => ep.scope === "resource") ?? [])
    : [];

  const candidates: Array<{ url: string; endpointName?: string }> = [];
  const seen = new Set<string>();
  for (const ep of resourceEndpoints) {
    if (!seen.has(ep.url)) {
      seen.add(ep.url);
      candidates.push({ url: ep.url, endpointName: ep.url === validatedStart ? undefined : ep.name });
    }
  }
  if (!seen.has(validatedStart)) {
    candidates.push({ url: validatedStart });
  }

  let lastResult: SafeFetchResult | null = null;
  for (const cand of candidates) {
    const res = await fetchSingleCandidate(validatedStart, cand.url, quirk, options, cand.endpointName);
    lastResult = res;
    if (res.ok) {
      if (options.cache && !options.noCache) {
        options.cache.set(cacheKey, res);
      }
      return res;
    }
  }

  return lastResult!;
}
