// re_patch 注册层：把逻辑层挂成 Pi 工具。逻辑与字节口径在 patch-tool.ts / patch-core.ts。
// 本文件依赖 Pi 运行时（typebox、ExtensionAPI），由 Pi 加载；单测走 patch-tool.ts。
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { patchCompare, patchWrite, type PatchArgs } from "./patch-tool.ts";

const MAX_OPS = 128;

const opSchema = Type.Object(
  {
    at: Type.Integer({ minimum: 0, description: "文件内字节偏移" }),
    bytes: Type.Optional(Type.String({ maxLength: 512, description: "十六进制串，偶数位，最长 256 字节" })),
    value: Type.Optional(Type.Integer({ description: "整字写入值，配合 width" })),
    width: Type.Optional(Type.Union([Type.Literal(1), Type.Literal(2), Type.Literal(4), Type.Literal(8)])),
    le: Type.Optional(Type.Boolean({ description: "整字写入字节序，默认小端" })),
    or: Type.Optional(Type.Integer({ description: "按位或，打开标志位" })),
    andnot: Type.Optional(Type.Integer({ description: "按位与非，关闭标志位" })),
  },
  { additionalProperties: false },
);

const parameters = Type.Object(
  {
    path: Type.String({ minLength: 1, maxLength: 500, description: "工作目录内样本路径" }),
    ops: Type.Optional(Type.Array(opSchema, { maxItems: MAX_OPS, description: "改写清单，留空即只复解析" })),
    out: Type.Optional(Type.String({ maxLength: 300, description: "输出文件名，默认同名加 .patched" })),
    repair: Type.Optional(Type.Boolean({ description: "改写后回算派生字段，默认开" })),
    compare: Type.Optional(Type.String({ maxLength: 500, description: "第二个样本，反推最小补丁脚本，不写盘" })),
  },
  { additionalProperties: false },
);

export function registerPatch(pi: ExtensionAPI) {
  if (process.argv.includes("--no-tools") || process.argv.includes("--ud-eval")) return "已禁用";
  pi.registerTool({
    name: "re_patch",
    label: "二进制改写与校验修复",
    description:
      "离线改写本机样本的头部与数据字节，按格式回算 PE CheckSum、DEX Adler32 与 SHA-1、ZIP 条目 CRC32，改写后立即复解析；结构破损不落盘。不执行样本、不覆盖输入、不联网。",
    promptSnippet: "改写二进制并保持可解析，或反推两文件的最小补丁",
    promptGuidelines: [
      "逆向改写用 re_patch：先给偏移与字节，只写工作目录内的新文件，返回逐条 offset 前→后 与复解析结论；未通过复解析时不落盘。",
      "加固位（PE DllCharacteristics、ELF 程序头权限、DEX checksum）用 or/andnot 或整字写入，改完必须看复解析结论。",
      "要看两个版本差异用 compare，它只输出补丁脚本不写盘；本工具不做反汇编，指令级分析交给外部分析器。",
    ],
    parameters,
    async execute(_id, args, _signal, _update, ctx) {
      const a = args as PatchArgs;
      if (a.compare && a.ops?.length) throw Error("compare 只读，不能同时指定 ops");
      const root = ctx.cwd;
      const result = a.compare ? patchCompare(a.path, a.compare, root) : patchWrite(a, root);
      if (result.failed) throw Error(result.text);
      return { content: [{ type: "text" as const, text: result.text }], details: result.details };
    },
  });
  return undefined;
}
