"""Read-only source catalog and bounded public lookups. No model-supplied URLs."""

import base64
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlencode, urlsplit

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from extract import read
from network import CrawlPolicy, WebError, clean_url, request, require_ok
from research import query_text, safe_detail, search
from retrieval import excluded


def public_url(value):
    url = clean_url(value)
    u = urlsplit(url)
    if (
        u.scheme != "https"
        or u.query
        or re.search(r"\\|[?#%]|(?:^|/)\.{1,2}(?:/|$)", unquote(u.path))
        or re.search(r"/(?:login|signin|logout|auth|checkout|unsubscribe)(?:/|$)", u.path, re.I)
        or excluded(url)
    ):
        raise WebError("定向来源需要不带参数的公开 HTTPS 地址")
    return url


def normalize(src):
    if isinstance(src, str):
        src = dict(url=src)
    if not isinstance(src, dict):
        raise ValueError("来源必须是网址或对象")
    repo = src.get("repository") or src.get("repo")
    kind = str(src.get("type", "github" if repo else "documentation")).lower()
    priority = src.get("priority", 50)
    if type(priority) is not int:
        raise ValueError("priority 应为整数")
    if kind in ("github", "github_repo", "repository", "repo"):
        repo = str(repo or src.get("url", "")).removeprefix("https://github.com/").strip("/").removesuffix(".git")
        if not re.fullmatch(r"[\w-]{1,100}/[\w.-]{1,100}", repo, re.ASCII) or repo.split("/")[1] in (".", ".."):
            raise ValueError("GitHub 来源需要 owner/repo")
        return dict(type="github", url="https://github.com/" + repo, priority=priority)
    kind = {"docs": "documentation", "doc": "documentation", "official": "documentation",
            "web": "website", "url": "website", "forum": "community"}.get(kind, kind)
    if kind not in ("documentation", "community", "profile", "website", "wiki", "article", "blog", "reference"):
        raise ValueError("不支持的来源类型")
    return dict(type=kind, url=public_url(src.get("url", "")), priority=priority)


def catalogue(text):
    import yaml

    class Loader(yaml.SafeLoader):
        # Configuration is data. Don't expand graphs or silently replace keys.
        def compose_node(self, parent, index):
            if self.check_event(yaml.AliasEvent):
                raise ValueError("请展开 YAML 别名")
            return super().compose_node(parent, index)

        def construct_mapping(self, node, deep=False):
            obj = super().construct_mapping(node, deep)
            if len(obj) != len(node.value):
                raise ValueError("YAML 含重复键")
            return obj

    try:
        data = yaml.load(text, Loader=Loader)
    except yaml.YAMLError as e:
        mark = getattr(e, "problem_mark", None)
        raise ValueError("YAML 格式错误" + (f"（第 {mark.line + 1} 行）" if mark else "")) from None
    domains = data.get("domains") if isinstance(data, dict) else None
    if not isinstance(domains, dict) or not domains:
        raise ValueError("需要非空 domains 映射")
    result = []
    for number, (key, domain) in enumerate(domains.items(), 1):
        if not isinstance(domain, dict) or not re.fullmatch(r"[\w.+-]{1,80}", str(key)):
            raise ValueError(f"第 {number} 项领域名称或结构无效")
        if domain.get("enabled") is False:
            continue
        words = domain.get("keywords", [])
        sources = domain.get("sources")
        if not isinstance(words, list) or not all(
            isinstance(w, str) and 0 < len(w.strip()) <= 100 and not re.search(r"[\x00-\x1f]", w)
            for w in words
        ):
            raise ValueError(f"第 {number} 项 keywords 应为短字符串数组")
        if not isinstance(sources, list) or not sources:
            raise ValueError(f"第 {number} 项需要非空 sources 数组")
        checked = []
        for i, source in enumerate(sources, 1):
            if isinstance(source, dict) and source.get("enabled") is False:
                continue
            try:
                checked.append(normalize(source))
            except ValueError as e:
                raise ValueError(f"第 {number} 项来源 {i} 无效，{e}") from None
        if checked:
            result.append(dict(name=str(key), keywords=[w.strip() for w in words],
                               sources=sorted(checked, key=lambda s: -s["priority"]),
                               fallback=domain.get("fallback") == "public_search"))
    return result


def within(root, target):
    base, dest = urlsplit(root), urlsplit(public_url(target))
    return base.netloc == dest.netloc and (
        dest.path == base.path or dest.path.startswith(base.path.rstrip("/") + "/")
    )


