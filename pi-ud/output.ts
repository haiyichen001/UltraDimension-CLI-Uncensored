import type { AssistantMessage, ThinkingLevelMap } from "@earendil-works/pi-ai";
import type { Assessment } from "./core.ts";

// Pi normalizes providers' finish reasons and parses tool arguments before
// dispatch. Do not infer truncation from prose, model names or token counts.
export function incompleteOutput(message: AssistantMessage): Assessment | undefined {
  if (message.stopReason === "length") {
    const { output, reasoning } = message.usage;
    const visible = message.content.some(b => b.type === "text" && b.text.trim());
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
      b.type === "thinking" || (b.type === "text" && !b.text.trim())))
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
