"""Search results are leads, not evidence. Research separately reads source pages."""

import json
import os
import sqlite3
from contextlib import closing
from threading import BoundedSemaphore, Lock
from hashlib import sha256
import re
import sys
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit, urlencode

from lxml import etree
import discovery
import github_public
import site_index
from extract import read, flat
from network import WebError, request, require_ok, clean_url, origin, CrawlPolicy, CrawlWait
from passages import constraints, evaluate, next_link, select_pages
from retrieval import (
    ddg,
    hn,
    so,
    wiki,
    crossref,
    sources,
    excluded,
    ttl,
    delay,
    quality,
    fuse,
    result_key,
    primary_score,
    failure_key,
    Throttled,
)

# Keep pressure on any individual provider low. Waiting queries recheck its
# cooldown after acquiring a permit, including one set by an earlier request.
PROVIDER_SLOTS = {name: BoundedSemaphore(2) for name in
                  ("exa", "so", "bing", "ddg", "wiki", "crossref", "github", "hn", "site", *discovery.PROVIDERS)}
PROVIDER_SLOTS["datasets"] = PROVIDER_SLOTS["hf"]
# Remove the optional search key from the environment inherited by helper processes.
EXA_KEY = os.environ.pop("PI_WEB_EXA_KEY", "")


def report(message):
    print(json.dumps({"progress": message}, ensure_ascii=False), file=sys.stderr, flush=True)


def safe_detail(e):
    if isinstance(e, (WebError, ValueError, OSError)):
        return flat(str(e))[:320]
    return type(e).__name__ + " " + flat(str(e))[:200]


def exa(query, count):
    if EXA_KEY:
        r = require_ok(
            request(
                "https://api.exa.ai/search",
                exa={"query": query, "numResults": count, "contents": {"highlights": True}},
                exa_key=EXA_KEY,
                limit=2500000,
                timeout=8,
            )
        )
        for hit in json.loads(r.data).get("results", []):
            yield dict(
                url=hit.get("url", ""),
                title=flat(hit.get("title")),
                engine="Exa",
                published=flat(hit.get("publishedDate"))[:35],
                snippet=flat(" ".join(hit.get("highlights") or []))[:650],
            )
        return
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "web_search_exa",
            "arguments": {
                "query": query,
                "numResults": count,
                "objective": "Find relevant primary, authoritative original pages for this query. Respect domain and date constraints.",
            },
        },
    }
    r = require_ok(request("https://mcp.exa.ai/mcp", exa=payload, limit=2_500_000, timeout=8))
    src = r.data.decode("utf-8-sig")
    entries = [s[5:].strip() for s in src.splitlines() if s.startswith("data:")]
    result = json.loads(entries[-1] if entries else src)
    if "error" in result or result.get("result", {}).get("isError"):
        if re.search(r"rate.?limit|quota|429", src, re.I):
            raise Throttled(message="搜索接口报告额度限制")
        raise WebError("Exa 没有返回可用结果")
    for chunk in result["result"]["content"]:
        for raw in re.split(r"(?m)^Title:\s*", chunk.get("text", ""))[1:]:
            title, _, rest = raw.partition("\n")
            m = re.match(r"URL:\s*(https?://[^\s]+)", rest)
            if not m:
                continue
            date = re.search(r"(?m)^Published(?: Date)?:\s*(.*)", rest)
            txt = re.split(r"(?m)^(?:Highlights|Text|Summary):[ \t]*", rest, maxsplit=1)
            yield {
                "url": m[1],
                "title": flat(title),
                "published": date[1][:35] if date and date[1] != "N/A" else "",
                "snippet": flat(txt[1])[:650] if len(txt) > 1 else "",
                "engine": "Exa",
            }


def bing(query, count):
    url = "https://www.bing.com/search?" + urlencode({"q": query, "format": "rss", "count": count})
    raw = require_ok(request(url, limit=2_000_000, timeout=6)).data
    root = etree.fromstring(
        raw, parser=etree.XMLParser(no_network=True, resolve_entities=False, load_dtd=False)
    )
    for item in root.findall(".//item"):
        yield {
            "url": item.findtext("link") or "",
            "title": flat(item.findtext("title")),
            "snippet": flat(item.findtext("description"))[:650],
            "engine": "Bing",
            "published": "",
        }


