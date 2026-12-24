"""Turn a response into a bounded, line-addressable document. No scripts are run here."""

import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from lxml import etree, html
from network import clean_url, request, require_ok, WebError

MAX_TEXT = 160_000
MAX_LINKS = 240


def flat(value):
    return re.sub(
        r"\s+", " ", re.sub(r"[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "", value or "")
    ).strip()


_ALIASES = {"gbk": "gb18030", "gb2312": "gb18030"}
_ALLOWED = (
    "utf-8", "utf8", "utf-8-sig", "gb18030", "big5", "shift-jis", "shift_jis",
    "iso-8859-1", "windows-1252", "euc-jp",
)
# Undeclared pages: every legacy codec decodes strictly in turn and the most
# plausible text wins. GB18030 would otherwise swallow most Shift_JIS/Big5
# double-byte pairs into rare hanzi and never raise.
_LEGACY = ("gb18030", "big5", "shift_jis", "euc-jp", "windows-1252")


def _plausibility(text):
    score = 0.0
    for ch in text[:4000]:
        o = ord(ch)
        if 0x3040 <= o <= 0x30FF:  # hiragana / katakana: Japanese text
            score += 3
        elif 0x4E00 <= o <= 0x9FFF:  # CJK ideograph
            score += 1
        elif 0x3000 <= o <= 0x303F:  # CJK punctuation
            score += 2
        elif 0xFF00 <= o <= 0xFFEF:  # fullwidth / halfwidth forms
            score += 1
        elif ch in "\r\n\t" or 0x20 <= o <= 0x7E or 0xA0 <= o <= 0x24F:
            score += 0.2
        elif o < 0x20 or 0x7F <= o <= 0x9F or o >= 0xE000:  # control, private use, U+FFFD
            score -= 6
    return score


def decode(data, ctype):
    matches = re.findall(
        r'charset\s*=\s*["\x27]?([\w-]+)', ctype + " " + data[:1600].decode("ascii", "ignore"), flags=re.I
    )
    for name in [*(s.lower() for s in matches[:2]), "utf-8-sig"]:
        name = _ALIASES.get(name, name)
        if name not in _ALLOWED:
            continue
        try:
            return data.decode(name).lstrip("\ufeff")
        except UnicodeError:
            continue
    best = None
    for name in _LEGACY:
        try:
            text = data.decode(name).lstrip("\ufeff")
        except UnicodeError:
            continue
        score = _plausibility(text)
        if best is None or score > best[0]:
            best = (score, text)
    if best is not None:
        return best[1]
    return data.decode("utf-8", "replace")


def lines(text):
    for line in text.splitlines():
        line = flat(line)
        for i in range(0, len(line), 350):
            yield line[i : i + 350]


def select(tree, selector):
    if not re.fullmatch(r"[#.]?[\w-]{1,96}", selector):
        raise WebError("选择器支持单个标签、#id 或 .class")
    if selector.startswith("#"):
        return tree.xpath("descendant-or-self::*[@id=$name]", name=selector[1:])
    if selector.startswith("."):
        return tree.xpath(
            "descendant-or-self::*[contains(concat(' ',normalize-space(@class),' '),$name)]",
            name=" " + selector[1:] + " ",
        )
    return tree.xpath("descendant-or-self::*[name()=$name]", name=selector.lower())


def records(tree, base, row, fields):
    if not row:
        if fields:
            raise WebError("指定 fields 时还需填写重复行的 row 选择器")
        return []
    mapping = {}
    for spec in fields.split(",") if fields else []:
        key, _, expression = spec.strip().partition("=")
        selector, _, attr = expression.strip().partition("@")
        if (
            not re.fullmatch(r"[\w-]{1,32}", key)
            or key in mapping
            or not expression
            or len(mapping) >= 20
            or attr not in ("", "href", "src", "alt", "datetime", "title")
        ):
            raise WebError("fields 格式为 标题=h2,网址=a@href，最多 20 个不同列名")
        mapping[key] = (selector, attr)
    rows = []
    used = 0
    for n in select(tree, row)[:500]:
        record = {}
        for key, (selector, attr) in mapping.items():
            nodes = select(n, selector) if selector else [n]
            vals = []
            for x in nodes[:25]:
                value = flat(x.get(attr) if attr else x.text_content())
                if attr in ("href", "src") and value:
                    try:
                        value = clean_url(urljoin(base, value))
                    except ValueError:
                        value = ""
                if value:
                    vals.append(value)
            record[key] = " | ".join(vals)[:1500]
        if not mapping:
            cells = n.xpath("./th|./td")[:30] or [n]
            record = {f"列{i+1}": flat(cell.text_content())[:1500] for i, cell in enumerate(cells)}
        if any(record.values()):
            used += sum(map(len, record.values()))
            if used > 130000:
                raise WebError("表格太大，请缩小行或列范围")
            rows.append(record)
    if not rows:
        raise WebError("没有匹配到数据行，请检查 row 和 fields，动态页可指定 render=true")
    return rows


def github_lines(tree):
    """Read only the file array, never serialize the rest of the application state."""
    for node in tree.xpath('//script[@type="application/json" and @data-target="react-app.embeddedData"]'):
        try:
            payload = json.loads(node.text or "")["payload"]
        except (ValueError, KeyError, TypeError, RecursionError):
            continue
        if not isinstance(payload, dict):
            continue
        for key in ("codeViewBlobLayoutRoute.StyledBlob", "blob"):
            blob = payload.get(key)
            raw = blob.get("rawLines") if isinstance(blob, dict) else None
            if isinstance(raw, list) and raw and all(isinstance(s, str) and "\n" not in s for s in raw):
                return raw


def html_parts(tree, url, scope="", row="", fields=""):

    def first(xpath):
        result = tree.xpath(xpath)
        return flat(result[0]) if result else ""

    title = (
        first("//title/text()") or first("//meta[@property='og:title']/@content") or first("//h1//text()")
    )
    published = first("//meta[@property='article:published_time']/@content") or first("//time/@datetime")
    base = urljoin(url, first("//base/@href"))
    onion_host = urlsplit(url).hostname or ""
    for node in tree.xpath(
        "//script|//style|//noscript|//template|//svg|//iframe|//canvas|//form|//comment()|//*[@hidden or @aria-hidden='true']"
    ):
        if node.getparent() is not None:
            if hasattr(node, "drop_tree"):
                node.drop_tree()
            else:
                node.getparent().remove(node)
    if scope:
        regions = select(tree, scope)
        if not regions:
            raise WebError("页面中没有匹配 selector 的区域")
        chosen = set(regions)
        regions = [n for n in regions if not any(p in chosen for p in n.iterancestors())][:500]
    else:
        main = tree.xpath("//main|//*[@role='main']|//article")
        regions = (
            [main[0]]
            if len(main) == 1 or (main and main[0].tag == "main")
            else tree.xpath("//body") or [tree]
        )
        # Prioritize the README over the repository navigation. Keep file links below.
        if re.fullmatch(r"https://github\.com/[^/?]+/[^/?]+/?", url):
            articles = tree.xpath('//article[contains(concat(" ",normalize-space(@class)," ")," markdown-body ")]')
            if articles:
                regions = articles
    links = {}
    # Main content takes precedence over repeated nav menus.
    for parent in (regions if scope else [*regions, tree]):
        for a in parent.xpath("descendant-or-self::a[@href]"):
            href = a.get("href", "").strip()
            if (
                not href
                or href.startswith(("#", "?share="))
                or re.match("^(?!https?:)[a-z][a-z0-9+.-]*:", href, re.I)
            ):
                continue
            try:
                dest = urljoin(base, href)
                same_service = onion_host.endswith(".onion") and urlsplit(dest).hostname == onion_host
                target = clean_url(dest, allow_onion=same_service)
            except (ValueError, UnicodeError):
                continue
            if target != url:
                links.setdefault(
                    target, flat(a.text_content() or a.get("title") or a.get("aria-label"))[:120]
                )
            if len(links) >= MAX_LINKS:
                break
        if len(links) >= MAX_LINKS:
            break
    # Surface public media links after ordinary anchors. Fetch only on explicit open.
    for parent in regions:
        for media in parent.xpath(".//img|.//video|.//video/source"):
            if len(links) >= MAX_LINKS:
                break
            source = media.get("data-src") or media.get("data-original") or media.get("src", "")
            if not source or source.startswith(("#", "data:", "blob:")):
                continue
            try:
                target = clean_url(urljoin(base, source))
            except ValueError:
                continue
            label = "图片" if media.tag == "img" else "视频"
            if target != url:
                links.setdefault(target, label + " " + flat(media.get("alt") or media.get("title"))[:115])
    content = []
    blocks = set(
        "article aside blockquote br dd div dl dt figcaption footer h1 h2 h3 h4 h5 h6 header hr li main p pre section summary tr ul ol".split()
    )

    def emit(node):
        tag = node.tag
        if not scope and tag in ("nav", "aside", "footer"):
            return
        if tag in blocks:
            content.append("\n")
        if tag == "img":
            content.append(" " + node.get("alt", "") + " ")
        if tag in ("td", "th") and node.getprevious() is not None:
            content.append(" | ")
        if node.text:
            content.append(node.text if tag == "pre" else " ".join(node.text.splitlines()))
        for child in node:
            emit(child)
            if child.tail:
                content.append(" ".join(child.tail.splitlines()))
        if tag in blocks:
            content.append("\n")

    for node in regions:
        emit(node)
        content.append("\n")
    extracted = records(tree, base, row, fields)
    return (
        title,
        published,
        "".join(content),
        [{"url": k, "text": v} for k, v in links.items()],
        extracted,
    )


def pdf_content(data, start):
    helper = os.environ.get("PI_WEB_PDF_PYTHON", sys.executable)
    try:
        p = subprocess.run(
            [helper, "-I", "-X", "utf8", str(Path(__file__).with_name("pdf_text.py")), str(start)],
            input=data,
            capture_output=True,
            timeout=30,
        )
    except subprocess.TimeoutExpired as e:
        raise WebError("PDF 文本提取超出本次时间预算") from e
    if p.returncode:
        raise WebError("PDF 文本提取失败 " + p.stderr.decode("utf-8", "replace")[-400:])
    return json.loads(p.stdout)


def xml_text(raw, url):
    root = etree.fromstring(
        raw, parser=etree.XMLParser(no_network=True, resolve_entities=False, load_dtd=False)
    )
    out, links = [], []
    for element in root.iter():
        if not isinstance(element.tag, str):
            continue
        if element.text:
            out.append(element.text)
        if etree.QName(element).localname in ("loc", "link") and len(links) < MAX_LINKS:
            name = element.get("href") or element.text
            if not name:
                continue
            try:
                links.append(dict(text="link", url=clean_url(urljoin(url, name.strip()))))
            except ValueError:
                pass
    return flat(next(iter(out), ""))[:120], "\n".join(out), links


def publication(data):
    """Project only the record itself, not its references or linked works."""
    if not isinstance(data, dict) or not isinstance(data.get("message"), dict):
        return None
    record = data["message"]
    if not record.get("DOI") or not record.get("title"):
        return None
    keys = (
        "title",
        "DOI",
        "author",
        "issued",
        "published-online",
        "published-print",
        "container-title",
        "publisher",
        "volume",
        "issue",
        "page",
        "URL",
        "license",
        "abstract",
    )
    details = {k: record[k] for k in keys if record.get(k)}
    return flat(record["title"][0]), json.dumps(details, ensure_ascii=False, indent=1)


def check_html(title, text):
    if re.search(
        r"^(just a moment|access denied|安全验证|百度安全验证|验证码|captcha|attention required|安全检查|访问验证|人机验证|请完成安全验证|请登录后访问|访问受限|请求过于频繁|verify you are human|unusual traffic)",
        title,
        re.I,
    ):
        raise WebError("站点要求验证，未读取受限内容")
    if missing_page(title, text):
        raise WebError("页面失效或内容已移除，不能作为原文")


def document(r, selector="", page=1, rendered=False, row="", fields=""):
    require_ok(r)
    url = r.url
    ctype = r.headers.get("content-type", "").lower()
    mime = ctype.split(";")[0]
    title = published = ""
    links = []
    extra = {}
    source_lines = None
    if r.data[:5] == b"%PDF-" or mime == "application/pdf":
        pdf = pdf_content(r.data, page)
        title, text = pdf.pop("title"), pdf.pop("text")
        extra.update(pdf)
        mime = "application/pdf"
    elif "html" in mime or r.data[:200].lstrip().lower().startswith((b"<!doctype html", b"<html")):
        tree = html.document_fromstring(decode(r.data, ctype) or "<html/>", parser=html.HTMLParser(no_network=True))
        blob = not (selector or row or fields) and re.match(r"https://github\.com/[^/?]+/[^/?]+/blob/", url)
        if blob:
            source_lines = github_lines(tree)
        title, published, text, links, rows = html_parts(tree, url, selector, row, fields)
        if rows:
            extra["rows"] = rows
            extra["rowLimit"] = len(rows) >= 500
            text = "\n".join(" | ".join(f"{k}={v}" for k, v in item.items()) for item in rows)
        check_html(title, text)
        if blob:
            if not source_lines:
                raise WebError("GitHub 未提供可读的文件源码，无法用导航文字核实文件内容")
            extra["sourceFile"] = True
            published = ""
    elif "xml" in mime or r.data.lstrip().startswith(b"<?xml"):
        title, text, links = xml_text(r.data, url)
    elif mime.startswith("text/") or "json" in mime or mime in ("application/javascript", ""):
        text = decode(r.data, ctype)
        if "json" in mime:
            try:
                data = json.loads(text)
                projected = publication(data) if urlsplit(url).hostname == "api.crossref.org" else None
                if (urlsplit(url).hostname == "registry.npmjs.org" and urlsplit(url).path.endswith("/latest")
                        and isinstance(data, dict) and data.get("name") == unquote(urlsplit(url).path[1:-7])):
                    title = "npm · " + data["name"]
                    fields = ("name", "version", "description", "license", "homepage", "repository",
                              "engines", "keywords", "dependencies", "peerDependencies")
                    text = json.dumps({k: data[k] for k in fields if k in data}, ensure_ascii=False, indent=1)
                    extra.update(metadataOnly=True, warning="npm 包元数据，仅代表注册表记录，未查阅源码")
                elif projected:
                    title, text = projected
                    extra["metadataOnly"] = True
                else:
                    text = json.dumps(data, ensure_ascii=False, indent=1)
            except ValueError:
                pass
    else:
        raise WebError(f"不支持的文件类型 {mime}")
    if not source_lines and not text.strip() and not links:
        raise WebError("没有提取到可读文字，可尝试 render=true 或检查是否为扫描件")
    result = []
    if urlsplit(url).hostname == "api.crossref.org":
        extra["warning"] = "Crossref 出版元数据，只可核对著录信息，不代表读过论文全文"
    elif url.startswith("https://www.bilibili.com/video/"):
        extra["warning"] = "仅读取公开视频页文字，未观看视频或核实字幕"
    elif url.startswith("https://arxiv.org/abs/"):
        extra["warning"] = "arXiv 摘要页，核实全文请另读 PDF"
    elif (urlsplit(url).hostname or "").endswith(".wikipedia.org"):
        extra["warning"] = "维基百科条目，属于二手资料，重要结论应追溯所引文献"
    size = 0
    truncated = False
    for s in source_lines if source_lines else lines(text):
        if source_lines:
            # Preserve indentation and blank lines so L numbers match GitHub.
            s = re.sub(r"[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "", s)
            if len(s) > 14000:
                s = s[:14000]
                truncated = True
        if size + len(s) + 1 > MAX_TEXT or len(result) >= 8000:
            truncated = True
            break
        result.append(s)
        size += len(s) + 1
    return dict(
        url=url,
        title=flat(title)[:220] or urlsplit(url).hostname,
        mime=mime,
        scoped=bool(selector or row),
        published=flat(published)[:72],
        retrieved=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        rendered=rendered,
        lines=result,
        links=links,
        truncated=truncated,
        **extra,
    )


def missing_page(title, text=""):
    prefix = r"^(?:404(?:\s*[-|_–—:]\s*|\s+|$)|页面不存在|页面已(?:删除|失效)|您访问的页面不存在|内容已(?:被删除|删除|下架)|视频去哪了呢|该视频(?:已下架|已删除|不存在)|文章已被删除|找不到页面|page not found\b|not found(?:$|\s*[-|]))"
    if re.search(prefix, flat(title), re.I):
        return True
    return bool(
        len(text) < 800
        and re.search(
            r"^(?:该内容已被发布者删除|该内容已被删除|此内容因违规无法查看|抱歉，您访问的页面不存在|the requested page (?:was not found|does not exist))",
            flat(text),
            re.I,
        )
    )


def read(url, selector="", page=1, render=False, check=None, row="", fields="", *, allow_onion=False):
    r = require_ok(request(url, check=check, pdf=not check, timeout=5 if check else 16,
                           allow_onion=allow_onion and not render and not check))
    onion = (urlsplit(r.url).hostname or "").endswith(".onion")
    is_html = "html" in r.headers.get("content-type", "").lower()
    if not is_html and (row or fields or selector):
        raise WebError("按选择器提取只用于 HTML 页面")
    if render and not is_html:
        render = False
    if not render:
        try:
            item = document(r, selector, page, row=row, fields=fields)
        except WebError as e:
            if onion or check or not is_html or not str(e).startswith("没有提取"):
                raise
        else:
            if (
                check
                or onion
                or not is_html
                or item.get("sourceFile")
                or selector
                or row
                or len("".join(item["lines"])) > 350
                or not re.search(
                    rb'(enable javascript|<div [^>]*id=["\x27](?:app|root|__next)["\x27]|<script[^>]*src=)',
                    r.data,
                    re.I,
                )
            ):
                return item
    from render import browser_html

    try:
        return document(browser_html(r), selector, page, True, row, fields)
    except Exception as e:
        if not render and "item" in locals():
            item["warning"] = "动态渲染未完成，返回静态内容。" + str(e)[:200]
            return item
        raise
