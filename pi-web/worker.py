"""One request over stdin. No listening socket, cookie jar or persistent worker."""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract import read
from research import crawl, research, search, safe_detail
from retrieval import excluded


def run(args):
    action = args["action"]
    if action == "tab":
        if os.environ.get("PI_WEB_BENCH") or os.environ.get("PI_OFFLINE") == "1":
            raise ValueError("离线与评测进程不读取本机浏览器")
        from tab import read_tab

        return dict(pages=[read_tab(args["url"])])
    if action == "knowledge":
        from knowledge import lookup

        return lookup(args)

    def number(key, default, upper):
        n = args.get(key, default)
        if type(n) is not int or not 1 <= n <= upper:
            raise ValueError(f"{key} 应为 1 到 {upper} 的整数")
        return n

    domain = args.get("domain", "")
    engine = args.get("engine", "auto")
    extraction = dict(
        selector=args.get("selector", ""),
        row=args.get("row", ""),
        fields=args.get("fields", ""),
        render=args.get("render") is True,
    )
    if action in ("research", "search"):
        simple = action == "search"
        trace = []
        count = number("count", 6 if simple else 4, 12 if simple else 8)
        if simple and args.get("verify") is False:
            hits, notes = search(args["query"], count, domain, engine, trace)
            return dict(results=hits, warnings=notes, trace=trace)
        result = research(
            [args["query"]] if simple else args["queries"],
            count,
            domain,
            engine,
            search_only=simple,
            deep=args.get("deep"),
            trace=trace,
            skip=args.get("skip", []),
            cache_gaps=args.get("cacheGaps", {}),
            guides=args.get("guides"),
        )
        return dict(result, trace=trace)
    if excluded(args["url"]):
        raise ValueError("已排除评测资料")
    if action == "reference":
        # The extension resolves a public symbol to a canonical documentation
        # URL locally. Recheck before each request and never follow a redirect.
        url = args["url"]
        if url not in (
            "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Regular_expressions/Unicode_character_class_escape",
            "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols",
        ) and not url.startswith((
            "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/",
            "https://docs.python.org/3/library/",
            "https://nodejs.org/api/",
        )):
            raise ValueError("仅支持预设的编程文档来源")

        def pinned(target):
            if target != url:
                raise ValueError("文档地址发生跳转，未读取新地址")

        page = read(url, check=pinned)
        if page["url"] != url or page["mime"] != "text/html" or page["rendered"]:
            raise ValueError("未取得指定的静态文档正文")
        return dict(pages=[page])
    if action == "open":
        if args.get("media") is True or "second" in args:
            from media import inspect_media

            second = args.get("second", 0)
            if type(second) not in (float, int) or not 0 <= second <= 86400:
                raise ValueError("媒体时间必须为 0 到 86400 秒")
            if any(extraction.values()) or "page" in args:
                raise ValueError("媒体读取不能同时指定表格、渲染或 PDF 提取选项")
            return dict(pages=[inspect_media(args["url"], second, args.get("preview") is True)])
        page = read(args["url"], page=number("page", 1, 99999), allow_onion=True, **extraction)
        if excluded(" ".join([page["url"], page["title"], *page["lines"]])):
            raise ValueError("已排除评测资料")
        return dict(pages=[page])
    if action == "crawl":
        return crawl(
            args["url"],
            number("count", 5, 5 if extraction["render"] else 30),
            number("depth", 1, 5),
            args.get("include", ""),
            refresh=args.get("refresh") is True,
            **extraction,
        )
    raise ValueError("不支持的工具")


if __name__ == "__main__":
    try:
        print(json.dumps(run(json.load(sys.stdin)), ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"error": safe_detail(e)}, ensure_ascii=False))
