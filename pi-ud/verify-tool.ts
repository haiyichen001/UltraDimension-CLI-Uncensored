// re_verify 的扩展接线：判定在 invariants.ts，这里只做参数解析与只读快照。
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { load } from "./patch-io.ts";
import { checkInvariants, parseSpans, render, snapshot } from "./invariants.ts";

const parameters = Type.Object(
  {
    before: Type.String({ minLength: 1, maxLength: 500, description: "改写前的本机文件路径" }),
    after: Type.String({ minLength: 1, maxLength: 500, description: "待核对的本机文件路径" }),
    patched: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 400,
        description: "本次声明改过的段，offset:len 逗号分隔，0x 前缀按十六进制，例如 0x3c:4,1024:2；省略则按全文件比对",
      }),
    ),
  },
  { additionalProperties: false },
);

export function registerVerify(pi: ExtensionAPI) {
  if (process.argv.includes("--no-tools") || process.argv.includes("--ud-eval")) return "已禁用";
  pi.registerTool({
    name: "re_verify",
    label: "核对文件差异",
    description:
      "对改写前后的本机文件做不变量校验：容器格式是否稳定、尺寸变化是否可解释、实际改动是否溢出声明范围、补丁段是否落在文件内。只读，不写盘、不执行样本。",
    promptSnippet: "校验改完还能不能解析、有没有改到别处",
    promptGuidelines: [
      "re_patch 写完必须用 re_verify 自证；未通过就不要声称产物可用。",
      "pass 只表示结构与偏移自洽，不表示程序能运行，运行验证需要执行环境，另说。",
      "patched 省略时任何字节差异都算未声明改动，用于严格比对。",
    ],
    parameters,
    async execute(_id, args, _signal, _update, ctx) {
      const spans = parseSpans(args.patched);
      const bPath = args.before, aPath = args.after;
      const before = snapshot(bPath, load(bPath, ctx.cwd));
      const after = snapshot(aPath, load(aPath, ctx.cwd));
      const r = checkInvariants(before, after, spans);
      return {
        isError: !r.ok,
        content: [{ type: "text" as const, text: render(r) }],
        details: {
          before: bPath, after: aPath, ok: r.ok,
          size_before: before.size, size_after: after.size,
          spans: spans.length, checks: r.checks.map((c) => `${c.name}:${c.status}`),
        },
      };
    },
  });
  return undefined;
}
