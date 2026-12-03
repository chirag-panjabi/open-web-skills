import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { safeFetch } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { extractSameOriginLinks, htmlToMarkdown } from "./html.ts";
import type { HtmlSelectors } from "./html.ts";
import { hedgedSearch } from "./router.ts";
import { ensureSecureDir, redactSecrets, validateOutboundUrl, writeSecureFile } from "./security.ts";
import type { ValidateUrlOptions } from "./security.ts";
import { pickHighestPriorityFailure } from "./source-status.ts";
import type { SourceStatus } from "./source-status.ts";
import type { ResponseCache } from "./state-store.ts";

export type MonitorCadence = "hourly" | "daily" | "weekly";
export type MonitorMode = "extract" | "page" | "url-batch" | "site-crawl" | "search";
export type DiffLabel = "same" | "new" | "changed" | "removed" | "error";
export type ChangeSeverity = "Critical" | "High" | "Medium" | "Low";

export interface MonitorPageSnapshot {
  url: string;
  sha256: string;
  fields: Record<string, unknown>;
  excerpt: string;
  status: SourceStatus;
}

export interface MonitorSnapshot {
  monitorSlug: string;
  kind: MonitorMode;
  seedUrl?: string;
  query?: string;
  goal?: string;
  ranAt: string;
  cadence: MonitorCadence;
  maxAgeHours: number;
  watchFields: string[];
  pages: MonitorPageSnapshot[];
}

export interface FieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

export interface PageDiffResult {
  url: string;
  diff: DiffLabel;
  severity: ChangeSeverity;
  sourceStatus: SourceStatus;
  previousSha256: string | null;
  currentSha256: string | null;
  fieldDiffs: FieldDiff[];
  excerpt: string;
  error?: string;
}

export interface MonitorCheckResult {
  monitorSlug: string;
  kind: MonitorMode;
  ranAt: string;
  isBaseline: boolean;
  snapshotUpdated: boolean;
  snapshotPreservedOnFailure: boolean;
  overallSourceStatus: SourceStatus;
  overallSeverity: ChangeSeverity;
  monitorDir: string;
  results: PageDiffResult[];
}

export interface MonitorHistoryEntry {
  timestamp: string;
  kind?: MonitorMode;
  isBaseline: boolean;
  snapshotUpdated: boolean;
  overallSourceStatus: SourceStatus;
  overallSeverity?: ChangeSeverity;
  summary: {
    same: number;
    new: number;
    changed: number;
    removed: number;
    error: number;
  };
  pages: Array<{
    url: string;
    diff: DiffLabel;
    severity?: ChangeSeverity;
    sourceStatus: SourceStatus;
    fieldDiffCount: number;
    error?: string;
  }>;
}

export interface MonitorAuditReport {
  monitorSlug: string;
  exists: boolean;
  hasBaseline: boolean;
  baselineRanAt: string | null;
  totalRuns: number;
  completions: number;
  failures: number;
  latestRunStatus: SourceStatus | null;
  latestRunAt: string | null;
  recentFailures: MonitorHistoryEntry[];
}

