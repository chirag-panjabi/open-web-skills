# Researcher Protocol (`web-deep-research`)

## 1. Subtopic Decomposition & Bias Symmetry
Break the main question into **3–5 non-overlapping subtopics** carrying every user constraint (dates, geography, versions, exclusions):
- **3 subtopics:** general investigative question
- **4 subtopics:** multi-criteria comparison
- **5 subtopics:** multi-entity, multi-region, or multi-domain analysis

Always include two structural safeguards:
1. **Symmetrical Baseline:** Test opposing hypotheses, competitor baselines, or failure cases so confirmation bias cannot skew retrieval.
2. **Contextual Sweep:** Search concurrently for recent breaking changes, deprecations, lawsuits, security advisories, or standard updates within the target timeframe.

## 2. Gathering Rules & Call Budgets
- **Cap per subtopic:** Target ~8 calls, hard stop at **12 search/extract calls** per subtopic (or earlier when saturation is reached or new queries repeat known URLs).
- **Round-trip budget (`DELEGATE-52` discipline):** Long-horizon corruption compounds with sequential round-trips, not just token volume. Batch independent searches in parallel per wave rather than issuing 25 serial micro-turns.
- **Tier-0 First:** Prefer official docs, GitHub API, arXiv/PubMed/EDGAR/HN, `llms.txt`, and `.md` endpoints before paid search APIs or browser rendering.
- **Failure Retry Budget:** If a search or fetch fails or returns thin matches, retry with up to **3 alternate keyword/tool variations** (or `--mode research --spans` rank fusion) before marking a sub-question unresolved.
- **Snippet vs. Page Rule:** Never cite a figure, date, benchmark, or quote from a search snippet alone—open and read the primary page first.
- **Domain Diversity:** Avoid building a conclusion from one vendor's blog posts; verify across `>=3` independent sources (a single source suffices only for an authoritative primary spec/filing/documentation, labeled as such).

## 3. Disk Isolation & Notes Schema (`.research/<run-id>/`)
Store subtopic notes under `.research/<run-id>/notes/<subtopic-slug>.md` (and raw extracts in `.research/<run-id>/raw/`) so the main context stays clean and auditable.

Every note file MUST use this exact structure:
```markdown
# <Subtopic>

## <Key Question>

### Takeaway
<1-2 sentence synthesis.>

### Cited Findings (Authoritative First)
- [sourced fact] <Claim with date/units> — [Authoritative Source](https://...)
- [sourced fact] <Claim> — [Source A](https://...); contradicted by [Source B](https://...)
- [user-provided] <Constraint or supplied metric from prompt>

### Inferences
- [inference] <What the findings jointly support beyond any single page>

### Gaps & Source Status
- <Unanswered question, queries attempted, and exact source_status (e.g., rate-limited, no-results, auth-failed)>
```

**Rule:** Any statement lacking a retrieved URL in `Cited Findings` MUST NOT appear as a sourced fact; move it to `Gaps & Source Status`.
