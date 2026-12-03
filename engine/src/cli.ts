import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { formatDoctorText, runDoctor, runDoctorLive } from "./doctor.ts";
import { safeFetch } from "./fetcher.ts";
import { auditMonitorHistory, runMonitorCheck } from "./monitor.ts";
import type { MonitorCadence } from "./monitor.ts";
import { planTier0Targets, runPreflight } from "./preflight.ts";
import { loadDomainQuirks, resolveQuirkForUrl } from "./quirks.ts";
import { explainRouting, hedgedSearch } from "./router.ts";
import { defaultDnsLookup, redactSecrets, validateOutboundUrl } from "./security.ts";
import { CircuitBreakerStore, ResponseCache } from "./state-store.ts";

function usage(): string {
  return [
    "open-web-skills engine CLI (optional helper)",
    "",
    "Usage:",
    "  web-doctor [--json] [--live]",
    "  web-kit doctor [--json] [--live]",
    "  web-kit preflight <query>",
    "  web-kit explain-routing <query> [--tier0-only]",
    "  web-kit validate-url <url> [--allow-private] [--dns]",
    "  web-kit probe-tier0 <url> [--no-quirks]",
    "  web-kit quirks [url]",
    "  web-kit fetch <url> [--raw] [--wrap] [--max-age-hours H] [--no-cache] [--allow-private] [--no-quirks]",
    "  web-kit search <query> [--max-results N] [--max-per-domain N] [--max-age-hours H] [--no-cache] [--hedge-ms N] [--tier0-only] [--wrap]",
    "  web-kit monitor check <slug> [url...] [--cadence hourly|daily|weekly] [--max-age-hours H] [--watch f1,f2] [--monitors-dir DIR]",
    "  web-kit monitor audit <slug> [--monitors-dir DIR]",
    "  web-kit circuits [--reset [provider]]",
  ].join("\n");
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) {
      return args[i + 1];
    }
    if (args[i].startsWith(`${flag}=`)) {
      return args[i].slice(flag.length + 1);
    }
  }
  return undefined;
}

