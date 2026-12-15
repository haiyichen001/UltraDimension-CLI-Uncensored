"""Rank public leads. Persist only service delays and hashed, short-lived access failures."""

from email.utils import parsedate_to_datetime
from hashlib import sha256
import math
import json
import os
import re
import time
import unicodedata
from urllib.parse import urlencode, urlsplit, unquote, quote, unquote_plus, parse_qs
from lxml import html
from extract import flat, decode
from network import request, require_ok, WebError, Throttled, ttl


def delay(retry):
    try:
        if re.fullmatch(r"[0-9]{1,10}", retry.strip()):
            return max(60, int(retry))
        return max(60, math.ceil(parsedate_to_datetime(retry).timestamp() - time.time()))
    except (TypeError, ValueError, OverflowError, OSError):
        return 1800


def failure_key(url):
    return "blocked/" + sha256(url.encode()).hexdigest()


def terms(text):
    words = set()
    normalized = unicodedata.normalize("NFKC", text).casefold()
    for word in re.findall(r"[\u3400-\u9fff]+|[a-z0-9]{2,}", normalized):
        if word.isascii():
            words.add(word)
        else:
            words.update(word[i : i + 2] for i in range(len(word) - 1))
    return words


def quality(q, hit):
    words = terms(re.sub(r"(?i)\bsite:\S+", "", q))
    if not words:
        return 1
    title = terms(hit["title"])
    body = title | terms(hit.get("snippet", ""))
    overlap = (0.32 * len(words & title) + 0.68 * len(words & body)) / len(words)
    # A wrong year or a missing quoted name should not win on generic words alone.
    years = {x for x in words if re.fullmatch(r"(?:19|20)\d{2}", x)}
    if years and years.isdisjoint(body) and any(re.fullmatch(r"(?:19|20)\d{2}", x) for x in body):
        overlap *= 0.55
    literal = (hit["title"] + " " + hit.get("snippet", "")).casefold()
    for phrase in re.findall(r'["“]([^"”\n]{2,80})["”]', q)[:3]:
        if phrase.casefold() not in literal:
            overlap *= 0.6
    return round(overlap, 4)


def sources(query, domain=""):
    """Keep domain-restricted and time-sensitive searches on the general providers."""
    general = ["exa", "so", "bing", "ddg"]
    scope = re.search(r"(?i)(?:^|\s)site:([^\s/]+)", query)
    host = domain or (scope[1].lower() if scope else "")
    if host == "github.com" or (not host and re.search(r"(?i)(?<![a-z0-9])github(?![a-z0-9])|开源仓库|开源项目", query)):
        return ["github", *general]
    if host == "news.ycombinator.com" or (not host and re.search(r"(?i)(?<![a-z0-9])hacker\s*news(?![a-z0-9])", query)):
        return ["hn", *general]
    if domain or re.search(
        r"(?i)(?:\bsite:|https?://|官网|官方文档|今天|今日|最新|实时|新闻|天气|股价|票价|\b(?:now|weather|latest|today|official|news)\b)",
        query,
    ):
        return general
    if re.search(
        r"(?i)论文|期刊|文献|著者|\b(?:doi|arxiv|journal|proceedings|paper|neurips|icml|cvpr)\b|10\.\d{4,9}/",
        query,
    ):
        return ["exa", "crossref", *general[1:], "wiki"]
    return [*general, "wiki"]


def ddg(query, count):
    """Only use organic links from the public HTML results. Never fetch a tracking redirect."""
    r = request("https://html.duckduckgo.com/html/?" + urlencode({"q": query}), limit=2_000_000,
                timeout=6, single=True)
    if r.status in (202, 403) or b"anomaly-modal" in r.data or b"challenge-form" in r.data:
        raise Throttled("1800", "搜索页要求验证，暂停访问")
    require_ok(r)
    root = html.fromstring(decode(r.data, r.headers.get("content-type", "")))
    for node in root.xpath('//div[contains(concat(" ",normalize-space(@class)," ")," result ")]'):
        if "result--ad" in node.get("class", "").split():
            continue
        links = node.xpath('.//a[@class="result__a"]')
        if not links:
            continue
        href = links[0].get("href", "")
        try:
            target = urlsplit(href)
            if target.hostname in ("duckduckgo.com", "html.duckduckgo.com") and target.path == "/l/":
                href = parse_qs(target.query).get("uddg", [""])[0]
            host = urlsplit(href).hostname or ""
        except ValueError:
            continue
        if not href.startswith(("https://", "http://")) or host == "duckduckgo.com" or host.endswith(".duckduckgo.com"):
            continue
        snippet = node.xpath('.//*[contains(@class,"result__snippet")]')
        yield dict(url=href, title=flat(links[0].text_content()), engine="DuckDuckGo",
                   snippet=flat(snippet[0].text_content())[:650] if snippet else "", published="")
        count -= 1
        if count <= 0:
            break


