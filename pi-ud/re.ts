/**
 * 离线工件探针。只读工作目录内的文件，按容器格式提取字段。
 * 不联网、不执行样本、不改写文件；每个值都带来源偏移，越界一律标为未解析。
 */
export const UNKNOWN = "未解析";
export const hex = (v: number) => "0x" + v.toString(16);
type Sig = readonly [number, number, number, number];
const at = (buf: Buffer, s: Sig, off = 0) =>
  buf.length >= off + 4 &&
  buf[off] === s[0] &&
  buf[off + 1] === s[1] &&
  buf[off + 2] === s[2] &&
  buf[off + 3] === s[3];

/** 越界返回 undefined 并置 truncated，调用方据此标注未解析，不抛异常。 */
export class Reader {
  buf: Buffer;
  le = true;
  truncated = false;
  constructor(buf: Buffer) {
    this.buf = buf;
  }

  private fits(off: number, len: number) {
    if (!Number.isInteger(off) || !Number.isInteger(len) || off < 0 || len < 0) return false;
    if (off + len > this.buf.length) {
      this.truncated = true;
      return false;
    }
    return true;
  }
  u8(off: number) {
    return this.fits(off, 1) ? this.buf[off] : undefined;
  }
  u16(off: number, le = this.le) {
    return this.fits(off, 2) ? (le ? this.buf.readUInt16LE(off) : this.buf.readUInt16BE(off)) : undefined;
  }
  u32(off: number, le = this.le) {
    return this.fits(off, 4) ? (le ? this.buf.readUInt32LE(off) : this.buf.readUInt32BE(off)) : undefined;
  }
  /** 文件偏移与大小都在 2^53 内，超出按未解析处理。 */
  u64(off: number, le = this.le) {
    if (!this.fits(off, 8)) return undefined;
    const v = le ? this.buf.readBigUInt64LE(off) : this.buf.readBigUInt64BE(off);
    return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : undefined;
  }
  bytes(off: number, len: number) {
    return this.fits(off, len) ? this.buf.subarray(off, off + len) : undefined;
  }
  /** 定长字段内的可见字符串，遇 0 截断；含不可打印字节时按未解析。 */
  label(off: number, len: number) {
    const raw = this.bytes(off, len);
    if (!raw) return undefined;
    let out = "";
    for (const b of raw) {
      if (b === 0) break;
      if (b < 0x20 || b > 0x7e) return undefined;
      out += String.fromCharCode(b);
    }
    return out;
  }
  /** 从 off 起的 NUL 结尾字符串，最多 scan 字节，不可打印字节记为 ?。 */
  cstr(off: number, scan = 4096) {
    const end = Math.min(scan, this.buf.length - off);
    const raw = this.bytes(off, end);
    if (!raw) return undefined;
    const stop = raw.indexOf(0);
    const body = stop < 0 ? raw : raw.subarray(0, stop);
    let out = "";
    for (const b of body) out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "?";
    return out;
  }
}

/** Shannon 熵，0..8。用于区分压缩、加密与明文区块。 */
export function entropy(buf: Buffer, off = 0, len = buf.length - off) {
  const r = new Reader(buf);
  const block = r.bytes(off, Math.max(0, Math.min(len, buf.length - off)));
  if (!block || !block.length) return undefined;
  const hist = new Array(256).fill(0);
  for (const b of block) hist[b]++;
  let h = 0;
  for (const n of hist)
    if (n) {
      const p = n / block.length;
      h -= p * Math.log2(p);
    }
  return Math.round(h * 1000) / 1000;
}

/** 表内第三项是文件端序：字节按大端写出的 le 为 false。 */
const MACHO: Array<[Sig, string, boolean]> = [
  [[0xfe, 0xed, 0xfa, 0xce], "Mach-O32", false],
  [[0xce, 0xfa, 0xed, 0xfe], "Mach-O32", true],
  [[0xfe, 0xed, 0xfa, 0xcf], "Mach-O64", false],
  [[0xcf, 0xfa, 0xed, 0xfe], "Mach-O64", true],
];
const PCAP: Array<[Sig, string, boolean, string]> = [
  [[0xa1, 0xb2, 0xc3, 0xd4], "PCAP", false, "微秒"],
  [[0xd4, 0xc3, 0xb2, 0xa1], "PCAP", true, "微秒"],
  [[0xa1, 0xb2, 0x3c, 0x4d], "PCAP", false, "纳秒"],
  [[0x4d, 0x3c, 0xb2, 0xa1], "PCAP", true, "纳秒"],
];
const CPU = new Map<number, string>([
  [7, "x86"],
  [0x01000007, "x86-64"],
  [12, "ARM"],
  [0x0100000c, "ARM64"],
  [18, "PowerPC"],
  [0x01000012, "PowerPC64"],
  [10, "MIPS"],
  [0x01000010, "MIPS64"],
  [0x21, "X86_64h"],
]);
export const cpuName = (v?: number) => (v === undefined ? UNKNOWN : (CPU.get(v) ?? `CPU ${hex(v)}`));

