/** Run with Node. --live also tests the installed Pi and configured model on a temporary fixture. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, unlinkSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import assert from "node:assert/strict";

const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const python =
  process.env.PI_BROWSER_PYTHON ||
  JSON.parse(readFileSync(join(root, "extensions", "pi-web", "runtime.json"), "utf8")).python;
const dir = mkdtempSync(join(tmpdir(), "ud-browser-"));
const token = randomUUID().slice(0, 8);
const entry = "表单.html";
const options = { cwd: dir, encoding: "utf8" as const, windowsHide: true, timeout: 30000 };
const worker = join(import.meta.dirname, "..", "browser.py");
function run(path: string, steps: unknown[] = [], screenshot = false) {
  const p = spawnSync(python, ["-I", "-B", "-X", "utf8", worker, "preview.png"], {
    ...options,
    input: JSON.stringify({ path, steps, screenshot }),
  });
  if (p.error) throw p.error;
  if (p.status) throw Error(p.stderr);
  return JSON.parse(p.stdout);
}

try {
  writeFileSync(
    join(dir, entry),
    `<!doctype html><meta charset="UTF-8">
    <label>姓名<input id="who"></label>
    <label>颜色<select id="color"><option>黄</option><option>蓝</option></select></label>
    <label>启用<input type="checkbox" id="enabled"></label>
    <button id="confirm">确认</button><p id="result"></p>
    <script src="app.js"></script><script src="missing.js"></script>`,
  );
  writeFileSync(
    join(dir, "app.js"),
    `
    document.getElementById('confirm').onclick = () => {
      if (who.value === "小明" && color.value === "蓝" && enabled.checked)
        result.innerText = "回执 " + "${token}";
    };`,
  );
  for (const path of [
    "https://test.invalid/",
    "../x.html",
    "file:///x.html",
    "//host/x",
    join(dir, entry),
    "app.js",
  ]) {
    assert.throws(() => run(path), /相对文件路径|绝对路径|本地 HTML/);
  }
  console.log("通过 路径和入口限制");
  const data = run(
    entry,
    [
      { action: "fill", target: "姓名", value: "小明" },
      { action: "select", target: "颜色", value: "蓝" },
      { action: "check", target: "启用" },
      { action: "click", target: "确认" },
      { action: "expect", target: "回执 " + token },
    ],
    true,
  );
  assert.equal(data.checks, 1);
  assert.equal(data.steps, 5);
  assert.ok(data.snapshot.includes(token));
  assert.ok(data.blocked >= 1);
  assert.equal(readFileSync(join(dir, "preview.png")).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  console.log("通过 表单、脚本、点击、断言、截图及缺失资源提示");
  assert.throws(() => run(entry, [{ action: "expect", target: "回执 " + token }]), /第 1 步 expect 未完成/);
  console.log("通过 新上下文不沿用上次结果，错误断言会失败");
  if (process.argv.includes("--live")) {
    const home = process.env.UD_PI_HOME;
    if (!home) throw Error("请设置 UD_PI_HOME");
    writeFileSync(join(dir, "missing.js"), "");
    const p = spawnSync(
      process.execPath,
      [
        join(home, "dist/bundle/cli.js"),
        "--offline",
        "--no-mcp",
        "--no-session",
        "--no-context-files",
        "--no-skills",
        "--no-prompt-templates",
        "--tools",
        "browser_local",
        "--mode",
        "json",
        "-p",
        "用浏览器实际操作本地 表单.html，姓名填小明，颜色选蓝，勾选启用，点击确认。最后只回复页面显示的回执代号。",
      ],
      { ...options, timeout: 140000, maxBuffer: 4 * 1024 * 1024 },
    );
    if (p.error) throw p.error;
    const events = p.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const results = events.filter((e) => e.type === "tool_execution_end");
    const answer = events
      .filter((e) => e.type === "message_end" && e.message.role === "assistant")
      .at(-1)?.message;
    assert.equal(p.status, 0, p.stderr || answer?.errorMessage);
    assert.ok(results.length && results.every((e) => e.toolName === "browser_local"), JSON.stringify(answer));
    assert.ok(
      results.some((e) => !e.isError && JSON.stringify(e.result.content).includes(token)),
      JSON.stringify(results),
    );
    assert.ok(
      answer?.content.some((c: { text?: string }) => c.text?.includes(token)),
      JSON.stringify(answer),
    );
    console.log("通过 已安装 Pi 调用本地浏览器并准确返回随机代号", token, "工具调用次数", results.length);
  }
} finally {
  for (const file of [entry, "app.js", "missing.js", "preview.png"]) {
    const path = join(dir, file);
    if (existsSync(path)) unlinkSync(path);
  }
  rmdirSync(dir);
}
