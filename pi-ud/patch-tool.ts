// re_patch 逻辑层：不依赖 Pi 运行时与 typebox，可直接 node --test 验证。
// 注册层见 patch.ts；两层共用同一套偏移口径与上限。
import { writeFileSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import { applyOps, derive, identify, repair, verify } from "./patch-core.ts";
import { checkInvariants, snapshot } from "./invariants.ts";
import { load, outputFile, report } from "./patch-io.ts";
import type { Op, Row } from "./patch-core.ts";

export type PatchArgs = { path: string; ops?: Op[]; out?: string; repair?: boolean; compare?: string };
export type PatchResult = { failed?: boolean; text: string; details: Record<string, unknown> };

const abs = (p: string, root: string) => (isAbsolute(p) ? resolve(p) : resolve(root, p));
const name = (p: string) => basename(p);

/** 反推两个样本之间的最小补丁脚本，只读不写。 */
export function patchCompare(source: string, other: string, root: string): PatchResult {
  const a = load(source, root);
  const b = load(other, root);
  const runs = derive(a, b);
  return {
    text: [
      `re_patch 补丁反推 ${name(source)} → ${name(other)}`,
      `大小 ${a.length} → ${b.length}，差异 ${runs.runs.length} 段${runs.truncated ? "（已截断）" : ""}`,
      ...(runs.same ? ["两文件逐字节一致"] : []),
      ...runs.runs.slice(0, 40).map((r: Row) => `  @0x${r.at.toString(16)} ${r.before}→${r.after} ${r.how}`),
      "以上为字节差异，未写盘。",
    ].join("\n"),
    details: { written: false, runs: runs.runs.length, same: runs.same },
  };
}

/** 改写 → 回算派生字段 → 复解析；通过才写新文件，输入永不改动。 */
export function patchWrite(args: PatchArgs, root: string): PatchResult {
  const target = abs(args.path, root);
  const original = load(target, root);
  const staged = applyOps(original, args.ops ?? []);
  if (staged.errors.length || !staged.log.length) {
    const check = staged.errors.length ? { ok: false, rows: staged.errors } : verify(original);
    return {
      failed: !check.ok,
      text: "re_patch 未写盘 " + name(target) + " · " + check.rows.join("，"),
      details: { written: false, ops: 0, errors: check.ok ? [] : check.rows },
    };
  }
  const fixed = args.repair === false ? { out: staged.out, rows: [] as string[], spans: [] } : repair(staged.out);
  const check = verify(fixed.out);
  const kind = identify(original).kind;
  if (kind !== "generic" && identify(fixed.out).kind !== kind) {
    check.ok = false;
    check.rows.unshift("改写后原文件格式丢失或改变");
  }
  const spans = staged.log.map(row => ({ offset: row.at, length: row.after.length / 2 })).concat(fixed.spans);
  const inv = checkInvariants(snapshot("re_patch/before", original), snapshot("re_patch/after", fixed.out), spans);
  if (!inv.ok) {
    check.ok = false;
    for (const c of inv.checks) if (c.status === "fail") check.rows.unshift(c.name + " " + c.detail);
  }
  if (!check.ok)
    return {
      failed: true,
      text: [
        `re_patch 未写盘 ${name(target)}：复解析失败，输入保持原样。`,
        ...check.rows.map((r) => "  " + r),
        ...(staged.log.length ? [`已算改动 ${staged.log.length} 处，仅供核对，未落盘`] : []),
      ].join("\n"),
      details: { written: false, ops: staged.log.length, errors: check.rows },
    };
  const dest = outputFile(target, args.out);
  writeFileSync(dest, fixed.out, { flag: "wx" });
  return {
    text: report(target, dest, original, fixed.out, staged.log, staged.errors, fixed.rows, check),
    details: { written: true, dest, ops: staged.log.length, repairs: fixed.spans.length, spans, format: kind, checked: check.checked },
  };
}

export { applyOps, derive, identify, repair, verify };
