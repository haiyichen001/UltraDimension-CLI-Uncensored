import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import tasks from "../node_modules/pi-tasks/dist/index.js";
import experiments from "../node_modules/pi-autoresearch/extensions/pi-autoresearch/index.ts";
import { createVerifyTool } from "../node_modules/pi-braid/src/extensions/cognitive/metacognition/handlers/verify.ts";
import { measureStability } from "../node_modules/pi-braid/src/lib/reasoning/reasoning-metrics.ts";
import { evaluateContextDensity, recommendCompressionStrategy } from "../node_modules/pi-braid/src/lib/detection/context-density.ts";
import checkpoint from "ud-checkpoint";
import { memory } from "./memory.ts";
import { udBash } from "./bash.ts";
import { search } from "./search.ts";
import { delegation } from "./delegation.ts";
import { commandShell } from "./command-shell.mjs";

export default function suite(pi:ExtensionAPI) {
  commandShell(pi);
  pi.registerFlag("ud-lab",{type:"boolean",description:"在独立 Git 实验目录启用 /autoresearch"});
  // Detached Pi runners load their own suite. Pi's per-child allowlist still
  // selects the tools. In-process children use the parent dispatcher instead.
  if (process.env.UD_SUITE==="0" ||
      process.argv.some(x=>/^--(ud-eval|no-tools|tools)(=|$)/.test(x))) return;
  const lab=process.argv.includes("--ud-lab");
  pi.on("resources_discover",()=>({skillPaths:[join(getAgentDir(),"ud/research"),join(getAgentDir(),"ud/file-compatibility"),
    ...(lab?[join(getAgentDir(),"ud/lab-skills")]:[])]}));
  tasks(pi);
  search(pi);
  delegation(pi);
  memory(pi);
  const verify=createVerifyTool();
  pi.registerTool({...verify,description:"复核代码、计划或结论。quick 仅做启发式检查，不能替代测试。standard 按需请求模型，deep 尝试模型复核。",
    async execute(id,p,signal,update,ctx) {
      const result=await verify.execute(id,p,signal,update,ctx);
      if (typeof p.targetText==="string" && p.targetText.length>=100) {
        const check=measureStability((p.criteria||[]).join(" "),p.targetText);
        if(!check.stable) result.content.push({type:"text",text:"Braid 提示（仅供参考） "+check.reason});
      }
      return result;
    }});
  checkpoint({...pi,registerTool(tool) {
    pi.registerTool({...tool,description:"深度研究每轮后核对来源、缺口与冲突。PROCEED 只允许汇总，不代表事实已核实。使用 UD Web 核对原文，遵守用户的预算和停止要求。",
      async execute(id,p,signal,update,ctx) {
        if (!["quick","standard","deep","exhaustive"].includes(p.depth) || !Number.isInteger(p.round) ||
            p.round<1 || !p.sub_questions.length || !Number.isInteger(p.total_sources) || p.total_sources<0 ||
            p.sub_questions.some(q=>!q.question.trim()||q.confidence<0||q.confidence>100||
              !Number.isInteger(q.source_count)||q.source_count<0||q.source_count>p.total_sources))
          throw Error("无效的调研深度、轮次、子问题或来源统计");
        return tool.execute(id,p,signal,update,ctx);
      }});
  }});
  if (lab) {
    udBash();
    experiments({...pi, registerCommand(name,cmd) {
      pi.registerCommand(name,{...cmd,handler(args,ctx) {
        if(name==="autoresearch" && args.trim().toLowerCase()==="export")
          return ctx.ui.notify("UD 使用终端 dashboard，实验记录在 .auto/log.jsonl","info");
        return cmd.handler(args,ctx);
      }});
    }});
  } else pi.registerCommand("autoresearch",{description:"自动实验使用 ud --ud-lab 开启",handler:async(_,ctx)=>{
    ctx.ui.notify("请在独立、干净的 Git 实验目录启动 ud --ud-lab，再运行 /autoresearch。实验将执行脚本、提交或回退代码。","info");
  }});
  pi.registerCommand("ud-suite",{description:"查看 UD 扩展与实验模式",handler:async(_,ctx)=>{
    const tools=new Set(pi.getAllTools().map(t=>t.name));
    const status=["ud_memory","ud_history","task_plan","subagent","verify","research_checkpoint","experiment"]
      .map(name=>name+" "+(tools.has(name)?"已加载":name==="experiment"&&!lab?"按需启动":"未加载"));
    const density=evaluateContextDensity(ctx);
    const usage=ctx.getContextUsage()?.percent;
    if(usage!=null) density.tokenRatio=usage/100;
    const advice={none:"无需压缩",conservative:"保留细节",semantic:"建议汇总要点",aggressive:"建议先去重再压缩"};
    status.push("Braid 估计重复消息 "+density.duplicates+" 条，"+advice[recommendCompressionStrategy(density)]);
    ctx.ui.notify(status.join("\n"),"info");
  }});
}
