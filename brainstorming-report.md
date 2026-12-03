# Deep Analysis & Multi-Methodology Brainstorming Report: Open-Source Web Skills Suite

**Date:** 2026-12-02  
**Corpus Audited:** All **141 `SKILL.md` files** listed in [`web-research-skills.md`](./web-research-skills.md) (**21,670 lines / 913,458 bytes**), companion directories (`references/`, `rules/`, `resources/`, `scripts/`, `evals/`, `tests/`), and **10 brainstorming skills** in `~/.agents/skills/`.

---

## 1. Corpus Audit: Strengths, Weaknesses, Gaps & Contradictions

### A. Best-in-Class Advantages to Preserve
1. **Routing, Capability Escalation & Token Economy**
   - **`web-search-plus`**: 8-intent query router, 2.5s hedge/fallback across 11 search + 7 extraction providers, SQLite circuit breakers (`v3/state.sqlite3`), `--explain-routing`, `--mode research` rank fusion, `--spans` passage slicing, domain-diversity cap (max 2/domain), spam/mirror filter, keyless SearXNG.
   - **`web-research-workflow`**: 3-tier ladder (`WebFetch` → `Tavily/API` → `agent-browser`), SPA detection heuristics (`<500 chars`, `<noscript>`, `__NEXT_DATA__`, `data-reactroot`, `ng-app`), graceful 2-tier degradation without keys.
   - **`efficient-web-research`**: GitHub API layered fetch (metadata + README → tree → ≤3 targeted files), 4-layer URL escalation (skim → anchor → full → browser), boilerplate stripping.
   - **`perplexity` & `documentation-lookup`**: Docs-first via Context7 (max 3 calls), workspace MCP priority, hard caps (`max_results: 3, max_tokens_per_page: 512`).
   - **`defuddle` & `jina-reader`**: Zero-key local HTML→Markdown (`defuddle`), IP-shielded remote JS rendering + CSS `--selector`/`--remove`/`--wait`/`--proxy` (`jina-reader`).
   - **`not-human-search-mcp`**: Probes `llms.txt`, OpenAPI specs, and MCP JSON-RPC endpoints as **Tier 0** before HTML scraping.

2. **Browser Automation & Structured Extraction**
   - **`web-scraper`**: 7-phase pipeline (`CLARIFY → RECON → STRATEGY → EXTRACT → TRANSFORM → VALIDATE → FORMAT`), JSON-LD Strategy E before DOM scraping, 10 typed schemas, normalization/dedup, `HIGH/MEDIUM/LOW` confidence, diff mode.
   - **`agent-browser`**: Rust CDP + `@eN` accessibility refs, CLI-served skill docs (`skills get`) preventing doc drift, `derive-client` (HAR → standalone API client).
   - **`browser-harness` & `skyvern-browser-automation`**: Compositor `click_at_xy` piercing shadow DOM/iframes, `http_get` ThreadPool for static bulk, first-run AI → replay cached script (10–100x faster).
   - **`firecrawl-interact` & `just-scrape`**: Persistent browser profiles with `--no-save-changes`, `--schema` JSON extraction, credit pre-check, `.research/` disk isolation + bounded `jq`/`rg`/`head` reading.
   - **`browser-automation`, `go-rod-master`, `playwright-expert`**: Role-based locators, auto-wait vs `waitForTimeout`, `Race()` outcomes, `HijackRequests` resource blocking, `p-limit`, trace-on-failure.

3. **Epistemic Rigor, Anti-Hallucination & Long-Horizon Control**
   - **`tavily-research`**: Strict separation of **Searcher** (8–12 call cap, URL required per claim, Gaps first-class) and **Non-Searching Report Writer** ("no URL in notes = excluded", finding-stating headings).
   - **`tavily-entity` & `tavily-list`**: 2 agreeing identifiers before enrichment (never average conflicting figures, >25-row CSV gate), fixed inclusion rule + cap upfront, canonical host/profile dedup, non-exhaustiveness disclosure.
   - **`deep-web-research`, `comprehensive-research-agent`, `wiki-researcher`**: Symmetrical Baseline + Contextual Sweep, Contradictions table, never cite unretrieved URLs, explicit `"what I HAVEN'T explored"` boundaries.
   - **`research-ops` & `research-prompt`**: 4-type claim labeling (`sourced fact` / `user-provided` / `inference` / `recommendation`), self-critique gap pass, promote-to-monitor check.
   - **`academic-pipeline`, `research-lookup`, `literature-review`**: 7-Mode AI Failure Checklist, blocking integrity gates, interaction-count round-trip budget (`DELEGATE-52`: long-horizon corruption compounds with round-trips, not just token volume), `ARS_MODEL_TIERING`, **10-file deterministic research packet** (`packet.json`, `packet.md`, `references.json`, `references.bib`, `evidence-matrix.json`, `claim-source-map.json`, `synthesis.json`, `section-briefs.json`, `coverage.json`, `search-ledger.json`), PRISMA search log, 4-step deduplication, retraction filtering.

