"""Discover unindexed public articles without sending the search phrase to a site."""

import re
import time
from urllib.parse import unquote, urljoin, urlsplit
import zlib

from lxml import etree, html

from extract import check_html, decode, flat
from network import CrawlPolicy, WebError, Throttled, clean_url, origin, request, require_ok
from retrieval import excluded, quality


def local(root, base, value):
    """Only follow plain same-host links, never form actions or redirect wrappers."""
    try:
        url = clean_url(urljoin(base, value.strip()))
        if url.startswith("http://"):
            url = "https://" + url[7:]
        parts = urlsplit(url)
        path = unquote(parts.path)
        if (origin(url) != root or parts.query or excluded(url) or
                re.search(r"[%?#\\]|\.\.|(?:^|[/_.-])(?:login|logout|sign[-_]?in|sign[-_]?out|auth|account|"
                          r"admin|delete|remove|edit|unsubscribe|subscribe|cart|checkout|reset|confirm|action|"
                          r"redirect|download)(?:[/_.-]|$)", path, re.I)):
            return None
        return url
    except ValueError:
        return None


def parse(data):
    if data[:2] == b"\x1f\x8b":
        stream = zlib.decompressobj(16 + zlib.MAX_WBITS)
        data = stream.decompress(data, 6_000_001)
        if len(data) > 6_000_000 or not stream.eof:
            raise WebError("压缩站点地图过大或不完整")
    parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
    root = etree.fromstring(data, parser)
    if root.getroottree().docinfo.doctype:
        raise WebError("不读取带 DTD 的站点地图或订阅")
    kind = etree.QName(root).localname
    if kind in ("urlset", "sitemapindex"):
        for item in root:
            loc = item.findtext("{*}loc")
            if loc:
                yield kind, loc, item.findtext(".//{*}title") or "", item.findtext("{*}lastmod") or ""
    elif kind in ("feed", "rss", "RDF"):
        for item in root.iterfind(".//{*}" + ("entry" if kind == "feed" else "item")):
            link = next((a.get("href") or a.text for a in item.findall("{*}link")
                         if a.get("rel", "alternate") == "alternate"), None)
            if link:
                yield "feed", link, item.findtext("{*}title") or "", (
                    item.findtext("{*}pubDate") or item.findtext("{*}updated") or "")


def search(query, count, domain, policy=None):
    if not domain:
        raise WebError("站内发现需要公开域名 domain 或 site:域名")
    root = origin(clean_url("https://" + domain))
    rules = policy or CrawlPolicy(root)
    seen, hits, errors = set(), {}, []
    started = time.monotonic()
    language = "zh-cn" if re.search(r"[\u3400-\u9fff]", query) else "en-us"

    def add(url, title, date, name):
        path = re.sub(r"[/._-]+", " ", unquote(urlsplit(url).path)).strip()
        item = dict(url=url, title=flat(title)[:240] or path[:240], published=flat(date)[:36],
                    snippet=path[:320], engine=name)
        score = quality(query, item)
        if score and (url not in hits or hits[url][0] < score):
            hits[url] = (score, item)

    # One level of sitemap indexes. A document's links can never grant
    # permission to leave the explicitly requested host or open an arbitrary URL.
    queue = [(url, 0) for url in rules.sitemaps[:2]] + [("/sitemap.xml", 0), ("/", 0)]
    while queue and len(seen) < 4 and time.monotonic() - started < 9:
        value, depth = queue.pop(0)
        url = local(root, root + "/", value)
        if not url or url in seen:
            continue
        seen.add(url)
        try:
            resp = require_ok(request(url, single=True, check=rules.check, timeout=4, limit=4_000_000))
            if url == root + "/":
                tree = html.fromstring(decode(resp.data, resp.headers.get("content-type", "")))
                check_html(flat(tree.findtext(".//title")), flat(tree.text_content())[:800])
                for link in tree.xpath('//link[@href and @rel="alternate"]'):
                    if link.get("type") in ("application/rss+xml", "application/atom+xml"):
                        queue.insert(0, (link.get("href"), 1))
                        break
                for link in tree.xpath("//a[@href]")[:350]:
                    address = local(root, url, link.get("href"))
                    if address and address != url:
                        add(address, link.text_content(), "", "站点首页")
            else:
                children = []
                for kind, link, title, date in parse(resp.data):
                    address = local(root, url, link)
                    if not address or address == url:
                        continue
                    if kind == "sitemapindex":
                        if depth == 0:
                            children.append(address)
                    elif kind == "feed":
                        add(address, title, date, "RSS/Atom")
                    elif not re.search(r"\.(?:zip|gz|jpe?g|png|gif|mp[34]|js|css|exe|svg)$", address, re.I):
                        add(address, title, date, "站点地图")
                if children:
                    children.sort(key=lambda s: (language not in s.lower(), -quality(query, {"title": unquote(s)})))
                    queue[:0] = [(child, 1) for child in children[:2]]
            if hits and max(s for s, _ in hits.values()) >= 0.8 and url != root + "/":
                break
        except Throttled:
            raise
        except (ValueError, OSError, etree.LxmlError, zlib.error) as exc:
            errors.append(str(exc))
            if re.search(r"要求验证|HTTP (?:401|403)|站点要求抓取间隔", str(exc)):
                break
    if not hits and errors and len(errors) == len(seen):
        raise WebError("站点索引不可读，" + errors[-1][:160])
    return [hit for _, hit in sorted(hits.values(), key=lambda x: -x[0])[:count]]
