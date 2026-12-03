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
ROUTING_RULES_PATH = REPO_ROOT / "engine" / "src" / "routing-rules.json"
MD_LINK_URL_RE = re.compile(r"\[[^\]]*\]\((https?://(?:[^()\s]+|\([^()\s]*\))+)\)")
REF_LINK_DEF_RE = re.compile(r"^\[([^\]]+)\]:\s*(https?://\S+)", re.MULTILINE)
REF_LINK_URL_RE = re.compile(r"^\[[^\]]+\]:\s*(https?://\S+)", re.MULTILINE)
REF_LINK_USE_RE = re.compile(r"\[([^\]]+)\](?:\[([^\]]*)\])?(?!\()")
BARE_URL_RE = re.compile(r"https?://(?:[^\s)\]>\"'`]+|\([^\s)\]>\"'`]*\))+")
QUANT_CLAIM_RE = re.compile(
    r"(?:\$\d[\d,.]*(?:\s*[MBKmk])?|\b\d+(?:\.\d+)?%|\b\d{1,3}(?:,\d{3})+\b|\b(?:19|20)\d{2}\b|\bv\d+\.\d+(?:\.\d+)?\b)"
)
FACTUAL_ASSERTION_RE = re.compile(
    r"\b(?:acquired|announced|approved|are|authored|banned|became|becomes|built|charges|confirmed|cost|costs|created|"
    r"decreased|demonstrated|deprecated|disclosed|dominates|dropped|earned|employs|exceeds|failed|fell|filed|founded|"
    r"generated|grew|hit|holds|hosts|increased|integrated|is|launched|leads|maintains|mandated|mandates|offers|"
    r"operates|outperformed|outperforms|owns|powers|provides|published|raised|ranks|reached|reduced|released|remains|"
    r"reported|requires|retracted|rose|runs|scored|serves|shipped|ships|showed|shows|supports|uses|was|were|won)\b",
    re.IGNORECASE,
)
META_TRANSITION_RE = re.compile(
    r"^(?:see\s+(?:the\s+)?(?:table|section|details|below|above)|in\s+summary|next\s+steps|overview)\b",
    re.IGNORECASE,
)


def _load_routing_regexes() -> dict[str, Any]:
    raw = json.loads(ROUTING_RULES_PATH.read_text(encoding="utf-8"))
    return {
        "url": re.compile(raw["urlPattern"], re.IGNORECASE),
        "explicit_local": re.compile(raw["explicitLocalPattern"], re.IGNORECASE),
        "external_web": re.compile(raw["externalWebPattern"], re.IGNORECASE),
        "kb_signals": [re.compile(p, re.IGNORECASE) for p in raw["kbSignalsPatterns"]],
        "local_file_edit_file": re.compile(raw["localFileEditFilePattern"], re.IGNORECASE),
        "local_file_edit_verb": re.compile(raw["localFileEditVerbPattern"], re.IGNORECASE),
        "local_code_infra_fix": re.compile(raw["localCodeInfraFixPattern"], re.IGNORECASE),
        "local_system_monitoring": re.compile(raw["localSystemMonitoringPattern"], re.IGNORECASE),
        "local_system_monitoring_allow_web": re.compile(raw["localSystemMonitoringAllowWebPattern"], re.IGNORECASE),
        "local_direct_phrases": re.compile(raw["localDirectPhrasesPattern"], re.IGNORECASE),
        "local_override_external": re.compile(raw["localOverrideExternalPattern"], re.IGNORECASE),
        "social_dev_direct": re.compile(raw["socialDevListeningDirectPattern"], re.IGNORECASE),
        "social_dev_verb": re.compile(raw["socialDevListeningVerbPattern"], re.IGNORECASE),
        "social_dev_platform": re.compile(raw["socialDevListeningPlatformPattern"], re.IGNORECASE),
        "social_dev_exclude": re.compile(raw["socialDevListeningMonitorExcludePattern"], re.IGNORECASE),
        "monitor_signals": re.compile(raw["monitorSignalsPattern"], re.IGNORECASE),
        "scholar_signals": re.compile(raw["scholarSignalsPattern"], re.IGNORECASE),
        "market_intel_signals": re.compile(raw["marketIntelSignalsPattern"], re.IGNORECASE),
        "entity_prospect_signals": re.compile(raw["entityProspectSignalsPattern"], re.IGNORECASE),
        "social_platform": re.compile(raw["socialPlatformPattern"], re.IGNORECASE),
        "social_pulse": [re.compile(p, re.IGNORECASE) for p in raw["socialPulsePatterns"]],
        "social_sentiment_verbs": re.compile(raw["socialSentimentVerbsPattern"], re.IGNORECASE),
        "deep_signals": re.compile(raw["deepSignalsPattern"], re.IGNORECASE),
        "explicit_scrape": [re.compile(p, re.IGNORECASE) for p in raw["explicitScrapePatterns"]],
        "concrete_site_extraction": re.compile(raw["concreteSiteExtractionPattern"], re.IGNORECASE),
    }


