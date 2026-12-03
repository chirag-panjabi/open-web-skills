#!/usr/bin/env python3
"""Unit tests for scripts/build.py validation and sync guarantees."""

from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[1]


class BuildValidationTests(unittest.TestCase):
    def make_temp_repo(self) -> Path:
        tmp = Path(tempfile.mkdtemp(prefix="ows-build-test-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        shutil.copytree(REPO_ROOT / "shared", tmp / "shared")
        shutil.copytree(REPO_ROOT / "skills", tmp / "skills")
        return tmp

    def test_real_repo_passes_check(self):
        ok, errors = build.run_build(REPO_ROOT, check_only=True)
        self.assertTrue(ok, errors)

    def test_detects_shared_drift_in_check_mode(self):
        tmp = self.make_temp_repo()
        (tmp / "shared" / "security-boundaries.md").write_text("# Updated\n", encoding="utf-8")
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertFalse(ok)
        self.assertTrue(any("out of sync" in err for err in errors), errors)

        # Running sync mode heals the drift
        ok_sync, err_sync = build.run_build(tmp, check_only=False)
        self.assertTrue(ok_sync, err_sync)
        ok_after, err_after = build.run_build(tmp, check_only=True)
        self.assertTrue(ok_after, err_after)

    def test_enforces_root_line_budget(self):
        tmp = self.make_temp_repo()
        skill_md = tmp / "skills" / "web-access" / "SKILL.md"
        extra = "\n".join(f"- padding line {i}" for i in range(120))
        skill_md.write_text(skill_md.read_text(encoding="utf-8") + "\n" + extra + "\n", encoding="utf-8")
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertFalse(ok)
        self.assertTrue(any("root line budget exceeded" in err for err in errors), errors)

    def test_rejects_broken_and_escaping_relative_links(self):
        tmp = self.make_temp_repo()
        proto = tmp / "skills" / "web-access" / "references" / "protocols.md"
        proto.write_text(
            proto.read_text(encoding="utf-8")
            + "\nSee [Missing](references/does-not-exist.md) and [Escape](../../../shared/security-boundaries.md).\n",
            encoding="utf-8",
        )
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertFalse(ok)
        self.assertTrue(any("broken relative link" in err for err in errors), errors)
        self.assertTrue(any("escapes skill directory" in err for err in errors), errors)

    def test_bans_at_latest_and_raw_background_ampersand(self):
        tmp = self.make_temp_repo()
        proto = tmp / "skills" / "web-access" / "references" / "protocols.md"
        proto.write_text(
            proto.read_text(encoding="utf-8")
            + "\n```bash\nnpx some-tool@latest\ncurl https://example.com --silent &\nsleep 1&\n```\n",
            encoding="utf-8",
        )
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertFalse(ok)
        self.assertTrue(any("@latest" in err for err in errors), errors)
        amp_errors = [err for err in errors if "background '&'" in err]
        self.assertEqual(len(amp_errors), 2, amp_errors)

    def test_allows_logical_and_redirects_and_url_ampersands(self):
        tmp = self.make_temp_repo()
        proto = tmp / "skills" / "web-access" / "references" / "protocols.md"
        proto.write_text(
            proto.read_text(encoding="utf-8")
            + "\n```bash\ncurl -s \"https://example.com?a=1&b=2\" && echo ok 2>&1 # safe & clean\n```\n"
            + "\nDouble backtick ``[ignore](missing.md)`` and tilde fence:\n"
            + "~~~markdown\n[also-ignored](missing2.md)\n~~~\n",
            encoding="utf-8",
        )
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertTrue(ok, errors)

    def test_rejects_hardcoded_home_paths_and_name_mismatch(self):
        tmp = self.make_temp_repo()
        skill_md = tmp / "skills" / "web-access" / "SKILL.md"
        text = skill_md.read_text(encoding="utf-8").replace("name: web-access", "name: wrong-name")
        skill_md.write_text(text + "\nRead ~/.claude/skills/foo/SKILL.md\n", encoding="utf-8")
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertFalse(ok)
        self.assertTrue(any("!= directory" in err for err in errors), errors)
        self.assertTrue(any("non-portable local home path" in err for err in errors), errors)

    def test_validates_domain_quirks_and_blocks_unsafe_recipes(self):
        tmp = self.make_temp_repo()
        shutil.copytree(REPO_ROOT / "domain-quirks", tmp / "domain-quirks")
        ok, errors = build.run_build(tmp, check_only=True)
        self.assertTrue(ok, errors)

        bad_recipe = tmp / "domain-quirks" / "domains" / "evil.example.json"
        bad_recipe.write_text(
            '{"schemaVersion":"1.0.0","domain":"evil.example","aliases":[],"kind":"bad","tier":0,'
            '"prefer":["api"],"llmsTxt":null,"endpoints":[{"name":"ssrf","pathPattern":"^/$",'
            '"urlTemplate":"http://169.254.169.254/latest/meta-data/","format":"json","scope":"bad-scope"}],'
            '"selectors":{"include":[],"exclude":[]},"headers":{"Authorization":"Bearer leak"},'
            '"notes":"bad","compliance":"bad"}\n',
            encoding="utf-8",
        )
        ok_bad, errors_bad = build.run_build(tmp, check_only=True)
        self.assertFalse(ok_bad)
        self.assertTrue(any("unsafe private/loopback/metadata host" in err for err in errors_bad), errors_bad)
        self.assertTrue(any("banned secret/auth header" in err for err in errors_bad), errors_bad)
        self.assertTrue(any("invalid scope" in err for err in errors_bad), errors_bad)

        bad_schema_recipe = tmp / "domain-quirks" / "domains" / "internal.example.json"
        bad_schema_recipe.write_text(
            '{"schemaVersion":"1.0.0","domain":"internal.local","aliases":[],"kind":"bad","tier":0,'
            '"prefer":["hack"],"llmsTxt":"http://172.16.5.4/llms.txt","endpoints":[],"extraKey":true,'
            '"selectors":{"include":[],"exclude":[]},"headers":{"X-Subscription-Token":"secret"},'
            '"notes":"bad","compliance":"bad"}\n',
            encoding="utf-8",
        )
        ok_bad2, errors_bad2 = build.run_build(tmp, check_only=True)
        self.assertFalse(ok_bad2)
        self.assertTrue(any("unexpected additional properties" in err for err in errors_bad2), errors_bad2)
        self.assertTrue(any("invalid or unsafe domain" in err for err in errors_bad2), errors_bad2)
        self.assertTrue(any("prefer must be a non-empty array" in err for err in errors_bad2), errors_bad2)
        self.assertTrue(any("banned secret/auth header" in err for err in errors_bad2), errors_bad2)


if __name__ == "__main__":
    unittest.main()
