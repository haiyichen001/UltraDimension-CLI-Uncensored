import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { clean, clip } from "./layout.ts";
import { agentViews, waitRenderer } from "./agents.ts";

const labels = new Map([
  ["read", "读取"], ["write", "写入"], ["edit", "编辑"], ["bash", "Bash"],
  ["ls", "目录"], ["find", "查找"], ["grep", "搜索"], ["powershell", "PowerShell"],
  ["web_search", "搜索网页"], ["web_open", "打开网页"], ["web_find", "页内查找"],
  ["web_research", "调研"], ["web_crawl", "抓取"], ["web_save", "导出"],
  ["docs_lookup", "查文档"], ["knowledge_lookup", "查知识库"],
]);

function line(text: string) {
  return { render: (width: number) => [clip(text, width)], invalidate() {} };
}

export function registerTools(pi: ExtensionAPI) {
  const agents = agentViews();
  pi.registerToolRenderer((name, next) => {
    if (name === "subagent") return agents.renderer;
    if (name === "bg_wait") return waitRenderer;
    const label = labels.get(name);
    const original = next();
    if (!label) return original;
    return {
      renderShell: "self",
      renderCall(args, theme, ctx) {
        if (ctx.expanded && original?.renderCall)
          return original.renderCall(args, theme, { ...ctx, lastComponent: undefined });
        const fields = args as Record<string, unknown> | undefined;
        const target = fields?.command ?? fields?.pattern ?? fields?.path ?? fields?.query ?? fields?.url ?? fields?.topic;
        const title = theme.fg(ctx.isError ? "error" : "muted", ctx.isError ? label + "失败" : label);
        const detail = typeof target === "string" ? theme.fg("dim", "  " + clean(target)) : "";
        const pending = ctx.isPartial && !ctx.isError ? theme.fg("dim", "…") : "";
        return line(" " + title + pending + detail);
      },
      renderResult(result, options, theme, ctx) {
        const image = result.content.some(part => part.type === "image");
        if ((options.expanded || image) && !options.isPartial && original?.renderResult)
          return original.renderResult(result, options, theme, { ...ctx, lastComponent: undefined });
        // Pi redraws the call with the result status and makes that row clickable.
        if (!options.expanded && !ctx.isError && !image) return { render: () => [], invalidate() {} };
        const output = result.content.map(part => part.type === "text" ? part.text : "[image]").join("\n");
        const text = stripVTControlCharacters(output) || (ctx.isError ? "执行失败" : "无输出");
        return new Text(theme.fg(ctx.isError ? "error" : "toolOutput", text), 1, 0);
      },
    };
  });
  return agents;
}
