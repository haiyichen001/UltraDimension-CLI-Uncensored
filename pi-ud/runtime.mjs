import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loggingEnabled } from "./errors.mjs";

// Visible prose excludes drafting scaffolding a model may leak into text
// blocks. Launcher-side mirror of visibleText in core.ts: the mobile bridge
// forwards assistant text through this so think-only replies never render.
export function visibleText(raw) {
  return String(raw ?? "")
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
    .replace(/<analysis>[\s\S]*?<\/analysis>/gi, "")
    .replace(/<\/?(?:think|thinking|analysis)>/gi, "")
    .trim();
}

// Only accept an explicit provider limit, never estimates derived from a failed
// prompt. Keep separate deployments of the same model independent.
function limitPath(agent, model) {
  const key = [model.provider, model.id, model.api, model.baseUrl?.replace(/\/+$/, "")];
  if (!key.every(value => typeof value === "string" && value.length)) return;
  const id = createHash("sha256").update(JSON.stringify(key)).digest("hex");
  return join(agent, "ud", "limits", id + ".json");
}
export function reportedWindow(message) {
  const match = /(?:maximum context length is|maximum context window(?: is| size is)?|context window limit[:=])\s*(\d{1,3}(?:,\d{3})+|\d+)\s+tokens\b/i.exec(message);
  const tokens = Number(match?.[1].replaceAll(",", ""));
  return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined;
}
function observation(path, now) {
  try {
    const { tokens, observedAt, configured } = JSON.parse(readFileSync(path, "utf8"));
    if (Number.isSafeInteger(observedAt) && observedAt <= now && now - observedAt < 86_400_000 &&
        Number.isSafeInteger(configured) && Number.isSafeInteger(tokens) && tokens > 0 && tokens < configured)
      return { tokens, configured, observedAt };
  } catch { /* No observation yet, or the profile is inaccessible. */ }
}
export function observedWindow(agent, model, since = 0, now = Date.now()) {
  const path = limitPath(agent, model);
  const record = path && observation(path, now);
  if (record && record.observedAt > since &&
      (model.contextWindow === undefined || record.configured === model.contextWindow)) return record.tokens;
}
export function rememberWindow(agent, model, message, observedAt = Date.now()) {
  const tokens = reportedWindow(message);
  if (!tokens || !Number.isSafeInteger(model?.contextWindow) || tokens >= model.contextWindow) return;
  try {
    const path = limitPath(agent, model);
    if (!path) return;
    const prior = observation(path, Date.now());
    if (prior && prior.observedAt > observedAt) return;
    // Consecutive capacity reductions must retain the original local budget.
    const configured = prior?.tokens === model.contextWindow ? prior.configured : model.contextWindow;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = path + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify({ tokens, configured, observedAt }) + "\n", { flag: "wx", mode: 0o600 });
    try { renameSync(tmp, path); }
    catch { unlinkSync(tmp); return; }
    return tokens;
  } catch { /* The provider error must still reach Pi's overflow handling. */ }
}

export function learnWindow(agent, model, message, status) {
  if (!loggingEnabled() || message.stopReason !== "error" || !model ||
      model.id !== message.model || model.provider !== message.provider || model.api !== message.api)
    return;
  // Providers report overflow under 400, 413, 422 and sometimes 500. The
  // learned limit comes only from an explicit reported window in the text,
  // so accepting those statuses never guesses a smaller window.
  const detail = message.errorMessage ?? "";
  const overflowStatus = status === 400 || status === 413 || status === 422 || status === 500 ||
    /^(?:400|413|422|500)\b/.test(detail);
  const overflowText = /context (?:length|window)|context_length_exceeded|maximum context|too many tokens|上下文超限/i.test(detail);
  if (!overflowStatus && !overflowText) return;
  return rememberWindow(agent, model, detail);
}

// Provider compatibility belongs at Pi's finalized-message boundary. The
// original validation, policy checks, dispatch and result handling run next.

