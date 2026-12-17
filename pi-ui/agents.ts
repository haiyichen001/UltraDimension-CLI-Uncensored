import type { Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { clean, clip, keyLabel, split } from "./layout.ts";
import { answerText } from "./reply.ts";
import { detailHint, diagnostic, failureInfo, redact } from "./presentation.ts";

// Only consume display fields. In particular, sessionName may contain a fork's
// system prompt, and live tool arguments / partial text are not final answers.
type Task = { agent?: string; task?: string; label?: string; parallel?: Task[] };
type Call = Task & { action?: string; tasks?: Task[]; chain?: Task[]; async?: boolean };
type Activity = { toolCount?: number; status?: string; durationMs?: number };
type Result = Task & {
  workflowKey?: string; exitCode?: number; finalOutput?: string; error?: string;
  interrupted?: boolean; stopped?: boolean; detached?: boolean; success?: boolean;
  progress?: Activity; progressSummary?: Activity;
  acceptance?: { status?: string; childReportParseError?: string };
};
type Child = { childId: string; agent?: string; state?: string; activity?: Activity };
type Details = {
  asyncId?: string; results?: Result[];
  admission?: "rejected";
  workflowChildren?: { children?: Child[]; workflowState?: string };
  completions?: { success?: boolean; state?: string; results?: Result[] }[];
};
type Status = "排队中" | "执行中" | "已完成" | "已提交" | "已停止" | "失败" | "未通过" | "已暂停" | "未完成" | "未启动" | "超时" | "输出截断";
type Row = { agent: string; title: string; status: Status; activity?: Activity; output?: string; error?: string; unstarted?: number };
type Slot = { args: Call; rows?: Row[] };
type Binding = { group: Slot[]; slot: Slot };

const text = (s: unknown) => typeof s === "string" ? redact(answerText(stripVTControlCharacters(s))).trim() : "";
const list = <T>(items?: T[]) => Array.isArray(items) ? items.filter(item => item && typeof item === "object") : [];
const problem = (s: Status) => ["失败", "未通过", "已停止", "已暂停", "未完成", "未启动", "超时", "输出截断"].includes(s);

function status(result: Result | undefined, state: string | undefined, fallback: Status): Status {
  if (result?.interrupted || state === "paused") return "已暂停";
  if (result?.stopped || /^(aborted|cancelled|stopped|interrupted)$/.test(state ?? "")) return "已停止";
  if (result?.success === false || (result?.exitCode != null && result.exitCode !== 0) || state === "failed") {
    if (/^Subagent timed out after \d+ms\./i.test(result?.error ?? "")) return "超时";
    if (/^Response was truncated: the model reached its maximum output length\./i.test(result?.error ?? "")) return "输出截断";
    return "失败";
  }
  if (state === "blocked" || state === "rejected" || result?.acceptance?.status === "rejected") return "未通过";
  if (state === "partial" || result?.acceptance?.status === "partial") return "未完成";
  if (result?.detached) return "已提交";
  if (state === "queued" || state === "pending") return "排队中";
  if (state === "completed" || state === "complete") return "已完成";
  if (state === "running") return "执行中";
  return fallback;
}

function rowsFor(args: Call, details: Details | undefined, partial: boolean, failed: boolean, content: string): Row[] {
  const results = list(details?.results);
  const children = list(details?.workflowChildren?.children);
  // The workflow's child list can be sparse or arrive in completion order.
  const tasks = args.tasks ? list(args.tasks).map((task, i) => ({ task, key: "task-" + (i + 1) })) :
    list(args.chain).flatMap((step, i) => {
      const key = "step-" + (i + 1);
      return step.parallel ? list(step.parallel).map((task, j) => ({ task, key: key + "-" + (j + 1) })) : [{ task: step, key }];
    });
  // Old sessions only retained the thrown text. New versions distinguish
  // input rejection from failures after a child has actually started.
  const legacyLimit = /^(tasks|chain) input exceeds (\d+) bytes\.$/.exec(content);
  if (failed && !partial && !children.length && !results.length && failureInfo(content).rejected)
    return [{agent:"", title:"", status:"未启动", unstarted:tasks.length || 1, error:content}];
  if (failed && !partial && tasks.length && !children.length && !results.length && !details?.asyncId &&
      (details?.admission === "rejected" || legacyLimit)) {
    const error = legacyLimit ? "本批任务超过当时的 " + legacyLimit[2] + " 字节上限。\n" + content : content;
    return [{agent:"", title:"", status:"未启动", unstarted:tasks.length, error}];
  }
  const grouped = tasks.length || children.length || results.length > 1;
  const submitted = !partial && !failed && !!details?.asyncId && !results.length;
  const childByKey = new Map(children.map(child => [child.childId, child]));
  const resultByKey = new Map(results.map(result => [result.workflowKey, result]));
  const rows = Array.from({ length: Math.max(1, tasks.length, children.length, results.length) }, (_, i): Row => {
    const key = tasks[i]?.key ?? children[i]?.childId ?? results[i]?.workflowKey;
    const child = key ? childByKey.get(key) : undefined;
    const result = resultByKey.get(child?.childId ?? key) ?? (!results[i]?.workflowKey ? results[i] : undefined);
    const task = tasks[i]?.task ?? args;
    const fallback = submitted ? "已提交" : partial ? (grouped && !child && !result ? "排队中" : "执行中")
      : failed && !result ? "失败" : grouped && !result && !child ? "未完成" : "已完成";
    return {
      agent: clean(text(child?.agent || result?.agent || task.agent)) || "子代理",
      title: clean(text(task.label) || text(task.task).split(/[。！？\n]/)[0]),
      status: status(result, child?.state ?? result?.progress?.status, fallback),
      activity: result?.progressSummary ?? result?.progress ?? child?.activity,
      output: partial ? "" : text(result?.finalOutput),
      error: text(result?.error || result?.acceptance?.childReportParseError),
    };
  });
  // A workflow may fail outside a child, even when every recorded child passed.
  const workflow = status(undefined, details?.workflowChildren?.workflowState, "已完成");
  if (failed || problem(workflow)) {
    const error = rows.find(row => problem(row.status)) ?? rows[0];
    if (!problem(error.status)) error.status = failed ? "失败" : workflow;
    error.error ||= content;
  } else if (!partial && !results.length && !submitted && !children.length) {
    rows[0].output = content;
  }
  return rows;
}

function renderRows(rows: Row[], label: string, expanded: boolean, theme: Theme, width: number, shortcut: string, listVisible: boolean) {
  if (width < 1) return [];
  const muted = (s: string) => theme.fg("muted", s);
  const dim = (s: string) => theme.fg("dim", s);
  const tone = (s: Status) => theme.fg(problem(s) ? "error" : s === "执行中" ? "accent" : "muted", s);
  const many = rows.length > 1;
  const done = rows.filter(r => r.status === "已完成").length;
  const trouble = rows.filter(r => problem(r.status));
  const submitted = rows.every(r => r.status === "已提交");
  const roles = [...new Set(rows.map(r => r.agent))];
  const sharedRole = many && roles.length === 1 && roles[0] !== label && rows.every(r => r.title);
  const summary = submitted ? rows.length + " 项已提交" : done === rows.length ? rows.length + " 项已完成"
    : "已完成 " + done + "/" + rows.length;
  const header = " " + theme.fg("accent", label);
  const lines: string[] = [];
  const hint = !expanded && shortcut ? dim(keyLabel(shortcut) + " 详情") : "";
  const withHint = (s: string) => hint && visibleWidth(s) + visibleWidth(hint) + 3 <= width ?
    split(s, hint, width) : clip(s, width);
  if (rows.length === 1 && rows[0].unstarted) {
    const raw = rows[0].error || "";
    const failure = failureInfo(raw);
    if (!expanded && failure.rejected)
      return [withHint(header + "  " + theme.fg("warning", "未启动") + dim(" · " + failure.reason))];
    const limit = /^本批任务超过当时的 (\d+) 字节上限/.exec(raw);
    const reason = limit ? "本批超过 " + limit[1] + " 字节，请分批提交" :
      /超过 \d+ 字节/.test(raw) ? "内容过长，请分批提交" : "任务参数未通过检查";
    return [withHint(header + "  " + tone("未启动") + muted(" " + rows[0].unstarted + " 项")),
      ...wrap(expanded ? diagnostic(raw) || reason : reason, true)];
  }
  if (listVisible && !expanded && !trouble.length && !submitted && done < rows.length)
    return [clip(header + muted("  " + (many ? summary : rows[0].status)), width)];
  if (many) {
    const title = header + muted("  " + summary);
    if (!expanded && (submitted || done === rows.length)) {
      if (listVisible || rows.length > 4) return [withHint(title)];
      const names = rows.map(r => r.title || r.agent).join("、");
      const extra = [names, roles.join("、")].find(s => visibleWidth(title) + 5 + visibleWidth(s) + visibleWidth(hint) <= width);
      return [withHint(title + (extra ? dim("  " + extra) : ""))];
    }
    const alert = trouble.length ? theme.fg("error", "  " + trouble.length + " 项需处理") : "";
    lines.push(clip(title + alert + (sharedRole ? dim("  " + roles[0]) : ""), width));
  }
  const roleWidth = roles.reduce((size, role) => Math.min(16, Math.max(size, visibleWidth(role))), 0);
  const rank = (row: Row) => problem(row.status) ? 0 : row.status === "执行中" ? 1 : row.status === "排队中" ? 2 : 3;
  const visible = expanded || rows.length <= 4 ? rows : rows.toSorted((a, b) => rank(a) - rank(b)).slice(0, 4);
  for (const [i, row] of visible.entries()) {
    const prefix = many ? dim(i === visible.length - 1 ? "   └─ " : "   ├─ ") : header + "  ";
    const pad = many && width >= 58 ? Math.max(0, roleWidth - visibleWidth(row.agent)) : 0;
    const name = sharedRole || (row.agent === label && !many) ? "" : muted(row.agent + " ".repeat(pad + 2));
    const count = row.activity?.toolCount;
    const duration = row.activity?.durationMs;
    const tools = (count && width >= 58 ? dim("工具 " + count + "  ") : "") +
      (expanded && duration && width >= 58 ? dim((duration / 1000).toFixed(1) + "s  ") : "");
    const right = tools + tone(row.status);
    const left = prefix + name + dim(row.title);
    lines.push(split(left, right, width));
    if (expanded && row.title && visibleWidth(left) + visibleWidth(right) + 2 > width) {
      lines[lines.length - 1] = split(prefix + name, right, width);
      lines.push(...wrap(row.title));
    }
    if (row.error && (expanded || !many)) {
      if (expanded) lines.push(...wrap(diagnostic(row.error), true));
      else {
        const reason = row.status === "超时" || row.status === "输出截断" ? "" : failureInfo(row.error).reason;
        const info = right + (reason ? muted(" · " + reason) : "");
        lines[lines.length - 1] = withHint(clip(left, width - visibleWidth(info) - 2) + "  " + info);
      }
    }
    if (expanded && row.output) lines.push(...wrap(row.output));
  }
  if (rows.length > visible.length) lines.push(withHint(dim("   另有 " + (rows.length - visible.length) + " 项")));
  return lines;

  function wrap(value: string, error = false) {
    const pad = " ".repeat(Math.min(5, width - 1));
    const safe = value.split("\n").map(line => line.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")).join("\n");
    return wrapTextWithAnsi(safe, Math.max(2, width - pad.length)).map(line =>
      clip(pad + theme.fg(error ? "error" : "toolOutput", line), width));
  }
}

// Pi creates one component per call. Group adjacent delegations in one assistant
// message only. Once bound, the slots belong to Pi's own row state, not the session.
export function agentViews(listVisible: () => boolean) {
  const pending = new Map<string, Binding>();
  function track(content: readonly { type: string; id?: string; name?: string; arguments?: Call }[]) {
    let group: Slot[] = [];
    for (const call of content) {
      const args = call.arguments;
      if (call.type !== "toolCall" || call.name !== "subagent" || !call.id || !args?.agent || args.action) {
        group = [];
        continue;
      }
      const slot: Slot = { args };
      group.push(slot);
      pending.set(call.id, { group, slot });
    }
  }

  const renderer: ToolRenderers = {
    renderShell: "self",
    renderCall(args, theme, ctx) {
      const state = ctx.state as { binding?: Binding };
      const slot: Slot = { args: args ?? {} };
      const current = pending.get(ctx.toolCallId);
      if (current) pending.delete(ctx.toolCallId);
      const binding = state.binding = current ?? state.binding ?? { group: [slot], slot };
      binding.slot.args = slot.args;
      const { group } = binding;
      const label = slot.args.action ? "子代理 · " + clean(text(slot.args.action)) : slot.args.chain ? "任务链" : "子代理";
      return {
        invalidate() {},
        render(width) {
          if (group[0] !== binding.slot) return [];
          const rows = group.flatMap(item => item.rows ?? rowsFor(item.args, undefined, true, false, ""));
          return renderRows(rows, label, ctx.expanded, theme, width, ctx.keyText("app.tools.expand").split("/")[0], listVisible());
        },
      };
    },
    renderResult(result, options, _theme, ctx) {
      const { slot } = ctx.state.binding as Binding;
      const details = result.details as Details | undefined;
      const fallback = ctx.isError || (!options.isPartial && !details?.results?.length && !details?.asyncId);
      const content = fallback ? text(result.content.map(p => p.type === "text" ? p.text : "").join("\n")) : "";
      slot.rows = rowsFor(slot.args, details, options.isPartial, ctx.isError, content);
      return { render: () => [], invalidate() {} };
    },
  };
  return { renderer, track, reset: () => pending.clear() };
}

export const waitRenderer: ToolRenderers = {
  renderShell: "self",
  renderCall(_args, theme, ctx) {
    return { render: width => ctx.isPartial ? [clip(theme.fg("muted", " 等待后台任务…"), width)] : [], invalidate() {} };
  },
  renderResult(result, options, theme, ctx) {
    const completed = list((result.details as Details | undefined)?.completions);
    const errors = completed.filter(item => item.success === false || problem(status(undefined, item.state, "已完成")) ||
      list(item.results).some(result => problem(status(result, undefined, "已完成"))));
    const issue = ctx.isError || errors.length > 0;
    const raw = () => text(result.content.map(p => p.type === "text" ? p.text : "").join("\n"));
    const failure = ctx.isError && !errors.length ? failureInfo(raw()) : undefined;
    const label = failure ? (failure.rejected ? "未执行" : "等待失败") + (failure.reason ? " · " + failure.reason : "") :
      issue ? errors.length + " 项需处理" :
      completed.length ? completed.length + " 项已完成" : "等待结束";
    const hint = issue && !options.expanded ? detailHint(ctx.keyText?.("app.tools.expand")) : "";
    return {
      invalidate() {},
      render(width) {
        if (options.isPartial) return [];
        const title = " " + theme.fg(issue ? "warning" : "muted", "后台任务  " + label);
        const lines = [clip(title + (visibleWidth(title + hint) <= width ? theme.fg("dim", hint) : ""), width)];
        if (options.expanded && completed.length && completed.every(item => list(item.results).length)) {
          for (const [i, item] of completed.entries()) {
            for (const [j, result] of list(item.results).entries()) {
              const state = status(result, undefined, result.success ? "已完成" : "未完成");
              const index = completed.length > 1 ? (i + 1) + "." + (j + 1) : String(j + 1);
              const title = "   " + index + "  " + (clean(text(result.agent)) || "子代理");
              lines.push(split(theme.fg("muted", title), theme.fg(problem(state) ? "error" : "dim", state), width));
              if (result.error) lines.push(clip("     " + theme.fg("error", clean(diagnostic(text(result.error)))), width));
            }
          }
          if (!issue) return lines;
        }
        if (options.expanded) {
          const output = diagnostic(raw());
          for (const line of output.split("\n")) {
            lines.push(...wrapTextWithAnsi(theme.fg("dim", "   " + clean(line)), Math.max(2, width)).map(s => clip(s, width)));
          }
        }
        return lines;
      },
    };
  },
};
