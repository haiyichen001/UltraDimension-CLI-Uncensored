import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { LaunchQueue } from "./scheduler.mjs";

const names = ["grep", "find", "ls"];
const query = Type.Object({
  tool: Type.Union([Type.Literal("grep"), Type.Literal("find"), Type.Literal("ls")]),
  path: Type.Optional(Type.String()),
  pattern: Type.Optional(Type.String({minLength:1, description:"grep 用正则或字面量，find 用 glob，ls 省略"})),
  glob: Type.Optional(Type.String({description:"grep 的文件过滤条件"})),
  literal: Type.Optional(Type.Boolean()),
  ignoreCase: Type.Optional(Type.Boolean()),
  limit: Type.Optional(Type.Integer({minimum:1})),
}, {additionalProperties:false});

export function search(pi: ExtensionAPI) {
  const queue = new LaunchQueue();
  pi.on("session_start", () => {
    const active = pi.getActiveTools();
    if (!active.includes("read") || !active.includes("bash")) return;
    const available = new Set(pi.getAllTools().map(t => t.name));
    pi.setActiveTools([...new Set([...active, ...names.filter(name => available.has(name))])]);
  });
  pi.on("before_agent_start", event => {
    const active = event.systemPromptOptions.selectedTools;
    const rules = [];
    if (active.includes("search_batch"))
      rules.push("多个独立的本地搜索用一次 search_batch 并查。已知路径可同轮并行 read。依赖前序结果的操作、写入和验证分步执行。");
    if (active.includes("subagent"))
      rules.push("需要委派独立工作时，同轮并行提交，优先一次 subagent 的 tasks 数组，每项填写 agent 和 task。只读审查用 reviewer。明确分工，避免并发写同一文件。需要立即汇总时用 async=false，逐项核对失败和遗漏。遵守用户的委派和费用限制。");
    if (rules.length) event.systemPromptOptions.sections.ud_parallel = rules.join("\n");
  });
  pi.registerTool({
    name:"search_batch", label:"并行搜索",
    description:"Parallel local search. 一次并行执行独立的 grep、find、ls，按输入顺序返回结果和各项错误。只搜本地文件。",
    parameters:Type.Object({queries:Type.Array(query, {minItems:1})}),
    reachesTools:() => names,
    async execute(_id, {queries}, signal, update, ctx) {
      const jobs = new Map<string, Promise<{error:boolean, text:string}>>();
      let done = 0;
      const budget = Math.max(256, Math.floor(24000 / queries.length));
      const run = async ({tool,...args}: typeof queries[number]) => {
        await queue.acquire(signal);
        try {
          signal?.throwIfAborted();
          if (!names.includes(tool) || !pi.getActiveTools().includes(tool))
            return {error:true, text:tool + " 未启用"};
          if (tool !== "ls" && !args.pattern) return {error:true, text:"缺少 pattern"};
          // Retain Pi's permission hooks, validation, cancellation and nested call records.
          const outcome = await ctx.executeTool(tool, args, {signal});
          const raw = outcome.result.content.map(c => c.type === "text" ? c.text : "").join("\n");
          return {error:outcome.isError, text:raw.length > budget ? raw.slice(0,budget)+"\n结果已截短，请缩小范围" : raw};
        } finally {
          queue.release();
        }
      };
      const results = await Promise.all(queries.map(async q => {
        const key = JSON.stringify(q, Object.keys(q).sort());
        if (!jobs.has(key)) jobs.set(key, run(q));
        const result = await jobs.get(key)!;
        done++;
        update?.({content:[{type:"text",text:`已搜索 ${done}/${queries.length}`}],details:{done}});
        return result;
      }));
      signal?.throwIfAborted();
      const failed = results.filter(r => r.error).length;
      const text = results.map((r,i) => `[${i+1}] ${queries[i].tool}${r.error ? " 失败" : ""}\n${r.text}`).join("\n\n");
      return {content:[{type:"text",text}],details:{done,failed,unique:jobs.size},isError:failed===done};
    }
  });
}