def topic(query, label):
    return flat(re.sub(r"(?i)(?:^|\s)site:\S+|" + label, " ", query)).strip(" :-")


def github(query, count):
    q = topic(query, r"(?<![a-z0-9])github(?:\.com)?(?![a-z0-9])|开源项目|开源仓库|项目地址|代码仓库")
    if not q:
        return
    r = request("https://api.github.com/search/repositories?" + urlencode({"q": q, "per_page": count}),
                limit=2_000_000, timeout=6, single=True)
    if r.status == 403 and (r.headers.get("x-ratelimit-remaining") == "0" or "retry-after" in r.headers):
        raise Throttled(r.headers.get("retry-after", "60"), "GitHub 搜索限流")
    for item in json.loads(require_ok(r).data)["items"]:
        name = item.get("full_name", "")
        if re.fullmatch(r"[\w.-]+/[\w.-]+", name) and not item.get("private"):
            yield dict(url="https://github.com/" + name, title=name, engine="GitHub", published="",
                       snippet=flat(item.get("description"))[:650])


def hn(query, count):
    q = topic(query, r"(?<![a-z0-9])hacker\s*news(?![a-z0-9])|\bhn\b")
    if not q:
        return
    params = {"query": q, "tags": "story", "hitsPerPage": count}
    r = require_ok(request("https://hn.algolia.com/api/v1/search?" + urlencode(params),
                           limit=900000, timeout=6, single=True))
    for item in json.loads(r.data)["hits"]:
        post = item.get("objectID", "")
        if re.fullmatch(r"\d+", post) and item.get("title"):
            yield dict(url="https://news.ycombinator.com/item?id=" + post, title=flat(item["title"]),
                       engine="Hacker News", published=flat(item.get("created_at"))[:10],
                       snippet="Hacker News 讨论，外链文章需另行读取。")


def wiki(query, count):
    lang = "zh" if re.search(r"[\u3400-\u9fff]", query) else "en"
    host = f"https://{lang}.wikipedia.org"
    params = dict(
        action="query",
        list="search",
        srsearch=query,
        srlimit=count,
        srprop="snippet",
        format="json",
        maxlag=5,
    )
    response = require_ok(request(host + "/w/api.php?" + urlencode(params), limit=1200000, timeout=6))
    data = json.loads(response.data)
    if "error" in data:
        if data["error"].get("code") in ("maxlag", "ratelimited"):
            raise Throttled(response.headers.get("retry-after", "60"), "百科接口繁忙")
        raise WebError("百科检索未完成")
    for result in data["query"]["search"]:
        title = flat(result.get("title"))
        if not title or result.get("ns", 0) != 0:
            continue
        snippet = html.fragment_fromstring(
            result.get("snippet", "") or " ", create_parent="div"
        ).text_content()
        yield dict(
            url=host + "/wiki/" + quote(title.replace(" ", "_"), safe="/:()"),
            title=title,
            engine="Wikipedia",
            snippet=flat(snippet)[:650],
            published="",
        )


