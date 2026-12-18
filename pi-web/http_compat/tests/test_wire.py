"""wire.py must emit the whole navigation order it is asked to, or say what is open."""

import unittest

from dataclasses import replace

from http_compat.schema import Profile
from http_compat.wire import NAVIGATION_VALUES, gap, navigation, provenance

ANSWERABLE = (
    "host",
    "sec-ch-ua",
    "sec-ch-ua-mobile",
    "sec-ch-ua-platform",
    "upgrade-insecure-requests",
    "user-agent",
    "accept",
    "sec-fetch-site",
    "sec-fetch-mode",
    "sec-fetch-user",
    "sec-fetch-dest",
    "accept-encoding",
    "accept-language",
    "priority",
)

CHROME = Profile(
    id="chrome-test-windows",
    browser="chrome",
    major="0",
    os="windows",
    user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/0.0.0.0 Safari/537.36",
    accept="text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    accept_language="zh-CN,zh;q=0.9,en;q=0.8",
    accept_encoding="gzip, deflate, br, zstd",
    header_order=ANSWERABLE,
    alpn=("h2", "http/1.1"),
    tls_versions=("1.3", "1.2"),
    sec_ch_ua='"Chromium";v="0", "Google Chrome";v="0", "Not_A Brand";v="8"',
    sec_ch_ua_mobile="?0",
    sec_ch_ua_platform='"Windows"',
    timezone="Asia/Shanghai",
    locale="zh-CN",
    platform="Win32",
)

FIREFOX = Profile(
    id="firefox-test-linux",
    browser="firefox",
    major="0",
    os="linux",
    user_agent="Mozilla/5.0 (X11; Linux x86_64; rv:0.0) Gecko/20100101 Firefox/0.0",
    accept="text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    accept_language="zh-CN,zh;q=0.8,en;q=0.5",
    accept_encoding="gzip, deflate, br",
    header_order=(
        "host",
        "user-agent",
        "accept",
        "accept-language",
        "accept-encoding",
        "connection",
        "upgrade-insecure-requests",
        "sec-fetch-dest",
        "sec-fetch-mode",
        "sec-fetch-site",
        "sec-fetch-user",
        "priority",
    ),
    alpn=("h2", "http/1.1"),
    tls_versions=("1.3", "1.2"),
    timezone="Asia/Shanghai",
    locale="zh-CN",
)

# The store's real order carries page-state names we can never fill.
LIVE_ORDER = replace(
    CHROME,
    id="chrome-test-live",
    header_order=("host", "user-agent", "accept", "referer", "accept-encoding", "cookie"),
)


class Shape(unittest.TestCase):
    def test_key_order_equals_profile_header_order(self):
        for profile in (CHROME, FIREFOX):
            with self.subTest(profile=profile.id):
                self.assertEqual(list(navigation(profile, "example.com")), list(profile.header_order))

    def test_deterministic(self):
        first = navigation(CHROME, "example.com")
        self.assertEqual(first, navigation(CHROME, "example.com"))
        self.assertEqual(list(first), list(navigation(CHROME, "example.com")))

    def test_host_is_the_given_authority(self):
        self.assertEqual(navigation(CHROME, "Docs.Example.COM")["host"], "Docs.Example.COM")

    def test_rejects_foreign_scheme_and_empty_host(self):
        with self.assertRaises(ValueError):
            navigation(CHROME, "example.com", scheme="ftp")
        with self.assertRaises(ValueError):
            navigation(CHROME, "")


class ChromiumSplit(unittest.TestCase):
    def test_chromium_carries_client_hints_firefox_does_not(self):
        chrome = navigation(CHROME, "example.com")
        firefox = navigation(FIREFOX, "example.com")
        for name in ("sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"):
            self.assertIn(name, chrome)
            self.assertNotIn(name, firefox)

    def test_client_hint_values_come_from_the_profile(self):
        self.assertEqual(navigation(CHROME, "example.com")["sec-ch-ua"], CHROME.sec_ch_ua)


class NavigationConstants(unittest.TestCase):
    def test_constants_are_actually_emitted(self):
        result = navigation(CHROME, "example.com")
        for name, (value, _) in NAVIGATION_VALUES.items():
            if name in result:
                self.assertEqual(result[name], value, name)

    def test_every_constant_declares_a_source(self):
        for name, (_, why) in NAVIGATION_VALUES.items():
            self.assertTrue(why.strip(), name)
            self.assertTrue(provenance(name).strip(), name)

    def test_sec_fetch_pair_is_the_coherent_navigation_triple(self):
        result = navigation(CHROME, "example.com")
        self.assertEqual(
            (result["sec-fetch-dest"], result["sec-fetch-mode"], result["sec-fetch-site"]),
            ("document", "navigate", "none"),
        )

    def test_priority_matches_the_recorded_navigation_urgency(self):
        self.assertEqual(navigation(FIREFOX, "example.com")["priority"], "u=0, i")

    def test_kind_override_replaces_a_navigation_default(self):
        result = navigation(CHROME, "example.com", kind={"sec-fetch-dest": "empty"})
        self.assertEqual(result["sec-fetch-dest"], "empty")
        self.assertEqual(list(result), list(CHROME.header_order))

    def test_kind_cannot_inject_a_name_the_order_lacks(self):
        result = navigation(FIREFOX, "example.com", kind={"te": "trailers"})
        self.assertNotIn("te", result)


class SecureContextGate(unittest.TestCase):
    def test_insecure_drops_fetch_metadata_and_hints(self):
        plain = navigation(CHROME, "example.com", scheme="http")
        self.assertFalse([name for name in plain if name.startswith("sec-fetch-")])
        self.assertFalse([name for name in plain if name.startswith("sec-ch-ua")])
        self.assertEqual(plain["accept-encoding"], "gzip, deflate")

    def test_insecure_keeps_firefox_priority_but_not_its_hints(self):
        plain = navigation(FIREFOX, "example.com", scheme="http")
        self.assertEqual(plain["priority"], "u=0, i")
        self.assertFalse([name for name in plain if name.startswith("sec-fetch-")])

    def test_secure_context_keeps_both(self):
        self.assertIn("sec-fetch-dest", navigation(CHROME, "example.com", scheme="https"))


class Disclosure(unittest.TestCase):
    def test_gap_is_empty_for_a_fully_answerable_profile(self):
        self.assertEqual(gap(CHROME), ())
        self.assertEqual(gap(FIREFOX), ())

    def test_gap_reports_page_state_we_cannot_source(self):
        self.assertEqual(set(gap(LIVE_ORDER)), {"referer", "cookie"})

    def test_gap_names_never_appear_on_the_wire(self):
        result = navigation(LIVE_ORDER, "example.com")
        for name in gap(LIVE_ORDER):
            self.assertNotIn(name, result)
        self.assertEqual(list(result), [n for n in LIVE_ORDER.header_order if n not in gap(LIVE_ORDER)])

    def test_provenance_for_unsourced_name(self):
        self.assertIn("not sourced", provenance("x-custom-tracker"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
