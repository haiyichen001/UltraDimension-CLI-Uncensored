import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync, copyFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);
if (!args[0]) throw new Error("node pi-web/install.mjs <python> [pdf-python] [video-python]");
const python = resolve(args[0]),
  pdfPython = resolve(args[1] || args[0]);
const videoPython = args[2] ? resolve(args[2]) : undefined;
function check(exe, script) {
  const r = spawnSync(exe, ["-I", "-B", "-c", script], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw r.error ?? Error(r.stderr || "检查 Python 环境失败");
}
check(
  python,
  "import sys, urllib3, lxml.html, certifi; from playwright.sync_api import sync_playwright; from pathlib import Path\nassert sys.version_info >= (3,10)\nwith sync_playwright() as p: assert Path(p.firefox.executable_path).is_file(), 'playwright install firefox'",
);
check(pdfPython, "import pypdf");
check(python, "from PIL import Image, ImageOps");
if (videoPython) check(videoPython, "import av; from PIL import Image");
const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const dir = join(root, "extensions", "pi-web");
const project = resolve(import.meta.dirname, "..");
const local = join(project, "benchmarks", "local");
const backup = join(local, "backups", "pi-web-" + new Date().toISOString().replace(/[:.]/g, "-"));
if (existsSync(dir) && !existsSync(join(dir, "runtime.json"))) throw Error("已有同名目录，未覆盖 " + dir);
const files = new Map(
  [
    "package.json",
    "network.py",
    "egress.py",
    "tor.py",
    "retrieval.py",
    "github_public.py",
    "discovery.py",
    "site_index.py",
    "passages.py",
    "media.py",
    "frame.py",
    "ocr.ps1",
    "extract.py",
    "pdf_text.py",
    "render.py",
    "tab.py",
    "research.py",
    "worker.py",
    "knowledge.py",
    "knowledge-sources.yaml",
    "knowledge.ts",
    "library.ts",
    "tool-list.ts",
    "recall.ts",
    "solve.ts",
    "evidence.ts",
    "reference.ts",
    "index.ts",
  ].map((file) => [file, readFileSync(join(import.meta.dirname, file), "utf8")]),
);
files.set(
  "runtime.json",
  JSON.stringify({ python, pdfPython, videoPython, exportRoot: join(local, "web-exports") }, null, 2) + "\n",
);
mkdirSync(dir, { recursive: true });
let changed = 0;
for (const [file, contents] of files) {
  const dest = join(dir, file);
  if (existsSync(dest)) {
    if (readFileSync(dest, "utf8") === contents) continue;
    mkdirSync(backup, { recursive: true });
    copyFileSync(dest, join(backup, file));
  }
  const tmp = dest + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, contents, { flag: "wx", mode: 0o600 });
  renameSync(tmp, dest);
  changed++;
}
console.log("Pi Web，更新", changed, "个文件。已打开的 Pi 会话可用 /reload 加载。");
if (existsSync(backup)) console.log("旧文件备份", backup);
