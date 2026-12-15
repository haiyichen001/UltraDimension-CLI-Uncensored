// Opt-in Windows rehearsal with two real npm packages, no live model or user profile.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { exec, isolatedEnv } from "./checks.mjs";
import { metadata, stage } from "./update.mjs";
import { slot, readState, switchVersion, suffixes, json } from "./runtime.mjs";

const scratch = mkdtempSync(join(tmpdir(), "pi-upgrade-drill-"));
const root = join(scratch, "state"),
  prefix = join(scratch, "npm"),
  config = { root, prefix };
const scripts = join(prefix, "pi-ud-tools");
const installed = json(join(homedir(), ".pi", "ud-runtime", "installation.json"));
const env = isolatedEnv(join(scratch, "agent"), "");
let child;
try {
  const versions = process.argv.slice(2);
  const old = stage(prefix, metadata(versions[0] || "1.9.1"));
  console.log("原版", old.version);
  const next = stage(slot(root, "next"), metadata(versions[1] || "1.10.0"));
  assert.notEqual(next.version, old.version);
  console.log("候选", next.version);
  mkdirSync(scripts);
  for (const s of suffixes) copyFileSync(join(installed.prefix, "pi" + s), join(prefix, "pi" + s));
  copyFileSync(join(import.meta.dirname, "runtime.mjs"), join(scripts, "runtime.mjs"));
  writeFileSync(
    join(scripts, "launch.mjs"),
    'import {launch} from "./runtime.mjs";await launch(' +
      JSON.stringify(config) +
      ",process.argv.slice(2));",
  );
  const run = () =>
    exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "& .\\pi.ps1 --version"], {
      env,
      cwd: prefix,
      timeout: 15000,
    });
  const verify = (version) => {
    assert.equal(run(), version);
    assert.equal(
      exec("cmd.exe", ["/d", "/c", "pi.cmd", "--version"], { env, cwd: prefix, timeout: 15000 }),
      version,
    );
  };
  verify(old.version);
  child = spawn(
    process.execPath,
    [
      old.cli,
      "--mode",
      "rpc",
      "--offline",
      "--no-session",
      "--no-extensions",
      "--no-mcp",
      "--no-context-files",
      "--no-tools",
      "--no-skills",
    ],
    { cwd: scratch, env, windowsHide: true, stdio: ["pipe", "pipe", "inherit"], timeout: 90000 },
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  async function ping(id) {
    child.stdin.write(JSON.stringify({ type: "get_state", id }) + "\n");
    for (;;) {
      const line = await lines.next();
      assert.ok(!line.done, "旧进程退出");
      const e = JSON.parse(line.value);
      if (e.id === id && e.type === "response") {
        assert.equal(e.success, true);
        return e.data.sessionId;
      }
    }
  }
  const session = await ping("start");
  assert.ok(session);
  const initial = readState(root);
  assert.throws(
    () =>
      switchVersion(config, initial, "next", "stock", () => {
        throw Error("deliberate failure");
      }),
    /deliberate failure/,
  );
  verify(old.version);
  assert.deepEqual(readState(root), initial);
  console.log("故意使切换后检查失败，入口和版本已恢复");
  switchVersion(config, initial, "next", "stock", verify);
  assert.equal(await ping("during"), session);
  const state = readState(root);
  switchVersion(config, state, state.previous, state.active, verify);
  assert.equal(await ping("after"), session);
  console.log(
    "正式入口 " + old.version + " -> " + next.version + " -> " + old.version + "，原 RPC 会话仍响应，ID 相同",
  );
} finally {
  if (child && child.exitCode === null) {
    const closed = once(child, "close");
    child.stdin.end();
    await closed;
  }
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
