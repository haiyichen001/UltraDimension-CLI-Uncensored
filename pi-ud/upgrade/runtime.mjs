// The production launcher imports only this file and Node built-ins.
// Each process resolves its CLI once. An upgrade never replaces a running tree.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const pkg = "@earendil-works/pi-coding-agent";
export const json = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
export function atomic(file, value) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, value, { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}
export const save = (file, data) => atomic(file, JSON.stringify(data, null, 2) + "\n");
export const versionPattern = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/u;
export function compare(a, b) {
  if (![a, b].every((v) => /^\d+\.\d+\.\d+$/u.test(v))) throw Error("正式更新只接受稳定版 x.y.z");
  const other = b.split(".");
  for (const [i, n] of a.split(".").entries()) {
    const delta = Number(n) - Number(other[i]);
    if (delta) return Math.sign(delta);
  }
  return 0;
}
export function readState(root) {
  const file = join(root, "current.json");
  return existsSync(file) ? json(file) : { active: "stock" };
}
export function slot(root, id) {
  if (!/^[a-z0-9-]+$/u.test(id) || typeof id !== "string" || !id) throw Error("无效的 Pi 版本目录");
  return join(root, "versions", id);
}
export function inspect(prefix) {
  const home = join(prefix, "node_modules", pkg);
  const manifest = json(join(home, "package.json"));
  const entry = manifest.bin?.pi;
  if (
    manifest.name !== pkg ||
    !versionPattern.test(manifest.version) ||
    typeof entry !== "string" ||
    !/^dist\/(?:[\w.-]+\/)*[\w.-]+\.[cm]?js$/u.test(entry) ||
    entry.split("/").some((x) => x === "." || x === "..") ||
    !existsSync(join(home, entry))
  )
    throw Error("Pi 包名、版本或 CLI 入口不符合预期，请检查 package.json 的 bin.pi");
  return { home, cli: join(home, entry), version: manifest.version };
}
export function selected({ root, prefix }, id = readState(root).active) {
  return inspect(id === "stock" ? prefix : slot(root, id));
}
export async function launch(config, args) {
  const { cli } = selected(config);
  process.argv = [process.execPath, cli, ...args];
  await import(pathToFileURL(cli).href);
}

// Only replace the entry path in npm's own generated scripts, never the
// official package. Validate all three before writing any of them.
export const suffixes = [".cmd", ".ps1", ""];

// A direct reference to PowerShell's automatic input variable makes pwsh
// decode redirected bytes before the script starts, using the console's
// code page. Keep raw stdin connected to Node. Only read PowerShell objects
// when the caller actually used a PowerShell pipeline.
export function powerShellLauncher(refreshFile, versionCommand) {
  return `#!/usr/bin/env pwsh
$refreshFile = '${refreshFile.replaceAll("'", "''")}'
if ($args.Count -eq 1 -and $args[0] -cin @('--version','-v')) {
  ${versionCommand}
  exit $LASTEXITCODE
}
$localCommand = $args[0] -cin @('login','logout','models','use','doctor','errors','--help','-h')
if ($localCommand -and $MyInvocation.ExpectingInput) {
  $OutputEncoding = [Text.UTF8Encoding]::new($false)
  $ExecutionContext.SessionState.PSVariable.GetValue('input') | & node $refreshFile @args
} else {
  & node $refreshFile @args
}
if ($localCommand -or $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if ($MyInvocation.ExpectingInput) {
  $OutputEncoding = [Text.UTF8Encoding]::new($false)
  $ExecutionContext.SessionState.PSVariable.GetValue('input') | & "$PSScriptRoot/pi.ps1" @args
} else {
  & "$PSScriptRoot/pi.ps1" @args
}
exit $LASTEXITCODE
`;
}

export function wrappers(prefix, oldTarget, newTarget) {
  return suffixes.map((suffix) => {
    const path = join(prefix, "pi" + suffix);
    const before = readFileSync(path, "utf8");
    const slash = suffix === ".cmd" ? "\\" : "/";
    const target = oldTarget.replaceAll("/", slash);
    if (!before.includes(target) || !/(?:%dp0%|\$basedir)/iu.test(before))
      throw Error("Pi 启动脚本不是预期的 npm 入口，未覆盖 " + path);
    return { path, suffix, before, after: before.replaceAll(target, newTarget.replaceAll("/", slash)) };
  });
}

export function switchVersion(config, state, next, previous, probe, preview = state.preview) {
  const { root, prefix } = config;
  const candidate = selected(config, next);
  const file = join(root, "current.json");
  const oldEntry =
    state.active === "stock"
      ? "node_modules/" + pkg + "/" + json(join(prefix, "node_modules", pkg, "package.json")).bin.pi
      : "pi-ud-tools/launch.mjs";
  const changes = wrappers(prefix, oldEntry, "pi-ud-tools/launch.mjs");
  const written = [];
  let switched = false;
  try {
    for (const item of changes) {
      if (item.before === item.after) continue;
      if (readFileSync(item.path, "utf8") !== item.before) throw Error("启动入口已变动");
      atomic(item.path, item.after);
      written.push(item);
    }
    save(file, { ...state, active: next, previous, preview });
    switched = true;
    probe(candidate.version);
  } catch (error) {
    if (switched) save(file, state);
    for (const item of written.reverse()) atomic(item.path, item.before);
    throw error;
  }
}
export function lock(root) {
  mkdirSync(root, { recursive: true });
  const file = join(root, "update.lock");
  const mark = JSON.stringify({ pid: process.pid, token: randomUUID() });
  try {
    writeFileSync(file, mark, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw Error("另一个更新尚未结束，锁文件 " + resolve(file) + "。请检查其中的 PID。");
  }
  return () => {
    if (existsSync(file) && readFileSync(file, "utf8") === mark) unlinkSync(file);
  };
}
