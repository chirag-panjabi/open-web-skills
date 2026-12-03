<!-- GENERATED FROM shared/capability-ladder.md — DO NOT EDIT DIRECTLY. Run: python3 scripts/build.py -->

# 3-Tier Capability Ladder (Zero-Key Baseline -> Cloud Depth)

Always start at the **lowest-cost, highest-structure tier** capable of answering the question, and escalate only when shallower tiers fail or return incomplete evidence.

## Tier 0 — Free / Local / Zero-Key Baseline (Always Try First)
Works out of the box across Claude Code, Codex, Cursor, Antigravity, Gemini CLI, and OpenCode with **zero paid API keys**:
1. **Machine-Readable & AI-Ready Endpoints (Probe First):**
   - `/llms.txt`, `/llms-full.txt`, `/openapi.json`, `/openapi.yaml`, `/.well-known/mcp.json`
   - Markdown mirrors where supported (e.g., `https://huggingface.co/papers/<ID>.md`, raw GitHub URLs, `.md` doc routes)
   - Embedded `<script type="application/ld+json">` (JSON-LD) before brittle CSS scraping
2. **Free Official & Public JSON APIs:**
   - **GitHub:** `api.github.com/repos/{owner}/{repo}`, `/readme`, `/git/trees/{ref}?recursive=1`, `/contents/{path}`
   - **Science & Literature:** arXiv API, PubMed E-utilities / PMC, Semantic Scholar public endpoints, Hugging Face Papers `.md`
   - **Community & Markets:** Hacker News Algolia (`hn.algolia.com/api/v1/`), Polymarket public API, Wikidata, SEC EDGAR, USPTO
3. **Local Extraction & Harness Native Tools:**
   - Native `WebFetch` / `WebSearch` (or workspace MCP docs tools such as Context7)
   - Local clean HTML-to-Markdown tools (`defuddle`, `yt-dlp` for transcripts)
   - Local headless CDP (`agent-browser` / Playwright) strictly when JS rendering is required

## Tier 1 — Fast BYOK APIs (Hedged & Circuit-Broken)
Activated only when Tier 0 fails, hits rate limits, or broader web recall is needed and user-configured keys exist (`BRAVE_API_KEY`, `SERPER_API_KEY`, `EXA_API_KEY`, `TAVILY_API_KEY`, `JINA_API_KEY`, or self-hosted `SEARXNG_INSTANCE_URL`):
- Route by query intent (`docs`/`academic` -> Exa/Context7; `security`/`shopping` -> Serper; `general`/`news`/`local` -> Brave/SearXNG; `extract` -> Defuddle/Jina/Tavily).
- Hedge slow providers (>2.5s) and skip providers with open circuit breakers.

## Tier 2 — Async Cloud & Heavy Browser / Bulk Enrichment
Activated only for explicit deep crawl, JS-heavy authenticated interaction, or structured bulk enrichment (`FIRECRAWL_API_KEY`, `PARALLEL_API_KEY`, `DATAFORSEO_*`):
- Enforce explicit user preflight confirmation for >25 rows or >20 crawled pages.

## SPA Detection & Auto-Escalation Heuristics
Escalate from static `WebFetch` to JS-rendered extraction (Tier 1 Extract or Tier 0 local browser) when fetched output exhibits any of:
- Body text `< 500` characters despite a non-error HTTP 200
- `<noscript>` warnings ("Enable JavaScript to run this app")
- Empty root shells (`<div id="root"></div>`, `<div id="app"></div>`, `__NEXT_DATA__`, `data-reactroot`, `ng-app`) with missing body prose
- Cloudflare/interstitial JS challenge page (stop and report `unreachable`/`auth-failed`; never bypass CAPTCHAs)
