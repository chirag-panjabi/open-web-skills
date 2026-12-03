import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { safeFetch } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import type { ValidateUrlOptions } from "./security.ts";
import { ensureSecureDir, writeSecureFile } from "./security.ts";
import type { ResponseCache } from "./state-store.ts";

// ---------------------------------------------------------------------------
// 1. SEC Ticker -> CIK Resolution (company_tickers.json)
// ---------------------------------------------------------------------------

export interface SecTickerEntry {
  cik_str: number | string;
  ticker: string;
  title: string;
}

export interface SecCikLookupResult {
  ticker: string;
  cik: string;
  paddedCik: string;
  title: string;
  submissionsUrl: string;
  companyFactsUrl: string;
  fromCache: boolean;
}

export interface SecCikOptions {
  tickersFilePath?: string;
  fetchFn?: FetchLike;
  lookupFn?: ValidateUrlOptions["lookupFn"];
  cache?: ResponseCache;
  userAgent?: string;
}

export async function lookupSecCik(rawTicker: string, options: SecCikOptions = {}): Promise<SecCikLookupResult> {
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,12}$/.test(ticker)) {
    throw new Error(`Invalid ticker symbol: ${rawTicker}`);
  }

  let data: Record<string, SecTickerEntry>;
  let fromCache = false;

  if (options.tickersFilePath) {
    data = JSON.parse(readFileSync(options.tickersFilePath, "utf-8")) as Record<string, SecTickerEntry>;
  } else {
    const res = await safeFetch("https://www.sec.gov/files/company_tickers.json", {
      fetchFn: options.fetchFn,
      lookupFn: options.lookupFn,
      cache: options.cache,
      maxAgeHours: 24,
      disableQuirks: true,
      headers: {
        "User-Agent": options.userAgent ?? "open-web-skills/0.1 (research-contact@example.com)",
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch SEC company_tickers.json: ${res.sourceStatus} (${res.error ?? res.httpStatus})`);
    }
    data = JSON.parse(res.body) as Record<string, SecTickerEntry>;
    fromCache = res.fromCache;
  }

  for (const entry of Object.values(data)) {
    if (String(entry.ticker ?? "").trim().toUpperCase() === ticker) {
      const cik = String(entry.cik_str).replace(/\D/g, "");
      const paddedCik = cik.padStart(10, "0");
      return {
        ticker,
        cik,
        paddedCik,
        title: String(entry.title ?? ""),
        submissionsUrl: `https://data.sec.gov/submissions/CIK${paddedCik}.json`,
        companyFactsUrl: `https://data.sec.gov/api/xbrl/companyfacts/CIK${paddedCik}.json`,
        fromCache,
      };
    }
  }

  throw new Error(`Ticker '${ticker}' not found in SEC company_tickers.json`);
}

// ---------------------------------------------------------------------------
// 2. Scholarly 4-Step Deduplication, BibTeX & 10-File Packet Validation
// ---------------------------------------------------------------------------

export interface ScholarlyRecord {
  id?: string;
  title: string;
  authors?: string[];
  year?: number | string;
  venue?: string;
  doi?: string;
  pmid?: string;
  pmcid?: string;
  arxivId?: string;
  url: string;
  retracted?: boolean;
  verified?: boolean;
  excerpt?: string;
}

