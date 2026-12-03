# Entity Disambiguation, List Discovery & CSV Enrichment (`web-entity-prospect`)

## 1. Two-Identifier Entity Disambiguation (Before Enrichment)

A name is never an identity. Mixing attributes from two namesake companies or people corrupts the entire record:

1. **Require >=2 Agreeing Identifiers Before Filling Fields:**
   - **Company / Organization:** Official name **plus** canonical domain (or official registry/filing ID).
   - **Person:** Full name **plus** current employer, location, or a profile they control whose organization matches.
   - **Product on Shared Host:** Canonical product URL (`github.com/{org}/{repo}` or app store page).
2. **Collision Handling:** Search for ambiguity first. If 2+ distinct entities still fit the available identifiers, **STOP** and present a disambiguation table (`Name | Website/Profile | Distinguishing Signal`) rather than guessing or merging fields across candidates.
3. **Anchor Every Later Query:** Include the confirmed domain or employer in subsequent queries—never the bare name alone.

---

## 2. Authoritative Source Hierarchy & Conflict Rules

1. **Primary First:** Official company site (`About`, `Team`, `Pricing`, `Press`), SEC/corporate registry filings, and self-controlled profiles outrank directories, roundups, and data brokers. Use directories only when primary pages omit the field, and label them as secondary.
2. **No Snippet-Only Numbers:** Open/extract the owning page before recording headcount, funding, revenue, or email/phone values.
3. **Never Average Conflicting Figures:** When two authoritative pages disagree (e.g., `$12M` vs. `$18M` raised), keep the more direct primary figure and log the second figure + URL in `notes`—never average them.
4. **Leave Unresolved Fields Blank:** Never extrapolate or memory-fill missing fields. Record missing/ambiguous items explicitly under `Unknown` / `unresolved` with what was checked.

---

## 3. Deduplicated List Discovery Protocol

When discovering a list of matching entities (`"find all X matching criteria"`):

1. **Lock Upfront:** Define a **1-sentence inclusion rule**, exact output **columns** (`name`, `website_or_profile`, `one_line_summary`, `source_url`, plus requested fields), and a **cap `N`** before searching.
2. **Multi-Angle Search:** Query across complementary angles (category terms, curated roundups, official directories, ecosystem pages) and extract every qualifying candidate from list pages.
3. **Canonical Identity Deduplication:**
   - Organizations -> canonical host with `www.` stripped (e.g., `acme.com`)
   - People -> canonical profile URL (or `name + employer` if no profile)
   - Shared-host products -> canonical path URL
   - Merge duplicates by keeping the fuller record and logging merged aliases (`Removed N duplicate rows`).
4. **Deterministic Stopping & Non-Exhaustiveness Disclosure:**
   - Stop when the cap `N` is reached OR **2 consecutive new search angles add 0 new rows**.
   - Explicitly state: **`Coverage: not exhaustive`**—the table reflects what the logged angles retrieved, not every entity in existence.

---

## 4. Bulk CSV / CRM Enrichment & `>25`-Row Gate

1. **Mandatory `>25`-Row Confirmation Gate:** Count input rows first. Before enriching **>25 rows** (or running paid bulk enrichment/discovery), pause and confirm the row count, target columns, and cost/compliance scope with the user.
2. **Strict Row & Column Preservation:** Save results under `.research/<run-id>/enriched-<YYYY-MM-DD>.csv` (and `.json`). Preserve **every original input column and row** (including duplicates and failed rows) in original order—never drop rows or overwrite conflicting input column names.
3. **Explicit Status & Provenance:** Add per-field verbatim `source_url`, `verified_at` date (`YYYY-MM-DD`), and `status` (`filled` | `unresolved` | `error`) with collision notes for unresolved rows.
4. **CSV Formula-Injection Guard:** Prefix untrusted string cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'` (preserving genuine numeric values cleanly). Use `web-kit csv-enrich <input.csv> --dedup-col <col>` when the optional engine is available.
5. **Async Backend Hygiene:** If using optional Tier-2 async CLI enrichment (`parallel-cli` when configured), capture `taskgroup_id`/`findall_id`, poll with bounded timeouts (`--timeout 60`), write to explicit `--output` paths (never rely on ignored `--target` flags in `--no-wait` mode), and never invent citations if async rows lack `basis` URLs.