export interface MonitorCheckOptions {
  monitorsDir?: string;
  mode?: MonitorMode;
  query?: string;
  goal?: string;
  cadence?: MonitorCadence;
  maxAgeHours?: number;
  watchFields?: string[];
  selectors?: HtmlSelectors;
  maxPages?: number;
  confirmOver20?: boolean;
  tier0Only?: boolean;
  env?: NodeJS.ProcessEnv;
  cache?: ResponseCache;
  fetchFn?: FetchLike;
  lookupFn?: ValidateUrlOptions["lookupFn"];
  allowPrivate?: boolean;
  nowFn?: () => Date;
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export function validateMonitorSlug(slug: string): string {
  const trimmed = slug.trim();
  if (!SLUG_RE.test(trimmed)) {
    throw new Error(
      `Invalid monitor slug '${slug}': must match ^[a-z0-9][a-z0-9_-]{0,63}$ (no path separators or '..')`,
    );
  }
  return trimmed;
}

export function defaultMaxAgeHoursForCadence(cadence: MonitorCadence): number {
  if (cadence === "hourly") return 0;
  if (cadence === "weekly") return 168;
  return 24;
}

export function getDefaultMonitorsDir(): string {
  return path.resolve(process.cwd(), ".research", "monitors");
}

export function normalizeTextForHash(input: string): string {
  return input
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g, "<TIMESTAMP>")
    .replace(/\b(?:csrf[-_]?token|nonce)\s*[:=]\s*["']?[A-Za-z0-9._-]{8,}["']?/gi, "<NONCE>")
    .replace(/\s+/g, " ")
    .trim();
}

function getByDottedPath(obj: unknown, dottedPath: string): unknown {
  const parts = dottedPath.split(".").filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (part === "__proto__" || part === "constructor" || part === "prototype") {
      return undefined;
    }
    if (cur === null || cur === undefined || typeof cur !== "object" || !Object.hasOwn(cur, part)) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function extractWatchedFields(
  body: string,
  contentType: string,
  jsonLd: unknown[],
  watchFields: readonly string[],
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  let parsedJson: unknown = null;

  if (contentType.toLowerCase().includes("json") || body.trim().startsWith("{") || body.trim().startsWith("[")) {
    try {
      parsedJson = JSON.parse(body);
    } catch {
      parsedJson = null;
    }
  }

  if (watchFields.length > 0) {
    const sourceObj = parsedJson ?? (jsonLd.length === 1 ? jsonLd[0] : jsonLd.length > 1 ? { jsonLd } : null);
    for (const field of watchFields) {
      const val = sourceObj ? getByDottedPath(sourceObj, field) : undefined;
      if (val !== undefined) {
        fields[field] = val;
      }
    }
    return fields;
  }

  if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
    for (const [k, v] of Object.entries(parsedJson as Record<string, unknown>)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        fields[k] = v;
      }
    }
  } else if (jsonLd.length > 0 && typeof jsonLd[0] === "object" && jsonLd[0] !== null) {
    for (const [k, v] of Object.entries(jsonLd[0] as Record<string, unknown>)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        fields[k] = v;
      }
    }
  }

  return fields;
}

function computeFieldDiffs(prev: Record<string, unknown>, curr: Record<string, unknown>): FieldDiff[] {
  const keys = new Set([...Object.keys(prev), ...Object.keys(curr)]);
  const diffs: FieldDiff[] = [];
  for (const key of [...keys].sort()) {
    const before = prev[key];
    const after = curr[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      diffs.push({ field: key, before: before ?? null, after: after ?? null });
    }
  }
  return diffs;
}

function appendHistoryEntry(historyPath: string, entry: MonitorHistoryEntry): void {
  ensureSecureDir(path.dirname(historyPath));
  appendFileSync(historyPath, JSON.stringify(entry) + "\n", { encoding: "utf-8", mode: 0o600 });
  chmodSync(historyPath, 0o600);
}

const SEVERITY_RANK: Record<ChangeSeverity, number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

export function computeChangeSeverity(
  diff: DiffLabel,
  sourceStatus: SourceStatus,
  fieldDiffs: readonly FieldDiff[],
  isBaseline: boolean,
): ChangeSeverity {
  if (isBaseline && diff !== "error" && diff !== "removed") {
    return "Low";
  }
  if (diff === "removed") {
    return "Critical";
  }
  if (diff === "error") {
    if (sourceStatus === "auth-failed" || sourceStatus === "payment-required") {
      return "Critical";
    }
    return "High";
  }
  if (diff === "new") {
    return "High";
  }
  if (diff === "changed") {
    if (fieldDiffs.length > 0) {
      for (const fd of fieldDiffs) {
        if (typeof fd.before === "number" && typeof fd.after === "number" && fd.before !== 0) {
          const pct = Math.abs(fd.after - fd.before) / Math.abs(fd.before);
          if (pct >= 0.25) {
            return "Critical";
          }
        }
        if (fd.after === null && fd.before !== null) {
          return "Critical";
        }
      }
      return "High";
    }
    return "Medium";
  }
  return "Low";
}

export function pickHighestSeverity(severities: readonly ChangeSeverity[]): ChangeSeverity {
  if (severities.length === 0) return "Low";
  return [...severities].sort((a, b) => SEVERITY_RANK[a] - SEVERITY_RANK[b])[0];
}

