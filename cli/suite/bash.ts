import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";

export function udBash() {
  if (process.platform !== "win32") return "bash";
  const roots = [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,"Programs")];
  const candidates = roots.filter(Boolean).map(root => join(root!, "Git/bin/bash.exe"));
  try {
    const git = execFileSync("where.exe", ["git.exe"], {encoding:"utf8",windowsHide:true}).split(/\r?\n/)[0];
    if (git) candidates.push(join(dirname(git),"../bin/bash.exe"));
  } catch {}
  const bash = candidates.find(file=>existsSync(file));
  if (!bash) throw Error("Windows 自动实验需要 Git for Windows 的 Bash");
  return bash;
}
