import { runPreflight } from "./preflight.ts";
import type { PreflightResult, QueryIntent } from "./preflight.ts";
import { mapHttpStatusToSourceStatus, parseRetryAfterMs, stripHtmlToText } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { redactSecrets, validateOutboundUrl, wrapUntrustedWebData } from "./security.ts";
import { pickHighestPriorityFailure } from "./source-status.ts";
import type { SourceStatus } from "./source-status.ts";
import type { CircuitBreakerStore, CircuitState, ResponseCache } from "./state-store.ts";

export type SearchProviderId =
  | "hn-algolia"
  | "github-search"
  | "arxiv-search"
  | "wikipedia-search"
  | "exa"
  | "serper"
  | "brave"
  | "tavily"
  | "searxng";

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
  { id: "searxng", tier: 1, envKey: "SEARXNG_INSTANCE_URL", supportedIntents: ["general", "news", "community", "docs", "security", "shopping"] },
  { id: "github-search", tier: 0, envKey: null, supportedIntents: ["github", "docs", "security"] },
  { id: "arxiv-search", tier: 0, envKey: null, supportedIntents: ["academic"] },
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
  recommendedSkill: PreflightResult["recommendedSkill"];
  sourceStatus: SourceStatus;
  fromCache: boolean;
  winnerProvider: SearchProviderId | null;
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
}

const INTENT_PROVIDER_ORDER: Record<QueryIntent, readonly SearchProviderId[]> = {
  docs: ["exa", "tavily", "brave", "serper", "searxng", "github-search", "wikipedia-search", "hn-algolia"],
  academic: ["arxiv-search", "exa", "tavily", "brave", "serper", "searxng", "wikipedia-search", "hn-algolia"],
  github: ["github-search", "exa", "brave", "tavily", "serper", "searxng", "hn-algolia"],
  security: ["serper", "brave", "tavily", "exa", "searxng", "github-search", "hn-algolia"],
  shopping: ["serper", "brave", "tavily", "searxng", "exa", "hn-algolia", "wikipedia-search"],
  news: ["brave", "searxng", "tavily", "serper", "exa", "hn-algolia", "wikipedia-search"],
  community: ["hn-algolia", "brave", "searxng", "tavily", "exa", "serper", "github-search"],
  general: ["brave", "searxng", "tavily", "serper", "exa", "wikipedia-search", "hn-algolia", "github-search"],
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

export async function filterAndCapResults(
  hits: readonly SearchHit[],
  maxResults: number,
  maxPerDomain: number,
): Promise<SearchHit[]> {
  const out: SearchHit[] = [];
  const domainCounts = new Map<string, number>();
  const seenUrls = new Set<string>();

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

async function querySingleProvider(
  provider: SearchProviderId,
  query: string,
  maxResults: number,
  env: NodeJS.ProcessEnv,
  fetchFn: FetchLike,
  signal: AbortSignal,
  allowPrivateSearxng: boolean,
): Promise<ProviderRawOutcome> {
  const spec = SPEC_MAP.get(provider)!;
  const started = Date.now();
  try {
    let url = "";
    const init: RequestInit = { method: "GET", signal, headers: {} };

    if (provider === "hn-algolia") {
      url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${maxResults}`;
    } else if (provider === "github-search") {
      url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${maxResults}`;
      init.headers = { Accept: "application/vnd.github+json", "User-Agent": "open-web-skills/0.1" };
    } else if (provider === "arxiv-search") {
      url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${maxResults}`;
    } else if (provider === "wikipedia-search") {
      url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${maxResults}&format=json`;
      init.headers = { "User-Agent": "open-web-skills/0.1" };
    } else if (provider === "brave") {
      url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
      init.headers = { Accept: "application/json", "X-Subscription-Token": env.BRAVE_API_KEY!.trim() };
    } else if (provider === "serper") {
      url = "https://google.serper.dev/search";
      init.method = "POST";
      init.headers = { "Content-Type": "application/json", "X-API-KEY": env.SERPER_API_KEY!.trim() };
      init.body = JSON.stringify({ q: query, num: maxResults });
    } else if (provider === "exa") {
      url = "https://api.exa.ai/search";
      init.method = "POST";
      init.headers = { "Content-Type": "application/json", "x-api-key": env.EXA_API_KEY!.trim() };
      init.body = JSON.stringify({ query, numResults: maxResults, type: "auto" });
    } else if (provider === "tavily") {
      url = "https://api.tavily.com/search";
      init.method = "POST";
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify({ api_key: env.TAVILY_API_KEY!.trim(), query, max_results: maxResults });
    } else if (provider === "searxng") {
      const base = await validateOutboundUrl(env.SEARXNG_INSTANCE_URL!.trim(), {
        allowPrivate: allowPrivateSearxng,
      });
      const baseUrl = new URL(base);
      baseUrl.pathname = `${baseUrl.pathname.replace(/\/+$/, "")}/search`;
      baseUrl.searchParams.set("q", query);
      baseUrl.searchParams.set("format", "json");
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

export async function hedgedSearch(query: string, options: SearchOptions = {}): Promise<SearchExecutionResult> {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? fetch;
  const maxResults = options.maxResults ?? 6;
  const maxPerDomain = options.maxPerDomain ?? 2;
  const hedgeMs = options.hedgeMs ?? 2500;
  const timeoutMs = options.timeoutMs ?? 8000;
  const allowPrivateSearxng = options.allowPrivateSearxng ?? false;

  const plan = explainRouting(query, {
    env,
    circuitBreaker: options.circuitBreaker,
    tier0Only: options.tier0Only,
  });

  const cacheKey = `search:${plan.preflight.intent}:${plan.preflight.sharpenedQuery}:${maxResults}:${options.tier0Only ? "t0" : "auto"}`;
  if (options.cache && !options.noCache) {
    const cached = options.cache.get<SearchExecutionResult>(cacheKey, options.maxAgeHours);
    if (cached.hit) {
      const wrappedResults = options.wrapUntrusted
        ? cached.value.results.map((r) => ({ ...r, wrappedSnippet: wrapUntrustedWebData(r.url, r.snippet) }))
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
  };

  let winnerProvider: SearchProviderId | null = null;
  let winningHits: SearchHit[] = [];

  const tryAcceptWinner = async (outcome: ProviderRawOutcome, hedged: boolean): Promise<boolean> => {
    if (outcome.status !== "ok" || outcome.hits.length === 0) {
      recordOutcome(outcome, hedged);
      return false;
    }
    const filtered = await filterAndCapResults(outcome.hits, maxResults, maxPerDomain);
    if (filtered.length === 0) {
      recordOutcome({ ...outcome, status: "no-results", hits: [] }, hedged);
      return false;
    }
    recordOutcome(outcome, hedged);
    winnerProvider = outcome.provider;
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
    ).finally(() => clearTimeout(timer));
    return { id, ctrl, promise };
  };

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

  const finalHits = options.wrapUntrusted
    ? winningHits.map((h) => ({ ...h, wrappedSnippet: wrapUntrustedWebData(h.url, h.snippet) }))
    : winningHits;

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
    recommendedSkill: plan.preflight.recommendedSkill,
    sourceStatus,
    fromCache: false,
    winnerProvider,
    results: finalHits,
    attempts,
    skippedProviders,
  };

  if (sourceStatus === "ok" && options.cache && !options.noCache) {
    options.cache.set(cacheKey, result);
  }

  return result;
}
