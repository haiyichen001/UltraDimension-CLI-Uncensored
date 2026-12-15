import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  appendFileSync,
  copyFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  atomic,
  json,
  save,
  slot,
  pkg,
  readState,
  selected,
  inspect,
  wrappers,
  compare,
  versionPattern,
  switchVersion,
  lock,
  launch,
} from "./runtime.mjs";
import {
  changes,
  exec,
  fingerprint,
  interfacesUsed,
  isolatedEnv,
  prepareProfile,
  probe,
  regression,
  sha,
} from "./checks.mjs";

const root = join(homedir(), ".pi", "ud-runtime");
const agent = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"));
const settings = join(root, "installation.json");
const ledger = join(root, "matrix.jsonl");
const node = process.execPath;
const npmCli = join(dirname(node), "node_modules", "npm", "bin", "npm-cli.js");
function npm(args, cwd = root) {
  return exec(node, [npmCli, ...args], { cwd });
}
const registry = "--registry=https://registry.npmjs.org/";
export function metadata(tag) {
  if (tag !== "latest" && !versionPattern.test(tag)) throw Error("版本应为 x.y.z 或带预发布后缀的版本号");
  const data = JSON.parse(
    npm(["view", pkg + "@" + tag, "version", "dist.integrity", "--json", registry, "--prefer-online"]),
  );
  if (
    !versionPattern.test(data.version) ||
    (tag !== "latest" && data.version !== tag) ||
    !data["dist.integrity"]?.startsWith("sha512-")
  )
    throw Error("npm 没有返回可核对的版本与 SHA-512");
  return { version: data.version, integrity: data["dist.integrity"] };
}
export function enroll() {
  if (process.platform !== "win32") throw Error("当前安装入口适配 Windows 上的 npm 全局版 Pi");
  const prefix = npm(["prefix", "-g"]);
  const stock = inspect(prefix);
  const config = { prefix, root };
  const state = readState(root);
  if (existsSync(settings) && json(settings).prefix !== prefix)
    throw Error("npm 全局目录已改变，请先核对现有入口");
  const dest = join(prefix, "pi-ud-tools");
  const managed = existsSync(settings);
  const scripts = wrappers(
    prefix,
    state.active === "stock"
      ? "node_modules/" + pkg + "/" + json(join(stock.home, "package.json")).bin.pi
      : "pi-ud-tools/launch.mjs",
    "pi-ud-tools/manager.mjs",
  );
  if (!managed && existsSync(dest)) throw Error("已有同名入口目录，未覆盖 " + dest);
  for (const s of scripts) {
    const path = join(prefix, "pi-ud" + s.suffix);
    if (
      existsSync(path) &&
      !readFileSync(path, "utf8").replaceAll("\\", "/").includes("pi-ud-tools/manager.mjs")
    )
      throw Error("已有同名命令，未覆盖 " + path);
  }
  mkdirSync(dest, { recursive: true });
  const literal = JSON.stringify(config);
  atomic(join(dest, "runtime.mjs"), readFileSync(join(import.meta.dirname, "runtime.mjs")));
  atomic(
    join(dest, "launch.mjs"),
    'import {launch} from "./runtime.mjs";\nawait launch(' + literal + ",process.argv.slice(2));\n",
  );
  atomic(
    join(dest, "manager.mjs"),
    "import {main} from " + JSON.stringify(import.meta.url) + ";\nawait main(process.argv.slice(2));\n",
  );
  for (const s of scripts) atomic(join(prefix, "pi-ud" + s.suffix), s.after);
  save(settings, config);
  console.log("已安装 pi-ud，当前 Pi " + selected(config).version + "。");
}
export function stage(dir, info) {
  mkdirSync(dir, { recursive: true });
  save(join(dir, "package.json"), { name: "pi-ud-trial", version: "0.0.0", private: true });
  npm(
    [
      "install",
      "--prefix",
      dir,
      "--install-strategy=shallow",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--save-exact",
      "--prefer-online",
      registry,
      pkg + "@" + info.version,
    ],
    dir,
  );
  const candidate = inspect(dir);
  const item = json(join(dir, "package-lock.json")).packages["node_modules/" + pkg];
  if (candidate.version !== info.version || item?.integrity !== info.integrity)
    throw Error("下载包版本或 SHA-512 与 npm 元数据不一致");
  return candidate;
}

