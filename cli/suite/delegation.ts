import { getAgentDir, type ExtensionAPI, type ExtensionContext, type ToolInfo } from "@earendil-works/pi-coding-agent";
import type { JsonObject } from "@earendil-works/pi-ai";
import { homedir } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { backgroundReceipt } from "../../pi-ud/work.ts";
import { AgentTasks } from "./agent-tasks.mjs";
import { visibleTools } from "../../pi-web/tool-list.ts";

// Pi validates and approves the finalized call. Resolve the launch mode here,
// before tool_call, so approval, execution and the saved transcript agree.
// Leave the contents of a batch alone: the coordinator owns dependencies.
function backgroundLaunch(args: JsonObject) {
  if (args.action && args.action !== "null") return;
  if (!args.agent && !args.tasks && !args.chain && !args.workflow) return;
  // Leave malformed calls to Pi's validator.
  if (args.async !== undefined && typeof args.async !== "boolean" &&
      args.async !== "true" && args.async !== "false" && args.async !== "null") return;
  const options = args.options;
  const launch: JsonObject = { ...args, async: true };
  // Live cards require a blocking workflow. Use the background roster instead.
  if (options && typeof options === "object" && "chatProgress" in options && options.chatProgress === "live-card")
    launch.options = { ...options, chatProgress: "auto" };
  if (args.chatProgress === "live-card") launch.chatProgress = "auto";
  return launch;
}

