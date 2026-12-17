import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const labels = new Map([
  ["completed","已完成"], ["complete","已完成"], ["failed","失败"],
  ["paused","暂停"], ["stopped","停止"], ["running","执行中"],
]);

function outcome(value, error) {
  if (value === "failed" && /^(?:Subagent )?(?:timed out|timeout)\b/i.test(error || "")) return "超时";
  return labels.get(value) || "待核对";
}

// Only trust host metadata and the fixed header of a legacy child notice.
// Task output and paths never become a headline or a grouping key.
function delivery(message) {
  const data = message.details;
  const text = typeof message.content === "string" ? message.content : "";
  if (message.customType === "subagent-incremental-child-notify") {
    const header = /^Workflow child (completed|failed|paused|stopped)(?: \(needs attention\))?: \*\*([^\r\n]+?)\*\*\r?\nWorkflow run: ([^\r\n]+)/.exec(text);
    const key = data?.childKey || header?.[2];
    const error = /^Error: ([^\r\n]+)/m.exec(text)?.[1];
    return {id:data?.workflowRunId || header?.[3], items:[[key, outcome(data?.outcome || header?.[1], error)]]};
  }
  if (message.customType !== "subagent-notify") return;
  const runs = data?.runs;
  if (!Array.isArray(runs) || !runs.length) {
    const status = /^(?:Background task|Detached foreground task) (completed|failed|paused|stopped): /.exec(text)?.[1];
    return {items:[[0, outcome(status)]]};
  }
  const run = runs.length === 1 ? runs[0] : undefined;
  if (run?.workflowRunId) {
    const children = Array.isArray(run.childRuns) ? run.childRuns : [];
    return {id:run.workflowRunId, final:outcome(run.status),
      items:children.filter(c => c?.workflowKey && c.status).map(c => [c.workflowKey, outcome(c.status)])};
  }
  return {items:runs.map((run,i) => [i, outcome(run?.status)])};
}

function summary(group) {
  const counts = new Map();
  for (const status of group.states.values()) counts.set(status, (counts.get(status) || 0) + 1);
  const warnings = [...counts.keys()].some(status => status !== "已完成");
  const parts = [...counts].map(([status,n]) => n + " 项" + status);
  // A batch can fail during settlement even if every worker succeeded.
  if (group.final && (!parts.length || (!warnings && group.final !== "已完成")))
    parts.push("整组" + group.final);
  return {text:parts.join(" · "), warning:warnings || (group.final && group.final !== "已完成")};
}

export function noticeRenderer(pi, original, failureInDock = () => false) {
  const groups = new Map();
  let bindings = new WeakMap();
  for (const event of ["session_start","session_tree","session_shutdown"])
    pi.on(event, () => { groups.clear(); bindings = new WeakMap(); });
  return (message, options, theme) => {
    let binding = bindings.get(message);
    if (!binding) {
      const update = delivery(message);
      if (!update) return original(message, options, theme);
      const group = groups.get(update.id) ?? {states:new Map()};
      for (const [key,status] of update.items) {
        if (status === "失败" && group.states.get(key) === "超时") continue;
        group.states.set(key,status);
      }
      if (update.final) group.final = update.final;
      if (update.id) {
        groups.set(update.id,group);
        if (groups.size > 64) groups.delete(groups.keys().next().value);
      }
      binding = {group, id:update.id};
      group.latest = binding;
      bindings.set(message, binding);
    }
    // Pi recreates renderers on resize, theme changes and Ctrl+O. Reading a
    // historical message again must not increment a counter or move the row.
    if (options.expanded) return original(message, options, theme);
    const shortcut = options.keyText?.("app.tools.expand")?.split("/")[0];
    const hint = shortcut ? "  " + shortcut.split("+").map(k => k[0]?.toUpperCase()+k.slice(1)).join("+") + " 详情" : "";
    return {invalidate() {}, render(width) {
      if (binding.group.latest !== binding || width < 1) return [];
      if (!binding.group.final && binding.id && failureInDock(binding.id) &&
          [...binding.group.states.values()].every(status => status === "失败")) return [];
      const { text, warning } = summary(binding.group);
      const line = " 子代理  " + text;
      return [theme.fg(warning ? "warning" : "dim", truncateToWidth(line,width)) +
        (visibleWidth(line + hint) <= width ? theme.fg("dim", hint) : "")];
    }};
  };
}
