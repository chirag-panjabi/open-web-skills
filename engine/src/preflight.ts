import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDomainQuirks, resolveQuirkForUrl } from "./quirks.ts";
import type { DomainQuirkRecipe, ResolvedDomainQuirk } from "./quirks.ts";
import { validateOutboundUrl } from "./security.ts";

export type QueryIntent =
  | "github"
  | "docs"
  | "academic"
  | "security"
  | "shopping"
  | "news"
  | "community"
  | "general";

export type TrapClass =
  | "demographic-shopping"
  | "numeric-trap"
  | "literal-tutorial"
  | "generic-single-noun"
  | "non-latin-script";

export type SkillName =
  | "web-access"
  | "web-deep-research"
  | "web-scrape-extract"
  | "web-social-pulse"
  | "web-market-intel"
  | "web-scholar-research"
  | "web-entity-prospect"
  | "web-monitor"
  | "web-knowledge-builder"
  | "none";

export interface PreflightResult {
  originalQuery: string;
  sharpenedQuery: string;
  intent: QueryIntent;
  traps: Array<{
    trapClass: TrapClass;
    reason: string;
    action: "clarify" | "reframe" | "note";
  }>;
  recommendedSkill: SkillName;
}

const INTEGRAL_NUMBER_PATTERNS = [
  /\bgpt-?\d+(?:\.\d+)?\b/i,
  /\bhttp\s*\d{3}\b/i,
  /\barea\s*51\b/i,
  /\bv?\d+\.\d+(?:\.\d+)?\b/i,
  /\b20[12]\d\b/,
  /\b(?:line|port|page|step|chapter|section|error|code|ts)\s*\d+\b/i,
];

const GENERIC_SINGLE_NOUNS = new Set([
  "bread",
  "coffee",
  "headphones",
  "earbuds",
  "shoes",
  "sneakers",
  "laptops",
  "laptop",
  "cameras",
  "camera",
  "databases",
  "database",
  "frameworks",
  "framework",
  "monitors",
  "monitor",
  "keyboards",
  "keyboard",
  "chairs",
  "desks",
  "routers",
  "speakers",
  "microphones",
  "tablets",
  "phones",
  "watches",
  "hosting",
  "analytics",
  "crm",
  "erp",
  "cms",
  "orm",
  "vpn",
  "antivirus",
  "mattress",
  "embeddings",
  "agents",
  "llms",
  "llm",
]);

interface RoutingRulesFile {
  urlPattern: string;
  explicitLocalPattern: string;
  externalWebPattern: string;
  kbSignalsPatterns: string[];
  localFileEditFilePattern: string;
  localFileEditVerbPattern: string;
  localCodeInfraFixPattern: string;
  localSystemMonitoringPattern: string;
  localSystemMonitoringAllowWebPattern: string;
  localDirectPhrasesPattern: string;
  localOverrideExternalPattern: string;
  socialDevListeningDirectPattern: string;
  socialDevListeningVerbPattern: string;
  socialDevListeningPlatformPattern: string;
  socialDevListeningMonitorExcludePattern: string;
  monitorSignalsPattern: string;
  scholarSignalsPattern: string;
  marketIntelSignalsPattern: string;
  entityProspectSignalsPattern: string;
  socialPlatformPattern: string;
  socialPulsePatterns: string[];
  socialSentimentVerbsPattern: string;
  deepSignalsPattern: string;
  explicitScrapePatterns: string[];
  concreteSiteExtractionPattern: string;
}

const RULES_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "routing-rules.json");
const RAW_RULES = JSON.parse(readFileSync(RULES_PATH, "utf-8")) as RoutingRulesFile;