export interface ScholarlyDedupResult {
  deduplicated: ScholarlyRecord[];
  removedCount: number;
  retractedCount: number;
  bibtex: string;
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function firstAuthorKey(authors?: readonly string[]): string {
  if (!authors || authors.length === 0) return "";
  const first = authors[0].trim().toLowerCase();
  const parts = first.split(/[\s,]+/).filter(Boolean);
  return parts[0] ?? "";
}

function authorSurnameKey(authors?: readonly string[]): string {
  if (!authors || authors.length === 0) return "";
  const first = authors[0].trim().toLowerCase();
  if (!first) return "";
  if (first.includes(",")) {
    return first.split(",")[0].replace(/[^a-z0-9]/g, "");
  }
  const parts = first.split(/\s+/).map((p) => p.replace(/[^a-z0-9]/g, "")).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

function titleTokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 12 && b.length >= 12 && (a.includes(b) || b.includes(a))) {
    return 0.9;
  }
  const tokensA = new Set(a.split(" ").filter((t) => t.length >= 3));
  const tokensB = new Set(b.split(" ").filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  const union = tokensA.size + tokensB.size - overlap;
  return union === 0 ? 0 : overlap / union;
}

function recordRichness(rec: ScholarlyRecord): number {
  let score = 0;
  if (rec.doi) score += 2;
  if (rec.pmid || rec.pmcid || rec.arxivId) score += 2;
  if (rec.authors?.length) score += 1;
  if (rec.venue) score += 1;
  if (rec.year) score += 1;
  if (rec.excerpt) score += 2;
  if (rec.verified) score += 2;
  return score;
}

export function dedupScholarlyRecords(records: readonly ScholarlyRecord[]): ScholarlyDedupResult {
  const unique: ScholarlyRecord[] = [];
  const doiIdx = new Map<string, number>();
  const idIdx = new Map<string, number>();
  const exactTitleIdx = new Map<string, number>();
  const authorYearBuckets = new Map<string, Array<{ idx: number; titleNorm: string }>>();

  let removedCount = 0;
  let retractedCount = 0;

  for (const raw of records) {
    if (raw.retracted) {
      retractedCount += 1;
    }

    const doiKey = raw.doi?.trim().toLowerCase();
    const extKeys = [
      raw.pmid ? `pmid:${raw.pmid.trim()}` : "",
      raw.pmcid ? `pmcid:${raw.pmcid.trim().toUpperCase()}` : "",
      raw.arxivId ? `arxiv:${raw.arxivId.trim().toLowerCase()}` : "",
    ].filter(Boolean);
    const titleNorm = normalizeTitle(raw.title ?? "");
    const authorSurname = authorSurnameKey(raw.authors);
    const authorYearBucketKey =
      titleNorm && authorSurname && raw.year
        ? `${authorSurname}|${String(raw.year).trim()}`
        : "";

    let existingIdx: number | undefined;
    if (doiKey && doiIdx.has(doiKey)) {
      existingIdx = doiIdx.get(doiKey);
    } else {
      for (const ek of extKeys) {
        if (idIdx.has(ek)) {
          existingIdx = idIdx.get(ek);
          break;
        }
      }
      if (existingIdx === undefined && titleNorm && exactTitleIdx.has(titleNorm)) {
        existingIdx = exactTitleIdx.get(titleNorm);
      }
      if (existingIdx === undefined && authorYearBucketKey && authorYearBuckets.has(authorYearBucketKey)) {
        for (const cand of authorYearBuckets.get(authorYearBucketKey)!) {
          if (titleTokenSimilarity(titleNorm, cand.titleNorm) >= 0.75) {
            existingIdx = cand.idx;
            break;
          }
        }
      }
    }

    if (existingIdx !== undefined) {
      removedCount += 1;
      const current = unique[existingIdx];
      if (recordRichness(raw) > recordRichness(current)) {
        unique[existingIdx] = {
          ...current,
          ...raw,
          retracted: Boolean(current.retracted || raw.retracted),
        };
      } else if (raw.retracted) {
        unique[existingIdx] = { ...current, retracted: true };
      }
      continue;
    }

    const idx = unique.length;
    unique.push(raw);
    if (doiKey) doiIdx.set(doiKey, idx);
    for (const ek of extKeys) idIdx.set(ek, idx);
    if (titleNorm) exactTitleIdx.set(titleNorm, idx);
    if (authorYearBucketKey) {
      const list = authorYearBuckets.get(authorYearBucketKey) ?? [];
      list.push({ idx, titleNorm });
      authorYearBuckets.set(authorYearBucketKey, list);
    }
  }

  return {
    deduplicated: unique,
    removedCount,
    retractedCount,
    bibtex: formatBibtex(unique.filter((r) => !r.retracted)),
  };
}

function escapeBibtex(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/[{}]/g, "");
}

