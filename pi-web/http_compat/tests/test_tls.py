"""Offline TLS negotiation with generated, ephemeral test credentials."""

from __future__ import annotations

import ssl
import subprocess
import tempfile
import unittest
from pathlib import Path

from http_compat.schema import Profile, build
from http_compat.tls import RESIDUAL, TlsBundle, apply_profile, build_context

# Shape fixtures for the module contract, not copied browser fingerprints.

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
    "header_order": ["host", "accept", "sec-ch-ua", "user-agent", "accept-language",
                     "accept-encoding"],
    "alpn": ["h2", "http/1.1"],
    "tls_versions": ["1.3", "1.2"],
    "cipher_order": ["TLS_AES_128_GCM_SHA256", "ECDHE-ECDSA-AES128-GCM-SHA256",
                     "ECDHE-RSA-AES128-GCM-SHA256", "ECDHE-ECDSA-AES256-GCM-SHA384"],
    "sec_ch_ua": '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
    "sec_ch_ua_mobile": "?0",
    "sec_ch_ua_platform": '"Windows"',
    "timezone": "Asia/Shanghai",
    "platform": "Win32",
})

FIREFOX = build({
    "id": "firefox-133-windows",
    "browser": "firefox",
    "major": "133",
    "os": "windows",
    "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept_language": "zh-CN,zh;q=0.9,en;q=0.8",
    "accept_encoding": "gzip, deflate, br, zstd",
    "header_order": ["host", "user-agent", "accept", "accept-language", "accept-encoding"],
    "alpn": ["http/1.1"],
    "tls_versions": ["1.2"],
    "cipher_order": ["ECDHE-ECDSA-AES256-GCM-SHA384", "ECDHE-ECDSA-AES128-GCM-SHA256",
                     "ECDHE-RSA-AES256-GCM-SHA384", "TLS_AES_256_GCM_SHA384"],
    "timezone": "Asia/Shanghai",
    "platform": "Win32",
})

SERVER_ALPN = ["h2", "http/1.1"]
def setUpModule() -> None:
    global CERT, KEY
    directory = tempfile.TemporaryDirectory()
    unittest.addModuleCleanup(directory.cleanup)
    CERT, KEY = (Path(directory.name) / name for name in ("chain", "identity"))
    config = Path(directory.name) / "req.cnf"
    config.write_text("[req]\ndistinguished_name=dn\n[dn]\n", encoding="ascii")
    subprocess.run(
        ["openssl", "req", "-config", str(config), "-x509", "-newkey", "rsa:2048", "-keyout", str(KEY),
         "-out", str(CERT), "-days", "1", "-nodes", "-subj", "/CN=tls.example",
         "-addext", "subjectAltName=DNS:tls.example"],
        timeout=20, check=True, capture_output=True,
    )


def negotiate(client: ssl.SSLContext) -> dict[str, str]:
    """Negotiate TLS in memory. No ports, worker threads or persistent keys."""
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(str(CERT), str(KEY))
    server.set_alpn_protocols(SERVER_ALPN)
    client.load_verify_locations(cafile=str(CERT))
    upstream, downstream = ssl.MemoryBIO(), ssl.MemoryBIO()
    peer = server.wrap_bio(upstream, downstream, server_side=True)
    local = client.wrap_bio(downstream, upstream, server_hostname="tls.example")
    pending = [local, peer]
    for _ in range(16):
        for endpoint in pending.copy():
            try:
                endpoint.do_handshake()
            except ssl.SSLWantReadError:
                continue
            pending.remove(endpoint)
        if not pending:
            return dict(server_alpn=peer.selected_alpn_protocol(), client_alpn=local.selected_alpn_protocol(),
                        client_version=local.version(), cipher=peer.cipher()[0])
    raise AssertionError("TLS handshake did not finish")


