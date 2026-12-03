import { runPreflight } from "./preflight.ts";
import type { PreflightResult, QueryIntent } from "./preflight.ts";
import { mapHttpStatusToSourceStatus, parseRetryAfterMs, safeFetch, stripHtmlToText } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { slicePassages } from "./html.ts";
import type { RankedPassage } from "./html.ts";
import { redactSecrets, validateOutboundUrl, wrapUntrustedWebData } from "./security.ts";
import { pickHighestPriorityFailure } from "./source-status.ts";
import type { SourceStatus } from "./source-status.ts";
import { recordRunTelemetry } from "./state-store.ts";
import type { CircuitBreakerStore, CircuitState, ResponseCache } from "./state-store.ts";

export type SearchProviderId =
  | "hn-algolia"
  | "github-search"
  | "arxiv-search"
  | "openalex-search"
  | "pubmed-search"
  | "wikipedia-search"
  | "exa"
  | "serper"
  | "brave"
  | "tavily"
  | "jina-search"
  | "searxng";

export type SearchFreshness = "day" | "week" | "month" | "year";
export type SearchMode = "search" | "research";

export interface ProviderSpec {
  id: SearchProviderId;
  tier: 0 | 1;
  envKey: string | null;
  supportedIntents: readonly QueryIntent[];
}

export const SEARCH_PROVIDERS: readonly ProviderSpec[] = [
  { id: "exa", tier: 1, envKey: "EXA_API_KEY", supportedIntents: ["docs", "academic", "github", "general"] },
  { id: "serper", tier: 1, envKey: "SERPER_API_KEY", supportedIntents: ["security", "shopping", "general", "news"] },
  { id: "brave", tier: 1, envKey: "BRAVE_API_KEY", supportedIntents: ["general", "news", "community", "docs", "github", "security", "shopping"] },
  { id: "tavily", tier: 1, envKey: "TAVILY_API_KEY", supportedIntents: ["general", "docs", "academic", "news", "security"] },
  { id: "jina-search", tier: 1, envKey: "JINA_API_KEY", supportedIntents: ["general", "docs", "academic", "news", "community"] },
  { id: "searxng", tier: 1, envKey: "SEARXNG_INSTANCE_URL", supportedIntents: ["general", "news", "community", "docs", "security", "shopping"] },
  { id: "github-search", tier: 0, envKey: null, supportedIntents: ["github", "docs", "security"] },
  { id: "arxiv-search", tier: 0, envKey: null, supportedIntents: ["academic"] },
  { id: "openalex-search", tier: 0, envKey: null, supportedIntents: ["academic"] },
  { id: "pubmed-search", tier: 0, envKey: null, supportedIntents: ["academic"] },
  { id: "hn-algolia", tier: 0, envKey: null, supportedIntents: ["community", "news", "github", "general"] },
  { id: "wikipedia-search", tier: 0, envKey: null, supportedIntents: ["general", "academic", "docs"] },
] as const;

const SPAM_MIRROR_HOSTS = new Set([
  "gitmemory.com",
  "giters.com",
  "programmersought.com",
  "issuecloser.com",
  "bountysource.com",
  "codegrepper.com",
]);

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  provider: SearchProviderId;
  publishedAt?: string;
  wrappedSnippet?: string;
  rrfScore?: number;
  providersMatched?: SearchProviderId[];
  extractedText?: string;
  wrappedExtractedText?: string;
  extractStatus?: SourceStatus;
  passages?: RankedPassage[];
}

export interface ProviderRoutingDecision {
  provider: SearchProviderId;
  tier: 0 | 1;
  configured: boolean;
  circuitState: CircuitState;
  eligible: boolean;
  reason: string;
}

export interface RoutingExplanation {
  preflight: PreflightResult;
  orderedProviders: ProviderRoutingDecision[];
  eligibleOrder: SearchProviderId[];
}

export interface ProviderAttemptTelemetry {
  provider: SearchProviderId;
  tier: 0 | 1;
  status: SourceStatus;
  latencyMs: number;
  resultCount: number;
  hedged?: boolean;
  error?: string;
}

