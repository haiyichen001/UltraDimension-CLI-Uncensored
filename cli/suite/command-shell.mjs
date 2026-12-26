import {AsyncLocalStorage} from "node:async_hooks";
import {createHash, randomUUID} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {createBashToolDefinition, createPowerShellToolDefinition, getAgentDir} from "@earendil-works/pi-coding-agent";
import {createLocalBashOperations} from "../node_modules/@earendil-works/pi-coding-agent/dist/core/tools/bash.js";
import {createLocalPowerShellOperations} from "../node_modules/@earendil-works/pi-coding-agent/dist/core/tools/powershell.js";
import {backend, budget} from "../lib/command-memory.mjs";
import {bounded} from "./command-deadline.mjs";
import {execution} from "./command-spawn.mjs";

const owners = new AsyncLocalStorage();
const limitExit = 0x5D000001;
const setupExit = 0x5D000002;

export function commandShell(pi) {
  const kind = backend();
  if (kind !== "job" && kind !== "scope") return;
  // Detached Pi workers inherit the group. Commands never supply the job names.
  const inherited = process.env.UD_SHELL_GROUP;
  const session = process.env.PI_SUBAGENT_CHILD === "1" && /^[0-9a-f-]{36}$/.test(inherited || "")
    ? inherited : randomUUID();
  process.env.UD_SHELL_GROUP = session;
  const dir = getAgentDir();
  const owner = randomUUID();
  install(pi, owner);
  pi.events.on("ud:command-child", ({api, local, bind}) => {
    const id = randomUUID();
    bind(run => owners.run(id, run));
    if (local.length) install(api, id, local);
  });

  function install(api, id, tools = ["bash", "powershell"]) {
    const blocked = new Set();
    api.on("input", () => { blocked.clear(); });
    api.on("tool_result", event => {
      if (!event.isError && (event.toolName === "edit" || event.toolName === "write")) blocked.clear();
    });
    function operations(name, manual = false) {
      return {async exec(raw, cwd, options) {
        const limits = budget();
        const settings = api.getSettings();
        const shellPath = settings.shellPath?.replace(/^~[\\/]/, homedir() + "/");
        const prefix = !manual && name === "bash" && settings.shellCommandPrefix;
        const command = prefix ? prefix + "\n" + raw : raw;
        const key = createHash("sha256").update(JSON.stringify([cwd, name, command])).digest("hex");
        if (!manual && blocked.has(key)) throw Error("该命令已触发内存上限，先修改代码或减少数据量，未再次执行。");
        const local = name === "bash" ? createLocalBashOperations({shellPath}) : createLocalPowerShellOperations();
        const context = {kind, limits, session, owner:owners.getStore() ?? id, dir};
        // A capped child can abort on its own heap ceiling before the job
        // helper reports the limit exit. Detect the V8 out-of-memory abort
        // in the streamed output so the model gets the limit notice (and
        // the repeat guard) instead of a raw GC dump, on either backend.
        let tail = "", outOfMemory = false;
        const seen = {...options, onData(chunk) {
          tail = (tail + chunk.toString()).slice(-8192);
          const text = tail.toLowerCase();
          if (text.includes("mark-compact") || text.includes("heap out of memory") ||
              text.includes("external memory pressure") || text.includes("allocation failed") ||
              /fatal error:[^\n]*(heap|memory|allocation)/.test(text)) outOfMemory = true;
          return options.onData(chunk);
        }};
        const result = await bounded(execution.run(context, () => local.exec(command, cwd, seen)), {
          timeout: options.timeout, signal: options.signal, child: () => context.child,
        });
        if ((kind === "job" && result.exitCode === limitExit) ||
            (outOfMemory && result.exitCode !== 0)) {
          if (!manual) blocked.add(key);
          options.onData(Buffer.from("\nUD 已停止超出内存上限的命令（" + limits.command +
            " MiB，含子进程）。请排查无限循环、生成器和一次性加载的数据，修复后再试。\n"));
          return {exitCode:1};
        }
        if (kind === "job" && result.exitCode === setupExit)
          options.onData(Buffer.from("\n未能建立 Windows 进程组或启动命令，未回退到无限制执行。\n"));
        return result;
      }};
    }
    for (const name of tools) {
      if (name === "powershell" && process.platform !== "win32") continue;
      const define = name === "bash" ? createBashToolDefinition : createPowerShellToolDefinition;
      // Activation stays with the original tool selection and permission filters.
      api.registerTool({...define(process.cwd(), {operations:operations(name)}), defaultActive:false});
    }
    if (tools.includes("bash")) api.on("user_bash", () => ({operations:operations("bash", true)}));
  }
}
