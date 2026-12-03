# Competitive Intelligence, Battlecards & Voice-of-Customer (`web-market-intel`)

## 1. Client Positioning Brief First (Before Scoping Competitors)

A competitive matrix built without the user's strategic lens is noise. Check for existing product-marketing context first (`.agents/product-marketing.md`, `.claude/product-marketing.md`, or `product-marketing-context.md` if present), then establish the **Positioning Brief** (ask ONE clarifying question only if target buyer/product/tension are completely missing):

- **Offer & Target Buyer (ICP):** What the user sells and who buys it.
- **Differentiator / Moat:** The positioning claim the report is testing.
- **Strategic Tension Axes:** Two paired trade-off poles (e.g., *Self-Serve Speed <-> Enterprise Governance*, or *Brand-Led <-> Capability-Led*).
- **Competitor Tiers:** Partition the scoped set into:
  - **Direct:** Same buyer, same core job, same budget band (head-to-head rivals).
  - **Adjacent:** Overlapping feature set from a neighboring category.
  - **Aspirational / Substitute:** Category leaders or DIY/status-quo alternatives buyers evaluate.

---

## 2. Date-Stamped Snapshot Storage (`.research/<run-id>/`)

Never overwrite prior competitive snapshots; isolate raw captures by competitor slug and ISO date so changes stay auditable and diffable:

```text
.research/<run-id>/
├── raw/<competitor-slug>/<YYYY-MM-DD>/
│   ├── scrapes/    # homepage.md, pricing.md, features.md, changelog.md
│   └── reviews/    # g2.md, reddit-voc.md, trustpilot.md
└── synthesis/      # dossier.md, matrix.md, battlecard.md
```

- Probe Tier-0 endpoints first (`/llms.txt`, `/sitemap.xml`, JSON-LD `Product`/`Offer`, pricing JSON) before browser rendering.
- When extracting competitor reviews (`G2`, `Capterra`, `TrustRadius`, `Product Hunt`), capture **overall rating**, **review count**, **common praise themes**, **common complaint themes**, and **3–5 verbatim quotes** under `reviews/<source>.md`.
- If Tier-2 SEO tools (e.g., DataForSEO) are configured, save raw JSON (`backlinks-summary.json`, `ranked-keywords.json`, `domain-rank-overview.json`) under `raw/<competitor-slug>/<YYYY-MM-DD>/seo/` before summarizing domain authority, referring domains, or organic traffic.
- Always record retrieval date and page update date; flag stale pages (e.g., `"Pricing page copyright 2023"`).
- **Gated / "Contact Sales" Pricing:** Never guess hidden enterprise prices—explicitly record `"Contact Sales (unverified)"` or `"Gated behind demo"`.

---

## 3. Bias Control & Evidence Rules

1. **No Blended Total Score Bias:** Never collapse multi-dimensional competitive ratings or paired tension poles into a single blended total score (`"Acme: 8.4/10"`). Present dimensions as separate columns/sub-columns so trade-offs stay visible.
2. **Never Average Conflicting Figures:** If two sources disagree on ARR, funding, seat price, or market share, show both numbers side-by-side with verbatim `[Source](URL)` and dates.
3. **Marketing Claims vs. Verifiable Proof Points:** Separate vendor homepage assertions and logo walls from independent evidence (documented case studies with named metrics, third-party benchmarks, public filings, or verified reviews).
4. **Honest Assessment:** Do not exaggerate competitor flaws or hide competitor advantages—accurate battlecards prevent lost deals.

---

## 4. Voice-of-Customer (VOC) & JTBD Extraction

Support both **Mode 1 (Analyze Existing Research Assets)**—interview/sales transcripts, survey open-ends, support tickets, win/loss notes, NPS verbatims—and **Mode 2 (Online Watering-Hole Mining)** across G2/Capterra/Trustpilot, Reddit, and public forums:

- **Extract 6 JTBD Dimensions:** Functional/Emotional/Social jobs, unprompted **Pain Points**, **Trigger Events** (what caused them to shop), **Desired Outcomes**, exact **Customer Vocabulary / Money Quotes** (not consultant jargon), and **Alternatives Considered** (including spreadsheets/doing nothing).
- **Minimum Viable Sample & Bias Checks:** Require **>= 5 independent data points per segment** before claiming a persona pattern. Disclose platform skew explicitly (review sites skew toward incentivized or extreme users; Reddit skews technical/skeptical; support tickets skew toward friction).
- **Confidence Calibration:**
  - **High:** 3+ independent unprompted sources across segments.
  - **Medium:** 2 sources or single-segment signal.
  - **Low:** Single outlier; flag for validation.

---

## 5. Battlecard & Dossier Structure (`battlecard` Profile)

For competitive battlecards and dossiers, emit:
1. **Positioning & Target Fit** (who wins where, as-of date)
2. **Pricing & Packaging Snapshot** (tiers, unit metrics, annual vs. monthly, hidden limits/gates)
3. **Verifiable Proof Points vs. Marketing Claims**
4. **Strengths & Weaknesses (Honest)** + **VOC Money Quotes**
5. **Objection Handling & Trap-Setting Questions**
6. **Kill Criteria** — explicit empirical conditions that invalidate the positioning thesis or signal when to disengage/pivot (e.g., *"If Competitor X ships native SOC2 + SSO under $20/seat, our enterprise-security wedge collapses"*).
7. **Contradictions, `source_status` & Gaps**