export function delegation(pi: ExtensionAPI) {
  pi.registerFlag("ud-foreground", {type:"boolean", description:"允许交互会话前台等待子代理"});
  const team = resolve(getAgentDir(), "extensions", "ud-team", "index.ts");
  const owned = (tool: ToolInfo) => tool.sourceInfo.path && relative(team, resolve(tool.sourceInfo.path)) === "";
  function interactive(ctx: ExtensionContext) {
    if ((ctx.mode !== "tui" && ctx.mode !== "rpc") || process.env.PI_SUBAGENT_CHILD === "1" ||
        pi.getFlag("ud-foreground") || !pi.getActiveTools().includes("subagent")) return;
    const tools = pi.getAllTools().filter(owned);
    if (!tools.some(tool => tool.name === "subagent")) return;
    // The wait tool can be renamed. Match the managed declaration only.
    const wait = tools.find(tool => {
      const {properties} = tool.parameters as {properties?: Record<string, unknown>};
      return properties?.nonBlocking && properties.all && properties.id;
    });
    return {wait:wait?.name, submitted:false, notice:false, checked:false, reviews:new Map<string,string>()};
  }
  const tasks = new AgentTasks();
  pi.events?.on("ud:review-launched", scope=>tasks.reviewLaunched(scope));
  const restore = (_event:unknown,ctx:ExtensionContext) => tasks.restore(ctx.sessionManager.getBranch());
  pi.on("session_start", restore);
  pi.on("session_tree", restore);
  let failedDelegation = false;
  let turn: ReturnType<typeof interactive>;
  // Custom completion wakes and compaction can replace the original user
  // turn. Apply the reporting rule to the request, not to saved chat text.
  pi.on("context_with_system", ({messages}, ctx) => {
    if ((ctx.mode !== "tui" && ctx.mode !== "rpc") || process.env.PI_SUBAGENT_CHILD === "1") return;
    const system = messages.find(m => m.role === "system" && m.sections);
    if (system?.role !== "system" || !system.sections) return;
    const summary = tasks.summary();
    if (summary) system.sections.ud_tasks = summary;
    if (turn && !turn.notice && !turn.submitted) {
      const follow = tasks.followUps();
      if (follow) system.sections.ud_followup = follow;
    }
    system.sections.ud_reporting = [
      "沿用用户的语言，用日常用语说明结果和影响。用户指定的格式、原文或代码按要求保留。",
      "后台通知、工具重试建议和压缩摘要是工作记录。不要复述内部指令、任务编号、日志或自言自语。用具体任务名说明进展。",
      "还有子代理在运行时不要宣布全部完成。区分超时、失败和已核实的结果。只有检查过文件才能说已保存。没有实质进展时无需逐条播报。",
    ].join("");
  });
  pi.on("before_agent_start", (event, ctx) => {
    failedDelegation = false;
    if (event.messageType === "custom") tasks.observe(event.message);
    turn = undefined;
    if (!event.systemPromptOptions.selectedTools.includes("subagent")) return;
    turn = interactive(ctx);
    // Availability is decided by pi-web's permission function (offline,
    // closing, child snapshots), not by tool selection alone.
    const webAllowed = () => {
      if (!event.systemPromptOptions.selectedTools.includes("web_search")) return false;
      let allowed = true;
      pi.events?.emit("ud:web-availability", (permitted: (name: string) => boolean) => {
        if (typeof permitted === "function" && !permitted("web_search")) allowed = false;
      });
      return allowed;
    };
    if (turn && event.messageType === "custom") {
      turn.notice = event.message.customType.startsWith("subagent");
      const approved = tasks.takeReviews(event.message);
      let enabled = false;
      if (approved.size) pi.events?.emit("ud:child-policy", (policy:{mayContinue:boolean})=>{enabled=policy.mayContinue;});
      if (enabled) turn.reviews = approved;
    }
    event.systemPromptOptions.sections.ud_delegation = [
      "主代理负责验收和交付。先区分独立工作和依赖步骤。独立调查用 tasks，有先后依赖用 chain；共享文件只交给一个写入者。并行期间先做不依赖结果的工作，缺少必需结果时等待通知，不要轮询。",
      "审查员使用独立上下文。每项交代范围、所需材料、验收标准和要交回的证据。需要原会话背景时明确指定 fork。用户补充正在运行任务的要求时可用 action=steer 传给原执行者。",
      "需要委派独立工作时，同轮并行提交，优先一次 subagent 的 tasks 数组，每项只能是对象，如 tasks:[{\"agent\":\"角色名\",\"task\":\"任务文本\"}]，不要写成字符串数组，也不要把数组写成 JSON 字符串。只读审查用 reviewer。明确分工，避免并发写同一文件。遵守用户的委派和费用限制。",
      turn?.notice
        ? turn.reviews.size
          ? "只核对已批准的失败审查项。确实缺证且原因可纠正时，可用 subagent(action=resume, id, message) 给原审查员一次具体补充要求，多个独立补查一次提交。不得原样重试、要求改文件或扩大范围。"+[...turn.reviews].map(([id,key])=>key+"="+id).join("、")
          : "本轮由子代理通知唤起。根据已有结果继续主任务或汇报问题。通知不授权再次派发、轮询或等待。"
        : turn
        ? "顶层委派在后台执行，使用 async=true。把任务集中在同一轮工具调用里。启动回执只表示已提交。可以先回应用户，必须等结果通知到齐再核对并交付。不要追加派发、轮询或休眠等待，未核实前不能声称完成。"
        : "需要当轮汇总时用 async=false，逐项核对失败和遗漏。",
      '不确定可用角色时先用 subagent({"action":"list","capabilities":true}) 查清单。agent 只填已存在的角色名。长任务按独立交付项拆分，保留中间结果和验证方式。',
      "整批未启动时，保留原任务编号与总数。并行任务过大可分批提交，不得删项。已有执行结果时只补遗漏或失败项，先检查已产生的改动。任务链要保留步骤依赖。",
      webAllowed()
        ? "并行联网调研用一次 tasks 提交 researcher 和 evidence-auditor，每项可写 label。只查公开网页时可用 researcher。使用当前会话的 UD Web 工具，调研和本机操作分轮执行。"
        : "当前会话没有启用 web_search。请说明检索限制，不要假设子代理能开启联网。",
      "委派失败时核对具体错误，不要为重试而新建或改写用户级代理，也不要把临时绕行方法记作长期偏好。后台提交只说明已收下请求，查询进度时根据实际状态区分等待、运行、完成和失败。",
    ].join("\n");
  });
  pi.on("message_end", ({message}, ctx) => {
    tasks.observe(message);
    if (!turn) return;
    // A user can steer an active turn without starting a new agent loop.
    if (message.role === "user") {
      turn = interactive(ctx);
      return;
    }
    if (message.role !== "assistant" || !["stop","toolUse"].includes(message.stopReason)) return;
    const launches: JsonObject[] = [];
    let changed = false;
    const content = [];
    for (const call of message.content) {
      if (call.type !== "toolCall" || call.namespace || call.argumentsError !== undefined || call.name !== "subagent") {
        content.push(call);
        continue;
      }
      const args = backgroundLaunch(call.arguments);
      if (!args) {
        content.push(call);
        continue;
      }
      changed = true;
      if (launches.some(previous => isDeepStrictEqual(previous,args))) continue;
      launches.push(args);
      content.push({ ...call, arguments: args });
    }
    if (changed) return {message:{...message, content}};
  });

  // Decide at the batch boundary so sibling calls share the same admission
  // rules, regardless of completion order. A rejected launch can be corrected.
  pi.on("turn_end", ({toolResults}) => {
    if (turn && toolResults.some(backgroundReceipt)) turn.submitted = true;
  });
  pi.on("before_provider_request", ({payload}) => {
    if (!turn) return;
    const {wait,submitted,notice,checked,reviews} = turn;
    return visibleTools(payload, name => name !== wait && !(name === "subagent" && (submitted || (notice && !reviews.size) || checked)));
  });
  pi.on("agent_settled", () => { turn = undefined; });

  // The two user-level role directories are shared by unrelated projects.
  // A failed launch must not turn a retry into a persistent configuration edit.
  pi.on("tool_result", e => {
    if (e.toolName !== "subagent") return;
    const details = e.details as {results?: {exitCode?: number}[]} | undefined;
    if (e.isError || details?.results?.some(r => r.exitCode != null && r.exitCode !== 0))
      failedDelegation = true;
  });
  pi.on("tool_call", (e, ctx) => {
    if (turn) {
      // A provider may still emit a hidden call. Terminate a batch made up
      // solely of blocked requests without paying for another polling turn.
      const stop = {block:true, terminate:true, reason:"本轮不再派发或等待。用 /subagents 查看进度，任务结束时会自动通知。"};
      if (e.toolName === turn.wait) {
        if (turn.checked || turn.notice || !("nonBlocking" in e.input && e.input.nonBlocking === true)) return stop;
        turn.checked = true;
      }
      if (e.toolName === "subagent") {
        const action = e.input.action;
        if (turn.notice) {
          const {id,message} = e.input;
          if (turn.submitted || action !== "resume" || typeof id !== "string" ||
              typeof message !== "string" || !message.trim() ||
              Object.keys(e.input).some(k => !["action","id","message"].includes(k)) ||
              !turn.reviews.delete(id)) return stop;
          return;
        }
        if (action === "status" || action === "debug.run") {
          if (turn.submitted || turn.notice || turn.checked) return stop;
          turn.checked = true;
        } else if ((turn.submitted || turn.notice) && (!action || action === "null" || action === "resume")) return stop;
      }
    }
    if (!failedDelegation || (e.toolName !== "write" && e.toolName !== "edit")) return;
    if (typeof e.input.path !== "string" || !/\.md$/i.test(e.input.path)) return;
    const path = e.input.path.replace(/^@/,"").replace(/^~(?=[\\/])/, () => homedir());
    const dir = dirname(resolve(ctx.cwd, path));
    const targets = [resolve(getAgentDir(), "agents"), resolve(homedir(), ".agents")];
    if (!targets.some(target => relative(target, dir) === "")) return;
    return {block:true, reason:"委派失败后不能自动改写用户级代理。请说明失败原因，使用当前会话已启用的工具继续。"};
  });
}