function renderMonitorMarkdown(snapshot: MonitorSnapshot): string {
  const lines = [
    `# Monitor: ${snapshot.monitorSlug}`,
    "",
    `- **Kind:** ${snapshot.kind}`,
    `- **Cadence:** ${snapshot.cadence}`,
    `- **max_age_hours:** ${snapshot.maxAgeHours}`,
    `- **Baseline Updated:** ${snapshot.ranAt}`,
    ...(snapshot.seedUrl ? [`- **Seed URL:** ${snapshot.seedUrl}`] : []),
    ...(snapshot.query ? [`- **Query:** ${snapshot.query}`] : []),
    ...(snapshot.goal ? [`- **Change Rule (--goal):** ${snapshot.goal}`] : []),
    `- **Watch Fields:** ${snapshot.watchFields.length > 0 ? snapshot.watchFields.join(", ") : "(auto scalar / JSON-LD)"}`,
    "",
    "## Watched URLs",
    ...snapshot.pages.map((p) => `- ${p.url}`),
    "",
  ];
  return lines.join("\n");
}

function parseSitemapUrls(xml: string, seedUrl: string): string[] {
  const seed = new URL(seedUrl);
  const seedPrefix = seed.pathname.endsWith("/") ? seed.pathname : `${seed.pathname}/`;
  const locs: string[] = [];
  const locRe = /<loc>([^<]+)<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = locRe.exec(xml)) !== null) {
    const raw = m[1].trim();
    try {
      const parsed = new URL(raw);
      if (parsed.origin === seed.origin && (parsed.pathname === seed.pathname || parsed.pathname.startsWith(seedPrefix))) {
        locs.push(parsed.toString());
      }
    } catch {
      // Skip invalid URL
    }
  }
  return [...new Set(locs)];
}

