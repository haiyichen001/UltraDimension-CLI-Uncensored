"""Opt-in Windows test. Local Firefox fixture + installed Pi Web + scripted model. No external sites."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid

from playwright.sync_api import sync_playwright
import uiautomation as ui


def prompt(proc, message):
    key = uuid.uuid4().hex
    proc.stdin.write(json.dumps(dict(type="prompt", id=key, message=message)) + "\n")
    proc.stdin.flush()
    reply = settled = False
    notes, results = [], []
    for raw in proc.stdout:
        event = json.loads(raw)
        kind = event["type"]
        if kind == "extension_error":
            raise RuntimeError(event)
        if kind == "response" and event["id"] == key:
            assert event["success"], event
            reply = True
            if event.get("data", {}).get("disposition") != "started":
                settled = True
        if kind == "extension_ui_request" and event["method"] == "notify":
            notes.append(event["message"])
        if kind == "tool_execution_end":
            assert not event.get("isError"), event
            results.append(event["toolName"])
        if kind == "agent_settled":
            settled = True
        if reply and settled:
            return "\n".join(notes), results
    raise RuntimeError("Pi RPC 提前退出")


def exercise(temp, page, url, mark):
    repo = Path(__file__).resolve().parents[1]
    pi = Path(os.environ["UD_PI_HOME"]) / "dist/bundle/cli.js"
    original = Path(os.environ.get("PI_CODING_AGENT_DIR", Path.home() / ".pi/agent")) / "extensions/pi-web"
    agent = temp / "agent"
    directory = agent / "extensions/pi-web"
    directory.mkdir(parents=True)
    for src in original.iterdir():
        if src.suffix in (".py", ".ts") or src.name in ("runtime.json", "package.json"):
            shutil.copyfile(src, directory / src.name)
    trace = temp / "trace.jsonl"
    number = str(10000 + uuid.uuid4().int % 90000)
    answer = f"浏览器快照 [W1]({url})"
    env = dict(os.environ, PI_CODING_AGENT_DIR=str(agent), UD_FIXTURE_TRACE=str(trace),
               UD_FIXTURE_TOOL="1", UD_FIXTURE_SCRIPT=json.dumps(["@webfind", answer]))
    proc = subprocess.Popen([
        "node", str(pi), "--mode", "rpc", "--no-context-files", "--no-extensions", "--no-session",
        "--no-mcp", "--no-skills", "--no-prompt-templates", "-e", str(repo / "pi-ud/test/fixture.ts"),
        "-e", str(directory / "index.ts"), "--model", "ud-a100/fixture", "--tools", "web_open,web_find",
    ], stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf8", env=env, cwd=temp,
       creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        msg, _ = prompt(proc, "/web tab " + url + "/other")
        assert "不一致" in msg, msg
        msg, _ = prompt(proc, "/web tab " + url)
        assert "验证" in msg and "[W" not in msg, msg
        print("通过 网址不匹配和验证页拒绝入库", flush=True)
        page.set_content(f"""<html lang="zh"><title>{mark}</title><body>
          <article><h1>独立测试页面</h1><p>样品数 {number} 个</p><p hidden>HIDDEN_SENTINEL</p></article>
          <input value="INPUT_SENTINEL"><input type=password value="PASSWORD_SENTINEL">
          <textarea>TEXTAREA_SENTINEL</textarea><div contenteditable>EDITOR_SENTINEL</div>
          <iframe srcdoc="<p>IFRAME_SENTINEL</p>"></iframe></body></html>""")
        page.wait_for_timeout(350)
        msg, _ = prompt(proc, "/web tab " + url)
        assert "浏览器快照 W1" in msg and number in msg and "SENTINEL" not in msg, msg
        print("通过 读取选中标签，排除隐藏、输入框、密码、编辑框和内嵌页", flush=True)
        page.close()
        _, called = prompt(proc, "不要联网，只用 web_find 核对浏览器快照 W1 中的样品数。")
        assert called == ["web_find"], called
        calls = trace.read_text(encoding="utf8").splitlines()
        assert len(calls) == 2 and number not in calls[0] and number in calls[1]
        assert "SENTINEL" not in calls[1] and "匹配 1 行" in calls[1]
        assert "浏览器快照" in prompt(proc, "/web evidence")[0]
        assert "已清空" in prompt(proc, "/web clear")[0]
        assert "W1" not in prompt(proc, "/web sources")[0]
        print("通过 关闭页面后测试模型仅调用 web_find，命中随机数及行号，引用与清空生效", flush=True)
    finally:
        proc.stdin.close()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="ud-tab-e2e-") as work, sync_playwright() as pw:
        browser = pw.firefox.launch(headless=False, proxy={"server": "http://blocked.invalid"},
            firefox_user_prefs={"media.peerconnection.enabled": False, "network.dns.disablePrefetch": True,
                                "accessibility.force_disabled": -1, "network.captive-portal-service.enabled": False})
        try:
            mark = "UD-" + uuid.uuid4().hex
            url = "https://example.org/" + mark
            page = browser.new_page(service_workers="block")
            html = f"<title>Just a moment... {mark}</title><p>Verify you are human</p>"
            page.route("**/*", lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8",
                                                  body=html) if r.request.url == url else r.abort())
            page.goto(url)
            window = ui.WindowControl(searchDepth=1, ClassName="MozillaWindowClass", SubName=mark)
            assert window.Exists(4), "找不到测试窗口"
            exercise(Path(work), page, url, mark)
        finally:
            browser.close()