const RX = {
  url: new RegExp(RAW_RULES.urlPattern, "i"),
  explicitLocal: new RegExp(RAW_RULES.explicitLocalPattern, "i"),
  externalWeb: new RegExp(RAW_RULES.externalWebPattern, "i"),
  kbSignals: RAW_RULES.kbSignalsPatterns.map((p) => new RegExp(p, "i")),
  localFileEditFile: new RegExp(RAW_RULES.localFileEditFilePattern, "i"),
  localFileEditVerb: new RegExp(RAW_RULES.localFileEditVerbPattern, "i"),
  localCodeInfraFix: new RegExp(RAW_RULES.localCodeInfraFixPattern, "i"),
  localSystemMonitoring: new RegExp(RAW_RULES.localSystemMonitoringPattern, "i"),
  localSystemMonitoringAllowWeb: new RegExp(RAW_RULES.localSystemMonitoringAllowWebPattern, "i"),
  localDirectPhrases: new RegExp(RAW_RULES.localDirectPhrasesPattern, "i"),
  localOverrideExternal: new RegExp(RAW_RULES.localOverrideExternalPattern, "i"),
  socialDevListeningDirect: new RegExp(RAW_RULES.socialDevListeningDirectPattern, "i"),
  socialDevListeningVerb: new RegExp(RAW_RULES.socialDevListeningVerbPattern, "i"),
  socialDevListeningPlatform: new RegExp(RAW_RULES.socialDevListeningPlatformPattern, "i"),
  socialDevListeningMonitorExclude: new RegExp(RAW_RULES.socialDevListeningMonitorExcludePattern, "i"),
  monitorSignals: new RegExp(RAW_RULES.monitorSignalsPattern, "i"),
  scholarSignals: new RegExp(RAW_RULES.scholarSignalsPattern, "i"),
  marketIntelSignals: new RegExp(RAW_RULES.marketIntelSignalsPattern, "i"),
  entityProspectSignals: new RegExp(RAW_RULES.entityProspectSignalsPattern, "i"),
  socialPlatformG: new RegExp(RAW_RULES.socialPlatformPattern, "gi"),
  socialPulse: RAW_RULES.socialPulsePatterns.map((p) => new RegExp(p, "i")),
  socialSentimentVerbs: new RegExp(RAW_RULES.socialSentimentVerbsPattern, "i"),
  deepSignals: new RegExp(RAW_RULES.deepSignalsPattern, "i"),
  explicitScrape: RAW_RULES.explicitScrapePatterns.map((p) => new RegExp(p, "i")),
  concreteSiteExtraction: new RegExp(RAW_RULES.concreteSiteExtractionPattern, "i"),
};