export async function runMonitorCheck(
  slug: string,
  targetUrls: readonly string[],
  options: MonitorCheckOptions = {},
): Promise<MonitorCheckResult> {
  const safeSlug = validateMonitorSlug(slug);
  const monitorsRoot = options.monitorsDir ?? getDefaultMonitorsDir();
  const monitorDir = path.join(monitorsRoot, safeSlug);
  const snapshotPath = path.join(monitorDir, "snapshot.json");
  const monitorMdPath = path.join(monitorDir, "monitor.md");
  const historyPath = path.join(monitorDir, "history.jsonl");
  const nowIso = (options.nowFn?.() ?? new Date()).toISOString();

  let previousSnapshot: MonitorSnapshot | null = null;
  if (existsSync(snapshotPath)) {
    previousSnapshot = JSON.parse(readFileSync(snapshotPath, "utf-8")) as MonitorSnapshot;
  }

  const mode: MonitorMode =
    options.mode ??
    previousSnapshot?.kind ??
    (options.query ? "search" : targetUrls.length > 1 ? "url-batch" : "extract");

  const cadence: MonitorCadence = options.cadence ?? previousSnapshot?.cadence ?? "daily";
  const maxAgeHours = options.maxAgeHours ?? previousSnapshot?.maxAgeHours ?? defaultMaxAgeHoursForCadence(cadence);
  const watchFields = options.watchFields ?? previousSnapshot?.watchFields ?? [];
  const isBaseline = previousSnapshot === null;
  const prevByUrl = new Map<string, MonitorPageSnapshot>(
    (previousSnapshot?.pages ?? []).map((p) => [p.url, p]),
  );

  // Mode: search (web-wide query watch)
  if (mode === "search") {
    const query = (options.query ?? previousSnapshot?.query ?? "").trim();
    if (!query) {
      throw new Error("Monitor search mode requires --query (or an existing search snapshot.json)");
    }
    if (previousSnapshot?.query && options.query && previousSnapshot.query.trim() !== options.query.trim()) {
      throw new Error(
        `Monitor '${safeSlug}' has immutable query. Create a new slug instead of mutating query in place.`,
      );
    }

    const searchRes = await hedgedSearch(query, {
      env: options.env,
      fetchFn: options.fetchFn,
      cache: options.cache,
      maxAgeHours,
      noCache: maxAgeHours <= 0,
      tier0Only: options.tier0Only,
      allowPrivateSearxng: options.allowPrivate,
    });

    if (searchRes.sourceStatus !== "ok" && searchRes.sourceStatus !== "no-results") {
      const errorPage: PageDiffResult = {
        url: `search:${query}`,
        diff: "error",
        severity: computeChangeSeverity("error", searchRes.sourceStatus, [], isBaseline),
        sourceStatus: searchRes.sourceStatus,
        previousSha256: null,
        currentSha256: null,
        fieldDiffs: [],
        excerpt: "",
        error: `Search monitor failed with status '${searchRes.sourceStatus}'`,
      };
      const overallSeverity = errorPage.severity;
      const snapshotPreservedOnFailure = previousSnapshot !== null;
      ensureSecureDir(monitorDir);
      appendHistoryEntry(historyPath, {
        timestamp: nowIso,
        kind: mode,
        isBaseline,
        snapshotUpdated: false,
        overallSourceStatus: searchRes.sourceStatus,
        overallSeverity,
        summary: { same: 0, new: 0, changed: 0, removed: 0, error: 1 },
        pages: [{ url: errorPage.url, diff: "error", severity: errorPage.severity, sourceStatus: searchRes.sourceStatus, fieldDiffCount: 0, error: errorPage.error }],
      });
      return {
        monitorSlug: safeSlug,
        kind: mode,
        ranAt: nowIso,
        isBaseline,
        snapshotUpdated: false,
        snapshotPreservedOnFailure,
        overallSourceStatus: searchRes.sourceStatus,
        overallSeverity,
        monitorDir,
        results: [errorPage],
      };
    }

    const pageDiffs: PageDiffResult[] = [];
    const nextPages: MonitorPageSnapshot[] = [];
    const seenNow = new Set<string>();

    for (const hit of searchRes.results) {
      seenNow.add(hit.url);
      const normalized = normalizeTextForHash(`${hit.title}\n${hit.snippet}`);
      const fields: Record<string, unknown> = {
        title: hit.title,
        provider: hit.provider,
        ...(hit.publishedAt ? { publishedAt: hit.publishedAt } : {}),
      };
      const sha256 = createHash("sha256").update(normalized).digest("hex");
      const excerpt = normalized.slice(0, 280);
      nextPages.push({ url: hit.url, sha256, fields, excerpt, status: "ok" });

      const prev = prevByUrl.get(hit.url);
      if (!prev) {
        const diff: DiffLabel = "new";
        pageDiffs.push({
          url: hit.url,
          diff,
          severity: computeChangeSeverity(diff, "ok", [], isBaseline),
          sourceStatus: "ok",
          previousSha256: null,
          currentSha256: sha256,
          fieldDiffs: [],
          excerpt,
        });
      } else {
        const fDiffs = computeFieldDiffs(prev.fields, fields);
        const changed = prev.sha256 !== sha256 || fDiffs.length > 0;
        const diff: DiffLabel = changed ? "changed" : "same";
        pageDiffs.push({
          url: hit.url,
          diff,
          severity: computeChangeSeverity(diff, "ok", fDiffs, isBaseline),
          sourceStatus: "ok",
          previousSha256: prev.sha256,
          currentSha256: sha256,
          fieldDiffs: fDiffs,
          excerpt,
        });
      }
    }

    // Transient Missing-URL Rule: do not mark absent search hits as removed
    for (const [prevUrl, prevSnap] of prevByUrl.entries()) {
      if (!seenNow.has(prevUrl)) {
        nextPages.push(prevSnap);
        pageDiffs.push({
          url: prevUrl,
          diff: "same",
          severity: "Low",
          sourceStatus: "partial",
          previousSha256: prevSnap.sha256,
          currentSha256: prevSnap.sha256,
          fieldDiffs: [],
          excerpt: prevSnap.excerpt,
        });
      }
    }

    const overallSeverity = pickHighestSeverity(pageDiffs.map((p) => p.severity));
    ensureSecureDir(monitorDir);
    const nextSnapshot: MonitorSnapshot = {
      monitorSlug: safeSlug,
      kind: "search",
      query,
      goal: options.goal ?? previousSnapshot?.goal,
      ranAt: nowIso,
      cadence,
      maxAgeHours,
      watchFields: [...watchFields],
      pages: nextPages,
    };
    writeSecureFile(snapshotPath, JSON.stringify(nextSnapshot, null, 2) + "\n");
    writeSecureFile(monitorMdPath, renderMonitorMarkdown(nextSnapshot));

    const summary = {
      same: pageDiffs.filter((p) => p.diff === "same").length,
      new: pageDiffs.filter((p) => p.diff === "new").length,
      changed: pageDiffs.filter((p) => p.diff === "changed").length,
      removed: 0,
      error: 0,
    };
    appendHistoryEntry(historyPath, {
      timestamp: nowIso,
      kind: "search",
      isBaseline,
      snapshotUpdated: true,
      overallSourceStatus: "ok",
      overallSeverity,
      summary,
      pages: pageDiffs.map((p) => ({
        url: p.url,
        diff: p.diff,
        severity: p.severity,
        sourceStatus: p.sourceStatus,
        fieldDiffCount: p.fieldDiffs.length,
      })),
    });

    return {
      monitorSlug: safeSlug,
      kind: "search",
      ranAt: nowIso,
      isBaseline,
      snapshotUpdated: true,
      snapshotPreservedOnFailure: false,
      overallSourceStatus: "ok",
      overallSeverity,
      monitorDir,
      results: pageDiffs,
    };
  }

  // Mode: site-crawl vs extract/page/url-batch
  let rawUrls: string[] = [];
  let seedUrl: string | undefined = previousSnapshot?.seedUrl;

  if (mode === "site-crawl") {
    const rawSeed = targetUrls[0] ?? previousSnapshot?.seedUrl;
    if (!rawSeed) {
      throw new Error("Monitor site-crawl mode requires a seed URL (or an existing site-crawl snapshot.json)");
    }
    const validatedSeed = await validateOutboundUrl(rawSeed, {
      allowPrivate: options.allowPrivate,
      lookupFn: options.lookupFn,
    });
    if (previousSnapshot?.seedUrl && targetUrls[0] && previousSnapshot.seedUrl !== validatedSeed) {
      throw new Error(
        `Monitor '${safeSlug}' has immutable seed URL. Create a new slug instead of mutating targets in place.`,
      );
    }
    seedUrl = validatedSeed;

    const seedRes = await safeFetch(validatedSeed, {
      allowPrivate: options.allowPrivate,
      lookupFn: options.lookupFn,
      fetchFn: options.fetchFn,
      noCache: true,
      useDefuddle: false,
    });

    const discovered = new Set<string>([validatedSeed]);
    const origin = new URL(validatedSeed).origin;
    const seedPathPrefix = new URL(validatedSeed).pathname.replace(/\/+$/, "");

    if (seedRes.ok) {
      for (const link of extractSameOriginLinks(seedRes.body, validatedSeed)) {
        const lp = new URL(link).pathname;
        if (!seedPathPrefix || lp === seedPathPrefix || lp.startsWith(`${seedPathPrefix}/`)) {
          discovered.add(link);
        }
      }
    }

    try {
      const sitemapRes = await safeFetch(`${origin}/sitemap.xml`, {
        allowPrivate: options.allowPrivate,
        lookupFn: options.lookupFn,
        fetchFn: options.fetchFn,
        noCache: true,
        disableQuirks: true,
      });
      if (sitemapRes.ok) {
        for (const loc of parseSitemapUrls(sitemapRes.body, validatedSeed)) {
          discovered.add(loc);
        }
      }
    } catch {
      // Ignore missing sitemap
    }

    const allDiscovered = [...discovered];
    const maxPages = options.maxPages ?? 20;
    if (allDiscovered.length > 20 && !options.confirmOver20) {
      throw new Error(
        `Site-crawl discovered ${allDiscovered.length} pages (>20). Confirm explicitly (--yes / confirmOver20) before crawling >20 pages.`,
      );
    }
    rawUrls = allDiscovered.slice(0, maxPages);
  } else {
    rawUrls = targetUrls.length > 0 ? [...targetUrls] : (previousSnapshot?.pages.map((p) => p.url) ?? []);
    if (rawUrls.length === 0) {
      throw new Error("Monitor check requires at least one target URL (or an existing snapshot.json)");
    }
  }

  const validatedUrls: string[] = [];
  for (const raw of rawUrls) {
    validatedUrls.push(
      await validateOutboundUrl(raw, {
        allowPrivate: options.allowPrivate,
        lookupFn: options.lookupFn,
      }),
    );
  }

  if (mode !== "site-crawl" && previousSnapshot && targetUrls.length > 0) {
    const prevSet = [...new Set(previousSnapshot.pages.map((p) => p.url))].sort();
    const nextSet = [...new Set(validatedUrls)].sort();
    if (JSON.stringify(prevSet) !== JSON.stringify(nextSet)) {
      throw new Error(
        `Monitor '${safeSlug}' has immutable targets. Create a new slug instead of mutating targets in place.`,
      );
    }
  }

  const pageDiffs: PageDiffResult[] = [];
  const nextPages: MonitorPageSnapshot[] = [];

  for (const url of validatedUrls) {
    const fetched = await safeFetch(url, {
      allowPrivate: options.allowPrivate,
      lookupFn: options.lookupFn,
      fetchFn: options.fetchFn,
      noCache: true,
      useDefuddle: false,
    });

    const prev = prevByUrl.get(url);

    if (!fetched.ok) {
      const isRemoved =
        prev !== undefined && (fetched.httpStatus === 404 || fetched.httpStatus === 410);
      const diff: DiffLabel = isRemoved ? "removed" : "error";
      pageDiffs.push({
        url,
        diff,
        severity: computeChangeSeverity(diff, fetched.sourceStatus, [], isBaseline),
        sourceStatus: fetched.sourceStatus,
        previousSha256: prev?.sha256 ?? null,
        currentSha256: null,
        fieldDiffs: [],
        excerpt: "",
        error: redactSecrets(fetched.error ?? `HTTP ${fetched.httpStatus ?? "error"} (${fetched.sourceStatus})`),
      });
      continue;
    }

    const extractedText =
      options.selectors && (fetched.contentType.toLowerCase().includes("html") || /<html\b|<body\b/i.test(fetched.body))
        ? htmlToMarkdown(fetched.body, options.selectors, fetched.finalUrl)
        : fetched.text;
    const normalized = normalizeTextForHash(extractedText);
    const fields = extractWatchedFields(fetched.body, fetched.contentType, fetched.jsonLd, watchFields);
    const hashPayload =
      watchFields.length > 0 && Object.keys(fields).length > 0
        ? JSON.stringify(fields)
        : normalized;
    const sha256 = createHash("sha256").update(hashPayload).digest("hex");
    const excerpt = normalized.slice(0, 280);

    nextPages.push({
      url,
      sha256,
      fields,
      excerpt,
      status: "ok",
    });

    if (!prev) {
      const diff: DiffLabel = "new";
      pageDiffs.push({
        url,
        diff,
        severity: computeChangeSeverity(diff, "ok", [], isBaseline),
        sourceStatus: "ok",
        previousSha256: null,
        currentSha256: sha256,
        fieldDiffs: [],
        excerpt,
      });
    } else {
      const fDiffs = computeFieldDiffs(prev.fields, fields);
      const changed = prev.sha256 !== sha256 || fDiffs.length > 0;
      const diff: DiffLabel = changed ? "changed" : "same";
      pageDiffs.push({
        url,
        diff,
        severity: computeChangeSeverity(diff, "ok", fDiffs, isBaseline),
        sourceStatus: "ok",
        previousSha256: prev.sha256,
        currentSha256: sha256,
        fieldDiffs: fDiffs,
        excerpt,
      });
    }
  }

  // In site-crawl mode, URLs present in previous snapshot but omitted in current crawl
  if (mode === "site-crawl") {
    const nowSet = new Set(validatedUrls);
    for (const [prevUrl, prevSnap] of prevByUrl.entries()) {
      if (!nowSet.has(prevUrl)) {
        pageDiffs.push({
          url: prevUrl,
          diff: "removed",
          severity: computeChangeSeverity("removed", "no-results", [], false),
          sourceStatus: "no-results",
          previousSha256: prevSnap.sha256,
          currentSha256: null,
          fieldDiffs: [],
          excerpt: prevSnap.excerpt,
        });
      }
    }
  }

  const hasErrors = pageDiffs.some((p) => p.diff === "error" || (mode !== "site-crawl" && p.diff === "removed"));
  const overallSourceStatus: SourceStatus = hasErrors
    ? pickHighestPriorityFailure(pageDiffs.map((p) => p.sourceStatus))
    : "ok";
  const overallSeverity = pickHighestSeverity(pageDiffs.map((p) => p.severity));

  // Critical invariant: Never overwrite snapshot.json on failure!
  const snapshotUpdated = !hasErrors;
  const snapshotPreservedOnFailure = hasErrors && previousSnapshot !== null;

  ensureSecureDir(monitorDir);
  if (snapshotUpdated) {
    const nextSnapshot: MonitorSnapshot = {
      monitorSlug: safeSlug,
      kind: mode,
      seedUrl,
      ranAt: nowIso,
      cadence,
      maxAgeHours,
      watchFields: [...watchFields],
      pages: nextPages,
    };
    writeSecureFile(snapshotPath, JSON.stringify(nextSnapshot, null, 2) + "\n");
    writeSecureFile(monitorMdPath, renderMonitorMarkdown(nextSnapshot));
  }

  const summary = {
    same: pageDiffs.filter((p) => p.diff === "same").length,
    new: pageDiffs.filter((p) => p.diff === "new").length,
    changed: pageDiffs.filter((p) => p.diff === "changed").length,
    removed: pageDiffs.filter((p) => p.diff === "removed").length,
    error: pageDiffs.filter((p) => p.diff === "error").length,
  };

  appendHistoryEntry(historyPath, {
    timestamp: nowIso,
    kind: mode,
    isBaseline,
    snapshotUpdated,
    overallSourceStatus,
    overallSeverity,
    summary,
    pages: pageDiffs.map((p) => ({
      url: p.url,
      diff: p.diff,
      severity: p.severity,
      sourceStatus: p.sourceStatus,
      fieldDiffCount: p.fieldDiffs.length,
      error: p.error,
    })),
  });

  return {
    monitorSlug: safeSlug,
    kind: mode,
    ranAt: nowIso,
    isBaseline,
    snapshotUpdated,
    snapshotPreservedOnFailure,
    overallSourceStatus,
    overallSeverity,
    monitorDir,
    results: pageDiffs,
  };
}

