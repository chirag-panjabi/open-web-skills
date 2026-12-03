# Report Writer Protocol (`web-deep-research`)

## 1. The Non-Searching Writer Firewall
Once research notes are gathered, the writer switches into **strict synthesis-only mode**:
- **Zero new searches or URL fetches** during writing (if a critical gap is discovered, pause writing and return to Researcher mode for one bounded gap-fill pass first).
- **No URL in notes = excluded:** Every checkable claim (numbers, dates, benchmarks, quotes, named positions) must trace to a retrieved URL recorded in `.research/<run-id>/notes/`. Never backfill URLs or statistics from model memory. Verify programmatically with `web-kit audit-writer <report.md> --notes-dir .research/<run-id>/notes/` when the optional engine is available.
- **Conflict handling:** Never average conflicting numbers across sources. Present both figures with their provenance and explain why one source is stronger (e.g., primary filing vs. third-party estimate).
- **Promote-to-Monitor Check:** If the investigation covers volatile facts (pricing pages, API deprecations, regulatory deadlines, SEC filings), close with a concise suggestion to promote key URLs into `web-monitor` for recurring diff tracking.

## 2. Structure & Finding-Stating Headings
Unless the user requested `brief`, `table`, `json-packet`, `academic-prose`, or `battlecard`, use the **`report`** profile:

```markdown
# <Title: ~6–10 words with an active verb stating the core answer>

<Executive lead paragraph: directly answer the question, state key numbers/dates, and frame stakes. A reader who stops here still gets the complete answer.>

## <Sentence-case heading stating a specific finding>
<Prose with **bold** figures/entities and inline `([Source](URL))` citations. Explicitly tag `[inference]` or `[recommendation]` when stepping beyond direct facts.>

## Contradictions & Unresolved Discrepancies
| Topic | Position A (Source) | Position B (Source) | Assessment |
|---|---|---|---|

## Gaps & What I Haven't Explored
- <Unresolved questions, failed/degraded sources with `source_status`, and out-of-scope boundaries>

## Conclusion & Recommendations
<1–2 paragraphs on implications and concrete next moves (`[recommendation]`), not a redundant summary.>
```

### Heading Quality Test
A reader scanning ONLY the `##` headings must understand the findings, not just the topics:
- **Bad (topic label):** `## Pricing`
- **Good (finding statement):** `## Usage-based pricing exceeds flat seats past 50 active users`

## 3. Format Profile Overrides
- **`brief`:** 1-paragraph direct answer + 3–5 cited bullets + Gaps line.
- **`table`:** Comparison matrix with identical units/timeframes across rows + cited footnotes + Gaps.
- **`json-packet`:** Save structured JSON (`packet.json`, `references.json`, `evidence-matrix.json`, `coverage.json`, `search-ledger.json` capturing `sources`, `claims`, `contradictions`, `gaps`, `source_status`) under `.research/<run-id>/` alongside a concise Markdown summary.
- **`academic-prose`:** Continuous formal prose without comparison tables unless requested; explicit methodology and primary-paper attribution.
- **`battlecard`:** Positioning vs. verifiable proof points, pricing/packaging, strengths/weaknesses, and Kill Criteria.
