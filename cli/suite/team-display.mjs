import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { clip, split, workingFrames } from "../../pi-ui/layout.ts";
import { answerText } from "../../pi-ui/reply.ts";
import { redact } from "../../pi-ui/presentation.ts";

export function agentLabel(value) {
  if (typeof value !== "string") return undefined;
  return redact(answerText(stripVTControlCharacters(value))).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim() || undefined;
}

const labels = new Map([
  ["failed", "失败"], ["rejected", "未通过"], ["partial", "未完成"], ["paused", "已暂停"],
  ["stopped", "已停止"], ["running", "执行中"], ["queued", "排队中"], ["pending", "等待中"], ["complete", "已完成"],
]);

export function agentStatus(status) {
  return labels.get(status) ?? "待确认";
}

// Leave room for the editor, footer, working indicator and recent conversation.
export function agentPageSize(rows) {
  return Math.max(1, (rows ?? 40) - 10);
}

// Keep the selectable workflow summary and the actual agent tree. Phases
// and projected step rows are a second rendering of the same work. Only
// strip them from the dock, leaving the inspector's source data intact.
export function agentRoster(entries) {
  return entries.map(entry => entry.workflowWrapper ? {
    ...entry,
    workflowRows: [],
    workflowChecklist: entry.workflowChecklist && { ...entry.workflowChecklist, phases: [] },
  } : entry);
}

// Count a workflow once. Its live children also appear as independent dock
// rows and the wrapper can outlive its last worker during settlement.
export function fleetProgress(entries) {
  let running = 0, queued = 0, failed = 0, active = false;
  const groups = new Set();
  for (const entry of entries) {
    if (!entry.workflowWrapper || !entry.workflowChecklist?.total) continue;
    active = true;
    groups.add(entry.key);
    const plan = entry.workflowChecklist;
    running += plan.running || 0;
    queued += plan.queued || 0;
    failed += plan.failed || 0;
  }
  for (const entry of entries) {
    if (entry.surface || entry.external || groups.has(entry.parentKey)) continue;
    active = true;
    if (entry.workflowWrapper) continue;
    if (entry.state === "running") running++;
    else if (entry.state === "queued" || entry.state === "pending") queued++;
  }
  if (!active) return "";
  return [running && running + " 项执行中", queued && queued + " 项排队中",
    failed && failed + " 项失败"].filter(Boolean).join(" · ") || "正在汇总";
}

export function workflowRow(entry, index, selected, theme, width) {
  const plan = entry.workflowChecklist;
  const title = theme.fg(selected ? "accent" : "toolTitle", (selected ? "  ● " : "    ") + index + ". 并行任务");
  const counts = plan ? ["已完成 " + plan.done + "/" + plan.total,
    plan.blocked && plan.blocked + " 项受阻", plan.paused && plan.paused + " 项暂停",
    plan.stopped && plan.stopped + " 项停止"].filter(Boolean).join(" · ") : agentStatus(entry.state);
  const time = Math.max(0, Math.round((Date.now() - entry.startedAt) / 1000)) + "s";
  return split(title + theme.fg("dim", " · " + counts), theme.fg("dim", time), width);
}

export function agentHeader(theme, width, count, {folded, focused, range, editing}) {
  const hint = (key, action) => theme.fg("accent", key) + theme.fg("muted", " " + action);
  const toggle = hint("F4", folded ? "展开" : "收起");
  const title = theme.fg("muted", " 子代理" + (range ? " 第 " + range + " 行" : count ? " " + count : ""));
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
  const idle = entry.activityState === "needs_attention";
  const frame = entry.state === "running" && !idle && room >= 24
    ? frames[(Math.floor(now / 160) + index) % frames.length] + " " : "";
  const status = room >= 28 || ((idle || entry.state !== "running") && room >= 16)
    ? theme.fg("dim", " · " + (idle ? "暂无进展" : agentStatus(entry.state))) : "";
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

// Live workflows have a dock. Their final receipts already report failures
// by child, so a second count of failed wrappers would be misleading.
export function backgroundSummary(jobs) {
  jobs = jobs.filter(job => job.mode !== "workflow" || !["complete","running","failed"].includes(job.status));
  if (jobs.every(job => job.status === "complete")) return "";
  const counts = new Map();
  for (const { status } of jobs) {
    const label = labels.get(status) ?? "状态未知";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return "后台任务  " + [...counts].map(([label, count]) => count + " 项" + label).join(" · ");
}