4. **Social, Domain Intelligence, Monitoring & Diagnostics**
   - **`last30days`**: Query Quality Pre-Flight (5 keyword-trap classes), bidirectional entity resolution, **10-state `source_status`** (`no-results` vs `rate-limited`/`auth-failed`/`schema-drift`), 4-state `doctor` + `--postmortem` + `--preflight`, keyless social floor (HN Algolia, Polymarket, Wikidata, USPTO, `yt-dlp`).
   - **`adhx`, `hugging-face-papers`, `ii-commons`, `bgpt-paper-search`, `firecrawl-research-index`**: Zero-auth `.md` endpoints (`hf.co/papers/{ID}.md`), HyDE + citation-graph expansion + in-body verification, daily corpus `cutoff`, 25+ full-text experimental fields.
   - **`competitor-profiling`, `competitive-platform-analysis`, `competitive-report-structure`, `customer-research`, `prospecting`, `xvary-stock-research`, `prediction-market-oracle-research`**: Date-stamped raw snapshots, positioning-brief-first scoping, no-blended-total-score bias control, 8 Compliance Guardrails (GDPR/CAN-SPAM lineage), Kill Criteria, liquidity/spread vetting.
   - **`firecrawl-monitor`, `tavily-monitor`, `parallel-monitor`, `web-research-workflow` monitoring rules**: Query=recall vs `--goal`=precision, per-field JSON diffing + `max_age_hours` cache bypass, `--include-completions` audit, CI cron diffing.