export function formatBibtex(records: readonly ScholarlyRecord[]): string {
  const usedKeys = new Set<string>();
  const entries: string[] = [];

  for (const rec of records) {
    const authorSlug = (firstAuthorKey(rec.authors) || "ref").replace(/[^a-z0-9]/g, "");
    const yearSlug = String(rec.year ?? "nd").replace(/[^0-9a-z]/gi, "");
    const titleWord = (normalizeTitle(rec.title).split(" ")[0] || "work").replace(/[^a-z0-9]/g, "");
    let citeKey = `${authorSlug}${yearSlug}${titleWord}`;
    let suffix = 2;
    while (usedKeys.has(citeKey)) {
      citeKey = `${authorSlug}${yearSlug}${titleWord}${suffix++}`;
    }
    usedKeys.add(citeKey);

    const entryType = rec.venue ? "article" : "misc";
    const fields: string[] = [`  title = {${escapeBibtex(rec.title)}}`];
    if (rec.authors && rec.authors.length > 0) {
      fields.push(`  author = {${escapeBibtex(rec.authors.join(" and "))}}`);
    }
    if (rec.year) fields.push(`  year = {${escapeBibtex(String(rec.year))}}`);
    if (rec.venue) fields.push(`  journal = {${escapeBibtex(rec.venue)}}`);
    if (rec.doi) fields.push(`  doi = {${escapeBibtex(rec.doi)}}`);
    if (rec.arxivId) fields.push(`  eprint = {${escapeBibtex(rec.arxivId)}}`);
    if (rec.url) fields.push(`  url = {${escapeBibtex(rec.url)}}`);

    entries.push(`@${entryType}{${citeKey},\n${fields.join(",\n")}\n}`);
  }

  return entries.join("\n\n") + (entries.length > 0 ? "\n" : "");
}

export const SCHOLAR_PACKET_FILES = [
  "packet.json",
  "packet.md",
  "references.json",
  "references.bib",
  "evidence-matrix.json",
  "claim-source-map.json",
  "synthesis.json",
  "section-briefs.json",
  "coverage.json",
  "search-ledger.json",
] as const;

export interface PacketValidationResult {
  valid: boolean;
  packetDir: string;
  missingFiles: string[];
  errors: string[];
  referenceCount: number;
  retractedInClaims: number;
  unretrievedClaimUrls: string[];
}

