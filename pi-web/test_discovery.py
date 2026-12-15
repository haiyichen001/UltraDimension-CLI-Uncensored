"""Offline public discovery, source scope and attribution tests."""

import gzip
import json
import os
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import discovery
import extract
import network
import research
import site_index
import worker
from test_web import response


def data(obj):
    return response(json.dumps(obj), ctype="application/json")


class Discovery(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for mock in (patch.dict(os.environ, PI_WEB_STATE=os.path.join(tmp.name, "test.db")),
                     patch("socket.getaddrinfo", side_effect=AssertionError("unexpected network")),
                     patch.object(research, "report")):
            mock.start()
            self.addCleanup(mock.stop)

    def test_routing_and_explicit_repository_scope(self):
        for query, channel in (("PyPI requests", "pypi"), ("npm vue", "npm"), ("GitLab demo", "gitlab"),
                               ("B站 动画", "bili"), ("Stack Overflow yield", "stack"),
                               ("hugging face datasets atlas", "datasets"), ("HF atlas", "hf"),
                               ("arxiv oceans", "arxiv"), ("東京の公園", "yahoojp")):
            self.assertEqual(research.channels(query, "", False)[0], channel)
        self.assertEqual(research.channels("repo:example/lib is:issue npm", "", True), ["github"])
        self.assertNotIn("bili", research.channels("B站 动画", "example.org", True))
        with patch.object(discovery, "request") as get, patch.object(research, "exa") as exa:
            hits, _ = research.search("PyPI python_dateutil")
            self.assertEqual(hits[0]["url"], "https://pypi.org/project/python-dateutil/")
            self.assertEqual(research.search("example/lib", engine="wide")[0][0]["engine"], "GitHub")
            get.assert_not_called()
            exa.assert_not_called()

    def test_wide_fuses_nonempty_results_and_schedules_different_hosts(self):
        def hit(name, n):
            return discovery.lead(name, "https://" + name + ".example.org/" + str(n), "atlas")
        trace = []
        with patch.object(research, "exa", return_value=[hit("a", 1), hit("a", 2)]), \
                patch.object(research, "bing", return_value=[hit("b", 1)]), \
                patch.object(research, "so", side_effect=network.Throttled("300")), \
                patch.object(research, "ddg", return_value=[]), patch.object(research, "wiki", return_value=[]), \
                patch.dict(discovery.PROVIDERS, yahoojp=lambda q, n: [hit("c", 1)]):
            items, _ = research.search("atlas", 3, engine="wide", trace=trace)
        self.assertEqual(len(trace), 6)
        self.assertEqual(len({urlsplit(i["url"]).hostname for i in items}), 3)
        self.assertTrue(network.ttl("so"))

    def test_hub_excludes_hidden_projects_and_normalizes_the_source_label(self):
        rows = [dict(id="demo/atlas"), dict(id="demo/private", private=True),
                dict(id="demo/other", gated="manual"), dict(id="../invalid"), dict(id="demo/disabled", disabled=True)]
        with patch.object(discovery, "request", return_value=data(rows)) as get:
            hits, _ = research.search("Hugging Face datasets atlas", engine="datasets")
            self.assertEqual([h["url"] for h in hits], ["https://huggingface.co/datasets/demo/atlas"])
            self.assertEqual(parse_qs(urlsplit(get.call_args.args[0]).query)["search"], ["atlas"])
            self.assertTrue(get.call_args.kwargs["single"])
            self.assertFalse(research.search("atlas", domain="example.org", engine="hf")[0])

    def test_papers_preserve_ids_and_only_offer_public_links(self):
        feed = '<feed xmlns="urn:atom"><entry><id>http://arxiv.org/abs/2401.12345v2</id><title>Ocean</title>' \
               '<summary>water</summary></entry><entry><id>https://example.org/bad</id></entry></feed>'
        rows = [dict(title="Ocean", best_oa_location=dict(is_oa=True, pdf_url="https://example.org/a.pdf")),
                dict(title="Unpublished", best_oa_location=dict(is_oa=False, pdf_url="https://example.org/b.pdf"))]
        with patch.object(discovery, "request", side_effect=[response(feed), data(dict(results=rows))]):
            self.assertEqual([h["url"] for h in discovery.arxiv("Ocean", 3)], ["https://arxiv.org/abs/2401.12345v2"])
            self.assertEqual([h["url"] for h in discovery.openalex("Ocean", 3)], ["https://example.org/a.pdf"])

    def test_npm_metadata_omits_tarballs_and_handles_scoped_names(self):
        info = {"name": "@sample/tool", "version": "1", "description": "demo", "dist": {"tarball": "hidden"}}
        with patch.object(discovery, "request", return_value=data({"objects": [{"package": info}]})):
            hit = next(discovery.npm("tool", 2))
        doc = data(info)
        doc.url = hit["url"]
        page = extract.document(doc)
        self.assertTrue(page["metadataOnly"])
        self.assertIn("@sample/tool", page["title"])
        self.assertNotIn("hidden", str(page))

    def test_api_posts_are_loaded_only_for_verified_search(self):
        question = dict(question_id=12, title="yield in Python", body="<p>question text</p>", answer_count=1)
        answer = dict(question_id=12, answer_id=35, body="<p>" + "Python yield behavior " * 9 + "</p>",
                      owner=dict(display_name="author"), content_license="CC BY-SA")
        wrong = dict(answer, question_id=13, body="foreign answer")
        results = data(dict(items=[question]))
        with patch.object(discovery, "request", side_effect=[results, results, results, data(dict(items=[answer, wrong]))]) as get:
            args = dict(action="search", engine="stack", query="yield")
            self.assertNotIn("pages", worker.run(dict(args, verify=False)))
            self.assertEqual(get.call_count, 1)
            page = worker.run(args)["pages"][0]
            self.assertIn("author", str(page["lines"]))
            self.assertNotIn("foreign answer", str(page["lines"]))
            self.assertIn("API", page["warning"])
            self.assertTrue(all(urlsplit(call.args[0]).hostname == "api.stackexchange.com" for call in get.call_args_list))
            with self.assertRaises(network.WebError):
                discovery.question("https://example.org/questions/12")

    def test_gitlab_uses_only_a_matching_public_readme(self):
        project = dict(path_with_namespace="group/sample", default_branch="main", visibility="public",
                       readme_url="https://gitlab.com/group/sample/-/blob/main/README.md")
        rows = [project, dict(project, visibility="private"), dict(project, readme_url="https://example.org/")]
        with patch.object(discovery, "request", side_effect=[data(rows), response("Public readme " * 8)]) as get:
            hits = list(discovery.gitlab("sample", 5))
            self.assertEqual([h["url"] for h in hits], [project["readme_url"], "https://gitlab.com/group/sample"])
            self.assertIn("Public readme", discovery.gitlab_readme(hits[0]["url"])["lines"][0])
            self.assertIn("projects/group%2Fsample/repository/files/README.md/raw?ref=main", get.call_args.args[0])
            with self.assertRaises(network.WebError):
                discovery.gitlab_readme(hits[1]["url"] + "/-/blob/main/another-file")

    def test_regional_search_ignores_tracking_and_foreign_video_links(self):
        web = '<ol><li><a href="https://example.org/page">東京</a><div>案内</div></li></ol>'
        video = '<a href="//www.bilibili.com/video/BV1234567890/"><h3 title="教程"></h3></a>'
        with patch.object(discovery, "request", side_effect=[response(web), response(video + video.replace(
                "www.bilibili.com", "example.org")), response("<title>安全验证</title>")]):
            self.assertEqual(next(discovery.yahoojp("東京", 1))["snippet"], "案内")
            self.assertEqual([h["title"] for h in discovery.bili("教程", 3)], ["教程"])
            with self.assertRaises(network.Throttled):
                list(discovery.bili("教程", 3))

    def test_site_indexes_follow_one_level_obey_robots_and_never_send_keywords(self):
        robots = "User-agent: *\nDisallow: /blocked.xml\nSitemap: https://example.org/root.xml"
        root = "<sitemapindex>" + "".join("<sitemap><loc>" + path + "</loc></sitemap>" for path in
            ["/blocked.xml", "https://other.example.org/outside.xml", "/sub.xml.gz"]) + "</sitemapindex>"
        body = "<urlset>" + "".join("<url><loc>" + path + "</loc></url>" for path in
            ["/atlas", "/login/atlas", "/atlas?param=1", "https://other.example.org/atlas"]) + "</urlset>"
        rules = network.CrawlPolicy("https://example.org", lambda *a, **k: response(robots))
        def read(url, check, **kw):
            check(url)
            self.assertNotIn("atlas", url)
            self.assertTrue(kw["single"])
            return response({"/root.xml": root, "/sub.xml.gz": gzip.compress(body.encode())}[urlsplit(url).path])
        with patch.object(network.time, "sleep"), patch.object(site_index, "request", side_effect=read):
            hits = site_index.search("atlas", 3, "example.org", rules)
        self.assertEqual([h["url"] for h in hits], ["https://example.org/atlas"])
        with self.assertRaises(network.WebError):
            list(site_index.parse(gzip.compress(b"a" * 6_000_001)))
        with self.assertRaises(network.WebError):
            list(site_index.parse(b"<!DOCTYPE rss><rss/>"))

    def test_site_mode_reads_atom_locally_and_does_not_fan_out(self):
        home = '<link rel="alternate" type="application/atom+xml" href="/feed"/>'
        feed = '<feed xmlns="urn:atom"><entry><title>蓝鲸</title><link href="/article"/></entry></feed>'
        with patch.object(site_index, "request", side_effect=[response("", status=404), response(home), response(feed)]), \
                patch.object(network, "request") as external, patch.object(research, "exa") as exa, \
                patch.object(research, "CrawlPolicy", return_value=network.CrawlPolicy(
                    "https://example.org", lambda *a, **k: response(""))), \
                patch.object(research, "read", return_value=extract.document(response("蓝鲸" * 60, "/article"))):
            result = worker.run(dict(action="research", queries=["蓝鲸 site:example.org"], engine="site"))
            self.assertEqual(result["pages"][0]["url"], "https://example.org/article")
            self.assertEqual(result["pages"][0]["engine"], "RSS/Atom")
            exa.assert_not_called()
            external.assert_not_called()
        with self.assertRaises(network.WebError):
            research.search("蓝鲸", engine="site")