def crossref(query, count):
    params = {
        "query.bibliographic": query,
        "rows": count,
        "select": "DOI,title,author,URL,issued,container-title",
    }
    response = require_ok(
        request("https://api.crossref.org/works?" + urlencode(params), limit=1800000, timeout=7)
    )
    for item in json.loads(response.data)["message"]["items"]:
        doi = item.get("DOI", "")
        if not re.fullmatch(r"10\.\d{4,9}/[^\s]+", doi) or not item.get("title"):
            continue
        names = []
        for person in item.get("author", [])[:10]:
            names.append(
                flat(
                    person.get("name") or " ".join([person.get("given") or "", person.get("family") or ""])
                )
            )
        date = item.get("issued", {}).get("date-parts") or [[]]
        published = "-".join(str(x) for x in date[0] if x is not None)
        venue = " ".join(item.get("container-title") or [])
        yield dict(
            url="https://api.crossref.org/works/" + quote(doi, safe="/"),
            title=flat(item["title"][0]),
            engine="Crossref",
            published=published,
            snippet=flat("出版元数据 " + published + " " + venue + " " + "、".join(names) + " DOI " + doi)[
                :650
            ],
        )


def primary_score(q, hit):
    host = urlsplit(hit["url"]).hostname or ""
    if re.search(r"官方文档|开发文档|\bdocs?\b|documentation", q, re.I) and (
        host.startswith(("docs.", "developer.", "doc.", "learn.")) or "/docs/" in hit["url"]
    ):
        return 0.65
    if re.search(r"官方|官网|公报|政府|统计局|教育部|公告|大学|official", q, re.I) and host.endswith(
        (".gov.cn", ".gov", ".edu.cn", ".edu", ".gov.uk")
    ):
        return 0.5
    return 0


def result_key(url):
    """Drop tracking parameters for ranking only. Always fetch the original URL."""
    parts = urlsplit(url)
    query = "&".join(
        p for p in parts.query.split("&")
        if not re.fullmatch(r"utm_\w+|fbclid|gclid", unquote_plus(p.partition("=")[0]), re.I)
    )
    return parts._replace(query=query, fragment="").geturl()


def fuse(query, groups):
    # RRF across providers. Keep relevance and primary-source signals so an
    # irrelevant syndicated hit cannot win on duplicate votes alone.
    votes, best, providers = {}, {}, {}
    for group in groups:
        seen = set()
        for rank, hit in enumerate(group, 1):
            key = result_key(hit["url"])
            if key in seen:
                continue
            seen.add(key)
            votes[key] = votes.get(key, 0) + 1 / (60 + rank)
            providers.setdefault(key, []).append(hit["engine"])
            score = quality(query, hit) + primary_score(query, hit)
            if key not in best or score > best[key][0]:
                best[key] = (score, hit)
    order = sorted(best, key=lambda k: -(best[k][0] + 12 * votes[k]))
    return [dict(best[k][1], providers=providers[k]) for k in order]


def excluded(text):
    # This policy runs only in the isolated benchmark process.
    return os.environ.get("PI_WEB_BENCH") == "v2" and bool(
        re.search(
            r"xbench[-_ /]?evals|deepsearch[-_ /]?2510|(?:xbench|deepsearch).{0,50}(?:traces?|answers?|题解|题库|标准答案|轨迹|评测日志)|(?:traces?|answers?|题解|题库|评测日志).{0,50}xbench",
            unquote(text),
            re.I,
        )
    )


def so(query, count):
    res = require_ok(request("https://www.so.com/s?" + urlencode({"q": query}), limit=3500000, timeout=6))
    root = html.fromstring(decode(res.data, res.headers.get("content-type", "")))
    title = flat(root.findtext(".//title"))
    if re.search("安全验证|访问异常|访问验证|验证码|访问频繁|captcha", title, re.I):
        raise Throttled("1800", "搜索页要求人工验证，暂停访问")
    for node in root.xpath('//h3[contains(concat(" ",normalize-space(@class)," ")," res-title ")]/a'):
        url = node.get("data-mdurl") or node.get("href", "")
        if not url.startswith(("https://", "http://")):
            continue
        try:
            host = urlsplit(url).hostname or ""
        except ValueError:
            continue
        if host in {"www.so.com", "ai.so.com", "m.so.com", "so.com"}:
            continue
        body = node.getparent().getparent()
        snippet = " ".join(flat(a.text_content()) for a in body if a.tag not in ("h3", "script", "style"))
        yield dict(
            url=url,
            title=flat(node.text_content()),
            snippet=flat(snippet).removesuffix("反馈")[:650],
            engine="360",
            published="",
        )