export function validateScholarPacket(packetDir: string): PacketValidationResult {
  const resolved = path.resolve(packetDir);
  const missingFiles: string[] = [];
  const errors: string[] = [];

  for (const filename of SCHOLAR_PACKET_FILES) {
    if (!existsSync(path.join(resolved, filename))) {
      missingFiles.push(filename);
    }
  }

  const parsedJson = new Map<string, unknown>();
  for (const filename of SCHOLAR_PACKET_FILES) {
    if (!filename.endsWith(".json")) continue;
    const fullPath = path.join(resolved, filename);
    if (!existsSync(fullPath)) continue;
    try {
      parsedJson.set(filename, JSON.parse(readFileSync(fullPath, "utf-8")));
    } catch (err) {
      errors.push(`${filename}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  const refsRaw = parsedJson.get("references.json");
  const refsList: ScholarlyRecord[] = Array.isArray(refsRaw)
    ? (refsRaw as ScholarlyRecord[])
    : Array.isArray((refsRaw as { references?: unknown } | undefined)?.references)
      ? ((refsRaw as { references: ScholarlyRecord[] }).references)
      : [];

  const allowedUrls = new Set<string>();
  const retractedUrls = new Set<string>();
  for (const ref of refsList) {
    if (ref.url) {
      const cleanUrl = ref.url.trim();
      allowedUrls.add(cleanUrl);
      if (ref.retracted) {
        retractedUrls.add(cleanUrl);
      }
    }
  }

  const claimsRaw = parsedJson.get("claim-source-map.json");
  const claimEntries: Array<{ claim?: string; urls?: string[]; url?: string }> = Array.isArray(claimsRaw)
    ? (claimsRaw as Array<{ claim?: string; urls?: string[]; url?: string }>)
    : Array.isArray((claimsRaw as { claims?: unknown } | undefined)?.claims)
      ? ((claimsRaw as { claims: Array<{ claim?: string; urls?: string[]; url?: string }> }).claims)
      : [];

  const unretrievedClaimUrls: string[] = [];
  let retractedInClaims = 0;

  for (const entry of claimEntries) {
    const urls = [...(entry.urls ?? []), ...(entry.url ? [entry.url] : [])];
    for (const u of urls) {
      const clean = u.trim();
      if (!allowedUrls.has(clean)) {
        unretrievedClaimUrls.push(clean);
      }
      if (retractedUrls.has(clean)) {
        retractedInClaims += 1;
      }
    }
  }

  if (unretrievedClaimUrls.length > 0) {
    errors.push(`claim-source-map.json references ${unretrievedClaimUrls.length} URL(s) absent from references.json`);
  }
  if (retractedInClaims > 0) {
    errors.push(`claim-source-map.json cites ${retractedInClaims} retracted reference(s)`);
  }

  const bibPath = path.join(resolved, "references.bib");
  if (existsSync(bibPath) && refsList.some((r) => !r.retracted)) {
    const bibText = readFileSync(bibPath, "utf-8").trim();
    if (!bibText.includes("@")) {
      errors.push("references.bib contains no BibTeX entries despite non-retracted references");
    }
  }

  return {
    valid: missingFiles.length === 0 && errors.length === 0,
    packetDir: resolved,
    missingFiles,
    errors,
    referenceCount: refsList.length,
    retractedInClaims,
    unretrievedClaimUrls,
  };
}

// ---------------------------------------------------------------------------
// 3. Formula-Safe CSV Parser, Serializer & Canonical Host Deduplication
// ---------------------------------------------------------------------------

export function sanitizeCsvCell(rawValue: unknown, preserveNegativeNumbers = true): string {
  const str = rawValue === null || rawValue === undefined ? "" : String(rawValue);
  if (!str) return "";
  if (preserveNegativeNumbers && /^-\d+(?:\.\d+)?$/.test(str)) {
    return str;
  }
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const clean = text.replace(/^\uFEFF/, "");
  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\n") {
      currentRow.push(currentCell);
      matrix.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentCell);
      matrix.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    matrix.push(currentRow);
  }

  const nonEmpty = matrix.filter((r) => !(r.length === 1 && r[0] === ""));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmpty[0].map((h) => h.trim());
  const rows = nonEmpty.slice(1).map((cells) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cells[idx] ?? "";
    });
    return rec;
  });

  return { headers, rows };
}

function escapeCsvField(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function stringifyCsv(
  headers: readonly string[],
  rows: readonly Record<string, unknown>[],
  options: { utf8Bom?: boolean; preserveNegativeNumbers?: boolean } = {},
): string {
  const preserveNeg = options.preserveNegativeNumbers ?? true;
  const headerLine = headers.map((h) => escapeCsvField(sanitizeCsvCell(h, preserveNeg))).join(",");
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCsvField(sanitizeCsvCell(row[h], preserveNeg))).join(","),
  );
  const body = [headerLine, ...dataLines].join("\n") + "\n";
  return options.utf8Bom ? `\uFEFF${body}` : body;
}

export function canonicalizeHostKey(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "");
  }
}

export interface CsvProcessOptions {
  dedupColumn?: string;
  urlColumn?: string;
  confirmOver25?: boolean;
  utf8Bom?: boolean;
}

export interface CsvProcessResult {
  rowCount: number;
  gateTriggered: boolean;
  removedDuplicates: number;
  headers: string[];
  rows: Record<string, string>[];
  csv: string;
}

export function enrichAndDedupCsv(csvText: string, options: CsvProcessOptions = {}): CsvProcessResult {
  const parsed = parseCsv(csvText);
  if (parsed.rows.length > 25 && !options.confirmOver25) {
    throw new Error(
      `CSV contains ${parsed.rows.length} rows (>25). Confirm explicitly (--yes / confirmOver25) before bulk processing.`,
    );
  }

  let rows = parsed.rows;
  let removedDuplicates = 0;

  if (options.dedupColumn) {
    const col = options.dedupColumn;
    const isUrlCol = col === options.urlColumn || /url|domain|website|host/i.test(col);
    const seen = new Map<string, number>();
    const deduped: Record<string, string>[] = [];

    for (const row of rows) {
      const rawVal = row[col] ?? "";
      const key = isUrlCol ? canonicalizeHostKey(rawVal) : rawVal.trim().toLowerCase();
      if (!key) {
        deduped.push(row);
        continue;
      }
      const existingIdx = seen.get(key);
      if (existingIdx !== undefined) {
        removedDuplicates += 1;
        const existingNonEmpty = Object.values(deduped[existingIdx]).filter((v) => v.trim() !== "").length;
        const currentNonEmpty = Object.values(row).filter((v) => v.trim() !== "").length;
        if (currentNonEmpty > existingNonEmpty) {
          deduped[existingIdx] = row;
        }
        continue;
      }
      seen.set(key, deduped.length);
      deduped.push(row);
    }
    rows = deduped;
  }

  return {
    rowCount: rows.length,
    gateTriggered: parsed.rows.length > 25,
    removedDuplicates,
    headers: parsed.headers,
    rows,
    csv: stringifyCsv(parsed.headers, rows, { utf8Bom: options.utf8Bom }),
  };
}

// ---------------------------------------------------------------------------
// 4. Heading-Aware RAG Chunking (chunks.jsonl + manifest.json)
// ---------------------------------------------------------------------------

export interface RagChunkRecord {
  chunk_id: string;
  doc_id: string;
  source_url: string;
  heading_path: string;
  retrieved_at: string;
  content_sha256: string;
  text: string;
}

export interface ChunkCorpusOptions {
  maxChars?: number;
  overlapChars?: number;
  retrievedAt?: string;
}

export interface ChunkCorpusResult {
  documentCount: number;
  chunkCount: number;
  removedDuplicates: number;
  chunksPath: string;
  manifestPath: string;
  chunks: RagChunkRecord[];
}

function parseMarkdownFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) {
    return { meta: {}, body: text };
  }
  const lines = text.split(/\r?\n/);
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    return { meta: {}, body: text };
  }
  const meta: Record<string, string> = {};
  for (const line of lines.slice(1, endIdx)) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
      meta[k] = v;
    }
  }
  return { meta, body: lines.slice(endIdx + 1).join("\n") };
}

function sanitizeMarkdownForRag(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, "").trim();
}

function splitMarkdownBlocksPreservingAtomic(sectionBody: string): string[] {
  const lines = sectionBody.split(/\r?\n/);
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let inTable = false;

  const flush = (): void => {
    const txt = buf.join("\n").trim();
    if (txt) blocks.push(txt);
    buf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      if (!inFence) {
        if (inTable) {
          flush();
          inTable = false;
        }
        inFence = true;
        buf.push(line);
      } else {
        buf.push(line);
        inFence = false;
        flush();
      }
      continue;
    }
    if (inFence) {
      buf.push(line);
      continue;
    }
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      if (!inTable) {
        flush();
        inTable = true;
      }
      buf.push(line);
      continue;
    }
    if (inTable) {
      flush();
      inTable = false;
    }
    if (!trimmed) {
      flush();
      continue;
    }
    buf.push(line);
  }
  flush();
  return blocks;
}

export function chunkMarkdownDocument(
  markdown: string,
  sourceUrl: string,
  options: ChunkCorpusOptions = {},
): RagChunkRecord[] {
  const maxChars = options.maxChars ?? 2400;
  const overlapChars = options.overlapChars ?? 240;
  const { meta, body } = parseMarkdownFrontmatter(markdown);
  const cleanBody = sanitizeMarkdownForRag(body);
  const resolvedUrl = meta.source_url || sourceUrl;
  const retrievedAt = meta.retrieved_at || options.retrievedAt || new Date().toISOString();
  const contentSha256 = meta.content_sha256 || createHash("sha256").update(cleanBody).digest("hex");
  const docId = createHash("sha256").update(`${resolvedUrl}:${contentSha256}`).digest("hex").slice(0, 12);

  const lines = cleanBody.split(/\r?\n/);
  const sections: Array<{ headingPath: string; lines: string[] }> = [];
  const headingStack: Array<{ level: number; text: string }> = [];
  let currentLines: string[] = [];
  let inFence = false;

  const currentHeadingPath = (): string =>
    headingStack.length > 0 ? headingStack.map((h) => h.text).join(" > ") : (meta.title || "Root");

  const flushSection = (): void => {
    const joined = currentLines.join("\n").trim();
    if (joined) {
      sections.push({ headingPath: currentHeadingPath(), lines: [...currentLines] });
    }
    currentLines = [];
  };

  for (const line of lines) {
    if (/^(```|~~~)/.test(line.trim())) {
      inFence = !inFence;
      currentLines.push(line);
      continue;
    }
    if (!inFence) {
      const hMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (hMatch) {
        flushSection();
        const level = hMatch[1].length;
        const headingText = hMatch[2].trim();
        while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
          headingStack.pop();
        }
        headingStack.push({ level, text: headingText });
        currentLines.push(line);
        continue;
      }
    }
    currentLines.push(line);
  }
  flushSection();

  const chunks: RagChunkRecord[] = [];
  let chunkCounter = 0;

  for (const sec of sections) {
    const blocks = splitMarkdownBlocksPreservingAtomic(sec.lines.join("\n"));
    let buf = "";
    for (const block of blocks) {
      if (buf && buf.length + block.length + 2 > maxChars) {
        chunks.push({
          chunk_id: `${docId}-${String(++chunkCounter).padStart(4, "0")}`,
          doc_id: docId,
          source_url: resolvedUrl,
          heading_path: sec.headingPath,
          retrieved_at: retrievedAt,
          content_sha256: contentSha256,
          text: buf.trim(),
        });
        const overlap = overlapChars > 0 && !buf.endsWith("```") ? buf.slice(-overlapChars).trim() : "";
        buf = overlap && overlap.length + block.length + 2 <= maxChars ? `${overlap}\n\n${block}` : block;
      } else {
        buf = buf ? `${buf}\n\n${block}` : block;
      }
    }
    if (buf.trim()) {
      chunks.push({
        chunk_id: `${docId}-${String(++chunkCounter).padStart(4, "0")}`,
        doc_id: docId,
        source_url: resolvedUrl,
        heading_path: sec.headingPath,
        retrieved_at: retrievedAt,
        content_sha256: contentSha256,
        text: buf.trim(),
      });
    }
  }

  return chunks;
}

