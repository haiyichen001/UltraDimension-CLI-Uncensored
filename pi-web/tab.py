"""One user-approved snapshot of a selected Windows browser document. No input or navigation."""

from datetime import datetime, timezone
import re
import sys
import time
from urllib.parse import unquote, urlsplit

from extract import MAX_TEXT, check_html, flat, lines
from network import WebError, clean_url


def target(value):
    raw = str(value).strip()
    if not raw.startswith("https://") or "#" in raw:
        raise WebError("请提供地址栏内不含片段的 HTTPS 正文网址")
    url = clean_url(raw)
    u = urlsplit(url)
    if (not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+", u.hostname)
            or u.hostname.endswith((".lan", ".test", ".home", ".corp"))
            or (u.query and not re.fullmatch(r"(?:id|p|page)=\d+(?:&(?:id|p|page)=\d+)*", u.query))
            or re.search(r"/(?:sign[-_]?in|login|logout|oauth2?|account|admin|auth|settings|password|reset|"
                         r"messages|inbox|checkout|billing)(?:/|$)", unquote(u.path), re.I)):
        raise WebError("只接受公开正文网址，排除账号页和可能含凭据的参数")
    return url


def first_browser():
    """Select the frontmost visible browser window, never scan other tabs for a match."""
    import ctypes as c
    from ctypes import wintypes as w
    import ntpath

    user, kernel = c.windll.user32, c.windll.kernel32
    kernel.OpenProcess.restype = w.HANDLE
    kernel.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD)]
    kernel.CloseHandle.argtypes = [w.HANDLE]
    selected = []
    allowed = {"Chrome_WidgetWin_1": {"chrome.exe", "msedge.exe"}, "MozillaWindowClass": {"firefox.exe"}}

    @c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def visit(handle, _):
        hwnd = w.HWND(handle)
        if not user.IsWindowVisible(hwnd) or user.IsIconic(hwnd):
            return True
        cls = c.create_unicode_buffer(128)
        user.GetClassNameW(hwnd, cls, len(cls))
        if cls.value not in allowed:
            return True
        pid = w.DWORD()
        user.GetWindowThreadProcessId(hwnd, c.byref(pid))
        process = kernel.OpenProcess(0x1000, False, pid)
        if not process:
            return True
        try:
            path, size = c.create_unicode_buffer(32768), w.DWORD(32768)
            if kernel.QueryFullProcessImageNameW(process, 0, path, c.byref(size)):
                if ntpath.basename(path.value).lower() in allowed[cls.value]:
                    selected.append(handle)
                    return False
        finally:
            kernel.CloseHandle(process)
        return True

    user.EnumWindows(visit, 0)
    if not selected:
        raise WebError("请在 Chrome、Edge 或 Firefox 中选中目标网页，保持窗口未最小化")
    return selected[0]


def selected_document(window):
    # Never descend into the first document, including its frames, to look for another URL.
    stack = [(window, 0)]
    for _ in range(1400):
        if not stack:
            break
        node, depth = stack.pop()
        kind = node.ControlTypeName
        if kind == "DocumentControl":
            if not node.IsOffscreen:
                return node
            continue
        if depth < 24 and kind not in {"EditControl", "TabControl", "ToolBarControl", "MenuControl"}:
            stack.extend((child, depth + 1) for child in reversed(node.GetChildren()))
    raise WebError("浏览器没有提供可见的网页文档，请选中目标标签页后重试")


def verify(doc, expected):
    pattern = doc.GetValuePattern() or doc.GetLegacyIAccessiblePattern()
    if not pattern or doc.IsOffscreen or target(pattern.Value) != expected:
        raise WebError("当前浏览器标签页与授权网址不一致，未读取正文")
    return tuple(doc.GetRuntimeId())


# TextPattern.DocumentRange includes form values. Only read static leaf names.
SKIP = {"DocumentControl", "EditControl", "ButtonControl", "CheckBoxControl", "RadioButtonControl",
        "ComboBoxControl", "SpinnerControl", "MenuControl", "ToolBarControl", "TabControl", "SliderControl",
        "PasswordControl", "WindowControl", "ListBoxControl", "ImageControl"}
SKIP_ROLES = {"form", "textbox", "searchbox", "combobox", "listbox", "spinbutton", "dialog",
              "alertdialog", "menu", "menuitem", "navigation", "banner", "contentinfo", "button", "option"}


def snapshot(doc, url, deadline):
    identity = verify(doc, url)
    title = flat(doc.Name or "")[:220]
    check_html(title, "")
    stack = [(child, 1) for child in reversed(doc.GetChildren())]
    body, size, visited = [], 0, 0
    truncated = False
    while stack:
        if time.monotonic() >= deadline or visited >= 12000 or size >= MAX_TEXT or len(body) >= 8000:
            truncated = True
            break
        node, depth = stack.pop()
        visited += 1
        kind = node.ControlTypeName
        if depth > 64 or kind in SKIP or node.IsPassword:
            continue
        role = (node.AriaRole or "").lower()
        if role in SKIP_ROLES or (kind != "HyperlinkControl" and node.IsKeyboardFocusable):
            continue
        children = node.GetChildren()
        if children:
            stack.extend((child, depth + 1) for child in reversed(children))
        elif kind == "TextControl":
            for part in lines((node.Name or "")[:MAX_TEXT]):
                if size + len(part) + 1 > MAX_TEXT or len(body) == 8000:
                    truncated = True
                    break
                body.append(part)
                size += len(part) + 1
    if verify(doc, url) != identity:
        raise WebError("读取期间标签页发生变化，已丢弃内容")
    sample = "\n".join(body[:12])[:1600]
    title = flat(doc.Name or title)[:220]
    check_html(title, sample)
    if not title:
        check_html(sample, sample)
    if re.search(r"^(?:登录|登陆|注册|sign in|log in|just a moment|checking your browser|请稍候|请稍等)"
                 r"(?:\b|[\s.。…·|_-])", title, re.I) or re.search(
            r"verify (?:that )?you are human|performing security verification|enable javascript and cookies"
            r"|验证您是人类|验证您是真人|正在验证您|请完成安全验证|请先登录后|请登录后[查阅]", sample, re.I):
        raise WebError("仍是验证或登录页，未取得正文。请在浏览器内完成验证后再读取")
    if not body:
        raise WebError("未找到可读静态正文，请等待页面加载完成")
    return dict(url=url, title=title or urlsplit(url).hostname, mime="text/plain", scoped=True,
                browserTab=True, rendered=True, retrieved=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                lines=body, links=[], truncated=truncated, warning="本机标签页静态文字，仅含浏览器已加载的内容")


def read_tab(raw):
    url = target(raw)
    if sys.platform != "win32":
        raise WebError("本机浏览器标签页读取仅支持 Windows")
    try:
        import uiautomation as ui
    except ImportError:
        raise WebError("请在 Pi Web 主环境中安装 conda-forge 的 uiautomation") from None
    try:
        handle = first_browser()
        window = ui.ControlFromHandle(handle)
        doc = selected_document(window)
        page = snapshot(doc, url, time.monotonic() + 14)
        if first_browser() != handle or verify(selected_document(window), url) != tuple(doc.GetRuntimeId()):
            raise WebError("活动文档已变化，未返回正文")
        return page
    except WebError:
        raise
    except Exception:
        # Native exceptions can contain UI properties from the wrong document.
        raise WebError("浏览器未能提供稳定的文档地址或文字，请选中目标页并等待加载完成") from None
