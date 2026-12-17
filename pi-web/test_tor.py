"""Offline tests for address validation, transport confinement and the web worker."""

import gzip
import io
import ipaddress
import socket
import ssl
import unittest
from contextlib import redirect_stderr, redirect_stdout
from importlib.util import find_spec
from unittest.mock import Mock, patch

import network
import tor
import tor_e2e
import worker

# Encoded Edwards base point. Derive all test destinations locally.
POINT = bytes([88]) + bytes([102]) * 31
HOST = tor.onion_encode(POINT)
ROOT = f"https://{HOST}/"
PUBLIC = "https://" + ".".join(("example", "invalid")) + "/"


def response(status=200, body=b"ok", **headers):
    res = Mock(status=status, headers=headers)
    res.stream.return_value = [body]
    return res


class Address(unittest.TestCase):
    def test_onion_address_roundtrip(self):
        self.assertEqual(len(HOST), 62)
        self.assertEqual(tor.onion_decode(HOST.upper()), POINT)
        tampered = HOST[:30] + ("b" if HOST[30] != "b" else "c") + HOST[31:]
        for host in (tampered, "a" * 56 + ".onion", HOST[:-6], HOST + ".extra",
                     HOST[4:], "sub." + HOST, HOST.replace(".", "\u3002")):
            with self.subTest(host=host), self.assertRaises(tor.TorError):
                tor.onion_decode(host)

    def test_invalid_point_even_with_correct_checksum(self):
        for y in (0, 1, 2, tor.P25519 - 1, tor.P25519, (1 << 255) + 1):
            with self.subTest(y=y), self.assertRaises(tor.TorError):
                tor.onion_decode(tor.onion_encode(y.to_bytes(32, "little")))

    def test_clean_url_admission(self):
        self.assertEqual(network.clean_url(HOST.upper() + "/path#ref", allow_onion=True), ROOT + "path")
        with self.assertRaises(network.WebError):
            network.clean_url(ROOT)
        for url in (ROOT + "?to%6ben=x", HOST + ":8080", HOST.replace(".", "\u3002"),
                    "name@" + HOST, HOST + ".local", "a" * 56 + ".onion"):
            with self.subTest(url=url), self.assertRaises(network.WebError):
                network.clean_url(url, allow_onion=True)


