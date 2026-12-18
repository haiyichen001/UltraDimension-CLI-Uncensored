"""store.py must compose profiles from evidence and never invent missing input."""

import json
import tempfile
import unittest
from pathlib import Path

from http_compat.schema import load_profiles
from http_compat.store import assemble, pending_sources, report, write_store


CHROME_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
FIREFOX_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0"


def _order_dump() -> dict:
    return {
        "browsers": {
            "chrome": {"http11": ["host", "connection", "user-agent", "accept",
                                   "accept-language", "accept-encoding"]},
            "firefox": {"http11": ["host", "user-agent", "accept",
                                   "accept-language", "accept-encoding"]},
        }
    }


def _chrome_record(**overrides) -> dict:
    record = {
        "browser": "chrome",
        "major": "120",
        "os": "windows",
        "user_agent": CHROME_UA,
        "accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "accept_language": "zh-CN,zh;q=0.9",
        "accept_encoding": "gzip, deflate, br, zstd",
        "alpn": ["h2", "http/1.1"],
        "tls_versions": ["1.3", "1.2"],
        "sec_ch_ua": '"Chromium";v="120", "Google Chrome";v="120"',
        "sec_ch_ua_mobile": "?0",
        "sec_ch_ua_platform": '"Windows"',
        "source": "example release notes",
        "confidence": "verified",
    }
    record.update(overrides)
    return record