### B. Disadvantages, Silos & Structural Bugs Found in the Existing 141 Skills
1. **Redundancy & Bloat:** 30 Rube clones (91 lines each differing on 12 template lines), 10 Apify skills sharing boilerplate (`${CLAUDE_PLUGIN_ROOT}` and hardcoded `~/.claude/skills/apify-ecommerce` paths that break outside Claude's plugin layout), 2 near-identical Hugging Face paper skills (`hugging-face-papers` vs `huggingface-papers`), 3 thin install stubs (`tavily-web`, `firecrawl-scraper`, `context7-auto-research`).
2. **Broken Local References:** Missing referenced files across `browser-harness` (`bin/browser-harness`, `agent-workspace/agent_helpers.py`), `academic-pipeline` (`references/intent_clarification_protocol.md`, `scripts/check_pipeline_integrity.py`), `prospecting` (`tools/REGISTRY.md`), `firecrawl` (links to optional sibling skills like `../firecrawl-download/SKILL.md` and `../firecrawl-developer-index/SKILL.md` when not installed), `search-specialist`, `puppeteer-skill`, `scientific-writing`, `pubmed-database`.
3. **Siloed Security Controls:** No single skill combines all 5 security layers:
   - SSRF + parser-differential + `0700/0600` cache + `Retry-After` cap (`web-search-plus`)
   - Indirect prompt-injection untrusted-data isolation (`firecrawl/rules/security.md`, `research-lookup`, `last30days`)
   - Argv-array `spawnSync` command-injection defense (`ii-commons`)
   - Pinned supply-chain installs (`auto-research`)
   - GDPR/CAN-SPAM & ToS consent guardrails (`prospecting`)
4. **Hidden Operational Traps:** `parallel-data-enrichment` ignores `--target` in `--no-wait` mode and omits citations in async polling; `firecrawl-scrape --query` adds +5 credits; `browser-harness` contains duplicated sections; `research-lookup`'s 2026-09-30 review relied on mocked integration tests.
5. **Under-used Eval Assets:** 8 skills ship existing eval/test suites (`web-research-workflow/test-cases.json`, `web-search-plus/tests`, `last30days/scripts/evaluate_search_quality.py`, `competitor-profiling/evals/evals.json`, `customer-research/evals/evals.json`, `prospecting/evals/evals.json`, `xvary-stock-research/tests`, `notion-research-documentation/evaluations`) that are disconnected from each other.

### C. Five Direct Cross-Skill Contradictions Reconciled
| Contradiction | Conflict Across Skills | Resolution in New Architecture |
|---|---|---|
| **Background shell `&`** | `firecrawl` uses `--silent &`; `tavily-search` bans `&`, `$(...)`, loops | Harness-neutral parallel tool calls or a CLI `--batch` flag; never raw bash `&` |
| **Package pinning** | `firecrawl` / `just-scrape` suggest `@latest`; `auto-research` bans `@latest` | Pin exact versions in docs/lockfiles; never auto-install unpinned packages |
| **Stealth / anti-bot** | `browser-automation` / `go-rod-master` include stealth; `web-scraper` / `skyvern` / `prospecting` forbid bypass | Strict compliance policy: APIs & `llms.txt` first; browser mode is for JS rendering & authorized sessions only |
| **Output formatting** | `academic-deep-research` forbids tables; `last30days` bans `##` & em-dashes; `tavily-research` / `web-scraper` require tables & `##` headings | Explicit **Output Format Profiles** (`brief`, `report`, `table`, `json-packet`, `academic-prose`, `battlecard`) |
| **Stopping threshold** | `efficient-web-research` stops at 1–3 URLs; `deep-web-research` ≥3; `research-lookup` 60 refs | Parameterized **Rigor Dial** (`quick` / `standard` / `deep` / `exhaustive`) with explicit call & source bounds |

---

## 2. Multi-Methodology Brainstorming Synthesis

*(Applying `brainstorming`, `brainstorming-research-ideas`, `creative-thinking-for-research`, `scientific-brainstorming`, `brainstorm-ideas-new/existing`, `multi-agent-brainstorming`, `brainstorm-experiments-new/existing`, and `web-project-brainstorming`.)*

### A. Understanding Lock & Non-Functional Requirements
- **Goal:** Build an open-source repo of ultra-high-quality web skills covering all web-related scenarios, synthesizing the strengths of all 141 skills while removing bloat, vendor lock-in, broken refs, and hallucinations.
- **NFRs:**
  1. **Cross-Harness Portability:** Zero-key Tier 0 baseline working natively across Claude Code, Codex, Cursor, Antigravity, Gemini CLI, OpenCode.
  2. **Context Economy:** Root `SKILL.md` ≤ 150 lines via progressive disclosure; raw web outputs isolated to `.research/<run>/` on disk.
  3. **Defense-in-Depth Security:** SSRF guard, `<untrusted-web-data>` isolation, argv-safe execution, secret redaction, cost/ToS consent gates.
  4. **Deterministic Verification:** Schema-validated artifacts + automated `evals/` benchmark suite.

### B. Key Janusian Syntheses & Bisociation Breakthroughs
- **1 Mega-Skill vs. 141 Micro-Skills → 2 Core Skills + 7 Scenario Skills + Optional Engine**: Avoids 141-skill trigger collisions and 1,000-line context rot while keeping trade-offs explicit.
- **Zero-Key Portability vs. Paid Depth → 3-Tier Capability Ladder**:
  - *Tier 0 (Free/Local):* `llms.txt`/OpenAPI/MCP probes, GitHub/arXiv/PubMed/EDGAR/HN/Polymarket APIs, `hf.co/papers/*.md`, `defuddle`, native `WebFetch`/`WebSearch`, local CDP.
  - *Tier 1 (Fast BYOK):* Hedged multi-provider search/extract (`web-search-plus` style with SQLite circuit breakers).
  - *Tier 2 (Async/Cloud):* Parallel FindAll/Enrich/Task, Firecrawl Interact/Agent, DataForSEO.
- **Bisociation Combinations:**
  - *API-First Extraction:* `not-human-search-mcp` (`llms.txt`/MCP) × `web-scraper` (JSON-LD) × `agent-browser` (`derive-client` HAR→API) probes structured endpoints before rendering DOM.
  - *Zero-Hallucination Synthesis:* `tavily-research` (non-searching writer) × `research-lookup` (10-file packet) × `academic-pipeline` (7-mode failure gate & `DELEGATE-52` round-trip budget).
  - *Self-Healing Telemetry:* `web-search-plus` circuit breakers × `last30days` 10-state `source_status` & `doctor --postmortem`.
  - *Zero-Cost Living Monitors:* `skyvern` (AI once → replay script) × `firecrawl-monitor` (per-field JSON diff) × CI cron diffing.

### C. What Else Can Be Built Beyond "Just Skills"?
1. **`web-doctor` Diagnostic CLI/Script:** Probes installed tools (`defuddle`, `yt-dlp`, `agent-browser`, `tvly`, `firecrawl`, `parallel-cli`), MCPs, and API keys to output a live capability matrix.
2. **`web-skill-bench` Public Eval Harness:** Merges the 8 existing eval/test suites to score any agent + skill on citation faithfulness, unretrieved-URL rate, SPA recovery, token cost, and prompt-injection resistance.
3. **Skill Compiler (`scripts/build.py`):** Compiles shared security/citation/disk-isolation partials into standalone `npx skills add`-compatible packages and runs CI link-checking & line-budget enforcement.
4. **`domain-quirks/` Registry:** Opt-in per-site recipes mapping popular domains to `llms.txt`, RSS, `.md`, or public JSON endpoints.
5. **Living Monitor Runner:** GitHub Actions / local cron templates for deterministic git-diffable web monitoring.

---

## 3. Proposed 9-Skill Open-Source Suite & Explicit Trade-Offs

| # | Proposed Skill | Merges Best Of | Primary Scenario | Key Trade-Offs |
|---|---|---|---|---|
| **1** | **`web-access`** *(Core Router & Token-Optimal Fetch/Search)* | `efficient-web-research`, `web-research-workflow`, `web-search-plus`, `defuddle`, `jina-reader`, `exa-web-search-free`, `brave-search`, `documentation-lookup`, `not-human-search-mcp`, `perplexity` | Everyday lookups, docs lookup, GitHub/URL reading, query routing | Optimizes **speed & token economy** (stops once answered); trades away exhaustive cross-checking |
| **2** | **`web-deep-research`** *(Multi-Source Verified Synthesis)* | `deep-research`, `deep-web-research`, `tavily-research`, `research-ops`, `research-prompt`, `comprehensive-research-agent`, `web-research`, `parallel-deep-research`, `firecrawl-deep-research`, `wiki-researcher` | Complex research, tech comparisons, policy/strategy memos | Optimizes **epistemic rigor & contradiction tracking** (non-searching writer, 4-type claim labels); slower & higher token usage |
| **3** | **`web-scrape-extract`** *(Structured Data & Browser Automation)* | `web-scraper`, `agent-browser`, `browser-harness`, `skyvern`, `just-scrape`, `firecrawl-scrape/map/crawl/interact/agent`, `browser-automation`, `go-rod-master`, `playwright-expert`, `apify-ecommerce` | Tables, listings, pagination, SPAs, JSON-LD, HAR→API, authorized sessions | Optimizes **structural precision & schema validation**; higher complexity & requires ToS/browser guardrails |
| **4** | **`web-social-pulse`** *(Community, Trends & Media)* | `last30days`, `adhx`, `developer-listening`, `youtube-summarizer`, `x-twitter-scraper`, `apify-*` social | Last-30-day sentiment across Reddit, HN, X, YouTube, GitHub, Polymarket | Optimizes **recency & authentic voice** (`source_status`, trap preflight); not sole proof for hard technical specs |
| **5** | **`web-market-intel`** *(Competitive, Customer & Market Diligence)* | `market-research`, `competitor-profiling`, `competitive-*`, `customer-research`, `firecrawl-market/competitive`, `xvary-stock-research`, `prediction-market-oracle-research` | Competitor dossiers, pricing matrices, battlecards, VOC, market sizing, SEC memos | Optimizes **decision readiness** (no blended score bias, Kill Criteria); domain-opinionated |
| **6** | **`web-scholar-research`** *(Academic, Clinical, Legal & Technical Literature)* | `academic-pipeline`, `research-lookup`, `literature-review`, `firecrawl-research-index/papers`, `pubmed-database`, `ii-commons`, `bgpt-paper-search`, `hugging-face-papers`, `academic-deep-research`, `scholar-evaluation` | Systematic/PRISMA reviews, clinical/arXiv/US-gov verification, manuscript packets | Optimizes **reproducibility & citation integrity** (10-file packet, retraction check, 7-mode gate); highest latency/cost |
| **7** | **`web-entity-prospect`** *(Entity Resolution, Lists & Compliant Prospecting)* | `tavily-entity`, `tavily-list`, `parallel-findall`, `parallel-data-enrichment`, `prospecting`, `lead-research-assistant`, `oss-hunter`, `apify-lead-generation` | Deduplicated target lists, CSV enrichment, CRM dossiers, OSS issue hunting | Optimizes **entity accuracy & GDPR/CAN-SPAM compliance** (2-ID disambiguation, >25-row gate); blocks illicit bulk scraping |
| **8** | **`web-monitor`** *(Change Detection, Snapshots & Diffs)* | `firecrawl-monitor`, `tavily-monitor`, `parallel-monitor`, `web-research-workflow` monitoring rules, `data-scraper-agent` | Tracking pricing, docs, changelogs, SEC filings, job boards over time | Optimizes **signal-to-noise diffs** (SHA-256 + JSON field diffs, `max_age_hours`); requires cron/webhook/re-invocation |
| **9** | **`web-knowledge-builder`** *(Corpora, Docs Mirrors & Workspace Publishing)* | `firecrawl-knowledge-base`, `firecrawl-parse`, `notion-research-documentation`, `idea-os` | RAG chunks, fine-tuning JSONL, offline docs mirrors, Notion/PRD handoffs | Optimizes **clean downstream ingestion** (boilerplate removal, provenance headers); storage/sync oriented |

*(Adversarial Review Resolutions: every skill works standalone with zero dependencies via `npx skills add`; mutually exclusive `"Use / Do NOT Use (Route to X)"` tables prevent trigger collisions; recursive subagent spawning is forbidden; paid bulk ops >25 rows or >20 crawl pages require preflight confirmation.)*

---

## 4. Proposed Repo Layout & Phased Roadmap

```text
open-web-skills/
├── README.md                  # Capability matrix, trade-offs table, 1-line install
├── skills/                    # 9 standalone, zero-dep skills (npx skills add compatible)
├── shared/                    # Canonical rule partials (security, citations, source_status)
├── engine/                    # Optional Python/TS CLI+MCP (web-kit + web-doctor)
├── domain-quirks/             # Opt-in per-site llms.txt / API / selector playbooks
├── evals/                     # Unified benchmark harness (from the 8 existing eval suites)
└── scripts/build.py           # Compiles shared/ into skills + CI ref/budget linter
```

- **Phase 1 (MVP & Validation):** Build `shared/` contracts + `skills/web-access` + `skills/web-deep-research` + `evals/` + `scripts/build.py`. Run XYZ validation experiments:
  - *H1 (Tier-0 Viability):* ≥80% of 20 mixed test cases pass with 0 paid API keys.
  - *H2 (Routing Accuracy):* ≥90% of 30 mixed prompts route to the intended skill cleanly.
  - *H3 (Non-Searching Writer):* ≥80% reduction in uncited claims & 0 unretrieved URLs vs. single-pass baseline.
- **Phase 2 (Core Scenario Expansion):** Ship `web-scrape-extract`, `web-social-pulse`, `web-monitor`, and `web-entity-prospect`.
- **Phase 3 (Domain Mastery & Optional Engine):** Ship `web-market-intel`, `web-scholar-research`, `web-knowledge-builder`, optional `engine/` (`web-kit` + `web-doctor`), and `domain-quirks/`.

---

## 5. Open Decisions & Next Checks Needed Before Phase 1
1. **License Audit:** Existing skills span MIT, Apache-2.0, ISC, AGPL-3.0 (`skyvern`), and unspecified licenses—patterns will be cleanly re-authored, and any vendored code needs license verification.
2. **Executable Code Audit:** Deep code review of `web-search-plus/wsp_core/` (68 files), `last30days/scripts/` (207 files), `research-lookup/scripts/`, and `xvary-stock-research/tools/` plus live execution of `web-search-plus/tests/` and `xvary-stock-research/tests/`.
3. **Your Preferences:**
   - Target OSS license (**MIT** vs. **Apache-2.0**)?
   - Optional `engine/` runtime (**Python 3.10+**, **TypeScript/Node**, or **both**)?
   - Which Phase 2 scenarios matter most to you first?
