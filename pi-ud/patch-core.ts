// UD 逆向改写层：格式感知的定点写入、派生字段回算、复解析验证与最小补丁反推。
// 零依赖：只用 node:fs / node:crypto。不执行样本、不联网、不覆盖输入文件。
// 侦察层回答「这个文件现在是什么」，本层回答「改这些字节之后它还解不解得开」。
import { createHash } from "node:crypto";
import { rd, wr, hx, span, text, identify, type Kind } from "./patch-format.ts";
import { K } from "./kernel.ts";

export type { Kind };
export { identify, rd, wr, hx, span, text };

const MAX_FILE = 64 << 20;
const MAX_LOG = 60;
const MAX_RUNS = 120;

const CRC32 = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? -306674912 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

/** CRC-32/ISO-HDLC，用于 ZIP 条目。 */
export function crc32(b: Buffer, from = 0, to = b.length): number {
  let c = -1;
  for (let i = Math.max(0, from); i < Math.min(to, b.length); i++) c = CRC32[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** Adler-32，用于 DEX header checksum。 */
export function adler32(b: Buffer, from = 0, to = b.length): number {
  let a = 1, h = 0;
  for (let i = Math.max(0, from); i < Math.min(to, b.length); i++) {
    a = (a + b[i]) % 65521;
    h = (h + a) % 65521;
  }
  return ((h << 16) | a) >>> 0;
}

/** PE 官方算法：16 位带进位求和后加文件长度，CheckSum 字段本身按 0 计。 */
export function peChecksum(b: Buffer, skip: number): number {
  let sum = 0;
  for (let i = 0; i + 1 < b.length; i += 2) {
    const w = i === skip || i === skip + 2 ? 0 : b.readUInt16LE(i);
    sum += w;
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  if (b.length % 2) sum += b[b.length - 1];
  sum = (sum & 0xffff) + (sum >>> 16);
  return ((sum + b.length) & 0xffffffff) >>> 0;
}

const sha1 = (b: Buffer, from: number, to: number) =>
  createHash("sha1").update(b.subarray(Math.max(0, from), Math.min(to, b.length))).digest();

export type ZipItem = { central: number; name: string; method: number; crc: number; size: number; local: number; data: number; dataEnd: number };

export function zipIndex(b: Buffer): { cd: number; items: ZipItem[] } {
  let eo = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66_000); i--)
    if (rd(b, i, 4, true) === 0x06054b50 && i + 22 + rd(b, i + 20, 2, true) === b.length) {
      eo = i;
      break;
    }
  if (eo < 0) return { cd: -1, items: [] };
  const total = rd(b, eo + 10, 2, true);
  let p = rd(b, eo + 16, 4, true);
  if (p + rd(b, eo + 12, 4, true) !== eo || rd(b, eo + 8, 2, true) !== total) return { cd: -1, items: [] };
  const directory = p;
  const items: ZipItem[] = [];
  for (let i = 0; i < total && p + 46 <= eo; i++) {
    if (rd(b, p, 4, true) !== 0x02014b50) break;
    const method = rd(b, p + 10, 2, true);
    const crc = rd(b, p + 16, 4, true);
    const csize = rd(b, p + 20, 4, true);
    const nlen = rd(b, p + 28, 2, true);
    const local = rd(b, p + 42, 4, true);
    const next = p + 46 + nlen + rd(b, p + 30, 2, true) + rd(b, p + 32, 2, true);
    if (next > eo) break;
    const name = text(b, p + 46, Math.min(nlen, 256));
    let data = -1;
    if (local + 30 <= directory && rd(b, local, 4, true) === 0x04034b50 && rd(b, local + 8, 2, true) === method)
      data = local + 30 + rd(b, local + 26, 2, true) + rd(b, local + 28, 2, true);
    if (data + csize > directory) data = -1;
    items.push({ central: p, name, method, crc, size: csize, local, data, dataEnd: data + csize });
    p = next;
  }
  return { cd: p === eo && items.length === total ? eo : -1, items };
}

export type Check = { ok: boolean; checked: boolean; rows: string[] };

/** 改写后重走结构表，只判断「还解不解得开」，不做语义分析。 */
export function verify(b: Buffer): Check {
  const f = identify(b);
  const rows: string[] = [];
  let ok = true, checked = true;
  const bad = (m: string) => ((ok = false), rows.push(m));
  if (f.kind === "elf") {
    const h = f.bits === 64;
    if (b.length < (h ? 64 : 52) || ![1, 2].includes(b[4]) || ![1, 2].includes(b[5])) bad("ELF 头截断或标识无效");
    const phoff = rd(b, h ? 32 : 28, h ? 8 : 4, f.le);
    const shoff = rd(b, h ? 40 : 32, h ? 8 : 4, f.le);
    const phnum = rd(b, h ? 56 : 44, 2, f.le);
    const shnum = rd(b, h ? 60 : 48, 2, f.le);
    const shstrndx = rd(b, h ? 62 : 50, 2, f.le);
    rows.push(`ELF${f.bits} 程序头 ${phnum}@0x${phoff.toString(16)} 节头 ${shnum}@0x${shoff.toString(16)}`);
    if (phoff + phnum * (h ? 56 : 32) > b.length) bad("程序头表越界");
    if (shoff + shnum * (h ? 64 : 40) > b.length) bad("节头表越界");
    if (shnum && shstrndx >= shnum) bad("shstrndx 超出节头数");
  } else if (f.kind === "pe") {
    const nt = rd(b, 0x3c, 4, true);
    if (!Number.isFinite(nt) || nt + 24 > b.length) {
      bad("e_lfanew 指向文件外");
    } else {
      if (rd(b, nt, 4, true) !== 0x4550) bad("PE 签名无效");
      const nsec = rd(b, nt + 6, 2, true);
      const opt = nt + 24;
      const magic = rd(b, opt, 2, true);
      const sec = opt + rd(b, nt + 20, 2, true);
      if (![0x10b, 0x20b].includes(magic) || sec < opt + (magic === 0x20b ? 112 : 96)) bad("可选头无效");
      const dirs = rd(b, opt + (magic === 0x20b ? 108 : 92), 4, true);
      rows.push(`${magic === 0x20b ? "PE32+" : "PE32"} 节 ${nsec} 目录 ${dirs} 节表@0x${sec.toString(16)}`);
      if (sec + nsec * 40 > b.length) bad("节表越界");
      if (dirs > 16) bad("数据目录数异常");
      for (let i = 0; i < Math.min(nsec, 96); i++) {
        const p = sec + i * 40;
        if (rd(b, p + 20, 4, true) + rd(b, p + 16, 4, true) > b.length) {
          bad(`节 ${text(b, p, 8)} 数据越界`);
          break;
        }
      }
    }
  } else if (f.kind === "macho") {
    const ncmds = rd(b, 16, 4, f.le);
    const size = rd(b, 20, 4, f.le);
    const head = f.bits === 64 ? 32 : 28;
    rows.push(`Mach-O${f.bits} 命令 ${ncmds} sizeofcmds 0x${size.toString(16)}`);
    if (b.length < head || head + size > b.length) bad("加载命令链越界");
  } else if (f.kind === "zip") {
    const e = zipIndex(b);
    rows.push(`ZIP 条目 ${e.items.length} 结束记录@0x${e.cd.toString(16)}`);
    if (e.cd < 0 || e.items.length !== rd(b, e.cd + 10, 2, true)) bad("中央目录定位失败");
    if (e.items.some(it => it.data < 0 || it.dataEnd > e.cd)) bad("ZIP 条目越界");
  } else if (f.kind === "dex") {
    rows.push(`DEX header_size 0x${rd(b, 36, 4, true).toString(16)} file_size 0x${rd(b, 32, 4, true).toString(16)}`);
    if (rd(b, 36, 4, true) !== 0x70) bad("header_size 非 0x70");
    if (rd(b, 32, 4, true) !== b.length) bad("file_size 与实际长度不一致");
  } else if (f.kind === "class") {
    const cp = rd(b, 8, 2, false);
    rows.push(`class 常量池 ${cp} 项`);
    if (!cp) bad("常量池计数为 0");
  } else if (f.kind === "wasm") {
    rows.push(`wasm 版本 ${rd(b, 4, 4, true)}`);
    if (rd(b, 4, 4, true) !== 1) bad("未知 wasm 版本");
  } else {
    checked = false;
    rows.push("无结构表可校验（" + (f.sub || "未知") + "）");
  }
  return { ok, checked, rows };
}

export type Op = { at: number; bytes?: string; value?: number; width?: 1 | 2 | 4 | 8; le?: boolean; or?: number; andnot?: number };
export type Row = { at: number; before: string; after: string; how: string };

export function applyOps(b: Buffer, ops: Op[]): { out: Buffer; log: Row[]; errors: string[] } {
  const out = Buffer.from(b);
  const log: Row[] = [];
  const errors: string[] = [];
  for (const [i, op] of ops.entries()) {
    const at = op.at;
    if (!Number.isInteger(at) || at < 0) {
      errors.push(`#${i} 偏移非法`);
      continue;
    }
    const operands = [op.value, op.or, op.andnot].filter((v): v is number => v !== undefined);
    if ((op.bytes !== undefined) === (operands.length > 0)) {
      errors.push("#" + i + " 需选择字节串或整数操作之一");
      continue;
    }
    if (op.bytes !== undefined) {
      const hex = op.bytes.replace(/[\s,]/g, "");
      if (!/^([0-9a-fA-F]{2}){1,256}$/.test(hex)) {
        errors.push(`#${i} bytes 需为偶数位十六进制`);
        continue;
      }
      const n = hex.length / 2;
      if (at + n > out.length) {
        errors.push(`#${i} 0x${at.toString(16)}+${n} 越界`);
        continue;
      }
      const before = span(out, at, n);
      for (let k = 0; k < n; k++) out[at + k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
      log.push({ at, before, after: hex.toUpperCase(), how: "写入 " + n + " 字节" });
      continue;
    }
    const w = op.width ?? 4;
    if (![1, 2, 4, 8].includes(w) || operands.some(v => !Number.isSafeInteger(v) || v < 0 || v >= 2 ** (8 * w))) {
      errors.push("#" + i + " 宽度无效或整数超出范围，超出安全整数范围请用 bytes");
      continue;
    }
    const le = op.le !== false;
    if (at + w > out.length) {
      errors.push(`#${i} 0x${at.toString(16)} 宽度 ${w} 越界`);
      continue;
    }
    // 64 位原值可能超出 Number 的精度，读写和掩码运算都保留完整位宽。
    const old = w === 8 ? (le ? out.readBigUInt64LE(at) : out.readBigUInt64BE(at)) : BigInt(rd(out, at, w, le));
    let v = op.value === undefined ? old : BigInt(op.value);
    if (op.or !== undefined) v |= BigInt(op.or);
    if (op.andnot !== undefined) v &= ~BigInt(op.andnot);
    if (w !== 8) wr(out, at, Number(v), w, le);
    else if (le) out.writeBigUInt64LE(v, at);
    else out.writeBigUInt64BE(v, at);
    log.push({ at, before: hx(old, w), after: hx(v, w), how: (le ? "LE" : "BE") + w * 8 + " 位改写" });
  }
  return { out, log, errors };
}

/** 按格式回算派生字段。PE CheckSum / DEX Adler32+SHA-1 / ZIP 条目 CRC32。 */
export function repair(b: Buffer) {
  const spans: { offset: number; length: number }[] = [];
  const out = Buffer.from(b);
  const rows: string[] = [];
  const kind = identify(out).kind;
  if (kind === "pe") {
    const nt = rd(out, 0x3c, 4, true);
    if (nt > 0 && nt + 24 + 68 <= out.length && rd(out, nt, 4, true) === 0x4550) {
      const at = nt + 24 + 64;
      const before = rd(out, at, 4, true);
      const v = peChecksum(out, at);
      wr(out, at, v, 4, true);
      spans.push({ offset: at, length: 4 });
      rows.push(`PE CheckSum 0x${hx(before, 4)}→0x${hx(v, 4)} @0x${at.toString(16)}`);
    } else rows.push("PE 头损坏，未回算 CheckSum");
  } else if (kind === "dex") {
    if (out.length < K.dex.min_header) {
      rows.push(`DEX 不足 ${K.dex.min_header}B，截断，未回算`);
    } else {
      // 顺序固定：先清零、再算 SHA-1 签名、最后算 Adler32，否则校验和不覆盖真实签名。偏移来自内核。
      wr(out, K.dex.checksum_offset, 0, 4, true);
      for (let i = K.dex.signature_offset; i < K.dex.sha_coverage_from; i++) out[i] = 0;
      sha1(out, K.dex.sha_coverage_from, out.length).copy(out, K.dex.signature_offset);
      const sum = adler32(out, K.dex.adler_coverage_from, out.length);
      wr(out, K.dex.checksum_offset, sum, 4, true);
      spans.push({ offset: K.dex.checksum_offset, length: K.dex.sha_coverage_from - K.dex.checksum_offset });
      rows.push(`DEX Adler32 0x${hx(sum, 4)} @0x8，SHA-1 @0xc 已重算`);
    }
  } else if (kind === "zip") {
    const { cd, items } = zipIndex(out);
    if (cd < 0) return { out, rows: ["中央目录无效，跳过回算"], spans };
    let fixed = 0;
    for (const it of items) {
      if (it.data < 0 || it.dataEnd > out.length) continue;
      // ZIP 的 CRC 覆盖解压后的字节。不能用压缩流或加密数据的散列覆盖它。local 与 central 的 flag 都要查。
      const gpMask = K.zip.gp_data_descriptor | K.zip.gp_encrypted;
      if (it.method !== 0 || (rd(out, it.local + K.zip.local_gp_offset, 2, true) & gpMask) || (rd(out, it.central + K.zip.central_gp_offset, 2, true) & gpMask)) {
        if (rows.length < 24) rows.push("跳过压缩、加密或带数据描述符的 ZIP 条目");
        continue;
      }
      const now = crc32(out, it.data, it.dataEnd);
      if (now === it.crc && now === rd(out, it.local + K.zip.local_crc_offset, 4, true)) continue;
      for (const offset of [it.central + K.zip.central_crc_offset, it.local + K.zip.local_crc_offset]) {
        wr(out, offset, now, 4, true);
        spans.push({ offset, length: 4 });
      }
      if (rows.length < 24) rows.push(`CRC32 ${it.name.slice(0, 40)} 0x${hx(it.crc, 4)}→0x${hx(now, 4)}`);
      fixed++;
    }
    if (!fixed && !rows.length) rows.push("ZIP 条目 CRC32 未变");
  } else if (kind === "elf") rows.push("ELF 无文件级校验和，仅做结构校验");
  else rows.push(identify(out).sub + " 无派生字段需回算");
  return { out, rows, spans };
}

export function derive(a: Buffer, b: Buffer): { runs: Row[]; same: boolean; truncated: boolean } {
  const runs: Row[] = [];
  const n = Math.min(a.length, b.length);
  let i = 0, truncated = false;
  while (i < n) {
    if (a[i] === b[i]) {
      i++;
      continue;
    }
    const start = i;
    while (i < n && a[i] !== b[i]) i++;
    if (runs.length >= MAX_RUNS) { truncated = true; break; }
    const count = Math.min(i - start, 256);
    if (count < i - start) truncated = true;
    runs.push({ at: start, before: span(a, start, count), after: span(b, start, count), how: i - start + " 字节" });
  }
  if (a.length !== b.length) {
    const extra = Math.abs(a.length - b.length);
    const count = Math.min(extra, 256);
    if (runs.length >= MAX_RUNS || count < extra) truncated = true;
    if (runs.length < MAX_RUNS) runs.push({ at: n, before: span(a, n, count), after: span(b, n, count),
      how: (a.length < b.length ? "尾部增加 " : "尾部减少 ") + extra + " 字节" });
  }
  return { runs, same: runs.length === 0, truncated };
}

export const LIMITS = { MAX_FILE, MAX_LOG, MAX_RUNS };
