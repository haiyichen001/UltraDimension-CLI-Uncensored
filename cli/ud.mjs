#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { agent, home, pkg, login, prepare, read, signedIn, syncLaunch, migrateProviderState, diagnostics,
  commandHelp, modelHelp, modelCommand } from "./lib/profile.mjs";
import { update } from "./lib/update.mjs";
import { web } from "./lib/web.mjs";
import { describeMemory } from "./lib/command-memory.mjs";
import { diagnostics as localErrors, errorCommand, observeFatalErrors } from "./assets/extensions/ultradimension/errors.mjs";
import { observedWindow } from "./assets/extensions/ultradimension/runtime.mjs";

const title = "UltraDimension " + pkg.version;
const log = localErrors(agent, pkg.version);
const help = `ud                      启动 UltraDimension
ud --resume             恢复会话
ud --ud-foreground      允许交互会话前台等待子代理
${modelHelp}
ud --model 服务商/模型ID  本次运行选择模型
ud doctor               检查本地配置
ud errors               查看本机最近 7 天的错误
ud --ud-lab             在独立 Git 目录启用自动实验
ud web install          用 uv 安装可选的联网、PDF 和视频工具
ud web use <python>     使用已有的 Python 环境
ud update               查看更新方式
ud --help               显示此帮助

UD CLI 开源仓库  ${pkg.repository.url}
会话中输入 /ud repo 查看仓库地址。`;

async function main([command, ...rest]) {
  if (["--version","-v"].includes(command)) return console.log(title);
  if (["--help","-h","help"].includes(command)) return console.log(title + "\n" + help);
  if (command === "errors") return console.log(errorCommand(agent, rest));
  observeFatalErrors(log, true);
  const usage = commandHelp([command,...rest]);
  if (usage) return console.log(usage);
  if (command === "update") return update(rest);
  if (process.argv.some(arg => /^--agent-dir(?:=|$)/.test(arg))) throw Error("请用 UD_HOME 指定独立配置目录");
  migrateProviderState();
  if (["logout","models","use"].includes(command)) return modelCommand([command,...rest]);
  const pi = dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))));
  const bin = join(pi, "dist/bundle/cli.js");
  if (!existsSync(bin)) throw Error("缺少 UD 运行时");
  prepare();
  if (command === "login") return modelCommand([command,...rest]);
  if (command === "web") return web(rest);
  if (command === "doctor") {
    console.log([title, "Node " + process.version + " / " + process.platform + "-" + process.arch,
      "运行时 " + pkg.dependencies["@earendil-works/pi-coding-agent"], "UD_HOME " + home,
      describeMemory(agent), ...await diagnostics({observedWindow})
    ].join("\n"));
    return;
  }
  const auth = signedIn();
  await syncLaunch(process.argv.slice(2), {log, observedWindow});
  if ((!command || command === "--resume") && !auth && !read("settings.json").defaultProvider && process.stdin.isTTY && process.stdout.isTTY) {
    console.log(title + "\n首次使用请选择服务商，也可以按 Ctrl+C 退出。");
    await login([]);
  }
  if (command === "--pi-help") process.argv[2] = "--help";
  process.env.PI_CODING_AGENT_DIR = agent;
  process.env.BRAID_HOME = join(agent,"ud","braid");
  process.env.PI_CODING_AGENT_SESSION_DIR = join(agent, "sessions");
  process.env.PI_PACKAGE_DIR = pi;
  process.env.PI_SELF_UPDATE_COMMAND = "ud update";
  process.argv[1] = bin;
  await import(pathToFileURL(bin).href);
}
main(process.argv.slice(2)).catch(error => {
  const command = process.argv[2];
  if (command !== "errors") log.record(["login","use","models"].includes(command) ? "models" : "cli", error);
  console.error("ud: " + error.message);
  process.exitCode = 1;
});