def github(repo, terms):
    def api(path):
        url = "https://api.github.com/" + path

        def pinned(hop):
            if hop != url:
                raise WebError("拒绝 GitHub API 跳转")

        return json.loads(require_ok(request(url, limit=1500000, check=pinned, timeout=6)).data)

    def page(url, title, body):
        return dict(url=url, title=title, mime="text/plain", rendered=False, truncated=False,
                    retrieved=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    lines=[title, *body[:24000].splitlines()[:500]], links=[])

    prefix = "https://github.com/" + repo + "/"
    pages, notes = [], []
    try:
        # The search API returns issue and pull request bodies, not just snippets.
        data = api("search/issues?" + urlencode(dict(q=f"repo:{repo} {terms} in:title,body", per_page=4)))
        for item in data["items"]:
            url = item["html_url"]
            if not re.fullmatch(re.escape(prefix) + r"(?:pull|issues)/\d+", url, re.I):
                continue
            if item.get("body"):
                pages.append(page(url, item["title"], item["body"]))
    except Exception as e:
        notes.append("GitHub Issues/PR " + safe_detail(e))
    if not pages:
        try:
            data = api("repos/" + repo + "/readme")
            if not data["html_url"].lower().startswith(prefix.lower() + "blob/"):
                raise WebError("README 地址不属于指定仓库")
            body = base64.b64decode(data["content"]).decode("utf-8")
            pages.append(page(public_url(data["html_url"]), "README", body))
        except Exception as e:
            notes.append("GitHub README " + safe_detail(e))
    return pages, notes


def lookup(args):
    # Terms are selected from configuration. The free-text focus only ranks
    # already discovered links locally and is never sent to a search provider.
    terms = query_text(args["terms"])
    if re.search(r"[:@/\\]|https?|\b(?:sk-|ghp_)", terms, re.I):
        raise WebError("只允许公开术语")
    source = args.get("source")
    if not source:
        hits, notes = search(terms, 4)
        return dict(results=hits, warnings=notes)
    kind = source["type"]
    root = public_url(source["url"])
    notes = []
    if kind == "github":
        repo = normalize(dict(type=kind, url=root))["url"].split("github.com/")[1]
        pages, notes = github(repo, terms)
    else:
        def pinned(hop):
            if not within(root, hop):
                raise WebError("跳转超出指定来源范围")

        pages = []
        try:
            pages.append(read(root, check=pinned))
        except Exception as e:
            notes.append(safe_detail(e))
        # A directory landing page is often only an index. Follow at most
        # one relevant static link, below the same configured path.
        if kind != "profile" and urlsplit(root).path.endswith("/"):
            candidates = {}
            words = re.findall(r"[\w.-]{3,80}", args.get("focus", "") + " " + terms)[:32]

            def collect(url, title):
                try:
                    url = public_url(url)
                    if url == root or not within(root, url):
                        return
                    text = (title + " " + unquote(url[len(root):])).casefold()
                    score = sum(min(24, len(w)) for w in set(words) if w.casefold() in text)
                    if score:
                        candidates[url] = score
                except ValueError:
                    pass

            for link in pages[0]["links"] if pages else []:
                collect(link["url"], link["text"])
            if not candidates and kind == "community" and not any("要求验证" in note for note in notes):
                hits, warnings = search(terms, 5, domain=urlsplit(root).hostname)
                notes.extend(warnings)
                for hit in hits:
                    collect(hit["url"], hit["title"])
            if candidates:
                try:
                    target = max(candidates, key=candidates.get)
                    def same_site(url, **kwargs):
                        def verify(hop):
                            if urlsplit(hop).netloc != urlsplit(root).netloc or not hop.startswith("https://"):
                                raise WebError("拒绝站外抓取策略跳转")

                        return request(url, check=verify, **kwargs)

                    policy = CrawlPolicy(root, download=same_site)

                    def follow(hop):
                        pinned(hop)
                        policy.check(hop)

                    pages.insert(0, read(target, check=follow))
                except Exception as e:
                    notes.append(safe_detail(e))
    return dict(pages=[p for p in pages if not p["rendered"] and not p.get("metadataOnly")
                       and not excluded(" ".join([p["url"], p["title"], *p["lines"]]))],
                warnings=notes)


if __name__ == "__main__":
    try:
        print(json.dumps(catalogue(sys.stdin.read()), ensure_ascii=False))
    except ImportError:
        sys.exit("解析知识源需要 PyYAML")
    except ValueError as e:
        sys.exit(str(e)[:180])
    except Exception:
        sys.exit("知识源配置结构无效")
