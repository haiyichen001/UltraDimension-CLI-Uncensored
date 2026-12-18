"""derive.py must stay deterministic, spread targets, and never repeat a draw."""

import unittest
from itertools import islice

from http_compat.derive import BLOCK_VALUES, origin_key, pick, spread, stream, unit
from http_compat.schema import Profile, build

HEADER = ("host", "user-agent", "accept", "accept-language", "accept-encoding")


def _record(pid: str, browser: str, major: str, os_name: str, platform: str) -> Profile:
    chromium = browser in ("chrome", "edge")
    record = {
        "id": pid,
        "browser": browser,
        "major": major,
        "os": os_name,
        "user_agent": f"Mozilla/5.0 ({platform}) {browser}/{major}",
        "accept": "text/html",
        "accept_language": "zh-CN",
        "accept_encoding": "gzip, deflate, br",
        "header_order": list(HEADER),
        "alpn": ["h2", "http/1.1"],
        "tls_versions": ["1.3", "1.2"],
    }
    if chromium:
        record["sec_ch_ua"] = f'"{browser}";v="{major}"'
        record["sec_ch_ua_mobile"] = "?0"
        record["sec_ch_ua_platform"] = f'"{platform}"'
    profile = build(record)
    profile.validate()
    return profile


STORE = (
    _record("chrome-131-windows", "chrome", "131", "windows", "Win32"),
    _record("firefox-133-linux", "firefox", "133", "linux", "X11"),
    _record("safari-17-macos", "safari", "17", "macos", "MacIntel"),
    _record("edge-131-windows", "edge", "131", "windows", "Win32"),
    _record("chrome-130-android", "chrome", "130", "android", "Linux armv8l"),
    _record("firefox-128-macos", "firefox", "128", "macos", "MacIntel"),
)
ORIGINS = tuple(f"https://site{i}.example.com" for i in range(240))


def _sample(seed: str, label: str, count: int) -> list[float]:
    # stream() is infinite. Bound iteration before building the list.
    values = list(islice(stream(seed, label), count))
    if len(values) != count:
        raise AssertionError("short sample")
    return values


class Derivation(unittest.TestCase):
    def test_same_inputs_never_move(self):
        for origin in ORIGINS[:40]:
            first = pick(STORE, origin, "session-a")
            for _ in range(3):
                self.assertIs(pick(STORE, origin, "session-a"), first)
            self.assertIs(pick(STORE, origin.upper(), "session-a"), first)

    def test_seed_switches_the_store(self):
        moved = sum(
            1
            for origin in ORIGINS
            if pick(STORE, origin, "session-a") is not pick(STORE, origin, "session-b")
        )
        self.assertGreater(moved, len(ORIGINS) // 4)

    def test_origins_spread_over_the_store(self):
        hits = spread(STORE, ORIGINS, "session-a")
        self.assertEqual(set(hits), {profile.id for profile in STORE})
        self.assertTrue(all(count > 0 for count in hits.values()))
        self.assertLess(max(hits.values()), 3 * min(hits.values()))

    def test_store_order_is_part_of_the_contract(self):
        reshuffled = (STORE[-1],) + STORE[:-1]
        self.assertNotEqual(spread(STORE, ORIGINS, "session-a"), spread(reshuffled, ORIGINS, "session-a"))

    def test_empty_store_is_rejected(self):
        with self.assertRaises(ValueError):
            pick((), "https://example.com", "seed")
        with self.assertRaises(ValueError):
            spread((), ORIGINS, "seed")

    def test_one_site_one_key_however_spelled(self):
        for origin in ("Example.COM.", "https://example.com.:443/docs", "https://example.com", "https://example.com/",
                       "http://example.com:80", "https://example.com:443/docs", "  https://EXAMPLE.com  "):
            with self.subTest(origin=origin):
                self.assertEqual(origin_key(origin), "example.com")
                self.assertIs(pick(STORE, origin, "session-a"), pick(STORE, "https://example.com", "session-a"))

    def test_non_default_port_stays_a_distinct_target(self):
        self.assertEqual(origin_key("https://example.com:8443"), "example.com:8443")
        self.assertNotEqual(origin_key("https://example.com:8443"), origin_key("https://example.com"))

    def test_stream_replays_byte_for_byte(self):
        first = _sample("seed-1", "pacing", 64)
        self.assertEqual(first, _sample("seed-1", "pacing", 64))
        self.assertNotEqual(first, _sample("seed-1", "other", 64))
        self.assertNotEqual(first, _sample("seed-2", "pacing", 64))

    def test_stream_stays_in_range_and_unique(self):
        values = _sample("seed-1", "pacing", 4096)
        self.assertEqual(len(set(values)), 4096)
        self.assertTrue(all(0.0 <= value < 1.0 for value in values))

    def test_unit_matches_the_stream_position_for_position(self):
        values = _sample("seed-9", "jitter", BLOCK_VALUES * 5)
        self.assertEqual([unit("seed-9", "jitter", index) for index in range(len(values))], values)

    def test_draws_carry_no_linear_relation(self):
        values = [unit("seed-3", "jitter", index) for index in range(2000)]
        steps = {round(b - a, 12) for a, b in zip(values, values[1:])}
        self.assertGreater(len(steps), 1900)

    def test_block_shape_is_documented(self):
        self.assertEqual(BLOCK_VALUES, 8)
