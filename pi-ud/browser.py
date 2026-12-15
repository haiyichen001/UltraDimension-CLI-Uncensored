"""Run one local UI test in a disposable, offline Playwright Firefox context."""

import json
import stat
import sys
from pathlib import Path, PureWindowsPath
from urllib.parse import quote, unquote, urlsplit

ORIGIN = "https://preview.invalid"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".gif": "image/gif",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}
CSP = (
    "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; "
    "frame-ancestors 'none'; sandbox allow-scripts allow-same-origin"
)


def local_file(root, name):
    # Reject Windows devices, UNC names and junctions before following any path.
    parts = name.replace("\\", "/").split("/")
    if not name or any(ord(c) < 32 or c in ':*?"<>|' for c in name):
        raise ValueError("只接受工作目录中的相对文件路径")
    path = root
    for part in parts:
        if part == ".":
            continue
        if (
            not part
            or part.startswith(".")
            or part.endswith((" ", "."))
            or PureWindowsPath(part).is_reserved()
        ):
            raise ValueError("禁止绝对路径、上级目录、隐藏文件或设备名")
        path = path / part
        meta = path.lstat()
        if (
            stat.S_ISLNK(meta.st_mode)
            or getattr(meta, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ):
            raise ValueError("不跟随链接或目录联接")
    if path.suffix.lower() not in TYPES or not path.is_file():
        raise ValueError("只支持 HTML 和静态页面资源")
    return path


def run(data, output):
    entry = local_file(Path.cwd(), data["path"])
    if entry.suffix.lower() not in (".html", ".htm"):
        raise ValueError("入口必须为本地 HTML 文件")
    steps = data.get("steps", [])
    if len(steps) > 20:
        raise ValueError("每次最多 20 步")
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.firefox.launch(
            headless=True,
            proxy={"server": "http://blocked.invalid"},
            firefox_user_prefs={
                "media.peerconnection.enabled": False,
                "network.dns.disablePrefetch": True,
                "network.prefetch-next": False,
                "network.http.speculative-parallel-limit": 0,
                "network.captive-portal-service.enabled": False,
            },
        )
        try:
            # Firefox's offline flag rejects even synthetic responses before routing.
            # The only route either fulfills from local files or aborts, never forwards.
            ctx = browser.new_context(
                service_workers="block",
                accept_downloads=False,
                locale="zh-CN",
                viewport={"width": 1280, "height": 800},
            )
            ctx.route_web_socket("**/*", lambda socket: socket.close())
            page = ctx.new_page()
            page.set_default_timeout(4000)
            page.on("dialog", lambda dialog: dialog.dismiss())
            page.on("popup", lambda popup: popup.close())
            remaining = 24 * 1024 * 1024
            blocked = 0

            def serve(route):
                nonlocal remaining, blocked
                request = route.request
                try:
                    url = urlsplit(request.url)
                    if (
                        request.method != "GET"
                        or url.scheme != "https"
                        or url.netloc != "preview.invalid"
                        or request.frame != page.main_frame
                    ):
                        raise ValueError()
                    file = local_file(entry.parent, unquote(url.path[1:]))
                    ext = file.suffix.lower()
                    if request.is_navigation_request() and ext not in (".html", ".htm"):
                        raise ValueError()
                    limit = min(remaining, 8 * 1024 * 1024)
                    with file.open("rb") as stream:
                        body = stream.read(limit + 1)
                    if len(body) > limit:
                        raise ValueError()
                    remaining -= len(body)
                except (OSError, ValueError):
                    blocked += 1
                    return route.abort()
                route.fulfill(
                    body=body,
                    content_type=TYPES[ext],
                    headers={
                        "Content-Security-Policy": CSP,
                        "X-Content-Type-Options": "nosniff",
                    },
                )

            ctx.route("**/*", serve)
            page.goto(ORIGIN + "/" + quote(entry.name), wait_until="load", timeout=8000)
            checks = 0
            for i, step in enumerate(steps, 1):
                action, target = step["action"], step["target"]
                try:
                    if action == "expect":
                        page.get_by_text(target, exact=True).filter(visible=True).first.wait_for()
                        checks += 1
                        continue
                    if target.startswith("css="):
                        item = page.locator(target)
                    elif action == "click":
                        item = page.get_by_text(target, exact=True)
                    elif action == "select":
                        # A wrapping label may include every option in its text.
                        item = page.get_by_role("combobox", name=target, exact=True).or_(
                            page.get_by_role("listbox", name=target, exact=True)
                        )
                    else:
                        item = page.get_by_label(target, exact=True).or_(
                            page.get_by_placeholder(target, exact=True)
                        )
                    if action == "click":
                        item.click()
                    elif action == "fill":
                        item.fill(step["value"])
                    elif action == "select":
                        item.select_option(label=step["value"])
                    elif action in ("check", "uncheck"):
                        item.set_checked(action == "check")
                    else:
                        raise ValueError("未知操作")
                except Exception as error:
                    raise ValueError(f"第 {i} 步 {action} 未完成，{error}") from error
            if not page.url.startswith(ORIGIN + "/"):
                raise ValueError("已离开本地预览页面")
            snapshot = page.locator("body").aria_snapshot()
            if data.get("screenshot"):
                image = page.screenshot(animations="disabled", timeout=5000)
                with Path(output).open("xb") as dest:
                    dest.write(image)
            return {
                "steps": len(steps),
                "checks": checks,
                "blocked": blocked,
                "snapshot": snapshot[:6000] + ("\n[已截断]" if len(snapshot) > 6000 else ""),
            }
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        print(json.dumps(run(json.load(sys.stdin), sys.argv[1]), ensure_ascii=False))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
