<!-- GENERATED FROM shared/source-status-taxonomy.md — DO NOT EDIT DIRECTLY. Run: python3 scripts/build.py -->

# Source Status & Diagnostic Taxonomy

Never collapse failed, blocked, or unconfigured sources into `"no results found"`. Every retrieval attempt and diagnostic check uses a typed status vocabulary so the user knows *why* evidence is missing and how to remediate it.

## 1. Per-Run `source_status` (10+ States)

| State | Meaning | Required User-Facing Handling |
|---|---|---|
| `ok` | Source responded normally with usable data | Cite retrieved items normally |
| `no-results` | Source succeeded cleanly and genuinely returned zero matches | Report zero matches for that query; try broader terms if needed |
| `partial` | Some items retrieved, but truncated, paginated-short, or fallback degraded | State coverage limit explicitly |
| `rate-limited` | HTTP 429 / quota throttle encountered | Back off respecting `Retry-After` (capped); note missing source |
| `auth-failed` | Missing/expired/invalid credentials or login wall (401/403) | Do not retry blindly; surface remediation or fallback tier |
| `payment-required` | HTTP 402 or provider credits exhausted | Report `"credits exhausted"` (top up needed, not re-login) |
| `timeout` | Exceeded per-source latency budget | Hedge/fallback to next provider; record timeout in gaps |
| `unreachable` | DNS/TLS/network error or 5xx upstream outage | Fallback to next tier; report upstream unreachability |
| `schema-drift` | Endpoint returned HTML/JSON whose structure no longer matches parser | Escalate tier (e.g. `WebFetch` -> browser) or flag parser drift |
| `skipped-unconfigured` | Source requires an API key or tool that is not configured | Omit from failure alarms; note optional upgrade path if helpful |
| `error` | Unexpected non-classified failure | Surface sanitized error summary (secrets redacted) |

## 2. Diagnostic Readiness States (`web-doctor`)

When checking environment capabilities prior to or after a run, classify each backend into four states:

1. **`WORKING`** — Verified live (keyless probe succeeded or recent run succeeded).
2. **`TURNED ON - UNVERIFIED`** — Credential or CLI binary detected, but not yet live-probed.
3. **`NOT WORKING`** — Configured/present, but failing execution, stale shim, or bad auth.
4. **`COULD BE ON`** — Optional enhancement available to enable if the user wants deeper coverage.

## 3. Post-Mortem Failure Priority
When multiple failures occur on the same source, surface the most actionable root cause first:
`auth-failed` > `payment-required` > `rate-limited` > `schema-drift` > `timeout` > `unreachable` > `error`.
