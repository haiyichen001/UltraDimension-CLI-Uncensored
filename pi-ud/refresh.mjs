// Local Pi launchers use the existing .pi profile. Do not bootstrap the
// distribution or change the user's default provider, sessions or credentials.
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
      if (args[0] === "doctor")
        console.log(["UltraDimension " + profile.pkg.version, "Node " + process.version, ...await profile.diagnostics({observedWindow})].join("\n"));
      else if (command) await profile.modelCommand(args);
      else if (!args.some(a => /^--(?:agent-dir|ud-eval)(?:=|$)/.test(a)))
        await profile.syncLaunch(custom ? ["--offline"] : args, {log, observedWindow});
    }
  } catch(error) {
    if (args[0] !== "errors") log.record(command && args[0] !== "doctor" ? "models" : "cli", error);
    console.error("ud: " + error.message);
    process.exitCode = 1;
  }
}