class BundleTests(unittest.TestCase):
    def test_tls12_tail_lands_in_profile_order(self) -> None:
        bundle = apply_profile(CHROME)
        listed = [name for name in CHROME.cipher_order if not name.startswith("TLS_")]
        self.assertEqual(bundle.suites_tls12, tuple(listed))
        self.assertEqual(bundle.fallback, "exact")

    def test_firefox_tail_lands_in_profile_order(self) -> None:
        bundle = apply_profile(FIREFOX)
        listed = [name for name in FIREFOX.cipher_order if not name.startswith("TLS_")]
        self.assertEqual(bundle.suites_tls12, tuple(listed))
        self.assertEqual(bundle.fallback, "exact")

    def test_profile_order_is_not_a_constant(self) -> None:
        self.assertNotEqual(apply_profile(CHROME).suites_tls12, apply_profile(FIREFOX).suites_tls12)

    def test_versions_read_back_off_the_context(self) -> None:
        chrome, firefox = apply_profile(CHROME), apply_profile(FIREFOX)
        self.assertEqual((chrome.tls_floor, chrome.tls_ceiling), ("1.2", "1.3"))
        self.assertEqual((firefox.tls_floor, firefox.tls_ceiling), ("1.2", "1.2"))
        self.assertEqual(chrome.context.minimum_version, ssl.TLSVersion.TLSv1_2)
        self.assertEqual(firefox.context.minimum_version, ssl.TLSVersion.TLSv1_2)

    def test_tls13_suites_are_reported_locked(self) -> None:
        bundle = apply_profile(CHROME)
        self.assertEqual(bundle.suites_tls13_locked, ("TLS_AES_128_GCM_SHA256",))
        self.assertNotIn("TLS_AES_128_GCM_SHA256", bundle.suites_tls12)

    def test_unknown_names_degrade_without_raising(self) -> None:
        record = {
            "id": "chrome-131-linux", "browser": "chrome", "major": "131", "os": "linux",
            "user_agent": CHROME.user_agent, "accept": CHROME.accept,
            "accept_language": CHROME.accept_language, "accept_encoding": CHROME.accept_encoding,
            "header_order": CHROME.header_order, "alpn": ["h2"], "tls_versions": ["1.3", "1.2"],
            "cipher_order": ["ECDHE-RSA-AES128-GCM-SHA256", "NOT_A_REAL_SUITE",
                             "ECDHE-ECDSA-AES256-GCM-SHA384"],
            "sec_ch_ua": CHROME.sec_ch_ua, "sec_ch_ua_mobile": "?0",
            "sec_ch_ua_platform": '"Linux"',
        }
        bundle = apply_profile(build(record))
        self.assertEqual(bundle.fallback, "subset")
        self.assertEqual(bundle.dropped_suites, ("NOT_A_REAL_SUITE",))
        self.assertEqual(bundle.suites_tls12,
                         ("ECDHE-RSA-AES128-GCM-SHA256", "ECDHE-ECDSA-AES256-GCM-SHA384"))

    def test_all_names_unusable_leaves_tls13_only(self) -> None:
        record = dict(CHROME.__dict__ | {"id": "chrome-131-macos", "os": "macos"})
        record["cipher_order"] = ("NOT_A_REAL_SUITE",)
        bundle = apply_profile(build(record))
        self.assertEqual(bundle.fallback, "tls13_only")
        self.assertEqual(bundle.suites_tls12, ())

    def test_empty_cipher_order_defers_to_openssl(self) -> None:
        record = dict(CHROME.__dict__ | {"id": "chrome-131-android", "os": "android",
                                        "cipher_order": ()})
        bundle = apply_profile(build(record))
        self.assertEqual(bundle.fallback, "openssl_default")
        self.assertTrue(bundle.suites_tls12)

    def test_unusable_alpn_and_versions_are_rejected(self) -> None:
        with self.assertRaises(ValueError):
            apply_profile(build(CHROME.__dict__ | {"id": "chrome-131-x", "alpn": ["h3"]}))
        with self.assertRaises(ValueError):
            apply_profile(build(CHROME.__dict__ | {"id": "chrome-131-y", "tls_versions": ["9.9"]}))

    def test_bundle_is_deterministic(self) -> None:
        first, second = apply_profile(CHROME), apply_profile(CHROME)
        self.assertEqual(first.alpn_offered, second.alpn_offered)
        self.assertEqual(first.suites_tls12, second.suites_tls12)
        self.assertEqual(first.fallback, second.fallback)

    def test_residual_admits_the_unreachable(self) -> None:
        self.assertTrue(set(apply_profile(CHROME).residual) == set(RESIDUAL))
        joined = " ".join(RESIDUAL).lower()
        for knob in ("extension", "grease", "signature"):
            self.assertIn(knob, joined)


class HandshakeTests(unittest.TestCase):
    def test_chrome_alpn_reaches_the_server(self) -> None:
        seen = negotiate(build_context(CHROME))
        self.assertNotIn("error", seen, seen)
        self.assertEqual(seen["server_alpn"], "h2")
        self.assertEqual(seen["client_alpn"], "h2")

    def test_firefox_alpn_reaches_the_server(self) -> None:
        seen = negotiate(build_context(FIREFOX))
        self.assertNotIn("error", seen, seen)
        self.assertEqual(seen["server_alpn"], "http/1.1")
        self.assertEqual(seen["client_alpn"], "http/1.1")

    def test_ceiling_reaches_the_server(self) -> None:
        record = dict(CHROME.__dict__ | {"id": "chrome-131-ios", "os": "ios",
                                        "tls_versions": ["1.2"]})
        seen = negotiate(build_context(build(record)))
        self.assertNotIn("error", seen, seen)
        self.assertEqual(seen["client_version"], "TLSv1.2")
        self.assertTrue(seen["cipher"].startswith("ECDHE"))

    def test_bundle_type_is_carried(self) -> None:
        self.assertIsInstance(apply_profile(CHROME), TlsBundle)


if __name__ == "__main__":
    unittest.main()