function protect(data) {
  // Windows DPAPI stays bound to this Windows user. No plaintext config in
  // the candidate install, command line, report, log or repository.
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$b=[Convert]::FromBase64String([Console]::In.ReadToEnd())",
    "$s=[Security.Cryptography.DataProtectionScope]::CurrentUser",
    "$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,$s)",
    "$v=[Security.Cryptography.ProtectedData]::Unprotect($p,$null,$s)",
    "if([Convert]::ToBase64String($b) -cne [Convert]::ToBase64String($v)){throw 'backup verification failed'}",
    "[Console]::Write([Convert]::ToBase64String($p))",
  ].join(";");
  const ps = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const encoded = exec(ps, ["-NoProfile", "-NonInteractive", "-Command", script], {
    input: Buffer.from(JSON.stringify(data)).toString("base64"),
  });
  if (!encoded) throw Error("配置备份加密失败");
  return Buffer.from(encoded, "base64");
}
function configFiles() {
  const files = {};
  for (const relative of [
    "settings.json",
    "models.json",
    "auth.json",
    "models-store.json",
    "knowledge-sources.yaml",
    "ud/project.json",
    "ud/direct.json",
    "extensions/pi-web/runtime.json",
  ]) {
    const file = join(agent, relative);
    if (existsSync(file)) files[relative] = readFileSync(file).toString("base64");
  }
  return files;
}
function backup(config, state, id) {
  const dir = join(root, "backups", id);
  mkdirSync(dir, { recursive: true });
  const files = configFiles();
  writeFileSync(join(dir, "config.dpapi"), protect(files), { flag: "wx", mode: 0o600 });
  const current = selected(config, state.active);
  // Managed slots are never changed in place. Only the original npm package
  // needs a separate copy to survive a later manual global npm upgrade.
  let prior = state.active;
  if (prior === "stock") {
    const snapshot = join(root, "stock.json");
    const key = sha(readFileSync(join(current.home, "package.json")));
    const saved = existsSync(snapshot) ? json(snapshot) : {};
    if (saved.key === key && existsSync(join(slot(root, saved.id), "node_modules", pkg, "package.json"))) {
      prior = saved.id;
    } else {
      prior = "stock-" + id;
      const target = join(slot(root, prior), "node_modules", pkg);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(current.home, target, { recursive: true, errorOnExist: true, force: false });
      if (selected(config, prior).version !== current.version) throw Error("原版备份核对失败");
      save(snapshot, { key, id: prior });
    }
  }
  for (const suffix of ["", ".cmd", ".ps1"])
    copyFileSync(join(config.prefix, "pi" + suffix), join(dir, "pi" + suffix));
  save(join(dir, "manifest.json"), {
    date: new Date().toISOString(),
    version: current.version,
    previous: prior,
    files: Object.keys(files),
  });
  return { prior, stamp: sha(JSON.stringify(files)) };
}

