import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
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

export function registerTools(pi: ExtensionAPI, listVisible = () => false) {
  const agents = agentViews(listVisible);
  const reads = new Map<string, ReadGroup>();
  function track(content: Parameters<typeof agents.track>[0]) {
    agents.track(content);
    let rows: ReadRow[] = [];
    for (const part of content) {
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
  return { track, reset() { reads.clear(); agents.reset(); } };
}
