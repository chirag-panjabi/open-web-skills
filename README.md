# open-web-skills

Cross-harness, zero-dependency, security-hardened web research skills for AI coding agents (Claude Code, Codex, Cursor, Antigravity, Gemini CLI, OpenCode).

Synthesized from an audit of 141 real-world web skills ([audit report](./brainstorming-report.md) · [source inventory](./web-research-skills.md)) to eliminate trigger bloat, broken references, unpinned installs, and citation hallucinations.

---

## Core Design Principles

1. **Markdown-First & Zero-Key Tier-0 Baseline:** Every skill works standalone with zero paid API keys and zero runtime dependencies (`llms.txt`/OpenAPI/MCP/JSON-LD probes, GitHub API, arXiv, PubMed, SEC EDGAR, HN Algolia, `hf.co/papers/*.md`, native `WebFetch`/`WebSearch`).
2. **Progressive Disclosure (`<= 150` lines root):** Each `SKILL.md` stays concise (`< 70` lines in Phase 1) and loads deep protocols from `references/` only on demand.
3. **5-Layer Security Boundaries:** Outbound SSRF/metadata blocking (`169.254.169.254`, `metadata.google.internal`, RFC1918, IPv4-mapped IPv6), `<untrusted-web-data>` prompt-injection isolation, argv-safe command safety, pinned versions (no unpinned `latest` dist-tags or raw shell `&` traps), and `.research/<run-id>/` disk isolation.
4. **Epistemic Rigor:** Retrieve-before-cite, 4-type claim labels (`sourced fact`, `user-provided`, `inference`, `recommendation`), non-searching writer firewall, and 11-state `source_status` reporting so failures never silently collapse into `"no results"`.

---

## Implemented Skills & Trade-Offs (9 / 9 Suite Complete)

Every skill below ships standalone under `skills/` with pre-compiled `shared/` security, citation, and `<= 150`-line root contracts (`57–67` lines each):

