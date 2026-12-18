"""hook wiring: determinism, bundle shape, header order agreement."""

import ssl
import unittest

from http_compat.hook import Bundle, egress_bundle, store


class Store(unittest.TestCase):
    def test_bundled_store_loads(self):
        self.assertEqual(len(store()), 9)

    def test_every_store_profile_satisfies_schema(self):
        profiles = store()
        for profile in profiles:
            profile.validate()


class BundleTests(unittest.TestCase):
    def test_four_fields_present_and_typed(self):
        bundle = egress_bundle("https://example.com", "seed-a")
        self.assertIsInstance(bundle, Bundle)
        self.assertIsInstance(bundle.headers, dict)
        self.assertIsInstance(bundle.ssl_context, ssl.SSLContext)
        self.assertIsInstance(bundle.profile_id, str)
        self.assertIsInstance(bundle.delay_seconds, float)

    def test_same_origin_and_seed_is_stable(self):
        first = egress_bundle("https://example.com/path", "seed-a")
        again = egress_bundle("https://example.com/other", "seed-a")
        self.assertEqual(first.profile_id, again.profile_id)
        self.assertEqual(list(first.headers), list(again.headers))
        self.assertEqual(first.delay_seconds, again.delay_seconds)

    def test_origin_port_and_case_do_not_move_the_profile(self):
        forms = (
            "https://example.com/a",
            "https://example.com:443/b",
            "https://EXAMPLE.COM:443/c",
        )
        bundles = [egress_bundle(origin, "seed-a") for origin in forms]
        self.assertEqual(len({bundle.profile_id for bundle in bundles}), 1)
        self.assertEqual(len({bundle.delay_seconds for bundle in bundles}), 1)

    def test_seed_changes_profile_selection_somewhere(self):
        picks = {egress_bundle("https://example.com", f"seed-{n}").profile_id for n in range(24)}
        self.assertGreater(len(picks), 1, "seed must move the selection")

    def test_header_order_follows_profile(self):
        profiles = store()
        by_id = {profile.id: profile for profile in profiles}
        for origin in ("https://a.example", "https://b.example", "https://c.example"):
            bundle = egress_bundle(origin, "seed-b")
            profile = by_id[bundle.profile_id]
            sent = [name.lower() for name in bundle.headers]
            expected = [name for name in profile.header_order if name in sent]
            self.assertEqual(sent, expected, f"{origin} header order drifted from profile")

    def test_no_self_leaking_request_headers(self):
        bundle = egress_bundle("https://example.com", "seed-a")
        lowered = {name.lower() for name in bundle.headers}
        for leak in ("cookie", "authorization", "referer", "origin", "x-requested-with"):
            self.assertNotIn(leak, lowered)

    def test_http2_demand_stays_inside_capable_pool(self):
        profiles = store()
        h2 = {p.id for p in profiles if "h2" in p.alpn}
        self.assertTrue(h2)
        for n in range(12):
            self.assertIn(egress_bundle("https://example.com", f"s{n}", want_http2=True).profile_id, h2)

    def test_host_header_is_canonical(self):
        for origin in ("https://Example.COM:443/p", "https://example.com/q"):
            bundle = egress_bundle(origin, "seed-a")
            self.assertEqual(bundle.headers["host"], "example.com")
            self.assertEqual(egress_bundle(origin, "seed-a").headers, bundle.headers)

    def test_bad_origin_rejected(self):
        for bad in ("", "https://", "?x=1", "https://user@example.test", "https://:443", "https://host\n.invalid", "ftp://example.com"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    egress_bundle(bad, "seed-a")


if __name__ == "__main__":
    unittest.main(verbosity=2)
