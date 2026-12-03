# Zero-Key Domain & API-First Routing (`web-access`)

Before scraping HTML or spending search credits, check whether the target domain exposes machine-readable or official keyless endpoints.

## 1. Machine-Readable Site Probes (Tier 0)
For any unfamiliar product or documentation domain `https://<host>`:
1. Probe `https://<host>/llms.txt` and `https://<host>/llms-full.txt` for curated LLM-ready doc indexes.
2. Probe `https://<host>/openapi.json` or `/openapi.yaml` for API reference questions.
3. Probe `https://<host>/.well-known/mcp.json` when discovering MCP endpoints.
4. On product/article HTML pages, inspect `<script type="application/ld+json">` (JSON-LD) for clean structured pricing, dates, authors, and metadata before writing CSS selectors.

## 2. Free Official Public Endpoints (No API Keys Required)

| Domain / Need | Zero-Key Endpoint / Method | Notes |
|---|---|---|
| **GitHub repos/files** | `https://api.github.com/repos/{owner}/{repo}` | Unauthenticated limit ~60 req/hr; use `gh` CLI if authenticated |
| **Hugging Face papers** | `https://huggingface.co/papers/{arxiv_id}.md` | Direct Markdown paper representation |
| **arXiv preprints** | `http://export.arxiv.org/api/query?search_query=...` | Clean Atom XML metadata + PDF link |
| **PubMed / PMC** | NCBI E-utilities (`eutils.ncbi.nlm.nih.gov/entrez/eutils/`) | Structured abstracts & PMIDs |
| **Hacker News** | `https://hn.algolia.com/api/v1/search?query=...` | Fast chronological & relevance JSON |
| **SEC filings** | SEC EDGAR submissions API (`data.sec.gov`) | Include descriptive `User-Agent` header |
| **Prediction odds** | Polymarket public Gamma/CLOB endpoints | Live market probabilities without keys |
| **Structured facts** | Wikidata (`wikidata.org/w/api.php`) | Canonical entity IDs & properties |
| **Video transcripts** | `yt-dlp --skip-download --write-auto-sub` | Only if `yt-dlp` is locally installed |

## 3. Framework & Library Documentation Lookup
1. If the host provides a docs MCP (e.g., Context7), resolve the library ID and query targeted topics (**hard cap: max 3 calls per lookup**).
2. Otherwise, check the package repository's `README.md` / `CHANGELOG.md` via GitHub API or the project's `/llms.txt` index.
3. Always match version numbers to the user's workspace lockfile (`package.json`, `pyproject.toml`, `Cargo.toml`) before citing API behavior.

## 4. Optional Local Accelerator (`web-doctor` / `web-kit`)
This skill requires **zero** external runtime. If the optional `open-web-skills` Node.js CLI is available in the workspace (`engine/`), you may run:
- `web-doctor --json` to inspect which Tier-0 CLIs (`defuddle`, `yt-dlp`, `agent-browser`, `gh`) and Tier-1/2 env keys are active.
- `web-kit preflight "<query>"` to check for keyword traps and intent classification.
- `web-kit validate-url "<url>"` to verify SSRF safety prior to fetching user-supplied URLs.
