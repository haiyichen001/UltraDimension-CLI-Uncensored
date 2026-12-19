// Local Pi launchers use the existing .pi profile. Do not bootstrap the
// distribution. Share the first-run login with the packaged CLI.
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { diagnostics, errorCommand } from "./errors.mjs";
import { observedWindow } from "./runtime.mjs";

const args = process.argv.slice(2);
const custom = process.env.PI_CODING_AGENT_DIR && resolve(process.env.PI_CODING_AGENT_DIR);
process.env.UD_HOME = custom ? dirname(custom) : join(homedir(), ".pi");
const profile = await import("../cli/lib/profile.mjs");
const agent = custom || profile.agent;
const log = diagnostics(agent, profile.pkg.version);
const command = ["login","logout","use","models","doctor"].includes(args[0]);
const usage = command && profile.commandHelp(args);
if (["--help","-h"].includes(args[0])) {
  console.log(`UltraDimension
ud                     开始会话
ud --resume            恢复会话
ud --continue          继续最近的会话
ud --ud-foreground     允许交互会话前台等待子代理
ud --model <id>        选择模型
ud --thinking <level>  选择推理档位
ud --offline           跳过联网检查
ud doctor              检查本地配置
ud errors              查看本机最近 7 天的错误
ud update              开发入口同步到 GitHub 最新正式版
ud --version           显示版本
${profile.modelHelp}

UD CLI 开源仓库  ${profile.pkg.repository.url}
会话中输入 /ud repo 查看仓库地址，/ud help 查看更多命令。`);
} else if (usage) {
  console.log(usage);
} else {
  try {
    if (args[0] === "errors") {
      console.log(errorCommand(agent, args.slice(1)));
    } else if (custom && basename(custom) !== "agent") {
      if (command) throw Error("开发入口的自定义配置目录需以 agent 结尾");
    } else {
      profile.migrateProviderState();
      if (args[0] === "mobile") {
        const {mobile} = await import("../cli/lib/mobile.mjs");
        await mobile(args.slice(1));
      }
      else if (args[0] === "doctor")
        console.log(["UltraDimension " + profile.pkg.version, "Node " + process.version, ...await profile.diagnostics({observedWindow})].join("\n"));
      else if (args[0] === "update") {
        const {applyDevCache, upgrade} = await import("../cli/lib/auto-update.mjs");
        await upgrade({dev:true, check:args[1]==="--check"});
        if (args[1] !== "--check") {
          const synced = applyDevCache(agent);
          if (synced) console.log("UD 已更新到 "+synced+"，开发入口已同步，下次启动生效。");
        }
      }
      else if (command) await profile.modelCommand(args);
      else if (!args.some(a => /^--(?:agent-dir|ud-eval)(?:=|$)/.test(a))) {
        const {devLaunch} = await import("../cli/lib/auto-update.mjs");
        const synced = devLaunch(args, agent);
        if (synced) console.log("UD 已更新到 "+synced+"，开发入口已同步。");
        await profile.startSession(args, {log, observedWindow, offline:!!custom});
      }
    }
  } catch(error) {
    if (args[0] !== "errors") log.record(command && args[0] !== "doctor" ? "models" : "cli", error);
    console.error("ud: " + error.message);
    process.exitCode = 1;
  }
}
