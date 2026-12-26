import {AsyncLocalStorage} from "node:async_hooks";
import {spawn as launch} from "node:child_process";
import {jobPath, systemdRun} from "../lib/command-memory.mjs";

// Private to the bundled Pi shell backend. Never replace Node's global spawn.
export const execution = new AsyncLocalStorage();
export function spawn(file, argv, options) {
  const context = execution.getStore();
  if (!context) throw Error("缺少命令资源配置，未执行");
  const {kind, limits, session, owner, dir} = context;
  let child;
  if (kind === "job") {
    child = launch(jobPath(dir), [
      String(limits.session), String(limits.agent), String(limits.command),
      session, owner, file, ...argv,
    ], options);
  } else if (kind === "scope") {
    child = launch(systemdRun, [
      "--user", "--scope", "--quiet", "--collect", "--expand-environment=no",
      "--property=MemoryAccounting=yes", "--property=OOMPolicy=kill",
      "--property=MemoryMax=" + limits.command + "M", "--property=MemorySwapMax=0",
      "--", file, ...argv,
    ], options);
  } else {
    throw Error("无法应用命令内存限制，未执行");
  }
  // Let the deadline watchdog reach the process it has to terminate.
  context.child = child;
  return child;
}
