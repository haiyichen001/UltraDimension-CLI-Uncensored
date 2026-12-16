"""Anonymous discovery on public indexes. A result is a lead, never a page read."""

from html import unescape
import json
import re
from urllib.parse import quote, urlencode, urlsplit

from lxml import etree, html

from extract import decode, document, flat
from network import request, require_ok, Response, Throttled, ttl, WebError


def lead(engine, url, title, snippet="", date=""):
    return dict(engine=engine, url=url, title=flat(title)[:240],
                snippet=flat(snippet)[:650], published=str(date or "")[:10])


def get(url, params):
    response = request(url + "?" + urlencode(params), single=True, limit=2_500_000, timeout=6)
    if response.status in (301, 302, 303, 307, 308) and re.search(
            r"captcha|challenge|verify|login", response.headers.get("location", ""), re.I):
        raise Throttled("1800", "检索要求验证，已暂停")
    return require_ok(response)


def results_html(url, params):
    response = get(url, params)
    if not response.data.strip():
        raise WebError("检索返回空白页面")
    tree = html.fromstring(decode(response.data, response.headers.get("content-type", "")))
    if re.search(r"captcha|安全验证|アクセス制限|ロボット|verify you are human", tree.findtext(".//title") or "", re.I):
        raise Throttled("1800", "检索要求验证，已暂停")
    return tree


def yahoojp(query, count):
    root = results_html("https://search.yahoo.co.jp/search", {"p": query})
    for a in root.xpath('//ol/li/a[starts-with(@href,"https://")]'):
        host = urlsplit(a.get("href")).hostname or ""
        if not host or host == "yahoo.co.jp" or host.endswith(".yahoo.co.jp"):
            continue
        title = flat(a.text_content())
        if title:
            yield lead("Yahoo! JAPAN", a.get("href"), title,
                       " ".join(s.text_content() for s in a.getparent().xpath("./div")))
            count -= 1
            if not count:
                break


def bili(query, count):
    root = results_html("https://search.bilibili.com/all", {"keyword": query})
    for a in root.xpath('//a[h3[@title]]'):
        match = re.fullmatch(r"(?:https:)?//www\.bilibili\.com/video/(BV[A-Za-z0-9]{10})/?", a.get("href", ""))
        if match:
            yield lead("哔哩哔哩", f"https://www.bilibili.com/video/{match[1]}/", a.find("h3").get("title"),
                       "公开视频页面，标题与简介不代表视频内容")
            count -= 1
            if not count:
                break


def arxiv(query, count):
    phrase = '"' + query + '"' if " " in query and '"' not in query else query
    params = dict(search_query="all:" + phrase, max_results=count, sortBy="relevance")
    r = get("https://export.arxiv.org/api/query", params)
    root = etree.fromstring(r.data, etree.XMLParser(no_network=True, resolve_entities=False, load_dtd=False))
    for item in root.findall("{*}entry"):
        match = re.fullmatch(r"https?://arxiv\.org/abs/((?:\d{4}\.\d{4,5}|[A-Za-z.-]+/\d{7})(?:v\d+)?)",
                             item.findtext("{*}id") or "")
        if match:
            yield lead("arXiv", "https://arxiv.org/abs/" + match[1], item.findtext("{*}title"),
                       item.findtext("{*}summary"), item.findtext("{*}published"))


def hub(query, count, kind="models"):
    params = dict(search=query, limit=count, sort="downloads", direction=-1)
    items = json.loads(get("https://huggingface.co/api/" + kind, params).data)
    prefix = "https://huggingface.co/" + ("" if kind == "models" else "datasets/")
    for item in items:
        name = item.get("id", "")
        if (item.get("private") or item.get("disabled") or item.get("gated") or
                not re.fullmatch(r"[\w-][\w.-]*(?:/[\w-][\w.-]*)?", name)):
            continue
        yield lead("Hugging Face", prefix + name, name, kind + " · " + ", ".join(item.get("tags", [])[:12]))


