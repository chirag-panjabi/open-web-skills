import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { mapHttpStatusToSourceStatus, safeFetch } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { getDefaultMonitorsDir } from "./monitor.ts";
import type { MonitorHistoryEntry } from "./monitor.ts";
import { loadDomainQuirks } from "./quirks.ts";
import { redactSecrets, validateOutboundUrl } from "./security.ts";
import type { ValidateUrlOptions } from "./security.ts";
import { pickHighestPriorityFailure } from "./source-status.ts";
import type { DoctorReadinessState, SourceStatus } from "./source-status.ts";
import { CircuitBreakerStore, getDefaultTelemetryPath, readRunTelemetry } from "./state-store.ts";
import type { RunTelemetryEvent } from "./state-store.ts";

export interface ProbeItem {
  name: string;
  tier: 0 | 1 | 2;
  kind: "binary" | "env";
  state: DoctorReadinessState;
  detail: string;
}

export interface DoctorReport {
  timestamp: string;
  nodeVersion: string;
  tier0Ready: boolean;
  items: ProbeItem[];
}

const TIER0_BINS = [
  { name: "node", args: ["--version"] },
  { name: "python3", args: ["--version"] },
  { name: "gh", args: ["--version"] },
  { name: "defuddle", args: ["--version"] },
  { name: "yt-dlp", args: ["--version"] },
  { name: "agent-browser", args: ["--version"] },
] as const;

const ENV_CAPABILITIES = [
  { name: "BRAVE_API_KEY", tier: 1 as const },
  { name: "SERPER_API_KEY", tier: 1 as const },
  { name: "EXA_API_KEY", tier: 1 as const },
  { name: "TAVILY_API_KEY", tier: 1 as const },
  { name: "JINA_API_KEY", tier: 1 as const },
  { name: "SEARXNG_INSTANCE_URL", tier: 1 as const },
  { name: "FIRECRAWL_API_KEY", tier: 2 as const },
  { name: "PARALLEL_API_KEY", tier: 2 as const },
  { name: "DATAFORSEO_LOGIN", tier: 2 as const },
] as const;

function probeBinary(name: string, args: readonly string[]): ProbeItem {
  const res = spawnSync(name, args, {
    shell: false,
    encoding: "utf-8",
    timeout: 4000,
  });

  if (res.error) {
    const code = (res.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return {
        name,
        tier: 0,
        kind: "binary",
        state: "COULD BE ON",
        detail: "Binary not installed on PATH",
      };
    }
    return {
      name,
      tier: 0,
      kind: "binary",
      state: "NOT WORKING",
      detail: `Execution failed: ${code ?? res.error.message}`,
    };
  }

  if (res.status === 0) {
    const firstLine = (res.stdout || res.stderr || "").trim().split("\n")[0] || "ok";
    return {
      name,
      tier: 0,
      kind: "binary",
      state: "WORKING",
      detail: firstLine,
    };
  }

  return {
    name,
    tier: 0,
    kind: "binary",
    state: "NOT WORKING",
    detail: `Exited with status ${res.status}`,
  };
}

export function runDoctor(env: NodeJS.ProcessEnv = process.env): DoctorReport {
  const items: ProbeItem[] = [];

  for (const bin of TIER0_BINS) {
    items.push(probeBinary(bin.name, bin.args));
  }

  for (const cap of ENV_CAPABILITIES) {
    const present = Boolean(env[cap.name]?.trim());
    items.push({
      name: cap.name,
      tier: cap.tier,
      kind: "env",
      state: present ? "TURNED ON - UNVERIFIED" : "COULD BE ON",
      detail: present ? "Configured in environment (value hidden)" : "Not configured",
    });
  }

  return {
    timestamp: new Date().toISOString(),
    nodeVersion: process.version,
    tier0Ready: true,
    items,
  };
}

export interface LiveProbeResult {
  name: string;
  tier: 0 | 1;
  url: string;
  state: DoctorReadinessState;
  sourceStatus: SourceStatus;
  detail: string;
}

export interface LiveDoctorReport extends DoctorReport {
  quirksLoaded: number;
  openCircuits: string[];
  liveProbes: LiveProbeResult[];
}

