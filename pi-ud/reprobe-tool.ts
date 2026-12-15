// re_probe 的扩展接线：内核在 reprobe.ts（零依赖、可单测），这里只做参数与读取。
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { probeFile } from "./probe.ts";
import { MAX_FILE, analyze, render, scopes, type Scope } from "./reprobe.ts";

const parameters = Type.Object(
  {
    path: Type.String({ minLength: 1, maxLength: 500, description: "本机文件路径，绝对路径或相对工作目录" }),
    scope: Type.Optional(
      Type.Union(scopes.map((s) => Type.Literal(s)) as [ReturnType<typeof Type.Literal>, ...ReturnType<typeof Type.Literal>[]], {
        description: "省略时读取文件头和块熵。overview 结构概览，sections 段表，symbols 符号与依赖，strings 字符串，full 全部",
      }),
    ),
    grep: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "只保留含该子串的字符串，用于定位接口、版本或路径" })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 400, description: "字符串条数，默认 60" })),
  },
  { additionalProperties: false },
);

export function registerReprobe(pi: ExtensionAPI) {
  if (process.argv.includes("--no-tools") || process.argv.includes("--ud-eval")) return "已禁用";
  pi.registerTool({
    name: "re_probe",
    label: "产物取证",
    description:
      "对本机二进制做字节级取证：容器、架构、端序、入口、段表、符号表、导入导出、熵和字符串。不联网、不执行样本、不写文件。",
    promptSnippet: "读 ELF/PE/Mach-O 的头部、段表、符号与熵",
    promptGuidelines: [
      "判断文件格式、架构、加壳或符号可用性时用 re_probe 取字节证据，再谈结论；文档转述不能替代产物证据。",
      "re_probe 只读本机文件，读取网页后的同一轮不能调用它，先取证后查资料。",
      "高熵与特征串命中只是候选，必须结合段偏移说明置信度；未命中特征串不等于未加壳。",
    ],
    parameters,
    async execute(_id, args, _signal, _update, ctx) {
      const path = isAbsolute(args.path) ? args.path : resolve(ctx.cwd, args.path);
      const stat = statSync(path);
      if (!stat.isFile()) throw Error(path + " 不是普通文件");
      if (!args.scope && !args.grep && args.limit === undefined) {
        const { text, size, format } = probeFile(path);
        return { content: [{ type: "text" as const, text }], details: { path, size, format } };
      }
      if (stat.size > MAX_FILE) throw Error("文件 " + stat.size + " 字节超过 " + MAX_FILE + " 上限，请改用分段读取");
      const bytes = readFileSync(path);
      const p = analyze(bytes, path, args.grep, args.limit);
      const scope = (args.scope ?? "strings") as Scope;
      const text = render(p, scope, args.limit);
      return {
        content: [{ type: "text" as const, text }],
        details: {
          path, size: p.size, format: p.format, arch: p.arch, bits: p.bits, endian: p.endian,
          facts: p.facts.length, sections: p.sections.length, guesses: p.guesses.length, strings: p.strings.length,
        },
      };
    },
  });
  return undefined;
}