| Skill | Tier | What It Does & Primary Scenario | Default Rigor / Format | Do NOT Use For | Key Trade-Off |
|---|---|---|---|---|---|
| [`skills/web-access`](skills/web-access/SKILL.md) | Core | Token-optimal single-URL reading, GitHub API layered fetch, library docs lookup (Context7/`llms.txt`), and fast 8-intent search routing | `quick` / `brief` | Multi-source synthesis, heavy table scraping/pagination, or local code tasks | Optimizes **speed & token economy** (stops once answered); trades away exhaustive cross-checking |
| [`skills/web-deep-research`](skills/web-deep-research/SKILL.md) | Core | Multi-source (`>=3`) verified investigations, Symmetrical Baseline + Contextual Sweep decomposition, contradiction tracking, and Non-Searching Writer synthesis | `deep` / `report` | Single-URL lookups, structured bulk scraping, or local code tasks | Optimizes **epistemic rigor & contradiction tracking** (4-type claim labels, 7-mode failure gate); slower & higher token budget |
| [`skills/web-scrape-extract`](skills/web-scrape-extract/SKILL.md) | Scenario | 7-phase structured extraction (`Clarify -> Recon -> Strategy -> Extract -> Transform -> Validate -> Format`) across JSON-LD, HAR-to-API, static HTML, and headless CDP SPAs; 10 typed schemas, pagination guards, dedup, confidence scoring, and CSV/JSON/table export | `standard` / `table` | Quick 1-page reads (`web-access`), comparative prose synthesis (`web-deep-research`), GDPR lead enrichment (`web-entity-prospect`), or local parser fixes | Optimizes **structural precision, schema validation & deterministic replay**; higher setup/browser complexity and enforces `>20`-page/`>25`-row & ToS/CAPTCHA gates |
| [`skills/web-social-pulse`](skills/web-social-pulse/SKILL.md) | Scenario | Tracks last-30-day community discussions, developer listening, X/Twitter threads (`adhx`), YouTube transcripts (`yt-dlp`), GitHub Discussions, and Polymarket sentiment with 5-class Query Pre-Flight and bidirectional entity resolution | `standard` / `brief` | Official API specs (`web-access`), battlecards/SEC EDGAR (`web-market-intel`), or recurring diff alerts (`web-monitor`) | Optimizes **recency & authentic practitioner voice** (`single-source`/`thin-evidence` tags, 11-state `source_status`); not sole proof for hard specs |
| [`skills/web-market-intel`](skills/web-market-intel/SKILL.md) | Scenario | Builds competitive dossiers, pricing/feature matrices, sales battlecards, Voice-of-Customer (VOC/JTBD), TAM/SAM/SOM sizing, SEC EDGAR equity memos, and prediction-market oracle audits | `deep` / `battlecard` | Single pricing reads (`web-access`), 1-site CSV scraping (`web-scrape-extract`), or CRM lead lists (`web-entity-prospect`) | Optimizes **decision readiness & commercial signal** (date-stamped snapshots, no blended score bias, Kill Criteria); domain-opinionated structure |
| [`skills/web-scholar-research`](skills/web-scholar-research/SKILL.md) | Scenario | Conducts PRISMA/systematic literature reviews, clinical PICO & arXiv/PubMed/OpenAlex/US-policy evidence checks, retraction screening, and 10-file deterministic research packets (`references.bib`, `evidence-matrix.json`) | `exhaustive` / `academic-prose` | Reading 1 arXiv/HF paper URL (`web-access`), non-academic tech comparisons (`web-deep-research`), or local LaTeX edits | Optimizes **reproducibility & citation integrity** (`hf.co/papers/*.md`, 4-step dedup, `DELEGATE-52` round-trip discipline); highest latency & call budget |
| [`skills/web-entity-prospect`](skills/web-entity-prospect/SKILL.md) | Scenario | Performs 2-identifier entity disambiguation, CSV/CRM enrichment, deduplicated target discovery (`"find all X"`), 4-branch prospecting, and GitHub OSS contribution hunting (`help wanted`/`good first issue`) | `standard` / `table` | Single-site HTML table scraping (`web-scrape-extract`), competitive battlecards (`web-market-intel`), or 1-URL lookups (`web-access`) | Optimizes **entity precision & GDPR/CAN-SPAM compliance** (never averages conflicts, `>25`-row gate, non-exhaustiveness disclosure); blocks illicit bulk scraping |
| [`skills/web-monitor`](skills/web-monitor/SKILL.md) | Scenario | Tracks recurring changes on pricing pages, docs, changelogs, SEC filings, and web watches with SHA-256 + per-field JSON diffs, `max_age_hours` cache bypass, and failure-preserving snapshots | `quick` / `brief` | One-time URL reads (`web-access`), one-time CSV scrapes (`web-scrape-extract`), or one-time competitor dossiers (`web-market-intel`) | Optimizes **high signal-to-noise change detection** (completion vs. error audit, CI/cron templates); requires cron/webhook or re-invocation |
| [`skills/web-knowledge-builder`](skills/web-knowledge-builder/SKILL.md) | Scenario | Compiles clean, deduplicated local web corpora, offline docs mirrors, RAG `chunks.jsonl` + `manifest.json`, fine-tuning JSONL, parsed local docs, and PRD/Notion handoffs | `standard` / `json-packet` | Quick 1-URL lookups (`web-access`), investigative memos (`web-deep-research`), or CSV table scraping (`web-scrape-extract`) | Optimizes **downstream ingestion & storage hygiene** (boilerplate stripping, provenance headers, `>20`-page gate); built for indexing/handoff rather than live Q&A |

---

## Installation

