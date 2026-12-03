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
  "shoes",
  "sneakers",
  "laptops",
  "cameras",
  "databases",
  "frameworks",
]);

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
  return query
    .trim()
    .replace(/^(?:can you\s+)?(?:please\s+)?(?:tell me\s+|explain\s+|what is the\s+|how do i\s+)/i, "")
    .replace(/\?+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function recommendSkill(query: string): SkillName {
  const q = query.toLowerCase();

  const hasUrl = /https?:\/\/\S+/i.test(q);
  const explicitLocalTarget = /\b(in our codebase|in our repo|local file|local repo|our local|our scraper|our playwright)\b/.test(
    q,
  );
  const externalWebSignals = /\b(search|web|docs|online|research|latest|pricing|paper|vendor|saas|providers|benchmarks)(?!\.(?:py|ts|tsx|js|jsx|go|rs|html|spec\.ts))\b/.test(
    q,
  );

  const kbSignals =
    /\b(knowledge\s+base|rag\s+(?:chunks?|corpus|pipeline|dataset|ingestion)|chunks\.jsonl|(?:offline\s+)?docs\s+mirror|mirror\s+(?:the\s+)?(?:\S+\s+){0,4}docs(?:\s+locally)?|fine-?tuning\s+(?:dataset|jsonl|corpus)|training-data\.jsonl|provenance\s+headers?|strip\s+boilerplate|manifest\.json|prd\s+with\s+non-goals|notion\s+(?:workspace\s+)?research|compile\s+.*corpus)\b/.test(
      q,
    ) ||
    /\b(?:chunk|index)\s+\S+\s+for\s+(?:rag|vector\s+(?:search|db|database)|embeddings?)\b/.test(q) ||
    /\bparse\s+(?:our\s+local\s+|local\s+file\s+)?\S+\.(?:pdf|docx|xlsx)\s+(?:into|to)\s+markdown\b/.test(q);

  if (explicitLocalTarget && !hasUrl && !externalWebSignals && !kbSignals) {
    return "none";
  }

  const localFileEditSignals =
    /\b[a-z0-9_.-]+\.(?:py|ts|tsx|js|jsx|go|rs|html|spec\.ts)\b/.test(q) &&
    /\b(fix|broken|debug|refactor|edit|parse|lint|unit test|selector)\b/.test(q);
  const localCodeInfraFixSignals =
    /\b(?:refactor|debug|lint|unit test|fix(?:ing)?)\b.*\b(?:script|component|function|hook|middleware|query|module|handler|controller|service|alerts?|memory\s+leak|leak)\b/.test(
      q,
    );
  const localSystemMonitoringSignals =
    /\b(?:prometheus|grafana|cpu\s+usage|memory\s+usage|disk\s+usage|heap\s+dump|gc\s+pause)\b/.test(q) &&
    !/\b(pricing|docs|changelog|8-k|10-k|website|webpage)\b/.test(q);

  const localOnlySignals =
    (/\b(sql query|optimize the sql|unit test|refactor this|fix this bug|read local file|in our codebase|typescript error)\b/.test(
      q,
    ) ||
      localFileEditSignals ||
      localCodeInfraFixSignals ||
      localSystemMonitoringSignals) &&
    !hasUrl &&
    !kbSignals &&
    !/\b(search|web|docs|online|compare|research|latest|pricing|paper)(?!\.(?:py|ts|tsx|js|jsx|go|rs|html|spec\.ts))\b/.test(
      q,
    );
  if (localOnlySignals) {
    return "none";
  }

  const socialDevListening =
    /\b(monitor(?:ing)?|track(?:ing)?)\s+(?:developer\s+conversations|community\s+sentiment)\b/.test(q) ||
    (/\b(monitor(?:ing)?|track(?:ing)?)\b/.test(q) &&
      /\b(reddit|hacker\s+news|\bhn\b|discord|stack\s+overflow)\b/.test(q) &&
      !/\b(baseline|snapshot|sha-256|max_age_hours|cadence|diff\s+against|alert\s+me)\b/.test(q));

  const monitorSignals =
    !socialDevListening &&
    /\b(monitor(?:ing)?|keep\s+an\s+eye\s+on\s+\S+|alert\s+me\s+(?:when|if)\b|(?:set\s+up|create|schedule)\s+(?:a\s+)?(?:daily|weekly|hourly|recurring)\s+(?:web\s+)?(?:check|watch|monitor)|(?:track|watch|check)\s+(?:[\w'’.-]+\s+){0,5}(?:changes|updates|releases|changelog|pricing|docs|filings?|8-k|10-k)|watch(?:ing)?\s+(?:https?:\/\/\S+|(?:[a-z0-9'’.-]+\s+){0,5}(?:for\s+changes|for\s+updates|for\s+new\s+|pricing|docs|changelog|filings?|8-k))|track\s+changes|recurring\s+(?:web\s+)?check|diff\s+against|saved\s+baseline|snapshot\.json|max_age_hours|include-completions|cadence\s+(?:daily|weekly|hourly)|sha-256\s+(?:diff|baseline))\b/.test(
      q,
    );
  if (monitorSignals) {
    return "web-monitor";
  }

  if (kbSignals) {
    return "web-knowledge-builder";
  }

  const scholarSignals =
    /\b(systematic\s+(?:literature\s+)?review|scoping\s+review|literature\s+review|prisma|pico\b|meta-analysis|research\s+packet|references\.bib|bibtex|claim-source-map|evidence-matrix|retraction|retracted|pubmed|pmc\b|europe\s+pmc|semantic\s+scholar|openalex|crossref|policy\s+corpus|corpus\s+cutoff|ii-commons|delegate-52|academic-prose|60\s+verified\s+references|peer-reviewed\s+(?:clinical\s+trials?|studies|papers|literature)|clinical\s+trials?\s+(?:on|for|of)|(?:synthesize|survey)\s+(?:recent\s+)?(?:arxiv|pubmed|peer-reviewed|clinical|scientific)\s+(?:papers|studies|literature|trials))\b/.test(
      q,
    );
  if (scholarSignals) {
    return "web-scholar-research";
  }

  const marketIntelSignals =
    /\b(battlecard|kill\s+criteria|competitor\s+(?:dossier|profile|profiling|landscape|analysis|matrix)|competitive\s+(?:intel|intelligence|landscape|dossier|positioning|matrix)|positioning\s+brief|voice\s+of\s+customer|\bvoc\b|jtbd|jobs\s+to\s+be\s+done|review\s+mining|(?:g2|capterra|trustpilot)\s+reviews?|customer\s+pain\s+points|tam\/sam\/som|tam\s+sam\s+som|market\s+sizing|\bsize\s+the\s+(?:tam|sam|market)\b|sec\s+(?:edgar|filings?)|sec\.gov|10-k\b|10-q\b|8-k\b|equity\s+memo|stock\s+research|xvary|prediction[- ]market\s+oracle|oracle\s+signal)\b/.test(
      q,
    );
  if (marketIntelSignals) {
    return "web-market-intel";
  }

  const entityProspectSignals =
    /\b(enrich\s+(?:[\w.-]+\s+){0,2}(?:[\w-]+\.csv|csv|crm|list|accounts?|companies|prospects?|leads?|rows?)|crm\s+(?:record|enrichment|dossier)|2-id(?:entifier)?|disambiguate|deduplicate\s+by\s+(?:canonical\s+)?(?:domain|host|profile)|prospecting|prospect\s+list|lead\s+list|qualified\s+leads|icp-fit|outbound\s+list|design\s+partners|first\s+customers|demand-signal|(?:find|list)\s+(?:all|every|\d+)\s+(?:[a-z0-9-]+\s+){0,5}(?:startups|companies|agencies|firms|founders|vendors|organizations|clinics|businesses)|oss-hunter|good[- ]first[- ]issues?|help[- ]wanted\s+issues?|contribution\s+dossier|gdpr\/can-spam)\b/.test(
      q,
    );
  if (entityProspectSignals) {
    return "web-entity-prospect";
  }

  const socialPlatformsMentioned = (
    q.match(/\b(?:reddit|hacker\s+news|hn|twitter|youtube|bluesky|github\s+discussions?)\b|x\/twitter|\bx\b/g) ?? []
  ).length;

  const socialPulseSignals =
    socialDevListening ||
    /\b(last[- ]30[- ]days|last30days|social\s+pulse|developer\s+listening|community\s+sentiment|what\s+(?:people|developers|devs|users)\s+are\s+saying\s+(?:across|on)\s+(?:reddit|hn|hacker\s+news|x|twitter|youtube)|across\s+(?:reddit|hn|hacker\s+news|x|twitter|youtube).*(?:reddit|hn|hacker\s+news|x|twitter|youtube)|(?:vibe|buzz|sentiment|reactions?)\s+(?:on|across|from|around)\s+(?:reddit|hacker\s+news|\bhn\b|x\/twitter|twitter)|youtube\s+transcript|summarize\s+(?:this\s+)?youtube|polymarket\s+(?:odds|sentiment)|adhx)\b/.test(
      q,
    ) ||
    (socialPlatformsMentioned >= 2 &&
      /\b(think|say|saying|sentiment|buzz|reactions?|discussions?|vibe|opinions?)\b/.test(q)) ||
    /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|adhx\.com)\/[a-z0-9_]+\/status\/\d+/i.test(q) ||
    /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)\S+/i.test(q);
  if (socialPulseSignals) {
    return "web-social-pulse";
  }

  const deepSignals =
    /\b(compare|comparison|versus|\bvs\b|difference between|pros and cons|strengths and weaknesses|trade-?offs|deep research|investigate|due diligence|multi-source|contradictions|conflicting|policy memo|literature|market analysis|evaluate .* options|pricing models across|evidence-backed memo)\b/.test(
      q,
    );

  const explicitScrapeTask =
    /\b(scrape|scraping|crawl|crawling|paginat(?:e|ed|ing|ion)|infinite scroll|load more|sitemap|map (?:the |all )?urls|json-ld|har-to-api|headless browser|cdp|browser automation)\b/.test(
      q,
    ) ||
    /\b(?:extract|pull|grab|collect|fetch|get|list|download)\s+(?:all|every|the)?\s*(?:\d+\s+)?(?:html\s+)?(?:table|rows|products|listings|jobs|job postings|events|faqs|items|records|catalog|pricing tiers|pricing plans|contacts|structured data)\b/.test(
      q,
    ) ||
    /\b(?:(?:export|save|output|convert)\s+(?:to|as)|into)\s+(?:a\s+)?(?:csv|json|spreadsheet|markdown table)\b|\bas\s+a\s+(?:csv|json|spreadsheet|markdown table)\b/.test(
      q,
    );

  const concreteSiteExtraction =
    /\b(?:scrape\s+(?:all|the|this|prices|products|listings|jobs|tables?)|crawl\s+|(?:extract|pull|grab|collect)\s+(?:all|every|the)\s+(?:\d+\s+)?(?:html\s+)?(?:table|rows|products|listings|jobs|job postings|events|faqs|pricing tiers|pricing plans)|(?:export|save|output)\s+(?:to|as)\s+(?:csv|json|spreadsheet))\b/.test(
      q,
    );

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