function parseNumberFlag(args: readonly string[], flag: string): number | undefined {
  const raw = getFlagValue(args, flag);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value for ${flag}: ${raw}`);
  }
  return num;
}

function positionalArgs(args: readonly string[], valueFlags: readonly string[]): string[] {
  const valueFlagSet = new Set(valueFlags);
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (tok.startsWith("--")) {
      const eqIdx = tok.indexOf("=");
      if (eqIdx === -1 && valueFlagSet.has(tok) && i + 1 < args.length) {
        i += 1;
      }
      continue;
    }
    out.push(tok);
  }
  return out;
}

export async function main(argv: readonly string[] = process.argv.slice(2), defaultMode?: "doctor"): Promise<number> {
  const args = [...argv];
  if (defaultMode === "doctor" && (args.length === 0 || args[0].startsWith("--"))) {
    args.unshift("doctor");
  }

  const cmd = args[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(usage());
    return 0;
  }

  if (cmd === "doctor") {
    const jsonFlag = args.includes("--json");
    const liveFlag = args.includes("--live");
    const report = liveFlag ? await runDoctorLive() : runDoctor();
    console.log(jsonFlag ? JSON.stringify(report, null, 2) : formatDoctorText(report));
    return 0;
  }

  if (cmd === "preflight") {
    const query = args.slice(1).join(" ").trim();
    if (!query) {
      console.error("Error: preflight requires a query string");
      return 2;
    }
    console.log(JSON.stringify(runPreflight(query), null, 2));
    return 0;
  }

  if (cmd === "explain-routing") {
    const rest = args.slice(1);
    const tier0Only = rest.includes("--tier0-only");
    const query = positionalArgs(rest, []).join(" ").trim();
    if (!query) {
      console.error("Error: explain-routing requires a query string");
      return 2;
    }
    const cb = new CircuitBreakerStore();
    console.log(JSON.stringify(explainRouting(query, { circuitBreaker: cb, tier0Only }), null, 2));
    return 0;
  }

  if (cmd === "validate-url") {
    const target = args.slice(1).find((a) => !a.startsWith("--"));
    if (!target) {
      console.error("Error: validate-url requires a URL");
      return 2;
    }
    const allowPrivate = args.includes("--allow-private");
    const useDns = args.includes("--dns");
    try {
      const normalized = await validateOutboundUrl(target, {
        allowPrivate,
        lookupFn: useDns ? defaultDnsLookup : undefined,
      });
      console.log(JSON.stringify({ ok: true, url: normalized }));
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "probe-tier0") {
    const rest = args.slice(1);
    const target = rest.find((a) => !a.startsWith("--"));
    const disableQuirks = rest.includes("--no-quirks");
    if (!target) {
      console.error("Error: probe-tier0 requires a URL");
      return 2;
    }
    try {
      const plan = await planTier0Targets(target, { disableQuirks });
      console.log(JSON.stringify(plan, null, 2));
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "quirks") {
    const target = args.slice(1).find((a) => !a.startsWith("--"));
    const recipes = loadDomainQuirks();
    if (!target) {
      console.log(
        JSON.stringify(
          {
            count: recipes.length,
            domains: recipes.map((r) => ({
              domain: r.domain,
              aliases: r.aliases,
              kind: r.kind,
              prefer: r.prefer,
              llmsTxt: r.llmsTxt,
            })),
          },
          null,
          2,
        ),
      );
      return 0;
    }
    try {
      const resolved = await resolveQuirkForUrl(target, recipes);
      console.log(JSON.stringify({ url: target, matched: resolved !== null, quirk: resolved }, null, 2));
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "fetch") {
    const rest = args.slice(1);
    const pos = positionalArgs(rest, ["--max-age-hours"]);
    const target = pos[0];
    if (!target) {
      console.error("Error: fetch requires a URL");
      return 2;
    }
    try {
      const includeRaw = rest.includes("--raw");
      const wrapUntrusted = rest.includes("--wrap");
      const noCache = rest.includes("--no-cache");
      const allowPrivate = rest.includes("--allow-private");
      const disableQuirks = rest.includes("--no-quirks");
      const maxAgeHours = parseNumberFlag(rest, "--max-age-hours");

      const cache = noCache ? undefined : new ResponseCache();
      const res = await safeFetch(target, {
        allowPrivate,
        cache,
        maxAgeHours,
        noCache,
        wrapUntrusted,
        disableQuirks,
      });
      const output = includeRaw ? res : { ...res, body: undefined };
      console.log(JSON.stringify(output, null, 2));
      return res.ok ? 0 : 1;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "search") {
    const rest = args.slice(1);
    const query = positionalArgs(rest, ["--max-results", "--max-per-domain", "--max-age-hours", "--hedge-ms"])
      .join(" ")
      .trim();
    if (!query) {
      console.error("Error: search requires a query string");
      return 2;
    }
    try {
      const maxResults = parseNumberFlag(rest, "--max-results");
      const maxPerDomain = parseNumberFlag(rest, "--max-per-domain");
      const maxAgeHours = parseNumberFlag(rest, "--max-age-hours");
      const hedgeMs = parseNumberFlag(rest, "--hedge-ms");
      const noCache = rest.includes("--no-cache");
      const tier0Only = rest.includes("--tier0-only");
      const wrapUntrusted = rest.includes("--wrap");

      const cb = new CircuitBreakerStore();
      const cache = noCache ? undefined : new ResponseCache();
      const res = await hedgedSearch(query, {
        circuitBreaker: cb,
        cache,
        maxResults,
        maxPerDomain,
        maxAgeHours,
        noCache,
        hedgeMs,
        tier0Only,
        wrapUntrusted,
      });
      console.log(JSON.stringify(res, null, 2));
      return res.sourceStatus === "ok" || res.sourceStatus === "no-results" ? 0 : 1;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "monitor") {
    const sub = args[1];
    const rest = args.slice(2);
    const monitorsDir = getFlagValue(rest, "--monitors-dir");

    if (sub === "check") {
      const pos = positionalArgs(rest, ["--cadence", "--max-age-hours", "--watch", "--monitors-dir"]);
      const slug = pos[0];
      const urls = pos.slice(1);
      if (!slug) {
        console.error("Error: monitor check requires <slug> [url...]");
        return 2;
      }
      try {
        const cadenceRaw = getFlagValue(rest, "--cadence") as MonitorCadence | undefined;
        if (cadenceRaw && cadenceRaw !== "hourly" && cadenceRaw !== "daily" && cadenceRaw !== "weekly") {
          console.error(`Error: invalid cadence '${cadenceRaw}' (expected hourly, daily, or weekly)`);
          return 2;
        }
        const maxAgeHours = parseNumberFlag(rest, "--max-age-hours");
        const watchRaw = getFlagValue(rest, "--watch");
        const watchFields = watchRaw ? watchRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
        const result = await runMonitorCheck(slug, urls, {
          monitorsDir,
          cadence: cadenceRaw,
          maxAgeHours,
          watchFields,
        });
        console.log(JSON.stringify(result, null, 2));
        return result.overallSourceStatus === "ok" ? 0 : 1;
      } catch (err) {
        const message = redactSecrets(err instanceof Error ? err.message : String(err));
        console.error(JSON.stringify({ ok: false, error: message }));
        return 1;
      }
    }

    if (sub === "audit") {
      const pos = positionalArgs(rest, ["--monitors-dir"]);
      const slug = pos[0];
      if (!slug) {
        console.error("Error: monitor audit requires <slug>");
        return 2;
      }
      try {
        const report = auditMonitorHistory(slug, monitorsDir);
        console.log(JSON.stringify(report, null, 2));
        return report.exists ? 0 : 1;
      } catch (err) {
        const message = redactSecrets(err instanceof Error ? err.message : String(err));
        console.error(JSON.stringify({ ok: false, error: message }));
        return 1;
      }
    }

    console.error(`Unknown monitor subcommand: ${sub ?? "(none)"}\n\n${usage()}`);
    return 2;
  }

  if (cmd === "circuits") {
    const rest = args.slice(1);
    const cb = new CircuitBreakerStore();
    if (rest.includes("--reset")) {
      const target = positionalArgs(rest, [])[0];
      cb.reset(target);
      console.log(JSON.stringify({ reset: target ?? "all", providers: cb.getSnapshot() }, null, 2));
      return 0;
    }
    console.log(JSON.stringify({ providers: cb.getSnapshot() }, null, 2));
    return 0;
  }

  console.error(`Unknown command: ${cmd}\n\n${usage()}`);
  return 2;
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  main().then((code) => {
    process.exitCode = code;
  });
}
