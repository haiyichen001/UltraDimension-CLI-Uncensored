import {existsSync, readFileSync} from "node:fs";
import {totalmem} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const MiB = 1024 ** 2;
const helper = "ud-job-v1.exe";
export const jobPath = agent => join(agent, "ud", "bin", helper);

function mib(env, name, fallback) {
  const text = env[name];
  if (text === undefined || text === "") return fallback;
  if (!/^[1-9]\d{0,7}$/.test(text) || Number(text) < 32)
    throw Error(name + " 需要填写至少 32 MiB 的整数");
  return Number(text);
}

// Size the session from the memory the OS actually grants this process
// (cgroup/container limit), matching the scheduler's capacity().
export function budget(env = process.env, bytes = process.constrainedMemory?.() || totalmem()) {
  const ram = Math.floor(bytes / MiB);
  const session = mib(env, "UD_SESSION_MEMORY_MIB", Math.max(256, Math.min(12288, Math.floor(ram * .4))));
  const agent = mib(env, "UD_AGENT_MEMORY_MIB", Math.min(6144, session));
  const command = mib(env, "UD_COMMAND_MEMORY_MIB", Math.min(4096, agent));
  if (command > agent || agent > session)
    throw Error("内存上限应满足 单条命令 ≤ 单个代理 ≤ 会话总额，请检查 UD_*_MEMORY_MIB");
  return {session, agent, command};
}

export const systemdRun = "/usr/bin/systemd-run";
export function backend(platform = process.platform, env = process.env, exists = existsSync, read = readFileSync,
                        probe = spawnSync) {
  if (env.UD_COMMAND_MEMORY === "off") return "off";
  if (platform === "win32") return "job";
  if (platform === "linux" && env.XDG_RUNTIME_DIR &&
      exists(join(env.XDG_RUNTIME_DIR,"systemd","private")) && exists(systemdRun)) {
    try {
      if (!read("/sys/fs/cgroup/cgroup.controllers","utf8").split(/\s+/).includes("memory")) return "unsupported";
      // Older launchers can expand dollar expressions before the shell does.
      const help = probe(systemdRun, ["--help"], {encoding:"utf8", timeout:1500});
      if (help.status === 0 && help.stdout.includes("--expand-environment")) return "scope";
    } catch { /* No readable cgroup v2 controller. */ }
  }
  return "unsupported";
}

export function describeMemory(agent) {
  const kind = backend();
  if (kind === "off") return "命令内存限制已手动关闭";
  if (kind === "unsupported") return "当前环境无可用的命令内存硬限制";
  try {
    const b = budget();
    if (kind === "scope") return "命令内存上限 " + b.command + " MiB（systemd 用户作用域）";
    if (!existsSync(jobPath(agent))) return "缺少 Windows 内存限制组件，请重新安装 UD";
    return "命令内存上限 " + b.command + " MiB，单代理 " + b.agent + " MiB，会话 " + b.session + " MiB（Windows Job）";
  } catch (e) { return e.message; }
}
