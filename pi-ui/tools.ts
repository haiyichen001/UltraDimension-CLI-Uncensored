import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { clean, clip } from "./layout.ts";

const labels = new Map([
  ["read", "Read"], ["write", "Write"], ["edit", "Edit"], ["bash", "Bash"],
  ["ls", "List"], ["find", "Find"], ["grep", "Grep"], ["powershell", "PowerShell"],
  ["web_search", "Search"], ["web_open", "Open"], ["web_find", "Find"],
  ["web_research", "Research"], ["web_crawl", "Crawl"], ["web_save", "Export"],
  ["docs_lookup", "Docs"], ["knowledge_lookup", "Knowledge"],
]);

function line(text: string) {
  return { render: (width: number) => [clip(text, width)], invalidate() {} };
}

export function registerTools(pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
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
        const title = theme.fg(ctx.isError ? "error" : "toolTitle", " ● " + label);
        return line(title + (typeof target === "string" ? "  " + clean(target) : ""));
      },
      renderResult(result, options, theme, ctx) {
        const image = result.content.some(part => part.type === "image");
        if ((options.expanded || image) && !options.isPartial && original?.renderResult)
          return original.renderResult(result, options, theme, { ...ctx, lastComponent: undefined });
        const output = result.content.map(part => part.type === "text" ? part.text : "[image]").join("\n");
        // The original renderer handles rich diffs, links and images when expanded.
        if (options.expanded || ctx.isError) {
          const text = stripVTControlCharacters(output) || (ctx.isError ? "执行失败" : "无输出");
          return new Text(theme.fg(ctx.isError ? "error" : "toolOutput", text), 1, 0);
        }
        const hint = ctx.keyText("app.tools.expand");
        const elapsed = ctx.durationMs === undefined ? "" : "  " + (ctx.durationMs / 1000).toFixed(1) + "s";
        const preview = options.isPartial ? "执行中…" : name === "read" && !image
          ? "读取完成"
          : clean(output.slice(0, 512).split("\n", 1)[0]) || "完成";
        return line(theme.fg("dim", "   ⎿ " + (hint ? hint + "  " : "")) +
          theme.fg("toolOutput", preview) + theme.fg("dim", elapsed));
      },
    };
  });
}
