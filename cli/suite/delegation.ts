import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { homedir } from "node:os";
import { dirname, relative, resolve } from "node:path";

export function delegation(pi: ExtensionAPI) {
  let failedDelegation = false;
  pi.on("before_agent_start", event => {
    failedDelegation = false;
    if (!event.systemPromptOptions.selectedTools.includes("subagent")) return;
    event.systemPromptOptions.sections.ud_delegation = [
      "需要委派独立工作时，同轮并行提交，优先一次 subagent 的 tasks 数组，每项填写 agent 和 task。只读审查用 reviewer。明确分工，避免并发写同一文件。需要立即汇总时用 async=false，逐项核对失败和遗漏。遵守用户的委派和费用限制。",
      '不确定可用角色时先用 subagent({"action":"list","capabilities":true}) 查清单。agent 只填已存在的角色名。长任务按独立交付项拆分，保留中间结果和验证方式。',
      "整批未启动时，保留原任务编号与总数。并行任务过大可分批提交，不得删项。已有执行结果时只补遗漏或失败项，先检查已产生的改动。任务链要保留步骤依赖。",
      event.systemPromptOptions.selectedTools.includes("web_search")
        ? "并行联网调研用一次 tasks 提交 researcher 和 evidence-auditor，每项可写 label。只查公开网页时可用 webresearch。使用当前会话的 UD Web 工具，调研和本机操作分轮执行。"
        : "当前会话没有启用 web_search。请说明检索限制，不要假设子代理能开启联网。",
      "委派失败时核对具体错误，不要为重试而新建或改写用户级代理，也不要把临时绕行方法记作长期偏好。后台提交只说明已收下请求，查询进度时根据实际状态区分等待、运行、完成和失败。",
    ].join("\n");
  });

  // The two user-level role directories are shared by unrelated projects.
  // A failed launch must not turn a retry into a persistent configuration edit.
  pi.on("tool_result", e => {
    if (e.toolName !== "subagent") return;
    const details = e.details as {results?: {exitCode?: number}[]} | undefined;
    if (e.isError || details?.results?.some(r => r.exitCode != null && r.exitCode !== 0))
      failedDelegation = true;
  });
  pi.on("tool_call", (e, ctx) => {
    if (!failedDelegation || (e.toolName !== "write" && e.toolName !== "edit")) return;
    if (typeof e.input.path !== "string" || !/\.md$/i.test(e.input.path)) return;
    const path = e.input.path.replace(/^@/,"").replace(/^~(?=[\\/])/, () => homedir());
    const dir = dirname(resolve(ctx.cwd, path));
    const targets = [resolve(getAgentDir(), "agents"), resolve(homedir(), ".agents")];
    if (!targets.some(target => relative(target, dir) === "")) return;
    return {block:true, reason:"委派失败后不能自动改写用户级代理。请说明失败原因，使用当前会话已启用的工具继续。"};
  });
}