Install any skill standalone (all `shared/` rules are pre-compiled into each skill's `SKILL.md` and `references/shared/`):

```bash
# Copy any standalone skill into your agent skills directory
cp -R skills/web-access ~/.agents/skills/web-access
cp -R skills/web-deep-research ~/.agents/skills/web-deep-research
cp -R skills/web-scrape-extract ~/.agents/skills/web-scrape-extract
cp -R skills/web-social-pulse ~/.agents/skills/web-social-pulse
cp -R skills/web-market-intel ~/.agents/skills/web-market-intel
cp -R skills/web-scholar-research ~/.agents/skills/web-scholar-research
cp -R skills/web-entity-prospect ~/.agents/skills/web-entity-prospect
cp -R skills/web-monitor ~/.agents/skills/web-monitor
cp -R skills/web-knowledge-builder ~/.agents/skills/web-knowledge-builder
```

Or install via the Skills CLI from GitHub:

```bash
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-access
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-deep-research
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-scrape-extract
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-social-pulse
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-market-intel
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-scholar-research
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-entity-prospect
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-monitor
npx -y skills@1.10.0 add chirag-panjabi/open-web-skills --skill web-knowledge-builder
```

---

## Repository Layout

```text
open-web-skills/
├── LICENSE                         # MIT License
├── README.md
├── shared/                         # Canonical rule partials (compiled into skills/)
│   ├── core-invariants.md
│   ├── security-boundaries.md
│   ├── citation-evidence-contract.md
│   ├── source-status-taxonomy.md
│   └── capability-ladder.md
├── skills/
│   ├── web-access/                 # Core Skill 1 (SKILL.md <= 150 lines)
│   ├── web-deep-research/          # Core Skill 2 (SKILL.md <= 150 lines)
│   ├── web-scrape-extract/         # Scenario Skill 1 (SKILL.md <= 150 lines)
│   ├── web-social-pulse/           # Scenario Skill 2 (SKILL.md <= 150 lines)
│   ├── web-market-intel/           # Scenario Skill 3 (SKILL.md <= 150 lines)
│   ├── web-scholar-research/       # Scenario Skill 4 (SKILL.md <= 150 lines)
│   ├── web-entity-prospect/        # Scenario Skill 5 (SKILL.md <= 150 lines)
│   ├── web-monitor/                # Scenario Skill 6 (SKILL.md <= 150 lines)
│   └── web-knowledge-builder/      # Scenario Skill 7 (SKILL.md <= 150 lines)
├── scripts/
│   ├── build.py                    # Syncs shared/ -> skills/ + validates links, budgets, lints, quirks
│   └── test_build.py               # Unit tests for build.py invariants
├── evals/
│   ├── cases/                      # Routing (97), Tier-0/Protocol (45), Security (27)
│   ├── run_evals.py                # Unified benchmark & CI gate runner
│   └── test_evals.py               # Unit tests for eval harness & writer firewall
├── domain-quirks/                  # Opt-in per-site llms.txt / API / selector registry
│   ├── README.md
│   ├── registry.schema.json
│   └── domains/                    # 15 curated Tier-0 domain recipes
├── .github/workflows/ci.yml        # Pinned CI workflow (build, unit tests, tsc, Node engine, evals)
├── examples/monitor-template.yml   # Starter GitHub Actions living web-monitor workflow
└── engine/                         # Optional zero-dep TypeScript/Node.js CLI & MCP (Node >= 22.6)
    ├── bin/web-doctor.mjs          # Live CLI/env capability probe (4-state audit, --live, --postmortem)
    ├── bin/web-kit.mjs             # Preflight, routing/hedging, fetch, monitor, audit-writer, pipelines
    ├── bin/web-mcp.mjs             # Optional zero-dep stdio MCP server entrypoint
    └── src/                        # cli, doctor, fetcher, html, mcp, monitor, pipelines, preflight, quirks, router, security, state-store, writer-audit
```

---

## Optional Accelerators (`engine/` & `domain-quirks/`)

All 9 skills under `skills/` are **100% standalone** and require **zero** external runtime or API keys. If Node.js 22.6+ is available, you can optionally use:

1. **`domain-quirks/` (Opt-In Tier-0 Recipe Registry):** Maps 15 high-traffic domains (`github.com`, `arxiv.org`, `huggingface.co`, `wikipedia.org`, `npmjs.com`, `pypi.org`, `sec.gov`, `pubmed.ncbi.nlm.nih.gov`, `news.ycombinator.com`, `reddit.com`, `polymarket.com`, `x.com`, `youtube.com`, `modelcontextprotocol.io`, `nextjs.org`) to official JSON APIs, `llms.txt`, `.md` mirrors, and clean content selectors (with `scope`: `resource` vs. `site-index`, `--no-quirks` opt-out, and full SSRF validation on every expanded URL).
2. **`web-doctor` (`engine/bin/web-doctor.mjs`):** Audits Tier-0 binaries (`node`, `python3`, `gh`, `defuddle`, `yt-dlp`, `agent-browser`) and Tier-1/2 env vars into 4 states (`WORKING`, `TURNED ON - UNVERIFIED`, `NOT WORKING`, `COULD BE ON`) without leaking secret values. Pass `--live` to probe keyless Tier-0 APIs + configured Tier-1 keys, or `--postmortem` to summarize persisted run telemetry and circuit breakers.
3. **`web-kit` (`engine/bin/web-kit.mjs`):**
   - `preflight` & `explain-routing` — 5-class query-trap preflight + trap-aware query sharpening, 8-intent classification, skill recommendation, and transparent Tier-0/Tier-1 provider ranking.
   - `search` — 2.5s hedged multi-provider search (and `--mode research` multi-provider RRF fusion + top-URL extraction), `--spans` passage slicing, `--freshness`, `--include-domains` / `--exclude-domains`, `0700`/`0600` circuit breakers, domain-diversity cap (`<= 2` per domain), spam-mirror filtering, SHA-256 response cache, and `<untrusted-web-data>` wrapping.
   - `fetch` & `validate-url` — SSRF-enforced HTTP fetching with `resource`-scoped Tier-0 endpoint routing, `quirk.selectors` + Markdown-preserving extraction (or safe `defuddle` fallback), DNS lookup validation, manual redirect re-validation, cross-origin auth-header stripping, `maxBytes` caps, SPA shell detection, and JSON-LD extraction.
   - `monitor check` & `monitor audit` — Local `.research/monitors/<slug>/` SHA-256 + per-field JSON baseline diffing across `extract`/`page`/`url-batch`/`site-crawl`/`search` modes with 4-tier severity (`Critical`/`High`/`Medium`/`Low`) that **never overwrites `snapshot.json` on failure** (starter workflow: [examples/monitor-template.yml](examples/monitor-template.yml)).
   - `audit-writer`, `sec-cik`, `packet-validate`, `scholar-dedup`, `csv-enrich`, `chunk-corpus`, `mcp` — Zero-dep workflow primitives for Non-Searching Writer checks, SEC ticker→CIK lookup, 10-file scholarly packet validation/BibTeX dedup, formula-safe CSV enrichment, heading-aware RAG `chunks.jsonl` generation, and stdio MCP hosting.
   - `probe-tier0` & `quirks` — Machine-readable Tier-0 endpoint planner integrated with `domain-quirks/`.

---

## Build, Validation & Evals

### 1. Sync & Validate Skills (Zero Dependencies, Python 3.10+)
```bash
python3 scripts/build.py          # Compile shared/ partials into standalone skills/
python3 scripts/build.py --check  # Verify zero drift, <=150 line budget, link integrity & security lints
python3 -m unittest scripts/test_build.py -v
```

### 2. Run Unified Eval Benchmark Suite
```bash
python3 -m unittest evals/test_evals.py -v
python3 evals/run_evals.py
python3 evals/run_evals.py --json
```

### 3. Optional TypeScript / Node.js Engine (`engine/`, Node >= 22.6)
All skills require **no engine installed**. If Node 22.6+ is available, you can optionally run the zero-dependency `web-doctor` and `web-kit` helpers:

```bash
node --experimental-strip-types --test engine/test/engine.test.ts
node engine/bin/web-doctor.mjs --json
node engine/bin/web-kit.mjs preflight "Compare Postgres vs ClickHouse trade-offs"
node engine/bin/web-kit.mjs explain-routing "FastAPI lifespan docs"
node engine/bin/web-kit.mjs probe-tier0 "https://en.wikipedia.org/wiki/Model_Context_Protocol"
node engine/bin/web-kit.mjs quirks "https://pypi.org/project/httpx/"
node engine/bin/web-kit.mjs validate-url "https://example.com/docs"
```

---

## License

[MIT](./LICENSE)
