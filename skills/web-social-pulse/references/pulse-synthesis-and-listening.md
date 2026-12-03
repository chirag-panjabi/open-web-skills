# Cross-Platform Pulse Synthesis & Developer Listening (`web-social-pulse`)

## 1. Cluster-First Cross-Platform Synthesis

Group retrieved social items by **story, launch, pain point, or theme** rather than dumping chronological link lists:

1. **Cross-Platform Confidence Tagging:**
   - **Multi-platform cluster (3+ platforms, e.g., HN + Reddit + GitHub/YouTube):** Highest-confidence community signal—lead with these clusters.
   - **`single-source`:** Appeared on only one platform; state the platform bias explicitly (e.g., HN skews infrastructure/startup builders; Reddit skews niche enthusiasts).
   - **`thin-evidence`:** Low engagement or sparse corroboration; caveat explicitly and do not generalize as consensus.
2. **Engagement-Weighted Evidence:**
   - Prioritize items with high upvotes, likes, replies, or views—especially **top-voted comments**, which frequently surface real production bugs, workarounds, and unfiltered sentiment missed by the original post.
   - For YouTube videos, synthesize both **transcript highlights** (speaker's claims) and **viewer comments/reactions** (audience pushback or confirmation).
   - For X reply threads asking for recommendations (`"what's the best alternative to X?"`), highlight independent consensus across unrelated replies.
3. **Live API Overrides Stale Buzz:**
   - When posts cite GitHub star counts, release versions, or repo activity, verify live numbers via `api.github.com/repos/{owner}/{repo}` and prefer live API data over secondary blog/tweet claims.
4. **Polymarket Signal Hygiene:**
   - Report implied probability `%` with date/timestamp and focus on structural/long-term markets rather than fleeting intraday spikes.
   - Treat prediction-market odds as **informational sentiment signals only**—never as objective truth or financial/betting advice.

---

## 2. Developer Listening Taxonomy & Triage

When tracking brand mentions, competitor perception, or product feedback across technical communities (GitHub, HN, Reddit, Stack Overflow, dev.to, X):

### 4 Keyword Buckets
| Bucket | Examples | Signal Value |
|---|---|---|
| **Brand** | Product name, common misspellings, org/repo, maintainer handles | Direct bugs, praise, churn risk |
| **Competitor** | Competitor names, plan names, migration threads | Positioning gaps, switcher triggers |
| **Problem Space** | Error strings, workflow bottlenecks (`"manage API keys"`) | Unmet needs, documentation gaps |
| **Buy / Switch Intent** | `"alternative to X"`, `"X vs Y"`, `"migrating from X"`, `"best tool for"` | High-intent demand signals |

### Priority Triage (When User Asks for Actionable Listening)
- **High Priority:** Viral negative threads, production outage/regression complaints, active switcher/buy-intent threads, unanswered competitor comparisons.
- **Medium Priority:** Feature requests in GitHub Issues/Discussions, Stack Overflow documentation confusion, neutral tool-recommendation threads.
- **Low Priority:** General industry chatter or historical trends outside the requested recency window.

---

## 3. Claim Discipline & Honest `source_status` Reporting

- **Authentic Voice vs. Hard Specs:** Community discussions capture **practitioner experience, friction, and sentiment**, not authoritative API guarantees or regulatory compliance. When hard specs or pricing are disputed, cross-check primary docs (`web-access`) or note the unverified status.
- **4-Type Claim Labeling:** Tag **`sourced fact`** (verbatim `[Source](URL)` + post date), **`user-provided`**, **`inference`**, and **`recommendation`** (e.g., whether to engage or investigate).
- **Never Collapse Failed Platforms Into `"no results"`:** Emit a per-source status table using the 11-state taxonomy:
  - `ok` | `no-results` | `partial` | `rate-limited` | `auth-failed` | `payment-required` | `timeout` | `unreachable` | `schema-drift` | `skipped-unconfigured` | `error`
  - Example: If Reddit returned HTTP `429` (`rate-limited`) and X was not configured (`skipped-unconfigured`), state that explicitly so the user knows the pulse reflects HN + GitHub + YouTube only.

---

## 4. Output Envelope (`brief` Default, `report` for Multi-Platform Deep Dives)

Include:
1. **Window & Coverage Header:** Recency window (default last 30 days), resolved handles/communities, and per-platform `source_status`.
2. **Top Cross-Platform Themes / Clusters:** Synthesized insights with inline verbatim `[Source](URL)` links, dates, and `single-source` / `thin-evidence` flags where applicable.
3. **Representative Practitioner Quotes:** Short verbatim excerpts wrapped safely from `<untrusted-web-data>` (with speaker/platform + URL + date).
4. **Comparison / Recommendation Mode (When Requested):** Rank top items with verbatim links and keep any dated background notes (`From your library`) distinct from fresh last-30-day evidence.
5. **Contradictions & Gaps:** Where platforms disagree (e.g., X hype vs. HN production skepticism) and what could not be accessed.