def query_text(query):
    text = flat(query)
    if not 1 <= len(text) <= 500:
        raise WebError("搜索词长度为 1 到 500 个字符")
    if re.search(
        r"(?i)(?:bearer |(?:password|api[_-]?key|access_token|secret|token|cookie)\s*[:=]|-----BEGIN |[a-z]:\\users\\|"
        r"\b(?:gh[pousr]_|github_pat_)[a-z0-9_]{12,}|https?://[^\s/]+@)",
        text,
    ):
        raise WebError("请去掉凭据或本机路径后再搜索")
    if re.search(
        r"(?i)(?:\blocalhost\b|(?:\b[a-z]:[\\/]|/home/|/users/)|\b(?:127|10)\.\d+\.\d+\.\d+|\b(?:192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+|\bsk-[\w-]{16,})",
        text,
    ):
        raise WebError("请去掉本机路径、内网地址或凭据后再搜索")
    return text


def channels(query, domain, wide):
    base = sources(query, domain)
    if base == ["github"]:
        return base
    native = discovery.route(query, domain)
    choices = [native] if native else []
    if domain and not native and wide:
        choices.append("site")
    choices.extend(base)
    if domain and not native and not wide:
        choices.append("site")
    if wide:
        if not domain and ("crossref" in base or native == "arxiv"):
            choices.insert(1, "openalex")
        if not domain and not native and re.search(r"(?i)开源|项目|\b(?:code|repository|library)\b", query):
            choices.insert(1, "github")
            choices.insert(2, "gitlab")
        if not domain and not native and re.search(r"(?i)视频|教程|课程", query):
            choices.insert(1, "bili")
    if wide or not domain:
        choices.append("yahoojp")
    return list(dict.fromkeys(choices))


