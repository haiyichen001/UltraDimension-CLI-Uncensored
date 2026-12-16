// Opt-in Windows alias. Follow the live Pi shims across upgrades and rollbacks.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomic, powerShellLauncher } from "./runtime.mjs";

if (process.platform !== "win32") throw Error("此命令仅用于 Windows npm 全局安装");
const prefix = execFileSync("cmd.exe", ["/d", "/c", "npm.cmd prefix -g"], { encoding: "utf8" }).trim();
const legacy = {
  ".cmd": '@echo off\r\n@"%~dp0pi.cmd" %*\r\n',
  ".ps1": `#!/usr/bin/env pwsh
if ($MyInvocation.ExpectingInput) {
  $input | & "$PSScriptRoot/pi.ps1" @args
} else {
  & "$PSScriptRoot/pi.ps1" @args
}
exit $LASTEXITCODE
`,
  "": '#!/bin/sh\nexec "$(dirname "$0")/pi" "$@"\n',
};
// This developer installation follows the live Pi profile. Report its extension
// revision even when upstream Pi is upgraded or rolled back independently.
const version = "node -e \"const root=process.env.PI_CODING_AGENT_DIR || require('os').homedir()+'/.pi/agent';" +
  "const src=require('fs').readFileSync(root+'/extensions/ultradimension/core.ts','utf8');" +
  "console.log('UltraDimension Pi '+src.match(/export const revision = .([0-9.]+)/)[1])\"";
const previous = {
  ".cmd": legacy[".cmd"].replace('@"%~dp0pi.cmd" %*',
    'if "%~1"=="--version" goto version\r\nif "%~1"=="-v" goto version\r\n@"%~dp0pi.cmd" %*\r\n:version\r\n' + version),
  ".ps1": legacy[".ps1"].replace("if ($MyInvocation", `if ($args.Count -eq 1 -and $args[0] -cin @('--version','-v')) {
  ${version}
  exit $LASTEXITCODE
}
if ($MyInvocation`),
  "": legacy[""].replace("exec ", `case "$1" in --version|-v) exec ${version} ;; esac\nexec `),
};
const refreshFile = join(import.meta.dirname, "..", "refresh.mjs").replaceAll("\\", "/");
const refresh = 'node "' + refreshFile + '"';
const scripts = {
  ".cmd": previous[".cmd"].replace('@"%~dp0pi.cmd" %*',
    'if "%~1"=="--help" goto help\r\nif "%~1"=="-h" goto help\r\n' +
    refresh + ' %*\r\n@"%~dp0pi.cmd" %*\r\n:help\r\n' + refresh + ' --help\r\nexit /b %errorlevel%'),
  ".ps1": previous[".ps1"].replace("if ($MyInvocation", refresh +
    " @args\nif ($args[0] -cin @('--help','-h')) { exit $LASTEXITCODE }\nif ($MyInvocation"),
  "": previous[""].replace("esac\n", ' --help|-h) exec ' + refresh + ' --help ;; esac\n' + refresh + ' "$@"\n'),
};
for (const suffix of Object.keys(scripts))
  scripts[suffix] = scripts[suffix].replace("UltraDimension Pi ", "UltraDimension ");
const changes = [];
const oldScripts = {...scripts};
const commands = ["login","logout","models","use"];
scripts[".cmd"] = scripts[".cmd"].replace("@echo off\r\n",
  "@echo off\r\n" + commands.map(cmd=>'if "%~1"=="'+cmd+'" goto models\r\n').join("")) +
  "exit /b %errorlevel%\r\n:models\r\n" + refresh + " %*\r\nexit /b %errorlevel%\r\n";
scripts[".ps1"] = scripts[".ps1"].replace("#!/usr/bin/env pwsh\n",
  "#!/usr/bin/env pwsh\nif ($args[0] -cin @('login','logout','models','use')) {\n" +
  "  if ($MyInvocation.ExpectingInput) { $input | " + refresh + " @args } else { " + refresh + " @args }\n" +
  "  exit $LASTEXITCODE\n}\n");
scripts[""] = scripts[""].replace('case "$1" in ', 'case "$1" in login|logout|models|use) exec '+refresh+' "$@" ;; ');
// Recognize the previous managed launchers exactly. A failed profile check
// must stop the launcher before Pi can open a session with stale settings.
const modelScripts = {...scripts};
scripts[".cmd"] = scripts[".cmd"].replace("@echo off\r\n", '@echo off\r\nif "%~1"=="doctor" goto models\r\n')
  .replace('@"%~dp0pi.cmd" %*', 'if errorlevel 1 exit /b %errorlevel%\r\n@"%~dp0pi.cmd" %*');
scripts[".ps1"] = scripts[".ps1"].replace("'models','use'", "'models','use','doctor'")
  .replace("if ($args[0] -cin @('--help'", "if ($LASTEXITCODE -ne 0 -or $args[0] -cin @('--help'");
scripts[""] = scripts[""].replace("models|use)", "models|use|doctor)")
  .replace(' "$@"\nexec ', ' "$@" || exit $?\nexec ');
const previousPowerShell = scripts[".ps1"];
scripts[".ps1"] = powerShellLauncher(refreshFile, version.replace("UltraDimension Pi ", "UltraDimension "));
const doctorScripts = { ...scripts, ".ps1": scripts[".ps1"].replace("'doctor','errors'", "'doctor'") };
scripts[".cmd"] = scripts[".cmd"].replace("@echo off\r\n", '@echo off\r\nif "%~1"=="errors" goto models\r\n');
scripts[""] = scripts[""].replace("use|doctor)", "use|doctor|errors)");
for (const [suffix, after] of Object.entries(scripts)) {
  const name = "ud" + suffix;
  const path = join(prefix, name);
  if (!existsSync(join(prefix, "pi" + suffix))) throw Error("找不到对应的 Pi 入口 " + suffix);
  const before = readFileSync(path, "utf8");
  if (before === after) continue;
  if (before !== doctorScripts[suffix] && !(suffix === ".ps1" && before === previousPowerShell) &&
      before !== modelScripts[suffix] && before !== oldScripts[suffix] && before !== legacy[suffix] && before !== previous[suffix] &&
      !before.replaceAll("\\", "/").includes("/node_modules/ultradimension-cli/dist/src/cli.js"))
    throw Error("已有其他 ud 命令，未覆盖 " + path);
  changes.push({ name, path, before, after });
}
if (changes.length) {
  const backup = join(import.meta.dirname, "../../benchmarks/local/backups", "ud-alias-" + Date.now());
  mkdirSync(backup, { recursive: true });
  for (const { name, path } of changes) copyFileSync(path, join(backup, name));
  console.log("旧入口备份", backup);
  const written = [];
  try {
    for (const item of changes) {
      atomic(item.path, item.after);
      written.push(item);
    }
  } catch (error) {
    for (const item of written.reverse()) atomic(item.path, item.before);
    throw error;
  }
}
console.log("ud → pi，更新入口数", changes.length);