_ROUTING_RX = _load_routing_regexes()


def read_skill_corpus(skill_name: str, root: Path = REPO_ROOT) -> str:
    skill_dir = root / "skills" / skill_name
    parts = [p.read_text(encoding="utf-8") for p in sorted(skill_dir.rglob("*.md"))]
    return "\n".join(parts)


def route_prompt_deterministic(prompt: str) -> str:
    """Deterministic router sharing exact rules with engine/src/routing-rules.json & preflight.ts."""
    q = prompt.lower()
    rx = _ROUTING_RX
    has_url = bool(rx["url"].search(q))
    explicit_local = bool(rx["explicit_local"].search(q))
    external_web = bool(rx["external_web"].search(q))
    kb_signals = any(p.search(q) for p in rx["kb_signals"])

    if explicit_local and not has_url and not external_web and not kb_signals:
        return "none"

    local_file_edit = bool(rx["local_file_edit_file"].search(q) and rx["local_file_edit_verb"].search(q))
    local_code_infra_fix = bool(rx["local_code_infra_fix"].search(q))
    local_system_monitoring = bool(
        rx["local_system_monitoring"].search(q) and not rx["local_system_monitoring_allow_web"].search(q)
    )

    local_only = (
        (
            bool(rx["local_direct_phrases"].search(q))
            or local_file_edit
            or local_code_infra_fix
            or local_system_monitoring
        )
        and not has_url
        and not kb_signals
        and not rx["local_override_external"].search(q)
    )
    if local_only:
        return "none"

    social_dev_listening = bool(
        rx["social_dev_direct"].search(q)
        or (
            rx["social_dev_verb"].search(q)
            and rx["social_dev_platform"].search(q)
            and not rx["social_dev_exclude"].search(q)
        )
    )

    monitor_signals = not social_dev_listening and bool(rx["monitor_signals"].search(q))
    if monitor_signals:
        return "web-monitor"

    if kb_signals:
        return "web-knowledge-builder"

    if rx["scholar_signals"].search(q):
        return "web-scholar-research"

    if rx["market_intel_signals"].search(q):
        return "web-market-intel"

    if rx["entity_prospect_signals"].search(q):
        return "web-entity-prospect"

    social_platforms_mentioned = len(rx["social_platform"].findall(q))
    social_pulse_signals = bool(
        social_dev_listening
        or any(p.search(q) for p in rx["social_pulse"])
        or (social_platforms_mentioned >= 2 and rx["social_sentiment_verbs"].search(q))
    )
    if social_pulse_signals:
        return "web-social-pulse"

    deep_signals = bool(rx["deep_signals"].search(q))
    explicit_scrape_task = any(p.search(q) for p in rx["explicit_scrape"])
    concrete_site_extraction = bool(rx["concrete_site_extraction"].search(q))

    if deep_signals and not concrete_site_extraction:
        return "web-deep-research"
    if explicit_scrape_task:
        return "web-scrape-extract"
    if deep_signals:
        return "web-deep-research"

    return "web-access"