export interface LiveDoctorOptions {
  env?: NodeJS.ProcessEnv;
  fetchFn?: FetchLike;
  lookupFn?: ValidateUrlOptions["lookupFn"];
  quirksDir?: string;
  stateFilePath?: string;
  allowPrivateSearxng?: boolean;
}

export async function runDoctorLive(options: LiveDoctorOptions = {}): Promise<LiveDoctorReport> {
  const env = options.env ?? process.env;
  const base = runDoctor(env);
  const quirks = loadDomainQuirks(options.quirksDir);
  const cb = new CircuitBreakerStore({ stateFilePath: options.stateFilePath });
  const cbSnap = cb.getSnapshot();
  const openCircuits = Object.entries(cbSnap)
    .filter(([, rec]) => rec.state === "open")
    .map(([name]) => name);

  const allowPrivateSearxng = options.allowPrivateSearxng ?? env.SEARXNG_ALLOW_PRIVATE?.trim() === "1";
  const fetchFn = options.fetchFn ?? fetch;
  const liveProbes: LiveProbeResult[] = [];
  const targets: Array<{ name: string; tier: 0 | 1; url: string; allowPrivate?: boolean }> = [
    { name: "github-api", tier: 0, url: "https://api.github.com/zen" },
    { name: "hn-algolia", tier: 0, url: "https://hn.algolia.com/api/v1/search?query=node&hitsPerPage=1" },
  ];

  const searxUrl = env.SEARXNG_INSTANCE_URL?.trim();
  if (searxUrl) {
    try {
      const parsed = new URL(searxUrl);
      parsed.pathname = `${parsed.pathname.replace(/\/+$/, "")}/search`;
      parsed.searchParams.set("q", "test");
      parsed.searchParams.set("format", "json");
      targets.push({
        name: "searxng",
        tier: 1,
        url: parsed.toString(),
        allowPrivate: allowPrivateSearxng,
      });
    } catch {
      liveProbes.push({
        name: "searxng",
        tier: 1,
        url: "[invalid-url]",
        state: "NOT WORKING",
        sourceStatus: "error",
        detail: "Invalid SEARXNG_INSTANCE_URL",
      });
    }
  }

  for (const target of targets) {
    try {
      const res = await safeFetch(target.url, {
        fetchFn: options.fetchFn,
        lookupFn: options.lookupFn,
        allowPrivate: target.allowPrivate,
        timeoutMs: 4000,
        disableQuirks: true,
        useDefuddle: false,
      });
      liveProbes.push({
        name: target.name,
        tier: target.tier,
        url: target.url,
        state: res.ok ? "WORKING" : "NOT WORKING",
        sourceStatus: res.sourceStatus,
        detail: redactSecrets(
          res.ok
            ? `HTTP ${res.httpStatus} (${res.text.length} chars)`
            : (res.error ?? `HTTP ${res.httpStatus ?? "error"}`),
        ),
      });
    } catch (err) {
      liveProbes.push({
        name: target.name,
        tier: target.tier,
        url: target.url,
        state: "NOT WORKING",
        sourceStatus: "unreachable",
        detail: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  // Live-probe configured Tier-1 API keys safely (without putting keys in URLs or leaking secrets)
  const tier1KeyProbes: Array<{
    envName: string;
    probeName: string;
    url: string;
    buildInit: (key: string, signal: AbortSignal) => RequestInit;
  }> = [
    {
      envName: "BRAVE_API_KEY",
      probeName: "brave",
      url: "https://api.search.brave.com/res/v1/web/search?q=test&count=1",
      buildInit: (key, signal) => ({
        method: "GET",
        signal,
        headers: { Accept: "application/json", "X-Subscription-Token": key },
      }),
    },
    {
      envName: "SERPER_API_KEY",
      probeName: "serper",
      url: "https://google.serper.dev/search",
      buildInit: (key, signal) => ({
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "X-API-KEY": key },
        body: JSON.stringify({ q: "test", num: 1 }),
      }),
    },
    {
      envName: "EXA_API_KEY",
      probeName: "exa",
      url: "https://api.exa.ai/search",
      buildInit: (key, signal) => ({
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "x-api-key": key },
        body: JSON.stringify({ query: "test", numResults: 1 }),
      }),
    },
    {
      envName: "TAVILY_API_KEY",
      probeName: "tavily",
      url: "https://api.tavily.com/search",
      buildInit: (key, signal) => ({
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: key, query: "test", max_results: 1 }),
      }),
    },
    {
      envName: "JINA_API_KEY",
      probeName: "jina-search",
      url: "https://s.jina.ai/?q=test",
      buildInit: (key, signal) => ({
        method: "GET",
        signal,
        headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
      }),
    },
  ];

  for (const probeSpec of tier1KeyProbes) {
    const keyVal = env[probeSpec.envName]?.trim();
    if (!keyVal) continue;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("Probe timed out after 4000ms")), 4000);
    let state: DoctorReadinessState = "NOT WORKING";
    let sourceStatus: SourceStatus = "error";
    let detail = "";
    try {
      const safeUrl = await validateOutboundUrl(probeSpec.url, { lookupFn: options.lookupFn });
      const res = await fetchFn(safeUrl, probeSpec.buildInit(keyVal, ctrl.signal));
      sourceStatus = mapHttpStatusToSourceStatus(res.status);
      state = res.ok ? "WORKING" : "NOT WORKING";
      detail = `HTTP ${res.status} (${sourceStatus})`;
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      sourceStatus = /timed out|aborted/i.test(msg) ? "timeout" : "unreachable";
      detail = msg;
    } finally {
      clearTimeout(timer);
    }
    liveProbes.push({
      name: probeSpec.probeName,
      tier: 1,
      url: probeSpec.url,
      state,
      sourceStatus,
      detail: redactSecrets(detail),
    });
    const item = base.items.find((i) => i.name === probeSpec.envName);
    if (item) {
      item.state = state;
      item.detail = `Live probe: ${redactSecrets(detail)}`;
    }
  }

  const searxProbe = liveProbes.find((p) => p.name === "searxng");
  if (searxProbe) {
    const searxItem = base.items.find((i) => i.name === "SEARXNG_INSTANCE_URL");
    if (searxItem) {
      searxItem.state = searxProbe.state;
      searxItem.detail = `Live probe: ${searxProbe.detail}`;
    }
  }

  return {
    ...base,
    quirksLoaded: quirks.length,
    openCircuits,
    liveProbes,
  };
}

