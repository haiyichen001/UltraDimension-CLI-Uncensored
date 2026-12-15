/** Run the CLI, extension and Python worker. Only transport and model responses are scripted. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const home = process.env.UD_PI_HOME;
test("Pi CLI 搜索限流后换源，读目录下的原文，发现跨年错引并复查一次", { skip: !home }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "ud-research-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, "agent");
  const dir = join(agent, "extensions", "pi-web");
  const original = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  const config = JSON.parse(readFileSync(join(original, "extensions/pi-web/runtime.json"), "utf8"));
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined, PI_CODING_AGENT_DIR: agent };
  const installed = spawnSync(process.execPath, [join(import.meta.dirname, "install.mjs"),
    config.python, config.pdfPython], { env, cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(installed.status, 0, installed.stderr);
  const worker = join(dir, "worker.py");
  const originalWorker = readFileSync(worker, "utf8");
  writeFileSync(worker, originalWorker.replace('if __name__ == "__main__":', [
    "import extract, research as provider, retrieval, network, socket",
    "def unexpected(*a, **kw): raise AssertionError('fixture used network')",
    "socket.getaddrinfo = unexpected",
    "def download(url, check=None, **kw):",
    "    if check: check(url)",
    "    if url.startswith(('https://mcp.exa.ai/', 'https://api.exa.ai/', 'https://www.so.com/')):",
    "        return network.Response(url, 429, {}, b'')",
    "    if url.startswith('https://www.bing.com/'): body = '<rss></rss>'",
    "    elif url.startswith('https://html.duckduckgo.com/html/'):",
    "        body = '<div class=\"result\"><a class=\"result__a\" href=\"https://example.org/list\">蓝鲸样品 2024</a></div>'",
    "    elif url == 'https://example.org/robots.txt': body = 'User-agent: *\\nAllow: /'",
    "    elif url == 'https://example.org/list':",
    "        body = '<p>' + '资料目录 ' * 35 + '</p><p><a href=\"/survey\">蓝鲸样品 2024</a></p>'",
    "    elif url == 'https://example.org/survey':",
    "        body = '<p>2023 年蓝鲸样品数为 82 个</p><p>2024 年蓝鲸样品数为 10 个</p><p>' + '样品说明' * 30 + '</p>'",
    "    else: raise AssertionError(url)",
    "    return network.Response(url, 200, {'content-type':'text/html'}, body.encode())",
    "provider.request = retrieval.request = extract.request = download",
    "provider.CrawlPolicy = lambda url: network.CrawlPolicy(url, download)",
    'if __name__ == "__main__":',
  ].join("\n")));
  const trace = join(root, "trace");
  const claim = (n: number) => "2024 年蓝鲸样品数为 " + n + " 个 [W1](https://example.org/survey) L1–L2";
  const proc = spawnSync(process.execPath, [
    join(home!, "dist/bundle/cli.js"), "--no-context-files", "--no-extensions", "--no-session",
    "--no-mcp", "--no-skills", "--mode", "json", "-e", join(import.meta.dirname, "../pi-ud/test/fixture.ts"),
    "-e", join(dir, "index.ts"), "--model", "ud-a100/fixture", "--tools", "web_research,web_find",
    "-p", "查证 2024 年蓝鲸样品数，注明原文。",
  ], {
    encoding: "utf8", cwd: root, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    env: { ...env, UD_FIXTURE_SCRIPT: JSON.stringify(["@webresearch", claim(82), "@webfind", claim(10)]),
      UD_FIXTURE_TRACE: trace, UD_FIXTURE_TOOL: "1" },
  });
  assert.equal(proc.status, 0, proc.error?.message || proc.stderr);
  const events = proc.stdout.trim().split(/\r?\n/).map((s) => JSON.parse(s));
  const requests = readFileSync(trace, "utf8").trim().split("\n");
  const output = JSON.parse(requests[1]).messages.at(-1).content[0].text;
  assert.match(output, /站内补读自 https:\/\/example\.org\/list/);
  assert.match(output, /Q1 W1/);
  assert.match(output, /2024 年蓝鲸样品数为 10 个/);
  assert.ok(requests[2]?.includes("只匹配到其他年份"));
  assert.equal(events.filter((e) => e.type === "entry_appended" && e.entry.customType === "web-check").length, 1);
  assert.deepEqual(events.filter((e) => e.type === "tool_execution_end").map((e) => [e.toolName, e.isError]),
    [["web_research", false], ["web_find", false]]);
  const messages = events.filter((e) => e.type === "message_end").map((e) => e.message);
  assert.equal(messages.filter((m) => m.role === "assistant").at(-1).content[0].text, claim(10));
});
