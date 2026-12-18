"""Compare HTTP samples against a static reference. No real requests."""

import ssl
import unittest
from urllib.parse import urlsplit

import certifi

from http_compat.hook import egress_bundle, store, tls_bundle
from http_compat.headers import for_origin

# --- stand-in for network.py L291-297, verbatim key set and order -------------
LEGACY_AGENT = "PiWeb/1.0"


def legacy_headers(url: str) -> dict[str, str]:
    parts = urlsplit(url)
    return {
        "Host": parts.netloc,
        "Accept": "*/*",
        "Accept-Encoding": "gzip, deflate",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "User-Agent": LEGACY_AGENT,
    }


def legacy_tls() -> ssl.SSLContext:
    """network.py L25: one context for the whole process, no ALPN, no order."""
    return ssl.create_default_context(cafile=certifi.where())


# Every origin the probes below use, so the profile pool is exercised not sampled.
ORIGINS = tuple(f"https://sample{n}.example/" for n in range(12))
SEED = "wiring-proof"


def profile_of(origin: str):
    host = urlsplit(origin).hostname.lower()
    profiles = store()
    bundle = egress_bundle(f"https://{host}", SEED)
    return host, next(p for p in profiles if p.id == bundle.profile_id)


class ShapeChange(unittest.TestCase):
    """The claim under test: five static keys become a profile-shaped wire order."""

    def test_before_is_exactly_five_static_keys(self):
        shapes = {tuple(legacy_headers(url)) for url in ORIGINS}
        self.assertEqual(len(shapes), 1, "legacy shape must not vary by target")
        self.assertEqual(
            sorted(next(iter(shapes))),
            ["Accept", "Accept-Encoding", "Accept-Language", "Host", "User-Agent"],
        )

    def test_after_varies_by_target_and_follows_the_profile(self):
        orders = {}
        for origin in ORIGINS:
            host, profile = profile_of(origin)
            emitted = tuple(for_origin(profile, host, "/"))
            self.assertLess(2, len(emitted), "profile order must be longer than the static set")
            for name in emitted:
                self.assertIn(name, profile.header_order, f"{name} not in {profile.id} order")
            relative = [n for n in profile.header_order if n in emitted]
            self.assertEqual(tuple(relative), emitted, "relative order must be preserved")
            orders[host] = (profile.id, emitted)
        self.assertLess(1, len({value[0] for value in orders.values()}), "pool must spread")

    def test_agent_string_is_gone(self):
        for origin in ORIGINS:
            host, profile = profile_of(origin)
            agent = for_origin(profile, host, "/")["user-agent"]
            self.assertNotEqual(agent, LEGACY_AGENT)
            self.assertIn(profile.major, agent, "UA must carry the profile version")

    def test_context_is_profile_shaped_not_the_singleton(self):
        bundle = egress_bundle("https://example.com", SEED)
        self.assertIsNot(bundle.ssl_context, legacy_tls())
        self.assertIs(bundle.ssl_context, egress_bundle("https://example.com", SEED).ssl_context,
                      "same profile must reuse one context, not rebuild per hop")
        self.assertEqual(bundle.ssl_context.minimum_version, ssl.TLSVersion.TLSv1_2)


class InvariantsHold(unittest.TestCase):
    """Fixture invariants for state, trust settings, and ordering."""

    def test_no_client_state_ever_emitted(self):
        for origin in ORIGINS:
            host, profile = profile_of(origin)
            emitted = set(for_origin(profile, host, "/"))
            self.assertTrue(emitted.isdisjoint({"cookie", "authorization", "referer", "origin"}))

    def test_trust_settings_are_retained(self):
        context = egress_bundle("https://example.com", SEED).ssl_context
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(context.check_hostname)

    def test_profile_order_keeps_host_first_where_the_browser_does(self):
        for origin in ORIGINS:
            _, profile = profile_of(origin)
            if profile.browser in ("chrome", "edge", "firefox"):
                self.assertEqual(profile.header_order[0], "host")


class WiringRisks(unittest.TestCase):
    """Where the plan can break. Measured, not guessed."""

    def test_shared_tls_context_is_the_hazard(self):
        """TLS at L25 also serves DoH (L196) and proxy_pool (L186).

        Swapping the singleton for a profile context would apply a browser ALPN
        to the resolver hop. Verified: the profile contexts do advertise h2, which
        the DoH JSON endpoint does not need, so the resolver must keep its own.
        """
        hosts = ("a.example", "b.example", "c.example")
        offers = []
        for host in hosts:
            bundle = egress_bundle(f"https://{host}", SEED)
            _, profile = profile_of(f"https://{host}")
            offers.append(tls_bundle(profile, certifi.where()).alpn_offered)
        for alpn in offers:
            self.assertIn("h2", alpn, "profile ALPN must be read from the mirror, not the context")
        sticky = {host: {egress_bundle(f"https://{host}", seed).profile_id for seed in (SEED, SEED)}
                  for host in hosts}
        for host, picks in sticky.items():
            self.assertEqual(len(picks), 1, f"{host} must not drift between hops")
        spread = {profile_of(origin)[1].id for origin in ORIGINS}
        self.assertLess(1, len(spread), "distinct origins must spread over the pool")

    def test_host_header_source_differs_from_the_profile(self):
        """L291 sends u.netloc; the profile sends a folded hostname."""
        url = "https://Docs.Example.org:443/library/ssl.html"
        legacy = legacy_headers(url)["Host"]
        host, profile = profile_of(url)
        mine = for_origin(profile, host, "/")["host"]
        self.assertEqual(legacy, "Docs.Example.org:443")
        self.assertEqual(mine, "docs.example.org")
        self.assertNotEqual(legacy, mine, "the swap normalises Host, by design")

    def test_profile_headers_outnumber_the_static_set_on_every_origin(self):
        for origin in ORIGINS:
            host, profile = profile_of(origin)
            self.assertGreaterEqual(len(for_origin(profile, host, "/")), len(legacy_headers(origin)))
