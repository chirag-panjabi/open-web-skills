#!/usr/bin/env python3
"""Unit tests for the unified eval runner and Non-Searching Writer auditor."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_evals  # noqa: E402


class EvalHarnessTests(unittest.TestCase):
    def test_writer_audit_accepts_retrieved_urls(self):
        audit = run_evals.audit_writer_output(
            "Latency dropped 40% ([Benchmark](https://example.com/bench)) and see ([Wiki](https://en.wikipedia.org/wiki/Rust_(programming_language))).",
            ["https://example.com/bench", "https://en.wikipedia.org/wiki/Rust_(programming_language)"],
            check_uncited_claims=True,
        )
        self.assertTrue(audit["valid"], audit)
        self.assertEqual(audit["unretrieved_urls"], [])

    def test_writer_audit_flags_hallucinated_url(self):
        audit = run_evals.audit_writer_output(
            "See [Ghost](https://fake.example.com/report) and [Real](https://real.example.com/ok).",
            ["https://real.example.com/ok"],
        )
        self.assertFalse(audit["valid"])
        self.assertEqual(audit["unretrieved_urls"], ["https://fake.example.com/report"])

    def test_writer_audit_flags_uncited_quantitative_claims(self):
        audit = run_evals.audit_writer_output(
            "## Findings\nThroughput improved by 45% across all clusters without citation.\n",
            ["https://real.example.com/ok"],
            check_uncited_claims=True,
        )
        self.assertFalse(audit["valid"])
        self.assertEqual(len(audit["uncited_claim_lines"]), 1)

    def test_writer_audit_flags_uncited_non_numeric_declarative_claims_and_allows_labels(self):
        audit = run_evals.audit_writer_output(
            "## Findings\nAcme Corp acquired BetaCo and deprecated its Python SDK.\nAcme Corp is the largest vendor in Europe.\n[sourced fact] NIST mandates rotation.\n- [inference] Latency favors Qdrant over pgvector.\n",
            ["https://real.example.com/ok"],
            check_uncited_claims=True,
        )
        self.assertFalse(audit["valid"])
        self.assertEqual(len(audit["uncited_claim_lines"]), 3)

        ok_audit = run_evals.audit_writer_output(
            "## Findings\n- [inference] Combined evidence favors Qdrant.\n- [recommendation] Pilot Temporal next quarter.\nAcme Corp acquired BetaCo [1].\n\n[1]: https://real.example.com/ok\n## Gaps & What I Haven't Explored\nAcme Corp acquired BetaCo (unverified).\n",
            ["https://real.example.com/ok"],
            check_uncited_claims=True,
        )
        self.assertTrue(ok_audit["valid"], ok_audit)

    def test_deterministic_router_handles_negative_local_cases(self):
        self.assertEqual(
            run_evals.route_prompt_deterministic("Optimize the SQL query in our analytics dashboard"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Compare foo.ts and bar.ts in our codebase"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("What is the difference between Postgres and MySQL?"),
            "web-deep-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Compare Postgres vs ClickHouse trade-offs"),
            "web-deep-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Read https://github.com/vercel/next.js"),
            "web-access",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Scrape all product listings across 4 pages from https://shop.example.com and export to CSV"),
            "web-scrape-extract",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Extract all rows from the HTML table on https://example.com/metrics into JSON"),
            "web-scrape-extract",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Compare Playwright vs Puppeteer trade-offs for browser automation"),
            "web-deep-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Fix the broken CSS selector in our local scraper.py file"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Fix the broken CSS selector in scraper.py"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("pull all 100 job postings off https://careers.example.com into a spreadsheet"),
            "web-scrape-extract",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Get all pricing plans from https://saas.example.com/pricing as a markdown table"),
            "web-scrape-extract",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Compare Playwright vs Puppeteer for pagination and browser automation"),
            "web-deep-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Compare https://playwright.dev vs https://pptr.dev for browser automation"),
            "web-deep-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("What does https://example.com/pricing charge for the Pro tier?"),
            "web-access",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("What are developers saying across Reddit, Hacker News, and X about Cursor in the last 30 days?"),
            "web-social-pulse",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Build a sales battlecard comparing Linear vs Jira with Kill Criteria"),
            "web-market-intel",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Conduct a PRISMA systematic literature review on GLP-1 agonists using PubMed"),
            "web-scholar-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Enrich this 15-company CSV with HQ and CEO using 2-identifier disambiguation"),
            "web-entity-prospect",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Monitor https://acme.example.com/pricing weekly against a SHA-256 baseline"),
            "web-monitor",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Build a RAG corpus from https://docs.example.com with chunks.jsonl and manifest.json"),
            "web-knowledge-builder",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Monitor memory usage in our codebase by fixing monitor.py"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Keep an eye on https://acme.example.com/pricing for changes"),
            "web-monitor",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Monitor developer conversations on Reddit and Hacker News about Supabase"),
            "web-social-pulse",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Parse our local whitepaper.pdf into Markdown"),
            "web-knowledge-builder",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Fix the broken CSS selector in docs.py"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Refactor our monitoring script"),
            "none",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Size the TAM for AI code review tools"),
            "web-market-intel",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Enrich prospects.csv with HQ and funding"),
            "web-entity-prospect",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Pull all product prices from https://shop.example.com"),
            "web-scrape-extract",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Find AI startups in Austin"),
            "web-entity-prospect",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Extract the pricing table from https://example.com/pricing"),
            "web-scrape-extract",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("What are people on Reddit saying about Cursor?"),
            "web-social-pulse",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Find papers on RAG hallucination mitigation"),
            "web-scholar-research",
        )
        self.assertEqual(
            run_evals.route_prompt_deterministic("Check SEC 10-K for Microsoft"),
            "web-market-intel",
        )

    def test_node_secret_redaction_strips_bearer_and_headers(self):
        redacted = run_evals.run_node_secret_redact(
            "Authorization: Bearer tok_1234567890\nX-Api-Key: secret_hdr_val\nTAVILY_API_KEY=tvly-abcdef123456"
        )
        self.assertNotIn("tok_1234567890", redacted)
        self.assertNotIn("secret_hdr_val", redacted)
        self.assertNotIn("tvly-abcdef123456", redacted)


if __name__ == "__main__":
    unittest.main()