def gitlab(query, count):
    params = dict(search=query, visibility="public", simple="true", per_page=count, order_by="star_count", sort="desc")
    for item in json.loads(get("https://gitlab.com/api/v4/projects", params).data):
        path = item.get("path_with_namespace", "")
        if item.get("visibility") != "public" or not re.fullmatch(r"(?:[\w-][\w.-]*/)+[\w-][\w.-]*", path):
            continue
        home = "https://gitlab.com/" + path
        readme = item.get("readme_url") or ""
        branch = item.get("default_branch") or ""
        if (re.fullmatch(r"[\w-][\w.-]*", branch) and
                re.fullmatch(re.escape(home + "/-/blob/" + branch) + r"/README(?:\.(?:md|rst|adoc|txt))?", readme, re.I)):
            yield lead("GitLab", readme, path, item.get("description"))
        else:
            yield lead("GitLab", home, path, item.get("description"))


def gitlab_readme(url):
    match = re.fullmatch(r"https://gitlab\.com/((?:[\w-][\w.-]*/)+[\w-][\w.-]*)/-/blob/([\w-][\w.-]*)/"
                         r"(README(?:\.(?:md|rst|adoc|txt))?)", url, re.I)
    if not match:
        raise WebError("GitLab 项目说明链接无效")
    endpoint = "https://gitlab.com/api/v4/projects/" + quote(match[1], safe="") + "/repository/files/"
    response = get(endpoint + match[3] + "/raw", dict(ref=match[2]))
    page = document(Response(url, 200, {"content-type": "text/plain; charset=utf-8"}, response.data))
    page.update(title=match[1] + " · " + match[3], warning="GitLab 公开 API 读取的项目说明")
    return page


def stack_api(path, **params):
    if ttl("stack"):
        raise WebError("Stack Exchange 限流暂停")
    result = json.loads(get("https://api.stackexchange.com/2.3/" + path, dict(site="stackoverflow", **params)).data)
    if result.get("backoff") or result.get("quota_remaining") == 0:
        ttl("stack", max(60, int(result.get("backoff") or 3600)))
    return result.get("items", [])


def stack(query, count):
    for item in stack_api("search/advanced", q=query, sort="relevance", pagesize=count):
        n = item.get("question_id")
        if type(n) is int and n > 0:
            yield lead("Stack Overflow", "https://stackoverflow.com/questions/" + str(n),
                       unescape(item["title"]), " ".join(item.get("tags", [])))


def question(url):
    """Request the published post bodies by ID, independent of the HTML frontend."""
    match = re.fullmatch(r"https://stackoverflow\.com/questions/([1-9]\d{0,14})", url)
    if not match:
        raise WebError("Stack Overflow 问题编号无效")
    n = int(match[1])
    posts = stack_api("questions/" + str(n), filter="withbody")
    if not posts or posts[0].get("question_id") != n or not posts[0].get("body"):
        raise WebError("未取得公开问题正文")
    post = posts[0]
    title = unescape(post["title"])
    text, links = [title], []

    def append(item, label, link):
        body = html.fragment_fromstring(item["body"], create_parent="div")
        for tag in body.xpath(".//script|.//style"):
            tag.drop_tree()
        author = unescape((item.get("owner") or {}).get("display_name", ""))
        text.extend([f"{label} · {author} · {item.get('content_license', '')} · {link}",
                     "\n".join(child.text_content() for child in body) or body.text_content()])
        links.append(dict(text=label, url=link))

    append(post, "问题", url)
    warning = "Stack Exchange 公开 API 原文，仅列已取得的帖子，回答由社区提供"
    if post.get("answer_count") and not ttl("stack"):
        try:
            answers = stack_api(f"questions/{n}/answers", filter="withbody", sort="votes", pagesize=2)
            for answer in answers[:2]:
                aid = answer.get("answer_id")
                if answer.get("question_id") == n and type(aid) is int and aid > 0 and answer.get("body"):
                    append(answer, "回答 " + str(aid), f"https://stackoverflow.com/a/{aid}")
        except (OSError, ValueError, etree.LxmlError) as exc:
            if isinstance(exc, Throttled):
                ttl("stack", 3600)
            warning += "。未取得回答，" + str(exc)[:90]
    page = document(Response(url, 200, {"content-type": "text/plain; charset=utf-8"}, "\n".join(text).encode()))
    page.update(title=flat(title)[:220], links=links, warning=warning)
    return page


