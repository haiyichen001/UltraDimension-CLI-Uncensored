// Describe an offline header inspection without launching an external process.
import { resolve } from "node:path";

export type Tool = "objdump" | "readelf" | "otool" | "dumpbin";
export type Handoff = {
  schema: 1;
  tool: Tool;
  argv: string[];
  expects: "text" | "json";
  scope: "structure";
  degrade: string;
};

export const TOOLS: Record<Tool, { cmd: string; args: (p: string) => string[]; scope: Handoff["scope"]; note: string }> = {
  objdump: { cmd: "objdump", args: (p) => ["-f", p], scope: "structure", note: "头与架构" },
  readelf: { cmd: "readelf", args: (p) => ["-h", "-S", p], scope: "structure", note: "ELF 文件头与节表" },
  otool: { cmd: "otool", args: (p) => ["-h", p], scope: "structure", note: "Mach-O 头，Linux 上通常没有" },
  dumpbin: { cmd: "dumpbin", args: (p) => ["/HEADERS", p], scope: "structure", note: "MSVC 自带，PE 字段最全" },
};

export function buildRequest(tool: Tool, path: string, installed = false): Handoff {
  const t = TOOLS[tool];
  const req: Handoff = {
    schema: 1,
    tool,
    argv: [t.cmd, ...t.args(resolve(path))],
    expects: "text",
    scope: t.scope,
    degrade: "",
  };
  if (!installed) req.degrade = "未确认外部工具可用，外部检查未覆盖";
  return req;
}

/** 把外部文本输出收进统一字段；解析不了的行原样进 raw，不猜。 */
export function ingest(text: string, tool: Tool): { facts: { field: string; value: string }[]; raw: string[] } {
  const facts: { field: string; value: string }[] = [];
  const raw: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    if (tool === "readelf" && /^Entry point .*([0-9a-f]{4,})/i.test(l))
      facts.push({ field: "entry", value: l.match(/0x[0-9a-f]+/i)?.[0] ?? l });
    else if (/^Class:\s+(ELF\d+)/.test(l)) facts.push({ field: "class", value: l.split(":")[1]!.trim() });
    else if (/^Machine:\s+(.+)/.test(l)) facts.push({ field: "machine", value: l.split(":").slice(1).join(":").trim() });
    else if (/^\s*\[\s*\d+\]\s+(\S+)/.test(l)) facts.push({ field: "section", value: l.replace(/\s+/g, " ").trim() });
    else if (/^format:\s+(\S+)/.test(l)) facts.push({ field: "format", value: l.split(":")[1]!.trim() });
    else if (/^arch:\s+(\S+)/.test(l)) facts.push({ field: "arch", value: l.split(":")[1]!.trim() });
    else if (/^\s*\d+\s+0x[0-9a-f]+\s+/.test(l)) facts.push({ field: "symbol", value: l.replace(/\s+/g, " ").trim() });
    else raw.push(l);
  }
  return { facts, raw };
}

export const SCHEMA_DOC = "handoff.schema.json";
