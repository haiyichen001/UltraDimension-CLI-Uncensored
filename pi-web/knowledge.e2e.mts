// Pi CLI, real filesystem and real tests. Script only the model, and the
// remote page unless PI_KNOWLEDGE_LIVE=1. Never load a user's catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
const home = process.env.UD_PI_HOME;
const live = process.env.PI_KNOWLEDGE_LIVE === "1";
const here = import.meta.dirname;
test("Pi 实际运行测试，连续两次失败后自动查证、续做、修改并复测", { skip: !home }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "pi-kb-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, "agent"),
    dir = join(agent, "extensions", "pi-web");
  const original = join(
    process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"),
    "extensions",
    "pi-web",
  );
  const trace = join(root, "requests.jsonl");
  mkdirSync(dir, { recursive: true });
  const script = [
    "@kbtest",
    "@kbtest",
    "我将修复本地代码并运行测试。",
    "@kbedit",
    "@kbtest",
    "已修复并通过测试。",
  ];
  copyFileSync(join(original, "runtime.json"), join(dir, "runtime.json"));
  for (const name of readdirSync(here).filter((n) => n.endsWith(".py") && !n.startsWith("test_")))
    copyFileSync(join(here, name), join(dir, name));
  const page = "https://vuejs.org/api/reactivity-core.html";
  const catalog = join(root, "catalog.fixture");
  writeFileSync(
    catalog,
    "domains:\n  vue:\n    keywords: [Vue, watchEffect]\n    sources:\n      - url: " + page + "\n",
  );
  if (!live)
    writeFileSync(
      join(dir, "worker.py"),
      [
        "import json, sys",
        "r=json.load(sys.stdin)",
        "assert r['action']=='knowledge' and r['terms']=='watchEffect Vue'",
        "print(json.dumps({'pages':[{'url':r['source']['url'],'lines':['Vue watchEffect records changes automatically.'],'retrieved':'fixture','rendered':False}]}))",
      ].join("\n"),
    );
  writeFileSync(join(root, "sample.mjs"), "export function sample(){return false}\n");
  writeFileSync(
    join(root, "sample.test.mjs"),
    "import { sample } from './sample.mjs'; import assert from 'node:assert/strict';import test from 'node:test';test('simple',()=>assert.equal(sample(),true));\n",
  );
  const fixture = join(here, "..", "pi-ud", "test", "fixture.ts");
  const pi = spawnSync(
    process.execPath,
    [
      join(home!, "dist/bundle/cli.js"),
      "--no-context-files",
      "--no-extensions",
      "--no-mcp",
      "--no-skills",
      "--mode",
      "json",
      "-e",
      fixture,
      "-e",
      join(here, "index.ts"),
      "-e",
      join(here, "..", "pi-ud", "index.ts"),
      "--model",
      "ud-a100/fixture",
      "--tools",
      "edit,bash,knowledge_lookup",
      "-p",
      "修复本地 Vue watchEffect 项目代码并运行测试。",
    ],
    {
      encoding: "utf8",
      cwd: root,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      timeout: 60000,
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        PI_CODING_AGENT_DIR: agent,
        PI_KNOWLEDGE_SOURCES: catalog,
        PI_KNOWLEDGE_MEMORY: "1",
        UD_FIXTURE_SCRIPT: JSON.stringify(script),
        UD_FIXTURE_TRACE: trace,
        UD_FIXTURE_TOOL: "1",
      },
    },
  );
  assert.equal(pi.status, 0, pi.error?.message || pi.stderr);
  const requests = readFileSync(trace, "utf8").trim().split("\n");
  assert.equal(requests.length, script.length, pi.stderr + "\n" + pi.stdout.slice(-1400));
  assert.ok(!requests[1].includes(page));
  assert.ok(requests[2].includes(page), requests[2].slice(-1800));
  assert.match(requests[3], /ud-continue|直接调用工具/);
  assert.match(readFileSync(join(root, "sample.mjs"), "utf8"), /return true/);
  const outputs = pi.stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l))
    .filter((e) => e.type === "tool_execution_end");
  assert.deepEqual(
    outputs.map((e) => [e.toolName, e.isError]),
    [
      ["bash", true],
      ["bash", true],
      ["edit", false],
      ["bash", false],
    ],
  );
  assert.match(JSON.stringify(outputs.at(-1)), /pass 1/);
  assert.equal(readdirSync(join(agent, "knowledge-history")).length, 1);
});
