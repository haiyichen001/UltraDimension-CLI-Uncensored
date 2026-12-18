"""Check local data scrubbing with synthetic inputs only."""

import json
import unittest
from ipaddress import IPv4Address, IPv6Address
from unittest.mock import Mock, patch
from urllib.parse import quote

import network
import research
from egress import (
    HOME_MARK,
    KEYFILE_MARK,
    PEM_MARK,
    SECRET_MARK,
    TOKEN_MARK,
    USER_MARK,
    headers,
    text,
    url,
)

USER = "fixture-owner"
HOME = "\\".join(("Z:", "Users", USER))
POSIX_HOME = "/".join(("", "home", USER))
LOCAL = str(IPv4Address(0x0A000000 + 1))
VALUE = "synthetic-" + "value" * 3


class TextLeaks(unittest.TestCase):
    def test_windows_home_becomes_placeholder_and_keeps_tail(self):
        got = text(f"{HOME}\\Desktop\\proj\\main.py", home=HOME, user=USER)
        self.assertEqual(got, f"[home]\\Desktop\\proj\\main.py".replace("[home]", HOME_MARK))
        self.assertNotIn(USER, got)

    def test_posix_home_becomes_placeholder(self):
        got = text(f"read {POSIX_HOME}/.pi/agent/x.py", home=POSIX_HOME, user=USER)
        self.assertIn(HOME_MARK, got)
        self.assertNotIn(USER, got)

    def test_generic_userdir_rule_catches_unknown_owner(self):
        got = text(HOME.replace(USER, "someoneelse") + "\\notes.txt", home=HOME, user=USER)
        self.assertIn(HOME_MARK, got)
        self.assertNotIn("someoneelse", got)

    def test_key_files_and_pem_blocks_are_gone(self):
        got = text(f"ssh -i {HOME}\\key\\deploy_ed25519 host", home=HOME, user=USER)
        self.assertIn(KEYFILE_MARK, got)
        self.assertNotIn("deploy_ed25519", got)
        kind = "OPENSSH " + "PRIVATE KEY"
        pem = f"-----BEGIN {kind}-----\n{VALUE}\n-----END {kind}-----"
        self.assertEqual(text(pem, home=HOME, user=USER), PEM_MARK)

    def test_credential_shapes_replaced_but_container_survives(self):
        for key in ("api_key", "token", "password", "client_secret"):
            got = text(f"{key} = '{VALUE}'", home=HOME, user=USER)
            self.assertIn(SECRET_MARK, got)
            self.assertNotIn(VALUE, got)

    def test_bearer_token_body_does_not_escape(self):
        got = text("Authorization: Bearer " + VALUE, home=HOME, user=USER)
        self.assertIn(TOKEN_MARK, got)
        self.assertNotIn(VALUE, got)

    def test_private_addresses_replaced_documentation_ranges_kept(self):
        for address in (LOCAL, IPv4Address(0xAC100001), IPv4Address(0xC0A80001),
                        IPv4Address(0x7F000001), IPv6Address((0xFD00 << 112) + 1)):
            self.assertNotIn(str(address), text(f"gw {address} up"))
        public_example = str(IPv4Address(0xC0000201))
        self.assertIn(public_example, text(f"host {public_example}"))

    def test_machine_names_and_internal_hosts_replaced(self):
        for leak in ("DESKTOP-" + "A" * 6, "example." + "internal", "example." + "local"):
            self.assertNotIn(leak, text(f"node {leak} ok"))

    def test_bare_username_replaced_when_supplied(self):
        got = text("welcome fixture-owner, home is ready", home=HOME, user=USER)
        self.assertIn(USER_MARK, got)
        self.assertNotIn(USER, got)


class TextPreserves(unittest.TestCase):
    def test_clean_prose_is_byte_identical(self):
        for clean in ("HTTP/2 requires lowercase field names",
                      "release 3.14.3 build 2.0.1 shipped",
                      "https://docs.example/en-US/docs/Web/HTTP/Headers",
                      "feedface and f00d are just hex words"):
            self.assertEqual(text(clean, home=HOME, user=USER), clean)

    def test_json_container_stays_parseable(self):
        raw = json.dumps(dict(access_token=VALUE, page=3, lang="zh-CN"))
        parsed = json.loads(text(raw, home=HOME, user=USER))
        self.assertEqual(parsed["access_token"], SECRET_MARK)
        self.assertEqual(parsed["page"], 3)
        self.assertEqual(parsed["lang"], "zh-CN")

    def test_public_paths_are_not_userdirs(self):
        clean = "https://example.com/home/page and /docs/a"
        self.assertEqual(text(clean, home=HOME, user=USER), clean)

    def test_purity_and_determinism(self):
        sample = f"{HOME}/id_ed25519 token={VALUE} {LOCAL}"
        first = text(sample, home=HOME, user=USER)
        self.assertEqual(first, text(sample, home=HOME, user=USER))
        self.assertEqual(text("nothing to hide here"), "nothing to hide here")

    def test_bounded_work_on_hostile_input(self):
        hostile = "token=" + "a" * 400 + "home/" * 200 + (LOCAL + " ") * 500
        self.assertLess(len(text(hostile, home=HOME, user=USER)), 10_000)