def extract_urls(markdown: str) -> list[str]:
    """Extract URLs from Markdown links, reference links, and bare URLs."""
    urls: list[str] = []
    covered_spans: list[tuple[int, int]] = []
    for m in MD_LINK_URL_RE.finditer(markdown):
        urls.append(m.group(1).rstrip(".,;:"))
        covered_spans.append(m.span(1))

    for m in REF_LINK_URL_RE.finditer(markdown):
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
    """Enforce Non-Searching Writer firewall: 0 unretrieved URLs allowed + uncited quant/declarative claim check."""
    allowed = {u.rstrip(".,;:") for u in retrieved_urls}
    cited = extract_urls(report_markdown)
    unretrieved = [u for u in cited if u not in allowed]
    uncited_claim_lines: list[str] = []

    if check_uncited_claims:
        ref_defs: dict[str, str] = {}
        for m in REF_LINK_DEF_RE.finditer(report_markdown):
            ref_id = m.group(1).strip().lower()
            ref_url = m.group(2).rstrip(".,;:").strip()
            if ref_id and ref_url:
                ref_defs[ref_id] = ref_url

        in_gaps = False
        in_fence = False
        for raw_line in report_markdown.splitlines():
            line = raw_line.strip()
            if line.startswith(("```", "~~~")):
                in_fence = not in_fence
                continue
            if in_fence or not line:
                continue
            if line.startswith("#"):
                lower_h = line.lower()
                in_gaps = any(
                    tok in lower_h for tok in ("gaps", "unresolved", "haven't explored", "methodology", "scope")
                )
                continue
            if in_gaps:
                continue
            if re.match(r"^[-*_]{3,}$", line) or re.match(r"^\|(?:\s*:?-{3,}:?\s*\|)+$", line):
                continue

            if extract_urls(line):
                continue

            has_valid_ref_link = False
            for m in REF_LINK_USE_RE.finditer(line):
                ref_id = (m.group(2) if m.group(2) and m.group(2).strip() else m.group(1)).strip().lower()
                resolved = ref_defs.get(ref_id)
                if resolved and resolved in allowed:
                    has_valid_ref_link = True
                    break
            if has_valid_ref_link:
                continue

            lower = line.lower()
            has_non_fact_label = any(
                tag in lower for tag in ("[user-provided]", "[inference]", "[recommendation]", "[assumption]", "[gap]")
            )
            if has_non_fact_label:
                continue

            if "[sourced fact]" in lower:
                uncited_claim_lines.append(line)
                continue

            stripped = re.sub(r"^[-*+]\s+|^\d+\.\s+", "", line)
            stripped = re.sub(r"[*_`]", "", stripped).strip()
            words = [w for w in stripped.split() if w]
            if META_TRANSITION_RE.match(stripped):
                continue
            if QUANT_CLAIM_RE.search(line) or (len(words) >= 5 and FACTUAL_ASSERTION_RE.search(stripped)):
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