class DumpDir(unittest.TestCase):
    """A scratch research dump, so tests do not depend on what landed yet."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        (self.dir / "header-order.json").write_text(
            json.dumps(_order_dump()), encoding="utf-8"
        )
        self.addCleanup(self._tmp.cleanup)

    def ua(self, name: str, records: list[dict]) -> None:
        (self.dir / name).write_text(
            json.dumps({"profiles": records}, ensure_ascii=False), encoding="utf-8"
        )


class ExistingDump(DumpDir):
    def test_incomplete_input_does_not_invent_missing_fields(self):
        self.ua("chrome.json", [_chrome_record(accept="")])
        self.assertEqual(assemble(self.dir), ())

    def test_no_ua_source_emits_nothing(self):
        # line order alone must not synthesise a user agent
        self.assertEqual(assemble(self.dir), ())

    def test_missing_line_order_is_fatal(self):
        empty = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: empty.rmdir())
        with self.assertRaises(FileNotFoundError):
            assemble(empty)


class Emission(DumpDir):
    def test_complete_record_becomes_validated_profile(self):
        self.ua("chrome.json", [_chrome_record()])
        profiles = assemble(self.dir)
        self.assertEqual(len(profiles), 1)
        profile = profiles[0]
        self.assertEqual(profile.id, "chrome-120-windows")
        self.assertEqual(profile.header_order[0], "host")
        self.assertEqual(profile.user_agent, CHROME_UA)
        profile.validate()

    def test_incomplete_record_is_dropped_not_patched(self):
        self.ua("chrome.json", [_chrome_record(accept=""), _chrome_record()])
        profiles = assemble(self.dir)
        self.assertEqual(len(profiles), 1, "a record lacking accept must not ship")

    def test_record_without_major_is_dropped(self):
        self.ua("chrome.json", [_chrome_record(major="")])
        self.assertEqual(assemble(self.dir), ())

    def test_firefox_never_carries_client_hints(self):
        (self.dir / "header-order.json").write_text(
            json.dumps({"browsers": {"firefox": _order_dump()["browsers"]["firefox"]}}),
            encoding="utf-8",
        )
        self.ua(
            "firefox.json",
            [
                {
                    "browser": "firefox",
                    "major": "121",
                    "os": "windows",
                    "user_agent": FIREFOX_UA,
                    "accept": "text/html,*/*;q=0.8",
                    "accept_language": "zh-CN",
                    "accept_encoding": "gzip, deflate, br",
                    "alpn": ["h2", "http/1.1"],
                    "tls_versions": ["1.3", "1.2"],
                    "sec_ch_ua": '"Firefox";v="121"',
                    "confidence": "verified",
                }
            ],
        )
        profiles = assemble(self.dir)
        self.assertEqual(len(profiles), 1)
        self.assertEqual(profiles[0].sec_ch_ua, "", "client hints are Chromium-only")

    def test_edge_without_brand_string_is_dropped(self):
        (self.dir / "header-order.json").write_text(
            json.dumps({"browsers": {"edge": {"http11": ["host", "user-agent", "accept",
                                                          "accept-language",
                                                          "accept-encoding"]}}}),
            encoding="utf-8",
        )
        self.ua(
            "safari-edge.json",
            [{"browser": "edge", "major": "120", "os": "windows",
              "user_agent": "x Edg/120.0.0.0", "accept": "a", "accept_language": "z",
              "accept_encoding": "e", "alpn": ["h2"], "tls_versions": ["1.3"]}],
        )
        self.assertEqual(assemble(self.dir), ())

    def test_incomplete_hints_are_skipped(self):
        self.ua("chrome.json", [_chrome_record(sec_ch_ua_platform="")])
        self.assertEqual(assemble(self.dir), ())

    def test_os_derived_from_user_agent_when_absent(self):
        self.ua("chrome.json", [_chrome_record(os="", user_agent=FIREFOX_UA)])
        profiles = assemble(self.dir)
        self.assertEqual(profiles[0].os, "windows")

    def test_specific_os_wins_over_embedded_desktop_tokens(self):
        self.ua("chrome.json", [_chrome_record(os="", user_agent="Linux Android")])
        self.assertEqual(assemble(self.dir)[0].os, "android")

    def test_duplicates_collapse(self):
        self.ua("chrome.json", [_chrome_record(), _chrome_record()])
        self.assertEqual(len(assemble(self.dir)), 1)


class Evidence(DumpDir):
    def setUp(self):
        super().setUp()
        self.ua("chrome.json", [_chrome_record()])
        self.profiles = assemble(self.dir)

    def test_report_states_all_three_classes(self):
        summary = report(self.profiles)
        fields = summary["entries"]["chrome-120-windows"]["fields"]
        self.assertEqual(fields["user_agent"], "verified")
        self.assertEqual(fields["cipher_order"], "missing")
        self.assertEqual(fields["header_order"], "verified")
        counts = summary["entries"]["chrome-120-windows"]["counts"]
        self.assertEqual(set(counts), {"verified", "inferred", "missing"})
        self.assertGreater(counts["missing"], 0, "unasserted fields must stay visible")

    def test_unrated_source_reports_inferred(self):
        self.ua("chrome.json", [_chrome_record(confidence="inferred")])
        summary = report(assemble(self.dir))
        self.assertEqual(
            summary["entries"]["chrome-120-windows"]["fields"]["user_agent"], "inferred"
        )

    def test_pending_sources_names_the_gap(self):
        pending = pending_sources(self.dir)
        self.assertIn("chrome.json", pending["ua_sources_present"])
        self.assertIn("firefox.json", pending["ua_sources_absent"])


class RoundTrip(DumpDir):
    def test_store_reload_preserves_structured_provenance(self):
        self.ua("chrome.json", [_chrome_record()])
        profiles = assemble(self.dir)
        target = self.dir / "profiles.json"
        written = write_store(profiles, target)
        payload = json.loads(written.read_text(encoding="utf-8"))
        self.assertIn("_provenance", payload["profiles"][0], "evidence must stay on disk")
        reloaded = load_profiles(written)
        self.assertEqual(len(reloaded), 1)
        self.assertEqual(reloaded[0].provenance["provenance"], payload["profiles"][0]["_provenance"])
        self.assertEqual(reloaded[0].id, profiles[0].id)
        self.assertEqual(reloaded[0].user_agent, profiles[0].user_agent)

    def test_empty_store_write_is_readable(self):
        target = self.dir / "empty.json"
        write_store((), target)
        self.assertEqual(json.loads(target.read_text(encoding="utf-8"))["profiles"], [])


if __name__ == "__main__":
    unittest.main(verbosity=1)
