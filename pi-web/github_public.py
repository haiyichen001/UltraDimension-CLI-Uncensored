"""Read-only GitHub lookups. Results are leads until the normal page reader checks them."""

from dataclasses import dataclass
import json
import math
import re
import time
from urllib.parse import quote, unquote, urlencode

from extract import flat
from network import MAX_BYTES, Throttled, WebError, require_ok, request


REPO = r"[a-zA-Z0-9_-]{1,100}/(?!\.{1,2}(?:[/#\s]|$))[a-zA-Z0-9_.-]{1,100}"
QUALIFIER = r"(?i)(?<!\S)(?:repo:|(?:is|type):(?:pr|issue)\b)"
ROOT = "https://github.com/"


@dataclass(frozen=True)
class Query:
    kind: str
    text: str
    repo: str = ""

    @property
    def scoped(self):
        return self.kind != "repositories"

    @property
    def bucket(self):
        if self.kind == "direct":
            return None
        return "github-tree" if self.kind == "path" else "github"

    @property
    def focus(self):
        if self.kind in ("direct", "path"):
            return ""
        return re.sub(r"(?i)(?<!\S)(?:repo|is|type|state|in|label|sort|language|stars):\S+", "", self.text)


def parse(query):
    # Preserve names such as github/docs, language qualifiers and quoted phrases.
    q = flat(re.sub(r"(?i)(?<!\S)site:\S+|(?<![a-z0-9_./:-])github(?:\.com)?(?![a-z0-9_./:-])|"
                    r"开源项目|开源仓库|项目地址|代码仓库", " ", query)).strip()
    page = re.fullmatch(rf"(?i)(?:https://)?github\.com/({REPO})/((?:issues|pull)/[1-9]\d*|blob/[^?#\s]+/[^?#\s]+)(?:#\S*)?", q)
    if page:
        path = unquote(page[2])
        if any(p in ("", ".", "..") for p in path.split("/")) or re.search(r"[\x00-\x1f\x7f\\]", path):
            raise WebError("GitHub 文件路径无效")
        return Query("direct", page[1] + "/" + page[2], page[1])
    direct = re.fullmatch(rf"(?i)(?:repo:|(?:https://)?github\.com/)?({REPO})/?(?:#([1-9]\d*))?", q)
    if direct:
        repo = direct[1].removesuffix(".git")
        if re.fullmatch(REPO, repo):
            return Query("direct", repo + ("/issues/" + direct[2] if direct[2] else ""), repo)
    # Accept the common shorthand "owner/name issues term" alongside native qualifiers.
    q = re.sub(rf"(?i)^({REPO})\s+(issues?|prs?)\b",
               lambda m: f"repo:{m[1]} is:{m[2].lower().rstrip('s')}", q)
    q = re.sub(rf"(?i)^({REPO})\s+(?=(?:is|type|path):)", r"repo:\1 ", q)
    if not re.search(QUALIFIER, q):
        return Query("repositories", q)
    scopes = re.findall(r"(?i)(?<!\S)repo:(\S*)", q)
    if len(scopes) > 1 or (scopes and not re.fullmatch(REPO, scopes[0])):
        raise WebError("请指定一个公开仓库 repo:owner/name")
    repo = scopes[0] if scopes else ""
    if re.search(r"(?i)(?<!\S)path:", q):
        path = re.fullmatch(rf"(?i)repo:{REPO}\s+path:(.+)", q)
        if not path:
            raise WebError("文件名查询格式为 repo:owner/name path:文件名或路径片段")
        return Query("path", path[1], repo)
    return Query("issues", q, repo)


def api(path, limit):
    r = request("https://api.github.com/" + path, limit=limit, timeout=7, single=True)
    moved = False
    if r.status in (301, 308) and path.startswith("repos/") and path.endswith("/git/trees/HEAD?recursive=1"):
        # A renamed repository redirects this endpoint to its immutable numeric ID.
        # Only accept that exact operation on GitHub's API, once.
        location = r.headers.get("location", "")
        if not re.fullmatch(r"https://api\.github\.com/repositories/[1-9]\d{0,19}/git/trees/HEAD\?recursive=1", location):
            raise WebError("GitHub 文件树迁移地址无效")
        r = request(location, limit=limit, timeout=7, single=True)
        moved = True
    if r.status == 429 or (r.status == 403 and (
        r.headers.get("x-ratelimit-remaining") == "0" or "retry-after" in r.headers
    )):
        retry = r.headers.get("retry-after")
        reset = r.headers.get("x-ratelimit-reset", "")
        if not retry and re.fullmatch(r"\d{1,10}", reset):
            retry = str(max(1, math.ceil(int(reset) - time.time())))
        raise Throttled(retry or "60", "GitHub 请求限流")
    if r.status == 422:
        raise WebError("GitHub HTTP 422，请检查公开仓库名和搜索限定词")
    return json.loads(require_ok(r).data), moved


