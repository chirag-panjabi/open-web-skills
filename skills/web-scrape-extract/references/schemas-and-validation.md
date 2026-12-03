# Schemas, Transforms, Validation & Output (`web-scrape-extract`)

## 1. 10 Typed Extraction Schemas

Select the matching schema (or confirm a `custom` JSON Schema with the user on multi-URL runs before scaling past URL 1):

| Mode | Canonical Fields (camelCase for JSON) | Primary Tier-0 Shortcut |
|---|---|---|
| `table` | Exact column headers preserved; `source` URL per row | `<table>` / CSV download / JSON API |
| `list` | `title`, `summary`, `category`, `url`, `source` | JSON-LD `ItemList` / RSS / API |
| `product` | `name`, `brand`, `price`, `currency`, `originalPrice`, `availability`, `rating`, `reviewCount`, `specs`, `productUrl`, `imageUrl`, `source` | JSON-LD `Product` + `Offer` |
| `pricing` | `planName`, `monthlyPrice`, `annualPrice`, `currency`, `features[]`, `limitations[]`, `ctaText`, `highlighted`, `source` | Pricing JSON / `__NEXT_DATA__` |
| `contact` | `name`, `title`, `role`, `email`, `phone`, `organization`, `location`, `profileUrl`, `source` | Official team/directory JSON-LD *(PII gate applies)* |
| `faq` | `question`, `answer`, `category`, `source` | JSON-LD `FAQPage` |
| `events` | `title`, `startDate`, `endDate`, `location`, `speakers[]`, `category`, `registrationUrl`, `source` | JSON-LD `Event` / iCal |
| `jobs` | `title`, `company`, `location`, `salaryMin`, `salaryMax`, `currency`, `employmentType`, `postedDate`, `applyUrl`, `tags[]`, `source` | JSON-LD `JobPosting` / ATS JSON API |
| `article` | `title`, `author`, `publishedDate`, `tags[]`, `wordCount`, `keyFacts[]`, `url`, `source` | JSON-LD `Article` / `llms.txt` / `defuddle` |
| `custom` | User-specified JSON Schema (`type`, `properties`, `required`) | Validate on page 1 before batching |

---

## 2. Phase 5: Normalization & Deduplication

### Automatic Transforms (Always Apply)
1. **Whitespace Cleanup:** Trim leading/trailing spaces, collapse repeated whitespace, replace internal `\n` inside table cells with spaces.
2. **HTML Entity & Unicode Cleanup:** Decode `&amp;`, `&lt;`, `&quot;`, `&#39;`, and apply NFKC Unicode normalization.
3. **Explicit Nulls:** Convert `""` to `null` in JSON and `N/A` in Markdown tables—never silently drop keys or shift table columns.

### Conditional Transforms (Apply by Field Type)
- **Prices:** Split numeric `price` (`number`) and `currency` (`"USD"`, `"EUR"`, etc.); preserve original string if ambiguous (e.g., `"Custom"`). Do not guess exchange rates unless asked.
- **Dates:** Normalize dates to ISO-8601 (`YYYY-MM-DD` or full UTC timestamp).
- **URLs:** Resolve relative `href`/`src` paths against the page's canonical base URL into absolute `https://` URLs.
- **Phones:** Format to E.164 when country code is unambiguous.
- **Deduplication (Multi-Page / Multi-URL):**
  1. **Exact match:** Identical values across all fields -> keep first occurrence.
  2. **Near match:** Same canonical key (`name` + `source` or `applyUrl`/`productUrl`) -> keep the record with fewer `null` fields and log the merge in `notes`.
  3. Always report exact dedup count: `"Removed N duplicate rows"`.

---

## 3. Phase 6: Validation, Confidence & Auto-Recovery

### Post-Extraction Quality Checks
1. **Count Parity:** Compare extracted item count against recon estimate (and total results badge if shown).
2. **Null Density:** Compute `%` of `null` / `N/A` cells per column.
3. **Type & Outlier Check:** Verify numeric fields are numeric, dates parse as valid ISO-8601, and flag anomalies (e.g., `$0.00` price, truncated last page, garbled encoding).
4. **Verbatim Provenance:** Every record in multi-URL or list extractions must carry a retrieved `source` URL. Never invent missing rows or fill gaps from memory.

### Confidence Rating
- **`HIGH`:** All requested fields populated (`<5%` unexpected nulls), count matches recon expectation, no structural anomalies.
- **`MEDIUM`:** Minor gaps (`<10%` unexpected empty fields) or slight count variance explained in notes.
- **`LOW`:** `>=10%` empty fields, partial pagination, `schema-drift`, or anti-bot truncation.

### Auto-Recovery Matrix
| Symptom | Recovery Action | Fallback `source_status` if Unresolved |
|---|---|---|
| Empty fields / `<50%` expected rows in Strategy A | Auto-escalate to Strategy B (headless CDP) or Strategy E (JSON-LD) | `schema-drift` or `partial` |
| Truncated list at page bottom | Check for `Load More`, lazy scroll, or hidden `?page=2` endpoint | `partial` |
| HTTP 429 / throttle | Stop pagination immediately; respect capped `Retry-After` | `rate-limited` |
| HTTP 401 / 403 / CAPTCHA | Stop immediately; never bypass; report remediation | `auth-failed` |
| HTTP 402 / credit cap | Stop paid Tier-2 extraction; fall back to Tier 0 if viable | `payment-required` |

---

## 4. Phase 7: Output Envelopes (`table`, `json`, `csv`)

### Markdown Table Profile (Default)
- Include Delivery Envelope header (`Source`, `Retrieved At UTC`, `Items`, `Confidence`, `Strategy`, `source_status`).
- Left-align text (`:---`), right-align numbers (`---:`), max **10 columns** per table (switch to `json` or split tables if wider), truncate long prose cells to 60 chars with `...`, use `N/A` for missing values.
- Summarize transformations, deduplication count, pages scraped (e.g., `Pages 1-5 of 12`), and any auto-escalation in **Notes**.

### JSON Envelope (`.research/<run-id>/extract.json`)
```json
{
  "metadata": {
    "source": "https://example.com/catalog",
    "retrievedAt": "2026-12-02T19:30:00Z",
    "itemCount": 24,
    "fieldCount": 5,
    "confidence": "HIGH",
    "strategy": "E",
    "sourceStatus": "ok",
    "transforms": ["unicodeNfkc", "priceNormalization", "deduplication"],
    "notes": ["Removed 2 duplicate rows"]
  },
  "data": []
}
```
- Pretty-print with 2-space indentation, real JSON `number`/`boolean`/`null` types, and verbatim `source` URL per record.

### CSV Rules (`.research/<run-id>/extract.csv`)
- UTF-8 with BOM for spreadsheet compatibility, header row strictly on line 1, and RFC 4180 quoting for commas/quotes/newlines.
- Guard against spreadsheet formula injection by prefixing untrusted cell values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'` (or note when raw numeric negative values are preserved). Use `web-kit csv-enrich <input.csv> --dedup-col <col>` when the optional engine is available.
- Record provenance (`source`, `retrievedAt`, `confidence`, `strategy`, `sourceStatus`) in a sidecar `.research/<run-id>/extract.meta.json` file rather than injecting `# Source:` comment lines that break strict CSV parsers.
- **Multi-URL Differential Mode:** When extracting the same schema across multiple URLs or runs, emit a concise side-by-side comparison/diff summary alongside `extract.json` / `extract.csv`.
