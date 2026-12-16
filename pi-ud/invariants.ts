// 改写后不变量校验：re_patch 这类「改字节」动作，改完必须能自证结构仍可解析。
// 判定分级：pass（实测通过）/ fail（结构破损）/ skip（本轮无依据）。
import { identify } from "./arsenal-bin.ts";

export type Snapshot = {
  path: string;
  size: number;
  head: Buffer;
  format: string;
};

export type Check = { name: string; status: "pass" | "fail" | "skip"; detail: string };


export function snapshot(path: string, buf: Buffer): Snapshot {
  const id = identify(buf);
  return {
    path,
    size: buf.length,
    head: buf,
    format: id.format,
  };
}

/**
 * before/after 两份快照 + 本次声明改过的偏移区间。
 * 未声明却变了的偏移，说明改动溢出；容器格式变了，说明改坏了头。
 */
export function checkInvariants(
  before: Snapshot,
  after: Snapshot,
  patched: { offset: number; length: number }[],
): { ok: boolean; checks: Check[] } {
  const checks: Check[] = [];
  const push = (name: string, status: Check["status"], detail: string) =>
    checks.push({ name, status, detail });

  const bFmt = before.format, aFmt = after.format;
  push("容器格式稳定", bFmt === aFmt ? "pass" : "fail", `${bFmt} → ${aFmt}`);

  push("文件大小一致", before.size === after.size ? "pass" : "fail",
    "前 " + before.size + "B，后 " + after.size + "B");

  const n = Math.min(before.size, after.size);
  const valid = patched.every(({offset, length}) => Number.isSafeInteger(offset) && offset >= 0 &&
    Number.isSafeInteger(length) && length > 0 && length <= n - offset);
  push("声明范围在文件内", valid ? "pass" : "fail", valid ? "已核对 " + patched.length + " 段" : "范围非法或越界");
  // Walk sorted intervals. Even an enormous declared length cannot trigger allocation per byte.
  if (valid) {
    let start = 0, unexpected = 0, first = -1;
    for (const { offset, length } of [...patched].sort((a,b) => a.offset - b.offset).concat({ offset: n, length: 0 })) {
      if (start < offset && !before.head.subarray(start, offset).equals(after.head.subarray(start, offset))) {
        for (let i = start; i < offset; i++) if (before.head[i] !== after.head[i]) {
          if (first < 0) first = i;
          unexpected++;
        }
      }
      start = Math.max(start, offset + length);
    }
    push("改动未溢出声明范围", unexpected ? "fail" : "pass", unexpected
      ? unexpected + " 个未声明偏移变化，首个 0x" + first.toString(16) : "已核对 " + n + "B");
  }
  const ok = checks.every((c) => c.status !== "fail");
  return { ok, checks };
}

/** 补丁段写法：offset:len，0x 前缀按十六进制。溢出声明范围即判破损。 */
export function parseSpans(text?: string): { offset: number; length: number }[] {
  if (!text) return [];
  return text
    .split(",")
    .map((v) => v.trim())
    .map((v) => {
      const match = /^(0x[0-9a-f]+|\d+)(?:\s*:\s*(0x[0-9a-f]+|\d+))?$/i.exec(v);
      const offset = Number(match?.[1]);
      const length = Number(match?.[2] ?? 1);
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(offset + length))
        throw Error(`补丁段写法不合法：${v}，应为 offset:len`);
      return { offset, length };
    });
}

export function render(r: { ok: boolean; checks: Check[] }): string {
  const lines = r.checks.map((c) => `${c.status === "pass" ? "通过" : c.status === "fail" ? "破损" : "未覆盖"} ${c.name}：${c.detail}`);
  return [`不变量校验 ${r.ok ? "通过" : "未通过"}`, ...lines, "边界：只核对结构与偏移，不判定程序能否运行，运行验证需执行环境"].join("\n");
}
