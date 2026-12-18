import { spawnSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { upgrade } from "./auto-update.mjs";

// Never install a same-named package from a public registry.
export async function update(args) {
  if (!args.length) return upgrade();
  if (args.length===1 && args[0]==="--check") return upgrade({check:true});
  if (args.length !== 2 || !/^[0-9a-f]{64}$/i.test(args[1])) throw Error("用法  ud update <文件> <SHA256>");
  const file = resolve(args[0]);
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  if (hash.digest("hex") !== args[1].toLowerCase()) throw Error("SHA256 不匹配，未安装");
  if (process.platform === "win32" && file.endsWith(".exe")) {
    const child = spawn(file, [], {stdio: "ignore", detached: true});
    await new Promise((ok, fail) => child.once("spawn", ok).once("error", fail));
    child.unref();
    return;
  }
  if (!file.endsWith(".tgz")) throw Error("需要 npm 安装包 .tgz 或 Windows 安装程序 .exe");
  const bin = dirname(process.execPath);
  const npm = [join(bin,"node_modules/npm/bin/npm-cli.js"),join(bin,"../lib/node_modules/npm/bin/npm-cli.js")].find(f => existsSync(f));
  if (!npm) throw Error("请用系统 npm install -g 安装此 tgz 文件");
  const result = spawnSync(process.execPath, [npm,"install","-g","--ignore-scripts","--offline","--no-audit",file], {stdio:"inherit"});
  if (result.status !== 0) throw result.error ?? Error("npm 退出码 " + result.status);
}