def files(plan, count, notes):
    # Match the filename locally and pin each result to the returned commit.
    data, moved = api(f"repos/{plan.repo}/git/trees/HEAD?recursive=1", MAX_BYTES)
    sha = data.get("sha", "")
    # Both SHA-1 and SHA-256 repositories return full object IDs.
    if not re.fullmatch(r"[a-f0-9]{40}(?:[a-f0-9]{24})?", sha):
        raise WebError("GitHub 未返回有效的文件树版本")
    repo = plan.repo
    if moved:
        canonical = re.fullmatch(rf"https://api\.github\.com/repos/({REPO})/git/trees/{sha}", data.get("url") or "")
        if not canonical:
            raise WebError("GitHub 迁移后无法核对仓库名和文件树版本")
        repo = canonical[1]
        notes.append(f"GitHub 文件树已迁移，{plan.repo} → {repo}")
    if data.get("truncated"):
        notes.append("GitHub 仅返回部分文件树，未命中不能排除文件存在")
    needle = plan.text.casefold()
    matches = []
    for entry in data["tree"]:
        path = entry.get("path", "")
        if (entry.get("type") != "blob" or needle not in path.casefold()
                or re.search(r"[\x00-\x1f\x7f\\]", path) or any(p in ("", ".", "..") for p in path.split("/"))):
            continue
        name = path.rsplit("/", 1)[-1].casefold()
        matches.append((path.casefold() != needle, path != plan.text, name != needle, needle not in name, len(path), path))
    for *_, path in sorted(matches)[:count]:
        yield dict(url=f"{ROOT}{repo}/blob/{sha}/{quote(path)}", title=path,
                   engine="GitHub", published="", snippet=f"{repo} · 默认分支文件路径，内容待核实")


def search(plan, count, notes):
    if not plan.text:
        return
    if plan.kind == "direct":
        yield dict(url=ROOT + plan.text, title=plan.text, engine="GitHub", published="",
                   snippet="按指定名称定位，需读取原文确认。")
        return
    if plan.kind == "path":
        yield from files(plan, count, notes)
        return
    params = urlencode({"q": plan.text, "per_page": count})
    data, _ = api(f"search/{plan.kind}?{params}", 2_000_000)
    if data.get("incomplete_results"):
        notes.append("GitHub 搜索结果不完整，可缩小检索范围后重试")
    for item in data["items"]:
        if item.get("private"):
            continue
        if plan.kind == "issues":
            match = re.fullmatch(rf"https://github\.com/({REPO})/(issues|pull)/([1-9]\d*)", item.get("html_url") or "")
            if not match or (plan.repo and match[1].casefold() != plan.repo.casefold()):
                continue
            kind = "PR" if match[2] == "pull" else "Issue"
            other = "issue" if kind == "PR" else "pr"
            if re.search(rf"(?i)(?<!\S)(?:is|type):{other}\b", plan.text):
                continue
            yield dict(url=match[0], title=f"{match[1]} {kind} #{match[3]} {flat(item.get('title'))}",
                       engine="GitHub", published=flat(item.get("created_at"))[:10],
                       snippet=flat(item.get("state")) + " · " + flat(item.get("body"))[:620])
        else:
            name = item.get("full_name", "")
            if re.fullmatch(REPO, name):
                summary = [item.get("language"), f"{item['stargazers_count']} stars" if "stargazers_count" in item else "",
                           "archived" if item.get("archived") else "", item.get("description")]
                yield dict(url=ROOT + name, title=name, engine="GitHub", published="",
                           snippet=flat(" · ".join(s for s in summary if s))[:650])
