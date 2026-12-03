import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { safeFetch } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { ensureSecureDir, redactSecrets, validateOutboundUrl, writeSecureFile } from "./security.ts";
import type { ValidateUrlOptions } from "./security.ts";
import { pickHighestPriorityFailure } from "./source-status.ts";
import type { SourceStatus } from "./source-status.ts";

export type MonitorCadence = "hourly" | "daily" | "weekly";
export type DiffLabel = "same" | "new" | "changed" | "removed" | "error";

export interface MonitorPageSnapshot {
  url: string;
  sha256: string;
  fields: Record<string, unknown>;
  excerpt: string;
  status: SourceStatus;
}

export interface MonitorSnapshot {
  monitorSlug: string;
  kind: "extract" | "page" | "url-batch";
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
  sourceStatus: SourceStatus;
  previousSha256: string | null;
  currentSha256: string | null;
  fieldDiffs: FieldDiff[];
  excerpt: string;
  error?: string;
}

export interface MonitorCheckResult {
  monitorSlug: string;
  ranAt: string;
  isBaseline: boolean;
  snapshotUpdated: boolean;
  snapshotPreservedOnFailure: boolean;
  overallSourceStatus: SourceStatus;
  monitorDir: string;
  results: PageDiffResult[];
}

export interface MonitorHistoryEntry {
  timestamp: string;
  isBaseline: boolean;
  snapshotUpdated: boolean;
  overallSourceStatus: SourceStatus;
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
  cadence?: MonitorCadence;
  maxAgeHours?: number;
  watchFields?: string[];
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

function renderMonitorMarkdown(snapshot: MonitorSnapshot): string {
  const lines = [
    `# Monitor: ${snapshot.monitorSlug}`,
    "",
    `- **Kind:** ${snapshot.kind}`,
    `- **Cadence:** ${snapshot.cadence}`,
    `- **max_age_hours:** ${snapshot.maxAgeHours}`,
    `- **Baseline Updated:** ${snapshot.ranAt}`,
    `- **Watch Fields:** ${snapshot.watchFields.length > 0 ? snapshot.watchFields.join(", ") : "(auto scalar / JSON-LD)"}`,
    "",
    "## Watched URLs",
    ...snapshot.pages.map((p) => `- ${p.url}`),
    "",
  ];
  return lines.join("\n");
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

  const rawUrls = targetUrls.length > 0 ? targetUrls : (previousSnapshot?.pages.map((p) => p.url) ?? []);
  if (rawUrls.length === 0) {
    throw new Error("Monitor check requires at least one target URL (or an existing snapshot.json)");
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

  if (previousSnapshot && targetUrls.length > 0) {
    const prevSet = [...new Set(previousSnapshot.pages.map((p) => p.url))].sort();
    const nextSet = [...new Set(validatedUrls)].sort();
    if (JSON.stringify(prevSet) !== JSON.stringify(nextSet)) {
      throw new Error(
        `Monitor '${safeSlug}' has immutable targets. Create a new slug instead of mutating targets in place.`,
      );
    }
  }

  const cadence: MonitorCadence = options.cadence ?? previousSnapshot?.cadence ?? "daily";
  const maxAgeHours = options.maxAgeHours ?? previousSnapshot?.maxAgeHours ?? defaultMaxAgeHoursForCadence(cadence);
  const watchFields = options.watchFields ?? previousSnapshot?.watchFields ?? [];

  const prevByUrl = new Map<string, MonitorPageSnapshot>(
    (previousSnapshot?.pages ?? []).map((p) => [p.url, p]),
  );

  const pageDiffs: PageDiffResult[] = [];
  const nextPages: MonitorPageSnapshot[] = [];

  for (const url of validatedUrls) {
    const fetched = await safeFetch(url, {
      allowPrivate: options.allowPrivate,
      lookupFn: options.lookupFn,
      fetchFn: options.fetchFn,
      noCache: true,
    });

    const prev = prevByUrl.get(url);

    if (!fetched.ok) {
      const isRemoved =
        prev !== undefined && (fetched.httpStatus === 404 || fetched.httpStatus === 410);
      pageDiffs.push({
        url,
        diff: isRemoved ? "removed" : "error",
        sourceStatus: fetched.sourceStatus,
        previousSha256: prev?.sha256 ?? null,
        currentSha256: null,
        fieldDiffs: [],
        excerpt: "",
        error: redactSecrets(fetched.error ?? `HTTP ${fetched.httpStatus ?? "error"} (${fetched.sourceStatus})`),
      });
      continue;
    }

    const normalized = normalizeTextForHash(fetched.text);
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
      pageDiffs.push({
        url,
        diff: "new",
        sourceStatus: "ok",
        previousSha256: null,
        currentSha256: sha256,
        fieldDiffs: [],
        excerpt,
      });
    } else {
      const fDiffs = computeFieldDiffs(prev.fields, fields);
      const changed = prev.sha256 !== sha256 || fDiffs.length > 0;
      pageDiffs.push({
        url,
        diff: changed ? "changed" : "same",
        sourceStatus: "ok",
        previousSha256: prev.sha256,
        currentSha256: sha256,
        fieldDiffs: fDiffs,
        excerpt,
      });
    }
  }

  const hasErrors = pageDiffs.some((p) => p.diff === "error" || p.diff === "removed");
  const isBaseline = previousSnapshot === null;
  const overallSourceStatus: SourceStatus = hasErrors
    ? pickHighestPriorityFailure(pageDiffs.map((p) => p.sourceStatus))
    : "ok";

  // Critical invariant: Never overwrite snapshot.json on failure!
  const snapshotUpdated = !hasErrors;
  const snapshotPreservedOnFailure = hasErrors && previousSnapshot !== null;

  ensureSecureDir(monitorDir);
  if (snapshotUpdated) {
    const nextSnapshot: MonitorSnapshot = {
      monitorSlug: safeSlug,
      kind: validatedUrls.length > 1 ? "url-batch" : "extract",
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
    isBaseline,
    snapshotUpdated,
    overallSourceStatus,
    summary,
    pages: pageDiffs.map((p) => ({
      url: p.url,
      diff: p.diff,
      sourceStatus: p.sourceStatus,
      fieldDiffCount: p.fieldDiffs.length,
      error: p.error,
    })),
  });

  return {
    monitorSlug: safeSlug,
    ranAt: nowIso,
    isBaseline,
    snapshotUpdated,
    snapshotPreservedOnFailure,
    overallSourceStatus,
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
