"""Deterministic checks for the local catalog and public source boundaries."""
import json
import unittest
from unittest.mock import patch

import knowledge
import network
import worker


class TestKnowledge(unittest.TestCase):
    def test_catalogue(self):
        domains = knowledge.catalogue("""
domains:
  vue:
    keywords: [Vue, watchEffect]
    sources:
      - {type: github, repository: vuejs/core, priority: 80}
      - {type: documentation, url: https://vuejs.org/api/, priority: 100}
      - {type: community, url: https://example.org/forum/, enabled: false}
    fallback: public_search
""")
        d = domains[0]
        self.assertTrue(d["fallback"])
        self.assertEqual([s["url"] for s in d["sources"]],
                         ["https://vuejs.org/api/", "https://github.com/vuejs/core"])
        for invalid in ["domains: {}", "domains: []", "domains: &x [*x]", "domains: !invalid {}",
                        "domains: {}\ndomains: {}", "domains: {pi: {keywords: bad}}"]:
            with self.assertRaises(ValueError):
                knowledge.catalogue(invalid)

    def test_bounds(self):
        base = "https://example.org/docs/"
        for bad in ["https://example.org/docs-fake", "https://elsewhere.test/docs/",
                    "http://example.org/docs/", base+"../../other", base+"%2e%2e/other",
                    base+"%252e%252e/other", base+"?q=test", base+"login", "file:///private"]:
            try:
                self.assertFalse(knowledge.within(base, bad))
            except network.WebError:
                pass
        self.assertTrue(knowledge.within(base, base+"nested/chapter"))
        with self.assertRaises(ValueError):
            knowledge.normalize(dict(type="github", repository="../fake/test"))

    def test_follow_one_link_without_leaking_focus(self):
        base = "https://example.org/docs/"
        source = dict(type="community", url=base)

        def read(url, check):
            check(url)
            return dict(url=url, rendered=False, title="Vue API", lines=["watchEffect reference"], links=[])

        hits = [dict(url=base+"watchEffect", title="watchEffect"),
                dict(url="https://example.org/other", title="watchEffect private-keyword")]
        with patch.object(knowledge, "CrawlPolicy") as policy, patch.object(knowledge, "read", side_effect=read), \
                patch.object(knowledge, "search", return_value=(hits, [])) as search:
            result = worker.run(dict(action="knowledge", source=source, terms="Vue", focus="watchEffect private-keyword"))
            self.assertEqual(result["pages"][0]["url"], base+"watchEffect")
            search.assert_called_once_with("Vue", 5, domain="example.org")
            policy.return_value.check.assert_called_once_with(base+"watchEffect")

    def test_github_cannot_return_another_repository_or_follow_redirects(self):
        root = "https://github.com/example/lib"

        def api(url, check, **kwargs):
            check(url)
            with self.assertRaises(network.WebError):
                check("https://example.org/")
            items = [dict(html_url=root+path, title="watchEffect", body="watchEffect behavior")
                     for path in ["/pull/2", "/issues/3", "-other/issues/5", "/settings/5"]]
            return network.Response(url, 200, {}, json.dumps(dict(items=items)).encode())

        with patch.object(knowledge, "request", side_effect=api) as request:
            result = worker.run(dict(action="knowledge",source=dict(type="github",url=root),
                                     terms="watchEffect",focus="private-keyword"))
            self.assertNotIn("private-keyword", request.call_args.args[0])
            self.assertEqual([p["url"] for p in result["pages"]], [root+"/pull/2",root+"/issues/3"])

    def test_public_fallback_is_only_leads(self):
        with patch.object(knowledge, "search", return_value=([{"url": "https://example.org/"}], [])) as search:
            result = knowledge.lookup(dict(terms="Vue",focus="private-keyword"))
            self.assertNotIn("pages", result)
            search.assert_called_once_with("Vue", 4)
