import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { formatDoctorText, formatPostmortemText, runDoctor, runDoctorLive, runDoctorPostmortem } from "./doctor.ts";
import { safeFetch } from "./fetcher.ts";
import { runStdioMcpServer } from "./mcp.ts";
import { auditMonitorHistory, runMonitorCheck } from "./monitor.ts";
import type { MonitorCadence, MonitorMode } from "./monitor.ts";
import {
  chunkCorpusToJsonl,
  dedupScholarlyRecords,
  enrichAndDedupCsv,
  lookupSecCik,
  validateScholarPacket,
} from "./pipelines.ts";
import type { ScholarlyRecord } from "./pipelines.ts";
import { planTier0Targets, runPreflight } from "./preflight.ts";
import { loadDomainQuirks, resolveQuirkForUrl } from "./quirks.ts";
import { explainRouting, hedgedSearch } from "./router.ts";
import type { SearchFreshness, SearchMode } from "./router.ts";
import { defaultDnsLookup, redactSecrets, validateOutboundUrl, writeSecureFile } from "./security.ts";
import { CircuitBreakerStore, getDefaultTelemetryPath, ResponseCache } from "./state-store.ts";
import { auditWriterOutput, collectUrlsFromNotesDir } from "./writer-audit.ts";

function usage(): string {
  return [
    "open-web-skills engine CLI (optional helper)",
    "",
    "Usage:",
    "  web-doctor [--json] [--live] [--postmortem] [--allow-private]",
    "  web-kit doctor [--json] [--live] [--postmortem] [--allow-private]",
    "  web-kit preflight <query>",
    "  web-kit explain-routing <query> [--tier0-only]",
    "  web-kit validate-url <url> [--allow-private] [--dns]",
    "  web-kit probe-tier0 <url> [--no-quirks]",
    "  web-kit quirks [url]",
    "  web-kit fetch <url> [--raw] [--wrap] [--max-age-hours H] [--no-cache] [--allow-private] [--no-quirks] [--no-defuddle] [--spans --query Q]",
    "  web-kit search <query> [--mode search|research] [--spans] [--freshness day|week|month|year] [--include-domains d1,d2] [--exclude-domains d1,d2] [--max-results N] [--max-per-domain N] [--max-age-hours H] [--no-cache] [--hedge-ms N] [--tier0-only] [--allow-private] [--wrap]",
    "  web-kit monitor check <slug> [url...] [--mode extract|page|url-batch|site-crawl|search] [--query Q] [--goal G] [--cadence hourly|daily|weekly] [--max-age-hours H] [--watch f1,f2] [--max-pages N] [--yes] [--monitors-dir DIR]",
    "  web-kit monitor audit <slug> [--monitors-dir DIR]",
    "  web-kit circuits [--reset [provider]]",
    "  web-kit audit-writer <report.md> [--notes-dir DIR] [--retrieved-urls u1,u2] [--urls-only]",
    "  web-kit sec-cik <ticker> [--tickers-file FILE]",
    "  web-kit packet-validate <packet-dir>",
    "  web-kit scholar-dedup <records.json> [--out FILE] [--bib-out FILE]",
    "  web-kit csv-enrich <input.csv> [--out FILE] [--dedup-col COL] [--url-col COL] [--yes]",
    "  web-kit chunk-corpus <input-path> --out-dir <dir> [--max-chars N] [--overlap-chars N]",
    "  web-kit mcp",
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

function parseCsvListFlag(args: readonly string[], flag: string): string[] | undefined {
  const raw = getFlagValue(args, flag);
  if (!raw) return undefined;
  const items = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function positionalArgs(args: readonly string[], valueFlags: readonly string[]): string[] {
  const valueFlagSet = new Set(valueFlags);
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (tok.startsWith("--") || tok === "-h") {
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
  if (defaultMode === "doctor" && (args.length === 0 || args[0].startsWith("--") || args[0] === "-h")) {
    if (args.includes("--help") || args.includes("-h")) {
      console.log(usage());
      return 0;
    }
    args.unshift("doctor");
  }

  const cmd = args[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(usage());
    return 0;
  }

  const restAll = args.slice(1);
  if (restAll.includes("--help") || restAll.includes("-h")) {
    console.log(usage());
    return 0;
  }

  if (cmd === "doctor") {
    const jsonFlag = restAll.includes("--json");
    const liveFlag = restAll.includes("--live");
    const postmortemFlag = restAll.includes("--postmortem");
    const allowPrivateSearxng =
      restAll.includes("--allow-private") || process.env.SEARXNG_ALLOW_PRIVATE?.trim() === "1";

    if (postmortemFlag) {
      const monitorsDir = getFlagValue(restAll, "--monitors-dir");
      const pm = runDoctorPostmortem({ monitorsDir });
      console.log(jsonFlag ? JSON.stringify(pm, null, 2) : formatPostmortemText(pm));
      return 0;
    }

    const report = liveFlag ? await runDoctorLive({ allowPrivateSearxng }) : runDoctor();
    console.log(jsonFlag ? JSON.stringify(report, null, 2) : formatDoctorText(report));
    return 0;
  }

  if (cmd === "preflight") {
    const query = positionalArgs(restAll, []).join(" ").trim();
    if (!query) {
      console.error("Error: preflight requires a query string");
      return 2;
    }
    console.log(JSON.stringify(runPreflight(query), null, 2));
    return 0;
  }

  if (cmd === "explain-routing") {
    const tier0Only = restAll.includes("--tier0-only");
    const query = positionalArgs(restAll, []).join(" ").trim();
    if (!query) {
      console.error("Error: explain-routing requires a query string");
      return 2;
    }
    const cb = new CircuitBreakerStore();
    console.log(JSON.stringify(explainRouting(query, { circuitBreaker: cb, tier0Only }), null, 2));
    return 0;
  }

  if (cmd === "validate-url") {
    const target = positionalArgs(restAll, [])[0];
    if (!target) {
      console.error("Error: validate-url requires a URL");
      return 2;
    }
    const allowPrivate = restAll.includes("--allow-private");
    const useDns = restAll.includes("--dns");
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
    const target = positionalArgs(restAll, [])[0];
    const disableQuirks = restAll.includes("--no-quirks");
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
    const target = positionalArgs(restAll, [])[0];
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
    const pos = positionalArgs(restAll, ["--max-age-hours", "--query"]);
    const target = pos[0];
    if (!target) {
      console.error("Error: fetch requires a URL");
      return 2;
    }
    try {
      const includeRaw = restAll.includes("--raw");
      const wrapUntrusted = restAll.includes("--wrap");
      const noCache = restAll.includes("--no-cache");
      const allowPrivate = restAll.includes("--allow-private");
      const disableQuirks = restAll.includes("--no-quirks");
      const useDefuddle = !restAll.includes("--no-defuddle");
      const spans = restAll.includes("--spans");
      const query = getFlagValue(restAll, "--query");
      const maxAgeHours = parseNumberFlag(restAll, "--max-age-hours");

      const cache = noCache ? undefined : new ResponseCache();
      const res = await safeFetch(target, {
        allowPrivate,
        cache,
        maxAgeHours,
        noCache,
        wrapUntrusted,
        disableQuirks,
        useDefuddle,
        spans,
        query,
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
    const query = positionalArgs(restAll, [
      "--mode",
      "--freshness",
      "--include-domains",
      "--exclude-domains",
      "--max-results",
      "--max-per-domain",
      "--max-age-hours",
      "--hedge-ms",
    ])
      .join(" ")
      .trim();
    if (!query) {
      console.error("Error: search requires a query string");
      return 2;
    }
    try {
      const modeRaw = getFlagValue(restAll, "--mode") as SearchMode | undefined;
      if (modeRaw && modeRaw !== "search" && modeRaw !== "research") {
        console.error(`Error: invalid search mode '${modeRaw}' (expected search or research)`);
        return 2;
      }
      const freshnessRaw = getFlagValue(restAll, "--freshness") as SearchFreshness | undefined;
      if (freshnessRaw && !["day", "week", "month", "year"].includes(freshnessRaw)) {
        console.error(`Error: invalid freshness '${freshnessRaw}' (expected day, week, month, or year)`);
        return 2;
      }

      const maxResults = parseNumberFlag(restAll, "--max-results");
      const maxPerDomain = parseNumberFlag(restAll, "--max-per-domain");
      const maxAgeHours = parseNumberFlag(restAll, "--max-age-hours");
      const hedgeMs = parseNumberFlag(restAll, "--hedge-ms");
      const includeDomains = parseCsvListFlag(restAll, "--include-domains");
      const excludeDomains = parseCsvListFlag(restAll, "--exclude-domains");
      const noCache = restAll.includes("--no-cache");
      const tier0Only = restAll.includes("--tier0-only");
      const wrapUntrusted = restAll.includes("--wrap");
      const spans = restAll.includes("--spans");
      const allowPrivateSearxng =
        restAll.includes("--allow-private") || process.env.SEARXNG_ALLOW_PRIVATE?.trim() === "1";

      const cb = new CircuitBreakerStore();
      const cache = noCache ? undefined : new ResponseCache();
      const res = await hedgedSearch(query, {
        circuitBreaker: cb,
        cache,
        mode: modeRaw,
        freshness: freshnessRaw,
        includeDomains,
        excludeDomains,
        spans,
        maxResults,
        maxPerDomain,
        maxAgeHours,
        noCache,
        hedgeMs,
        tier0Only,
        allowPrivateSearxng,
        wrapUntrusted,
        telemetryPath: getDefaultTelemetryPath(),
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
      const pos = positionalArgs(rest, [
        "--mode",
        "--query",
        "--goal",
        "--cadence",
        "--max-age-hours",
        "--watch",
        "--max-pages",
        "--monitors-dir",
      ]);
      const slug = pos[0];
      const urls = pos.slice(1);
      if (!slug) {
        console.error("Error: monitor check requires <slug> [url...]");
        return 2;
      }
      try {
        const modeRaw = getFlagValue(rest, "--mode") as MonitorMode | undefined;
        if (modeRaw && !["extract", "page", "url-batch", "site-crawl", "search"].includes(modeRaw)) {
          console.error(`Error: invalid monitor mode '${modeRaw}'`);
          return 2;
        }
        const cadenceRaw = getFlagValue(rest, "--cadence") as MonitorCadence | undefined;
        if (cadenceRaw && cadenceRaw !== "hourly" && cadenceRaw !== "daily" && cadenceRaw !== "weekly") {
          console.error(`Error: invalid cadence '${cadenceRaw}' (expected hourly, daily, or weekly)`);
          return 2;
        }
        const maxAgeHours = parseNumberFlag(rest, "--max-age-hours");
        const maxPages = parseNumberFlag(rest, "--max-pages");
        const watchFields = parseCsvListFlag(rest, "--watch");
        const query = getFlagValue(rest, "--query");
        const goal = getFlagValue(rest, "--goal");
        const confirmOver20 = rest.includes("--yes");
        const tier0Only = rest.includes("--tier0-only");
        const allowPrivate = rest.includes("--allow-private");

        const result = await runMonitorCheck(slug, urls, {
          monitorsDir,
          mode: modeRaw,
          query,
          goal,
          cadence: cadenceRaw,
          maxAgeHours,
          watchFields,
          maxPages,
          confirmOver20,
          tier0Only,
          allowPrivate,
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
    const cb = new CircuitBreakerStore();
    if (restAll.includes("--reset")) {
      const target = positionalArgs(restAll, [])[0];
      cb.reset(target);
      console.log(JSON.stringify({ reset: target ?? "all", providers: cb.getSnapshot() }, null, 2));
      return 0;
    }
    console.log(JSON.stringify({ providers: cb.getSnapshot() }, null, 2));
    return 0;
  }

  if (cmd === "audit-writer") {
    const pos = positionalArgs(restAll, ["--notes-dir", "--retrieved-urls"]);
    const reportPath = pos[0];
    if (!reportPath) {
      console.error("Error: audit-writer requires <report.md>");
      return 2;
    }
    try {
      const reportMd = readFileSync(reportPath, "utf-8");
      const notesDir = getFlagValue(restAll, "--notes-dir");
      const explicitUrls = parseCsvListFlag(restAll, "--retrieved-urls") ?? [];
      const notesUrls = notesDir ? collectUrlsFromNotesDir(notesDir) : [];
      const retrievedUrls = [...new Set([...notesUrls, ...explicitUrls])];
      const checkUncitedClaims = !restAll.includes("--urls-only");
      const audit = auditWriterOutput(reportMd, retrievedUrls, { checkUncitedClaims });
      console.log(JSON.stringify(audit, null, 2));
      return audit.valid ? 0 : 1;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "sec-cik") {
    const pos = positionalArgs(restAll, ["--tickers-file"]);
    const ticker = pos[0];
    if (!ticker) {
      console.error("Error: sec-cik requires <ticker>");
      return 2;
    }
    try {
      const tickersFilePath = getFlagValue(restAll, "--tickers-file");
      const cache = new ResponseCache();
      const res = await lookupSecCik(ticker, { tickersFilePath, cache });
      console.log(JSON.stringify(res, null, 2));
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "packet-validate") {
    const packetDir = positionalArgs(restAll, [])[0];
    if (!packetDir) {
      console.error("Error: packet-validate requires <packet-dir>");
      return 2;
    }
    try {
      const res = validateScholarPacket(packetDir);
      console.log(JSON.stringify(res, null, 2));
      return res.valid ? 0 : 1;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "scholar-dedup") {
    const pos = positionalArgs(restAll, ["--out", "--bib-out"]);
    const inputPath = pos[0];
    if (!inputPath) {
      console.error("Error: scholar-dedup requires <records.json>");
      return 2;
    }
    try {
      const raw = JSON.parse(readFileSync(inputPath, "utf-8")) as
        | ScholarlyRecord[]
        | { references?: ScholarlyRecord[]; records?: ScholarlyRecord[] };
      const records = Array.isArray(raw) ? raw : (raw.references ?? raw.records ?? []);
      const res = dedupScholarlyRecords(records);
      const outPath = getFlagValue(restAll, "--out");
      const bibOutPath = getFlagValue(restAll, "--bib-out");
      if (outPath) {
        writeSecureFile(outPath, JSON.stringify(res.deduplicated, null, 2) + "\n");
      }
      if (bibOutPath) {
        writeSecureFile(bibOutPath, res.bibtex);
      }
      console.log(
        JSON.stringify(
          {
            inputCount: records.length,
            deduplicatedCount: res.deduplicated.length,
            removedCount: res.removedCount,
            retractedCount: res.retractedCount,
            outPath: outPath ?? null,
            bibOutPath: bibOutPath ?? null,
          },
          null,
          2,
        ),
      );
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "csv-enrich") {
    const pos = positionalArgs(restAll, ["--out", "--dedup-col", "--url-col"]);
    const inputCsvPath = pos[0];
    if (!inputCsvPath) {
      console.error("Error: csv-enrich requires <input.csv>");
      return 2;
    }
    try {
      const csvText = readFileSync(inputCsvPath, "utf-8");
      const outPath = getFlagValue(restAll, "--out");
      const dedupColumn = getFlagValue(restAll, "--dedup-col");
      const urlColumn = getFlagValue(restAll, "--url-col");
      const confirmOver25 = restAll.includes("--yes");
      const res = enrichAndDedupCsv(csvText, {
        dedupColumn,
        urlColumn,
        confirmOver25,
        utf8Bom: true,
      });
      if (outPath) {
        writeSecureFile(outPath, res.csv);
      }
      console.log(
        JSON.stringify(
          {
            rowCount: res.rowCount,
            removedDuplicates: res.removedDuplicates,
            gateTriggered: res.gateTriggered,
            headers: res.headers,
            outPath: outPath ?? null,
          },
          null,
          2,
        ),
      );
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "chunk-corpus") {
    const pos = positionalArgs(restAll, ["--out-dir", "--max-chars", "--overlap-chars"]);
    const inputPath = pos[0];
    const outDir = getFlagValue(restAll, "--out-dir");
    if (!inputPath || !outDir) {
      console.error("Error: chunk-corpus requires <input-path> and --out-dir <dir>");
      return 2;
    }
    try {
      const maxChars = parseNumberFlag(restAll, "--max-chars");
      const overlapChars = parseNumberFlag(restAll, "--overlap-chars");
      const res = chunkCorpusToJsonl(inputPath, outDir, { maxChars, overlapChars });
      console.log(
        JSON.stringify(
          {
            documentCount: res.documentCount,
            chunkCount: res.chunkCount,
            removedDuplicates: res.removedDuplicates,
            chunksPath: res.chunksPath,
            manifestPath: res.manifestPath,
          },
          null,
          2,
        ),
      );
      return 0;
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      console.error(JSON.stringify({ ok: false, error: message }));
      return 1;
    }
  }

  if (cmd === "mcp") {
    return await runStdioMcpServer();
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
