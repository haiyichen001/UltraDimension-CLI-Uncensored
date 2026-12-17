import type { ExtensionAPI, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Text, visibleWidth, type Component } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { basename, isAbsolute, relative } from "node:path";
import { clean, clip, keyLabel } from "./layout.ts";
import { agentViews, waitRenderer } from "./agents.ts";
import { detailHint, diagnostic, failureInfo, redact } from "./presentation.ts";
import { answerText } from "./reply.ts";

const labels = new Map([
  ["read", "读取"], ["write", "写入"], ["edit", "编辑"], ["bash", "Bash"],
  ["ls", "目录"], ["find", "查找"], ["grep", "搜索"], ["powershell", "PowerShell"],
  ["web_search", "检索资料"], ["web_open", "查阅原文"], ["web_find", "页内查找"],
  ["web_research", "调研"], ["web_crawl", "批量查阅"], ["web_save", "导出"],
  ["docs_lookup", "查文档"], ["knowledge_lookup", "查知识库"],
  ["ud_history", "查询历史"], ["ud_memory", "项目记忆"], ["search_batch", "批量搜索"],
  ["subagent_supervisor", "子代理答复"],
  ["task_plan", "任务计划"],
]);

// Progress is already on the timer. Only these built-in bookkeeping calls
// fold away entirely. Other extensions can register their own task_* tools.
const planActions = new Map([
  ["task_next", "查看下一步"], ["task_focus", "查看当前步骤"], ["task_resume", "恢复计划"],
  ["task_checkpoint", "保存进度"], ["task_granularity_check", "检查步骤"], ["task_decompose", "拆分步骤"],
  ["task_list", "查看计划"], ["task_update", "更新进度"], ["task_evidence", "记录验收结果"],
  ["task_decision", "记录决定"], ["task_complete", "完成任务"],
]);

const hidden = { render: () => [], invalidate() {} };

function line(text: string) {
  return { render: (width: number) => [clip(text, width)], invalidate() {} };
}

type ReadRow = { path: string; pending: boolean; separate: boolean; image?: boolean };
type ReadGroup = { rows: ReadRow[]; row: ReadRow };
type Command = { pending: boolean; expanded: boolean; error?: string; rejected?: boolean };
type Batch = { rows: Command[]; row: Command };

function targetName(name: string, fields: Record<string, unknown> | undefined, cwd?: string) {
  if (!labels.has(name)) return "";
  const target = name === "task_plan" ? fields?.title :
    fields?.path ?? fields?.pattern ?? fields?.query ?? fields?.url ?? fields?.topic;
  if (typeof target !== "string") return "";
  const value = clean(redact(answerText(target)));
  if (target === fields?.url) {
    if (/^W\d+(?:\.\d+)?$/i.test(value)) return "";
    try { return new URL(value).hostname; } catch { return ""; }
  }
  if (target !== fields?.path || !isAbsolute(value)) return value;
  const local = cwd && relative(cwd, value);
  return local && !local.startsWith("..") && !isAbsolute(local) ? local : basename(value);
}

// Pi otherwise falls back to dumping raw arguments or output when a renderer
// throws. Protect both construction and lazy drawing, including plugin views.
function safeView(create: () => Component | undefined, fallback: Component): Component {
  try {
    const view = create();
    if (!view || typeof view.render !== "function") return fallback;
    return {
      invalidate() {
        try { view.invalidate(); } catch { /* A plugin cannot invalidate the entire transcript. */ }
      },
      handleMouse: view.handleMouse?.bind(view),
      render(width) {
        try {
          return view.render(width).map(s => {
            const plain = stripVTControlCharacters(s);
            const masked = redact(plain);
            return plain === masked ? s : clip(masked, width);
          });
        } catch { return fallback.render(width); }
      },
    };
  } catch { return fallback; }
}

function guarded(view: ToolRenderers): ToolRenderers {
  return {
    renderShell: "self",
    renderCall(args, theme, ctx) {
      return safeView(() => view.renderCall?.(args, theme, ctx), line(" 工具调用 · 无法显示详情"));
    },
    renderResult(result, opts, theme, ctx) {
      return safeView(() => view.renderResult?.(result, opts, theme, ctx),
        line(ctx.isError ? " 操作失败 · 无法显示详情" : " 无法显示工具结果"));
    },
  };
}