def openalex(query, count):
    params = dict(search=query, per_page=count, select="title,best_oa_location,publication_date")
    for item in json.loads(get("https://api.openalex.org/works", params).data).get("results", []):
        location = item.get("best_oa_location") or {}
        url = location.get("pdf_url") or location.get("landing_page_url") or ""
        if url.startswith("https://") and not urlsplit(url).query and location.get("is_oa"):
            yield lead("OpenAlex", url, item["title"], "开放获取线索，需另读原文", item.get("publication_date"))


def npm(query, count):
    result = json.loads(get("https://registry.npmjs.org/-/v1/search", dict(text=query, size=count)).data)
    for row in result["objects"]:
        item = row["package"]
        name = item["name"]
        if re.fullmatch(r"(?:@[\w-][\w.-]*/)?[\w-][\w.-]*", name):
            yield lead("npm", "https://registry.npmjs.org/" + quote(name, safe="@") + "/latest",
                       name, item.get("description"), item.get("date"))


def pypi(query, count):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,199}", query):
        raise WebError("PyPI 直达需要一个准确的包名")
    name = re.sub("[-_.]+", "-", query).lower()
    yield lead("PyPI", "https://pypi.org/project/" + name + "/", query, "按包名构造的项目入口，需查阅原文")


PROVIDERS = {
    "yahoojp": yahoojp, "bili": bili, "arxiv": arxiv, "hf": hub,
    "datasets": lambda q, n: hub(q, n, "datasets"), "gitlab": gitlab, "stack": stack, "npm": npm, "pypi": pypi,
    "openalex": openalex,
}

# Strip source labels only for that source's API. Keep domain, repository and
# search constraints on the original query for general providers.
LABELS = {
    "bili": r"哔哩哔哩|B站|\bbilibili\b",
    "arxiv": r"\barxiv\b|预印本",
    "hf": r"\bhugging\s*face\b|\bhf\b|模型库",
    "gitlab": r"\bgitlab\b(?![-_/])",
    "stack": r"\bstack\s*overflow\b",
    "pypi": r"\bpypi\b|\bpip\s+install\b",
    "npm": r"\bnpm\b(?:\s+(?:install|i)\b)?",
}
HOSTS = {
    "bilibili.com": "bili", "arxiv.org": "arxiv", "huggingface.co": "hf", "gitlab.com": "gitlab",
    "stackoverflow.com": "stack", "pypi.org": "pypi", "registry.npmjs.org": "npm", "npmjs.org": "npm",
}


def topic(query, engine):
    q = re.sub(r"(?i)(?<!\S)site:\S+", "", query)
    key = "hf" if engine == "datasets" else engine
    if key in LABELS:
        q = re.sub(LABELS[key], " ", q, flags=re.I)
    if key == "hf":
        q = re.sub(r"(?i)\b(?:models?|datasets?)\b(?![-_/])|数据集|模型", " ", q)
    if key in ("arxiv", "openalex"):
        q = re.sub(r"(?i)论文|文献|预印本|\b(?:arxiv|openalex|paper)\b", " ", q)
    return flat(q).strip(" :：")


def route(query, domain):
    host = domain.removeprefix("www.")
    engine = HOSTS.get(host) if host else next((k for k, label in LABELS.items() if re.search(label, query, re.I)), None)
    if not host and not engine:
        if re.search(r"[\u3040-\u30ff]", query):
            return "yahoojp"
        if re.search(r"\b(?:paper|preprint)\b|论文", query, re.I) and re.search("[a-zA-Z]{4}", query):
            engine = "arxiv"
    if engine == "hf" and re.search(r"(?i)\bdatasets?\b|数据集", query):
        engine = "datasets"
    return engine if engine and topic(query, engine) else None
