# Local Document Parsing & Workspace Handoffs (`web-knowledge-builder`)

## 1. Local Document Parsing (PDF, DOCX, XLSX, HTML -> Markdown)

When the user supplies local files alongside web research (or wants local docs compiled into a corpus):

1. **Save Output to Disk (`.research/kb/<slug>/parsed/`):** Parsed PDFs and spreadsheets can exceed hundreds of KB—never stream entire parsed outputs into stdout/context. Inspect generated `.md` files with bounded `head`, `rg`, or line-range reads.
2. **Tier-0 Local Conversion First:**
   - **HTML:** `defuddle` or Python HTML-to-Markdown parser (`html.parser`).
   - **PDF / DOCX / XLSX:** Use locally installed zero-key utilities (`pdftotext`, `pandoc`, `python3` stdlib `zipfile`/`xml.etree` for `.docx`/`.xlsx`) via argv-safe `spawnSync`/quoted paths (`"./My Doc.pdf"`). Do **not** auto-install unpinned `latest` dist-tag packages.
   - **Tier-2 Optional Escalation:** If `FIRECRAWL_API_KEY` is configured and complex scanned PDFs defeat local tools, confirm size (`<= 50 MB`, ~1 credit/PDF page) before invoking `firecrawl parse`.
3. **Preserve Source Lineage:** Record local file path, SHA-256, and conversion method in `sources.json` alongside any web URLs. Never upload private local documents to external APIs or web search queries without explicit user consent.

---

## 2. Workspace Research-to-PRD Handoff (`idea-os` Pattern)

When compiling web research into an actionable product/engineering handoff under `.research/kb/<slug>/` (or a user-specified workspace path):

1. **Triage Complexity & Audience:** Scale depth by complexity (`T1` utility -> `T3` multi-stakeholder platform) and vocabulary by audience sophistication.
2. **Evidence-Grounded `research.md`:** Link every competitor pricing figure, TAM/SAM/SOM number, and user pain point to verbatim retrieved URLs with dates (`sourced fact`), flagging any unverified estimate explicitly as `inference` or `[assumption]`.
3. **Mandatory `PRD.md` Sections:**
   - Falsifiable problem statement tied to cited research
   - Named personas & ranked Jobs-to-Be-Done (JTBD)
   - **Explicit Non-Goals** (prevents scope creep)
   - Leading & lagging success metrics + **Kill Criteria**
   - Traceable links back to `sources.json`
4. **Do Not Modify Unrequested Repo Code:** Compiling a knowledge base or PRD writes only to `.research/kb/<slug>/` (or the requested doc path) unless the user asks to integrate code.

---

## 3. Optional Workspace Publishing (Notion / Wiki MCP)

If the user has a workspace Notion MCP (or equivalent docs MCP) connected and asks to publish synthesized research:

1. **Read & Verify First:** Fetch existing workspace pages first so duplicates are avoided and terminology matches.
2. **Confirm External Writes:** Require explicit user confirmation before creating or overwriting external Notion pages (`notion-create-pages` / `notion-update-page`).
3. **Include Inline Citations & Changelog:** Attach verbatim source URLs, retrieval dates, `source_status` gaps, and open questions to the published page.
4. **Degrade Cleanly Without MCP:** If no workspace MCP is connected, emit portable Markdown files under `.research/kb/<slug>/handoff/` with a clear note rather than failing or instructing unpinned global config edits.
