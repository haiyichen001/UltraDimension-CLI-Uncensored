import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { home, runtime, save } from "./profile.mjs";

function run(cmd, args) {
  const result = spawnSync(cmd, args, {stdio: "inherit", windowsHide: true});
  if (result.error?.code === "ENOENT") throw Error("找不到 " + cmd + "。请先安装 uv，或使用 ud web use 指定现有 Python。");
  if (result.status !== 0) throw result.error ?? Error(cmd + " 退出码 " + result.status);
}
export function web([action, ...args]) {
  if (action === "install" && !args.length) {
    const env = join(home, "web-python");
    const python = join(env, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    run("uv", ["venv", "--allow-existing", "--python", "3.12", env]);
    run("uv", ["pip", "install", "--python", python, "urllib3[socks]>=2,<3", "certifi", "lxml>=5,<8",
      "playwright>=1.55,<2", "pypdf>=6,<9", "Pillow>=11,<14", "PyYAML>=6,<7", "av>=15,<20",
      ...(process.platform === "win32" ? ["uiautomation==2.0.29"] : [])]);
    run(python, ["-I","-m","playwright","install","firefox"]);
    args = [python, python, python];
  } else if (action !== "use" || !args.length || args.length > 3 || !args.every(isAbsolute)) {
    throw Error("用法  ud web install  或  ud web use <Python 绝对路径> [PDF Python] [视频 Python]");
  }
  const [python, pdfPython = python, videoPython] = args;
  const check = (exe, code) => run(exe, ["-I", "-B", "-c", code]);
  check(python, "import sys, urllib3, certifi, lxml.html, PIL.Image; from pathlib import Path; from playwright.sync_api import sync_playwright\nassert sys.version_info >= (3,10)\nwith sync_playwright() as p: assert Path(p.firefox.executable_path).is_file(), 'playwright install firefox'");
  check(pdfPython, "import pypdf");
  if (videoPython) check(videoPython, "import av, PIL.Image");
  save(runtime, {python, pdfPython, videoPython, exportRoot: join(home, "web-exports")});
  console.log("UD Web 已启用。新会话中使用 /web 查看状态。");
}
