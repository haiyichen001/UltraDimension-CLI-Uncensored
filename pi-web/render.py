"""One ephemeral Firefox context per rendered page. All remote bytes go through network.request."""

import time
from urllib.parse import urljoin
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout
from network import request, clean_url, Response, WebError, MAX_BYTES, origin

KEEP = {
    "content-type",
    "access-control-allow-origin",
    "access-control-allow-methods",
    "access-control-allow-headers",
    "content-security-policy",
    "x-content-type-options",
    "cross-origin-resource-policy",
    "cross-origin-opener-policy",
}


def browser_html(seed):
    with sync_playwright() as p:
        # No pass-through route. Unintercepted traffic has a deliberately non-resolving proxy.
        browser = p.firefox.launch(
            headless=True,
            proxy={"server": "http://blocked.invalid"},
            firefox_user_prefs={
                "media.peerconnection.enabled": False,
                "network.dns.disablePrefetch": True,
                "network.prefetch-next": False,
                "network.http.speculative-parallel-limit": 0,
                "dom.push.enabled": False,
                "network.captive-portal-service.enabled": False,
            },
        )
        try:
            context = browser.new_context(service_workers="block", accept_downloads=False, locale="zh-CN")
            context.route_web_socket("**/*", lambda ws: ws.close())
            budget = {"bytes": 0, "resources": 0}
            deadline = time.monotonic() + 28
            page = context.new_page()
            page.on("dialog", lambda d: d.dismiss())
            page.on("popup", lambda popup: popup.close())

            def intercept(route):
                req = route.request
                try:
                    if (
                        req.method != "GET"
                        or req.resource_type not in {"document", "stylesheet", "script", "xhr", "fetch"}
                        or time.monotonic() > deadline
                        or budget["resources"] >= 64
                        or budget["bytes"] >= MAX_BYTES
                    ):
                        return route.abort()
                    url = clean_url(req.url)
                    if req.resource_type == "document":
                        if url != seed.url or req.frame != page.main_frame:
                            return route.abort()
                        res = seed
                    else:
                        if req.resource_type in {"xhr", "fetch"} and origin(url) != origin(seed.url):
                            return route.abort()
                        budget["resources"] += 1
                        res = request(url, limit=3 * 1024 * 1024, timeout=5, single=True)
                        budget["bytes"] += len(res.data)
                    headers = {k: v for k, v in res.headers.items() if k in KEEP}
                    if res.status in (301, 302, 303, 307, 308) and res.headers.get("location"):
                        # Playwright only calls the interceptor on the first hop.
                        # Do not let the browser follow an unchecked redirect.
                        if req.resource_type in ("xhr", "fetch"):
                            return route.abort()
                        res = request(
                            clean_url(urljoin(url, res.headers["location"])),
                            limit=3 * 1024 * 1024,
                            timeout=5,
                        )
                        budget["bytes"] += len(res.data)
                        headers = {k: v for k, v in res.headers.items() if k in KEEP}
                    return route.fulfill(status=res.status, headers=headers, body=res.data)
                except Exception:
                    return route.abort()

            context.route("**/*", intercept)
            page.goto(seed.url, wait_until="domcontentloaded", timeout=26000)
            try:
                page.wait_for_load_state("networkidle", timeout=4500)
                page.wait_for_function(
                    "() => document.body && document.body.innerText.trim().length > 50", timeout=3000
                )
            except PlaywrightTimeout:
                pass
            if clean_url(page.url) != seed.url:
                raise WebError("页面脚本试图跳转，未提取未知页面")
            content = page.content().encode()
            if len(content) > MAX_BYTES:
                raise WebError("动态文档过大")
            return Response(seed.url, 200, {"content-type": "text/html; charset=utf-8"}, content)
        finally:
            browser.close()
