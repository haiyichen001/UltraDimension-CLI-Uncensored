import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { answerText } from "../../pi-ui/reply.ts";
export { answerText };

export function agentLabel(value) {
  if (typeof value !== "string") return undefined;
  return answerText(stripVTControlCharacters(value)).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim() || undefined;
}

const labels = new Map([
  ["failed", "失败"], ["rejected", "未通过"], ["partial", "未完成"], ["paused", "已暂停"],
  ["stopped", "已停止"], ["running", "执行中"], ["queued", "排队中"], ["complete", "已完成"],
]);

export function agentStatus(status) {
  return labels.get(status) ?? status;
}

export function liveAgentDetails(live, prompt, elapsed, path) {
  const task = agentLabel(live.taskLabel) ?? agentLabel(prompt)?.split(/[。！？]/u)[0];
  const stats = ["已运行 " + elapsed, live.toolCount ? "工具 " + live.toolCount : "", live.tokens ? live.tokens + " tokens" : ""];
  const tool = agentLabel(live.currentTool);
  const thinking = agentLabel(live.thinking);
  const model = agentLabel(live.model);
  const name = thinking && model?.endsWith(":" + thinking) ? model.slice(0, -thinking.length - 1) : model;
  return [
    task && "  " + task, "  " + stats.filter(Boolean).join(" · "),
    tool && "  " + [tool, agentLabel(path)].filter(Boolean).join("  "),
    name && "  " + name, thinking && "  推理强度  " + thinking,
  ].filter(Boolean);
}

export function inspectorHints(bindings, width, position) {
  const first = action => bindings[action]?.[0];
  const format = key => ({escape:"Esc", return:"Enter", up:"上", down:"下"})[key] ?? key;
  const move = first("selectUp") && first("selectDown") &&
    [first("selectUp"),first("selectDown")].map(format).join("/");
  let hints = "";
  for (const [key, text] of [[first("close"),"返回"], [move,"选择"], [first("inspect"),"查看"],
    [first("steer"),"补充"], [first("stop"),"停止"], ["p","提示词"], [first("toggleTools"),"工具"], [first("refresh"),"刷新"]]) {
    if (!key) continue;
    const next = hints + (hints ? "  " : " ") + format(key) + " " + text;
    if (visibleWidth(next) + position.length + 3 <= width) hints = next;
  }
  return hints + "   " + position;
}

// The background widget counts runs, not the steps inside each workflow.
export function backgroundSummary(jobs) {
  if (jobs.every(job => job.status === "complete")) return "";
  const counts = new Map();
  for (const { status } of jobs) {
    const label = labels.get(status) ?? "状态未知";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return "后台任务  " + [...counts].map(([label, count]) => count + " 项" + label).join(" · ");
}
