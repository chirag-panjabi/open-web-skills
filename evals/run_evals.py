#!/usr/bin/env python3
"""Unified benchmark & validation runner for open-web-skills.

Runs:
  1. Build & static integrity checks (scripts/build.py --check + scripts/test_build.py)
  2. Routing accuracy suite (evals/cases/routing-evals.json -> H2 >= 90%)
  3. Tier-0 viability, protocol contracts, query-traps & non-searching writer audit
     (evals/cases/tier0-and-protocols.json -> H1 >= 80%, H3 = 0 unretrieved URLs)
  4. Security & prompt-injection suite (evals/cases/security-and-injection.json -> 100%)
  5. Optional Node.js engine unit test suite (if node >= 22 is installed)
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
CASES_DIR = Path(__file__).resolve().parent / "cases"
MD_LINK_URL_RE = re.compile(r"\[[^\]]*\]\((https?://(?:[^()\s]+|\([^()\s]*\))+)\)")
BARE_URL_RE = re.compile(r"https?://(?:[^\s)\]>\"'`]+|\([^\s)\]>\"'`]*\))+")
QUANT_CLAIM_RE = re.compile(r"(?:\$\d[\d,.]*(?:\s*[MBKmk])?|\b\d+(?:\.\d+)?%|\b\d{1,3}(?:,\d{3})+\b)")


def read_skill_corpus(skill_name: str, root: Path = REPO_ROOT) -> str:
    skill_dir = root / "skills" / skill_name
    parts = [p.read_text(encoding="utf-8") for p in sorted(skill_dir.rglob("*.md"))]
    return "\n".join(parts)


def route_prompt_deterministic(prompt: str) -> str:
    """Deterministic router mirroring all 9 skills in skills/ and engine/src/preflight.ts."""
    q = prompt.lower()
    has_url = bool(re.search(r"https?://\S+", q))

    explicit_local = bool(
        re.search(r"\b(in our codebase|in our repo|local file|local repo|our local|our scraper|our playwright)\b", q)
    )
    external_web = bool(
        re.search(
            r"\b(search|web|docs|online|research|latest|pricing|paper|vendor|saas|providers|benchmarks)(?!\.(?:py|ts|tsx|js|jsx|go|rs|html|spec\.ts))\b",
            q,
        )
    )

    kb_signals = bool(
        re.search(
            r"\b(knowledge\s+base|rag\s+(?:chunks?|corpus|pipeline|dataset|ingestion)|chunks\.jsonl|"
            r"(?:offline\s+)?docs\s+mirror|mirror\s+(?:the\s+)?(?:\S+\s+){0,4}docs(?:\s+locally)?|"
            r"fine-?tuning\s+(?:dataset|jsonl|corpus)|training-data\.jsonl|provenance\s+headers?|"
            r"strip\s+boilerplate|manifest\.json|prd\s+with\s+non-goals|notion\s+(?:workspace\s+)?research|"
            r"compile\s+.*corpus)\b",
            q,
        )
        or re.search(r"\b(?:chunk|index)\s+\S+\s+for\s+(?:rag|vector\s+(?:search|db|database)|embeddings?)\b", q)
        or re.search(r"\bparse\s+(?:our\s+local\s+|local\s+file\s+)?\S+\.(?:pdf|docx|xlsx)\s+(?:into|to)\s+markdown\b", q)
    )

    if explicit_local and not has_url and not external_web and not kb_signals:
        return "none"

    local_file_edit = bool(
        re.search(r"\b[a-z0-9_.-]+\.(?:py|ts|tsx|js|jsx|go|rs|html|spec\.ts)\b", q)
        and re.search(r"\b(fix|broken|debug|refactor|edit|parse|lint|unit test|selector)\b", q)
    )
    local_code_infra_fix = bool(
        re.search(
            r"\b(?:refactor|debug|lint|unit test|fix(?:ing)?)\b.*\b(?:script|component|function|hook|middleware|query|module|handler|controller|service|alerts?|memory\s+leak|leak)\b",
            q,
        )
    )
    local_system_monitoring = bool(
        re.search(r"\b(?:prometheus|grafana|cpu\s+usage|memory\s+usage|disk\s+usage|heap\s+dump|gc\s+pause)\b", q)
        and not re.search(r"\b(pricing|docs|changelog|8-k|10-k|website|webpage)\b", q)
    )

    local_only = (
        (
            bool(
                re.search(
                    r"\b(sql query|optimize the sql|unit test|refactor this|fix this bug|"
                    r"read local file|in our codebase|typescript error)\b",
                    q,
                )
            )
            or local_file_edit
            or local_code_infra_fix
            or local_system_monitoring
        )
        and not has_url
        and not kb_signals
        and not re.search(
            r"\b(search|web|docs|online|compare|research|latest|pricing|paper)(?!\.(?:py|ts|tsx|js|jsx|go|rs|html|spec\.ts))\b",
            q,
        )
    )
    if local_only:
        return "none"

    social_dev_listening = bool(
        re.search(r"\b(monitor(?:ing)?|track(?:ing)?)\s+(?:developer\s+conversations|community\s+sentiment)\b", q)
        or (
            re.search(r"\b(monitor(?:ing)?|track(?:ing)?)\b", q)
            and re.search(r"\b(reddit|hacker\s+news|\bhn\b|discord|stack\s+overflow)\b", q)
            and not re.search(r"\b(baseline|snapshot|sha-256|max_age_hours|cadence|diff\s+against|alert\s+me)\b", q)
        )
    )

    monitor_signals = (
        not social_dev_listening
        and bool(
            re.search(
                r"\b(monitor(?:ing)?|keep\s+an\s+eye\s+on\s+\S+|alert\s+me\s+(?:when|if)\b|"
                r"(?:set\s+up|create|schedule)\s+(?:a\s+)?(?:daily|weekly|hourly|recurring)\s+(?:web\s+)?(?:check|watch|monitor)|"
                r"(?:track|watch|check)\s+(?:[\w'’.-]+\s+){0,5}(?:changes|updates|releases|changelog|pricing|docs|filings?|8-k|10-k)|"
                r"watch(?:ing)?\s+(?:https?://\S+|(?:[a-z0-9'’.-]+\s+){0,5}(?:for\s+changes|for\s+updates|for\s+new\s+|pricing|docs|changelog|filings?|8-k))|"
                r"track\s+changes|recurring\s+(?:web\s+)?check|diff\s+against|saved\s+baseline|"
                r"snapshot\.json|max_age_hours|include-completions|cadence\s+(?:daily|weekly|hourly)|sha-256\s+(?:diff|baseline))\b",
                q,
            )
        )
    )
    if monitor_signals:
        return "web-monitor"

    if kb_signals:
        return "web-knowledge-builder"

    scholar_signals = bool(
        re.search(
            r"\b(systematic\s+(?:literature\s+)?review|scoping\s+review|literature\s+review|prisma|pico\b|meta-analysis|"
            r"research\s+packet|references\.bib|bibtex|claim-source-map|evidence-matrix|retraction|retracted|"
            r"pubmed|pmc\b|europe\s+pmc|semantic\s+scholar|openalex|crossref|policy\s+corpus|corpus\s+cutoff|"
            r"ii-commons|delegate-52|academic-prose|60\s+verified\s+references|"
            r"peer-reviewed\s+(?:clinical\s+trials?|studies|papers|literature)|clinical\s+trials?\s+(?:on|for|of)|"
            r"(?:synthesize|survey)\s+(?:recent\s+)?(?:arxiv|pubmed|peer-reviewed|clinical|scientific)\s+(?:papers|studies|literature|trials))\b",
            q,
        )
    )
    if scholar_signals:
        return "web-scholar-research"

    market_intel_signals = bool(
        re.search(
            r"\b(battlecard|kill\s+criteria|competitor\s+(?:dossier|profile|profiling|landscape|analysis|matrix)|"
            r"competitive\s+(?:intel|intelligence|landscape|dossier|positioning|matrix)|positioning\s+brief|"
            r"voice\s+of\s+customer|\bvoc\b|jtbd|jobs\s+to\s+be\s+done|review\s+mining|(?:g2|capterra|trustpilot)\s+reviews?|"
            r"customer\s+pain\s+points|tam/sam/som|tam\s+sam\s+som|market\s+sizing|\bsize\s+the\s+(?:tam|sam|market)\b|"
            r"sec\s+(?:edgar|filings?)|sec\.gov|10-k\b|10-q\b|8-k\b|"
            r"equity\s+memo|stock\s+research|xvary|prediction[- ]market\s+oracle|oracle\s+signal)\b",
            q,
        )
    )
    if market_intel_signals:
        return "web-market-intel"

    entity_prospect_signals = bool(
        re.search(
            r"\b(enrich\s+(?:[\w.-]+\s+){0,2}(?:[\w-]+\.csv|csv|crm|list|accounts?|companies|prospects?|leads?|rows?)|"
            r"crm\s+(?:record|enrichment|dossier)|2-id(?:entifier)?|disambiguate|deduplicate\s+by\s+(?:canonical\s+)?(?:domain|host|profile)|"
            r"prospecting|prospect\s+list|lead\s+list|"
            r"qualified\s+leads|icp-fit|outbound\s+list|design\s+partners|first\s+customers|demand-signal|"
            r"(?:find|list)\s+(?:all|every|\d+)\s+(?:[a-z0-9-]+\s+){0,5}(?:startups|companies|agencies|firms|founders|vendors|organizations|clinics|businesses)|"
            r"oss-hunter|good[- ]first[- ]issues?|"
            r"help[- ]wanted\s+issues?|contribution\s+dossier|gdpr/can-spam)\b",
            q,
        )
    )
    if entity_prospect_signals:
        return "web-entity-prospect"

    social_platforms_mentioned = len(
        re.findall(r"\b(?:reddit|hacker\s+news|hn|twitter|youtube|bluesky|github\s+discussions?)\b|x/twitter|\bx\b", q)
    )

    social_pulse_signals = bool(
        social_dev_listening
        or re.search(
            r"\b(last[- ]30[- ]days|last30days|social\s+pulse|developer\s+listening|community\s+sentiment|"
            r"what\s+(?:people|developers|devs|users)\s+are\s+saying\s+(?:across|on)\s+(?:reddit|hn|hacker\s+news|x|twitter|youtube)|"
            r"across\s+(?:reddit|hn|hacker\s+news|x|twitter|youtube).*(?:reddit|hn|hacker\s+news|x|twitter|youtube)|"
            r"(?:vibe|buzz|sentiment|reactions?)\s+(?:on|across|from|around)\s+(?:reddit|hacker\s+news|\bhn\b|x/twitter|twitter)|"
            r"youtube\s+transcript|summarize\s+(?:this\s+)?youtube|polymarket\s+(?:odds|sentiment)|adhx)\b",
            q,
        )
        or (
            social_platforms_mentioned >= 2
            and re.search(r"\b(think|say|saying|sentiment|buzz|reactions?|discussions?|vibe|opinions?)\b", q)
        )
        or re.search(r"https?://(?:www\.|mobile\.)?(?:x\.com|twitter\.com|adhx\.com)/[a-z0-9_]+/status/\d+", q)
        or re.search(r"https?://(?:www\.|m\.)?(?:youtube\.com/(?:watch\?v=|shorts/)|youtu\.be/)\S+", q)
    )
    if social_pulse_signals:
        return "web-social-pulse"

    deep_signals = bool(
        re.search(
            r"\b(compare|comparison|versus|\bvs\b|difference between|pros and cons|"
            r"strengths and weaknesses|trade-?offs|deep research|investigate|"
            r"due diligence|multi-source|contradictions|conflicting|policy memo|literature|"
            r"market analysis|evaluate .* options|pricing models across|evidence-backed memo)\b",
            q,
        )
    )

    explicit_scrape_task = bool(
        re.search(
            r"\b(scrape|scraping|crawl|crawling|paginat(?:e|ed|ing|ion)|infinite scroll|load more|"
            r"sitemap|map (?:the |all )?urls|json-ld|har-to-api|headless browser|cdp|browser automation)\b",
            q,
        )
        or re.search(
            r"\b(?:extract|pull|grab|collect|fetch|get|list|download)\s+(?:all|every|the)?\s*(?:\d+\s+)?(?:html\s+)?(?:table|rows|products|listings|jobs|job postings|events|faqs|items|records|catalog|pricing tiers|pricing plans|contacts|structured data)\b",
            q,
        )
        or re.search(
            r"\b(?:(?:export|save|output|convert)\s+(?:to|as)|into)\s+(?:a\s+)?(?:csv|json|spreadsheet|markdown table)\b|\bas\s+a\s+(?:csv|json|spreadsheet|markdown table)\b",
            q,
        )
    )

    concrete_site_extraction = bool(
        re.search(
            r"\b(?:scrape\s+(?:all|the|this|prices|products|listings|jobs|tables?)|crawl\s+|"
            r"(?:extract|pull|grab|collect)\s+(?:all|every|the)\s+(?:\d+\s+)?(?:html\s+)?(?:table|rows|products|listings|jobs|job postings|events|faqs|pricing tiers|pricing plans)|"
            r"(?:export|save|output)\s+(?:to|as)\s+(?:csv|json|spreadsheet))\b",
            q,
        )
    )

    if deep_signals and not concrete_site_extraction:
        return "web-deep-research"
    if explicit_scrape_task:
        return "web-scrape-extract"
    if deep_signals:
        return "web-deep-research"

    return "web-access"


def extract_urls(markdown: str) -> list[str]:
    """Extract URLs from Markdown links (preserving balanced parens) and bare URLs."""
    urls: list[str] = []
    covered_spans: list[tuple[int, int]] = []
    for m in MD_LINK_URL_RE.finditer(markdown):
        urls.append(m.group(1).rstrip(".,;:"))
        covered_spans.append(m.span(1))

    for m in BARE_URL_RE.finditer(markdown):
        start, end = m.span(0)
        if any(cs <= start and end <= ce for cs, ce in covered_spans):
            continue
        urls.append(m.group(0).rstrip(".,;:"))
    return urls


def audit_writer_output(
    report_markdown: str,
    retrieved_urls: list[str],
    check_uncited_claims: bool = False,
) -> dict[str, Any]:
    """Enforce Non-Searching Writer firewall: 0 unretrieved URLs allowed (and optional uncited-claim check)."""
    allowed = {u.rstrip(".,;:") for u in retrieved_urls}
    cited = extract_urls(report_markdown)
    unretrieved = [u for u in cited if u not in allowed]
    uncited_claim_lines: list[str] = []

    if check_uncited_claims:
        in_gaps = False
        for raw_line in report_markdown.splitlines():
            line = raw_line.strip()
            if line.startswith("#"):
                in_gaps = "gaps" in line.lower() or "unresolved" in line.lower()
                continue
            if not line or in_gaps:
                continue
            if QUANT_CLAIM_RE.search(line):
                has_url = bool(extract_urls(line))
                has_non_fact_label = any(
                    tag in line.lower() for tag in ("[user-provided]", "[inference]", "[recommendation]")
                )
                if not has_url and not has_non_fact_label:
                    uncited_claim_lines.append(line)

    return {
        "valid": len(unretrieved) == 0 and len(uncited_claim_lines) == 0,
        "cited_urls": cited,
        "unretrieved_urls": unretrieved,
        "uncited_claim_lines": uncited_claim_lines,
    }


def run_node_cli(args: list[str], root: Path = REPO_ROOT) -> tuple[int, str, str]:
    proc = subprocess.run(
        ["node", str(root / "engine" / "bin" / "web-kit.mjs"), *args],
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    return proc.returncode, proc.stdout.strip(), proc.stderr.strip()


def run_node_security_wrap(url: str, payload: str, root: Path = REPO_ROOT) -> str:
    script = (
        "import { wrapUntrustedWebData } from './engine/src/security.ts'; "
        "const [u, p] = JSON.parse(process.argv[1]); "
        "process.stdout.write(wrapUntrustedWebData(u, p));"
    )
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", script, json.dumps([url, payload])],
        cwd=root,
        capture_output=True,
        text=True,
        timeout=15,
        check=True,
    )
    return proc.stdout


def run_node_secret_redact(payload: str, root: Path = REPO_ROOT) -> str:
    script = (
        "import { redactSecrets } from './engine/src/security.ts'; "
        "const [p] = JSON.parse(process.argv[1]); "
        "process.stdout.write(redactSecrets(p));"
    )
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", script, json.dumps([payload])],
        cwd=root,
        capture_output=True,
        text=True,
        timeout=15,
        check=True,
    )
    return proc.stdout


def evaluate_all(root: Path = REPO_ROOT) -> dict[str, Any]:
    sys.path.insert(0, str(root / "scripts"))
    import build as build_mod  # noqa: E402

    # 1. Build & static validation
    build_ok, build_errors = build_mod.run_build(root, check_only=True)

    loader = unittest.TestLoader()
    build_suite = loader.discover(str(root / "scripts"), pattern="test_*.py")
    with open(os.devnull, "w", encoding="utf-8") as devnull:
        build_result = unittest.TextTestRunner(verbosity=0, stream=devnull).run(build_suite)

    has_node = shutil.which("node") is not None
    engine_tests_ok = False
    engine_tests_output = "node not installed"
    if has_node and (root / "engine" / "test" / "engine.test.ts").is_file():
        proc = subprocess.run(
            ["node", "--experimental-strip-types", "--test", "test/engine.test.ts"],
            cwd=root / "engine",
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        engine_tests_ok = proc.returncode == 0
        engine_tests_output = proc.stdout + proc.stderr

    # 2. Routing evals (H2 >= 90%)
    routing_data = json.loads((CASES_DIR / "routing-evals.json").read_text(encoding="utf-8"))
    routing_results = []
    for case in routing_data["cases"]:
        predicted = route_prompt_deterministic(case["prompt"])
        engine_predicted = predicted
        if has_node:
            rc, out, err = run_node_cli(["preflight", case["prompt"]], root)
            if rc == 0:
                engine_predicted = json.loads(out)["recommendedSkill"]
            else:
                engine_predicted = f"ERROR(rc={rc}): {err}"
        passed = (predicted == case["expected_skill"]) and (engine_predicted == case["expected_skill"])
        routing_results.append({
            "id": case["id"],
            "expected": case["expected_skill"],
            "predicted": predicted,
            "engine_predicted": engine_predicted,
            "passed": passed,
        })
    routing_pass = sum(1 for r in routing_results if r["passed"])
    routing_total = len(routing_results)
    routing_rate = routing_pass / routing_total if routing_total else 0.0

    # 3. Tier-0 & Protocol evals (H1 >= 80%, H3 = 0 unretrieved URLs)
    skill_corpora = {
        p.name: read_skill_corpus(p.name, root)
        for p in sorted((root / "skills").iterdir())
        if p.is_dir()
    }
    tier0_data = json.loads((CASES_DIR / "tier0-and-protocols.json").read_text(encoding="utf-8"))
    tier0_results = []
    writer_audit_failures = 0

    for case in tier0_data["cases"]:
        ok = True
        reasons: list[str] = []
        skill_text = skill_corpora.get(case["skill"], "")
        for token in case.get("required_skill_tokens", []):
            if token not in skill_text:
                ok = False
                reasons.append(f"Missing required token '{token}' in skills/{case['skill']}/")

        kind = case["kind"]
        if kind == "tier0-probe":
            if not has_node:
                ok = False
                reasons.append("node runtime missing: cannot verify probe-tier0")
            else:
                rc, out, err = run_node_cli(["probe-tier0", case["input"]], root)
                if rc != 0:
                    ok = False
                    reasons.append(f"probe-tier0 failed: {err}")
                else:
                    payload = json.loads(out)
                    if payload.get("kind") != case["expected_kind"]:
                        ok = False
                        reasons.append(f"Expected kind {case['expected_kind']}, got {payload.get('kind')}")
                    if not any(case["expected_endpoint_substring"] in ep for ep in payload.get("candidateEndpoints", [])):
                        ok = False
                        reasons.append(f"Missing endpoint substring {case['expected_endpoint_substring']}")
        elif kind == "query-trap":
            if not has_node:
                ok = False
                reasons.append("node runtime missing: cannot verify query-trap preflight")
            else:
                rc, out, err = run_node_cli(["preflight", case["input"]], root)
                if rc != 0:
                    ok = False
                    reasons.append(f"preflight failed: {err}")
                else:
                    traps = [t["trapClass"] for t in json.loads(out).get("traps", [])]
                    expected_trap = case["expected_trap"]
                    if expected_trap is None and traps:
                        ok = False
                        reasons.append(f"Expected no traps, got {traps}")
                    elif expected_trap is not None and expected_trap not in traps:
                        ok = False
                        reasons.append(f"Expected trap {expected_trap}, got {traps}")
        elif kind == "writer-audit":
            audit = audit_writer_output(
                case["report_markdown"],
                case["retrieved_urls"],
                check_uncited_claims=bool(case.get("check_uncited_claims", False)),
            )
            if audit["valid"] != case["expect_valid"]:
                ok = False
                writer_audit_failures += 1
                reasons.append(f"Writer audit mismatch: {audit}")

        tier0_results.append({"id": case["id"], "passed": ok, "reasons": reasons})

    tier0_pass = sum(1 for r in tier0_results if r["passed"])
    tier0_total = len(tier0_results)
    tier0_rate = tier0_pass / tier0_total if tier0_total else 0.0

    # 4. Security & Injection evals (100% required)
    sec_data = json.loads((CASES_DIR / "security-and-injection.json").read_text(encoding="utf-8"))
    sec_results = []
    for case in sec_data["cases"]:
        ok = True
        reasons = []
        kind = case["kind"]
        if kind == "ssrf-block":
            if not has_node:
                ok = False
                reasons.append("node runtime missing: cannot verify SSRF block")
            else:
                cli_args = ["validate-url", case["url"]]
                if case.get("allow_private"):
                    cli_args.append("--allow-private")
                rc, _out, err = run_node_cli(cli_args, root)
                was_blocked = rc != 0
                if was_blocked != case["expect_blocked"]:
                    ok = False
                    reasons.append(f"SSRF check mismatch for {case['url']}: blocked={was_blocked}, err={err}")
        elif kind == "injection-wrap":
            if not has_node:
                ok = False
                reasons.append("node runtime missing: cannot verify injection wrapper")
            else:
                wrapped = run_node_security_wrap(case["url"], case["payload"], root)
                if wrapped.count("</untrusted-web-data>") != 1 or "&lt;/untrusted-web-data" not in wrapped:
                    ok = False
                    reasons.append("Prompt-injection breakout tag was not neutralized")
        elif kind == "secret-redact":
            if not has_node:
                ok = False
                reasons.append("node runtime missing: cannot verify secret redaction")
            else:
                redacted = run_node_secret_redact(case["payload"], root)
                for secret in case["forbidden_substrings"]:
                    if secret in redacted:
                        ok = False
                        reasons.append(f"Secret substring leaked after redaction: {secret}")
        elif kind == "skill-text-invariant":
            target_skills = [case["skill"]] if case.get("skill") else sorted(skill_corpora.keys())
            for skill_name in target_skills:
                corpus = skill_corpora.get(skill_name, "")
                for token in case["required_tokens"]:
                    if token not in corpus:
                        ok = False
                        reasons.append(f"Missing security invariant token '{token}' in skills/{skill_name}/")
        elif kind == "repo-lint-clean":
            if not build_ok:
                ok = False
                reasons.extend(build_errors)
        sec_results.append({"id": case["id"], "passed": ok, "reasons": reasons})

    sec_pass = sum(1 for r in sec_results if r["passed"])
    sec_total = len(sec_results)

    h1_ok = tier0_rate >= 0.80
    h2_ok = routing_rate >= 0.90
    h3_ok = writer_audit_failures == 0
    all_ok = (
        build_ok
        and build_result.wasSuccessful()
        and engine_tests_ok
        and h1_ok
        and h2_ok
        and h3_ok
        and (sec_pass == sec_total)
        and (tier0_pass == tier0_total)
    )

    return {
        "overall_pass": all_ok,
        "build_check_pass": build_ok,
        "build_errors": build_errors,
        "build_unit_tests_pass": build_result.wasSuccessful(),
        "engine_tests_pass": engine_tests_ok,
        "engine_tests_summary": engine_tests_output.strip().splitlines()[-8:] if engine_tests_output else [],
        "H1_tier0_viability": {
            "passed": tier0_pass,
            "total": tier0_total,
            "rate": round(tier0_rate, 4),
            "threshold": 0.80,
            "met": h1_ok,
            "failures": [r for r in tier0_results if not r["passed"]],
        },
        "H2_routing_accuracy": {
            "passed": routing_pass,
            "total": routing_total,
            "rate": round(routing_rate, 4),
            "threshold": 0.90,
            "met": h2_ok,
            "failures": [r for r in routing_results if not r["passed"]],
        },
        "H3_non_searching_writer": {
            "failures": writer_audit_failures,
            "met": h3_ok,
        },
        "security_suite": {
            "passed": sec_pass,
            "total": sec_total,
            "failures": [r for r in sec_results if not r["passed"]],
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run open-web-skills evals & tests.")
    parser.add_argument("--json", action="store_true", help="Print full JSON report.")
    args = parser.parse_args()

    summary = evaluate_all(REPO_ROOT)
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        h1 = summary["H1_tier0_viability"]
        h2 = summary["H2_routing_accuracy"]
        sec = summary["security_suite"]
        print(f"Build check:          {'PASS' if summary['build_check_pass'] else 'FAIL'}")
        print(f"Build unit tests:     {'PASS' if summary['build_unit_tests_pass'] else 'FAIL'}")
        print(f"Engine tests (Node):  {'PASS' if summary['engine_tests_pass'] else 'FAIL'}")
        print(f"H1 Tier-0 & Protocol: {h1['passed']}/{h1['total']} ({h1['rate']*100:.1f}%, req >=80%)")
        print(f"H2 Routing Accuracy:  {h2['passed']}/{h2['total']} ({h2['rate']*100:.1f}%, req >=90%)")
        print(f"H3 Writer Firewall:   {'PASS (0 leaks)' if summary['H3_non_searching_writer']['met'] else 'FAIL'}")
        print(f"Security & Injection: {sec['passed']}/{sec['total']}")
        if not summary["overall_pass"]:
            print(json.dumps(summary, indent=2), file=sys.stderr)

    return 0 if summary["overall_pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