class UrlShape(unittest.TestCase):
    def test_userinfo_fragment_and_credential_params_leave(self):
        got = url("https://example@docs.example.com:8443/a/b?keep=1&api_key=#section")
        self.assertEqual(got, "https://docs.example.com:8443/a/b?keep=1")

    def test_clean_public_url_survives(self):
        for clean in ("https://example.com", "https://a.example.com/x?y=1",
                      "https://api.example/search?q=node+event+loop&count=6"):
            self.assertEqual(url(clean), clean)

    def test_non_absolute_input_returned_untouched(self):
        for other in ("/rel/path?q=1", "docs/guide.md", "", "ftp://h/p", "//host/p"):
            self.assertEqual(url(other), other)

    def test_idempotent(self):
        once = url("https://example@h.test/x?a=1&token=#f")
        self.assertEqual(url(once), once)

    def test_port_and_path_not_rewritten(self):
        self.assertEqual(url("https://h.test:8080/deep/path"), "https://h.test:8080/deep/path")


class HeaderGate(unittest.TestCase):
    def test_client_identifiers_dropped_profile_headers_verbatim(self):
        agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0"
        out = headers({
            "User-Agent": agent,
            "accept": "text/html",
            "accept-language": "zh-CN,zh;q=0.9",
            "sec-ch-ua": '"Chromium";v="131"',
            "host": "docs.example.com",
            "content-type": f"text/plain; charset={HOME}",
            "Cookie": "session=" + VALUE,
            "Authorization": "Bearer " + VALUE,
            "Referer": "https://ref.example/x",
            "Origin": "https://ref.example",
            "X-Powered-By": "our-stack",
        })
        self.assertEqual({key.lower() for key in out}, {"user-agent", "accept", "accept-language",
                                                       "sec-ch-ua", "host", "content-type"})
        self.assertEqual(out["User-Agent"], agent)
        self.assertNotIn("session=" + VALUE, json.dumps(out))
        self.assertNotIn("our-stack", json.dumps(out))
        self.assertIn(HOME_MARK, out["content-type"])

    def test_surviving_order_follows_input(self):
        out = headers({"accept": "a", "user-agent": "u"})
        self.assertEqual(list(out), ["accept", "user-agent"])

    def test_empty_input(self):
        self.assertEqual(headers({}), {})


class EgressTests(unittest.TestCase):
    def test_credentials_blocked_before_any_provider_call(self):
        with patch.object(research, "bing") as send:
            for key in ("refresh_token", "client_secret", "X-Amz-Signature", "authToken"):
                with self.subTest(key=key), self.assertRaises(network.WebError):
                    research.search(quote(f"{key}={VALUE}"), engine="bing")
            send.assert_not_called()

    def test_block_encoded_query_names(self):
        for key in ("access_token", "client_secret", "token[]", "data[password]", "api-key"):
            encoded = quote(key).replace(key[0], "%" + format(ord(key[0]), "02X"), 1)
            for form in (encoded, quote(encoded)):
                with self.subTest(key=key, form=form), self.assertRaises(network.WebError):
                    network.clean_url(f"https://docs.example/?page=2;{form}={VALUE}")
                self.assertNotIn(VALUE, url(f"https://docs.example/?page=2&{form}={VALUE}"))

    def test_redirect_checked_before_a_second_request(self):
        pool = Mock()
        location = "/next?client%255Fsecret=" + VALUE
        pool.urlopen.return_value = Mock(status=302, headers={"Location": location})
        with patch.object(network, "public_ips", return_value=["docs.example"]), patch.object(
            network, "local_proxy", return_value=None
        ), patch.object(network.urllib3, "HTTPSConnectionPool", return_value=pool):
            with self.assertRaisesRegex(network.WebError, "凭据") as caught:
                network.request("https://docs.example")
        self.assertNotIn(VALUE, str(caught.exception))
        pool.urlopen.assert_called_once()

    def test_scrub_long_and_quoted_values_before_display(self):
        for sample in ('client_secret="' + VALUE + ' with spaces"', "token=" + VALUE * 40,
                       "Authorization: Basic " + VALUE, "Authorization:Basic " + VALUE,
                       "x-api-key=" + VALUE, "Cookie: session=" + VALUE,
                       "https://" + VALUE + "@docs.example/", "access%5Ftoken%3D" + VALUE):
            with self.subTest(sample=sample):
                self.assertNotIn(VALUE, text(sample))
                self.assertNotIn(VALUE, research.safe_detail(ValueError(sample)))

    def test_normal_errors_and_url_parameters_survive(self):
        public = "https://docs.example/?page=2&tokenizer=example&lang=zh"
        self.assertEqual(network.clean_url(public), public)
        self.assertEqual(research.query_text("OAuth refresh_token examples"), "OAuth refresh_token examples")
        self.assertEqual(research.safe_detail(ValueError("HTTP 404")), "HTTP 404")
        self.assertEqual(text("Basic example"), "Basic example")

    def test_header_values_must_not_smuggle_another_field(self):
        self.assertEqual(headers({"Accept": "text/html\r\nX-Extra: " + VALUE}), {})

    def test_partial_private_key_and_home_directories(self):
        block = "-----BEGIN " + "PRIVATE KEY-----\n" + VALUE
        self.assertNotIn(VALUE, text(block))
        for owner in ("demo fixture", "示例"):
            path = HOME.replace(USER, owner) + "\\notes.txt"
            self.assertNotIn(owner, text(path))
