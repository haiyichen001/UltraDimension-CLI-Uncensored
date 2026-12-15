"""Regression cases for the V2 providers, document reads and query budgets. No live traffic."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Event
import unittest
from unittest.mock import Mock, patch
import extract
import github_public
import network
import research
import retrieval
import worker
from test_web import response
from network import Throttled, WebError


def lead(i=0):
    return dict(
        url=f"https://example.org/{i}", title="蓝鲸 2026", engine="360", snippet="海洋科普", published=""
    )


class Retrieval(unittest.TestCase):
    def test_deep_engines_overlap_but_report_in_priority_order(self):
        ready = Barrier(2, timeout=3)

        def provider(i):
            ready.wait()
            return [lead(i)]

        trace = []
        with patch.object(research, "exa", side_effect=lambda *_: provider(1)), \
                patch.object(research, "so", side_effect=lambda *_: provider(2)), \
                patch.object(research, "bing") as fallback:
            hits, errors = research.search("蓝鲸", deep=True, trace=trace)
        self.assertEqual(errors, [])
        self.assertEqual(len(hits), 2)
        self.assertEqual([item["engine"] for item in trace], ["exa", "so"])
        fallback.assert_not_called()

    def test_next_query_starts_while_first_is_pending_and_keeps_its_index(self):
        last = Event()
        overlap = []

        def provider(q, count):
            if q == "first":
                overlap.append(last.wait(3))
            if q == "last":
                last.set()
            return [lead(q)]

        queries = ["first", "two", "three", "four", "last"]
        cached = [lead(q)["url"] for q in queries]
        with patch.object(research, "exa", side_effect=provider), patch.object(research, "report"):
            result = research.research(queries, len(queries), engine="exa", skip=cached)
        self.assertEqual(overlap, [True])
        self.assertEqual([hit["url"] for hit in result["results"]], cached)
        self.assertEqual(result["queryMatches"], {lead(q)["url"]: [i] for i, q in enumerate(queries)})

    def test_official_catalogue_precedes_blogs_but_is_not_evidence(self):
        url = "https://docs.python.org/3/library/asyncio-task.html"
        query = "Python asyncio TaskGroup 官方文档"
        guides = {query: url}
        with patch.object(research, "search", side_effect=lambda *a, **kw: ([lead()], ["exa 限流暂停"])), \
                patch.object(research, "report"), patch.object(research, "CrawlPolicy"), \
                patch.object(research, "read", side_effect=WebError("没有提取到可读正文")):
            data = research.research([query], 2, guides=guides)
            self.assertEqual(data["results"][0]["url"], url)
            self.assertEqual(data["pages"], [])
            self.assertEqual(data["errors"][0]["url"], url)
            for options in [dict(domain="example.org"), dict(engine="so")]:
                other = research.research([query], 2, guides=guides, **options)
                self.assertNotIn(url, [h["url"] for h in other["results"]])

    def test_deep_fusion_and_fast_exit(self):
        common = dict(lead(1), engine="Exa")
        same = dict(lead(1), url=common["url"] + "?utm_source=test")
        with patch.object(research, "exa", return_value=[dict(lead(), engine="Exa"), common]), \
                patch.object(research, "so", return_value=[same, lead(2)]) as other, \
                patch.object(research, "bing") as bing:
            quick, _ = research.search("蓝鲸")
            other.assert_not_called()
            self.assertEqual(quick[0]["url"], lead()["url"])
            deep, _ = research.search("蓝鲸", deep=True)
            self.assertEqual(deep[0]["providers"], ["Exa", "360"])
            self.assertEqual(deep[0]["url"], common["url"])
            self.assertEqual(len(deep), 3)
            bing.assert_not_called()
            research.search("蓝鲸", engine="exa", deep=True)
            self.assertEqual(other.call_count, 1)

    def test_keep_distinct_queries_and_ignore_syndicated_copy(self):
        def lookup(q, *args, **kwargs):
            return ([lead(0), lead(1)] if q == "鲸" else [lead(0), lead(2)]), []

        def fetch(url, **kwargs):
            body = ("鲸" if url.endswith("/2") else "鲸鱼") * 90
            return extract.document(response(body, "/" + url[-1]))

        with patch.object(research, "search", side_effect=lookup), patch.object(research, "report"), \
                patch.object(research, "CrawlPolicy"), patch.object(research, "read", side_effect=fetch):
            result = research.research(["鲸", "鱼"], 2)
            self.assertEqual([p["queryIds"] for p in result["pages"]], [[0, 1], [1]])
            self.assertIn("正文与已读页面相同", result["errors"][0]["error"])
            cached = research.research(["鲸", "鱼"], 1, skip=[lead()["url"]])
            self.assertEqual(cached["queryMatches"], {lead()["url"]: [0, 1]})

    def test_crossref_excludes_cited_papers(self):
        doc = response(
            '{"message":{"title":["Ocean surveys"],"DOI":"10.9999/test","author":[{"family":"Test"}],"reference":[{"author":"Unrelated"}]}}',
            ctype="application/json",
        )
        doc.url = "https://api.crossref.org/works/10.9999/test"
        got = extract.document(doc)
        self.assertTrue(got["metadataOnly"])
        self.assertEqual(got["title"], "Ocean surveys")
        self.assertNotIn("Unrelated", "".join(got["lines"]))
        doc.url = "https://example.org/survey.json"
        self.assertIn("Unrelated", "".join(extract.document(doc)["lines"]))

    def test_same_host_https_redirect_rechecks_rules(self):
        import unittest.mock as mock

        source = "http://example.org/0"

        def fetch(url, check):
            check(url)
            check("https://example.org/0")
            with self.assertRaises(WebError):
                check("https://different.org/")
            return extract.document(response("蓝鲸" * 60, "/0"))

        rules = [mock.Mock(), mock.Mock()]
        with patch.object(research, "search", return_value=([dict(lead(), url=source)], [])), patch.object(
            research, "report"
        ), patch.object(research, "CrawlPolicy", side_effect=rules), patch.object(
            research, "read", side_effect=fetch
        ):
            result = research.research(["蓝鲸"], 1)
            self.assertEqual(len(result["pages"]), 1)
            rules[0].check.assert_called_once_with(source)
            rules[1].check.assert_called_once_with("https://example.org/0")

    def test_unavailable_page_is_not_evidence(self):
        for title in ["视频去哪了呢？_哔哩哔哩_bilibili", "404 - Page Not Found", "页面已失效", "访问受限"]:
            with self.assertRaises(WebError):
                extract.document(response("<title>" + title + "</title><body>推荐列表</body>"))
        self.assertFalse(extract.missing_page("如何诊断 HTTP 404", "访问的页面不存在时如何处理"))
        self.assertTrue(extract.missing_page("", "该内容已被发布者删除"))

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = Path(folder.name) / "state.db"
        env = patch.dict(os.environ, {"PI_WEB_STATE": str(self.state), "PI_WEB_BENCH": ""})
        env.start()
        self.addCleanup(env.stop)

    def test_parse_original_url_skip_aggregator(self):
        page = response(
            """<html><body><li><h3 class="res-title ">
        <a href="https://www.so.com/link" data-mdurl="https://example.org/doc">原始 <b>文档</b></a></h3>
        <div>核心摘要</div></li><li><h3 class="res-title"><a href="https://ai.so.com/query">AI</a></h3></li></body></html>"""
        )
        with patch.object(retrieval, "request", return_value=page):
            items = list(retrieval.so("文档", 3))
        self.assertEqual([h["url"] for h in items], ["https://example.org/doc"])
        self.assertEqual(items[0]["snippet"], "核心摘要")

    def test_limits_are_remembered_without_query_data(self):
        trace = []
        with patch.object(research, "exa", side_effect=Throttled("3600")) as exa, patch.object(
            research, "so", return_value=[lead()]
        ), patch.object(research, "bing", side_effect=AssertionError):
            for _ in range(2):
                got, notes = research.search("海洋科普 蓝鲸", trace=trace)
                self.assertEqual(got[0]["engine"], "360")
                self.assertIn("限流", notes[0])
            self.assertEqual(exa.call_count, 1)
            self.assertEqual([t["state"] for t in trace], ["limited", "ok", "cooldown", "ok"])
            self.assertFalse(trace[2]["requested"])
        self.assertNotIn("蓝鲸".encode(), self.state.read_bytes())

    def test_ddg_resolves_organic_url_only_and_obeys_cooldown(self):
        page = response("""
            <div class="result result--ad"><a class="result__a" href="https://example.org/ad">广告</a></div>
            <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa%3Fb%3D1">蓝鲸</a>
              <a class="result__snippet">海洋<b>科普</b></a></div>
            <div class="result"><a class="result__a" href="https://duckduckgo.com/link">跟踪</a></div>
            <div class="result"><a class="result__a" href="https://not-example.org/">外站</a></div>""")
        with patch.object(retrieval, "request", side_effect=[page, response(status=202)]) as fetch:
            items, _ = research.search("蓝鲸", engine="ddg", domain="example.org")
            self.assertEqual([(h["url"], h["snippet"]) for h in items], [("https://example.org/a?b=1", "海洋科普")])
            trace = []
            for _ in range(2):
                research.search("鲸鱼", engine="ddg", trace=trace)
            self.assertEqual([t["state"] for t in trace], ["limited", "cooldown"])
            self.assertEqual(fetch.call_count, 2)

    def test_topic_providers_only_link_to_their_public_records(self):
        repos = response('{"items":[{"full_name":"test/atlas","html_url":"https://elsewhere.test"},'
                         '{"full_name":"test/private","private":true},{"full_name":"invalid?request=foo"}]}')
        stories = response('{"hits":[{"title":"Atlas","url":"https://elsewhere.test","objectID":"135"}]}')
        with patch.object(github_public, "request", return_value=repos) as fetch:
            self.assertEqual(research.search("GitHub atlas 开源项目", 2, engine="github")[0][0]["url"],
                             "https://github.com/test/atlas")
            self.assertIn("q=atlas&", fetch.call_args.args[0])
            self.assertTrue(fetch.call_args.kwargs["single"])
        with patch.object(retrieval, "request", return_value=stories) as fetch:
            self.assertEqual(list(retrieval.hn("Hacker News atlas", 2))[0]["url"],
                             "https://news.ycombinator.com/item?id=135")
            self.assertIn("query=atlas&", fetch.call_args.args[0])
            self.assertTrue(fetch.call_args.kwargs["single"])
        self.assertEqual(retrieval.sources("GitHub atlas")[0], "github")
        self.assertEqual(retrieval.sources("atlas", "news.ycombinator.com")[0], "hn")
        self.assertNotIn("github", retrieval.sources("GitHub atlas", "example.org"))

    def test_cooldown_and_off_topic_results_reach_new_provider(self):
        with patch.object(research, "exa", side_effect=Throttled()), patch.object(
            research, "so", side_effect=Throttled()
        ), patch.object(research, "bing", return_value=[dict(lead(), title="导航", snippet="天气")]), \
                patch.object(research, "ddg", return_value=[dict(lead(), engine="DuckDuckGo")]), \
                patch.object(research, "wiki") as wiki:
            trace = []
            hits, _ = research.search("蓝鲸", trace=trace)
            self.assertEqual([t["state"] for t in trace], ["limited", "limited", "empty", "ok"])
            self.assertEqual(hits[0]["engine"], "DuckDuckGo")
            wiki.assert_not_called()

    def test_read_failure_changes_engine_once_without_sending_page_text(self):
        backup = dict(lead(1), url="https://backup.example.org/1")
        with patch.object(research, "exa", return_value=[dict(lead(), engine="Exa"), dict(lead(2), engine="Exa")]), \
                patch.object(research, "so", return_value=[backup]) as other, \
                patch.object(research, "bing") as third, patch.object(research, "report"), \
                patch.object(research, "CrawlPolicy"), patch.object(research, "read", side_effect=[
                    WebError("HTTP 403，Cloudflare 要求验证"),
                    dict(extract.document(response("2026 蓝鲸" * 25, "/1")), url=backup["url"])]):
            result = worker.run(dict(action="search", query="蓝鲸", count=2))
            self.assertEqual(result["pages"][0]["url"], backup["url"])
            self.assertEqual(result["results"][0]["url"], backup["url"])
            self.assertEqual([t["engine"] for t in result["trace"]], ["exa", "so"])
            self.assertEqual(other.call_args.args[0], "蓝鲸")
            third.assert_not_called()

    def test_wrong_year_replaced_but_quick_mode_and_read_caps_preserved(self):
        def fetch(url, **kwargs):
            return extract.document(response(("蓝鲸 2026" if url.endswith("/1") else "蓝鲸 2025") * 28, "/" + url[-1]))
        with patch.object(research, "search", return_value=([lead(), lead(1), lead(2)], [])), \
                patch.object(research, "CrawlPolicy"), patch.object(research, "report"), \
                patch.object(research, "read", side_effect=fetch) as read:
            r = research.research(["蓝鲸 2026"], 3, search_only=True)
            self.assertEqual([p["url"] for p in r["pages"]], [lead(1)["url"]])
            self.assertEqual(read.call_count, 2)
            quick = research.research(["蓝鲸 2026"], 3, search_only=True, deep=False)
            self.assertEqual(quick["pages"][0]["gaps"], {0: ["2026"]})
            self.assertEqual(read.call_count, 3)

    def test_navigation_uses_one_safe_link_and_respects_robots(self):
        parent = extract.document(response("其他资料" * 35, "/0"))
        paths = ["https://example.net/file", "/logout", "/account/settings", "/%64elete", "/delete?t=1",
                 "/manual.exe", "/report.html"]
        parent["links"] = [dict(url=p if "://" in p else "https://example.org" + p, text="蓝鲸 2026") for p in paths]
        child = extract.document(response("蓝鲸 2026 数据" * 20, "/report.html"))
        def fetch(url, check):
            check(url)
            return parent.copy() if url.endswith("/0") else child.copy()
        with patch.object(research, "search", return_value=([lead()], [])), \
                patch.object(research, "report"), patch.object(research, "CrawlPolicy") as policy, \
                patch.object(research, "read", side_effect=fetch) as read:
            result = research.research(["蓝鲸 2026"], 1)
            self.assertEqual(result["pages"][0]["url"], child["url"])
            self.assertEqual(result["pages"][0]["via"], parent["url"])
            self.assertEqual(read.call_count, 2)
            self.assertEqual(policy.return_value.check.call_count, 2)
            policy.return_value.check.side_effect = [None, WebError("robots.txt 禁止抓取该路径")]
            blocked = research.research(["蓝鲸 2026"], 1)
            self.assertEqual(blocked["pages"][0]["url"], parent["url"])
            self.assertIn("robots.txt 禁止", blocked["errors"][0]["error"])

    def test_long_crawl_delay_allows_one_read_and_serializes_workers(self):
        load = Mock(return_value=response("User-agent: *\nCrawl-delay: 30\nDisallow: /denied"))
        base = "https://example.org"
        with patch.object(network.time, "time", return_value=1000) as clock:
            first, second = network.CrawlPolicy(base, load), network.CrawlPolicy(base, load)
            with self.assertRaisesRegex(WebError, "禁止"):
                first.check(base + "/denied")
            first.check(base + "/1")
            with self.assertRaisesRegex(network.CrawlWait, "30 秒"):
                second.check(base + "/2")
            clock.return_value = 1029.1
            with self.assertRaisesRegex(network.CrawlWait, "1 秒"):
                network.CrawlPolicy(base, load)
            self.assertEqual(load.call_count, 2)
            clock.return_value = 1030
            second.check(base + "/2")
            self.assertNotIn(base.encode(), self.state.read_bytes())

    def test_long_crawl_delay_preserves_pending_page(self):
        root = "https://example.org"
        first = extract.document(response('<a href="/two">下一页</a>'))
        child = extract.document(response("正文", "/two"))
        def read(url, check, **kwargs):
            check(url)
            return child if url.endswith("two") else first
        def rules(start):
            return network.CrawlPolicy(start, lambda *a, **kw: response("User-agent: *\nCrawl-delay: 30"))
        with patch.object(research, "read", side_effect=read), patch.object(research, "report"), \
                patch.object(research, "CrawlPolicy", side_effect=rules), \
                patch.object(network.time, "time", return_value=1000) as clock:
            data = research.crawl(root, 2, 1)
            self.assertEqual(data["remaining"], 1)
            clock.return_value = 1031
            data = research.crawl(root, 2, 1)
            self.assertEqual(data["resumed"], 1)
            self.assertEqual(data["pages"][0]["url"], child["url"])

    def test_retry_after(self):
        self.assertEqual(retrieval.delay("240"), 240)
        self.assertEqual(retrieval.delay("invalid"), 1800)
        with patch.object(retrieval.time, "time", return_value=0):
            self.assertEqual(retrieval.delay("Thu, 01 Jan 1970 01:00:00 GMT"), 3600)
        r = response(status=429)
        r.headers["retry-after"] = "75"
        with self.assertRaises(Throttled) as got:
            network.require_ok(r)
        self.assertEqual(got.exception.retry, "75")

    def test_mismatch_does_not_stop_fallback(self):
        trace = []
        with patch.object(
            research, "exa", return_value=[dict(lead(2), title="导航", snippet="无关")]
        ), patch.object(research, "so", return_value=[lead()]):
            hits, notes = research.search("蓝鲸", trace=trace)
        self.assertEqual([x["url"] for x in hits], [lead()["url"]])
        self.assertEqual(trace[0]["filtered"], 1)

    def test_docs_sorting(self):
        with patch.object(
            research, "exa", return_value=[dict(lead(), title="蓝鲸 文档 教程")]
        ), patch.object(
            research,
            "so",
            return_value=[dict(lead(), url="https://docs.example.org/doc", title="蓝鲸 文档")],
        ):
            hits, _ = research.search("蓝鲸 官方文档")
            self.assertEqual(hits[0]["url"], "https://docs.example.org/doc")

    def test_constraints(self):
        with patch.object(research, "so", return_value=[lead()]) as lookup:
            research.search("site:example.org 蓝鲸", domain="example.org", engine="so")
            self.assertEqual(lookup.call_args.args[0], "蓝鲸 site:example.org")
        with patch.object(
            research, "so", return_value=[lead(), dict(lead(), url="https://example.org.evil.test/")]
        ):
            hits, _ = research.search("蓝鲸", domain="https://example.org", engine="so")
            self.assertEqual(len(hits), 1)
        from pathlib import PureWindowsPath
        import ipaddress

        private = str(next(ipaddress.ip_network((10 << 24, 8)).hosts()))
        for s in [
            str(PureWindowsPath("X:" + os.sep, "private", "foo")),
            "http://localhost/",
            "access_token=example",
            private,
        ]:
            with self.assertRaises(WebError):
                research.query_text(s)
        with self.assertRaises(WebError):
            network.clean_url("https://example.org/?%74oken=private")

    def test_large_batch_deduplication(self):
        with patch.object(research, "search", return_value=([], [])) as look, patch.object(
            research, "report"
        ):
            result = research.research(["蓝鲸", "蓝鲸", *[str(i) for i in range(31)]], 3)
            self.assertEqual(look.call_count, 32)
            self.assertFalse(result["warnings"])

    def test_cache_consumes_page_budget(self):
        with patch.object(research, "search", return_value=([lead(), lead(1)], [])), patch.object(
            research, "report"
        ), patch.object(research, "CrawlPolicy") as policy:
            result = research.research(["蓝鲸"], 1, skip=[lead()["url"]])
            policy.assert_not_called()
            self.assertFalse(result["pages"])

    def test_cached_page_with_wrong_year_leaves_room_for_new_evidence(self):
        old = lead()["url"]
        with patch.object(research, "search", return_value=([lead(), lead(1)], [])), \
                patch.object(research, "report"), patch.object(research, "CrawlPolicy"), \
                patch.object(research, "read", return_value=extract.document(response("蓝鲸 2026" * 30, "/1"))) as read:
            data = worker.run(dict(action="search", query="蓝鲸 2026", skip=[old], cacheGaps={old: [0]}))
            self.assertEqual(read.call_count, 1)
            self.assertEqual(data["reuse"], [])
            self.assertEqual(data["pages"][0]["url"], lead(1)["url"])

    def test_low_ranked_cached_page_does_not_hide_new_first_result(self):
        with patch.object(research, "search", return_value=([lead(), lead(1)], [])), patch.object(
            research, "report"
        ), patch.object(research, "CrawlPolicy"), patch.object(
            research, "read", return_value=extract.document(response("蓝鲸" * 60, "/0"))
        ) as fetch:
            result = research.research(["蓝鲸"], 1, search_only=True, skip=[lead(1)["url"]])
            self.assertEqual(result["reuse"], [])
            self.assertEqual(fetch.call_args.args[0], lead()["url"])
            self.assertEqual(len(result["pages"]), 1)

    def test_source_routing(self):
        self.assertIn("crossref", retrieval.sources("论文 作者"))
        self.assertIn("wiki", retrieval.sources("历史 地理"))
        for q, domain in [("历史", "example.org"), ("今日新闻", ""), ("site:example.org 论文", "")]:
            self.assertEqual(retrieval.sources(q, domain), ["exa", "so", "bing", "ddg"])

    def test_encyclopedia_after_weak_result(self):
        with patch.object(research, "exa", return_value=[]), patch.object(
            research, "so", return_value=[]
        ), patch.object(
            research, "bing", return_value=[dict(lead(), title="蓝鲸", snippet="")]
        ), patch.object(research, "ddg", return_value=[]), patch.object(
            research, "wiki", return_value=[dict(lead(1), title="蓝鲸 海洋 哺乳 动物", engine="Wikipedia")]
        ) as wiki:
            hits, _ = research.search("蓝鲸 海洋 哺乳 动物")
            self.assertTrue(wiki.called)
            self.assertEqual(hits[0]["engine"], "Wikipedia")

    def test_wiki_markup_and_language(self):
        data = '{"query":{"search":[{"title":"Blue whale","ns":0,"snippet":"A <span>whale</span>"},{"title":"User","ns":2}]}}'
        with patch.object(retrieval, "request", return_value=response(data)) as fetch:
            hits = list(retrieval.wiki("Blue whale", 2))
            self.assertEqual(len(hits), 1)
            self.assertEqual(hits[0]["snippet"], "A whale")
            self.assertEqual(hits[0]["url"], "https://en.wikipedia.org/wiki/Blue_whale")
            list(retrieval.wiki("蓝鲸", 2))
            self.assertIn("zh.wikipedia.org", fetch.call_args.args[0])

    def test_paper_metadata_not_mistaken_for_full_text(self):
        data = '{"message":{"items":[{"title":["A title"],"DOI":"10.9999/sample","issued":{"date-parts":[[2021,7]]},"author":[{"given":"A","family":"Test"}]}]}}'
        with patch.object(retrieval, "request", return_value=response(data)):
            hit = next(retrieval.crossref("paper", 2))
            self.assertIn("A Test", hit["snippet"])
            self.assertEqual(hit["published"], "2021-7")
            item = response(data, ctype="application/json")
            item.url = hit["url"]
            self.assertIn("元数据", extract.document(item)["warning"])

    def test_relevance_rejects_conflicting_year(self):
        query = '蓝鲸 数据 "海洋" 2025'
        right = dict(lead(), title="蓝鲸 数据 2025", snippet="海洋")
        wrong = dict(lead(), title="蓝鲸 数据 2023", snippet="孤立日期")
        self.assertGreater(retrieval.quality(query, right), retrieval.quality(query, wrong))

    def test_robots_denial_cached(self):
        with patch.object(research, "search", return_value=([lead()], [])), patch.object(
            research, "report"
        ), patch.object(
            research, "CrawlPolicy", side_effect=WebError("无法确认站点抓取许可 (robots.txt HTTP 403)")
        ) as policy:
            for _ in range(2):
                result = research.research(["蓝鲸"], 1)
                self.assertFalse(result["pages"])
            self.assertEqual(policy.call_count, 1)
            self.assertTrue(result["errors"][0]["cached"])

    def test_benchmark_only_filter(self):
        self.assertFalse(retrieval.excluded("xbench-evals"))
        with patch.dict(os.environ, {"PI_WEB_BENCH": "v2"}):
            self.assertFalse(retrieval.excluded("https://xbench.org/about"))
            self.assertTrue(retrieval.excluded("https://example.org/xbench%2Devals"))
            with patch.object(worker, "read") as read, self.assertRaises(ValueError):
                worker.run({"action": "open", "url": "https://example.org/deepsearch-2510"})
            read.assert_not_called()

    def test_empty_snippet_search_keeps_diagnostics(self):
        with patch.object(research, "bing", return_value=[]):
            data = worker.run({"action": "search", "query": "蓝鲸", "verify": False, "engine": "bing"})
        self.assertEqual(data["results"], [])
        self.assertEqual(data["trace"][0]["state"], "empty")
        self.assertIn("bing 无匹配结果", data["warnings"])

    def test_snippet_only_skips_fetch(self):
        with patch.object(worker, "search", return_value=([lead()], [])), patch.object(
            worker, "research"
        ) as reader:
            data = worker.run({"action": "search", "query": "蓝鲸", "verify": False})
            self.assertEqual(data["results"][0], lead())
            reader.assert_not_called()

    def test_auto_read_returns_original_and_other_leads(self):
        with patch.object(research, "search", return_value=([lead(), lead(1)], [])), patch.object(
            research, "report"
        ), patch.object(research, "CrawlPolicy"), patch.object(
            research, "read", return_value=extract.document(response("蓝鲸" * 60, "/0"))
        ) as fetch:
            result = worker.run({"action": "search", "query": "蓝鲸"})
            self.assertEqual(len(result["results"]), 2)
            self.assertEqual(result["pages"][0]["requestedUrl"], lead()["url"])
            self.assertEqual(fetch.call_count, 1)

    def test_pdf_allowance_only_on_explicit_document(self):
        with patch.object(extract, "request", return_value=response("hello")) as download:
            extract.read(lead()["url"])
            self.assertTrue(download.call_args.kwargs["pdf"])
            extract.read(lead()["url"], check=Mock())
            self.assertFalse(download.call_args.kwargs["pdf"])