export function classifyQueryTraps(query: string): PreflightResult["traps"] {
  const trimmed = query.trim();
  const traps: PreflightResult["traps"] = [];

  if (/\b(?:gift|present|what to buy)\s+for\s+(?:my\s+)?(?:\d{1,2}\s+year\s+old|husband|wife|dad|mom|brother|sister|boss)\b/i.test(trimmed)) {
    traps.push({
      trapClass: "demographic-shopping",
      reason: "Demographic/age gift phrasing misses hobby & budget signals in real discussions.",
      action: "clarify",
    });
  }

  const withoutIntegral = INTEGRAL_NUMBER_PATTERNS.reduce((acc, re) => acc.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`), ""), trimmed);
  if (/\b(?:top\s+\d+|\d+\s+(?:year|years)\s+old|\d+\s+best|(?:40|42|50|100))\b/i.test(withoutIntegral)) {
    traps.push({
      trapClass: "numeric-trap",
      reason: "Arbitrary numbers or ages collide with unrelated jersey/anniversary/listicle posts.",
      action: "reframe",
    });
  }

  if (/^(?:how to use|what is|tutorial for|explain)\s+[a-z0-9._-]+(?:\s+[a-z0-9._-]+){0,4}$/i.test(trimmed)) {
    traps.push({
      trapClass: "literal-tutorial",
      reason: "Tutorial phrasing matches SEO blogs rather than practitioner discussions or primary docs.",
      action: "reframe",
    });
  }

  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 1 && GENERIC_SINGLE_NOUNS.has(words[0])) {
    traps.push({
      trapClass: "generic-single-noun",
      reason: "Single generic noun lacks an angle or decision criterion.",
      action: "clarify",
    });
  }

  if (/[^\u0000-\u024F\s\p{P}\p{S}]/u.test(trimmed)) {
    traps.push({
      trapClass: "non-latin-script",
      reason: "Non-Latin script query; avoid English-only community assumptions and state language gaps.",
      action: "note",
    });
  }

  return traps;
}

export function classifyIntent(query: string): QueryIntent {
  const q = query.toLowerCase();
  if (/github\.com\/|pull request|\bissue\s+#?\d+|\brepo\b/.test(q)) return "github";
  if (/\b(cve-\d{4}-\d+|vulnerability|advisory|xss|ssrf|security)\b/.test(q)) return "security";
  if (/\b(arxiv|pubmed|doi|clinical trial|paper|meta-analysis|benchmark)\b/.test(q)) return "academic";
  if (/\b(docs|documentation|api|sdk|reference|migration|changelog|tsconfig|react|fastapi|typescript)\b/.test(q)) {
    return "docs";
  }
  if (/\b(price|pricing|cost|buy|tier|plan|subscription)\b/.test(q)) return "shopping";
  if (/\b(release|outage|announced|today|latest news|breaking)\b/.test(q)) return "news";
  if (/\b(reddit|hacker news|hn|forum|sentiment|people saying|community)\b/.test(q)) return "community";
  return "general";
}

export function sharpenQuery(query: string): string {
  const traps = classifyQueryTraps(query);
  const trapClasses = new Set(traps.map((t) => t.trapClass));

  let out = query
    .trim()
    .replace(/^(?:can you\s+)?(?:please\s+)?(?:tell me\s+|explain\s+|what is the\s+|how do i\s+)/i, "")
    .replace(/\?+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (trapClasses.has("demographic-shopping")) {
    out = out.replace(/\b\d{1,2}\s+(?:year|years)\s+old\b/gi, "").replace(/\s+/g, " ").trim();
  }

  if (trapClasses.has("numeric-trap")) {
    const protectedTokens: string[] = [];
    for (const re of INTEGRAL_NUMBER_PATTERNS) {
      const globalRe = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
      out = out.replace(globalRe, (match) => {
        const idx = protectedTokens.push(match) - 1;
        return `__INT_TOK_${idx}__`;
      });
    }
    out = out
      .replace(/\btop\s+\d+\b/gi, "")
      .replace(/\b\d+\s+best\b/gi, "best")
      .replace(/\bbest\s+\d+\b/gi, "best")
      .replace(/\b\d+\s+(?:year|years)\s+old\b/gi, "")
      .replace(/\b(?:40|42|50|100)\b/g, "");
    out = out.replace(/__INT_TOK_(\d+)__/g, (_m, idxStr: string) => protectedTokens[Number.parseInt(idxStr, 10)] ?? "");
    out = out.replace(/\s+/g, " ").trim();
  }

  if (trapClasses.has("literal-tutorial")) {
    const stripped = out.replace(/^(?:how to use|what is|tutorial for|explain)\s+/i, "").trim();
    if (stripped) {
      out = `${stripped} production gotchas best practices`;
    }
  }

  return out;
}

export function recommendSkill(query: string): SkillName {
  const q = query.toLowerCase();

  const hasUrl = RX.url.test(q);
  const explicitLocalTarget = RX.explicitLocal.test(q);
  const externalWebSignals = RX.externalWeb.test(q);
  const kbSignals = RX.kbSignals.some((re) => re.test(q));

  if (explicitLocalTarget && !hasUrl && !externalWebSignals && !kbSignals) {
    return "none";
  }

  const localFileEditSignals = RX.localFileEditFile.test(q) && RX.localFileEditVerb.test(q);
  const localCodeInfraFixSignals = RX.localCodeInfraFix.test(q);
  const localSystemMonitoringSignals =
    RX.localSystemMonitoring.test(q) && !RX.localSystemMonitoringAllowWeb.test(q);

  const localOnlySignals =
    (RX.localDirectPhrases.test(q) ||
      localFileEditSignals ||
      localCodeInfraFixSignals ||
      localSystemMonitoringSignals) &&
    !hasUrl &&
    !kbSignals &&
    !RX.localOverrideExternal.test(q);
  if (localOnlySignals) {
    return "none";
  }

  const socialDevListening =
    RX.socialDevListeningDirect.test(q) ||
    (RX.socialDevListeningVerb.test(q) &&
      RX.socialDevListeningPlatform.test(q) &&
      !RX.socialDevListeningMonitorExclude.test(q));

  const monitorSignals = !socialDevListening && RX.monitorSignals.test(q);
  if (monitorSignals) {
    return "web-monitor";
  }

  if (kbSignals) {
    return "web-knowledge-builder";
  }

  if (RX.scholarSignals.test(q)) {
    return "web-scholar-research";
  }

  if (RX.marketIntelSignals.test(q)) {
    return "web-market-intel";
  }

  if (RX.entityProspectSignals.test(q)) {
    return "web-entity-prospect";
  }

  const socialPlatformsMentioned = (q.match(RX.socialPlatformG) ?? []).length;
  const socialPulseSignals =
    socialDevListening ||
    RX.socialPulse.some((re) => re.test(q)) ||
    (socialPlatformsMentioned >= 2 && RX.socialSentimentVerbs.test(q));
  if (socialPulseSignals) {
    return "web-social-pulse";
  }

  const deepSignals = RX.deepSignals.test(q);
  const explicitScrapeTask = RX.explicitScrape.some((re) => re.test(q));
  const concreteSiteExtraction = RX.concreteSiteExtraction.test(q);

  if (deepSignals && !concreteSiteExtraction) {
    return "web-deep-research";
  }
  if (explicitScrapeTask) {
    return "web-scrape-extract";
  }
  if (deepSignals) {
    return "web-deep-research";
  }

  return "web-access";
}

export function runPreflight(query: string): PreflightResult {
  return {
    originalQuery: query,
    sharpenedQuery: sharpenQuery(query),
    intent: classifyIntent(query),
    traps: classifyQueryTraps(query),
    recommendedSkill: recommendSkill(query),
  };
}

export interface Tier0Plan {
  inputUrl: string;
  kind:
    | "github-repo"
    | "huggingface-paper"
    | "arxiv-paper"
    | "x-post"
    | "hackernews-item"
    | "pubmed-article"
    | "pmc-article"
    | "reddit-thread"
    | "sec-edgar"
    | "generic-web";
  candidateEndpoints: string[];
  quirk?: ResolvedDomainQuirk | null;
}

export interface PlanTier0Options {
  disableQuirks?: boolean;
  quirks?: readonly DomainQuirkRecipe[];
}

export async function planTier0Targets(rawUrl: string, options: PlanTier0Options = {}): Promise<Tier0Plan> {
  const valid = await validateOutboundUrl(rawUrl);
  const parsed = new URL(valid);
  const host = parsed.hostname.toLowerCase();
  const recipes = options.disableQuirks ? [] : (options.quirks ?? loadDomainQuirks());
  const quirk = recipes.length > 0 ? await resolveQuirkForUrl(valid, recipes) : null;

  if (host === "github.com" || host === "www.github.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, "");
      const base = `https://api.github.com/repos/${owner}/${repo}`;
      const endpoints: string[] = [];

      if (parts[2] === "issues" && parts[3] && /^\d+$/.test(parts[3])) {
        endpoints.push(`${base}/issues/${parts[3]}`);
      } else if (parts[2] === "pull" && parts[3] && /^\d+$/.test(parts[3])) {
        endpoints.push(`${base}/pulls/${parts[3]}`);
      } else if (parts[2] === "releases") {
        endpoints.push(`${base}/releases`);
      } else if (parts[2] === "blob" && parts.length >= 5) {
        const ref = parts[3];
        const filePath = parts.slice(4).join("/");
        endpoints.push(`${base}/contents/${filePath}?ref=${encodeURIComponent(ref)}`);
      } else if (parts[2] === "tree" && parts[3]) {
        endpoints.push(`${base}/git/trees/${encodeURIComponent(parts[3])}?recursive=1`);
      }

      endpoints.push(base, `${base}/readme`);
      return {
        inputUrl: valid,
        kind: "github-repo",
        candidateEndpoints: endpoints,
        quirk,
      };
    }
  }

  const hfMatch = /^\/papers\/([0-9]{4}\.[0-9]{4,5})(?:\.md)?$/i.exec(parsed.pathname);
  if ((host === "huggingface.co" || host === "www.huggingface.co") && hfMatch) {
    return {
      inputUrl: valid,
      kind: "huggingface-paper",
      candidateEndpoints: [`https://huggingface.co/papers/${hfMatch[1]}.md`],
      quirk,
    };
  }

  const arxivMatch = /^\/(?:abs|pdf|html)\/([0-9]{4}\.[0-9]{4,5})(?:v\d+)?(?:\.pdf)?$/i.exec(parsed.pathname);
  if ((host === "arxiv.org" || host === "www.arxiv.org") && arxivMatch) {
    return {
      inputUrl: valid,
      kind: "arxiv-paper",
      candidateEndpoints: [
        `https://export.arxiv.org/api/query?id_list=${arxivMatch[1]}`,
        `https://huggingface.co/papers/${arxivMatch[1]}.md`,
      ],
      quirk,
    };
  }

  const xMatch = /^\/([A-Za-z0-9_]+)\/status\/(\d+)/.exec(parsed.pathname);
  if (
    (host === "x.com" ||
      host === "www.x.com" ||
      host === "twitter.com" ||
      host === "www.twitter.com" ||
      host === "mobile.twitter.com" ||
      host === "adhx.com" ||
      host === "www.adhx.com") &&
    xMatch
  ) {
    return {
      inputUrl: valid,
      kind: "x-post",
      candidateEndpoints: [`https://adhx.com/api/share/tweet/${xMatch[1]}/${xMatch[2]}`, valid],
      quirk,
    };
  }

  const hnId = parsed.searchParams.get("id");
  if (host === "news.ycombinator.com" && parsed.pathname === "/item" && hnId && /^\d+$/.test(hnId)) {
    return {
      inputUrl: valid,
      kind: "hackernews-item",
      candidateEndpoints: [`https://hn.algolia.com/api/v1/items/${hnId}`, valid],
      quirk,
    };
  }

  const pubmedMatch = /^\/(\d{5,10})\/?$/.exec(parsed.pathname);
  if (host === "pubmed.ncbi.nlm.nih.gov" && pubmedMatch) {
    return {
      inputUrl: valid,
      kind: "pubmed-article",
      candidateEndpoints: [
        `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${pubmedMatch[1]}&retmode=xml`,
        valid,
      ],
      quirk,
    };
  }

  const pmcMatch = /^\/articles\/(PMC\d+)\/?$/i.exec(parsed.pathname);
  if ((host === "pmc.ncbi.nlm.nih.gov" || host === "www.ncbi.nlm.nih.gov") && pmcMatch) {
    const pmcId = pmcMatch[1].toUpperCase();
    return {
      inputUrl: valid,
      kind: "pmc-article",
      candidateEndpoints: [
        `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=${pmcId}&retmode=xml`,
        valid,
      ],
      quirk,
    };
  }

  if (
    (host === "reddit.com" || host === "www.reddit.com" || host === "old.reddit.com") &&
    /^\/r\/[A-Za-z0-9_]+\/comments\/[A-Za-z0-9]+/i.test(parsed.pathname)
  ) {
    const cleanPath = parsed.pathname.replace(/\/+$/, "").replace(/\.json$/i, "");
    return {
      inputUrl: valid,
      kind: "reddit-thread",
      candidateEndpoints: [`https://old.reddit.com${cleanPath}.json`, `https://www.reddit.com${cleanPath}.json`, valid],
      quirk,
    };
  }

  const cikParam = parsed.searchParams.get("CIK") ?? parsed.searchParams.get("cik");
  const secArchiveCik = /^\/Archives\/edgar\/data\/(\d{1,10})\b/i.exec(parsed.pathname);
  const rawCik = cikParam && /^\d{1,10}$/.test(cikParam) ? cikParam : secArchiveCik?.[1];
  if ((host === "www.sec.gov" || host === "sec.gov" || host === "data.sec.gov") && rawCik) {
    const paddedCik = rawCik.padStart(10, "0");
    return {
      inputUrl: valid,
      kind: "sec-edgar",
      candidateEndpoints: [
        `https://data.sec.gov/submissions/CIK${paddedCik}.json`,
        `https://data.sec.gov/api/xbrl/companyfacts/CIK${paddedCik}.json`,
        valid,
      ],
      quirk,
    };
  }

  const origin = parsed.origin;
  const quirkEndpoints = quirk?.matchedEndpoints.map((ep) => ep.url) ?? [];
  const genericDefaults = [
    ...(quirk?.llmsTxt ? [quirk.llmsTxt] : []),
    `${origin}/llms.txt`,
    `${origin}/llms-full.txt`,
    `${origin}/openapi.json`,
    `${origin}/.well-known/mcp.json`,
    `${origin}/sitemap.xml`,
    valid,
  ];
  const mergedEndpoints = [...new Set([...quirkEndpoints, ...genericDefaults])];

  return {
    inputUrl: valid,
    kind: "generic-web",
    candidateEndpoints: mergedEndpoints,
    quirk,
  };
}
