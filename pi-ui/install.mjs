import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const dir = join("extensions", "pi-ui");
const files = ["layout.ts", "tools.ts", "agents.ts", "reply.ts", "title.ts", "title-LICENSE.txt", "btw.ts", "index.ts", "package.json"];
const theme = "ultradimension.json";
const read = file => readFileSync(file, "utf8").replace(/^\uFEFF/, "");
const settingsFile = join(root, "settings.json");
const settings = existsSync(settingsFile) ? JSON.parse(read(settingsFile)) : {};
if (existsSync(join(root, dir)) && (!existsSync(join(root, dir, "package.json")) ||
    JSON.parse(read(join(root, dir, "package.json"))).name !== "ultradimension-pi-ui"))
  throw Error("同名扩展目录已存在，未覆盖 " + join(root, dir));
const changes = files.map(file => [join(dir, file), read(join(import.meta.dirname, file))]);
changes.push([join("themes", theme), read(join(import.meta.dirname, theme))]);
if (process.argv.includes("--default")) {
  settings.theme = "ultradimension";
  settings.quietStartup = true;
  settings.hideThinkingBlock ??= true;
  changes.push(["settings.json", JSON.stringify(settings, null, 2) + "\n"]);
}
const backup = join(import.meta.dirname, "..", "benchmarks", "local", "backups", "pi-ui-" + Date.now());
let count = 0;
for (const [relative, content] of changes) {
  const dest = join(root, relative);
  if (existsSync(dest)) {
    if (read(dest) === content) continue;
    mkdirSync(dirname(join(backup, relative)), { recursive: true });
    copyFileSync(dest, join(backup, relative));
  }
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = dest + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  renameSync(tmp, dest);
  count++;
}
console.log("Pi UI 更新文件数", count);
if (existsSync(backup)) console.log("备份", backup);
