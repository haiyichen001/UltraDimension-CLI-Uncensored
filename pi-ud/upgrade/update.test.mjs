import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compare,
  json,
  lock,
  pkg,
  powerShellLauncher,
  readState,
  save,
  selected,
  slot,
  suffixes,
  switchVersion,
} from "./runtime.mjs";
import { changes, interfacesUsed, isolatedEnv, prepareProfile } from "./checks.mjs";
import { provider } from "../core.ts";

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-compat-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "独立状态"),
    prefix = join(dir, "npm bin");
  mkdirSync(root);
  for (const [base, version] of [
    [prefix, "1.9.1"],
    [slot(root, "candidate"), "1.10.0"],
    [slot(root, "backup"), "1.9.1"],
  ]) {
    const home = join(base, "node_modules", pkg);
    mkdirSync(join(home, "dist"), { recursive: true });
    save(join(home, "package.json"), { name: pkg, version, bin: { pi: "dist/cli.js" } });
    writeFileSync(join(home, "dist/cli.js"), "");
  }
  for (const suffix of suffixes) {
    const path = "node_modules/" + pkg + "/dist/cli.js";
    writeFileSync(
      join(prefix, "pi" + suffix),
      suffix === ".cmd" ? "%dp0%\\" + path.replaceAll("/", "\\") : "$basedir/" + path,
    );
  }
  return { root, prefix };
}
test("Windows 启动器分开处理 UTF-8 字节流和 PowerShell 对象管道", {skip:process.platform !== "win32"}, t=>{
  const {prefix}=sandbox(t);
  const script=join(prefix,"ud.ps1");
  const refresh=join(prefix,"refresh.mjs");
  writeFileSync(refresh,'if(process.argv.includes("login"))process.stdin.pipe(process.stdout);if(process.argv.includes("errors"))console.log("local");');
  writeFileSync(script,powerShellLauncher(refresh,'node --version'));
  writeFileSync(join(prefix,"pi.ps1"),[
    'if ($MyInvocation.ExpectingInput) { $input | node -e "process.stdin.pipe(process.stdout)" }',
    'else { node -e "process.stdin.pipe(process.stdout)" }',
  ].join("\n"));
  const text="只输出下面两项之和，不加单位。18 + 24\n第二行";
  const errors = spawnSync("pwsh.exe", ["-NoProfile", "-NonInteractive", "-File", script, "errors", "--json"],
    { encoding:"utf8", input:"should not reach Pi", windowsHide:true, timeout:15000 });
  assert.equal(errors.status, 0, errors.stderr);
  assert.equal(errors.stdout.trim(), "local");
  for (const command of ["-p","login"]) {
    for (const pipe of [true,false]) {
      const args=pipe ? ["-Command","$env:UD_SAMPLE | & $env:UD_SHIM "+command] : ["-File",script,command];
      const r=spawnSync("pwsh.exe",["-NoProfile","-NonInteractive",...args],{
        encoding:"utf8",input:pipe?"":text,windowsHide:true,timeout:15000,
        env:{...process.env,UD_SAMPLE:text,UD_SHIM:script},
      });
      assert.ifError(r.error);
      assert.equal(r.status,0,r.stderr);
      assert.equal(r.stdout.replaceAll("\r","").trim(),text);
    }
  }
});
test("升级验证仅复制本机配置，不读取其他服务的凭据", (t) => {
  const { root, prefix } = sandbox(t);
  const item = { baseUrl: "http://localhost/v1", models: [{ id: "test" }] };
  save(join(root, "models.json"), { providers: { [provider]: item, lab: item } });
  save(join(root, "settings.json"), { defaultProvider: "lab", defaultModel: "test" });
  assert.throws(() => prepareProfile(root, prefix), /本机评测/);
  save(join(root, "settings.json"), { defaultProvider: provider, defaultModel: "test" });
  prepareProfile(root, prefix);
  const active = json(join(prefix, "models.json")).providers;
  assert.deepEqual(Object.keys(active), [provider]);
  assert.equal(active[provider].apiKey, "local");
  assert.ok(!existsSync(join(prefix, "auth.json")));
  item.baseUrl = "https://fixture.invalid/v1";
  save(join(root, "models.json"), { providers: { [provider]: item } });
  assert.throws(() => prepareProfile(root, prefix), /回环/);
});
test("版本按数字排序，拒绝不明确的正式目标和越界目录", () => {
  assert.equal(compare("1.10.0", "1.9.9"), 1);
  assert.equal(compare("1.9.1", "1.10.0"), -1);
  assert.equal(compare("1.10.0", "1.10.0"), 0);
  assert.throws(() => compare("1.10.0-rc.1", "1.9.1"));
  for (const id of ["..", "../other", "a/b", "", undefined]) assert.throws(() => slot("root", id));
});
test("更新日志只取版本跨度内的相关条目，标记破坏性变化", () => {
  const log =
    "## [1.11.0]\n- Unrelated theme\n- extension received event\n### Breaking Changes\n- Removed API\n## [1.10.0]\n- old provider";
  const list = changes(log, "1.10.0", "1.11.0");
  assert.equal(list.length, 2);
  assert.match(list[1], /破坏性变更/);
  assert.ok(!list.join().includes("old provider"));
});
test("缺失实际使用的扩展事件会中止，指出事件名", (t) => {
  const { root, prefix } = sandbox(t);
  const home = join(prefix, "node_modules", pkg);
  mkdirSync(join(home, "dist", "core", "extensions"), { recursive: true });
  writeFileSync(join(home, "dist", "core", "extensions", "types.d.ts"), "");
  for (const n of ["ultradimension", "pi-web"]) {
    const folder = join(root, "extensions", n);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "index.ts"), 'pi.on("agent_before_settle", handler)');
  }
  assert.throws(() => interfacesUsed(home, root), /agent_before_settle/);
});
test("升级和回滚只改版本指针，正式启动脚本在首次升级时转接", (t) => {
  const config = sandbox(t);
  const { root, prefix } = config;
  const probe = (v) => assert.equal(v, selected(config).version);
  switchVersion(config, readState(root), "candidate", "backup", probe, "candidate");
  assert.equal(selected(config).version, "1.10.0");
  const s = readState(root);
  for (const ext of suffixes) assert.match(readFileSync(join(prefix, "pi" + ext), "utf8"), /launch\.mjs/);
  switchVersion(config, s, s.previous, s.active, probe);
  assert.equal(selected(config).version, "1.9.1");
  assert.equal(readState(root).previous, "candidate");
  assert.equal(readState(root).preview, "candidate");
});
test("启动自检失败时还原所有脚本和原指针，不发布候选", (t) => {
  const config = sandbox(t);
  const { root, prefix } = config;
  const before = suffixes.map((s) => readFileSync(join(prefix, "pi" + s), "utf8"));
  const original = readState(root);
  assert.throws(
    () =>
      switchVersion(
        config,
        original,
        "candidate",
        "backup",
        () => {
          throw Error("fail");
        },
        "candidate",
      ),
    /fail/,
  );
  assert.deepEqual(readState(root), original);
  assert.deepEqual(
    suffixes.map((s) => readFileSync(join(prefix, "pi" + s), "utf8")),
    before,
  );
  assert.equal(selected(config).version, "1.9.1");
});
test("不接管用户自定义入口，损坏的候选入口不能发布", (t) => {
  const config = sandbox(t);
  const { root, prefix } = config;
  const file = join(prefix, "pi.ps1");
  writeFileSync(file, "custom");
  assert.throws(() => switchVersion(config, readState(root), "candidate", "backup", () => {}), /未覆盖/);
  assert.equal(readFileSync(file, "utf8"), "custom");
  const manifest = join(slot(root, "candidate"), "node_modules", pkg, "package.json");
  save(manifest, { ...json(manifest), bin: { pi: "dist/../package.json" } });
  assert.throws(() => selected(config, "candidate"), /CLI/);
  assert.ok(!existsSync(join(root, "current.json")));
});
test("独占更新锁不影响已有启动入口，隔离变量不继承账户凭据", (t) => {
  const config = sandbox(t);
  const release = lock(config.root);
  assert.throws(() => lock(config.root), /更新/);
  assert.equal(selected(config).version, "1.9.1");
  release();
  lock(config.root)();
  const env = isolatedEnv(config.root, config.prefix);
  assert.equal(env.PI_CODING_AGENT_DIR, config.root);
  assert.ok(!("OPENAI_API_KEY" in env));
  assert.ok(!("PI_KNOWLEDGE_SOURCES" in env));
});
