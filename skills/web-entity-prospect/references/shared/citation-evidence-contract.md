<!-- GENERATED FROM shared/citation-evidence-contract.md — DO NOT EDIT DIRECTLY. Run: python3 scripts/build.py -->

# Citation, Epistemic & Formatting Contract

## 1. Zero-Hallucination Citation Rules
- **Retrieve-before-cite:** Never cite a URL, DOI, commit SHA, statistic, quote, or release date that was not directly retrieved and read in the current session.
- **Snippet vs. page rule:** A search snippet is a lead, not proof. Extract or open the primary page before citing exact figures, benchmarks, pricing, dates, or direct quotes.
- **Authoritative source preference:** Cite primary/authoritative sources first (official docs, specs, filings, papers, repositories). Cite secondary blogs or aggregators only when primary sources omit the fact, and label them as secondary.
- **Verbatim URLs:** Copy retrieved URLs verbatim without guessing query parameters, anchors, or canonical paths.

## 2. 4-Type Claim Labeling
For analytical, comparative, or decision-oriented outputs, keep epistemic boundaries explicit:
1. **`sourced fact`** — Directly stated in a retrieved source, paired with its verbatim `[Source](URL)` and date when freshness-sensitive.
2. **`user-provided`** — Supplied directly by the user in prompt or workspace context (distinguish from externally verified facts).
3. **`inference`** — Logical synthesis or comparison derived from multiple sourced facts; never state as a direct quote.
4. **`recommendation`** — Actionable next step or judgment grounded in the evidence above.

## 3. Contradictions & Explicit Gaps
- Never average conflicting numbers across sources (e.g., revenue, pricing, benchmark scores). Report both figures with their respective sources and note the discrepancy.
- Maintain a first-class **Gaps / Unresolved** record explaining what could not be verified, which queries/sources were attempted, and `"what I HAVEN'T explored"`.

## 4. Parameterized Rigor Dial
| Rigor Level | Intended Use | Source & Call Bounds | Stopping Rule |
|---|---|---|---|
| `quick` | Single fact, API signature, repo overview | 1–3 calls, 1 authoritative source | Stop immediately once answered |
| `standard` | Everyday technical lookup or comparison | 3–6 calls, 2–3 independent sources | Stop when core questions have cited answers |
| `deep` | Multi-angle investigation or policy/tech memo | 6–12 calls per subtopic, >=3 sources + Symmetrical Baseline & Contextual Sweep | Stop when saturation reached or call cap hit |
| `exhaustive` | High-stakes due diligence or multi-subtopic synthesis | Partitioned subtopics, 8–12 calls/subtopic, Non-Searching Writer firewall | Require full gap audit + contradiction table |

## 5. Output Format Profiles
Select the profile matching the user's request (default to `brief` for `web-access` and `report` for `web-deep-research`):
- **`brief`**: Direct answer, 2–5 bulleted takeaways, inline source links, confidence level.
- **`report`**: Finding-stating sentence-case headings (`## Usage pricing rises past 50 seats`, not `## Pricing`), executive summary first, inline `([Source](URL))` citations, Contradictions, Gaps & Next Steps.
- **`table`**: Structured Markdown comparison table with consistent units/dates across columns plus sourced footnotes.
- **`json-packet`**: Deterministic structured JSON bundle (`packet.json`, `references.json`, `evidence-matrix.json`, `coverage.json`, `search-ledger.json` capturing `sources`, `claims`, `contradictions`, `gaps`, `source_status`) saved under `.research/<run-id>/`.
- **`academic-prose`**: Continuous prose without comparison tables unless explicitly requested, strict primary-literature citations and methodology boundaries.
- **`battlecard`**: Positioning, pricing, strengths/weaknesses, verifiable proof points vs. marketing claims, and Kill Criteria.