def search(query, count=6, domain="", engine="auto", trace=None, *, deep=False, tried=(), policy=None):
    query = query_text(query)
    scope = re.search(r"(?i)(?<!\S)site:([^\s/]+)(?=\s|$)", query)
    if not domain and scope:
        domain = scope[1]
    if domain:
        domain = urlsplit(clean_url(query_text(domain))).hostname
        query = re.sub(r"(?i)(?<!\S)site:\S+", "", query).strip()
        if not query:
            raise WebError("还需提供域名以外的检索词")
        query += " site:" + domain
    providers = dict(exa=exa, so=so, bing=bing, ddg=ddg, wiki=wiki, crossref=crossref, hn=hn,
                     **discovery.PROVIDERS)
    modes = {
        **{name: [name] for name in providers},
        "github": ["github"],
        "both": ["exa", "bing"],
        "site": ["site"],
        "auto": channels(query, domain, False) if engine == "auto" else [],
        "wide": channels(query, domain, True) if engine == "wide" else [],
    }
    if engine not in modes:
        raise WebError("engine 可选 " + "、".join(modes))
    if engine == "site" and not domain:
        raise WebError("站内发现需要公开域名 domain 或 site:域名")
    if engine == "wide":
        # Reserve room for the regional index even when general search is healthy.
        names = modes[engine]
        if len(names) > 6:
            modes[engine] = names[:5] + [names[-1]]

    def lookup(name):
        seen = set()
        plan = github_public.parse(query) if name == "github" else None
        event = dict(engine=name, state="error", requested=False, returned=0, filtered=0)
        notices = []
        if plan and plan.scoped:
            event["scoped"] = True
        native = name in discovery.PROVIDERS or name == "site"
        focus = plan.focus if plan else discovery.topic(query, name) if native else query
        try:
            with PROVIDER_SLOTS[name]:
                bucket = "exa-auth" if name == "exa" and EXA_KEY else name
                if plan:
                    bucket = plan.bucket
                elif name == "datasets":
                    bucket = "hf"
                elif name == "site":
                    bucket = failure_key("https://" + domain + "/robots.txt")
                elif name == "pypi":
                    bucket = None
                seconds = ttl(bucket) if bucket else 0
                if seconds:
                    event["state"] = "cooldown"
                    return event, [], f"{name} 限流暂停，{seconds} 秒后再试"
                try:
                    event["requested"] = bool(bucket)
                    limit = min(12, max(5, count * (2 if domain else 1)))
                    if not focus and native:
                        raise WebError("请提供来源名称以外的关键词")
                    if name == "arxiv" and ttl("arxiv-interval", 3, reserve=True):
                        event.update(state="cooldown", requested=False)
                        return event, [], "arXiv 短时退避，稍后再试"
                    if name == "site":
                        if policy:
                            rules, gate = policy("https://" + domain)
                            with gate:
                                items = site_index.search(focus, limit, domain, rules)
                        else:
                            items = site_index.search(focus, limit, domain)
                    elif plan:
                        items = list(github_public.search(plan, limit, notices))
                    else:
                        items = list(providers[name](focus, limit))
                except Throttled as e:
                    pause = delay(e.retry)
                    ttl(bucket, pause)
                    event["state"] = "limited"
                    return event, [], f"{name} {e}，暂停 {pause} 秒"
            ranked = []
            for item in items:
                try:
                    url = clean_url(item["url"])
                except ValueError:
                    continue
                host = urlsplit(url).hostname
                if domain and host != domain and not host.endswith("." + domain):
                    continue
                if url in seen:
                    continue
                item.update(url=url, title=item["title"][:240] or host)
                if excluded(" ".join([url, item["title"], item.get("snippet", "")])):
                    event["filtered"] += 1
                    continue
                # Keep GitHub's scoped order. Qualifiers are filters, not words in the document.
                score = 1 if plan and plan.scoped else quality(focus, item)
                if native and focus.strip('"').casefold() in (
                        item["title"].casefold(), item["title"].rsplit("/", 1)[-1].casefold()):
                    score += 0.5
                if engine in ("auto", "wide") and (score == 0 or (name == "bing" and score < 0.18)):
                    event["filtered"] += 1
                    continue
                ranked.append((score + primary_score(query, item), item))
                seen.add(url)
            ranked.sort(key=lambda pair: -pair[0])
            event.update(returned=len(ranked), state="ok" if ranked else "empty")
            if not ranked:
                notices.append(name + " 无匹配结果")
            return event, ranked, "，".join(notices)
        except Exception as e:
            return event, [], name + " " + safe_detail(e)

    def attempts():
        names = [name for name in modes[engine] if name not in tried]
        if engine == "wide":
            with ThreadPoolExecutor(4) as pool:
                yield from pool.map(lookup, names)
            return
        # Only overlap requests the selected mode always needs. Quick searches
        # and the one-request backup still stop before contacting another source.
        if not tried and len(names) > 1 and (engine == "both" or (engine == "auto" and deep)):
            with ThreadPoolExecutor(2) as pool:
                pair = list(pool.map(lookup, names[:2]))
            yield from pair
            names = names[2:]
        yield from map(lookup, names)

    groups, errors = [], []
    for event, ranked, error in attempts():
        name = event["engine"]
        if trace is not None:
            trace.append(event)
        if error:
            errors.append(error)
        if ranked:
            groups.append([item for score, item in ranked])
            docs_missing = (
                not domain
                and re.search(r"官方文档|开发文档|\bdocs?\b|documentation", query, re.I)
                and not any(primary_score(query, h) for _, h in ranked)
            )
            threshold = {"bing": 0.48, "crossref": 0.55, "so": 0.32}.get(name, 0.22)
            if (engine == "auto" and ranked[0][0] >= threshold and not docs_missing
                    and (name not in ("github", "hn") or domain or ranked[0][0] >= 0.55)
                    and (not deep or len(groups) >= 2)):
                break
        if tried and event["requested"]:
            break
    results = fuse(query, groups) if len(groups) > 1 else interleave(groups)
    if engine == "wide" and len(groups) > 1:
        # A large index can otherwise crowd every smaller one out of the read budget.
        first, rest, hosts = [], [], set()
        top = result_key(groups[0][0]["url"])
        for item in sorted(results, key=lambda h: result_key(h["url"]) != top):
            host = urlsplit(item["url"]).hostname.removeprefix("www.")
            (rest if host in hosts else first).append(item)
            hosts.add(host)
        results = first + rest
    return results[:count], errors


