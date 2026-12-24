"""Offline fixtures for networking, provenance, extraction and crawling."""

import gzip
import json
import os
import tempfile
import ipaddress
import socket
import unittest
from unittest.mock import Mock, patch

import extract
import network
import research
import worker
from network import CrawlPolicy, Response, WebError, clean_url, public_ips


def response(body="", path="/", status=200, ctype="text/html"):
    return Response(
        "https://example.org" + path,
        status,
        {"content-type": ctype},
        body.encode() if isinstance(body, str) else body,
    )


class TestNetwork(unittest.TestCase):
    def test_fixed_ddg_resolver_checks_addresses_and_respects_opt_out(self):
        pool = Mock()
        res = pool.urlopen.return_value
        res.headers, res.status, res.stream.return_value = {}, 200, [b"ok"]
        url = "https://html.duckduckgo.com/html/?q=public"
        with patch.dict(os.environ, {"PI_WEB_DOH": "1"}), patch.object(network, "local_proxy", return_value="local"), \
                patch.object(network, "public_ips", return_value=["system"]) as system, \
                patch.object(network, "alternate_ips", return_value=["checked"]) as dns, \
                patch.object(network, "proxy_pool", return_value=pool) as connect:
            network.request(url, single=True)
            dns.assert_called_once_with("html.duckduckgo.com", "local")
            system.assert_not_called()
            self.assertEqual(connect.call_args.args[-1], "checked")
            dns.side_effect = WebError("拒绝访问本机、内网或保留地址")
            with self.assertRaisesRegex(WebError, "拒绝"):
                network.request(url, single=True)
            system.assert_not_called()
            os.environ["PI_WEB_DOH"] = "0"
            network.request(url, single=True)
            self.assertEqual(connect.call_args.args[-1], "system")

    def test_secondary_resolution_revalidates_all_addresses_and_sends_no_url(self):
        resolver = Mock()
        reply = resolver.urlopen.return_value
        reply.status, reply.headers = 200, {}
        query = dict(Question=[dict(name="example.org.", type=1)], Status=0)
        public = str(ipaddress.IPv4Address(0x08080808))
        private = str(ipaddress.IPv4Address(10 << 24))
        def answer(*ips):
            reply.stream.return_value = [json.dumps(dict(query, Answer=[
                dict(type=1, data=addr) for addr in ips])).encode()]

        with patch.object(network, "public_ips", return_value=[public]), \
                patch.object(network, "proxy_pool", return_value=resolver):
            answer(public)
            self.assertEqual(network.alternate_ips("example.org", "local"), [public])
            self.assertEqual(resolver.urlopen.call_args.args[1], "/dns-query?name=example.org&type=A")
            self.assertFalse(resolver.urlopen.call_args.kwargs["redirect"])
            answer(public, private)
            with self.assertRaisesRegex(WebError, "内网"):
                network.alternate_ips("example.org", "local")
            answer(public)
            with self.assertRaisesRegex(WebError, "问题不匹配"):
                network.alternate_ips("other.example", "local")

    def test_fallback_only_for_failed_connection_and_keeps_hostname(self):
        bad, good = Mock(), Mock()
        bad.urlopen.side_effect = TimeoutError()
        res = good.urlopen.return_value
        res.headers, res.status, res.stream.return_value = {}, 200, [b"ok"]
        with patch.dict(os.environ, {"PI_WEB_DOH": "1"}), \
                patch.object(network, "local_proxy", return_value="local"), \
                patch.object(network, "public_ips", return_value=["original"]), \
                patch.object(network, "alternate_ips", return_value=["new"]) as dns, \
                patch.object(network, "proxy_pool", side_effect=[bad, good]) as pools:
            self.assertEqual(network.request("https://example.org/private/path?q=2").data, b"ok")
            dns.assert_called_once_with("example.org", "local")
            self.assertEqual(pools.call_args.args, ("local", "example.org", "new"))
            self.assertEqual(good.urlopen.call_args.kwargs["headers"]["Host"], "example.org")
            self.assertEqual(good.urlopen.call_args.args[1], "/private/path?q=2")

    def test_verification_is_not_a_transport_error(self):
        pool = Mock()
        result = pool.urlopen.return_value
        result.headers, result.status = {"CF-Mitigated": "challenge"}, 403
        with tempfile.TemporaryDirectory() as tmp, \
                patch.dict(os.environ, {"PI_WEB_STATE": os.path.join(tmp, "state.db"), "PI_WEB_REFRESH":"0"}), \
                patch.object(network, "local_proxy", return_value="local"), \
                patch.object(network, "public_ips", return_value=["original"]), \
                patch.object(network, "alternate_ips") as dns, \
                patch.object(network, "proxy_pool", return_value=pool):
            with self.assertRaisesRegex(WebError, "403.*要求验证"):
                network.request("https://example.org/one")
            with self.assertRaisesRegex(WebError, "未重复访问"):
                network.request("https://example.org/two")
            self.assertEqual(pool.urlopen.call_count, 1)
            with patch.dict(os.environ, {"PI_WEB_REFRESH":"1"}), self.assertRaisesRegex(WebError, "403"):
                network.request("https://example.org/two")
            self.assertEqual(pool.urlopen.call_count, 2)
            dns.assert_not_called()
            result.stream.assert_not_called()

    def test_reference_rejects_unlisted_or_redirected_urls(self):
        with patch.object(worker, "read") as fetch:
            with self.assertRaisesRegex(ValueError, "预设"):
                worker.run({"action": "reference", "url": "https://example.org/test"})
            fetch.assert_not_called()
            url = "https://nodejs.org/api/test.html"
            fetch.return_value = {"url": url, "mime": "text/html", "rendered": False}
            worker.run({"action": "reference", "url": url})
            check = fetch.call_args.kwargs["check"]
            check(url)
            with self.assertRaisesRegex(ValueError, "跳转"):
                check("https://example.org/other")

    def test_address(self):
        self.assertEqual(
            clean_url("EXAMPLE.org/文档?q=1#test"), "https://example.org/%E6%96%87%E6%A1%A3?q=1"
        )
        for url in (
            "file:///passwd",
            "ftp://example.org",
            "https://localhost",
            "https://a.local/",
            "https://user@example.org/",
            "https://example.org/?token=",
            "https://example.org:9999",
            "https://example.org\\user/",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                clean_url(url)

    def test_public_family_survives_unusable_other_family(self):
        public = Mock(version=4, is_global=True, is_multicast=False, is_reserved=False,
                      is_loopback=False, is_link_local=False, is_unspecified=False)
        private = Mock(is_global=False)
        answers = [(socket.AF_INET6, 0, 0, "", ("restricted", 0)),
                   (socket.AF_INET, 0, 0, "", ("global", 0))]
        with patch.object(socket, "getaddrinfo", return_value=answers) as lookup, \
                patch.object(ipaddress, "ip_address", side_effect={"global": public, "restricted": private}.__getitem__):
            self.assertEqual(public_ips("fixture"), [str(public)])
            self.assertEqual(lookup.call_count, 1)
            lookup.return_value = [answers[0]]
            with self.assertRaisesRegex(WebError, "内网"):
                public_ips("fixture")
            lookup.return_value = answers + [(socket.AF_INET, 0, 0, "", ("restricted", 0))]
            with self.assertRaisesRegex(WebError, "内网"):
                public_ips("fixture")

    def test_permanent_page_failure_explains_the_next_step(self):
        for status in (404, 410):
            with self.assertRaisesRegex(WebError, f"HTTP {status}.*重新查找"):
                network.require_ok(response(status=status))

    def test_mixed_dns_rejected(self):
        public = Mock(
            version=4,
            is_global=True,
            is_multicast=False,
            is_reserved=False,
            is_loopback=False,
            is_link_local=False,
            is_unspecified=False,
        )
        private = Mock(is_global=False)
        answers = [(0, 0, 0, 0, (name, 0)) for name in ("public", "private")]
        with patch.object(socket, "getaddrinfo", return_value=answers), patch.object(
            ipaddress, "ip_address", side_effect=[public, private]
        ) as parse:
            with self.assertRaises(WebError):
                public_ips("example.org")
            self.assertEqual(parse.call_count, 2)

    def test_redirect_rechecked(self):
        res = Mock(status=302, headers={"Location": "https://internal.local/secret"})
        pool = Mock()
        pool.urlopen.return_value = res
        with patch.object(network, "public_ips", return_value=["example.org"]), patch.object(
            network, "local_proxy", return_value=None
        ), patch.object(network.urllib3, "HTTPSConnectionPool", return_value=pool):
            with self.assertRaises(WebError):
                network.request("https://example.org")
            self.assertEqual(pool.urlopen.call_count, 1)
            self.assertFalse(pool.urlopen.call_args.kwargs["redirect"])
            res.close.assert_called_once()

    def test_compression_bound(self):
        res = Mock(headers={"Content-Encoding": "gzip"})
        res.stream.return_value = [gzip.compress(b"a" * 10000)]
        with self.assertRaises(WebError):
            network.limited_body(res, 256)

    def test_robots(self):
        policy = CrawlPolicy(
            "https://example.org",
            lambda *a, **kw: response("User-agent: *\nDisallow: /hidden/*\nAllow: /hidden/free$\n"),
        )
        policy.check("https://example.org/hidden/free")
        for url in [
            "https://example.org/hidden/a",
            "https://example.org/hidden/free?x=1",
            "https://elsewhere.org/",
        ]:
            with self.assertRaises(WebError):
                policy.check(url)
        with self.assertRaises(WebError):
            CrawlPolicy("https://example.org", lambda *a, **kw: response(status=503))

    def test_general_format(self):
        with self.assertRaises(WebError):
            extract.document(response(status=403))
        with self.assertRaises(WebError):
            extract.document(response("abc", ctype="application/octet-stream"))
        with self.assertRaises(WebError):
            extract.document(response("<title>Just a moment...</title>wait"))
        self.assertEqual(extract.decode("中文".encode("gbk"), "text/html;charset=gb2312"), "中文")
        # Undeclared pages: GB18030 must not swallow Shift_JIS / Big5 bytes.
        sjis = "日本語のページです。テスト用の文章を書いています。"
        self.assertEqual(extract.decode(sjis.encode("shift_jis"), "text/html"), sjis)
        big5 = "這是一個繁體中文的網頁，用來測試編碼判斷是否正確。"
        self.assertEqual(extract.decode(big5.encode("big5"), "text/html"), big5)
        self.assertEqual(extract.decode("这是一个未声明编码的简体中文网页，用来确认默认仍能正确解码。".encode("gbk"), "text/html"),
                         "这是一个未声明编码的简体中文网页，用来确认默认仍能正确解码。")
        self.assertIn(
            '"a": 1', " ".join(extract.document(response('{"a":1}', ctype="application/json"))["lines"])
        )

    def test_html(self):
        sample = response("""<title>示例</title><header>页眉</header>
            <main><h1>正文</h1><div hidden>不可见</div><script>ignored()</script>
            <a href="/news#id">新闻</a><a href="javascript:alert()">js</a>
            <table><tr><td>甲</td><td>乙</td></tr></table></main>""")
        p = extract.document(sample)
        self.assertEqual(p["title"], "示例")
        self.assertNotIn("不可见", "".join(p["lines"]))
        self.assertNotIn("ignored", "".join(p["lines"]))
        self.assertIn("甲 | 乙", p["lines"])
        self.assertEqual(p["links"], [{"url": "https://example.org/news", "text": "新闻"}])
        self.assertEqual(extract.document(sample, row="tr")["rows"], [{"列1": "甲", "列2": "乙"}])

    def test_structured(self):
        sample = response('<article class="book"><h2>甲</h2><a href="/a">详情</a></article>')
        p = extract.document(sample, row=".book", fields="标题=h2,链接=a@href")
        self.assertEqual(p["rows"], [{"标题": "甲", "链接": "https://example.org/a"}])
        for opts in [dict(selector="//div"), dict(row=".book", fields="x=a@onclick"), dict(row=".missing")]:
            with self.assertRaises(WebError):
                extract.document(sample, **opts)

    def test_xml_feed(self):
        p = extract.document(response("<rss><item><link>/a</link></item></rss>", ctype="application/xml"))
        self.assertEqual(p["links"][0]["url"], "https://example.org/a")

    def test_engine_fallback_and_domain(self):
        hits = [
            dict(url="https://example.org.evil.net/", title="x"),
            dict(url="https://www.example.org/docs", title="test doc"),
        ]
        with patch.object(research, "exa", side_effect=WebError("limit")), patch.object(
            research, "so", return_value=[]
        ), patch.object(research, "bing", return_value=hits):
            found, errors = research.search("test", domain="example.org")
            self.assertEqual(found, hits[1:])
            self.assertEqual(errors, ["exa limit", "so 无匹配结果"])
        with self.assertRaises(WebError):
            research.query_text("password=not-real")

    def test_exa_and_bing(self):
        data = 'event: message\ndata: {"result":{"content":[{"text":"Title: 官网\\nURL: https://example.org\\nHighlights:\\n中文\\nTitle: b\\nURL: https://example.org/page\\n"}]}}'
        with patch.object(research, "request", return_value=response(data)):
            self.assertEqual([r["title"] for r in research.exa("文档", 2)], ["官网", "b"])
        xml = "<rss><channel><item><title>官网</title><link>https://example.org/</link></item></channel></rss>"
        with patch.object(research, "request", return_value=response(xml)):
            self.assertEqual(list(research.bing("文档", 1))[0]["title"], "官网")

    def test_crawl(self):
        home = response(
            '<a href="https://elsewhere.org/">外部</a><a href="/news/old">Previous</a><a href="/news/latest">Next</a><a href="/contact">联系</a>'
        )
        latest = response('第二页<a href="/">返回</a>', "/news/latest")
        with patch.object(
            research, "CrawlPolicy", return_value=Mock(origin="https://example.org")
        ), patch.object(research, "report"), patch.object(
            research, "read", side_effect=[extract.document(home), extract.document(latest)]
        ) as fetch:
            got = research.crawl(home.url, 2, 1, "/news/")
            self.assertEqual([p["url"] for p in got["pages"]], [home.url, latest.url])
            self.assertEqual(got["remaining"], 1)
            self.assertEqual(fetch.call_args.args[0], latest.url)
        for args in [
            dict(action="research", queries=[]),
            dict(action="crawl", url=home.url, count=31),
            dict(action="crawl", url=home.url, render=True, count=6),
        ]:
            with self.assertRaises(ValueError):
                worker.run(args)

    def test_crawl_cursor_resumes_instead_of_restarting(self):
        """未完成的抓取必须续跑；重头再来等于没有断点。"""
        home = response('<a href="/news/a">A</a><a href="/news/b">B</a><a href="/news/c">C</a>')
        with tempfile.TemporaryDirectory() as state:
            with patch.dict(os.environ, {"PI_WEB_STATE": os.path.join(state, "web.db")}):
                with patch.object(research, "CrawlPolicy", return_value=Mock(origin="https://example.org")), \
                    patch.object(research, "report"), \
                    patch.object(research, "read", side_effect=[extract.document(home)]) as first_fetch:
                    first = research.crawl("https://example.org/", 1, 1, "/news/")
                self.assertEqual(len(first["pages"]), 1)
                self.assertEqual(first["resumed"], 0)
                self.assertEqual(first["remaining"], 3)

                with patch.object(research, "CrawlPolicy", return_value=Mock(origin="https://example.org")), \
                    patch.object(research, "report"), \
                    patch.object(research, "read", side_effect=[extract.document(response("第二页", "/news/a"))]) as again:
                    second = research.crawl("https://example.org/", 1, 1, "/news/")
                self.assertEqual(second["resumed"], 1, "游标未生效，抓取重头开始")
                self.assertEqual([p["url"] for p in second["pages"]], ["https://example.org/news/a"])
                self.assertEqual(again.call_count, 1, "续爬不应重新请求已读页面")
                self.assertEqual(second["remaining"], 2)

                # 抓完即弃：游标不得残留，否则下次同入口会拿到陈旧队列。
                with patch.object(research, "CrawlPolicy", return_value=Mock(origin="https://example.org")), \
                    patch.object(research, "report"), patch.object(research, "read", side_effect=[
                        extract.document(response("第三页", "/news/b")),
                        extract.document(response("第四页", "/news/c")), extract.document(home)]):
                    end = research.crawl("https://example.org/", 2, 1, "/news/")
                    self.assertEqual((end["remaining"], end["resumed"]), (0, 2))
                    fresh = research.crawl("https://example.org/", 1, 1, "/news/")
                    self.assertEqual(fresh["resumed"], 0)


if __name__ == "__main__":
    unittest.main()
