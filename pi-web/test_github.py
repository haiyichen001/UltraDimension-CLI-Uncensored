"""Offline GitHub provider, scope, provenance and file extraction regressions."""

import json
import os
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import extract
import github_public
import network
import research
import worker


ROOT = "https://github.com/example/lib"


def api(data, status=200, headers=None):
    return network.Response("https://api.github.com/", status, headers or {}, json.dumps(data).encode())


def blob(lines, url=ROOT + "/blob/main/lib.py"):
    data = {"payload": {"codeViewBlobLayoutRoute.StyledBlob": {"rawLines": lines}, "other": "unrelated-state"}}
    html = ('<title>lib.py</title><main>Repository navigation</main>'
            '<script type="application/json" data-target="react-app.embeddedData">' + json.dumps(data) + "</script>")
    return network.Response(url, 200, {"content-type": "text/html"}, html.encode())


class GitHub(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for mock in (
            patch.dict(os.environ, PI_WEB_STATE=os.path.join(folder.name, "state.db"), PI_WEB_BENCH=""),
            patch("socket.getaddrinfo", side_effect=AssertionError("unexpected network")),
            patch.object(research, "report"),
        ):
            mock.start()
            self.addCleanup(mock.stop)

    def test_exact_repo_does_not_spend_search_quota_or_claim_a_read(self):
        network.ttl("github", 90)
        with patch.object(github_public, "request") as api_request, patch.object(research, "read") as read:
            for q in ("GitHub example/lib", "example/lib", ROOT, "repo:example/lib", "example/lib site:github.com"):
                result = worker.run(dict(action="search", query=q, verify=False))
                self.assertEqual([r["url"] for r in result["results"]], [ROOT])
                self.assertFalse(result["trace"][0]["requested"])
                self.assertNotIn("pages", result)
            self.assertEqual(research.search("example/lib#12")[0][0]["url"], ROOT + "/issues/12")
            for path in ("/issues/12", "/pull/7", "/blob/main/src/lib.py"):
                self.assertEqual(research.search(ROOT + path)[0][0]["url"], ROOT + path)
            api_request.assert_not_called()
            read.assert_not_called()

    def test_domain_filter_survives_provider_fallback(self):
        network.ttl("github", 90)
        hits = [dict(title="atlas", url=url, engine="Exa", snippet="")
                for url in ("https://example.org/atlas", ROOT)]
        with patch.object(research, "exa", return_value=hits):
            result, notes = research.search("atlas site:github.com")
            self.assertEqual([h["url"] for h in result], [ROOT])
            self.assertIn("限流暂停", notes[0])

    def test_scoped_issues_keep_qualifiers_and_drop_other_hosts_repos_and_types(self):
        q = "repo:example/lib is:issue is:open hydration"
        urls = [ROOT + "/issues/4", ROOT + "/pull/5", ROOT + "-fork/issues/6",
                ROOT + "/issues/7?extra", "https://example.org/example/lib/issues/8"]
        data = dict(items=[dict(html_url=url, title="Hydration behavior", body=None) for url in urls],
                    incomplete_results=True)
        with patch.object(github_public, "request", return_value=api(data)) as fetch:
            trace = []
            hits, notes = research.search(q, trace=trace, deep=True)
            self.assertEqual([h["url"] for h in hits], [urls[0]])
            self.assertIn("不完整", notes[0])
            self.assertEqual([e["engine"] for e in trace], ["github"])
            url = urlsplit(fetch.call_args.args[0])
            self.assertEqual((url.netloc, url.path), ("api.github.com", "/search/issues"))
            self.assertEqual(parse_qs(url.query)["q"], [q])
            self.assertTrue(fetch.call_args.kwargs["single"])
            hits, _ = research.search("example/lib PR hydration", engine="github")
            self.assertEqual([h["url"] for h in hits], [urls[1]])

    def test_file_lookup_pins_commit_escapes_paths_and_preserves_exact_match(self):
        paths = ["src/lib.py", "lib.py", "src/../lib.py", "a #/lib.py", "lib.py.bak"]
        tree = [dict(type="blob", path=p) for p in paths] + [dict(type="tree", path="lib.py")]
        data = dict(sha="a" * 40, tree=tree, truncated=True)
        prefix = ROOT + "/blob/" + data["sha"] + "/"
        with patch.object(github_public, "request", return_value=api(data)) as fetch, \
                patch.object(research, "CrawlPolicy"), \
                patch.object(extract, "request", side_effect=lambda url, **kw: blob(["x = 1"], url)) as read:
            result = worker.run(dict(action="search", query="repo:example/lib path:lib.py"))
            self.assertEqual(fetch.call_args.args[0], "https://api.github.com/repos/example/lib/git/trees/HEAD?recursive=1")
            self.assertIn("部分文件树", result["warnings"][0])
            self.assertEqual([h["url"] for h in result["results"]],
                             [prefix + p for p in ("lib.py", "a%20%23/lib.py", "src/lib.py", "lib.py.bak")])
            self.assertEqual(result["pages"][0]["lines"], ["x = 1"])
            self.assertEqual(result["pages"][0]["gaps"], {})
            read.assert_called_once()

    def test_moved_tree_uses_numeric_route_and_pins_new_canonical_repository(self):
        sha = "a" * 40
        path = "https://api.github.com/repositories/314/git/trees/HEAD?recursive=1"
        data = dict(sha=sha, url="https://api.github.com/repos/new/lib/git/trees/" + sha,
                    tree=[dict(type="blob", path="lib.py")])
        moved = api({}, 301, {"location": path})
        with patch.object(github_public, "request", side_effect=[moved, api(data)]) as fetch:
            hits, notes = research.search("repo:example/lib path:lib.py")
            self.assertEqual(hits[0]["url"], f"https://github.com/new/lib/blob/{sha}/lib.py")
            self.assertIn("example/lib → new/lib", notes[0])
            self.assertEqual(fetch.call_args.args[0], path)
            self.assertTrue(all(call.kwargs["single"] for call in fetch.call_args_list))

    def test_moved_tree_rejects_foreign_or_changed_endpoints_chains_and_sha_mismatch(self):
        path = "https://api.github.com/repositories/314/git/trees/HEAD?recursive=1"
        moved = api({}, 301, {"location": path})
        plan = github_public.parse("repo:example/lib path:lib.py")
        for location in (path.replace("api.github.com", "example.org"), path + "&extra=true",
                         path.replace("314", "other"), path.replace("HEAD", "main")):
            with self.subTest(location=location), patch.object(
                    github_public, "request", return_value=api({}, 301, {"location": location})) as fetch:
                with self.assertRaisesRegex(network.WebError, "迁移地址"):
                    list(github_public.search(plan, 3, []))
                self.assertEqual(fetch.call_count, 1)
        wrong = api(dict(sha="a" * 40, url="https://api.github.com/repos/new/lib/git/trees/" + "b" * 40))
        for reply in (moved, wrong):
            with patch.object(github_public, "request", side_effect=[moved, reply]) as fetch:
                with self.assertRaises(network.WebError):
                    list(github_public.search(plan, 3, []))
                self.assertEqual(fetch.call_count, 2)

    def test_sha256_tree_and_invalid_identifiers(self):
        for length in (39, 41, 63, 64, 65):
            sha = "b" * length
            data = dict(sha=sha, tree=[dict(type="blob", path="test.py")])
            with self.subTest(length=length), patch.object(github_public, "request", return_value=api(data)):
                hits, notes = research.search("repo:example/lib path:test.py")
                if length == 64:
                    self.assertEqual(hits[0]["url"], ROOT + "/blob/" + sha + "/test.py")
                else:
                    self.assertFalse(hits)
                    self.assertIn("文件树版本", notes[0])

    def test_cooldown_is_separate_from_tree_and_direct_access(self):
        limited = api({}, 403, {"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1300"})
        with patch.object(github_public.time, "time", return_value=1000), \
                patch.object(github_public, "request", side_effect=[limited, api(dict(sha="b"*40, tree=[]))]) as fetch:
            trace = []
            for q in ("repo:example/lib term", "repo:example/lib is:pr topic", "example/lib", "repo:example/lib path:lib"):
                research.search(q, trace=trace)
            self.assertEqual([e["state"] for e in trace], ["limited", "cooldown", "ok", "empty"])
            self.assertEqual(network.ttl("github"), 300)
            self.assertEqual(fetch.call_count, 2)

    def test_no_credential_or_malformed_scope_leaves_worker(self):
        with patch.object(github_public, "request") as fetch:
            for q in ("repo:../lib path:tmp", "repo:example/lib repo:other/lib", "repo:example/lib path:",
                      "github_pat_" + "x" * 24, "ghp_" + "x" * 24, "https://user@example.org/"):
                with self.subTest(query=q), self.assertRaises(network.WebError):
                    research.search(q, engine="github")
            fetch.assert_not_called()

    def test_scoped_read_checks_robots_and_rejects_cross_repo_redirects(self):
        def redirect(url, check, **kwargs):
            check(url)
            check(ROOT + "-fork")
            self.fail("cross-repository redirect")

        with patch.object(research, "CrawlPolicy") as policy, patch.object(extract, "request", side_effect=redirect):
            result = worker.run(dict(action="search", query="GitHub example/lib", deep=True))
            self.assertFalse(result["pages"])
            self.assertIn("跨仓库", result["errors"][0]["error"])
            policy.return_value.check.assert_called_once_with(ROOT)

    def test_static_source_preserves_line_numbers_and_excludes_application_state(self):
        lines = ["def answer():", "", "    return 42"]
        with patch.object(extract, "request", return_value=blob(lines)) as fetch:
            page = extract.read(ROOT + "/blob/main/lib.py")
            fetch.assert_called_once()
        self.assertEqual(page["lines"], lines)
        self.assertNotIn("unrelated-state", str(page))
        self.assertFalse(page["rendered"])
        self.assertTrue(extract.document(blob(["x"] * 8001))["truncated"])
        self.assertEqual(extract.document(blob(lines), selector="main")["lines"], ["Repository navigation"])
        self.assertEqual(extract.document(blob(lines, "https://example.org/blob/main/lib.py"))["lines"],
                         ["Repository navigation"])
        for invalid in (None, [], ["one\ntwo"], [False]):
            with self.assertRaisesRegex(network.WebError, "文件源码"):
                extract.document(blob(invalid))

    def test_readme_before_navigation_preserves_file_links(self):
        html = ('<main><a href="/example/lib/blob/main/lib.py">File</a>'
                '<article class="markdown-body entry-content">Getting started</article></main>')
        page = extract.document(network.Response(ROOT, 200, {"content-type": "text/html"}, html.encode()))
        self.assertEqual(page["lines"], ["Getting started"])
        self.assertEqual(page["links"][0]["url"], ROOT + "/blob/main/lib.py")
