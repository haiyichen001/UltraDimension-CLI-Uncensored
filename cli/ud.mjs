#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { agent, home, pkg, login, prepare, read, runtime, signedIn, syncContext, mayRefresh,
  modelHelp, modelCommand } from "./lib/profile.mjs";
import { update } from "./lib/update.mjs";
import { web } from "./lib/web.mjs";

const title = "UltraDimension " + pkg.version;
const help = `ud                      启动 UltraDimension
ud --resume             恢复会话
${modelHelp}
ud --model 服务商/模型ID  本次运行选择模型
ud doctor               检查本地配置
ud --ud-lab             在独立 Git 目录启用自动实验
ud web install          用 uv 安装可选的联网、PDF 和视频工具
ud web use <python>     使用已有的 Python 环境
ud update               查看更新方式
ud --help               显示此帮助`;

async function main([command, ...rest]) {
  if (["--version","-v"].includes(command)) return console.log(title);
  if (["--help","-h","help"].includes(command)) return console.log(title + "\n" + help);
  if (command === "update") return update(rest);
  if (["logout","models","use"].includes(command)) return modelCommand([command,...rest]);
  if (command === "login" && rest.includes("--help")) return console.log(modelHelp);
  if (process.argv.some(arg => /^--agent-dir(?:=|$)/.test(arg))) throw Error("请用 UD_HOME 指定独立配置目录");
  const pi = dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))));
  const bin = join(pi, "dist/bundle/cli.js");
  if (!existsSync(bin)) throw Error("缺少 UD 运行时");
  prepare();
  if (command === "login") return modelCommand([command,...rest]);
  if (command === "web") return web(rest);
  const auth = signedIn();
  const online = command !== "doctor" && mayRefresh(process.argv.slice(2));
  const settings = read("settings.json");
  const limits = await syncContext(online);
  if (command === "doctor") {
    const config = read(runtime);
    console.log([title, "Node " + process.version + " / " + process.platform + "-" + process.arch,
      "运行时 " + pkg.dependencies["@earendil-works/pi-coding-agent"], "UD_HOME " + home,
      "Thinking " + read("settings.json").defaultThinkingLevel,
      ...(settings.defaultModel ? ["默认模型 " + settings.defaultProvider + "/" + settings.defaultModel] : []),
      ...(limits ? ["上下文 " + limits.contextWindow + " tokens · 单次输出上限 " + limits.maxTokens] : []),
      ...Object.entries(read("ud/components.json")).map(([name,version])=>name.replace(/^pi-/, "")+" "+version),
      "默认服务 " + (auth ? "已配置" : "未配置，运行 ud login"),
      "UD Web " + (config.python ? existsSync(config.python) ? "已配置" : "缺少解释器" : "可选，运行 ud web install")
    ].join("\n"));
    return;
  }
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
  console.error("ud: " + error.message);
  process.exitCode = 1;
});