export function registerTools(pi: ExtensionAPI, listVisible = () => false) {
  const agents = agentViews(listVisible);
  const reads = new Map<string, ReadGroup>();
  const commands = new Map<string, Batch>();
  let batch: Command[] = [];
  let rows: ReadRow[] = [];
  let lastPath: string | undefined;
  const boundary = () => { batch = []; rows = []; lastPath = undefined; };
  function track(content: Parameters<typeof agents.track>[0]) {
    agents.track(content);
    let continuing = true;
    for (const part of content) {
      if (part.type === "toolCall" && part.id && (part.name === "bash" || part.name === "powershell")) {
        const row = { pending:true, expanded:false };
        batch.push(row);
        commands.set(part.id, {rows:batch, row});
      } else if (part.type !== "thinking") batch = [];
      if (part.type === "thinking") continue;
      if (part.type !== "toolCall" || part.name !== "read" || !part.id) {
        rows = [];
        lastPath = undefined;
        continue;
      }
      const path = (part.arguments as {path?: string} | undefined)?.path;
      if (continuing && (!path || path !== lastPath)) rows = [];
      continuing = false;
      lastPath = path;
      const row: ReadRow = { path: "", pending: true, separate: false };
      rows.push(row);
      reads.set(part.id, { rows, row });
    }
  }
  pi.registerToolRenderer((name, next) => {
    if (name === "subagent") return guarded(agents.renderer);
    if (name === "bg_wait") return guarded(waitRenderer);
    const action = planActions.get(name);
    const label = action ?? labels.get(name) ?? "扩展工具";
    let original: ToolRenderers | undefined;
    try { original = next(); } catch { /* keep the UD renderer */ }
    return guarded({
      renderCall(args, theme, ctx) {
        const fields = args as Record<string, unknown> | undefined;
        if (name === "bash" || name === "powershell") {
          const state = ctx.state as { command?: Batch };
          const row: Command = {pending:true, expanded:false};
          const item = state.command = commands.get(ctx.toolCallId) ?? state.command ?? {rows:[row],row};
          commands.delete(ctx.toolCallId);
          item.row.pending = ctx.isPartial;
          item.row.expanded = ctx.expanded;
          item.row.error = ctx.isError ? item.row.error ?? "" : undefined;
          if (!ctx.expanded) {
            const key = keyLabel(ctx.keyText("app.tools.expand").split("/")[0]);
            return {invalidate() {}, render(width) {
              if (item.rows.at(-1) !== item.row && !item.rows.at(-1)?.expanded) return [];
              const rows = item.rows.filter(r => !r.expanded);
              if (rows.at(-1) !== item.row) return [];
              const failed = rows.filter(r => r.error !== undefined);
              const running = rows.some(r => r.pending);
              const rejected = failed.filter(r => r.rejected).length;
              const count = running ? "正在执行命令" : rejected ? rows.length + " 条命令" : "已执行 " + rows.length + " 条命令";
              const reason = failed.length === 1 && failed[0].error ? "（" + failed[0].error + "）" : "";
              const alert = (rejected ? " · " + rejected + " 条未执行" : "") +
                (failed.length > rejected ? " · " + (failed.length-rejected) + " 条失败" : "");
              const hint = key ? "  " + key + " 详情" : "";
              const text = " " + count + alert;
              const detail = visibleWidth(text + reason) <= width ? reason : "";
              return [clip(theme.fg("dim", " " + count) + theme.fg("warning", alert + detail) +
                (visibleWidth(text + detail + hint) <= width ? theme.fg("dim", hint) : ""), width)];
            }};
          }
        }
        if (action && !ctx.expanded && !ctx.isError) {
          const forced = name === "task_complete" && fields?.force_with_reason;
          if (!forced) return hidden;
          const hint = detailHint(ctx.keyText("app.tools.expand"));
          return line(" " + theme.fg("warning", "强制结束任务") + theme.fg("dim", hint));
        }
        const path = targetName(name, fields, ctx.cwd);
        let group: ReadGroup | undefined;
        if (name === "read" && ctx.state) {
          group = reads.get(ctx.toolCallId) ?? ctx.state.readGroup as ReadGroup | undefined;
          if (group) {
            reads.delete(ctx.toolCallId);
            ctx.state.readGroup = group;
            group.row.path = path;
            group.row.pending = ctx.isPartial;
            group.row.separate = ctx.expanded || ctx.isError || !path;
          }
        }
        if (ctx.isError) return hidden;
        if (ctx.expanded) {
          if (original?.renderCall) return original.renderCall(args, theme, { ...ctx, lastComponent: undefined });
          return new Text(theme.fg("muted", label + "  " + diagnostic(JSON.stringify(args ?? {}))), 1, 0);
        }
        const title = theme.fg("muted", label);
        const detail = path ? theme.fg("dim", "  " + path) : "";
        const pending = ctx.isPartial && !ctx.isError ? theme.fg("dim", "…") : "";
        const single = line(" " + title + pending + detail);
        if (!group) return single;
        // Pi draws siblings independently. Re-evaluate the leader if a result
        // needs its own row (error, image, or a click on just that call).
        const { rows, row } = group;
        return {
          invalidate() {},
          render(width) {
            if (row.separate || row.image) return single.render(width);
            const first = rows.find(item => !item.separate && !item.image);
            if (first !== row) return [];
            const active = rows.filter(item => !item.separate && !item.image);
            if (active.length === 1) return single.render(width);
            const paths = [...new Set(active.map(item => item.path).filter(Boolean))];
            const summary = paths.length === 1 ? paths[0] + " · " + active.length + " 次" :
              paths.length === active.length ? paths.length + " 个文件" : active.length + " 次读取";
            const names = paths.slice(0, 3).join("、") + (paths.length > 3 ? " 等" : "");
            const action = active.some(item => item.pending) ? "读取中" : "已读取";
            return [clip(" " + theme.fg("muted", paths.length === 1 || paths.length === active.length ? action + " " + summary : summary) +
              (paths.length === 1 ? "" : theme.fg("dim", "  " + names)), width)];
          },
        };
      },
      renderResult(result, options, theme, ctx) {
        const image = result.content.some(part => part.type === "image");
        const command = ctx.state?.command as Batch | undefined;
        const output = () => result.content.map(part => part.type === "text" ? part.text : "[图片]").join("\n");
        if (command && !options.expanded && (!image || ctx.isError)) {
          if (ctx.isError) {
            const info = failureInfo(output());
            command.row.error = info.reason;
            command.row.rejected = info.rejected;
          }
          return hidden;
        }
        const group = ctx.state?.readGroup as ReadGroup | undefined;
        if (group) group.row.image = image;
        if (ctx.isError) {
          const raw = output();
          const {rejected, reason} = failureInfo(raw);
          const args = ctx.args as Record<string, unknown> | undefined;
          const target = targetName(name, args, ctx.cwd);
          const status = label + (rejected ? "未执行" : "失败");
          const hint = detailHint(ctx.keyText?.("app.tools.expand"));
          if (options.expanded) {
            const details = diagnostic(answerText(raw)) || "没有更多信息";
            const commandText = command && !rejected && typeof args?.command === "string"
              ? diagnostic(args.command) + "\n" : "";
            return new Text(theme.fg("warning", status) + "\n" +
              theme.fg("toolOutput", commandText + details), 1, 0);
          }
          return { invalidate() {}, render(width) {
            const alert = " " + status + (reason ? " · " + reason : "");
            const extra = target && visibleWidth(alert + hint + target) + 3 <= width ? "  " + target : "";
            const main = " " + theme.fg("warning", status) + theme.fg("dim", extra + (reason ? " · " + reason : ""));
            return [clip(main + (visibleWidth(main + hint) <= width ? theme.fg("dim", hint) : ""), width)];
          }};
        }
        // Pi draws image blocks separately. Never let an attached image
        // opt the rest of a tool's output into the expanded renderer.
        if (!options.expanded) return image ? line(theme.fg("dim", " [图片]")) : hidden;
        if (!options.isPartial && original?.renderResult)
          return original.renderResult(result, options, theme, { ...ctx, lastComponent: undefined });
        return new Text(theme.fg("toolOutput", diagnostic(answerText(output())) || "无输出"), 1, 0);
      },
    });
  });
  return { track, boundary, reset() { boundary(); commands.clear(); reads.clear(); agents.reset(); } };
}
