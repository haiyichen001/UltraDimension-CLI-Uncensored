// Local Pi launchers use the existing .pi profile. Do not bootstrap the
// distribution. Share the first-run login with the packaged CLI.
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { diagnostics, errorCommand } from "./errors.mjs";
import { observedWindow } from "./runtime.mjs";

const args = process.argv.slice(2);
const custom = process.env.PI_CODING_AGENT_DIR && resolve(process.env.PI_CODING_AGENT_DIR);
// Respect an explicitly configured UD_HOME; a custom agent dir implies its
// parent, and the shared .pi profile only fills the otherwise unset case.
if (custom) process.env.UD_HOME = dirname(custom);
else if (!isAbsolute(process.env.UD_HOME || "")) process.env.UD_HOME = join(homedir(), ".pi");
const profile = await import("../cli/lib/profile.mjs");
const agent = custom || profile.agent;
const log = diagnostics(agent, profile.pkg.version);
const command = ["login","logout","use","models","doctor"].includes(args[0]);
const usage = command && profile.commandHelp(args);
if (["--version","-v"].includes(args[0])) {
  console.log("UltraDimension " + profile.pkg.version);
} else if (["--help","-h"].includes(args[0])) {
  console.log("UltraDimension\n" + profile.launcherHelp("ud --offline           跳过联网检查") +
    "\n\nUD CLI 开源仓库  " + profile.pkg.repository.url +
    "\n会话中输入 /ud repo 查看仓库地址，/ud help 查看更多命令。");
} else if (usage) {
  console.log(usage);
} else {
  try {
    if (args[0] === "errors") {
      console.log(errorCommand(agent, args.slice(1)));
    } else if (custom && basename(custom) !== "agent") {
      throw Error("开发入口的自定义配置目录需以 agent 结尾（当前: " + custom + "）");
    } else {
      profile.migrateProviderState();
      if (args[0] === "mobile") {
        const {mobile} = await import("../cli/lib/mobile.mjs");
        await mobile(args.slice(1));
      }
      else if (args[0] === "doctor")
        console.log(await profile.doctorText({observedWindow}));
      else if (args[0] === "update") {
        const {applyDevCache, upgrade} = await import("../cli/lib/auto-update.mjs");
        await upgrade({dev:true, check:args[1]==="--check"});
        if (args[1] !== "--check") {
          const synced = applyDevCache(agent);
          if (synced) console.log("UD 已更新到 "+synced+"，开发入口已同步，下次启动生效。");
        }
      }
      else if (command) await profile.modelCommand(args);
      else if (args.some(a => /^--agent-dir(?:=|$)/.test(a)))
        throw Error("请用 UD_HOME 指定独立配置目录（开发入口也可用 PI_CODING_AGENT_DIR）");
      else if (!args.some(a => /^--ud-eval(?:=|$)/.test(a))) {
        const {devLaunch} = await import("../cli/lib/auto-update.mjs");
        const synced = devLaunch(args, agent);
        if (synced) console.log("UD 已更新到 "+synced+"，开发入口已同步。");
        // UD owns updates; Pi's banner tells users to run `pi update`.
        process.env.PI_SKIP_VERSION_CHECK = "1";
        await profile.startSession(args, {log, observedWindow, offline:!!custom});
      }
    }
  } catch(error) {
    if (args[0] !== "errors") log.record(command && args[0] !== "doctor" ? "models" : "cli", error);
    console.error("ud: " + error.message);
    process.exitCode = 1;
  }
}