def interleave(groups):
    return [g[i] for i in range(max([len(g) for g in groups], default=0)) for g in groups if i < len(g)]


def research(queries, count, domain="", engine="auto", *, search_only=False, trace=None, skip=(), deep=None,
             guides=None, cache_gaps=None):
    if not isinstance(queries, list) or not queries:
        raise WebError("请至少提供一条检索问题")
    queries = list(dict.fromkeys(query_text(q) for q in queries))
    notes = []
    attempts = {q: [] for q in queries}

    rules = {}
    lock = Lock()
    site_locks = {}

    def policy(url):
        site = origin(url)
        with lock:
            gate = site_locks.setdefault(site, Lock())
        with gate:
            if site not in rules:
                blocked = failure_key(site + "/robots.txt")
                if ttl(blocked):
                    raise WebError("已缓存访问限制，未重复请求")
                try:
                    rules[site] = CrawlPolicy(url)
                except WebError as e:
                    if "robots.txt HTTP" in str(e):
                        ttl(blocked, 300)
                    raise
        return rules[site], gate

    def scoped(q):
        return any(e.get("scoped") for e in attempts[q])

    def lookup(q):
        try:
            hits, notes = search(q, count if search_only else max(5, count), domain, engine, attempts[q],
                                 deep=not search_only if deep is None else deep, policy=policy)
            # A known API guide is a URL candidate only. Fetch it under the
            # same robots, redirect, domain and content checks as any hit.
            guide = (guides or {}).get(q)
            if guide and not scoped(q) and engine in ("auto", "wide") and not re.search(r"(?i)(?<!\S)site:", q) and guide.startswith((
                "https://docs.python.org/3/library/", "https://developer.mozilla.org/en-US/docs/Web/JavaScript/",
                "https://nodejs.org/api/",
            )):
                host = urlsplit(guide).hostname
                scope = urlsplit(clean_url(domain)).hostname if domain else None
                if not scope or host == scope or host.endswith("." + scope):
                    item = next((h for h in hits if h["url"] == guide), None)
                    if item:
                        hits.remove(item)
                    else:
                        item = dict(url=guide, title=host + " 文档目录入口", engine="文档目录",
                                    snippet="仅为目录地址，需读取原文确认。")
                    hits.insert(0, item)
            return hits, notes
        except Exception as e:
            return [], [safe_detail(e)]

    report(f"检索 {len(queries)} 个问题")
    # A free worker takes the next query immediately. map preserves Q numbers
    # independently of completion order.
    with ThreadPoolExecutor(4) as pool:
        batches = list(pool.map(lookup, queries))
    for q, (_, errors) in zip(queries, batches):
        notes.extend(errors)
        if trace is not None:
            trace.extend(attempts[q])
    hits = interleave([group for group, _ in batches])
    unique, canonical = {}, {}
    for hit in hits:
        key = result_key(hit["url"])
        if key not in canonical:
            canonical[key] = hit["url"]
            unique[hit["url"]] = hit
    # Preserve query attribution even for fetched pages beyond the first 12 leads.
    matched = {url: [] for url in unique}
    for i, (group, _) in enumerate(batches):
        for hit in group:
            ids = matched[canonical[result_key(hit["url"])]]
            if not ids or ids[-1] != i:
                ids.append(i)
    primary, extra, hosts = [], [], set()
    for url in unique:
        host = urlsplit(url).hostname.removeprefix("www.")
        if url in skip:
            continue
        (extra if host in hosts else primary).append(url)
        hosts.add(host)
    def fetch(url):
        site = origin(url)
        # Public API records have independent quotas from website HTML. Only
        # typed leads from these providers can enter the fixed API readers.
        api = None
        if unique[url]["engine"] == "Stack Overflow":
            api = "stack", discovery.question
        elif unique[url]["engine"] == "GitLab" and "/-/blob/" in url:
            api = "gitlab", discovery.gitlab_readme
        key = failure_key((api[0] + ":" if api else "") + url)
        blocked = api[0] if api else failure_key(site + "/robots.txt")
        try:
            if ttl(key) or ttl(blocked):
                return None, dict(url=url, error="已缓存访问限制，未重复请求", cached=True)
            if not api:
                policy(url)

            def follow(hop):
                nonlocal blocked
                if hop != url and any(scoped(queries[i]) for i in matched[url]):
                    base = urlsplit(url)
                    dest = urlsplit(hop)
                    if origin(hop) != site or dest.path.lower().split("/")[1:3] != base.path.lower().split("/")[1:3]:
                        raise WebError("跳过跨仓库重定向")
                if origin(hop) != site:
                    source, dest = urlsplit(url), urlsplit(hop)
                    if (
                        dest.scheme != "https"
                        or source.hostname.removeprefix("www.") != dest.hostname.removeprefix("www.")
                        or re.search(
                            r"/(?:login|signin|logout|signup|auth|checkout|unsubscribe)(?:/|$)",
                            dest.path,
                            re.I,
                        )
                    ):
                        raise WebError("跳过跨站重定向")
                    if domain:
                        scope = urlsplit(clean_url(domain)).hostname
                        if dest.hostname != scope and not dest.hostname.endswith("." + scope):
                            raise WebError("跳过跨站重定向")
                blocked = failure_key(origin(hop) + "/robots.txt")
                permission, gate = policy(hop)
                with gate:
                    permission.check(hop)

            if api:
                with PROVIDER_SLOTS[api[0]]:
                    if ttl(blocked):
                        raise WebError("公开接口限流暂停，未重复请求")
                    page = api[1](url)
            else:
                page = read(url, check=follow)
            if not page.get("sourceFile") and len("".join(page["lines"])) < 70:
                raise WebError("正文过短")
            if excluded(" ".join([page["url"], page["title"], *page["lines"]])):
                raise WebError("已排除评测资料")
            page.update(engine=unique[url]["engine"], requestedUrl=url, queryIds=matched[url],
                        providers=unique[url].get("providers", [unique[url]["engine"]]))
            if "via" in unique[url]:
                page["via"] = unique[url]["via"]
            return page, None
        except Exception as e:
            reason = safe_detail(e)
            if re.search(
                "robots.txt 禁止|HTTP (401|403|404|410)|要求验证|页面失效|读取上限|不支持的文件类型|没有提取到可读|正文过短|跳过跨站",
                reason,
            ):
                ttl(key, 600)
            if isinstance(e, Throttled):
                ttl(blocked, delay(e.retry))
            return None, dict(url=url, error=reason)

    pages, failed, bodies = [], [], set()
    requested = 1 if search_only else count
    # A previously opened low-ranked candidate must not suppress a new top hit.
    available = [url for url in list(unique)[:requested] if url in skip]
    eligible = {url: set(matched[url]) - set((cache_gaps or {}).get(url, [])) for url in available}
    reused = [url for url in available if eligible[url]]
    target = requested - len(reused)
    adaptive = deep is not False
    navigate = adaptive and engine != "crossref"
    # A filename need not be present in its own contents. Keep the exact path first.
    specs = [constraints(github_public.parse(q).focus if scoped(q) else q) for q in queries]
    scores = {}
    cached = {i for url in reused for i in eligible[url]}
    covered = set(cached)
    fast = search_only and deep is not True
    budget = 2 if fast else min(12, target + 4)
    candidates = (primary + extra)[:budget]
    visited = set(skip)
    hops = 0
    allow_backup = adaptive and engine == "auto"
    started = time.monotonic()
    seconds = 8 if fast else 35
    with ThreadPoolExecutor(4) as pool:
        while target and budget and time.monotonic() - started < seconds:
            gaps = set(range(len(queries))) - covered
            if len(pages) >= target:
                if not adaptive or not gaps:
                    break
                candidates = [u for u in candidates if gaps.intersection(matched[u])]
            # A high scoring snippet can end provider selection even if every original failed.
            # Spend at most one new provider request, exclusively on the original public query.
            if not candidates and allow_backup and time.monotonic() - started < seconds - 3:
                allow_backup = False
                for i in sorted(gaps):
                    q = queries[i]
                    previous = {e["engine"] for e in attempts[q]}
                    if not previous or not any(e["returned"] for e in attempts[q]):
                        continue
                    scope = urlsplit(clean_url(domain)).hostname if domain else ""
                    if not set(channels(q, scope, False)) - previous:
                        continue
                    backup, errors = search(q, 4, domain, engine, trace, tried=previous, policy=policy)
                    notes.extend(errors)
                    for hit in backup:
                        url, key = hit["url"], result_key(hit["url"])
                        if key in canonical or url in visited:
                            continue
                        unique[url], canonical[key], matched[url] = hit, url, [i]
                        candidates.append(url)
                    if candidates:
                        report(f"Q{i + 1} 缺少原文，已换源补查")
                    break
            if not candidates:
                break
            if adaptive and pages:
                candidates.sort(key=lambda u: not gaps.intersection(matched[u]))
            urls = []
            for url in list(candidates):
                if origin(url) not in [origin(u) for u in urls]:
                    candidates.remove(url)
                    urls.append(url)
                if len(urls) >= min(4, budget, max(1, target - len(pages))):
                    break
            budget -= len(urls)
            visited.update(urls)
            report(f"已读 {len(pages)} 页，本轮核对 {len(urls)} 页")
            batch = []
            for page, error in pool.map(fetch, urls):
                if error:
                    failed.append(error)
                    if re.search(r"Cloudflare 要求验证|站点要求抓取间隔|robots.txt HTTP", error["error"]):
                        # This refusal applies to the entire site. Keep the remaining read for a new origin.
                        candidates = [u for u in candidates if origin(u) != origin(error["url"])]
                elif page["url"] not in {p["url"] for p in pages}:
                    digest = sha256(" ".join(page["lines"]).encode()).digest()
                    if digest in bodies:
                        failed.append(dict(url=page["url"], error="正文与已读页面相同，跳过转载"))
                        continue
                    bodies.add(digest)
                    pages.append(page)
                    batch.append(page)
                    visited.add(page["url"])
                    scores[page["url"]] = evaluate(page, specs)
                    covered.update(set(page["queryIds"]) - page["gaps"].keys())
            # Only use public link captions for navigation. Page text never becomes a search query.
            if navigate and budget:
                for page in batch:
                    if hops >= 2 or page.get("via"):
                        continue
                    for i in page["gaps"]:
                        if i in covered or scoped(queries[i]):
                            continue
                        link = next_link(page, specs[i], visited)
                        if not link:
                            continue
                        url = link["url"]
                        if url not in unique:
                            unique[url] = link
                            matched[url] = []
                        else:
                            unique[url]["via"] = page["url"]
                        if i not in matched[url]:
                            matched[url].append(i)
                        if url in candidates:
                            candidates.remove(url)
                        candidates.insert(0, url)
                        hops += 1
                        break
    if adaptive:
        pages = select_pages(pages, scores, target, cached)
    if len(pages) < target:
        reused.extend([u for u in available if u not in reused][:target - len(pages)])
    # Return the selected original in the lead window, including a newly discovered child.
    chosen = [*reused, *(p["requestedUrl"] for p in pages)]
    ordered = dict.fromkeys([*chosen, *unique])
    return dict(
        pages=pages,
        errors=failed,
        warnings=list(dict.fromkeys(notes)),
        results=[unique[u] for u in list(ordered)[:count if search_only else 12]],
        reuse=reused,
        queryMatches={url: matched[url] for url in reused},
    )