export function chunkCorpusToJsonl(
  inputPath: string,
  outDir: string,
  options: ChunkCorpusOptions = {},
): ChunkCorpusResult {
  const resolvedIn = path.resolve(inputPath);
  const resolvedOut = path.resolve(outDir);
  const mdFiles: string[] = [];

  if (existsSync(resolvedIn)) {
    const walk = (p: string): void => {
      for (const entry of readdirSync(p, { withFileTypes: true })) {
        const full = path.join(p, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && /\.(?:md|mdx|txt)$/i.test(entry.name)) {
          mdFiles.push(full);
        }
      }
    };
    if (resolvedIn.endsWith(".md") || resolvedIn.endsWith(".mdx") || resolvedIn.endsWith(".txt")) {
      mdFiles.push(resolvedIn);
    } else {
      walk(resolvedIn);
    }
  }
  mdFiles.sort();

  const seenHashes = new Set<string>();
  const seenUrls = new Set<string>();
  let removedDuplicates = 0;
  let documentCount = 0;
  const allChunks: RagChunkRecord[] = [];
  const docEntries: Array<{ file: string; source_url: string; content_sha256: string; chunks: number }> = [];

  for (const file of mdFiles) {
    const raw = readFileSync(file, "utf-8");
    const { meta, body } = parseMarkdownFrontmatter(raw);
    const cleanBody = sanitizeMarkdownForRag(body);
    const sha = meta.content_sha256 || createHash("sha256").update(cleanBody).digest("hex");
    const canonicalUrl = (meta.source_url || file).replace(/\/+$/, "");

    if (seenHashes.has(sha) || seenUrls.has(canonicalUrl)) {
      removedDuplicates += 1;
      continue;
    }
    seenHashes.add(sha);
    seenUrls.add(canonicalUrl);
    documentCount += 1;

    const docChunks = chunkMarkdownDocument(raw, canonicalUrl, options);
    allChunks.push(...docChunks);
    docEntries.push({
      file: path.relative(resolvedIn, file) || path.basename(file),
      source_url: canonicalUrl,
      content_sha256: sha,
      chunks: docChunks.length,
    });
  }

  ensureSecureDir(resolvedOut);
  const chunksPath = path.join(resolvedOut, "chunks.jsonl");
  const manifestPath = path.join(resolvedOut, "manifest.json");
  const jsonlBody = allChunks.map((c) => JSON.stringify(c)).join("\n") + (allChunks.length > 0 ? "\n" : "");
  writeSecureFile(chunksPath, jsonlBody);
  writeSecureFile(
    manifestPath,
    JSON.stringify(
      {
        createdAt: options.retrievedAt ?? new Date().toISOString(),
        documentCount,
        chunkCount: allChunks.length,
        removedDuplicates,
        files: docEntries,
      },
      null,
      2,
    ) + "\n",
  );

  return {
    documentCount,
    chunkCount: allChunks.length,
    removedDuplicates,
    chunksPath,
    manifestPath,
    chunks: allChunks,
  };
}
