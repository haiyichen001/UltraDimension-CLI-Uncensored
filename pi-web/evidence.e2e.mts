/** Real CLI and hooks. Script an incorrect claim so the correction is reproducible. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const home = process.env.UD_PI_HOME;
test("Pi CLI 原文数值写错后定位原句并更正，只补查一次", { skip: !home }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "pi-cite-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, "agent");
  const dir = join(agent, "extensions", "pi-web");
  const config = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  const trace = join(root, "calls.jsonl");
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(config, "extensions/pi-web/runtime.json"), join(dir, "runtime.json"));
  writeFileSync(join(dir, "worker.py"), [
    "import sys, json",
    "r = json.load(sys.stdin)",
    "assert r['action'] == 'open' and r['url'] == 'https://example.org/survey'",
    "p = dict(title='调查', url=r['url'], mime='text/html', lines=['样品数为 10 个'], links=[], retrieved='fixture')",
    "print(json.dumps(dict(pages=[p])))",
  ].join("\n"));
  const claim = (n: number) => "样品数为 " + n + " 个 [W1](https://example.org/survey) L1";
  const script = ["@webopen", claim(99), "@webfind", claim(10)];
  const proc = spawnSync(process.execPath, [
    join(home!, "dist/bundle/cli.js"), "--no-context-files", "--no-extensions", "--no-session",
    "--no-mcp", "--no-skills", "--mode", "json", "-e", join(import.meta.dirname, "../pi-ud/test/fixture.ts"),
    "-e", join(import.meta.dirname, "index.ts"), "--model", "ud-a100/fixture", "--tools", "web_open,web_find",
    "-p", "请核实公开调查中样品数量并标明原文。",
  ], {
    encoding: "utf8", cwd: root, windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, PI_CODING_AGENT_DIR: agent,
      UD_FIXTURE_SCRIPT: JSON.stringify(script), UD_FIXTURE_TRACE: trace, UD_FIXTURE_TOOL: "1" },
  });
  assert.equal(proc.status, 0, proc.error?.message || proc.stderr);
  const events = proc.stdout.trim().split(/\r?\n/).map((s) => JSON.parse(s));
  const messages = events.filter((e) => e.type === "message_end").map((e) => e.message);
  const checks = events.filter((e) => e.type === "entry_appended" && e.entry.customType === "web-check");
  assert.equal(checks.length, 1);
  assert.equal(messages.filter((m) => m.role === "assistant").at(-1).content[0].text, claim(10));
  const requests = readFileSync(trace, "utf8").trim().split("\n");
  assert.equal(requests.length, 4);
  assert.match(requests[2], /未匹配数值或单位 99个/);
  assert.match(requests[3], /匹配 1 行/);
  assert.deepEqual(events.filter((e) => e.type === "tool_execution_end").map((e) => [e.toolName, e.isError]),
    [["web_open", false], ["web_find", false]]);
});
