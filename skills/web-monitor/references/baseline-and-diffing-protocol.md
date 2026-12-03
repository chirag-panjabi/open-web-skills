# Baseline Snapshots, `max_age_hours` & Diffing Protocol (`web-monitor`)

## 1. Select the Monitor Mode

| Mode | When to Use | What "Changed" Means |
|---|---|---|
| **Known URL (`extract` / `page` / `url-batch`)** | Pricing pages, docs, changelogs, status pages, SEC EDGAR filings, job boards | Normalized text/HTML **SHA-256** changed OR watched **structured JSON fields** (`price`, `version`, `inStock`, `headline`) changed |
| **Site Section (`site-crawl`)** | Whole docs tree or blog index (`>20` pages requires user confirmation) | Page added (`new`), removed (`removed`), or hash-changed (`changed`) |
| **Web-Wide Watch (`search`)** | Topic/news/launch watches where new URLs appear (`--queries` for recall + `--goal` / change rule for precision) | Result URL not present in prior baseline AND matching the explicit `--goal` |

---

## 2. Query Stability, `max_age_hours` & Immutability Rules

1. **Strip `"latest"` & Dates from Recurring Queries:** Write queries and URL lists so every subsequent check runs verbatim. The baseline diff—not date words in the query—identifies what is new.
2. **Enforce `max_age_hours` Cache Bypass (Search Mode):** Set `max_age_hours` <= the cadence interval so stale search caches never hide fresh changes:
   - Sub-hourly: `0` | Daily: `24` | Weekly: `168` | >30 days: `720`
   - For URL `extract` checks, always fetch fresh (`maxAge: 0` / cache-bypass) when checking live changes.
3. **Immutable Monitor Targets:** Never edit the query or URL list of an existing monitor slug in place—changing targets invalidates prior diffs. Create a new `.research/monitors/<new-slug>/` baseline instead.

---

## 3. Local Baseline & Diff Layout (`.research/monitors/<monitor-slug>/`)

Works at **Tier 0** with zero paid API keys:

```text
.research/monitors/<monitor-slug>/
├── monitor.md          # Cadence, kind, targets/query, max_age_hours, change rule (--goal)
├── snapshot.json       # Baseline state (ran_at, per-URL sha256, watched JSON fields, excerpts)
└── history.jsonl       # Append-only run log (timestamp, status, changed/new/removed/error items)
```

### `snapshot.json` Shape (Per-Field JSON + SHA-256)
```json
{
  "monitorSlug": "acme-pricing",
  "kind": "extract",
  "ranAt": "2026-12-02T19:30:00Z",
  "cadence": "daily",
  "maxAgeHours": 24,
  "pages": [
    {
      "url": "https://acme.example.com/pricing",
      "sha256": "<normalized-content-sha256>",
      "fields": { "proMonthlyUsd": 29, "seatMinimum": 1 },
      "excerpt": "Pro Plan: $29/user/month...",
      "status": "ok"
    }
  ]
}
```

### Normalization Before Hashing (Prevent False Positives)
- Strip volatile timestamps, CSRF nonces, ad/cookie banners, and session IDs before computing `sha256`.
- Prefer **Tier-0 structured targets** (`/llms.txt`, RSS/Atom feeds, GitHub `/releases`, SEC EDGAR `submissions/CIK...json`, JSON-LD `Offer`) or per-field JSON diffing (`fields`) over raw HTML hashes so minor CSS/layout tweaks do not trigger noisy alerts.

---

## 4. Diff Labels, 4-Tier Severity, Failure-Preserving Snapshots & Completion Audit

- **Per-Target Diff Labels:** Classify every checked target on re-run as `same`, `new`, `changed`, `removed`, or `error` (paired with 11-state `source_status`).
- **4-Tier Change Severity:**
  - **`Critical`:** Tracked page `removed` (HTTP 404/410), `auth-failed`/`payment-required` block, or numeric watched field (e.g., price) shifted `>=25%` or vanished.
  - **`High`:** Watched structured JSON field changed (`fieldDiffs`), `new` discovery on a watched search/crawl, or transient fetch `error`.
  - **`Medium`:** Normalized body prose/hash changed without watched-field diffs.
  - **`Low`:** `same` (no change) or initial baseline capture.
- **Transient Missing-URL Rule (Search Mode):** If a URL from the previous search snapshot is absent or failed live fetch on a single check, do **not** treat its absence as a removal alert—record `partial`/`unreachable`.
- **Never Overwrite `snapshot.json` on Failure:** If a check returns `rate-limited` (HTTP `429`), refused/blocked (`434` / `auth-failed`), `timeout`, `unreachable`, or `schema-drift`, **leave `snapshot.json` untouched**, log the failure to `history.jsonl`, and report the exact `source_status`.
- **Empty Events != Proof of "No Change":** Verify actual completion status (`--include-completions` / run log / `web-kit monitor audit`) so silent `error` or `timeout` checks are never misreported as `"same / no changes"`.
- **CLI Modes (Optional Engine):** Run `web-kit monitor check <slug> [url...] --mode extract|page|url-batch|site-crawl|search` (`--query` / `--goal` for search watches; `--yes` required for `site-crawl >20` pages).
