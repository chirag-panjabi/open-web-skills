# `domain-quirks/` — Opt-In Per-Site Tier-0 Registry

An **optional, opt-in** registry of machine-readable domain recipes (`llms.txt`, official public APIs, `.md` mirrors, RSS/Atom feeds, and clean content selectors) so agents and the optional `engine/` CLI avoid brittle HTML scraping on popular sites.

> **Standalone Guarantee:** Every skill under `skills/` works with zero dependencies even if `domain-quirks/` is absent or disabled (`--no-quirks`).

## Recipe Format (`domains/<domain>.json`)

Each JSON file under `domains/` conforms to [`registry.schema.json`](registry.schema.json):

| Field | Purpose |
|---|---|
| `schemaVersion` | Schema version (`"1.0.0"`) |
| `domain` | Primary canonical hostname (e.g., `github.com`, `wikipedia.org`) |
| `aliases` | Alternate hostnames matched by the recipe (e.g., `www.github.com`) |
| `kind` | Machine-readable domain category (`github-repo`, `arxiv-paper`, `docs-llms`, etc.) |
| `tier` | Minimum capability tier (`0` for keyless public endpoints) |
| `prefer` | Ordered strategy preference (`api`, `llms-txt`, `md-mirror`, `rss`, `json-ld`, `selector`, `cli`) |
| `llmsTxt` | Canonical `https://.../llms.txt` URL if the site publishes one, else `null` |
| `endpoints` | Array of `{ name, pathPattern, urlTemplate, format, scope }` regex-to-API rules (`scope`: `"resource"` for page-specific Tier-0 replacements, `"site-index"` for site-wide discovery indexes like `llms.txt`) |
| `selectors` | `{ include, exclude }` CSS selector hints for clean prose extraction |
| `headers` | Optional non-secret public request headers (e.g., descriptive `User-Agent` or `Accept`) |
| `notes` | Practical guidance for rate limits, query quirks, or fallback order |
| `compliance` | Public ToS, attribution, and rate-limit compliance notes |

## Security & Compliance Rules

1. **Public machine-readable endpoints only:** Never add private/internal hosts, metadata endpoints, paywall bypasses, CAPTCHA workarounds, or stealth evasion recipes.
2. **Outbound SSRF validation:** Every resolved `urlTemplate` or `llmsTxt` URL is validated by `validateOutboundUrl` before any request is sent.
3. **No secrets or unpinned installs:** Recipes must never embed API keys, cookies, tokens, local filesystem paths, or unpinned `latest` dist-tags.

## Using with `web-kit` (Optional Engine)

```bash
node engine/bin/web-kit.mjs quirks
node engine/bin/web-kit.mjs quirks "https://en.wikipedia.org/wiki/Model_Context_Protocol"
node engine/bin/web-kit.mjs probe-tier0 "https://pypi.org/project/httpx/"
```