// Models serialize the subagent batch unreliably: the whole tasks array
// arrives as one JSON string, entries arrive as bare strings, or a
// single-task call omits the role. Each shape is unambiguous, so it is
// normalized here; anything else keeps Pi validation and the advice.
function normalizeSubagentArguments(args) {
  let tasks = args.tasks;
  let parsedFromString = false;
  if (typeof tasks === "string") {
    try {
      tasks = JSON.parse(tasks);
      parsedFromString = true;
    } catch { tasks = undefined; }
  }
  if (Array.isArray(tasks)) {
    const normalizedTasks = tasks.map(entry =>
      typeof entry === "string" && entry.trim() ? { agent: "delegate", task: entry } : entry);
    const entriesChanged = normalizedTasks.some((entry, index) => entry !== tasks[index]);
    // A parsed string must be committed even when every entry was
    // already an object: the schema rejects the string form itself.
    return parsedFromString || entriesChanged ? { ...args, tasks: normalizedTasks } : args;
  }
  if (!args.agent && typeof args.task === "string" && args.task.trim() &&
      !args.action && !args.chain && !args.workflow)
    return { ...args, agent: "delegate" };
  return args;
}

function decodeDoubleEncodedFields(args, declaration) {
  let decoded = args;
  for (const [field, value] of Object.entries(args)) {
    if (typeof value !== "string" || value.length > 65536) continue;
    const type = declaration.parameters?.properties?.[field]?.type;
    if (type !== "array" && type !== "object") continue;
    // Some providers double-encode a complete JSON container. Never guess
    // missing quotes, recover partial arguments or coerce scalar strings.
    try {
      const parsed = JSON.parse(value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) !== (type === "array")) continue;
      decoded = { ...decoded, [field]: parsed };
    } catch { /* Pi reports the original schema mismatch. */ }
  }
  return decoded;
}

export function resolveCall(call, tools, active) {
  if (call.type !== "toolCall" || call.namespace || call.argumentsError ||
      typeof call.name !== "string" || !call.arguments) return call;
  const candidateTools = tools.filter(t => !t.namespace && t.name.toLowerCase() === call.name.toLowerCase());
  if (candidateTools.length !== 1) return call;
  const declaration = candidateTools[0];
  if (!active.has(declaration.name) || ["hidden", "model-only"].includes(declaration.exposure)) return call;
  let args = declaration.name === "subagent" ? normalizeSubagentArguments(call.arguments) : call.arguments;
  args = decodeDoubleEncodedFields(args, declaration);
  return declaration.name === call.name && args === call.arguments ? call : { ...call, name: declaration.name, arguments: args };
}

function advice(tool, text) {
  if (/^Invalid arguments for tool .*?(?:Unterminated|end of JSON|end of input|JSON at position)/i.test(text))
    return "参数 JSON 不完整，调用未执行。把内容拆成较小的独立操作，先核对已有进度，只提交完整参数，不要重复发送整段内容。";
  if (/^Validation failed for tool /i.test(text)) {
    if (tool === "subagent" && /tasks|agent|task/i.test(text))
      return '调用未执行。subagent 并行任务须用对象数组：tasks:[{"agent":"角色名","task":"任务文本"}]，不要把任务写成字符串，也不要把整个数组写成 JSON 字符串。单个任务用 {"agent":"角色名","task":"任务文本"}。';
    return "调用未执行。按当前工具声明核对字段和类型，数组和对象须直接传入，不要把 JSON 转成字符串。";
  }
  if (tool === "edit" && /could not find the exact text|oldText|no changes made/i.test(text))
    return "先读取目标文件当前片段，核对空白、换行和已完成的改动，只用能唯一定位的原文编辑。";
  if (tool === "read" && /offset \d+ is beyond end of file/i.test(text))
    return "已超过文件末尾。核对返回的实际行数后再选范围，不要继续增加偏移量。";
  if (tool === "subagent" && /unknown agent|available agents/i.test(text))
    return '先用 subagent 的 {"action":"list","capabilities":true} 查询当前可用角色，按返回的名称选择，不要把管理动作填入 agent。';
  if (tool === "subagent" && /timed out|timeout exceeded/i.test(text))
    return "委派超时。先核对已完成的子任务和实际产物，仅对未完成项缩小范围后再安排。";
  if (tool === "ud_memory" && /replacement|refusing replace|no entry matched/i.test(text))
    return "先 search 找到唯一的完整条目，text 指定原文，replacement 保留其他事实。无法确认时停止，不能删除重建。";
  if (/^task_/.test(tool) && /semantic|quality gate/i.test(text))
    return "按实际验收条件拆成单一可验证的步骤，补充已有证据。不得编造证据或降低验收要求。";
  if (tool.startsWith("web_") && /HTTP (?:400|401|403|404|405)\b/.test(text))
    return "不要重复请求同一失败链接。改用检索结果中可核验的公开来源，资料不足时说明缺口。";
}