/** 按魔数字节和紧随字段判别容器；证据不足时只说按头部分判别，不推断内层结构。 */
export function sniff(buf: Buffer): { format: string; note: string } {
  if (buf.length < 4) return { format: "过短", note: `仅 ${buf.length} 字节@0x0 · 不足四个字节，无法取魔数` };
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    const wide = buf[4] === 2,
      le = buf[5] === 1;
    return {
      format: "ELF" + (wide ? "64" : "32"),
      note: `e_ident 类别 ${wide ? "64 位" : "32 位"}@0x4 · 端序 ${le ? "小" : "大"}@0x5 · 判定来自 e_ident`,
    };
  }
  if (buf[0] === 0x46 && buf[1] === 0x4c && buf[2] === 0x45 && buf[3] === 0x7f)
    return { format: "ELF(对端端序头)", note: "e_ident 反写@0x0 · 头部字段需换端序读取" };
  if (buf[0] === 0x4d && buf[1] === 0x5a) {
    const pe = new Reader(buf).u32(0x3c, true);
    return {
      format: pe === undefined ? "DOS(头不完整)" : "PE/COFF",
      note: `e_lfanew ${pe === undefined ? UNKNOWN : hex(pe)}@0x3C · 需该处 PE\\0\\0 才认定 COFF`,
    };
  }
  for (const [sig, name, le] of MACHO)
    if (at(buf, sig)) return { format: name, note: `magic@0x0 · ${le ? "小" : "大"}端序` };
  const fat = at(buf, [0xca, 0xfe, 0xba, 0xbe]) || at(buf, [0xbe, 0xba, 0xfe, 0xca]);
  if (fat) {
    const le = at(buf, [0xbe, 0xba, 0xfe, 0xca]);
    const r = new Reader(buf);
    const n = r.u32(4, le),
      first = r.u32(8, le);
    if (n !== undefined && n >= 1 && n <= 64 && first !== undefined && CPU.has(first))
      return { format: "Mach-O fat", note: `架构数 ${n}@0x4 · 首个 ${cpuName(first)}@0x8 · ${le ? "小" : "大"}端` };
    const major = r.u16(6, le);
    if (major !== undefined && major >= 45 && major <= 70)
      return { format: "Java class", note: `与 fat 头同魔数 · major ${major}@0x6 落在 class 版本区间` };
    return { format: "0xCAFEBABE 容器", note: "fat 与 class 同魔数 · 后续字段不足以判别" };
  }
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const kind = buf[2] === 0x03 && buf[3] === 0x04 ? "local file header" : buf[2] === 0x05 && buf[3] === 0x06 ? "中央目录结尾" : buf[2] === 0x07 && buf[3] === 0x08 ? "分卷标记" : "其他 ZIP 段";
    return { format: "ZIP", note: `${kind}@0x0 · 条目清单需读中央目录` };
  }
  for (const [sig, , le, unit] of PCAP)
    if (at(buf, sig))
      return {
        format: "PCAP",
        note: `magic@0x0 · ${le ? "小" : "大"}端 · ${unit}精度 · 链路类型需读 0x14`,
      };
  if (at(buf, [0x0a, 0x0d, 0x0d, 0x0a])) return { format: "PCAPNG", note: "块魔数@0x0 · 本节未解析块结构" };
  if (at(buf, [0x25, 0x50, 0x44, 0x46])) return { format: "PDF", note: "%PDF@0x0 · 文本容器，字段按行解析" };
  if (at(buf, [0x21, 0x3c, 0x61, 0x72])) return { format: "ar 归档", note: "!<arch>@0x0" };
  if (at(buf, [0x28, 0xb5, 0x2f, 0xfd])) return { format: "zstd", note: "帧魔数@0x0 · 需解压后看内层" };
  if (at(buf, [0x1f, 0x8b, 0x08, 0x00]) || (buf[0] === 0x1f && buf[1] === 0x8b))
    return { format: "gzip", note: "0x1f8b@0x0 · 需解压后看内层容器" };
  if (at(buf, [0x04, 0x22, 0x4d, 0x18])) return { format: "LZ4", note: "帧魔数@0x0" };
  if (buf[0] === 0x42 && buf[1] === 0x5a && buf[2] === 0x68) return { format: "bzip2", note: "BZh@0x0" };
  if (at(buf, [0x37, 0x7a, 0xbc, 0xaf])) return { format: "7z", note: "归档魔数@0x0" };
  if (at(buf, [0xed, 0xab, 0xee, 0xdb])) return { format: "RAR4", note: "归档魔数@0x0" };
  if (at(buf, [0x52, 0x61, 0x72, 0x21])) return { format: "RAR5", note: "Rar!@0x0" };
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { format: "UTF-8 文本", note: "BOM@0x0" };
  if (at(buf, [0x3c, 0x3f, 0x78, 0x6d])) return { format: "XML 文本", note: "<?xml@0x0" };
  const m = new Reader(buf).u32(0, true);
  return { format: "未知容器", note: `首 4 字节 ${hex(m ?? 0)}@0x0 · 无已知魔数，改用数据窗口` };
}
