# Web Research Skills Inventory

**Last Updated:** 2026-12-02  
**Total Tracked Skills:** 141 (103 pre-existing + 38 newly installed)

## Where Skills Live on This Mac
- **Shared Agent Skills (`~/.agents/skills/`)** — Symlinked at `~/.gemini/config/skills` and shared across Antigravity, Codex, Claude Code, Cursor, Amp, Cline, and other universal harnesses. Lockfile: `/Users/chirag/.agents/.skill-lock.json`.
- **Antigravity IDE Skills (`~/.gemini/antigravity-ide/skills/`)** — IDE-specific skill directory (includes several unique Apify, Tavily, Firecrawl, and research skills).
- **Codex Skills (`~/.codex/skills/`)** — Codex-specific skills (e.g., `notion-research-documentation`).

---

## 1. Core Web Research & Deep-Research Workflows (17)

| Skill | Status | Source / Location | Purpose |
| :--- | :--- | :--- | :--- |
| `deep-research` | Existing | [`~/.agents/skills/deep-research/SKILL.md`](file:///Users/chirag/.agents/skills/deep-research/SKILL.md) | Multi-source deep research using `firecrawl` and `exa` MCPs; outputs cited reports |
| `deep-web-research` | Existing | [`~/.agents/skills/deep-web-research/SKILL.md`](file:///Users/chirag/.agents/skills/deep-web-research/SKILL.md) | 3+ independent sources, bias symmetry, contradiction log → `01_research_findings.md` |
| `efficient-web-research` | Existing | [`~/.agents/skills/efficient-web-research/SKILL.md`](file:///Users/chirag/.agents/skills/efficient-web-research/SKILL.md) | Token-efficient protocol for URLs, GitHub API, PDFs, and search queries |
| `search-specialist` | Existing | [`~/.agents/skills/search-specialist/SKILL.md`](file:///Users/chirag/.agents/skills/search-specialist/SKILL.md) | Advanced query formulation, domain filtering, and `WebFetch` deep-dives |
| `pi-web-search` | Existing | [`~/.agents/skills/pi-web-search/SKILL.md`](file:///Users/chirag/.agents/skills/pi-web-search/SKILL.md) | Web/code search and PDF/YouTube/GitHub fetching via `pi-web-access` |
| `research-ops` | Existing | [`~/.agents/skills/research-ops/SKILL.md`](file:///Users/chirag/.agents/skills/research-ops/SKILL.md) | Evidence-first router across `exa-search`, `deep-research`, and `market-research` |
| `research` | Existing | [`~/.agents/skills/research/SKILL.md`](file:///Users/chirag/.agents/skills/research/SKILL.md) | Spins up a background agent to verify primary sources and write cited Markdown |
| `research-prompt` | Existing | [`~/.agents/skills/research-prompt/SKILL.md`](file:///Users/chirag/.agents/skills/research-prompt/SKILL.md) | Converts vague research needs into precise deep-research prompts |
| `comprehensive-research-agent` | Existing | [`~/.agents/skills/comprehensive-research-agent/SKILL.md`](file:///Users/chirag/.agents/skills/comprehensive-research-agent/SKILL.md) | Validation, error recovery, and transparent reasoning across multi-tool calls |
| `auto-research` | Existing | [`~/.agents/skills/auto-research/SKILL.md`](file:///Users/chirag/.agents/skills/auto-research/SKILL.md) | User-approved web search or ChatGPT consultation before implementation |
| `idea-os` | Existing | [`~/.agents/skills/idea-os/SKILL.md`](file:///Users/chirag/.agents/skills/idea-os/SKILL.md) | 5-phase pipeline (`triage → clarify → research → PRD → plan`) |
| `web-research` | **New** (`langchain-ai/deepagentsjs`) | [`~/.agents/skills/web-research/SKILL.md`](file:///Users/chirag/.agents/skills/web-research/SKILL.md) | LangChain DeepAgents structured research plan (`research_plan.md`) & subagent synthesis |
| `web-research-workflow` | **New** (`yonatangross/orchestkit`) | [`~/.agents/skills/web-research-workflow/SKILL.md`](file:///Users/chirag/.agents/skills/web-research-workflow/SKILL.md) | Decision tree auto-selecting WebFetch, Tavily, or `agent-browser` |
| `gpt-researcher` | **New** (`assafelovic/gpt-researcher`) | [`~/.agents/skills/gpt-researcher/SKILL.md`](file:///Users/chirag/.agents/skills/gpt-researcher/SKILL.md) | Autonomous web & local deep research agent producing cited reports |
| `academic-deep-research` | **New** (`kesslerio/academic-deep-research-skill`) | [`~/.agents/skills/academic-deep-research/SKILL.md`](file:///Users/chirag/.agents/skills/academic-deep-research/SKILL.md) | Transparent two-cycle-per-theme exhaustive research methodology |
| `research-lookup` | **New** (`k-dense-ai/scientific-agent-skills`) | [`~/.agents/skills/research-lookup/SKILL.md`](file:///Users/chirag/.agents/skills/research-lookup/SKILL.md) | Scholarly evidence & reference lookup (dependency for `scientific-writing`) |
| `web-search-plus` | **New** (`robbyczgw-cla/web-search-plus`) | [`~/.agents/skills/web-search-plus/SKILL.md`](file:///Users/chirag/.agents/skills/web-search-plus/SKILL.md) | Multi-provider search & extraction router (Serper, Brave, Tavily, Exa, Firecrawl, Linkup, You.com, SearXNG) |

---

## 2. Search Engines, URL Readers & Docs Lookup (14)

| Skill | Status | Source / Location | Purpose |
| :--- | :--- | :--- | :--- |
| `exa-search` | Existing | [`~/.agents/skills/exa-search/SKILL.md`](file:///Users/chirag/.agents/skills/exa-search/SKILL.md) | Neural web, code, company, and people search via Exa MCP |
| `tavily-web` | Existing | [`~/.gemini/antigravity-ide/skills/tavily-web/SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/tavily-web/SKILL.md) | Web search, URL extraction, and crawling via Tavily API |
| `firecrawl-scraper` | Existing | [`~/.gemini/antigravity-ide/skills/firecrawl-scraper/SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/firecrawl-scraper/SKILL.md) | Deep scraping, screenshots, PDF parsing, and crawling via Firecrawl API |
| `defuddle` | Existing | [`~/.agents/skills/defuddle/SKILL.md`](file:///Users/chirag/.agents/skills/defuddle/SKILL.md) | Clean markdown extraction from URLs via Defuddle CLI |
| `not-human-search-mcp` | Existing | [`~/.agents/skills/not-human-search-mcp/SKILL.md`](file:///Users/chirag/.agents/skills/not-human-search-mcp/SKILL.md) | Search AI-ready websites, MCP endpoints, and APIs |
| `documentation-lookup` | Existing | [`~/.agents/skills/documentation-lookup/SKILL.md`](file:///Users/chirag/.agents/skills/documentation-lookup/SKILL.md) | Up-to-date framework/library docs via Context7 MCP |
| `context7-auto-research` | Existing | [`~/.gemini/antigravity-ide/skills/context7-auto-research/SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/context7-auto-research/SKILL.md) | Auto-fetch latest library/framework documentation via Context7 API |
| `mmx-cli` | Existing | [`~/.agents/skills/mmx-cli/SKILL.md`](file:///Users/chirag/.agents/skills/mmx-cli/SKILL.md) | MiniMax AI platform CLI including web search |
| `jina-reader` | **New** (`sundial-org/awesome-openclaw-skills`) | [`~/.agents/skills/jina-reader/SKILL.md`](file:///Users/chirag/.agents/skills/jina-reader/SKILL.md) | Jina AI Reader API (`read`, `search`, `ground` fact-checking) |
| `exa-web-search-free` | **New** (`sundial-org/awesome-openclaw-skills`) | [`~/.agents/skills/exa-web-search-free/SKILL.md`](file:///Users/chirag/.agents/skills/exa-web-search-free/SKILL.md) | Free Exa MCP search for web, code docs, and company intel (no API key required) |
| `brave-search` | **New** (`badlogic/pi-skills`) | [`~/.agents/skills/brave-search/SKILL.md`](file:///Users/chirag/.agents/skills/brave-search/SKILL.md) | Lightweight web search & content extraction via Brave Search API |
| `perplexity` | **New** (`softaworks/agent-toolkit`) | [`~/.agents/skills/perplexity/SKILL.md`](file:///Users/chirag/.agents/skills/perplexity/SKILL.md) | Web search and research using Perplexity AI |
| `just-scrape` | **New** (`scrapegraphai/just-scrape`) | [`~/.agents/skills/just-scrape/SKILL.md`](file:///Users/chirag/.agents/skills/just-scrape/SKILL.md) | ScrapeGraph AI CLI for search, scraping, structured JSON extraction, crawling, and monitoring |
| `agent-browser` | **New** (`vercel-labs/agent-browser`) | [`~/.agents/skills/agent-browser/SKILL.md`](file:///Users/chirag/.agents/skills/agent-browser/SKILL.md) | Headless browser automation CLI for AI agents on JS-heavy/interactive pages |

---

## 3. Official Provider Suites (26 — Newly Installed)

### Firecrawl (`firecrawl/cli` + `firecrawl/firecrawl-workflows` — 15)
- `firecrawl` — [`~/.agents/skills/firecrawl/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl/SKILL.md) — General live-web routing via Firecrawl CLI
- `firecrawl-search` — [`~/.agents/skills/firecrawl-search/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-search/SKILL.md) — Web search with relevant excerpts & optional full-page content
- `firecrawl-scrape` — [`~/.agents/skills/firecrawl-scrape/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-scrape/SKILL.md) — Read a known URL or run a discovered workflow/provider
- `firecrawl-crawl` — [`~/.agents/skills/firecrawl-crawl/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-crawl/SKILL.md) — Bulk-extract linked pages across a site or docs section
- `firecrawl-map` — [`~/.agents/skills/firecrawl-map/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-map/SKILL.md) — Discover and filter a site's URLs
- `firecrawl-agent` — [`~/.agents/skills/firecrawl-agent/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-agent/SKILL.md) — Autonomous multi-page navigation & structured extraction
- `firecrawl-interact` — [`~/.agents/skills/firecrawl-interact/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-interact/SKILL.md) — Live browser interaction (click, forms, login, pagination, scroll)
- `firecrawl-parse` — [`~/.agents/skills/firecrawl-parse/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-parse/SKILL.md) — Convert local files (PDF, DOCX, XLSX, HTML) to Markdown
- `firecrawl-monitor` — [`~/.agents/skills/firecrawl-monitor/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-monitor/SKILL.md) — Webhook/email alerts on web changes
- `firecrawl-research-index` — [`~/.agents/skills/firecrawl-research-index/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-research-index/SKILL.md) — Semantic search across Firecrawl's paper abstract index (PubMed, bioRxiv, medRxiv, arXiv)
- `firecrawl-deep-research` — [`~/.agents/skills/firecrawl-deep-research/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-deep-research/SKILL.md) — Intensive, cited analytical reports with contrarian views & open questions
- `firecrawl-market-research` — [`~/.agents/skills/firecrawl-market-research/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-market-research/SKILL.md) — Cited market size, growth, trends, and company financials
- `firecrawl-competitive-intel` — [`~/.agents/skills/firecrawl-competitive-intel/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-competitive-intel/SKILL.md) — Competitor pricing, features, and changelog monitoring
- `firecrawl-research-papers` — [`~/.agents/skills/firecrawl-research-papers/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-research-papers/SKILL.md) — Academic papers, whitepapers, and technical reports synthesis
- `firecrawl-knowledge-base` — [`~/.agents/skills/firecrawl-knowledge-base/SKILL.md`](file:///Users/chirag/.agents/skills/firecrawl-knowledge-base/SKILL.md) — Build RAG-ready / LLM-ready local corpora from web sources

### Tavily (`tavily-ai/skills` — 5)
- `tavily-search` — [`~/.agents/skills/tavily-search/SKILL.md`](file:///Users/chirag/.agents/skills/tavily-search/SKILL.md) — Web search, URL extraction, site map & crawl via `tvly` / Tavily MCP
- `tavily-research` — [`~/.agents/skills/tavily-research/SKILL.md`](file:///Users/chirag/.agents/skills/tavily-research/SKILL.md) — Deep multi-source synthesis & reports
- `tavily-monitor` — [`~/.agents/skills/tavily-monitor/SKILL.md`](file:///Users/chirag/.agents/skills/tavily-monitor/SKILL.md) — Cadenced search/extraction monitoring against saved baselines
- `tavily-entity` — [`~/.agents/skills/tavily-entity/SKILL.md`](file:///Users/chirag/.agents/skills/tavily-entity/SKILL.md) — Company/person/org CRM enrichment from authoritative web sources
- `tavily-list` — [`~/.agents/skills/tavily-list/SKILL.md`](file:///Users/chirag/.agents/skills/tavily-list/SKILL.md) — Deduplicated tables of matched entities from web search

### Parallel Web (`parallel-web/parallel-agent-skills` — 6)
- `parallel-web-search` — [`~/.agents/skills/parallel-web-search/SKILL.md`](file:///Users/chirag/.agents/skills/parallel-web-search/SKILL.md) — CLI-backed web search & saved JSON output
- `parallel-web-extract` — [`~/.agents/skills/parallel-web-extract/SKILL.md`](file:///Users/chirag/.agents/skills/parallel-web-extract/SKILL.md) — CLI-backed URL extraction
- `parallel-deep-research` — [`~/.agents/skills/parallel-deep-research/SKILL.md`](file:///Users/chirag/.agents/skills/parallel-deep-research/SKILL.md) — Exhaustive, long-form investigation tasks
- `parallel-findall` — [`~/.agents/skills/parallel-findall/SKILL.md`](file:///Users/chirag/.agents/skills/parallel-findall/SKILL.md) — Structured entity discovery matching natural-language criteria
- `parallel-monitor` — [`~/.agents/skills/parallel-monitor/SKILL.md`](file:///Users/chirag/.agents/skills/parallel-monitor/SKILL.md) — Recurring web change tracking
- `parallel-data-enrichment` — [`~/.agents/skills/parallel-data-enrichment/SKILL.md`](file:///Users/chirag/.agents/skills/parallel-data-enrichment/SKILL.md) — Bulk CSV/inline enrichment with web-sourced fields

---

## 4. General Scraping & Browser-Backed Extraction (10 — Existing)

| Skill | Location | Purpose |
| :--- | :--- | :--- |
| `web-scraper` | [`~/.agents/skills/web-scraper/SKILL.md`](file:///Users/chirag/.agents/skills/web-scraper/SKILL.md) | Multi-strategy structured scraping with pagination & CSV/JSON export |
| `data-scraper-agent` | [`~/.agents/skills/data-scraper-agent/SKILL.md`](file:///Users/chirag/.agents/skills/data-scraper-agent/SKILL.md) | Scheduled automated public-source scraping agents |
| `skyvern-browser-automation` | [`~/.agents/skills/skyvern-browser-automation/SKILL.md`](file:///Users/chirag/.agents/skills/skyvern-browser-automation/SKILL.md) | AI-powered browser navigation, form filling, and structured extraction |
| `browser-automation` | [`~/.agents/skills/browser-automation/SKILL.md`](file:///Users/chirag/.agents/skills/browser-automation/SKILL.md) | Reliable selector, waiting, and anti-detection browser scraping patterns |
| `browser-harness` | [`~/.agents/skills/browser-harness/SKILL.md`](file:///Users/chirag/.agents/skills/browser-harness/SKILL.md) | Drive an existing browser over CDP for authenticated/interactive pages |
| `subagent-browser` | [`~/.agents/skills/subagent-browser/SKILL.md`](file:///Users/chirag/.agents/skills/subagent-browser/SKILL.md) | Native headed browser subagent patterns & session recording |
| `go-rod-master` | [`~/.agents/skills/go-rod-master/SKILL.md`](file:///Users/chirag/.agents/skills/go-rod-master/SKILL.md) | Go (`go-rod` / CDP) browser automation & stealth scraping patterns |
| `puppeteer-skill` | [`~/.agents/skills/puppeteer-skill/SKILL.md`](file:///Users/chirag/.agents/skills/puppeteer-skill/SKILL.md) | Headless Chrome / Puppeteer scraping & PDF generation |
| `playwright-expert` | [`~/.agents/skills/playwright-expert/SKILL.md`](file:///Users/chirag/.agents/skills/playwright-expert/SKILL.md) | Playwright browser automation, fixtures, and visual inspection |
| `playwright-pro` | [`~/.agents/skills/playwright-pro/SKILL.md`](file:///Users/chirag/.agents/skills/playwright-pro/SKILL.md) | Production Playwright automation toolkit |

---

## 5. Social, Community & Trend Research (5 — Existing)

| Skill | Location | Purpose |
| :--- | :--- | :--- |
| `last30days` | [`~/.agents/skills/last30days/SKILL.md`](file:///Users/chirag/.agents/skills/last30days/SKILL.md) | Researches discussions from the last 30 days across Reddit, X, YouTube, TikTok, HN, Polymarket, GitHub, and web |
| `adhx` | [`~/.agents/skills/adhx/SKILL.md`](file:///Users/chirag/.agents/skills/adhx/SKILL.md) | Converts X/Twitter links into clean LLM-friendly JSON without scraping |
| `x-twitter-scraper` | [`~/.agents/skills/x-twitter-scraper/SKILL.md`](file:///Users/chirag/.agents/skills/x-twitter-scraper/SKILL.md) | X/Twitter search, user lookup, follower export, and monitoring via Xquik |
| `developer-listening` | [`~/.agents/skills/developer-listening/SKILL.md`](file:///Users/chirag/.agents/skills/developer-listening/SKILL.md) | Tracks developer sentiment across GitHub, Hacker News, Reddit, and Stack Overflow |
| `youtube-summarizer` | [`~/.gemini/antigravity-ide/skills/youtube-summarizer/SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/youtube-summarizer/SKILL.md) | Extracts YouTube transcripts and generates structured summaries |

---

## 6. Managed Connectors: Rube MCP & Apify (39 — Existing)

### Rube MCP (Composio) — AI Search & News (`~/.agents/skills/` — 8)
- `tavily-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/tavily-automation/SKILL.md)
- `exa-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/exa-automation/SKILL.md)
- `perplexityai-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/perplexityai-automation/SKILL.md)
- `openperplex-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/openperplex-automation/SKILL.md)
- `linkup-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/linkup-automation/SKILL.md)
- `yousearch-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/yousearch-automation/SKILL.md)
- `news-api-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/news-api-automation/SKILL.md)
- `parallel-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/parallel-automation/SKILL.md)

### Rube MCP (Composio) — SERP APIs (`~/.agents/skills/` — 4)
- `serpapi-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/serpapi-automation/SKILL.md)
- `serpdog-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/serpdog-automation/SKILL.md)
- `serply-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/serply-automation/SKILL.md)
- `zenserp-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/zenserp-automation/SKILL.md)

### Rube MCP (Composio) — Scraping & Cloud Browsers (`~/.agents/skills/` — 17)
- `zenrows-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/zenrows-automation/SKILL.md)
- `scrapfly-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scrapfly-automation/SKILL.md)
- `scrapingbee-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scrapingbee-automation/SKILL.md)
- `scrapingant-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scrapingant-automation/SKILL.md)
- `scrape-do-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scrape-do-automation/SKILL.md)
- `scrapegraph-ai-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scrapegraph-ai-automation/SKILL.md)
- `webscraping-ai-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/webscraping-ai-automation/SKILL.md)
- `brightdata-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/brightdata-automation/SKILL.md)
- `browseai-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/browseai-automation/SKILL.md)
- `kadoa-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/kadoa-automation/SKILL.md)
- `hyperbrowser-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/hyperbrowser-automation/SKILL.md)
- `browserbase-tool-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/browserbase-tool-automation/SKILL.md)
- `browserless-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/browserless-automation/SKILL.md)
- `browser-tool-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/browser-tool-automation/SKILL.md)
- `anchor-browser-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/anchor-browser-automation/SKILL.md)
- `browserhub-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/browserhub-automation/SKILL.md)
- `cloudflare-browser-rendering-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/cloudflare-browser-rendering-automation/SKILL.md)

### Apify Actor Suite (`~/.gemini/antigravity-ide/skills/` — 10)
- `apify-ultimate-scraper` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-ultimate-scraper/SKILL.md)
- `apify-market-research` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-market-research/SKILL.md)
- `apify-competitor-intelligence` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-competitor-intelligence/SKILL.md)
- `apify-brand-reputation-monitoring` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-brand-reputation-monitoring/SKILL.md)
- `apify-lead-generation` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-lead-generation/SKILL.md)
- `apify-trend-analysis` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-trend-analysis/SKILL.md)
- `apify-ecommerce` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-ecommerce/SKILL.md)
- `apify-content-analytics` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-content-analytics/SKILL.md)
- `apify-audience-analysis` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-audience-analysis/SKILL.md)
- `apify-influencer-discovery` — [`SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/apify-influencer-discovery/SKILL.md)

---

## 7. Domain-Specific Research (30 — Existing)

### Market, Competitive, Customer & SEO Intelligence (`~/.agents/skills/` — 16)
- `market-research` — [`SKILL.md`](file:///Users/chirag/.agents/skills/market-research/SKILL.md)
- `competitive-intel` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitive-intel/SKILL.md)
- `competitive-landscape` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitive-landscape/SKILL.md)
- `competitive-platform-analysis` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitive-platform-analysis/SKILL.md)
- `competitive-report-structure` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitive-report-structure/SKILL.md)
- `competitive-battlecard` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitive-battlecard/SKILL.md)
- `competitive-ads-extractor` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitive-ads-extractor/SKILL.md)
- `competitor-analysis` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitor-analysis/SKILL.md)
- `competitor-profiling` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitor-profiling/SKILL.md)
- `competitor-tracking` — [`SKILL.md`](file:///Users/chirag/.agents/skills/competitor-tracking/SKILL.md)
- `customer-research` — [`SKILL.md`](file:///Users/chirag/.agents/skills/customer-research/SKILL.md)
- `lead-research-assistant` — [`SKILL.md`](file:///Users/chirag/.agents/skills/lead-research-assistant/SKILL.md)
- `prospecting` — [`SKILL.md`](file:///Users/chirag/.agents/skills/prospecting/SKILL.md)
- `seo-dataforseo` — [`SKILL.md`](file:///Users/chirag/.agents/skills/seo-dataforseo/SKILL.md)
- `seo-aeo-keyword-research` — [`SKILL.md`](file:///Users/chirag/.agents/skills/seo-aeo-keyword-research/SKILL.md)
- `prediction-market-oracle-research` — [`SKILL.md`](file:///Users/chirag/.agents/skills/prediction-market-oracle-research/SKILL.md)

### Academic & Scientific Literature (`~/.agents/skills/` — 10)
- `academic-pipeline` — [`SKILL.md`](file:///Users/chirag/.agents/skills/academic-pipeline/SKILL.md)
- `literature-review` — [`SKILL.md`](file:///Users/chirag/.agents/skills/literature-review/SKILL.md)
- `scientific-writing` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scientific-writing/SKILL.md)
- `bgpt-paper-search` — [`SKILL.md`](file:///Users/chirag/.agents/skills/bgpt-paper-search/SKILL.md)
- `ii-commons` — [`SKILL.md`](file:///Users/chirag/.agents/skills/ii-commons/SKILL.md) (arXiv, PubMed/PMC, US policy)
- `pubmed-database` — [`SKILL.md`](file:///Users/chirag/.agents/skills/pubmed-database/SKILL.md)
- `hugging-face-papers` — [`SKILL.md`](file:///Users/chirag/.agents/skills/hugging-face-papers/SKILL.md)
- `huggingface-papers` — [`SKILL.md`](file:///Users/chirag/.agents/skills/huggingface-papers/SKILL.md)
- `semanticscholar-automation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/semanticscholar-automation/SKILL.md)
- `scholar-evaluation` — [`SKILL.md`](file:///Users/chirag/.agents/skills/scholar-evaluation/SKILL.md)

### Technical, Equity & Workspace Research (4)
- `oss-hunter` — [`~/.gemini/antigravity-ide/skills/oss-hunter/SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/oss-hunter/SKILL.md) — Trending OSS contribution discovery
- `xvary-stock-research` — [`~/.gemini/antigravity-ide/skills/xvary-stock-research/SKILL.md`](file:///Users/chirag/.gemini/antigravity-ide/skills/xvary-stock-research/SKILL.md) — Equity analysis via SEC EDGAR & market data
- `wiki-researcher` — [`~/.agents/skills/wiki-researcher/SKILL.md`](file:///Users/chirag/.agents/skills/wiki-researcher/SKILL.md) — Deep codebase & systems analysis
- `notion-research-documentation` — [`~/.codex/skills/notion-research-documentation/SKILL.md`](file:///Users/chirag/.codex/skills/notion-research-documentation/SKILL.md) — Cross-Notion research synthesis

---

## Managing & Updating Skills Later

```bash
# List globally installed skills managed by the skills CLI
npx -y skills ls -g

# Search for new skills on skills.sh
npx -y skills find "<query>"

# Update tracked skills globally
npx -y skills update -g -y
```