export interface SearchExecutionResult {
  query: string;
  sharpenedQuery: string;
  intent: QueryIntent;
  mode: SearchMode;
  recommendedSkill: PreflightResult["recommendedSkill"];
  sourceStatus: SourceStatus;
  fromCache: boolean;
  winnerProvider: SearchProviderId | null;
  providersUsed: SearchProviderId[];
  results: SearchHit[];
  attempts: ProviderAttemptTelemetry[];
  skippedProviders: ProviderRoutingDecision[];
}

export interface SearchOptions {
  env?: NodeJS.ProcessEnv;
  fetchFn?: FetchLike;
  circuitBreaker?: CircuitBreakerStore;
  cache?: ResponseCache;
  maxResults?: number;
  maxPerDomain?: number;
  maxAgeHours?: number;
  noCache?: boolean;
  hedgeMs?: number;
  timeoutMs?: number;
  tier0Only?: boolean;
  wrapUntrusted?: boolean;
  allowPrivateSearxng?: boolean;
  mode?: SearchMode;
  freshness?: SearchFreshness;
  includeDomains?: readonly string[];
  excludeDomains?: readonly string[];
  spans?: boolean;
  extractTopN?: number;
  telemetryPath?: string;
}

const INTENT_PROVIDER_ORDER: Record<QueryIntent, readonly SearchProviderId[]> = {
  docs: ["exa", "tavily", "brave", "serper", "searxng", "jina-search", "github-search", "wikipedia-search", "hn-algolia"],
  academic: ["arxiv-search", "exa", "tavily", "brave", "serper", "searxng", "openalex-search", "pubmed-search", "jina-search", "wikipedia-search", "hn-algolia"],
  github: ["github-search", "exa", "brave", "tavily", "serper", "searxng", "jina-search", "hn-algolia"],
  security: ["serper", "brave", "tavily", "exa", "searxng", "jina-search", "github-search", "hn-algolia"],
  shopping: ["serper", "brave", "tavily", "searxng", "exa", "jina-search", "hn-algolia", "wikipedia-search"],
  news: ["brave", "searxng", "tavily", "serper", "exa", "jina-search", "hn-algolia", "wikipedia-search"],
  community: ["hn-algolia", "brave", "searxng", "tavily", "exa", "serper", "jina-search", "github-search"],
  general: ["brave", "searxng", "tavily", "serper", "exa", "jina-search", "wikipedia-search", "hn-algolia", "github-search"],
};

const SPEC_MAP = new Map<SearchProviderId, ProviderSpec>(SEARCH_PROVIDERS.map((s) => [s.id, s]));

export function explainRouting(
  query: string,
  options: Pick<SearchOptions, "env" | "circuitBreaker" | "tier0Only"> = {},
): RoutingExplanation {
  const env = options.env ?? process.env;
  const preflight = runPreflight(query);
  const order = INTENT_PROVIDER_ORDER[preflight.intent] ?? INTENT_PROVIDER_ORDER.general;
  const decisions: ProviderRoutingDecision[] = [];
  const eligibleOrder: SearchProviderId[] = [];

  for (const id of order) {
    const spec = SPEC_MAP.get(id)!;
    if (options.tier0Only && spec.tier > 0) {
      decisions.push({
        provider: id,
        tier: spec.tier,
        configured: Boolean(spec.envKey && env[spec.envKey]?.trim()),
        circuitState: "closed",
        eligible: false,
        reason: "excluded-by-tier0-only",
      });
      continue;
    }

    const configured = spec.envKey === null ? true : Boolean(env[spec.envKey]?.trim());
    if (!configured) {
      decisions.push({
        provider: id,
        tier: spec.tier,
        configured: false,
        circuitState: "closed",
        eligible: false,
        reason: `skipped-unconfigured (${spec.envKey} missing)`,
      });
      continue;
    }

    const cbStatus = options.circuitBreaker?.canRequest(id) ?? {
      allowed: true,
      state: "closed" as CircuitState,
      retryAfterMs: 0,
    };

    if (!cbStatus.allowed) {
      decisions.push({
        provider: id,
        tier: spec.tier,
        configured: true,
        circuitState: cbStatus.state,
        eligible: false,
        reason: `circuit-open (retry after ${Math.ceil(cbStatus.retryAfterMs / 1000)}s)`,
      });
      continue;
    }

    decisions.push({
      provider: id,
      tier: spec.tier,
      configured: true,
      circuitState: cbStatus.state,
      eligible: true,
      reason: cbStatus.state === "half_open" ? "half-open-probe" : "ready",
    });
    eligibleOrder.push(id);
  }

  return {
    preflight,
    orderedProviders: decisions,
    eligibleOrder,
  };
}

function isSpamMirrorHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (SPAM_MIRROR_HOSTS.has(lower)) {
    return true;
  }
  for (const spam of SPAM_MIRROR_HOSTS) {
    if (lower.endsWith(`.${spam}`)) {
      return true;
    }
  }
  return false;
}

function hostMatchesAnyDomain(hostname: string, domains: readonly string[]): boolean {
  const lower = hostname.toLowerCase();
  return domains.some((raw) => {
    const d = raw.trim().toLowerCase().replace(/^www\./, "");
    if (!d) return false;
    return lower === d || lower.endsWith(`.${d}`);
  });
}

function freshnessDays(freshness?: SearchFreshness): number | null {
  if (freshness === "day") return 1;
  if (freshness === "week") return 7;
  if (freshness === "month") return 30;
  if (freshness === "year") return 365;
  return null;
}

export interface FilterCapOptions {
  includeDomains?: readonly string[];
  excludeDomains?: readonly string[];
  freshnessCutoffMs?: number | null;
}

export async function filterAndCapResults(
  hits: readonly SearchHit[],
  maxResults: number,
  maxPerDomain: number,
  filterOptions: FilterCapOptions = {},
): Promise<SearchHit[]> {
  const out: SearchHit[] = [];
  const domainCounts = new Map<string, number>();
  const seenUrls = new Set<string>();
  const includeDomains = (filterOptions.includeDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  const excludeDomains = (filterOptions.excludeDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  const cutoffMs = filterOptions.freshnessCutoffMs ?? null;

  for (const hit of hits) {
    if (!hit.url) continue;
    let normalized: string;
    try {
      normalized = await validateOutboundUrl(hit.url);
    } catch {
      continue;
    }
    const host = new URL(normalized).hostname.toLowerCase();
    if (isSpamMirrorHost(host)) {
      continue;
    }
    if (includeDomains.length > 0 && !hostMatchesAnyDomain(host, includeDomains)) {
      continue;
    }
    if (excludeDomains.length > 0 && hostMatchesAnyDomain(host, excludeDomains)) {
      continue;
    }
    if (cutoffMs !== null && hit.publishedAt) {
      const pubMs = Date.parse(hit.publishedAt);
      if (!Number.isNaN(pubMs) && pubMs < cutoffMs) {
        continue;
      }
    }
    if (seenUrls.has(normalized)) {
      continue;
    }
    const count = domainCounts.get(host) ?? 0;
    if (count >= maxPerDomain) {
      continue;
    }
    seenUrls.add(normalized);
    domainCounts.set(host, count + 1);
    out.push({ ...hit, url: normalized });
    if (out.length >= maxResults) {
      break;
    }
  }
  return out;
}

function parseArxivAtom(xml: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
  for (const entry of entries) {
    const idMatch = /<id>([^<]+)<\/id>/i.exec(entry);
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(entry);
    const summaryMatch = /<summary>([\s\S]*?)<\/summary>/i.exec(entry);
    const publishedMatch = /<published>([^<]+)<\/published>/i.exec(entry);
    const url = idMatch?.[1]?.trim();
    if (!url) continue;
    hits.push({
      title: (titleMatch?.[1] ?? url).replace(/\s+/g, " ").trim(),
      url,
      snippet: (summaryMatch?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
      provider: "arxiv-search",
      publishedAt: publishedMatch?.[1]?.trim(),
    });
  }
  return hits;
}

interface ProviderRawOutcome {
  provider: SearchProviderId;
  tier: 0 | 1;
  status: SourceStatus;
  hits: SearchHit[];
  latencyMs: number;
  retryAfterMs?: number;
  error?: string;
}

interface ProviderQueryConfig {
  freshness?: SearchFreshness;
  includeDomains?: readonly string[];
  excludeDomains?: readonly string[];
}

function appendDomainOperators(query: string, includeDomains?: readonly string[], excludeDomains?: readonly string[]): string {
  const parts = [query];
  const inc = (includeDomains ?? []).map((d) => d.trim()).filter(Boolean);
  const exc = (excludeDomains ?? []).map((d) => d.trim()).filter(Boolean);
  if (inc.length === 1) {
    parts.push(`site:${inc[0]}`);
  } else if (inc.length > 1 && inc.length <= 4) {
    parts.push(`(${inc.map((d) => `site:${d}`).join(" OR ")})`);
  }
  for (const d of exc.slice(0, 4)) {
    parts.push(`-site:${d}`);
  }
  return parts.join(" ");
}

async function querySingleProvider(
  provider: SearchProviderId,
  query: string,
  maxResults: number,
  env: NodeJS.ProcessEnv,
  fetchFn: FetchLike,
  signal: AbortSignal,
  allowPrivateSearxng: boolean,
  queryConfig: ProviderQueryConfig = {},
): Promise<ProviderRawOutcome> {
  const spec = SPEC_MAP.get(provider)!;
  const started = Date.now();
  try {
    let url = "";
    const init: RequestInit = { method: "GET", signal, headers: {} };
    const fDays = freshnessDays(queryConfig.freshness);
    const cutoffDate = fDays !== null ? new Date(Date.now() - fDays * 86_400_000) : null;
    const opQuery = appendDomainOperators(query, queryConfig.includeDomains, queryConfig.excludeDomains);

    if (provider === "hn-algolia") {
      url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${maxResults}`;
      if (cutoffDate) {
        url += `&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor(cutoffDate.getTime() / 1000)}`)}`;
      }
    } else if (provider === "github-search") {
      url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${maxResults}`;
      init.headers = { Accept: "application/vnd.github+json", "User-Agent": "open-web-skills/0.1" };
    } else if (provider === "arxiv-search") {
      url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${maxResults}`;
    } else if (provider === "openalex-search") {
      url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${maxResults}`;
      if (cutoffDate) {
        url += `&filter=from_publication_date:${cutoffDate.toISOString().slice(0, 10)}`;
      }
      init.headers = { "User-Agent": "open-web-skills/0.1 (mailto:research@example.org)" };
    } else if (provider === "pubmed-search") {
      url = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmode=json&retmax=${maxResults}`;
      if (fDays !== null) {
        url += `&reldate=${fDays}&datetype=pdat`;
      }
    } else if (provider === "wikipedia-search") {
      url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${maxResults}&format=json`;
      init.headers = { "User-Agent": "open-web-skills/0.1" };
    } else if (provider === "brave") {
      url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(opQuery)}&count=${maxResults}`;
      if (queryConfig.freshness) {
        const braveMap: Record<SearchFreshness, string> = { day: "pd", week: "pw", month: "pm", year: "py" };
        url += `&freshness=${braveMap[queryConfig.freshness]}`;
      }
      init.headers = { Accept: "application/json", "X-Subscription-Token": env.BRAVE_API_KEY!.trim() };
    } else if (provider === "serper") {
      url = "https://google.serper.dev/search";
      init.method = "POST";
      init.headers = { "Content-Type": "application/json", "X-API-KEY": env.SERPER_API_KEY!.trim() };
      const bodyObj: Record<string, unknown> = { q: opQuery, num: maxResults };
      if (queryConfig.freshness) {
        const serperMap: Record<SearchFreshness, string> = { day: "qdr:d", week: "qdr:w", month: "qdr:m", year: "qdr:y" };
        bodyObj.tbs = serperMap[queryConfig.freshness];
      }
      init.body = JSON.stringify(bodyObj);
    } else if (provider === "exa") {
      url = "https://api.exa.ai/search";
      init.method = "POST";
      init.headers = { "Content-Type": "application/json", "x-api-key": env.EXA_API_KEY!.trim() };
      const bodyObj: Record<string, unknown> = { query, numResults: maxResults, type: "auto" };
      if (cutoffDate) bodyObj.startPublishedDate = cutoffDate.toISOString();
      if (queryConfig.includeDomains?.length) bodyObj.includeDomains = [...queryConfig.includeDomains];
      if (queryConfig.excludeDomains?.length) bodyObj.excludeDomains = [...queryConfig.excludeDomains];
      init.body = JSON.stringify(bodyObj);
    } else if (provider === "tavily") {
      url = "https://api.tavily.com/search";
      init.method = "POST";
      init.headers = { "Content-Type": "application/json" };
      const bodyObj: Record<string, unknown> = { api_key: env.TAVILY_API_KEY!.trim(), query, max_results: maxResults };
      if (fDays !== null) bodyObj.days = fDays;
      if (queryConfig.includeDomains?.length) bodyObj.include_domains = [...queryConfig.includeDomains];
      if (queryConfig.excludeDomains?.length) bodyObj.exclude_domains = [...queryConfig.excludeDomains];
      init.body = JSON.stringify(bodyObj);
    } else if (provider === "jina-search") {
      url = `https://s.jina.ai/?q=${encodeURIComponent(opQuery)}`;
      init.headers = {
        Accept: "application/json",
        Authorization: `Bearer ${env.JINA_API_KEY!.trim()}`,
      };
    } else if (provider === "searxng") {
      const base = await validateOutboundUrl(env.SEARXNG_INSTANCE_URL!.trim(), {
        allowPrivate: allowPrivateSearxng,
      });
      const baseUrl = new URL(base);
      baseUrl.pathname = `${baseUrl.pathname.replace(/\/+$/, "")}/search`;
      baseUrl.searchParams.set("q", opQuery);
      baseUrl.searchParams.set("format", "json");
      if (queryConfig.freshness) {
        baseUrl.searchParams.set("time_range", queryConfig.freshness);
      }
      url = baseUrl.toString();
    }

    const res = await fetchFn(url, init);
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const status = mapHttpStatusToSourceStatus(res.status);
      const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? undefined;
      return {
        provider,
        tier: spec.tier,
        status,
        hits: [],
        latencyMs,
        retryAfterMs,
        error: `HTTP ${res.status}`,
      };
    }

    if (provider === "arxiv-search") {
      const xml = await res.text();
      const hits = parseArxivAtom(xml);
      return {
        provider,
        tier: spec.tier,
        status: hits.length > 0 ? "ok" : "no-results",
        hits,
        latencyMs,
      };
    }

    const data = (await res.json()) as Record<string, unknown>;
    let hits: SearchHit[] = [];

    if (provider === "hn-algolia") {
      const items = (data.hits as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => {
        const rawUrl =
          (typeof item.url === "string" && item.url.trim()) ||
          (typeof item.story_url === "string" && item.story_url.trim()) ||
          (item.objectID !== undefined && item.objectID !== null
            ? `https://news.ycombinator.com/item?id=${String(item.objectID)}`
            : "");
        const rawTitle =
          (typeof item.title === "string" && item.title.trim()) ||
          (typeof item.story_title === "string" && item.story_title.trim()) ||
          "Hacker News item";
        return {
          title: rawTitle,
          url: rawUrl,
          snippet: String(item.story_text ?? item.comment_text ?? rawTitle ?? "").slice(0, 400),
          provider,
          publishedAt: item.created_at ? String(item.created_at) : undefined,
        };
      });
    } else if (provider === "github-search") {
      const items = (data.items as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.full_name ?? item.name ?? "GitHub repository"),
        url: String(item.html_url ?? ""),
        snippet: String(item.description ?? ""),
        provider,
        publishedAt: item.updated_at ? String(item.updated_at) : undefined,
      }));
    } else if (provider === "wikipedia-search") {
      const queryObj = (data.query as Record<string, unknown> | undefined) ?? {};
      const items = (queryObj.search as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => {
        const title = String(item.title ?? "");
        return {
          title,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}`,
          snippet: stripHtmlToText(String(item.snippet ?? "")),
          provider,
          publishedAt: item.timestamp ? String(item.timestamp) : undefined,
        };
      });
    } else if (provider === "brave") {
      const web = (data.web as Record<string, unknown> | undefined) ?? {};
      const items = (web.results as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.title ?? ""),
        url: String(item.url ?? ""),
        snippet: String(item.description ?? ""),
        provider,
      }));
    } else if (provider === "serper") {
      const items = (data.organic as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.title ?? ""),
        url: String(item.link ?? ""),
        snippet: String(item.snippet ?? ""),
        provider,
      }));
    } else if (provider === "exa") {
      const items = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.title ?? item.url ?? ""),
        url: String(item.url ?? ""),
        snippet: String(item.text ?? item.snippet ?? "").slice(0, 400),
        provider,
        publishedAt: item.publishedDate ? String(item.publishedDate) : undefined,
      }));
    } else if (provider === "tavily") {
      const items = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.title ?? ""),
        url: String(item.url ?? ""),
        snippet: String(item.content ?? ""),
        provider,
      }));
    } else if (provider === "jina-search") {
      const items = (data.data as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.title ?? ""),
        url: String(item.url ?? ""),
        snippet: String(item.description ?? item.content ?? "").slice(0, 400),
        provider,
      }));
    } else if (provider === "openalex-search") {
      const items = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => {
        const primaryLoc = item.primary_location as Record<string, unknown> | undefined;
        const rawUrl =
          (typeof primaryLoc?.landing_page_url === "string" && primaryLoc.landing_page_url) ||
          (typeof item.doi === "string" && item.doi) ||
          (typeof item.id === "string" && item.id) ||
          "";
        return {
          title: String(item.display_name ?? item.title ?? "OpenAlex work"),
          url: rawUrl,
          snippet: `Year: ${item.publication_year ?? "n/a"}, Citations: ${item.cited_by_count ?? 0}`,
          provider,
          publishedAt: item.publication_date ? String(item.publication_date) : undefined,
        };
      });
    } else if (provider === "pubmed-search") {
      const esearch = (data.esearchresult as Record<string, unknown> | undefined) ?? {};
      const idList = (esearch.idlist as Array<string> | undefined) ?? [];
      hits = idList.map((pmid) => ({
        title: `PubMed PMID:${pmid}`,
        url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        snippet: `PubMed article ID ${pmid}`,
        provider,
      }));
    } else if (provider === "searxng") {
      const items = (data.results as Array<Record<string, unknown>> | undefined) ?? [];
      hits = items.map((item) => ({
        title: String(item.title ?? ""),
        url: String(item.url ?? ""),
        snippet: String(item.content ?? ""),
        provider,
      }));
    }

    return {
      provider,
      tier: spec.tier,
      status: hits.length > 0 ? "ok" : "no-results",
      hits,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    const isAbort = (err instanceof Error && err.name === "AbortError") || /aborted|timed out/i.test(msg);
    return {
      provider,
      tier: spec.tier,
      status: isAbort ? "timeout" : "unreachable",
      hits: [],
      latencyMs,
      error: msg,
    };
  }
}

function fuseRankedHits(outcomes: readonly ProviderRawOutcome[]): SearchHit[] {
  const RRF_K = 60;
  const byUrl = new Map<string, { hit: SearchHit; score: number; providers: Set<SearchProviderId> }>();

  for (const outcome of outcomes) {
    if (outcome.status !== "ok") continue;
    outcome.hits.forEach((hit, rank) => {
      const key = hit.url.trim();
      if (!key) return;
      const contrib = 1 / (RRF_K + rank + 1);
      const existing = byUrl.get(key);
      if (existing) {
        existing.score += contrib;
        existing.providers.add(outcome.provider);
        if (hit.snippet.length > existing.hit.snippet.length) {
          existing.hit = { ...existing.hit, snippet: hit.snippet };
        }
      } else {
        byUrl.set(key, {
          hit: { ...hit },
          score: contrib,
          providers: new Set([outcome.provider]),
        });
      }
    });
  }

  return [...byUrl.values()]
    .sort((a, b) => b.score - a.score)
    .map((entry) => ({
      ...entry.hit,
      rrfScore: Math.round(entry.score * 10_000) / 10_000,
      providersMatched: [...entry.providers],
    }));
}

export async function hedgedSearch(query: string, options: SearchOptions = {}): Promise<SearchExecutionResult> {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? fetch;
  const maxResults = options.maxResults ?? 6;
  const maxPerDomain = options.maxPerDomain ?? 2;
  const hedgeMs = options.hedgeMs ?? 2500;
  const timeoutMs = options.timeoutMs ?? 8000;
  const mode: SearchMode = options.mode ?? "search";
  const allowPrivateSearxng = options.allowPrivateSearxng ?? (env.SEARXNG_ALLOW_PRIVATE?.trim() === "1");
  const includeDomains = [...(options.includeDomains ?? [])];
  const excludeDomains = [...(options.excludeDomains ?? [])];
  const fDays = freshnessDays(options.freshness);
  const freshnessCutoffMs = fDays !== null ? Date.now() - fDays * 86_400_000 : null;
  const filterCapOptions: FilterCapOptions = { includeDomains, excludeDomains, freshnessCutoffMs };
  const queryConfig: ProviderQueryConfig = {
    freshness: options.freshness,
    includeDomains,
    excludeDomains,
  };

  const plan = explainRouting(query, {
    env,
    circuitBreaker: options.circuitBreaker,
    tier0Only: options.tier0Only,
  });

  const cacheKey = `search:${JSON.stringify({
    intent: plan.preflight.intent,
    q: plan.preflight.sharpenedQuery,
    maxResults,
    maxPerDomain,
    t0: Boolean(options.tier0Only),
    mode,
    extractTopN: mode === "research" ? (options.extractTopN ?? 3) : null,
    freshness: options.freshness ?? null,
    inc: includeDomains,
    exc: excludeDomains,
    spans: Boolean(options.spans),
  })}`;

  if (options.cache && !options.noCache) {
    const cached = options.cache.get<SearchExecutionResult>(cacheKey, options.maxAgeHours);
    if (cached.hit) {
      const wrappedResults = options.wrapUntrusted
        ? cached.value.results.map((r) => ({
            ...r,
            wrappedSnippet: wrapUntrustedWebData(r.url, r.snippet),
            wrappedExtractedText: r.extractedText ? wrapUntrustedWebData(r.url, r.extractedText) : undefined,
          }))
        : cached.value.results;
      return {
        ...cached.value,
        fromCache: true,
        results: wrappedResults,
      };
    }
  }

  const attempts: ProviderAttemptTelemetry[] = [];
  const skippedProviders = plan.orderedProviders.filter((d) => !d.eligible);
  const candidates = [...plan.eligibleOrder];

  const recordOutcome = (outcome: ProviderRawOutcome, hedged = false): void => {
    attempts.push({
      provider: outcome.provider,
      tier: outcome.tier,
      status: outcome.status,
      latencyMs: outcome.latencyMs,
      resultCount: outcome.hits.length,
      hedged,
      error: outcome.error,
    });
    if (outcome.status === "ok" || outcome.status === "no-results") {
      options.circuitBreaker?.recordSuccess(outcome.provider);
    } else {
      options.circuitBreaker?.recordFailure(outcome.provider, outcome.status, outcome.retryAfterMs);
    }
    if (options.telemetryPath) {
      recordRunTelemetry(
        {
          timestamp: new Date().toISOString(),
          kind: "search",
          provider: outcome.provider,
          sourceStatus: outcome.status,
          latencyMs: outcome.latencyMs,
          detail: outcome.error,
        },
        options.telemetryPath,
      );
    }
  };

  let winnerProvider: SearchProviderId | null = null;
  let winningHits: SearchHit[] = [];
  const providersUsed: SearchProviderId[] = [];

  const tryAcceptWinner = async (outcome: ProviderRawOutcome, hedged: boolean): Promise<boolean> => {
    if (outcome.status !== "ok" || outcome.hits.length === 0) {
      recordOutcome(outcome, hedged);
      return false;
    }
    const filtered = await filterAndCapResults(outcome.hits, maxResults, maxPerDomain, filterCapOptions);
    if (filtered.length === 0) {
      recordOutcome({ ...outcome, status: "no-results", hits: [] }, hedged);
      return false;
    }
    recordOutcome(outcome, hedged);
    winnerProvider = outcome.provider;
    providersUsed.push(outcome.provider);
    winningHits = filtered;
    return true;
  };

  const launchProvider = (id: SearchProviderId) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error(`Provider ${id} timed out after ${timeoutMs}ms`)), timeoutMs);
    const promise = querySingleProvider(
      id,
      plan.preflight.sharpenedQuery,
      maxResults * 2,
      env,
      fetchFn,
      ctrl.signal,
      allowPrivateSearxng,
      queryConfig,
    ).finally(() => clearTimeout(timer));
    return { id, ctrl, promise };
  };

  if (mode === "research" && candidates.length > 0) {
    const parallelPool = candidates.slice(0, Math.min(3, candidates.length)).map((id) => launchProvider(id));
    const settled = await Promise.all(parallelPool.map((p) => p.promise));
    for (const outcome of settled) {
      recordOutcome(outcome, false);
      if (outcome.status === "ok" && outcome.hits.length > 0) {
        providersUsed.push(outcome.provider);
      }
    }
    const fused = fuseRankedHits(settled);
    winningHits = await filterAndCapResults(fused, maxResults, maxPerDomain, filterCapOptions);
    winnerProvider = providersUsed[0] ?? null;

    const extractCount = Math.min(options.extractTopN ?? 3, winningHits.length);
    for (let i = 0; i < extractCount; i++) {
      const hit = winningHits[i];
      try {
        const fetched = await safeFetch(hit.url, {
          fetchFn,
          timeoutMs,
          cache: options.cache,
          maxAgeHours: options.maxAgeHours,
          noCache: options.noCache,
          useDefuddle: false,
          spans: options.spans,
          query: plan.preflight.sharpenedQuery,
        });
        const excerptText = fetched.ok ? fetched.text.slice(0, 4000) : "";
        winningHits[i] = {
          ...hit,
          extractStatus: fetched.sourceStatus,
          extractedText: excerptText || undefined,
          passages: fetched.passages,
        };
      } catch {
        winningHits[i] = { ...hit, extractStatus: "unreachable" };
      }
    }
  } else {
    let idx = 0;
    while (idx < candidates.length && !winnerProvider) {
      const primary = launchProvider(candidates[idx]);

      let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
      const hedgeFired = new Promise<"hedge">((resolve) => {
        hedgeTimer = setTimeout(() => resolve("hedge"), hedgeMs);
      });

      const firstEvent = await Promise.race([
        primary.promise.then((res) => ({ kind: "done" as const, res })),
        hedgeFired.then(() => ({ kind: "hedge" as const })),
      ]);

      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
      }

      if (firstEvent.kind === "done") {
        if (await tryAcceptWinner(firstEvent.res, false)) {
          break;
        }
        idx += 1;
        continue;
      }

      // Hedge delay elapsed while primary is still running
      if (idx + 1 >= candidates.length) {
        const primaryOutcome = await primary.promise;
        await tryAcceptWinner(primaryOutcome, false);
        break;
      }

      const secondary = launchProvider(candidates[idx + 1]);
      const wrappedPrimary = primary.promise.then((res) => ({ slot: "primary" as const, res }));
      const wrappedSecondary = secondary.promise.then((res) => ({ slot: "secondary" as const, res }));

      const firstFinished = await Promise.race([wrappedPrimary, wrappedSecondary]);
      if (await tryAcceptWinner(firstFinished.res, firstFinished.slot === "secondary")) {
        if (firstFinished.slot === "primary") {
          secondary.ctrl.abort(new Error("Hedge lost race"));
          await secondary.promise.catch(() => undefined);
        } else {
          primary.ctrl.abort(new Error("Primary lost hedge race"));
          await primary.promise.catch(() => undefined);
        }
        break;
      }

      const remaining = firstFinished.slot === "primary" ? secondary : primary;
      const remainingOutcome = await remaining.promise;
      if (await tryAcceptWinner(remainingOutcome, firstFinished.slot === "primary")) {
        break;
      }

      idx += 2;
    }
  }

  const withSpans = options.spans
    ? winningHits.map((h) => ({
        ...h,
        passages: h.passages ?? slicePassages(h.extractedText ?? h.snippet, plan.preflight.sharpenedQuery, 2),
      }))
    : winningHits;

  const finalHits = options.wrapUntrusted
    ? withSpans.map((h) => ({
        ...h,
        wrappedSnippet: wrapUntrustedWebData(h.url, h.snippet),
        wrappedExtractedText: h.extractedText ? wrapUntrustedWebData(h.url, h.extractedText) : undefined,
      }))
    : withSpans;

  let sourceStatus: SourceStatus;
  if (finalHits.length > 0) {
    sourceStatus = "ok";
  } else if (attempts.length === 0) {
    sourceStatus = "skipped-unconfigured";
  } else {
    sourceStatus = pickHighestPriorityFailure(attempts.map((a) => a.status));
    if (sourceStatus === "ok") {
      sourceStatus = "no-results";
    }
  }

  const result: SearchExecutionResult = {
    query,
    sharpenedQuery: plan.preflight.sharpenedQuery,
    intent: plan.preflight.intent,
    mode,
    recommendedSkill: plan.preflight.recommendedSkill,
    sourceStatus,
    fromCache: false,
    winnerProvider,
    providersUsed,
    results: finalHits,
    attempts,
    skippedProviders,
  };

  if (sourceStatus === "ok" && options.cache && !options.noCache) {
    options.cache.set(cacheKey, result);
  }

  return result;
}
