import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { clean, clip, keyLabel } from "./layout.ts";
import { agentViews, waitRenderer } from "./agents.ts";

const labels = new Map([
  ["read", "读取"], ["write", "写入"], ["edit", "编辑"], ["bash", "Bash"],
  ["ls", "目录"], ["find", "查找"], ["grep", "搜索"], ["powershell", "PowerShell"],
  ["web_search", "检索资料"], ["web_open", "查阅原文"], ["web_find", "页内查找"],
  ["web_research", "调研"], ["web_crawl", "批量查阅"], ["web_save", "导出"],
  ["docs_lookup", "查文档"], ["knowledge_lookup", "查知识库"],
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
type Command = { pending: boolean; expanded: boolean; error?: string };
type Batch = { rows: Command[]; row: Command };

function commandError(output: string) {
  if (/^ValueError: (?:max|min)\(\) (?:iterable argument is empty|arg is an empty sequence)/m.test(output))
    return "没有可计算的数据";
  if (/^(?:PermissionError|.*: Permission denied)\b/m.test(output)) return "权限不足";
  if (/^(?:FileNotFoundError|.*: No such file or directory)\b/m.test(output)) return "找不到文件";
  if (/^SyntaxError:/m.test(output)) return "脚本语法错误";
  if (/^(?:AssertionError|.*ERR_ASSERTION)\b/m.test(output)) return "断言未通过";
  if (/^Command timed out\b/im.test(output)) return "执行超时";
  const code = /^Command exited with code (\d+)/m.exec(output)?.[1];
  return code ? "退出码 " + code : "";
}

export function registerTools(pi: ExtensionAPI, listVisible = () => false) {
  const agents = agentViews(listVisible);
  const reads = new Map<string, ReadGroup>();
  const commands = new Map<string, Batch>();
  let batch: Command[] = [];
  const boundary = () => { batch = []; };
  function track(content: Parameters<typeof agents.track>[0]) {
    agents.track(content);
    let rows: ReadRow[] = [];
    for (const part of content) {
      if (part.type === "toolCall" && part.id && (part.name === "bash" || part.name === "powershell")) {
        const row = { pending:true, expanded:false };
        batch.push(row);
        commands.set(part.id, {rows:batch, row});
      } else if (part.type !== "thinking") boundary();
      if (part.type !== "toolCall" || part.name !== "read" || !part.id) {
        rows = [];
        continue;
      }
      const row: ReadRow = { path: "", pending: true, separate: false };
      rows.push(row);
      reads.set(part.id, { rows, row });
    }
  }
  pi.registerToolRenderer((name, next) => {
    if (name === "subagent") return agents.renderer;
    if (name === "bg_wait") return waitRenderer;
    const action = planActions.get(name);
    const label = action ?? labels.get(name);
    const original = next();
    if (!label) return original;
    return {
      renderShell: "self",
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
              const count = running ? "正在执行命令" : "已执行 " + rows.length + " 条命令";
              const reason = failed.length === 1 && failed[0].error ? "（" + failed[0].error + "）" : "";
              const alert = failed.length ? " · " + failed.length + " 条失败" : "";
              const hint = key ? "  " + key + " 详情" : "";
              const text = " " + count + alert;
              const detail = visibleWidth(text + reason) <= width ? reason : "";
              return [clip(theme.fg("dim", " " + count) + theme.fg("warning", alert + detail) +
                (visibleWidth(text + detail + hint) <= width ? theme.fg("dim", hint) : ""), width)];
            }};
          }
        }
        if (action && !ctx.expanded) {
          const forced = name === "task_complete" && fields?.force_with_reason;
          if (!ctx.isError && !forced) return hidden;
          const key = keyLabel(ctx.keyText("app.tools.expand").split("/")[0]);
          const status = ctx.isError ? theme.fg("error", action + "失败") : theme.fg("warning", "强制结束任务");
          return line(" " + status + (key ? theme.fg("dim", "  " + key + " 详情") : ""));
        }
        const target = name === "task_plan" ? fields?.title :
          fields?.command ?? fields?.pattern ?? fields?.path ?? fields?.query ?? fields?.url ?? fields?.topic;
        const path = typeof target === "string" ? clean(target) : "";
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
        if (ctx.expanded && original?.renderCall)
          return original.renderCall(args, theme, { ...ctx, lastComponent: undefined });
        const title = theme.fg(ctx.isError ? "error" : "muted", ctx.isError ? label + "失败" : label);
        const internalPage = !ctx.expanded && name.startsWith("web_") && target === fields?.url && /^W\d+(?:\.\d+)?$/i.test(path);
        const detail = path && !internalPage ? theme.fg("dim", "  " + path) : "";
        const pending = ctx.isPartial && !ctx.isError ? theme.fg("dim", "…") : "";
        const single = line(" " + title + pending + detail);
        if (!group || group.rows.length < 2) return single;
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
            const summary = paths.length === active.length ? paths.length + " 个文件" : active.length + " 次读取";
            const names = paths.slice(0, 3).join("、") + (paths.length > 3 ? " 等" : "");
            const action = active.some(item => item.pending) ? "读取中" : "已读取";
            return [clip(" " + theme.fg("muted", paths.length === active.length ? action + " " + summary : summary) +
              theme.fg("dim", "  " + names), width)];
          },
        };
      },
      renderResult(result, options, theme, ctx) {
        const image = result.content.some(part => part.type === "image");
        const command = ctx.state?.command as Batch | undefined;
        if (command && !options.expanded && !image) {
          if (ctx.isError) command.row.error = commandError(result.content.map(part =>
            part.type === "text" ? stripVTControlCharacters(part.text) : "").join("\n"));
          return hidden;
        }
        const group = ctx.state?.readGroup as ReadGroup | undefined;
        if (group) group.row.image = image;
        if ((options.expanded || image) && !options.isPartial && original?.renderResult)
          return original.renderResult(result, options, theme, { ...ctx, lastComponent: undefined });
        // Pi redraws the call with the result status and makes that row clickable.
        if (!options.expanded && (!ctx.isError || action) && !image) return hidden;
        const output = result.content.map(part => part.type === "text" ? part.text : "[image]").join("\n");
        const text = stripVTControlCharacters(output) || (ctx.isError ? "执行失败" : "无输出");
        if (name === "task_plan" && !options.expanded && ctx.isError && text.includes("Plan validation failed")) {
          const steps = new Set([...text.matchAll(/Plan step (\d+) failed [^\n]*multiple independent/g)].map(m => m[1]));
          const reason = steps.size ? "第 " + [...steps].join("、") + " 步需要拆分" : "计划未通过检查";
          const key = keyLabel(ctx.keyText("app.tools.expand").split("/")[0]);
          return line(" " + theme.fg("muted", reason) + (key ? theme.fg("dim", "  " + key + " 详情") : ""));
        }
        return new Text(theme.fg(ctx.isError ? "error" : "toolOutput", text), 1, 0);
      },
    };
  });
  return { track, boundary, reset() { boundary(); commands.clear(); reads.clear(); agents.reset(); } };
}
