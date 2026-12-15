// 文件进出与报告渲染。改写只写新文件，输入永远保持原样。
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { identify } from "./patch-format.ts";
import { LIMITS, verify, type Check, type Row } from "./patch-core.ts";

export const MAX_FILE = 64 << 20;
export const MAX_FILE_NOTE = "样本上限 64 MiB";

/** 只读工作目录内的文件；目录、超大、缺失都直接报错，不做部分读取。 */
export function load(target: string, root: string): Buffer {
  const abs = resolve(root, target);
  const check = (base: string, path: string) => {
    const rel = relative(base, path);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep))
      throw Error("只能读取工作目录内的样本：" + rel);
  };
  check(resolve(root), abs);
  const realRoot = realpathSync(root);
  check(realRoot, realpathSync(abs));
  const st = statSync(abs);
  if (st.isDirectory()) throw Error("目标是目录，不是样本文件：" + basename(abs));
  if (!st.isFile()) throw Error("样本必须是普通文件");
  check(realRoot, realpathSync(dirname(abs)));
  if (st.size > MAX_FILE) throw Error(`样本 ${st.size} 字节超过 ${MAX_FILE} 上限，请先截取窗口另存`);
  return readFileSync(abs);
}

/** 输出路径：同目录，默认 <名>.patched<扩展>；已存在则加序号，绝不覆盖已有文件。 */
export function outputFile(target: string, wanted?: string): string {
  const dir = dirname(target);
  const base = wanted ? basename(wanted) : basename(target);
  const ext = extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const tag = ext ? stem + ".patched" + ext : stem + ".patched";
  for (let i = 0; i < 100; i++) {
    const path = join(dir, i ? tag.replace(".patched", ".patched" + i) : tag);
    let taken = false;
    try {
      statSync(path);
      taken = true;
    } catch {
      taken = false;
    }
    if (!taken) return path;
  }
  throw Error("同目录 patched 文件过多，请指定输出名");
}

const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 16);

/** 报告：身份、哈希、逐条改动、回算、复解析。每条改动带偏移，可被引用。 */
export function report(
  source: string,
  dest: string,
  before: Buffer,
  after: Buffer,
  log: Row[],
  errors: string[],
  fix: string[],
  check: Check,
): string {
  const f = identify(before);
  const lines = [
    `re_patch ${basename(source)} ${f.sub || "未知格式"} 大小 ${before.length}`,
    `sha256 ${hash(before)} → ${hash(after)}（前 16 位）`,
    log.length
      ? `改写 ${log.length} 处${log.length > LIMITS.MAX_LOG ? "（列前 " + LIMITS.MAX_LOG + "）" : ""}`
      : "改写 0 处，仅复解析",
  ];
  for (const r of log.slice(0, LIMITS.MAX_LOG)) lines.push(`  @0x${r.at.toString(16)} ${r.before}→${r.after} ${r.how}`);
  if (errors.length) lines.push("未完成 " + errors.length + " 项：" + errors.slice(0, 6).join("；"));
  if (fix.length) lines.push("回算 " + fix.slice(0, 12).join("；"));
  lines.push((check.checked ? "复解析通过：" : "") + check.rows.join("，"));
  lines.push("输出 " + dest + "（输入未改动）");
  return lines.join("\n");
}

export { verify };