const advice = {
  backup: "核对当前 Pi、备份目录权限和 Windows 用户加密。",
  install: "检查 npm 元数据、包完整性、Node 版本和 bin.pi。",
  api: "核对扩展事件声明、工具注册和上下文接口。",
  profile: "核对两个扩展的安装文件、默认模型和模型地址。",
  regression: "根据失败用例检查压缩、续做、工具事件和 Pi Web 接口。",
  live: "检查 RPC 注册、模型连接、凭据和 read 工具返回。",
  activate: "核对正式入口、配置及扩展是否在验证期间变化。",
};
function report(row) {
  if (!row.ok) row.hint = advice[row.phase];
  appendFileSync(ledger, JSON.stringify(row) + "\n", { mode: 0o600 });
}
function history() {
  return existsSync(ledger)
    ? readFileSync(ledger, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
}
function matrix() {
  console.log("时间 (UTC)             官方 Pi   Pi UD   Pi Web 指纹     测试结果     正式操作");
  if (!existsSync(ledger)) return console.log("暂无已执行的检查");
  for (const r of history()) {
    console.log(
      r.at.slice(0, 19),
      r.version,
      r.ud || "-",
      r.web || "-",
      r.ok ? "通过" : "失败 " + r.phase,
      r.action,
      r.id,
    );
    if (!r.ok) console.log("  " + (r.hint || advice[r.phase]));
    if (r.tests)
      console.log(
        "  Node " +
          r.tests.node +
          "，Python " +
          r.tests.python +
          "，" +
          r.tests.browser +
          "，模型 " +
          r.model,
      );
  }
}

function checkLaunch(config, version) {
  const out = exec(
    join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "& .\\pi.ps1 --version"],
    { cwd: config.prefix, timeout: 30000 },
  );
  if (out !== version) throw Error("启动版本不符，期望 " + version + "，实际 " + out);
}
async function qualify(config, state, info, mode) {
  const id = randomUUID();
  const current = selected(config);
  const row = {
    id,
    at: new Date().toISOString(),
    from: current.version,
    version: info.version,
    node: process.version,
    ok: false,
    action: "保留原版",
    phase: "backup",
  };
  const scratch = mkdtempSync(join(tmpdir(), "pi-ud-check-"));
  const testHome = join(scratch, "agent");
  const work = join(scratch, "work");
  mkdirSync(work);
  const phase = (p, label) => {
    row.phase = p;
    console.log(label);
  };
  try {
    console.log("备份当前版本和配置", id);
    const saved = backup(config, state, id);
    row.phase = "profile";
    Object.assign(row, fingerprint(agent, testHome));
    const profile = prepareProfile(agent, testHome);
    row.model = profile.id + "/" + profile.model;
    phase("install", "隔离安装官方 Pi " + info.version);
    const candidate = stage(slot(root, id), info);
    const env = isolatedEnv(testHome, candidate.home);
    if (exec(node, [candidate.cli, "--version"], { cwd: work, env, timeout: 30000 }) !== info.version)
      throw Error("候选版启动检查失败");
    phase("api", "分析官方更新日志和实际扩展 API");
    const log = readFileSync(join(candidate.home, "CHANGELOG.md"), "utf8");
    const notes = changes(log, current.version, info.version);
    const reportFile = join(root, "backups", id, "changes.txt");
    writeFileSync(reportFile, notes.join("\n") + "\n");
    console.log("需核对的日志条目", notes.length, reportFile);
    row.hooks = interfacesUsed(candidate.home, testHome);
    row.integrity = info.integrity;
    phase("regression", "运行 Pi UD、Pi Web、定向求助和浏览器回归测试");
    row.tests = regression(env, work);
    console.log("回归通过", JSON.stringify(row.tests));
    phase("live", "加载全部增强扩展，验证命令及真实模型读取临时文件");
    await probe(candidate.cli, env, work, profile);
    phase("activate", "复核扩展、配置和当前版本");
    if (
      fingerprint(agent).extensions !== row.extensions ||
      sha(JSON.stringify(configFiles())) !== saved.stamp ||
      selected(config).version !== current.version
    )
      throw Error("正式环境在测试期间改变，请重新验证");
    const next = { ...state, preview: id };
    row.stamp = saved.stamp;
    if (mode === "update" && compare(info.version, current.version) > 0) {
      switchVersion(config, state, id, saved.prior, (version) => checkLaunch(config, version), id);
      row.action = "升级";
    } else {
      save(join(root, "current.json"), next);
      row.action = "仅验证";
    }
    row.ok = true;
    console.log(row.action + "成功，正式 Pi " + selected(config).version + "，实验版 " + info.version);
  } catch (error) {
    console.error("失败阶段 " + row.phase + "。" + advice[row.phase]);
    throw error;
  } finally {
    try {
      report(row);
    } finally {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

async function preview(config, state, args) {
  if (!state.preview) throw Error("没有通过验证的实验版，先运行 pi-ud test");
  const candidate = selected(config, state.preview);
  const scratch = mkdtempSync(join(tmpdir(), "pi-ud-preview-"));
  try {
    fingerprint(agent, scratch);
    prepareProfile(agent, scratch);
    const env = isolatedEnv(scratch, candidate.home);
    exec(node, [candidate.cli, "--no-session", ...args], { env, stdio: "inherit" });
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function main(args) {
  const [cmd = "status", ...rest] = args;
  if (cmd === "help" || cmd === "--help")
    return console.log(
      "pi-ud install | status | check | update | test [版本] | matrix | preview [Pi 参数] | rollback | run [Pi 参数]",
    );
  if (
    !["install", "status", "check", "update", "test", "matrix", "preview", "rollback", "run"].includes(cmd) ||
    (!["preview", "run"].includes(cmd) && rest.length > (cmd === "test" ? 1 : 0))
  )
    throw Error("参数有误，运行 pi-ud help");
  if (cmd === "install") {
    const release = lock(root);
    try {
      return enroll();
    } finally {
      release();
    }
  }
  if (!existsSync(settings)) throw Error("先运行 node pi-ud/upgrade/update.mjs install");
  const config = json(settings);
  if (cmd === "matrix") return matrix();
  const state = readState(root);
  if (cmd === "run") return launch(config, rest);
  if (cmd === "preview") return preview(config, state, rest);
  if (cmd === "status" || cmd === "check") {
    console.log(
      "正式 Pi",
      selected(config).version,
      "实验版",
      state.preview ? selected(config, state.preview).version : "无",
      "回滚版",
      state.previous ? selected(config, state.previous).version : "无",
    );
    if (cmd === "check") console.log("npm latest", metadata("latest").version);
    console.log("版本及记录目录", root);
    return;
  }
  const release = lock(root);
  try {
    const initial = readState(root);
    if (cmd === "rollback") {
      if (!initial.previous) throw Error("没有已切换过的正式版本，未修改入口");
      const old = selected(config, initial.previous);
      if (exec(node, [old.cli, "--version"], { timeout: 30000 }) !== old.version)
        throw Error("回滚版本无法启动");
      switchVersion(config, initial, initial.previous, initial.active, (version) =>
        checkLaunch(config, version),
      );
      console.log("已回滚到 Pi", old.version, "。已有会话和当前配置保留。");
      return;
    }
    const info = metadata(cmd === "test" ? rest[0] || "latest" : "latest");
    const current = selected(config, initial.active);
    console.log("正式 Pi", current.version, "目标", info.version);
    if (cmd === "update" && compare(info.version, current.version) < 0)
      throw Error("npm latest 较旧，不自动降级");
    if (cmd === "update" && current.version === info.version) {
      const tested = history().findLast(
        (r) => r.ok && r.version === info.version && r.node === process.version,
      );
      if (
        tested?.integrity === info.integrity &&
        tested.extensions === fingerprint(agent).extensions &&
        tested.stamp === sha(JSON.stringify(configFiles()))
      ) {
        console.log("已是最新且当前组合通过验证。需要复验可运行 pi-ud test。");
        return;
      }
    }
    await qualify(config, initial, info, cmd);
  } finally {
    release();
  }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