def crawl_state(key, save=None, drop=False, seconds=6 * 3600):
    """抓取游标与限流共用 PI_WEB_STATE，不引入第二套状态存储。

    drop=True 删除；save=None 读取；否则写入。状态缺失或损坏一律降级为空，不得中断抓取。
    """
    path = os.environ.get("PI_WEB_STATE")
    if not path:
        return None
    try:
        with closing(sqlite3.connect(path, timeout=5)) as db, db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS cursors(k TEXT PRIMARY KEY, until REAL NOT NULL, body TEXT NOT NULL)"
            )
            if drop:
                db.execute("DELETE FROM cursors WHERE k=?", (key,))
                return None
            if save is None:
                row = db.execute("SELECT body FROM cursors WHERE k=? AND until>?", (key, time.time())).fetchone()
                return json.loads(row[0]) if row else None
            db.execute("DELETE FROM cursors WHERE until<=?", (time.time(),))
            db.execute(
                "INSERT OR REPLACE INTO cursors VALUES(?,?,?)",
                (key, time.time() + seconds, json.dumps(save, ensure_ascii=False)),
            )
            return save
    except Exception:
        return None


def crawl(url, count, depth, include="", selector="", row="", fields="", render=False, refresh=False):
    start = clean_url(url)
    policy = CrawlPolicy(start)
    # 游标与队列同寿命：同一入口的未完成抓取可跨会话续跑，完成后即弃。
    scope = os.environ.get("PI_WEB_CRAWL_SCOPE", os.getcwd())
    identity = json.dumps([scope, start, include, depth, selector, row, fields, render], sort_keys=True)
    cursor = "crawl:v2:" + sha256(identity.encode()).hexdigest()
    queue = deque([(start, 0)])
    visited = {start}
    bodies = set()
    pages, failures = [], []
    resumed = 0
    if refresh:
        crawl_state(cursor, drop=True)
    state = None if refresh else crawl_state(cursor)
    if state:
        try:
            pending = deque((clean_url(u), level) for u, level in state["queue"])
            if not pending or any(origin(u) != policy.origin or type(level) is not int or not 0 <= level <= depth
                                  or (include and include not in u) for u, level in pending):
                raise ValueError("invalid crawl queue")
            prior = {bytes.fromhex(h) for h in state["bodies"]}
            visited.update(state["visited"])
            queue, bodies, resumed = pending, prior, len(prior)
        except (KeyError, TypeError, ValueError, WebError):
            crawl_state(cursor, drop=True)
            visited = {start}
    began = time.monotonic()
    attempts = 0
    while (
        queue
        and len(pages) < count
        and len(failures) < 12
        and attempts < count + 12
        and time.monotonic() - began < 95
    ):
        target, level = queue.popleft()
        attempts += 1
        report(f"站内读取 {len(pages)+1}/{count}，第 {level} 层")
        try:
            page = read(
                target, check=policy.check, selector=selector, row=row, fields=fields, render=render
            )
            visited.add(page["url"])
            if excluded(" ".join([page["url"], page["title"], *page["lines"]])):
                raise WebError("已排除评测资料")
            fingerprint = sha256("\n".join(page["lines"]).encode()).digest()
            if page["url"] in {p["url"] for p in pages} or fingerprint in bodies:
                continue
            bodies.add(fingerprint)
            page["depth"] = level
            pages.append(page)
            if level >= depth:
                continue

            def priority(link):
                label = link["text"].lower()
                if re.search(r"\bnext\b|下一页|下一章|下页", label):
                    return 0
                if re.search(r"\bprev(ious)?\b|上一页|上一章|上页", label):
                    return 2
                return 1

            for link in sorted(page["links"], key=priority):
                dest = link["url"]
                path = urlsplit(dest).path
                if (
                    origin(dest) != policy.origin
                    or dest in visited
                    or (include and include not in dest)
                    or re.search(
                        r"\.(?:jpg|jpeg|png|gif|mp4|zip|gz|exe|css|js|svg|webp|woff2?)$", path, re.I
                    )
                    or re.search(
                        r"/(?:login|signin|logout|signup|delete|cart|checkout|unsubscribe)(?:/|$)",
                        path,
                        re.I,
                    )
                ):
                    continue
                visited.add(dest)
                queue.append((dest, level + 1))
        except CrawlWait as e:
            queue.appendleft((target, level))
            failures.append(dict(url=target, error=safe_detail(e)))
            break
        except Exception as e:
            failures.append(dict(url=target, error=safe_detail(e)))
        finally:
            # A worker may be interrupted between reads. Keep progress, never
            # previous page bodies or per-call failure counts in the next batch.
            if queue:
                crawl_state(cursor, dict(queue=list(queue), visited=list(visited),
                                         bodies=[b.hex() for b in bodies]))
            else:
                crawl_state(cursor, drop=True)
    return dict(pages=pages, errors=failures, remaining=len(queue), resumed=resumed)
