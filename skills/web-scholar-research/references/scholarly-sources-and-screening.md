# Scholarly Sources, PRISMA Screening & Verification (`web-scholar-research`)

## 1. Question Framing & Search Protocol (Before Searching)

Convert the prompt into an explicit protocol before running queries:

- **Clinical / Biomedical (PICO):** Population, Intervention/Exposure, Comparator, Outcome (plus study design & date bounds).
- **Technical / CS / Policy (SMBO):** System/Domain, Method/Intervention, Baseline/Comparator, Outcome/Evaluation Metric.
- **Rigorous Review Tiers:** Default to **Scoping Review** for exploratory work and **Systematic Review** (PRISMA-style reproducible protocol + exclusion log) for clinical, policy, or manuscript claims.

---

## 2. Tier-0 Zero-Key Academic & Policy Endpoints (Always Try First)

| Corpus | Tier-0 Endpoint / Method | Best Used For |
|---|---|---|
| **Hugging Face Papers** | `https://huggingface.co/papers/{PAPER_ID}.md` and `/api/papers/{PAPER_ID}` | Full Markdown of arXiv HTML papers + linked models, datasets, Spaces, and GitHub repos with zero API keys. |
| **arXiv** | `https://export.arxiv.org/api/query?search_query=...` (or `?id_list=...`) | CS, math, physics, quantitative biology preprints (Atom XML metadata + abstract + PDF link). |
| **PubMed / PMC** | `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/` (`esearch.fcgi`, `efetch.fcgi`, `esummary.fcgi`) & Europe PMC API | Peer-reviewed biomedical/clinical abstracts, PMIDs, MeSH terms, and open-access PMC full text. |
| **OpenAlex / Crossref / Semantic Scholar** | Public REST APIs (`api.openalex.org`, `api.crossref.org`, `api.semanticscholar.org`) | Citation-graph expansion (forward/backward snowballing), DOI resolution, retraction metadata, venue verification. |
| **US Policy & Regulatory** | Federal Register API (`federalregister.gov/api/v1/`), Congress.gov, `ecfr.gov` | Statutory/regulatory rules and jurisdiction-scoped policy citations. |

- **Freshness Cutoff Rule:** When searching time-sensitive indices or deterministic mirrors (e.g., `ii-commons` CLI if installed via `spawnSync` argv arrays), record and report the **corpus `cutoff` date** before interpreting `"latest"` coverage.
- **Tier 1/2 Escalation (Optional):** If configured, use Exa/Semantic Scholar or **BGPT MCP** (`search_papers`, extracting 25+ structured experimental fields from full text) or Parallel Search+Extract for large-scale manuscript packets (`>25` rows/`>20` pages gate applies).

---

## 3. 6-Pass Academic Strategy, PRISMA Log & 4-Step Deduplication

For comprehensive literature packets, execute 6 complementary passes (plus HyDE abstract expansion and forward/backward citation snowballing via OpenAlex/Semantic Scholar):
1. Recent peer-reviewed primary studies
2. Systematic reviews, meta-analyses, and consensus statements
3. Seminal / foundational publications
4. Methods, protocols, validation, and benchmark papers
5. Contradictory, null, negative, and replication-failure studies
6. Unrestricted companion pass (without domain filters) to eliminate filter blind spots

Maintain an exact search log in `.research/<run-id>/packet/search-ledger.json`:
- Database, UTC timestamp/date searched, exact query string, filters/date bounds, raw result count, PRISMA funnel counts (`identified`, `duplicates_removed`, `screened`, `excluded_with_reasons`, `included`), and `source_status`.

Deduplicate merged results strictly in this order and record duplicate count removed (automated via `web-kit scholar-dedup` when the optional engine is available):
1. **DOI** (canonical lowercase)
2. **PMID / PMCID / arXiv ID**
3. **Exact title**
4. **Normalized title + first author + publication year**

---

## 4. Staged Screening & Citation Integrity Guardrails

Screen in three explicit stages: **(1) Title -> (2) Abstract -> (3) Full Text**, recording exclusion reasons for systematic reviews:
- `wrong population` | `wrong intervention` | `wrong outcome` | `not primary research` | `duplicate` | `unavailable full text` | `outside date range`

### Non-Negotiable Scholarly Integrity Rules
1. **Retraction & Withdrawal Filtering:** Check retraction/correction status via Crossref/PubMed/publisher page. **Exclude retracted or withdrawn studies from claim support** (mention only if documenting the retraction itself).
2. **Preprint & Study-Design Grading:** Label arXiv, bioRxiv, and medRxiv papers explicitly as **non-peer-reviewed preprints** and grade evidence explicitly (meta-analysis / RCT > prospective cohort > case-control > animal/in-vitro > preprint), noting sample size, blinding/control, and funding/COI disclosures.
3. **In-Body Verification vs. Abstract-Only Rule:** Never claim `"full-text review"` when only an abstract or paywalled landing page was retrieved. Verify exact sample sizes (`n`), effect sizes, p-values, and benchmarks inside the retrieved full text before citing them.
4. **Preserve Null, Negative & Replication Evidence:** Actively search for contradictory, null, and failed-replication studies rather than cherry-picking positive results.
5. **No Padding:** Do not pad target reference counts with weak blogs, duplicates, or unretrieved DOIs—report exact coverage shortfalls honestly.