class Wiring(unittest.TestCase):
    def setUp(self):
        self.start(patch.dict("os.environ", {"PI_WEB_TOR_PORT": "", "PI_WEB_STATE": ""}))
        for target in ("socket.getaddrinfo", "network.local_proxy", "network.alternate_ips",
                       "socket.socket.connect"):
            self.start(patch(target, side_effect=AssertionError(target)))

    def start(self, patcher):
        obj = patcher.start()
        self.addCleanup(patcher.stop)
        return obj

    def pools(self, *responses):
        pool = Mock()
        pool.urlopen.side_effect = responses
        self.start(patch.object(tor, "connection_pool", return_value=pool))
        return pool

    def test_explicit_opt_in_and_port_validation(self):
        for port in ("", "0", "-1", "65536", "proxy:80", "9\n", "８"):
            with self.subTest(port=port), patch.dict("os.environ", PI_WEB_TOR_PORT=port):
                with self.assertRaisesRegex(network.WebError, "PI_WEB_TOR_PORT"):
                    worker.run(dict(action="open", url=ROOT))

    def test_no_implicit_access(self):
        pool = self.pools()
        with self.assertRaises(network.WebError):
            network.request(ROOT)
        with self.assertRaises(network.WebError):
            network.request(ROOT, allow_onion=True, exa={})
        with self.assertRaises(network.WebError):
            network.CrawlPolicy(ROOT, download=Mock(side_effect=AssertionError("robots")))
        with self.assertRaises(network.WebError):
            worker.run(dict(action="open", render=True, url=ROOT))
        pool.urlopen.assert_not_called()

    def test_request_onion_branch_offline(self):
        first = response(301, Location="/done?q=2")
        last = response(body=b"done")
        pool = self.pools(first, last, response(301, Location="/done"))
        seen = []
        r = network.request(ROOT + "start", allow_onion=True, timeout=1, check=seen.append)
        self.assertEqual(seen, [ROOT + "start", ROOT + "done?q=2"])
        self.assertEqual((r.url, r.data), (seen[-1], b"done"))
        call = pool.urlopen.call_args
        self.assertEqual(call.args, ("GET", "/done?q=2"))
        self.assertEqual(call.kwargs["headers"]["Host"], HOST)
        self.assertFalse(call.kwargs["retries"])
        self.assertFalse(call.kwargs["redirect"])
        self.assertEqual(call.kwargs["timeout"].read_timeout, 1)
        first.close.assert_called_once()
        last.close.assert_called_once()
        self.assertEqual(pool.close.call_count, 2)
        self.assertEqual(network.request(ROOT, single=True, allow_onion=True).status, 301)

    def test_redirect_boundary_both_directions(self):
        pool = self.pools(*(response(302, Location=target) for target in
                            (PUBLIC, ROOT.replace("https:", "http:"), ROOT, ROOT)))
        for _ in range(3):
            with self.assertRaises(network.WebError):
                network.request(ROOT, allow_onion=True)
        with patch.object(network, "public_addresses", return_value=([None], None, False)), \
                patch.object(network.urllib3, "HTTPSConnectionPool", return_value=pool):
            with self.assertRaises(network.WebError):
                network.request(PUBLIC, allow_onion=True)
        self.assertEqual(pool.urlopen.call_count, 4)

    def test_failure_does_not_fall_back_or_disclose_address(self):
        pool = self.pools(OSError("details " + HOST))
        with self.assertRaisesRegex(network.WebError, "Tor 连接失败") as failure:
            network.request(ROOT, allow_onion=True)
        self.assertNotIn(HOST, str(failure.exception))
        pool.close.assert_called_once()
        pool.urlopen.assert_called_once()

    def test_limits_and_rate_limits_survive_routing(self):
        self.pools(response(body=gzip.compress(b"x" * 5000), **{"Content-Encoding": "gzip"}),
                   response(429, **{"Retry-After": "5"}))
        with self.assertRaisesRegex(network.WebError, "上限"):
            network.request(ROOT, limit=100, allow_onion=True)
        with self.assertRaises(network.Throttled) as error:
            network.require_ok(network.request(ROOT, allow_onion=True))
        self.assertEqual(error.exception.retry, "5")

    def test_static_worker_never_starts_browser(self):
        html = b'<html><title>Notes</title><body><div id="app">enable javascript</div><a href="/next">Next</a></body></html>'
        self.pools(response(body=html, **{"Content-Type": "text/html"}))
        renderer = Mock()
        renderer.browser_html.side_effect = AssertionError("browser")
        with patch.dict("sys.modules", render=renderer):
            page = worker.run(dict(action="open", url=ROOT))["pages"][0]
        renderer.browser_html.assert_not_called()
        self.assertFalse(page["rendered"])
        self.assertEqual(page["links"][0]["url"], ROOT + "next")

    def test_probe_reports_failure_without_echoing_destination(self):
        pool = self.pools(TimeoutError(), response(body=b""), response())
        log = io.StringIO()
        with redirect_stdout(log), redirect_stderr(log):
            self.assertEqual(tor_e2e.main([]), 2)
            self.assertEqual(tor_e2e.main([PUBLIC]), 2)
            self.assertEqual(tor_e2e.main([ROOT]), 1)
            self.assertEqual(tor_e2e.main([ROOT]), 1)
            self.assertEqual(tor_e2e.main([ROOT]), 0)
        self.assertNotIn(HOST, log.getvalue())
        self.assertEqual(pool.urlopen.call_count, 3)

    @unittest.skipUnless(find_spec("socks"), "PySocks optional for existing environments")
    def test_worker_recovers_after_repeated_transport_failures(self):
        # Exercise HTTP framing, retries, the page parser and routing together.
        # Replace only the connection to the local client.
        def wire(status, data=b"", headers=b""):
            head = f"HTTP/1.1 {status} Result\r\nContent-Length: {len(data)}\r\n".encode()
            stream = Mock()
            stream.makefile.return_value = io.BytesIO(
                head + b"Content-Type: text/plain\r\nConnection: close\r\n" + headers + b"\r\n" + data
            )
            return stream

        url = ROOT.replace("https:", "http:") + "start"
        args = dict(action="open", url=url)
        with patch.dict("os.environ", PI_WEB_TOR_PORT="12345"), patch("socks.create_connection") as connect:
            for i in range(100):
                text = f"document-{i}"
                connect.side_effect = [
                    TimeoutError(), wire(429), wire(302, headers=b"Location: /start\r\n"),
                    wire(302, headers=b"Location: /notes\r\n"), wire(200, text.encode()),
                ]
                for reason in ("Tor", "429", "重定向"):
                    with self.assertRaisesRegex(network.WebError, reason):
                        worker.run(args)
                page = worker.run(args)["pages"][0]
                self.assertEqual(page["lines"], [text])
                self.assertEqual(page["url"], url.replace("/start", "/notes"))
            self.assertEqual(connect.call_count, 500)

    @unittest.skipUnless(find_spec("socks"), "PySocks optional for existing environments")
    def test_urllib3_uses_loopback_and_remote_names(self):
        with patch.dict("os.environ", PI_WEB_TOR_PORT="12345"), \
                patch("socks.create_connection", side_effect=OSError()) as connect:
            for url in (ROOT, ROOT.replace("https:", "http:")):
                with self.assertRaisesRegex(network.WebError, "Tor 连接失败"):
                    network.request(url, allow_onion=True)
                call = connect.call_args
                self.assertEqual(call.args[0][0], HOST)
                self.assertTrue(call.kwargs["proxy_rdns"])
                self.assertTrue(ipaddress.ip_address(call.kwargs["proxy_addr"]).is_loopback)
                self.assertEqual(call.kwargs["proxy_port"], 12345)
            self.assertEqual(connect.call_count, 2)
            pool = tor.connection_pool(ROOT, network.TLS)
            self.addCleanup(pool.close)
            self.assertEqual(pool.host, HOST)
            self.assertEqual(pool.conn_kw["ssl_context"].verify_mode, ssl.CERT_REQUIRED)


if __name__ == "__main__":
    unittest.main()