def run_behavior_eval(case: dict[str, Any], root: Path = REPO_ROOT) -> tuple[bool, list[str]]:
    """Run deterministic behavioral checks against the Node engine CLI/modules."""
    if shutil.which("node") is None:
        return False, ["node runtime missing: cannot execute behavior eval"]

    import tempfile

    behavior = case.get("behavior")
    reasons: list[str] = []
    with tempfile.TemporaryDirectory(prefix="ows-eval-") as tmpdir_str:
        tmp = Path(tmpdir_str)

        if behavior == "sharpen-query":
            rc, out, err = run_node_cli(["preflight", case["input"]], root)
            if rc != 0:
                return False, [f"preflight failed: {err}"]
            data = json.loads(out)
            sharpened = data.get("sharpenedQuery", "")
            for must in case.get("expect_contains", []):
                if must not in sharpened:
                    reasons.append(f"Expected '{must}' in sharpenedQuery '{sharpened}'")
            for banned in case.get("expect_not_contains", []):
                if banned in sharpened:
                    reasons.append(f"Expected '{banned}' stripped from sharpenedQuery '{sharpened}'")
            return len(reasons) == 0, reasons

        if behavior == "explain-routing-cap":
            rc, out, err = run_node_cli(["explain-routing", case["input"], "--tier0-only"], root)
            if rc != 0:
                return False, [f"explain-routing failed: {err}"]
            data = json.loads(out)
            eligible = data.get("eligibleOrder", [])
            if not eligible or eligible[0] != case["expect_first_provider"]:
                reasons.append(f"Expected first Tier-0 provider {case['expect_first_provider']}, got {eligible}")
            return len(reasons) == 0, reasons

        if behavior == "writer-audit-cli":
            report_path = tmp / "report.md"
            notes_dir = tmp / "notes"
            notes_dir.mkdir()
            (notes_dir / "note1.md").write_text("\n".join(case.get("retrieved_urls", [])), encoding="utf-8")
            report_path.write_text(case["report_markdown"], encoding="utf-8")
            rc, out, _err = run_node_cli(["audit-writer", str(report_path), "--notes-dir", str(notes_dir)], root)
            expect_valid = bool(case["expect_valid"])
            if (rc == 0) != expect_valid:
                reasons.append(f"audit-writer rc={rc}, expected valid={expect_valid}: {out}")
            return len(reasons) == 0, reasons

        if behavior == "csv-formula-and-dedup":
            in_csv = tmp / "in.csv"
            out_csv = tmp / "out.csv"
            in_csv.write_text(case["csv_input"], encoding="utf-8")
            rc, out, err = run_node_cli(
                ["csv-enrich", str(in_csv), "--out", str(out_csv), "--dedup-col", case["dedup_col"]],
                root,
            )
            if rc != 0:
                return False, [f"csv-enrich failed: {err}"]
            payload = json.loads(out)
            if payload.get("removedDuplicates") != case["expect_removed_duplicates"]:
                reasons.append(f"Expected removedDuplicates={case['expect_removed_duplicates']}, got {payload}")
            written = out_csv.read_text(encoding="utf-8")
            for must in case.get("expect_csv_contains", []):
                if must not in written:
                    reasons.append(f"Expected '{must}' in sanitized CSV:\n{written}")
            return len(reasons) == 0, reasons

        if behavior == "scholar-dedup-and-packet":
            rec_json = tmp / "records.json"
            out_json = tmp / "dedup.json"
            bib_file = tmp / "references.bib"
            rec_json.write_text(json.dumps(case["records"]), encoding="utf-8")
            rc, out, err = run_node_cli(
                ["scholar-dedup", str(rec_json), "--out", str(out_json), "--bib-out", str(bib_file)],
                root,
            )
            if rc != 0:
                return False, [f"scholar-dedup failed: {err}"]
            payload = json.loads(out)
            if payload.get("removedCount") != case["expect_removed_count"]:
                reasons.append(f"Expected removedCount={case['expect_removed_count']}, got {payload}")
            bib_text = bib_file.read_text(encoding="utf-8")
            for must in case.get("expect_bib_contains", []):
                if must not in bib_text:
                    reasons.append(f"Missing '{must}' in generated BibTeX")
            for banned in case.get("expect_bib_not_contains", []):
                if banned in bib_text:
                    reasons.append(f"Retracted or unexpected '{banned}' leaked into BibTeX")
            return len(reasons) == 0, reasons

        if behavior == "rag-chunk-corpus":
            docs_dir = tmp / "docs"
            out_kb = tmp / "kb"
            docs_dir.mkdir()
            (docs_dir / "guide.md").write_text(case["markdown_input"], encoding="utf-8")
            rc, out, err = run_node_cli(
                ["chunk-corpus", str(docs_dir), "--out-dir", str(out_kb), "--max-chars", str(case.get("max_chars", 500))],
                root,
            )
            if rc != 0:
                return False, [f"chunk-corpus failed: {err}"]
            chunks_text = (out_kb / "chunks.jsonl").read_text(encoding="utf-8")
            if not (out_kb / "manifest.json").is_file():
                reasons.append("Missing manifest.json")
            for must in case.get("expect_chunks_contains", []):
                if must not in chunks_text:
                    reasons.append(f"Missing '{must}' in chunks.jsonl")
            return len(reasons) == 0, reasons

        if behavior == "sec-cik-lookup":
            tickers_file = tmp / "company_tickers.json"
            tickers_file.write_text(json.dumps(case["tickers_fixture"]), encoding="utf-8")
            rc, out, err = run_node_cli(["sec-cik", case["ticker"], "--tickers-file", str(tickers_file)], root)
            if rc != 0:
                return False, [f"sec-cik failed: {err}"]
            payload = json.loads(out)
            if payload.get("paddedCik") != case["expect_padded_cik"]:
                reasons.append(f"Expected CIK {case['expect_padded_cik']}, got {payload}")
            return len(reasons) == 0, reasons

    return False, [f"Unknown behavior case: {behavior}"]


