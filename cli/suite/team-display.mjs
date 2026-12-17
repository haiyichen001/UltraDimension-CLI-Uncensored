import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { clip, split, workingFrames } from "../../pi-ui/layout.ts";
import { answerText } from "../../pi-ui/reply.ts";
export { answerText };

export function agentLabel(value) {
  if (typeof value !== "string") return undefined;
  return answerText(stripVTControlCharacters(value)).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim() || undefined;
}

const labels = new Map([
  ["failed", "失败"], ["rejected", "未通过"], ["partial", "未完成"], ["paused", "已暂停"],
  ["stopped", "已停止"], ["running", "执行中"], ["queued", "排队中"], ["pending", "等待中"], ["complete", "已完成"],
]);

export function agentStatus(status) {
  return labels.get(status) ?? status;
}

// Leave room for the editor, footer, working indicator and recent conversation.
export function agentPageSize(rows) {
  return Math.max(1, (rows ?? 40) - 10);
}

// A batch can have both a workflow entry and individual live agents. Keep
// their real keys for selection and inspection, without counting the batch
// itself as another agent or drawing its checklist a second time.
export function agentRoster(entries) {
  const parents = new Set(entries.filter(e => e.parentKey && !e.workflowWrapper).map(e => e.parentKey));
  return entries.filter(e => !e.workflowWrapper || !parents.has(e.key) || e.nestedChildren?.length);
}

export function agentHeader(theme, width, count, {folded, focused, range, editing}) {
  const hint = (key, action) => theme.fg("accent", key) + theme.fg("muted", " " + action);
  const toggle = hint("F4", folded ? "展开" : "收起");
  const title = theme.fg("muted", " 子代理 " + (range || count));
  if (editing) return clip(title + "   " + toggle, width);
  const controls = focused
    ? [hint("上下键", "选择"), hint("Enter", "查看"), hint("Esc", "返回")]
    : [hint("下方向键", "选择")];
  const full = title + "   " + controls.join("   ") + "   " + toggle;
  if (visibleWidth(full) <= width) return full;
  const short = focused ? " ↑↓ 选择  Enter 查看  Esc 返回  " : " ↓ 选择  ";
  if (visibleWidth(title + short + toggle) <= width) return title + theme.fg("muted", short) + toggle;
  if (focused && visibleWidth(title) + 29 <= width)
    return split(title, hint("Enter", "查看") + "  " + hint("Esc", "返回") + "  " + toggle, width);
  if (focused && width >= 30) return split(title, hint("Esc", "返回") + "  " + toggle, width);
  return split(title, toggle, width);
}

const frames = workingFrames();
function compactTokens(value) {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
  if (value >= 1_000) return (value / 1_000).toFixed(1) + "k";
  return String(Math.max(0, Math.round(value)));
}

export function agentRow(entry, index, selected, theme, width, branch, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - entry.startedAt) / 1000)) + "s";
  const spent = compactTokens(entry.tokens);
  const window = entry.window === undefined ? undefined : compactTokens(entry.window);
  const usage = window ? "↓ " + window + " window · " + spent + " spent" : "↓ " + spent + " tokens";
  const brief = (window ? "↓ " + window + "  " : "") + "累计 " + spent;
  const metrics = [seconds + " · " + usage, seconds + " · " + brief]
    .find(text => visibleWidth(text) + 24 <= width) ?? (visibleWidth(brief) + 10 <= width ? brief : spent);
  const prefix = (branch ? "    " + branch : " ") + (selected ? theme.fg("accent", "● ") : "  ");
  const number = String(index).padStart(2) + ". ";
  const room = width - visibleWidth(prefix + number + metrics) - 2;
  const frame = entry.state === "running" && room >= 24
    ? frames[(Math.floor(now / 160) + index) % frames.length] + " " : "";
  const status = room >= 28 || (entry.state !== "running" && room >= 16)
    ? theme.fg("dim", " · " + agentStatus(entry.state)) : "";
  const title = agentLabel(entry.displayLabel) ?? agentLabel(entry.agent) ?? "子代理";
  const label = clip(title, room - visibleWidth(frame + status));
  const left = prefix + frame + theme.fg(selected ? "accent" : "toolTitle", number + label) + status;
  return split(left, theme.fg("dim", metrics), width);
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
  if (jobs.every(job => job.status === "complete" || (job.mode === "workflow" && job.status === "running"))) return "";
  const counts = new Map();
  for (const { status } of jobs) {
    const label = labels.get(status) ?? "状态未知";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return "后台任务  " + [...counts].map(([label, count]) => count + " 项" + label).join(" · ");
}
