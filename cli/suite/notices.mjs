import { Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { detailHint, diagnostic } from "../../pi-ui/presentation.ts";
import { answerText } from "../../pi-ui/reply.ts";

// An idle observation belongs in the live list. Do not enqueue a custom
// message that wakes the parent just to report a lack of activity.
export function isIdleNotice(details) {
  const event = details?.event;
  return details?.source === "async" && event?.type === "needs_attention" && event.reason === "idle";
}

function noticeStatus(message) {
  const data = message.details ?? message.data;
  switch (message.customType) {
    case "subagent_control_notice":
      if (isIdleNotice(data)) return;
      if (data?.event?.reason === "supervisor_request") return "需要答复";
      if (data?.event?.reason === "tool_open_threshold") return "工具仍在运行";
      return "需要检查进度";
    case "subagent_supervisor_request": return data?.reason === "progress_update" ? "进度已更新" : "需要答复";
    case "subagent_supervisor_reply": return "已答复";
    case "subagent-supervisor-unanswered": return "仍在等待答复";
    case "subagent-supervisor-blocked": return "等待答复，任务暂时无法继续";
    case "subagent_steering_notice": return data?.state === "recovered" ? "已恢复" : "补充要求尚未全部送达";
    case "subagent-workflow-result-write-failed": return "结果保存失败";
    case "subagent-auto-resume": return "自动恢复失败";
    case "subagent-wait-subscription": return "等待状态已更新";
    case "subagent-completion-unanswered":
    case "subagent-completion-unhandled": return "结果待确认";
    case "subagent_watchdog_warning": return data?.severity === "blocker" ? "任务受阻，需要检查" : "有一项风险待核对";
    case "subagent_watchdog_clarification": return "需要补充说明";
    default: return "有一条待查看的通知";
  }
}

function noticeDetails(message) {
  const data = message.data ?? message.details;
  if (message.customType === "subagent_watchdog_warning" && typeof data?.summary === "string") {
    const fields = [data.summary, data.evidence, data.recommendedAction, data.error];
    return diagnostic(answerText(fields.filter(v => typeof v === "string").join("\n")));
  }
  const parts = message.content;
  const raw = typeof parts === "string" ? parts :
    Array.isArray(parts) ? parts.map(p => p?.text).filter(Boolean).join("\n") :
      message.data?.message ?? message.data?.summary;
  return typeof raw === "string" ? diagnostic(answerText(raw.split("\n\nParent action:",1)[0])) : "";
}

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

export function noticeRenderer(pi, failureInDock = () => false) {
  const groups = new Map();
  let bindings = new WeakMap();
  for (const event of ["session_start","session_tree","session_shutdown"])
    pi.on(event, () => { groups.clear(); bindings = new WeakMap(); });
  return (message, options, theme) => {
    let binding = bindings.get(message);
    if (!binding) {
      const update = delivery(message);
      if (!update) return renderNotice(message, options, theme, () => {
        const text = noticeStatus(message);
        const warning = text && !["进度已更新","已答复","已恢复","等待状态已更新"].includes(text);
        return text && {text, warning};
      });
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
    return renderNotice(message, options, theme, () => {
      if (binding.group.latest !== binding) return;
      if (!binding.group.final && binding.id && failureInDock(binding.id) &&
          [...binding.group.states.values()].every(status => status === "失败")) return;
      return summary(binding.group);
    });
  };
}

function renderNotice(message, options, theme, collapsed) {
  const hint = detailHint(options.keyText?.("app.tools.expand"));
  let open = options.expanded, body;
  return {
    invalidate() { body?.invalidate(); },
    handleMouse(event) {
      if (event.type === "click" && event.button === "left") {
        open = !open;
        return {handled:true};
      }
    },
    render(width) {
      if (width < 1) return [];
      const status = collapsed();
      if (open) {
        body ??= new Text(theme.fg("muted", noticeDetails(message) || status?.text || "子代理记录"), 1, 0);
        return body.render(width);
      }
      if (!status) return [];
      const { text, warning } = status;
      const line = " 子代理  " + text;
      return [theme.fg(warning ? "warning" : "dim", truncateToWidth(line,width)) +
        (visibleWidth(line + hint) <= width ? theme.fg("dim", hint) : "")];
    },
  };
}