def run_live_tier0_probes(root: Path = REPO_ROOT) -> dict[str, Any]:
    """Optional --live mode probing keyless Tier-0 public endpoints & web-doctor --live."""
    if shutil.which("node") is None:
        return {"ran": False, "reason": "node not installed", "probes": []}

    probes: list[dict[str, Any]] = []
    rc, out, err = run_node_cli(["doctor", "--live", "--json"], root)
    doctor_ok = rc == 0
    doctor_summary = json.loads(out) if rc == 0 and out else {"error": err}

    for url in (
        "https://api.github.com/zen",
        "https://hn.algolia.com/api/v1/search?query=typescript&hitsPerPage=1",
        "https://en.wikipedia.org/wiki/Model_Context_Protocol",
        "https://pypi.org/project/httpx/",
    ):
        frc, fout, ferr = run_node_cli(["fetch", url, "--no-cache"], root)
        if fout:
            try:
                fjson = json.loads(fout)
                probes.append(
                    {
                        "url": url,
                        "ok": fjson.get("ok", False),
                        "sourceStatus": fjson.get("sourceStatus", "error"),
                        "finalUrl": fjson.get("finalUrl"),
                        "tier0EndpointUsed": fjson.get("tier0EndpointUsed"),
                    }
                )
            except json.JSONDecodeError:
                probes.append({"url": url, "ok": False, "sourceStatus": "error", "error": ferr or fout})
        else:
            probes.append({"url": url, "ok": frc == 0, "sourceStatus": "error", "error": ferr})

    return {
        "ran": True,
        "doctor_live_ok": doctor_ok,
        "doctor_live_probes": doctor_summary.get("liveProbes", []),
        "fetch_probes": probes,
    }


def evaluate_all(root: Path = REPO_ROOT, live: bool = False) -> dict[str, Any]:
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
        elif kind == "behavior":
            b_ok, b_reasons = run_behavior_eval(case, root)
            if not b_ok:
                ok = False
                reasons.extend(b_reasons)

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

    live_report = run_live_tier0_probes(root) if live else None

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
        **({"live_tier0_probes": live_report} if live_report is not None else {}),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run open-web-skills evals & tests.")
    parser.add_argument("--json", action="store_true", help="Print full JSON report.")
    parser.add_argument("--live", action="store_true", help="Run optional live Tier-0 endpoint probes.")
    args = parser.parse_args()

    summary = evaluate_all(REPO_ROOT, live=args.live)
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
        if "live_tier0_probes" in summary:
            lp = summary["live_tier0_probes"]
            ok_count = sum(1 for p in lp.get("fetch_probes", []) if p.get("ok"))
            total_count = len(lp.get("fetch_probes", []))
            print(f"Live Tier-0 Probes:   {ok_count}/{total_count} fetches OK")
        if not summary["overall_pass"]:
            print(json.dumps(summary, indent=2), file=sys.stderr)

    return 0 if summary["overall_pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
