import { spawnSync } from "node:child_process";
import { safeFetch } from "./fetcher.ts";
import type { FetchLike } from "./fetcher.ts";
import { loadDomainQuirks } from "./quirks.ts";
import type { ValidateUrlOptions } from "./security.ts";
import type { DoctorReadinessState, SourceStatus } from "./source-status.ts";
import { CircuitBreakerStore } from "./state-store.ts";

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
        allowPrivate: options.allowPrivateSearxng,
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
      });
      liveProbes.push({
        name: target.name,
        tier: target.tier,
        url: target.url,
        state: res.ok ? "WORKING" : "NOT WORKING",
        sourceStatus: res.sourceStatus,
        detail: res.ok
          ? `HTTP ${res.httpStatus} (${res.text.length} chars)`
          : (res.error ?? `HTTP ${res.httpStatus ?? "error"}`),
      });
    } catch (err) {
      liveProbes.push({
        name: target.name,
        tier: target.tier,
        url: target.url,
        state: "NOT WORKING",
        sourceStatus: "unreachable",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    ...base,
    quirksLoaded: quirks.length,
    openCircuits,
    liveProbes,
  };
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