export function auditMonitorHistory(
  slug: string,
  monitorsDir: string = getDefaultMonitorsDir(),
): MonitorAuditReport {
  const safeSlug = validateMonitorSlug(slug);
  const monitorDir = path.join(monitorsDir, safeSlug);
  const snapshotPath = path.join(monitorDir, "snapshot.json");
  const historyPath = path.join(monitorDir, "history.jsonl");

  if (!existsSync(monitorDir)) {
    return {
      monitorSlug: safeSlug,
      exists: false,
      hasBaseline: false,
      baselineRanAt: null,
      totalRuns: 0,
      completions: 0,
      failures: 0,
      latestRunStatus: null,
      latestRunAt: null,
      recentFailures: [],
    };
  }

  let baselineRanAt: string | null = null;
  const hasBaseline = existsSync(snapshotPath);
  if (hasBaseline) {
    try {
      const snap = JSON.parse(readFileSync(snapshotPath, "utf-8")) as MonitorSnapshot;
      baselineRanAt = snap.ranAt ?? null;
    } catch {
      baselineRanAt = null;
    }
  }

  const entries: MonitorHistoryEntry[] = [];
  if (existsSync(historyPath)) {
    const lines = readFileSync(historyPath, "utf-8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line) as MonitorHistoryEntry);
      } catch {
        // Skip corrupt line
      }
    }
  }

  const completions = entries.filter((e) => e.overallSourceStatus === "ok").length;
  const failureEntries = entries.filter((e) => e.overallSourceStatus !== "ok");
  const latest = entries.length > 0 ? entries[entries.length - 1] : null;

  return {
    monitorSlug: safeSlug,
    exists: true,
    hasBaseline,
    baselineRanAt,
    totalRuns: entries.length,
    completions,
    failures: failureEntries.length,
    latestRunStatus: latest?.overallSourceStatus ?? null,
    latestRunAt: latest?.timestamp ?? null,
    recentFailures: failureEntries.slice(-5),
  };
}
