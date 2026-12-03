import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const MD_LINK_URL_RE = /\[[^\]]*\]\((https?:\/\/(?:[^()\s]+|\([^()\s]*\))+)\)/g;
const REF_LINK_DEF_RE = /^\[([^\]]+)\]:\s*(https?:\/\/\S+)/gm;
const REF_LINK_URL_RE = /^\[[^\]]+\]:\s*(https?:\/\/\S+)/gm;
const REF_LINK_USE_RE = /\[([^\]]+)\](?:\[([^\]]*)\])?(?!\()/g;
const BARE_URL_RE = /https?:\/\/(?:[^\s)\]>\"'`]+|\([^\s)\]>\"'`]*\))+/g;
const QUANT_CLAIM_RE = /(?:\$\d[\d,.]*(?:\s*[MBKmk])?|\b\d+(?:\.\d+)?%|\b\d{1,3}(?:,\d{3})+\b|\b(?:19|20)\d{2}\b|\bv\d+\.\d+(?:\.\d+)?\b)/;
const FACTUAL_ASSERTION_RE =
  /\b(?:acquired|announced|approved|are|authored|banned|became|becomes|built|charges|confirmed|cost|costs|created|decreased|demonstrated|deprecated|disclosed|dominates|dropped|earned|employs|exceeds|failed|fell|filed|founded|generated|grew|hit|holds|hosts|increased|integrated|is|launched|leads|maintains|mandated|mandates|offers|operates|outperformed|outperforms|owns|powers|provides|published|raised|ranks|reached|reduced|released|remains|reported|requires|retracted|rose|runs|scored|serves|shipped|ships|showed|shows|supports|uses|was|were|won)\b/i;
const META_TRANSITION_RE = /^(?:see\s+(?:the\s+)?(?:table|section|details|below|above)|in\s+summary|next\s+steps|overview)\b/i;

export interface WriterAuditOptions {
  checkUncitedClaims?: boolean;
}

export interface WriterAuditResult {
  valid: boolean;
  citedUrls: string[];
  unretrievedUrls: string[];
  uncitedClaimLines: string[];
}

export function extractUrlsFromMarkdown(markdown: string): string[] {
  const urls: string[] = [];
  const coveredSpans: Array<[number, number]> = [];

  for (const match of markdown.matchAll(MD_LINK_URL_RE)) {
    const raw = match[1];
    if (raw) {
      urls.push(raw.replace(/[.,;:]+$/, ""));
      const start = match.index ?? 0;
      coveredSpans.push([start, start + match[0].length]);
    }
  }

  for (const match of markdown.matchAll(REF_LINK_URL_RE)) {
    const raw = match[1];
    if (raw) {
      urls.push(raw.replace(/[.,;:]+$/, ""));
      const start = match.index ?? 0;
      coveredSpans.push([start, start + match[0].length]);
    }
  }

  for (const match of markdown.matchAll(BARE_URL_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (coveredSpans.some(([cs, ce]) => cs <= start && end <= ce)) {
      continue;
    }
    urls.push(match[0].replace(/[.,;:]+$/, ""));
  }

  return urls;
}

export function collectUrlsFromNotesDir(notesDir: string): string[] {
  if (!existsSync(notesDir)) {
    return [];
  }
  const urls = new Set<string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.(?:md|txt|json|jsonl|bib)$/i.test(entry.name)) {
        const text = readFileSync(full, "utf-8");
        for (const u of extractUrlsFromMarkdown(text)) {
          urls.add(u);
        }
      }
    }
  };
  walk(notesDir);
  return [...urls];
}

export function auditWriterOutput(
  reportMarkdown: string,
  retrievedUrls: readonly string[],
  options: WriterAuditOptions = {},
): WriterAuditResult {
  const allowed = new Set(retrievedUrls.map((u) => u.replace(/[.,;:]+$/, "").trim()).filter(Boolean));
  const citedUrls = extractUrlsFromMarkdown(reportMarkdown);
  const unretrievedUrls = citedUrls.filter((u) => !allowed.has(u));
  const uncitedClaimLines: string[] = [];

  if (options.checkUncitedClaims !== false) {
    const refDefs = new Map<string, string>();
    for (const m of reportMarkdown.matchAll(REF_LINK_DEF_RE)) {
      const refId = (m[1] ?? "").trim().toLowerCase();
      const refUrl = (m[2] ?? "").replace(/[.,;:]+$/, "").trim();
      if (refId && refUrl) {
        refDefs.set(refId, refUrl);
      }
    }

    let inGapsSection = false;
    let inFence = false;
    for (const rawLine of reportMarkdown.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (/^(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence || !line) continue;
      if (line.startsWith("#")) {
        const lowerH = line.toLowerCase();
        inGapsSection =
          lowerH.includes("gaps") ||
          lowerH.includes("unresolved") ||
          lowerH.includes("haven't explored") ||
          lowerH.includes("methodology") ||
          lowerH.includes("scope");
        continue;
      }
      if (inGapsSection) continue;
      if (/^[-*_]{3,}$/.test(line) || /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(line)) continue;

      const lineUrls = extractUrlsFromMarkdown(line);
      if (lineUrls.length > 0) continue;

      let hasValidRefLink = false;
      for (const m of line.matchAll(REF_LINK_USE_RE)) {
        const refId = ((m[2] && m[2].trim()) ? m[2] : m[1] ?? "").trim().toLowerCase();
        const resolved = refDefs.get(refId);
        if (resolved && allowed.has(resolved)) {
          hasValidRefLink = true;
          break;
        }
      }
      if (hasValidRefLink) continue;

      const lower = line.toLowerCase();
      const hasNonFactTag =
        lower.includes("[user-provided]") ||
        lower.includes("[inference]") ||
        lower.includes("[recommendation]") ||
        lower.includes("[assumption]") ||
        lower.includes("[gap]");
      if (hasNonFactTag) continue;

      if (lower.includes("[sourced fact]")) {
        uncitedClaimLines.push(line);
        continue;
      }

      const stripped = line.replace(/^[-*+]\s+/, "").replace(/^\d+\.\s+/, "").replace(/[*_`]/g, "").trim();
      const wordCount = stripped.split(/\s+/).filter(Boolean).length;
      if (META_TRANSITION_RE.test(stripped)) continue;

      if (QUANT_CLAIM_RE.test(line) || (wordCount >= 5 && FACTUAL_ASSERTION_RE.test(stripped))) {
        uncitedClaimLines.push(line);
      }
    }
  }

  return {
    valid: unretrievedUrls.length === 0 && uncitedClaimLines.length === 0,
    citedUrls,
    unretrievedUrls,
    uncitedClaimLines,
  };
}