// Attach guidance to only the latest batch in the request projection. The
// persisted error and protocol-visible toolCallId remain untouched.
export function toolContract(pi) {
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant" || !["stop","toolUse"].includes(message.stopReason) ||
        !message.content.some(c => c.type === "toolCall")) return;
    const tools = pi.getAllTools(), active = new Set(pi.getActiveTools());
    const content = message.content.map(c => resolveCall(c, tools, active));
    if (content.some((c, i) => c !== message.content[i])) return { message: { ...message, content } };
  });
  pi.on("context", ({ messages }) => {
    let result;
    for (let i = messages.length - 1; i >= 0 && messages[i].role === "toolResult"; i--) {
      const m = messages[i];
      if (!m.isError) continue;
      const text = m.content.find(c => c.type === "text")?.text ?? "";
      const hint = advice(m.toolName, text.slice(0, 2048));
      if (!hint || text.startsWith(hint)) continue;
      result ??= [...messages];
      result[i] = { ...m, content: [{ type: "text", text: hint + "\n" }, ...m.content] };
    }
    if (result) return { messages: result };
  });
}

// The parent owns its own output recovery. A delegated task may only
// summarize its existing results once and must never replay a tool batch.
export function childOutput(pi, mayContinue, reduceReasoning) {
  let clipped = false, summarizing = false, partial = "";
  const reset = () => { clipped = summarizing = false; partial = ""; };
  pi.on("before_agent_start", reset);
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    const calls = message.content.filter(c => c.type === "toolCall");
    const visible = message.content.filter(c => c.type === "text").map(c => c.text).join("").trim();
    const empty = message.stopReason === "stop" && !visible &&
      (!message.rawStopReason || ["stop","end_turn"].includes(message.rawStopReason)) &&
      message.content.every(c => c.type === "thinking" || c.type === "text");
    clipped = !calls.length && (message.stopReason === "length" || empty);
    if (clipped && summarizing) {
      const text = visible || partial;
      return { message: { ...message, stopReason: "error",
        content: text ? [{ type: "text", text }] : [],
        errorMessage: visible ? "子任务续答仍被截断，已保留片段，任务未完成。" :
          partial ? "子任务续答未返回正文，已保留上次片段，任务未完成。" : "子任务续答仍无正文，已暂停。" } };
    }
    if (clipped && !summarizing) partial = visible;
    if (calls.length && (message.stopReason === "length" ||
        (["stop","toolUse"].includes(message.stopReason) && calls.some(c => c.argumentsError !== undefined)))) {
      return { message: { ...message, content: [], stopReason: "error", errorMessage: "子任务工具参数不完整，本批工具未执行。" } };
    }
  });
  // Pi can omit a truncated message during overflow recovery. Continue at
  // turn_end so the new request still contains the partial assistant text.
  pi.on("turn_end", (event, ctx) => {
    if (!clipped || summarizing || !mayContinue() || event.outcome !== "completed" ||
        event.continue || event.entries.length || event.context.pendingMessages.length ||
        ctx.hasPendingMessages() || ctx.signal?.aborted || pi.getActiveTools().includes("experiment")) return;
    summarizing = true;
    return { continue: true, entries: [{ type: "custom_message", customType: "ud-continue", display: false,
      content: "上次生成未完成。请依据已有材料直接给出完整、精简的答复，注明未完成项，不再调用工具。" }] };
  });
  pi.on("before_provider_request", ({ payload }, ctx) => {
    if (!summarizing) return;
    const body = { ...payload };
    if (ctx?.model?.reasoning) reduceReasoning(body, ctx.model.thinkingLevelMap);
    const params = body.config?.tools ? (body.config = { ...body.config }) : body;
    for (const key of ["tools","tool_choice","toolConfig","parallel_tool_calls"]) delete params[key];
    return body;
  });
  pi.on("tool_call", () => {
    if (summarizing) return { block:true, terminate:true, reason:"本次只整理已有结果，不重复执行工具。" };
  });
  pi.on("agent_settled", reset);
}
