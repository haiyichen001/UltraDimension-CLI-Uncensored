"""headers.py must emit profile-ordered, self-coherent outbound headers."""

import unittest

from http_compat.headers import UNEMITTED, as_sorted, for_origin
from http_compat.schema import build

CHROME = build({
    "id": "chrome-131-windows",
    "browser": "chrome",
    "major": "131",
    "os": "windows",
    "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8",
    "accept_language": "zh-CN,zh;q=0.9,en;q=0.8",
    "accept_encoding": "gzip, deflate, br, zstd",
    "header_order": [
        "host", "user-agent", "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform",
        "accept", "accept-language", "sec-fetch-dest", "sec-fetch-mode", "accept-encoding",
    ],
    "alpn": ["h2", "http/1.1"],
    "tls_versions": ["1.3", "1.2"],
    "sec_ch_ua": '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
    "sec_ch_ua_mobile": "?0",
    "sec_ch_ua_platform": '"Windows"',
})

FIREFOX = build({
    "id": "firefox-133-windows",
    "browser": "firefox",
    "major": "133",
    "os": "windows",
    "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept_language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
    "accept_encoding": "gzip, deflate, br",
    "header_order": ["host", "user-agent", "accept", "accept-language", "accept-encoding",
                     "sec-fetch-dest"],
    "alpn": ["h2", "http/1.1"],
    "tls_versions": ["1.3", "1.2"],
})

LEAKING = ("cookie", "authorization", "referer", "origin", "x-requested-with")


class TestForOrigin(unittest.TestCase):
    def test_chromium_carries_client_hints(self):
        headers = for_origin(CHROME, "example.com", "/index.html")
        for name in ("sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"):
            self.assertIn(name, headers)
        self.assertEqual(headers["sec-ch-ua"], CHROME.sec_ch_ua)

    def test_firefox_omits_client_hints(self):
        headers = for_origin(FIREFOX, "example.com", "/")
        self.assertFalse([name for name in headers if name.startswith("sec-ch-")])

    def test_key_order_equals_profile_order_minus_skips(self):
        for profile in (CHROME, FIREFOX):
            with self.subTest(profile.id):
                keys = list(for_origin(profile, "example.com", "/"))
                expected = [name for name in profile.header_order
                            if name in {"host", "user-agent", "accept", "accept-language",
                                        "accept-encoding", "sec-ch-ua", "sec-ch-ua-mobile",
                                        "sec-ch-ua-platform"}]
                self.assertEqual(keys, expected)

    def test_unemitted_names_never_appear(self):
        headers = for_origin(CHROME, "example.com", "/")
        self.assertFalse([name for name in headers if name in UNEMITTED])

    def test_no_self_leaking_headers(self):
        for profile in (CHROME, FIREFOX):
            self.assertFalse([name for name in for_origin(profile, "example.com", "/")
                              if name in LEAKING])

    def test_same_input_same_output(self):
        first = for_origin(CHROME, "example.com", "/a")
        second = for_origin(CHROME, "example.com", "/a")
        self.assertEqual(list(first.items()), list(second.items()))

    def test_extra_overrides_in_place_and_appends_last(self):
        headers = for_origin(CHROME, "example.com", "/", extra={
            "Accept-Language": "en-US", "X-Trace": "abc"})
        self.assertEqual(headers["accept-language"], "en-US")
        self.assertEqual(list(headers)[-1], "x-trace")
        self.assertEqual(list(headers).count("accept-language"), 1)

    def test_host_is_target_not_owner(self):
        self.assertEqual(for_origin(CHROME, "Example.COM", "/")["host"], "Example.COM")

    def test_rejects_non_http_and_bad_path(self):
        with self.assertRaises(ValueError):
            for_origin(CHROME, "example.com", "/", scheme="ftp")
        with self.assertRaises(ValueError):
            for_origin(CHROME, "example.com", "index.html")
        with self.assertRaises(ValueError):
            for_origin(CHROME, "", "/")


class TestAsSorted(unittest.TestCase):
    def test_lowercases_and_keeps_order(self):
        wire = as_sorted({"Host": "example.com", "User-Agent": "x"})
        self.assertEqual(wire, [("host", "example.com"), ("user-agent", "x")])

    def test_rejects_duplicate_names_on_wire(self):
        with self.assertRaises(ValueError):
            as_sorted([("Host", "a"), ("host", "b")])

    def test_wire_order_matches_profile_order(self):
        headers = for_origin(CHROME, "example.com", "/")
        wire_names = [name for name, _ in as_sorted(headers.items())]
        self.assertEqual(wire_names, list(headers))
        self.assertEqual(wire_names, [name for name in CHROME.header_order
                                     if name in wire_names])


if __name__ == "__main__":
    suite = unittest.main(exit=False, verbosity=2).result
    raise SystemExit(0 if suite.wasSuccessful() else 1)
