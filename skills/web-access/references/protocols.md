# Fetch, Search & SPA Protocols (`web-access`)

## 1. GitHub Protocol (API-First, Never Scrape Repo HTML First)

Parse `github.com/{owner}/{repo}` into API calls (clean JSON, zero HTML boilerplate):
- Metadata: `https://api.github.com/repos/{owner}/{repo}`
- README: `https://api.github.com/repos/{owner}/{repo}/readme`
- File tree: `https://api.github.com/repos/{owner}/{repo}/git/trees/{ref}?recursive=1`
- Single file: `https://api.github.com/repos/{owner}/{repo}/contents/{path}?ref={ref}` (or `raw.githubusercontent.com/{owner}/{repo}/{ref}/{path}`)

**Layered Fetch:**
1. **Layer 1 (Always First):** Fetch repo metadata + README. If answered -> **STOP**.
2. **Layer 2 (If Needed):** Fetch file tree, pick **1–3** highest-signal files (`package.json`, `pyproject.toml`, entrypoint). If answered -> **STOP**.
3. **Layer 3 (Targeted):** Read specific files only (for files >300 lines, inspect top imports/signatures or search specific symbols). Never fetch an entire repository.

---

## 2. Specific URL Protocol (4-Layer Escalation)

1. **Layer 0 (AI-Ready Shortcut):** Check if the site exposes `/llms.txt`, `.md` mirror, OpenAPI spec, or embedded JSON-LD (`<script type="application/ld+json">`).
2. **Layer 1 (Skim):** Fetch via `WebFetch` (or `defuddle`). Inspect H1–H3 headings and lead paragraphs. If irrelevant -> abandon URL immediately.
3. **Layer 2 (Targeted Section):** If relevant, extract only the matching anchor/section (target ~200–600 tokens) and strip nav, footer, cookie banners, sidebars, ads, and share widgets.
4. **Layer 3 (Full Stripped Fetch):** Extract main body up to ~2,000 tokens; save larger outputs to `.research/<run-id>/` and read via bounded search/slices.
   - **Strip:** navigation menus, breadcrumbs, cookie/GDPR banners, `"Related articles"` blocks, footer boilerplate, social share widgets, and ads.
   - **Keep:** main article/docs prose, fenced code blocks, data tables, and numbered procedures.
5. **Layer 4 (Browser Fallback — Last Resort):** Escalate to headless browser (`agent-browser` / Playwright) ONLY when static fetch triggers SPA or incomplete-body heuristics:
   - Non-error response with `< 500` characters of readable text
   - `<noscript>` JS-required notice
   - Empty SPA mount markers (`<div id="root"></div>`, `<div id="app"></div>`, `__NEXT_DATA__`, `data-reactroot`, `ng-app`)
   - Wait for network settle (`networkidle` or expected selector), extract clean text, and wrap in `<untrusted-web-data>`. Never attempt CAPTCHA or paywall bypass.

---

## 3. Search Protocol (Query Sharpening & 8-Intent Router)

### Step A: Keyword-Trap Pre-Flight & Query Sharpening
Before searching:
- Strip filler phrasing (`"how do I"`, `"what is the"`, `"can you explain"`).
- Add explicit language/framework/version/year anchors when freshness or code context matters.
- Watch for keyword traps: literal ages/numbers (`"42 year old"`), single common nouns (`"coffee"`), or tutorial-shaped queries when seeking community experience.
- **Query-Length & Privacy Hygiene:** Trim overly long queries at a word boundary for length-limited search APIs (e.g., Brave ~600 chars / 75 words). For sensitive/internal queries, select a single provider explicitly (`--provider`) or self-hosted SearXNG rather than broadcasting across multiple external APIs.

### Step B: 8-Intent Provider Routing (When Tier 1 Keys Exist)
| Intent | Examples | Preferred Tier-0 / Docs | Preferred Tier-1 Provider |
|---|---|---|---|
| `docs` | API signature, SDK migration | Context7 (<=3 calls), `llms.txt` | Exa |
| `academic` | Paper, benchmark, clinical study | arXiv, PubMed, `hf.co/papers/*.md` | Exa |
| `github` | Repo, issue, release | `api.github.com` | Exa / Brave |
| `security` | CVE, advisory, vulnerability | NVD / GitHub Advisories | Serper |
| `shopping` | Product pricing, specs | Official vendor / JSON-LD | Serper |
| `news` | Recent release, outage | Official blog / RSS | Brave / SearXNG |
| `community` | User experience, troubleshooting | HN Algolia, GitHub Discussions | Brave / SearXNG |
| `general` | Broad factual lookup | Native `WebSearch` | Brave / SearXNG |

### Step C: Snippet-First Selection & Diversity Cap
1. Scan titles and snippets first — if the snippet definitively answers a simple date/name question without ambiguity, stop without extra page fetches.
2. Open at most **1–3 URLs** per query, **maximum 2 URLs per domain** to avoid echo-chamber results.
3. Prefer primary/official sources over SEO aggregators and copycat scrapers.

---

## 4. Multi-URL & Direct File Protocols

- **Multi-URL:** Skim all URLs at Layer 1 first -> rank relevance -> deep-fetch top 1–3 -> summarize per source before combining.
- **Direct Files:**
  - `.md`, `.txt`, `.csv`, `.json`, `.yaml`: Fetch directly; for files >500 lines, save under `.research/<run-id>/` and inspect schema + bounded slices.
  - `.pdf`: Use a PDF text extractor rather than raw binary dump.