export interface PostmortemProviderSummary {
  provider: string;
  attempts: number;
  successes: number;
  failures: number;
  dominantFailure: SourceStatus | null;
  avgLatencyMs: number | null;
  circuitState: string;
  remediation?: string;
}

export interface PostmortemReport {
  timestamp: string;
  telemetryEvents: number;
  openCircuits: string[];
  providers: PostmortemProviderSummary[];
  monitors: {
    totalMonitors: number;
    totalRuns: number;
    totalFailures: number;
  };
  recommendations: string[];
}

export interface PostmortemOptions {
  telemetryPath?: string;
  stateFilePath?: string;
  monitorsDir?: string;
}

export function runDoctorPostmortem(options: PostmortemOptions = {}): PostmortemReport {
  const telemetryPath = options.telemetryPath ?? getDefaultTelemetryPath();
  const events: RunTelemetryEvent[] = readRunTelemetry(telemetryPath);
  const cb = new CircuitBreakerStore({ stateFilePath: options.stateFilePath });
  const cbSnap = cb.getSnapshot();
  const openCircuits = Object.entries(cbSnap)
    .filter(([, rec]) => rec.state === "open")
    .map(([name]) => name);

  const byProvider = new Map<string, RunTelemetryEvent[]>();
  for (const ev of events) {
    const key = ev.provider ?? ev.kind;
    const list = byProvider.get(key) ?? [];
    list.push(ev);
    byProvider.set(key, list);
  }
  for (const provider of Object.keys(cbSnap)) {
    if (!byProvider.has(provider)) {
      byProvider.set(provider, []);
    }
  }

  const providers: PostmortemProviderSummary[] = [];
  const recommendations: string[] = [];

  for (const [provider, list] of [...byProvider.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const successes = list.filter((e) => e.sourceStatus === "ok" || e.sourceStatus === "no-results").length;
    const failureStatuses = list
      .filter((e) => e.sourceStatus !== "ok" && e.sourceStatus !== "no-results")
      .map((e) => e.sourceStatus);
    const cbRec = cbSnap[provider];
    if (cbRec?.lastErrorStatus && failureStatuses.length === 0 && cbRec.state !== "closed") {
      failureStatuses.push(cbRec.lastErrorStatus);
    }
    const dominantFailure = failureStatuses.length > 0 ? pickHighestPriorityFailure(failureStatuses) : null;
    const latencies = list.map((e) => e.latencyMs).filter((v): v is number => typeof v === "number");
    const avgLatencyMs =
      latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
    const circuitState = cbRec?.state ?? "closed";

    let remediation: string | undefined;
    if (dominantFailure === "auth-failed") {
      remediation = `Verify credentials/API key for '${provider}' (auth-failed).`;
    } else if (dominantFailure === "payment-required") {
      remediation = `Top up quota/credits for '${provider}' (payment-required).`;
    } else if (dominantFailure === "rate-limited") {
      remediation = `Wait cooldown or reduce request rate for '${provider}' (rate-limited).`;
    } else if (dominantFailure === "timeout" || dominantFailure === "unreachable") {
      remediation = `Check network reachability or increase hedge/timeout budget for '${provider}'.`;
    }
    if (remediation) {
      recommendations.push(remediation);
    }

    providers.push({
      provider,
      attempts: list.length,
      successes,
      failures: failureStatuses.length,
      dominantFailure,
      avgLatencyMs,
      circuitState,
      remediation,
    });
  }

  const monitorsDir = options.monitorsDir ?? getDefaultMonitorsDir();
  let totalMonitors = 0;
  let totalRuns = 0;
  let totalFailures = 0;
  if (existsSync(monitorsDir)) {
    for (const entry of readdirSync(monitorsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      totalMonitors += 1;
      const histFile = path.join(monitorsDir, entry.name, "history.jsonl");
      if (existsSync(histFile)) {
        const lines = readFileSync(histFile, "utf-8").split("\n").map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          try {
            const parsed = JSON.parse(line) as MonitorHistoryEntry;
            totalRuns += 1;
            if (parsed.overallSourceStatus !== "ok") {
              totalFailures += 1;
            }
          } catch {
            // Skip corrupt line
          }
        }
      }
    }
  }

  return {
    timestamp: new Date().toISOString(),
    telemetryEvents: events.length,
    openCircuits,
    providers,
    monitors: {
      totalMonitors,
      totalRuns,
      totalFailures,
    },
    recommendations: [...new Set(recommendations)],
  };
}

export function formatPostmortemText(report: PostmortemReport): string {
  const lines = [
    `open-web-skills doctor --postmortem (${report.timestamp})`,
    `Telemetry Events: ${report.telemetryEvents} | Monitors: ${report.monitors.totalMonitors} (${report.monitors.totalRuns} runs, ${report.monitors.totalFailures} failures)`,
    `Open Circuits: ${report.openCircuits.length > 0 ? report.openCircuits.join(", ") : "none"}`,
    "",
  ];
  for (const p of report.providers) {
    lines.push(
      `- ${p.provider}: attempts=${p.attempts}, ok=${p.successes}, fail=${p.failures}, circuit=${p.circuitState}, dominant=${p.dominantFailure ?? "none"}${p.avgLatencyMs !== null ? `, avgMs=${p.avgLatencyMs}` : ""}`,
    );
  }
  if (report.recommendations.length > 0) {
    lines.push("", "Recommendations:");
    for (const rec of report.recommendations) {
      lines.push(`- ${rec}`);
    }
  }
  return lines.join("\n");
}

export function formatDoctorText(report: DoctorReport | LiveDoctorReport): string {
  const lines = [
    `open-web-skills doctor (${report.timestamp}, Node ${report.nodeVersion})`,
    `Tier 0 Baseline: READY (native Markdown/WebFetch/public APIs require zero keys)`,
    "",
  ];
  for (const item of report.items) {
    lines.push(`[Tier ${item.tier}] ${item.name.padEnd(22)} ${item.state.padEnd(23)} ${item.detail}`);
  }
  if ("liveProbes" in report) {
    lines.push("");
    lines.push(`Domain Quirks Loaded: ${report.quirksLoaded}`);
    lines.push(`Open Circuit Breakers: ${report.openCircuits.length > 0 ? report.openCircuits.join(", ") : "none"}`);
    for (const probe of report.liveProbes) {
      lines.push(`[Live Tier ${probe.tier}] ${probe.name.padEnd(17)} ${probe.state.padEnd(23)} ${probe.detail}`);
    }
  }
  return lines.join("\n");
}
