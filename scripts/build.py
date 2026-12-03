#!/usr/bin/env python3
"""Compile shared/ partials into standalone skills/ packages and validate repo invariants.

Usage:
  python3 scripts/build.py          # Sync shared/ into skills/ and run all validations
  python3 scripts/build.py --check  # Verify zero drift + all validations (CI mode)
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

DEFAULT_ROOT = Path(__file__).resolve().parents[1]
MAX_ROOT_LINES = 150
SHARED_REFERENCE_FILES = (
    "security-boundaries.md",
    "citation-evidence-contract.md",
    "source-status-taxonomy.md",
    "capability-ladder.md",
)

BEGIN_MARKER_RE = re.compile(r"<!--\s*BEGIN SHARED:\s*([a-z0-9-]+)\s*-->")
END_MARKER_RE = re.compile(r"<!--\s*END SHARED:\s*([a-z0-9-]+)\s*-->")
AT_LATEST_RE = re.compile(r"@latest(?![A-Za-z0-9_-])", re.IGNORECASE)
HARDCODED_PATH_RE = re.compile(r"(?:~/\.(?:claude|agents|codex)/|/Users/[A-Za-z0-9._-]+/)")
SHELL_TRUE_RE = re.compile(r"\bshell\s*:\s*true\b")
QUIRK_UNSAFE_HOST_RE = re.compile(
    r"https?://(?:"
    r"localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|"
    r"172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|"
    r"100\.100\.100\.200|metadata\.google\.internal|metadata\.goog|"
    r"[^/\"']+\.(?:local|internal)(?:[:/]|$)|"
    r"\[::1\]|\[::ffff:|\[fc00:|\[fd00:|\[fe80:"
    r")",
    re.IGNORECASE,
)
QUIRK_UNSAFE_DOMAIN_RE = re.compile(
    r"^(?:localhost|localhost\.localdomain|metadata\.google\.internal|metadata\.goog|.*\.(?:local|internal))$",
    re.IGNORECASE,
)
QUIRK_REQUIRED_FIELDS = (
    "schemaVersion",
    "domain",
    "aliases",
    "kind",
    "tier",
    "prefer",
    "llmsTxt",
    "endpoints",
    "selectors",
    "headers",
    "notes",
    "compliance",
)
QUIRK_ALLOWED_FORMATS = {"json", "markdown", "xml", "text", "rss", "atom", "html"}
QUIRK_ALLOWED_SCOPES = {"resource", "site-index"}
QUIRK_ALLOWED_PREFER = {"llms-txt", "api", "rss", "md-mirror", "json-ld", "selector", "cli"}
QUIRK_BANNED_HEADERS = {
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-subscription-token",
    "x-auth-token",
}
QUIRK_SECRET_VAL_RE = re.compile(
    r"(?:Bearer\s+\S+|\b(?:tvly|fc|sk|ghp|gho|ghs|github_pat|xai|exa|bsky|AIza)[-_]?[A-Za-z0-9_-]{8,})",
    re.IGNORECASE,
)
MD_LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
FENCED_BLOCK_RE = re.compile(r"^(`{3,}|~{3,})([^\n]*)$")
SHELL_LANGS = {"", "bash", "sh", "zsh", "shell"}

URL_RE = re.compile(r"https?://[^\s\"'`)]+")
QUOTED_STR_RE = re.compile(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'')
INLINE_CODE_RE = re.compile(r"(`+)(?:(?!\1).)*?\1")

# Match raw shell background '&' traps in shell code blocks while permitting '&&', '>&', '<&', '|&', '2>&1', '&>', URLs, and quoted strings.
RAW_BG_AMP_RE = re.compile(r"(?<![&<>|\\])&(?![&>=])(?:\s*$|\s*;|\s+[A-Za-z0-9_./-])")
INLINE_SHELL_BG_RE = re.compile(
    r"(?:^|[;|]\s*)(?:nohup|bash|sh|zsh|curl|wget|node|python3?|npx|firecrawl|tvly|agent-browser|[a-z0-9._-]+\s+--[a-z0-9-]+)\b[^`]*\s&(?:\s|$|;)"
)


def expected_shared_doc(shared_dir: Path, filename: str) -> str:
    body = (shared_dir / filename).read_text(encoding="utf-8").rstrip() + "\n"
    banner = (
        f"<!-- GENERATED FROM shared/{filename} — DO NOT EDIT DIRECTLY. "
        f"Run: python3 scripts/build.py -->\n\n"
    )
    return banner + body


def compile_skill_md(skill_md_text: str, shared_dir: Path) -> str:
    lines = skill_md_text.splitlines(keepends=True)
    out: list[str] = []
    i = 0
    found_core = False
    while i < len(lines):
        line = lines[i]
        m_begin = BEGIN_MARKER_RE.search(line)
        if not m_begin:
            out.append(line)
            i += 1
            continue

        partial_name = m_begin.group(1)
        partial_path = shared_dir / f"{partial_name}.md"
        if not partial_path.exists():
            raise ValueError(f"Unknown shared partial referenced in marker: {partial_name}")
        if partial_name == "core-invariants":
            found_core = True

        out.append(line)
        i += 1
        while i < len(lines) and not END_MARKER_RE.search(lines[i]):
            i += 1
        if i >= len(lines):
            raise ValueError(f"Unclosed <!-- BEGIN SHARED: {partial_name} --> marker")

        partial_content = partial_path.read_text(encoding="utf-8").strip()
        out.append(partial_content + "\n")
        out.append(lines[i])
        i += 1

    if not found_core:
        raise ValueError("Missing <!-- BEGIN SHARED: core-invariants --> marker block")

    return "".join(out)


def parse_frontmatter(text: str) -> dict[str, str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("SKILL.md must start with YAML frontmatter '---'")
    end_idx = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            end_idx = idx
            break
    if end_idx is None:
        raise ValueError("SKILL.md YAML frontmatter missing closing '---'")

    data: dict[str, str] = {}
    for line in lines[1:end_idx]:
        if not line.strip() or line.lstrip().startswith("#") or line.startswith((" ", "\t")):
            continue
        if ":" in line:
            key, val = line.split(":", 1)
            data[key.strip()] = val.strip().strip('"').strip("'")
    return data


def strip_inline_code(line: str) -> str:
    return INLINE_CODE_RE.sub("", line)


def check_markdown_links(md_path: Path, scope_root: Path, errors: list[str]) -> None:
    text = md_path.read_text(encoding="utf-8")
    in_fence = False
    fence_char = ""
    fence_len = 0
    for lineno, raw_line in enumerate(text.splitlines(), 1):
        m_fence = FENCED_BLOCK_RE.match(raw_line.strip())
        if m_fence:
            marker = m_fence.group(1)
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                continue
            elif marker[0] == fence_char and len(marker) >= fence_len and not m_fence.group(2).strip():
                in_fence = False
                fence_char = ""
                fence_len = 0
                continue
        if in_fence:
            continue
        cleaned = strip_inline_code(raw_line)
        for match in MD_LINK_RE.finditer(cleaned):
            target = match.group(1)
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            rel_target = target.split("#", 1)[0].split("?", 1)[0]
            if not rel_target:
                continue
            resolved = (md_path.parent / rel_target).resolve()
            try:
                resolved.relative_to(scope_root.resolve())
            except ValueError:
                errors.append(
                    f"{md_path}:L{lineno}: relative link escapes skill directory '{scope_root.name}': {target}"
                )
                continue
            if not resolved.exists():
                errors.append(f"{md_path}:L{lineno}: broken relative link: {target}")


def check_banned_patterns(path: Path, check_shell_amp: bool, check_hardcoded_paths: bool, errors: list[str]) -> None:
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_lang = ""
    for lineno, line in enumerate(lines, 1):
        if AT_LATEST_RE.search(line):
            errors.append(f"{path}:L{lineno}: banned unpinned '@latest' reference")
        if check_hardcoded_paths and HARDCODED_PATH_RE.search(line):
            errors.append(f"{path}:L{lineno}: non-portable local home path found")

        if path.suffix == ".md":
            m_fence = FENCED_BLOCK_RE.match(line.strip())
            if m_fence:
                marker = m_fence.group(1)
                info = m_fence.group(2).strip().split()
                if not in_fence:
                    in_fence = True
                    fence_char = marker[0]
                    fence_len = len(marker)
                    fence_lang = info[0].lower() if info else ""
                    continue
                elif marker[0] == fence_char and len(marker) >= fence_len and not info:
                    in_fence = False
                    fence_char = ""
                    fence_len = 0
                    fence_lang = ""
                    continue
            if check_shell_amp and in_fence and fence_lang in SHELL_LANGS:
                sanitized = QUOTED_STR_RE.sub("", URL_RE.sub("", line))
                sanitized = re.sub(r"(?:^|\s)#.*$", "", sanitized)
                if RAW_BG_AMP_RE.search(sanitized):
                    errors.append(f"{path}:L{lineno}: banned raw shell background '&' trap: {line.strip()}")
            elif check_shell_amp and not in_fence:
                for code_span in re.findall(r"`([^`]+)`", line):
                    span_no_urls = QUOTED_STR_RE.sub("", URL_RE.sub("", code_span))
                    if INLINE_SHELL_BG_RE.search(span_no_urls):
                        errors.append(f"{path}:L{lineno}: banned raw shell background '&' in inline code: {code_span}")


def check_domain_quirks(quirks_dir: Path, errors: list[str]) -> None:
    readme_md = quirks_dir / "README.md"
    if readme_md.is_file():
        check_markdown_links(readme_md, quirks_dir, errors)
        check_banned_patterns(readme_md, check_shell_amp=True, check_hardcoded_paths=True, errors=errors)

    schema_path = quirks_dir / "registry.schema.json"
    if schema_path.is_file():
        try:
            json.loads(schema_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"{schema_path}: invalid JSON schema: {exc}")

    domains_dir = quirks_dir / "domains"
    if not domains_dir.is_dir():
        return

    for recipe_path in sorted(domains_dir.glob("*.json")):
        check_banned_patterns(recipe_path, check_shell_amp=False, check_hardcoded_paths=True, errors=errors)
        raw_text = recipe_path.read_text(encoding="utf-8")
        if QUIRK_UNSAFE_HOST_RE.search(raw_text):
            errors.append(f"{recipe_path}: domain quirk references unsafe private/loopback/metadata host")
        try:
            data = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            errors.append(f"{recipe_path}: invalid JSON: {exc}")
            continue
        if not isinstance(data, dict):
            errors.append(f"{recipe_path}: recipe must be a JSON object")
            continue
        for field in QUIRK_REQUIRED_FIELDS:
            if field not in data:
                errors.append(f"{recipe_path}: missing required field '{field}'")
        extra_keys = sorted(set(data.keys()) - set(QUIRK_REQUIRED_FIELDS))
        if extra_keys:
            errors.append(f"{recipe_path}: unexpected additional properties {extra_keys}")
        if data.get("schemaVersion") != "1.0.0":
            errors.append(f"{recipe_path}: schemaVersion must be '1.0.0'")
        domain_val = data.get("domain")
        if not isinstance(domain_val, str) or len(domain_val) < 3 or QUIRK_UNSAFE_DOMAIN_RE.match(domain_val):
            errors.append(f"{recipe_path}: invalid or unsafe domain '{domain_val}'")
        aliases_val = data.get("aliases")
        if not isinstance(aliases_val, list) or any(
            not isinstance(a, str) or len(a) < 3 or QUIRK_UNSAFE_DOMAIN_RE.match(a) for a in aliases_val
        ):
            errors.append(f"{recipe_path}: aliases must be an array of safe hostnames")
        if data.get("tier") not in (0, 1, 2):
            errors.append(f"{recipe_path}: tier must be 0, 1, or 2")
        prefer_val = data.get("prefer")
        if (
            not isinstance(prefer_val, list)
            or len(prefer_val) < 1
            or any(p not in QUIRK_ALLOWED_PREFER for p in prefer_val)
        ):
            errors.append(f"{recipe_path}: prefer must be a non-empty array from {sorted(QUIRK_ALLOWED_PREFER)}")
        llms_txt = data.get("llmsTxt")
        if llms_txt is not None and (not isinstance(llms_txt, str) or not llms_txt.startswith(("https://", "http://"))):
            errors.append(f"{recipe_path}: llmsTxt must be null or an http(s) URL")
        endpoints = data.get("endpoints")
        if isinstance(endpoints, list):
            allowed_ep_keys = {"name", "pathPattern", "urlTemplate", "format", "scope"}
            for idx, ep in enumerate(endpoints):
                if not isinstance(ep, dict):
                    errors.append(f"{recipe_path}: endpoint[{idx}] must be an object")
                    continue
                extra_ep = sorted(set(ep.keys()) - allowed_ep_keys)
                if extra_ep:
                    errors.append(f"{recipe_path}: endpoint[{idx}] unexpected fields {extra_ep}")
                for req in ("name", "pathPattern", "urlTemplate", "format", "scope"):
                    if not ep.get(req):
                        errors.append(f"{recipe_path}: endpoint[{idx}] missing '{req}'")
                tmpl = ep.get("urlTemplate", "")
                if isinstance(tmpl, str) and not tmpl.startswith(("https://", "http://")):
                    errors.append(f"{recipe_path}: endpoint[{idx}] urlTemplate must start with http(s)://")
                fmt = ep.get("format")
                if fmt not in QUIRK_ALLOWED_FORMATS:
                    errors.append(f"{recipe_path}: endpoint[{idx}] invalid format '{fmt}'")
                scope = ep.get("scope")
                if scope not in QUIRK_ALLOWED_SCOPES:
                    errors.append(f"{recipe_path}: endpoint[{idx}] invalid scope '{scope}'")
        else:
            errors.append(f"{recipe_path}: endpoints must be an array")
        selectors = data.get("selectors")
        if (
            not isinstance(selectors, dict)
            or set(selectors.keys()) != {"include", "exclude"}
            or not isinstance(selectors.get("include"), list)
            or not isinstance(selectors.get("exclude"), list)
            or any(not isinstance(s, str) for s in selectors["include"] + selectors["exclude"])
        ):
            errors.append(f"{recipe_path}: selectors must be {{include: string[], exclude: string[]}}")
        headers = data.get("headers")
        if isinstance(headers, dict):
            for hk, hv in headers.items():
                if hk.lower() in QUIRK_BANNED_HEADERS:
                    errors.append(f"{recipe_path}: banned secret/auth header '{hk}' in recipe")
                if not isinstance(hv, str) or QUIRK_SECRET_VAL_RE.search(hv):
                    errors.append(f"{recipe_path}: invalid or secret-bearing header value for '{hk}'")
        else:
            errors.append(f"{recipe_path}: headers must be an object")


def run_build(root: Path, check_only: bool = False, max_root_lines: int = MAX_ROOT_LINES) -> tuple[bool, list[str]]:
    errors: list[str] = []
    shared_dir = root / "shared"
    skills_dir = root / "skills"

    if not shared_dir.is_dir():
        return False, [f"Missing shared directory: {shared_dir}"]
    if not skills_dir.is_dir():
        return False, [f"Missing skills directory: {skills_dir}"]

    for filename in ("core-invariants.md", *SHARED_REFERENCE_FILES):
        if not (shared_dir / filename).is_file():
            errors.append(f"Missing required shared partial: shared/{filename}")
    if errors:
        return False, errors

    skill_dirs = sorted(p for p in skills_dir.iterdir() if p.is_dir())
    if not skill_dirs:
        return False, ["No skill directories found under skills/"]

    for skill_dir in skill_dirs:
        skill_md = skill_dir / "SKILL.md"
        if not skill_md.is_file():
            errors.append(f"Missing SKILL.md in {skill_dir}")
            continue

        # 1. Sync / verify core-invariants in SKILL.md
        original_md = skill_md.read_text(encoding="utf-8")
        try:
            compiled_md = compile_skill_md(original_md, shared_dir)
        except ValueError as exc:
            errors.append(f"{skill_md}: {exc}")
            compiled_md = original_md

        if compiled_md != original_md:
            if check_only:
                errors.append(f"{skill_md}: out of sync with shared/core-invariants.md (run python3 scripts/build.py)")
            else:
                skill_md.write_text(compiled_md, encoding="utf-8")

        # 2. Sync / verify references/shared/*.md
        target_shared_dir = skill_dir / "references" / "shared"
        if not check_only:
            target_shared_dir.mkdir(parents=True, exist_ok=True)

        expected_files = set(SHARED_REFERENCE_FILES)
        if target_shared_dir.is_dir():
            actual_files = {p.name for p in target_shared_dir.iterdir() if p.is_file()}
            for extra in sorted(actual_files - expected_files):
                if check_only:
                    errors.append(f"{target_shared_dir / extra}: unexpected stale file in references/shared/")
                else:
                    (target_shared_dir / extra).unlink()

        for filename in SHARED_REFERENCE_FILES:
            expected_text = expected_shared_doc(shared_dir, filename)
            dest = target_shared_dir / filename
            if not dest.is_file() or dest.read_text(encoding="utf-8") != expected_text:
                if check_only:
                    errors.append(f"{dest}: missing or out of sync with shared/{filename}")
                else:
                    dest.write_text(expected_text, encoding="utf-8")

        # 3. Validate frontmatter & root line budget
        current_md = skill_md.read_text(encoding="utf-8")
        line_count = len(current_md.splitlines())
        if line_count > max_root_lines:
            errors.append(f"{skill_md}: root line budget exceeded ({line_count} > {max_root_lines} lines)")

        try:
            fm = parse_frontmatter(current_md)
            for req in ("name", "description", "license"):
                if not fm.get(req):
                    errors.append(f"{skill_md}: frontmatter missing required field '{req}'")
            if fm.get("name") and fm["name"] != skill_dir.name:
                errors.append(f"{skill_md}: frontmatter name '{fm['name']}' != directory '{skill_dir.name}'")
        except ValueError as exc:
            errors.append(f"{skill_md}: {exc}")

        # 4. Validate all markdown links and banned patterns inside this skill
        for md_file in sorted(skill_dir.rglob("*.md")):
            check_markdown_links(md_file, skill_dir, errors)
            check_banned_patterns(md_file, check_shell_amp=True, check_hardcoded_paths=True, errors=errors)

    # 5. Validate shared/, README.md, and optional engine/ for links and banned patterns
    for md_file in sorted(shared_dir.rglob("*.md")):
        check_markdown_links(md_file, shared_dir, errors)
        check_banned_patterns(md_file, check_shell_amp=True, check_hardcoded_paths=True, errors=errors)

    for doc_name in ("README.md", "brainstorming-report.md", "web-research-skills.md"):
        doc_md = root / doc_name
        if doc_md.is_file():
            check_markdown_links(doc_md, root, errors)
            if doc_name == "README.md":
                check_banned_patterns(doc_md, check_shell_amp=True, check_hardcoded_paths=False, errors=errors)

    engine_dir = root / "engine"
    if engine_dir.is_dir():
        for ext in ("*.ts", "*.mjs", "*.json"):
            for src_file in sorted(engine_dir.rglob(ext)):
                if "node_modules" in src_file.parts:
                    continue
                check_banned_patterns(src_file, check_shell_amp=False, check_hardcoded_paths=True, errors=errors)
                if src_file.suffix in (".ts", ".mjs") and SHELL_TRUE_RE.search(src_file.read_text(encoding="utf-8")):
                    errors.append(f"{src_file}: banned 'shell: true' subprocess option")

    quirks_dir = root / "domain-quirks"
    if quirks_dir.is_dir():
        check_domain_quirks(quirks_dir, errors)

    for dir_path in (root / ".github" / "workflows", root / "examples"):
        if dir_path.is_dir():
            for wf in sorted(dir_path.glob("*.yml")) + sorted(dir_path.glob("*.yaml")):
                check_banned_patterns(wf, check_shell_amp=False, check_hardcoded_paths=True, errors=errors)

    return len(errors) == 0, errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Build & validate open-web-skills packages.")
    parser.add_argument("--check", action="store_true", help="Fail if any generated file is stale or invalid.")
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT, help="Repository root path.")
    parser.add_argument("--max-root-lines", type=int, default=MAX_ROOT_LINES, help="Max lines allowed in SKILL.md.")
    args = parser.parse_args()

    ok, errors = run_build(args.root, check_only=args.check, max_root_lines=args.max_root_lines)
    if not ok:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    mode = "check" if args.check else "sync"
    print(f"open-web-skills build ({mode}): OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
