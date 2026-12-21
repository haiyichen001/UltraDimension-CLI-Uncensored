import type { AssistantMessage, ThinkingLevelMap } from "@earendil-works/pi-ai";
import { visibleText, type Assessment } from "./core.ts";

const RAW_TOOL_PREFIXES = ["<｜｜DSML｜｜", "<|DSML|", "<||DSML||"];

// Raw model tool syntax that reached visible text is neither an executable
// tool call nor a user-facing answer (ported from the original CLI).
export function hasRawProtocolText(text: string): boolean {
  return RAW_TOOL_PREFIXES.some((prefix) => text.includes(prefix));
}

// Pi normalizes providers' finish reasons and parses tool arguments before
// dispatch. Do not infer truncation from prose, model names or token counts.
export function incompleteOutput(message: AssistantMessage): Assessment | undefined {
  const rawText = message.content.filter(b => b.type === "text").map(b => b.text).join("");
  if (rawText && hasRawProtocolText(rawText))
    return { label: "error", reason: "模型返回未解析的工具协议文本（DSML），已拒绝作为成功答复" };
  if (message.stopReason === "length") {
    const { output, reasoning } = message.usage;
    const visible = message.content.some(b => b.type === "text" && visibleText(b.text));
    const reason = output > 0 && reasoning === output && !visible
      ? "推理用完了本次输出上限（" + output + " tokens），没有生成正文"
      : "回复达到单次输出上限" + (output > 0 ? "（已生成 " + output + " tokens）" : "");
    return { label: "truncated", reason };
  }
  // A provider can finish with tool_calls even when the JSON isn't complete.
  // argumentsError can include the entire attempted write. Never echo it.
  if ((message.stopReason === "toolUse" || message.stopReason === "stop") &&
      message.content.some(b => b.type === "toolCall" && b.argumentsError !== undefined))
    return { label: "error", reason: "模型返回的工具参数不是完整有效的 JSON" };
  if (message.stopReason === "stop" && message.content.every(b =>
      b.type === "thinking" || (b.type === "text" && !visibleText(b.text))))
    return { label: "error", reason: "模型停止生成但没有返回正文" };
}

// Only adjust an effort field Pi already emitted, for this one request.
// Pi maps null to unsupported, and an absent mapping to the standard name.
export function reduceReasoning(
  payload: { reasoning_effort?: unknown; reasoning?: unknown },
  levels?: ThinkingLevelMap,
) {
  const effort = (value: unknown) => {
    if (typeof value !== "string") return value;
    for (const level of ["max", "xhigh", "high", "medium", "low"] as const) {
      const mapped = levels?.[level];
      if (mapped === null) continue;
      if ((mapped ?? level) === value) {
        if (level === "low" || level === "medium") return value;
        if (levels?.medium !== null) return levels?.medium ?? "medium";
        if (levels?.low !== null) return levels?.low ?? "low";
        return value;
      }
    }
    return value;
  };
  if (typeof payload.reasoning_effort === "string")
    payload.reasoning_effort = effort(payload.reasoning_effort);
  const r = payload.reasoning;
  if (r && typeof r === "object" && "effort" in r && typeof r.effort === "string")
    payload.reasoning = { ...r, effort: effort(r.effort) };
}
