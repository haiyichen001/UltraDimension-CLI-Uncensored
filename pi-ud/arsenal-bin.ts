// UD 逆向引擎·结构与格式层。零依赖，只用 node 内置模块，可离线运行。
// 第一性原理：结论必须来自实际读到的字节。每个字段带 offset 与原始十六进制，
// 便于区分「直接观察」和「推断」。读不到就记 missing，不猜。

/** 读 n 字节十六进制，按文件内字节序原样输出。 */
export function hexAt(buf: Buffer, off: number, len: number): string {
  if (!buf || off < 0 || off + len > buf.length) return "";
  let out = "";
  for (let i = 0; i < len; i++) out += buf[off + i].toString(16).toUpperCase().padStart(2, "0");
  return out;
}

export function readHex(buf: Buffer, off: number, len: 1 | 2 | 4 | 8, le: boolean): number {
  if (!buf || off < 0 || off + len > buf.length) return NaN;
  if (len === 1) return buf[off];
  if (len === 2) return le ? buf.readUInt16LE(off) : buf.readUInt16BE(off);
  if (len === 4) return (le ? buf.readUInt32LE(off) : buf.readUInt32BE(off)) >>> 0;
  const lo = le ? buf.readUInt32LE(off) : buf.readUInt32BE(off + 4);
  const hi = le ? buf.readUInt32LE(off + 4) : buf.readUInt32BE(off);
  return hi * 0x1_0000_0000 + lo;
}

const has = (buf: Buffer, off: number, hex: string): boolean => {
  if (!buf || off < 0 || off + hex.length / 2 > buf.length) return false;
  for (let i = 0; i < hex.length; i += 2)
    if (buf[off + i / 2] !== parseInt(hex.slice(i, i + 2), 16)) return false;
  return true;
};

export type Sig = {
  family: string;
  name: string;
  offset: number;
  magic: string;
  note?: string;
  deep?: "elf" | "pe" | "macho" | "fat" | "zip";
};

/** 固定偏移签名。offset 为字节位置，magic 为大端十六进制。 */
export const SIGNATURES: Sig[] = [
  { family: "exec", name: "ELF", offset: 0, magic: "7F454C46", deep: "elf", note: "位宽 byte4，端序 byte5" },
  { family: "exec", name: "Mach-O64", offset: 0, magic: "FEEDFACF", deep: "macho" },
  { family: "exec", name: "Mach-O64", offset: 0, magic: "CFFAEDFE", deep: "macho", note: "大端" },
  { family: "exec", name: "Mach-O32", offset: 0, magic: "FEEDFACE", deep: "macho" },
  { family: "exec", name: "Mach-O32", offset: 0, magic: "CEFAEDFE", deep: "macho", note: "大端" },
  { family: "exec", name: "Dex", offset: 0, magic: "6465780A", note: "dex\\n + 版本" },
  { family: "exec", name: "cdex", offset: 0, magic: "64657678" },
  { family: "exec", name: "WebAssembly", offset: 0, magic: "0061736D" },
  { family: "exec", name: "Lua", offset: 0, magic: "1B4C7561" },
  { family: "archive", name: "ZIP", offset: 0, magic: "504B0304", deep: "zip" },
  { family: "archive", name: "ZIP-empty", offset: 0, magic: "504B0506" },
  { family: "archive", name: "gzip", offset: 0, magic: "1F8B" },
  { family: "archive", name: "bzip2", offset: 0, magic: "425A68" },
  { family: "archive", name: "zstd", offset: 0, magic: "28B52FFD" },
  { family: "archive", name: "lz4", offset: 0, magic: "04224D18" },
  { family: "archive", name: "xz", offset: 0, magic: "FD377A585A00" },
  { family: "archive", name: "7z", offset: 0, magic: "377ABCAF271C" },
  { family: "archive", name: "RAR", offset: 0, magic: "526172211A0700" },
  { family: "archive", name: "ar", offset: 0, magic: "213C617263683E" },
  { family: "fs", name: "SquashFS", offset: 0, magic: "68737173", note: "hsqs" },
  { family: "fs", name: "SquashFS-old", offset: 0, magic: "73717368" },
  { family: "fs", name: "cramfs", offset: 0, magic: "453DCD28" },
  { family: "fs", name: "ROMFS", offset: 0, magic: "2D726F6D3166732D" },
  { family: "fs", name: "ext-superblock", offset: 0x438, magic: "53EF", note: "小端 0xEF53" },
  { family: "fs", name: "ISO9660", offset: 0x8001, magic: "4344303031" },
  { family: "image", name: "uImage", offset: 0, magic: "27051956" },
  { family: "image", name: "DTB", offset: 0, magic: "D00DFEED" },
  { family: "image", name: "CFE", offset: 0, magic: "43464500" },
  { family: "media", name: "PNG", offset: 0, magic: "89504E470D0A1A0A" },
  { family: "media", name: "JPEG", offset: 0, magic: "FFD8FF" },
  { family: "media", name: "GIF", offset: 0, magic: "47494638" },
  { family: "media", name: "BMP", offset: 0, magic: "424D" },
  { family: "media", name: "TIFF-le", offset: 0, magic: "49492A00" },
  { family: "media", name: "TIFF-be", offset: 0, magic: "4D4D002A" },
  { family: "media", name: "FLAC", offset: 0, magic: "664C6143" },
  { family: "media", name: "OGG", offset: 0, magic: "4F676753" },
  { family: "media", name: "Matroska", offset: 0, magic: "1A45DFA3" },
  { family: "media", name: "RIFF", offset: 0, magic: "52494646" },
  { family: "doc", name: "PDF", offset: 0, magic: "25504446" },
  { family: "doc", name: "RTF", offset: 0, magic: "7B5C727466" },
  { family: "db", name: "SQLite", offset: 0, magic: "53514C69746520666F726D6174203300" },
  { family: "dump", name: "minidump", offset: 0, magic: "4D444D50" },
  { family: "dump", name: "MSF-PDB", offset: 0, magic: "4D6963726F736F667420432F432B2B204D5346" },
  { family: "dump", name: "pcap", offset: 0, magic: "A1B2C3D4" },
  { family: "dump", name: "pcap", offset: 0, magic: "D4C3B2A1" },
  { family: "dump", name: "pcap", offset: 0, magic: "A1B23C4D" },
  { family: "dump", name: "pcap", offset: 0, magic: "4D3CB2A1" },
  { family: "dump", name: "pcapng", offset: 0, magic: "0A0D0D0A" },
];

/** 可窗口搜索的内嵌头：固件与镜像里的 carve-out。 */
const SCAN: Sig[] = [
  { family: "archive", name: "ZIP", offset: 0, magic: "504B0304", deep: "zip" },
  { family: "archive", name: "gzip", offset: 0, magic: "1F8B08" },
  { family: "archive", name: "zstd", offset: 0, magic: "28B52FFD" },
  { family: "archive", name: "lz4", offset: 0, magic: "04224D18" },
  { family: "fs", name: "SquashFS", offset: 0, magic: "68737173" },
  { family: "fs", name: "cramfs", offset: 0, magic: "453DCD28" },
  { family: "fs", name: "jffs2", offset: 0, magic: "8519" },
  { family: "fs", name: "UBI", offset: 0, magic: "55424923" },
  { family: "image", name: "uImage", offset: 0, magic: "27051956" },
  { family: "image", name: "DTB", offset: 0, magic: "D00DFEED" },
  { family: "exec", name: "ELF", offset: 0, magic: "7F454C46", deep: "elf" },
  { family: "exec", name: "Dex", offset: 0, magic: "6465780A" },
  { family: "exec", name: "Mach-O64", offset: 0, magic: "FEEDFACF", deep: "macho" },
];

export type Cafebabe = { kind: "Mach-O-fat" | "Java-class" | "ambiguous"; also: string; checked: string };

/**
 * CAFEBABE 消歧：Mach-O fat 与 Java class 共用同一 4 字节头，必须靠后续字节区分。
 * fat：u32be@4 = 架构数 1..64；u32be@8 = cputype（含 0x01000007 x86_64、0x0100000C arm64）；
 *      u32be@12 = subtype；u32be@16 = 首架构偏移，必 ≥ 32（ fat 头本身长度）。
 * class：u16be@4 = minor（常 0）；u16be@6 = major = JVM 版本 39..100。
 * 两者同时成立时按 class 交付，但把另一候选写进 also，不假装已排除。
 */
export function cafebabe(buf: Buffer): Cafebabe {
  if (!buf || buf.length < 8) return { kind: "ambiguous", also: "", checked: `长度 ${buf?.length ?? 0} < 8` };
  const minor = buf.readUInt16BE(4);
  const major = buf.readUInt16BE(6);
  const klass = minor === 0 && major >= 39 && major <= 100;
  let fat = false;
  let checked = `class:u16be@4=${minor} u16be@6=${major}[39..100]`;
  if (buf.length >= 20) {
    const n = buf.readUInt32BE(4);
    const cpu = buf.readUInt32BE(8);
    const sub = buf.readUInt32BE(12);
    const off = buf.readUInt32BE(16);
    fat = n >= 1 && n <= 64 && cpu <= 0x0200_0000 && sub <= 0x40 && off >= 32;
    checked += ` fat:n@4=${n} cpu@8=0x${cpu.toString(16)} sub@12=${sub} off@16=0x${off.toString(16)}`;
  } else checked += " fat:未读（不足 20 字节）";
  if (klass && fat) return { kind: "Java-class", also: "Mach-O-fat", checked };
  if (klass) return { kind: "Java-class", also: "", checked };
  if (fat) return { kind: "Mach-O-fat", also: "", checked };
  return { kind: "ambiguous", also: "", checked };
}

export type Identified = {
  family: string;
  format: string;
  magic: string;
  offset: number;
  note: string;
  deep: "elf" | "pe" | "macho" | "fat" | "zip" | "none";
};

const UNKNOWN = (format: string, buf: Buffer, note: string): Identified => ({
  family: "unknown",
  format,
  magic: hexAt(buf ?? Buffer.alloc(0), 0, Math.min(8, buf?.length ?? 0)),
  offset: 0,
  note,
  deep: "none",
});

/** 主识别：固定偏移 + PE 回读 + 引导扇区。 */
export function identify(buf: Buffer): Identified {
  if (!buf || buf.length < 4) return UNKNOWN("too-small", buf ?? Buffer.alloc(0), "不足 4 字节");
  const h = hexAt(buf, 0, 4);
  if (h === "CAFEBABE") {
    const k = cafebabe(buf);
    if (k.kind === "ambiguous")
      return { family: "exec", format: "Mach-O-fat|Java-class", magic: h, offset: 0, deep: "none", note: `两可：${k.checked}` };
    return {
      family: "exec",
      format: k.kind,
      magic: h,
      offset: 0,
      deep: k.kind === "Mach-O-fat" ? "fat" : "none",
      note: k.also ? `${k.checked}；另一候选 ${k.also}` : k.checked,
    };
  }
  if (h === "BEBAFECA")
    return { family: "exec", format: "Mach-O-fat", magic: h, offset: 0, deep: "fat", note: "小端 fat" };
  if (has(buf, 0, "4D5A")) {
    if (buf.length >= 0x40) {
      const lf = readHex(buf, 0x3c, 4, true);
      if (Number.isFinite(lf) && lf + 4 <= buf.length && has(buf, lf, "50450000"))
        return { family: "exec", format: "PE", magic: "4D5A+" + hexAt(buf, lf, 4), offset: lf, deep: "pe", note: `e_lfanew=0x${lf.toString(16)}` };
    }
    return { family: "exec", format: "DOS-MZ", magic: "4D5A", offset: 0, deep: "none", note: "未见 PE\\0\\0，纯 DOS 或截断" };
  }
  for (const s of SIGNATURES) {
    if (!has(buf, s.offset, s.magic)) continue;
    if (s.name === "ELF") {
      const bits = buf[4] === 2 ? 64 : buf[4] === 1 ? 32 : 0;
      const en = buf[5] === 1 ? "LE" : buf[5] === 2 ? "BE" : "?";
      return { family: "exec", format: bits ? `ELF${bits}` : "ELF", magic: hexAt(buf, 0, 6), offset: 0, deep: "elf", note: `EI_CLASS=${buf[4]} EI_DATA=${buf[5]}（${bits ? bits + "位 " + en : "字段非法"}）` };
    }
    if (s.name === "ext-superblock" && hexAt(buf, 0x438, 2) !== "EF53") continue;
    return { family: s.family, format: s.name, magic: hexAt(buf, s.offset, s.magic.length / 2), offset: s.offset, deep: s.deep ?? "none", note: s.note ?? "" };
  }
  if (buf.length >= 512 && has(buf, 510, "55AA") && (buf[0] === 0xeb || buf[0] === 0xe9))
    return { family: "fs", format: "boot-sector", magic: hexAt(buf, 0, 3) + "|" + hexAt(buf, 510, 2), offset: 0, deep: "none", note: "jmp 头 + 0xAA55 尾" };
  return UNKNOWN("unmatched", buf, "固定偏移签名未命中，可用 carve 或熵判定");
}

/** 窗口搜索内嵌容器。返回按偏移排序、去重后的命中。 */
export function carve(buf: Buffer, limit = 64, from = 0, to = buf.length): { format: string; offset: number; magic: string }[] {
  const hits: { format: string; offset: number; magic: string }[] = [];
  const end = Math.min(to, buf.length);
  for (const s of SCAN) {
    const n = s.magic.length / 2;
    for (let off = Math.max(0, from); off + n <= end; off++) {
      if (hits.length >= limit) return dedupe(hits);
      if (has(buf, off, s.magic)) hits.push({ format: s.name, offset: off, magic: s.magic });
    }
  }
  return dedupe(hits);
}

function dedupe(list: { format: string; offset: number; magic: string }[]) {
  const seen = new Set<string>();
  const out: { format: string; offset: number; magic: string }[] = [];
  for (const h of list.sort((a, b) => a.offset - b.offset)) {
    const k = h.offset + ":" + h.format;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
  }
  return out;
}

// ---------------------------------------------------------------- 结构解析

export type Section = { name: string; offset: number; size: number; addr: number; type: string; flags: string };
export type Segment = { type: string; offset: number; vaddr: number; filesz: number; memsz: number; flags: string };
export type Parsed = {
  format: string;
  arch: string;
  bits: number;
  endian: "LE" | "BE";
  entry: number;
  base: number;
  type: string;
  sections: Section[];
  segments: Segment[];
  symbols: { count: number; kind: string; sample: string[] }[];
  imports: string[];
  exports: string[];
  libs: string[];
  hardening: Record<string, string>;
  notes: string[];
  /** 实际读到的关键字段原值，引用时作为证据 */
  raw: Record<string, string>;
};

const blank = (format: string): Parsed => ({
  format,
  arch: "",
  bits: 0,
  endian: "LE",
  entry: 0,
  base: 0,
  type: "",
  sections: [],
  segments: [],
  symbols: [],
  imports: [],
  exports: [],
  libs: [],
  hardening: {},
  notes: [],
  raw: {},
});

const hex = (v: number) => (Number.isFinite(v) ? "0x" + v.toString(16) : "missing");

const ELF_MACHINE: Record<number, string> = {
  3: "x86", 8: "MIPS", 10: "PPC", 15: "PA-RISC", 20: "PPC", 21: "SPARC", 22: "SPARC32PLUS",
  40: "ARM", 42: "SuperH", 62: "x86-64", 87: "PPC64", 103: "AArch64", 162: "C-SKY",
  183: "AArch64", 228: "PPC64", 243: "RISC-V", 247: "LC3B?247", 0x1000003e: "x86-64(be)",
};
const ELF_TYPE: Record<number, string> = { 0: "NONE", 1: "REL", 2: "EXEC", 3: "DYN", 4: "CORE" };
const SHT: Record<number, string> = {
  0: "NULL", 1: "PROGBITS", 2: "SYMTAB", 3: "STRTAB", 4: "RELA", 6: "DYNAMIC", 7: "NOTE",
  8: "NOBITS", 9: "REL", 11: "XSYMTAB", 14: "INIT_ARRAY", 15: "FINI_ARRAY", 0x6ffffffb: "GNU_HASH", 0x6ffffff9: "GNU_LIB",
};
const PT: Record<number, string> = {
  0: "NULL", 1: "LOAD", 2: "DYNAMIC", 3: "INTERP", 4: "NOTE", 6: "TLS", 0x6474e550: "GNU_EH_FRAME",
  0x6474e551: "GNU_STACK", 0x6474e552: "GNU_RELRO", 0x6474e553: "GNU_PROPERTY",
};

/** ELF 32/64、LE/BE。只读实际存在的字段，越界记 missing。 */
export function parseElf(buf: Buffer): Parsed {
  const p = blank("ELF");
  if (!buf || buf.length < 16 || buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    p.notes.push("e_ident 非 7F454C46，未解析");
    return p;
  }
  const bits = buf[4] === 2 ? 64 : buf[4] === 1 ? 32 : 0;
  const le = buf[5] !== 2;
  p.bits = bits;
  p.endian = le ? "LE" : "BE";
  if (!bits) {
    p.notes.push(`EI_CLASS=${buf[4]} 非法，停止`);
    return p;
  }
  const w = bits === 64 ? 8 : 4;
  const g = (off: number, len: 1 | 2 | 4 | 8) => readHex(buf, off, len, le);
  const sz = bits === 64 ? 64 : 52;
  if (buf.length < sz) {
    p.notes.push(`文件 ${buf.length}B 小于 ${bits} 位头 ${sz}B，截断`);
    return p;
  }
  const et = g(16, 2);
  p.type = ELF_TYPE[et] ?? "type" + et;
  p.arch = ELF_MACHINE[g(18, 2)] ?? "machine" + g(18, 2);
  p.entry = g(bits === 64 ? 24 : 28, w);
  const phoff = g(bits === 64 ? 32 : 32, w);
  const shoff = g(bits === 64 ? 40 : 36, w);
  const phentsize = g(54, 2) || (bits === 64 ? 56 : 32);
  const phnum = g(56, 2);
  const shentsize = g(58, 2) || (bits === 64 ? 64 : 40);
  const shnum = g(60, 2);
  const shstrndx = g(62, 2);
  p.raw = {
    e_ident: hexAt(buf, 0, 16),
    e_type: hex(et) + "(" + p.type + ")",
    e_machine: hex(g(18, 2)) + "(" + p.arch + ")",
    e_entry: hex(p.entry),
    e_phoff: hex(phoff),
    e_shoff: hex(shoff),
    e_flags: hex(g(bits === 64 ? 48 : 40, 4)),
    e_phnum: String(phnum),
    e_shnum: String(shnum),
    e_shstrndx: String(shstrndx),
  };
  p.base = Number.isFinite(phoff) && phoff > 0 ? 0 : 0;

  // 节名表
  let strtab = "";
  const shBase = (i: number) => shoff + i * shentsize;
  const sh = (i: number) => {
    const o = shBase(i);
    const is64 = bits === 64;
    return {
      name: g(o, 4),
      type: g(o + 4, 4),
      flags: g(o + 8, is64 ? 8 : 4),
      addr: g(o + (is64 ? 16 : 12), w),
      offset: g(o + (is64 ? 24 : 16), w),
      size: g(o + (is64 ? 32 : 20), w),
      link: g(o + (is64 ? 40 : 24), 4),
      info: g(o + (is64 ? 44 : 28), 4),
      align: g(o + (is64 ? 48 : 32), w),
      entsize: g(o + (is64 ? 56 : 36), w),
    };
  };
  const usable = shnum > 0 && shnum <= 65535 && Number.isFinite(shoff) && shoff > 0 && shoff < buf.length;
  if (!usable) p.notes.push(`e_shoff/e_shnum 不可用（shoff=${hex(shoff)} shnum=${shnum}），节表未解析`);
  const sname = (i: number) => {
    if (!strtab || !Number.isFinite(i)) return "";
    const z = strtab.indexOf("\0", i);
    return strtab.slice(i, z < 0 ? undefined : z);
  };
  if (usable) {
    const s0 = sh(shstrndx);
    if (Number.isFinite(s0.offset) && s0.offset > 0 && s0.offset < buf.length)
      strtab = buf.subarray(s0.offset, Math.min(buf.length, s0.offset + (s0.size || 0x10000))).toString("latin1");
    for (let i = 0; i < shnum; i++) {
      const s = sh(i);
      if (!Number.isFinite(s.offset) || s.offset > buf.length) continue;
      p.sections.push({
        name: sname(s.name),
        offset: s.offset,
        size: s.size,
        addr: s.addr,
        type: SHT[s.type] ?? "0x" + s.type.toString(16),
        flags: Number.isFinite(s.flags) ? s.flags.toString(16) : "missing",
      });
    }
    // 符号表
    for (const s of p.sections) {
      if (s.type !== "SYMTAB" && s.type !== "XSYMTAB" && s.type !== "DYNSYM" && !(s.type.startsWith("0x") && parseInt(s.type.slice(2), 16) === 12))
        continue;
      const esz = bits === 64 ? 24 : 16;
      const n = s.size / esz;
      const sample: string[] = [];
      const kind = s.type === "DYNSYM" || parseInt(s.type.slice(2) ?? "0", 16) === 12 ? "dynsym" : "symtab";
      for (let i = 0; i < n && sample.length < 4096; i++) {
        const o = s.offset + i * esz;
        const nm = g(o, 4);
        const named = sname(nm);
        if (named) sample.push(named);
      }
      p.symbols.push({ count: Math.floor(n), kind, sample });
    }
    const all = p.symbols.flatMap((s) => s.sample);
    if (all.length) {
      p.exports = all.filter((n) => !n.startsWith("_") || n.startsWith("__libc")).slice(0, 512);
      p.hardening.canary = all.includes("__stack_chk_fail") ? "有 __stack_chk_fail" : "未见 __stack_chk_fail";
      p.hardening.fortify = all.filter((n) => n.endsWith("_chk")).slice(0, 16).join(",") || "未见 _chk 系列";
    }
  }

  // 段表
  const segUsable = phnum > 0 && phnum <= 65535 && Number.isFinite(phoff) && phoff > 0 && phoff < buf.length;
  if (!segUsable) p.notes.push(`e_phoff/e_phnum 不可用（phoff=${hex(phoff)} phnum=${phnum}），段表未解析`);
  let stack = -1,
    relro = false,
    interp = "";
  if (segUsable) {
    for (let i = 0; i < phnum; i++) {
      const o = phoff + i * phentsize;
      const t = g(o, 4);
      const is64 = bits === 64;
      const ent = {
        type: PT[t] ?? "0x" + t.toString(16),
        offset: g(o + (is64 ? 8 : 4), w),
        vaddr: g(o + (is64 ? 16 : 8), w),
        filesz: g(o + (is64 ? 32 : 16), w),
        memsz: g(o + (is64 ? 40 : 20), w),
        flags: String(g(o + (is64 ? 4 : 24), 4) >>> 0),
      };
      p.segments.push({ ...ent, flags: segFlags(Number.isFinite(+ent.flags) ? +ent.flags : NaN) });
      if (t === 0x6474e551) stack = Number.isFinite(+ent.flags) ? +ent.flags : 0;
      if (t === 0x6474e552) relro = true;
      if (t === 3 && Number.isFinite(ent.offset)) {
        const raw = buf.subarray(ent.offset, ent.offset + (ent.filesz || 0)).toString("latin1");
        interp = raw.indexOf("\0") >= 0 ? raw.slice(0, raw.indexOf("\0")) : raw;
      }
      if (t === 2 && Number.isFinite(ent.offset)) p.libs.push(...dynamic(buf, ent.offset, ent.filesz, le, w, bits).libs);
    }
    p.hardening.pie = et === 3 ? "DYN（PIE 或共享对象）" : et === 2 ? "EXEC（非 PIE）" : "其他";
    p.hardening.nx = stack < 0 ? "无 PT_GNU_STACK（依赖默认）" : stack & 1 ? "PT_GNU_STACK 可执行" : "PT_GNU_STACK 不可执行（NX）";
    p.hardening.relro = relro ? "PT_GNU_RELRO 存在" : "无 PT_GNU_RELRO";
    if (interp) p.hardening.interp = interp;
  }
  p.notes.push(`${bits}位 ${p.endian} ${p.type} ${p.arch} 节 ${p.sections.length} 段 ${p.segments.length} 符号表 ${p.symbols.map((s) => s.kind + ":" + s.count).join("/") || "无"}`);
  return p;
}

function segFlags(f: number): string {
  if (!Number.isFinite(f)) return "missing";
  return (f & 4 ? "R" : "-") + (f & 2 ? "W" : "-") + (f & 1 ? "X" : "-");
}

/** ELF 动态段：DT_NEEDED 与 BIND_NOW 等，按 entsize 遍历到 DT_NULL。 */
function dynamic(buf: Buffer, off: number, len: number, le: boolean, w: number, bits: number) {
  const libs: string[] = [];
  if (!Number.isFinite(off) || off <= 0 || off >= buf.length) return { libs };
  const esz = w === 8 ? 16 : 8;
  let straddr = NaN;
  const items = Math.floor((Number.isFinite(len) && len > 0 ? len : 0x800) / esz);
  for (let i = 0; i < items && i < 4096; i++) {
    const o = off + i * esz;
    const tag = readHex(buf, o, 8, le) & 0xffffffff;
    const val = readHex(buf, o + w, w, le);
    if (tag === 0) break;
    if (tag === 5) straddr = val;
    if (tag === 1) {
      if (Number.isFinite(straddr) && Number.isFinite(val)) {
        const s = cstr(buf, straddr + val);
        if (s) libs.push(s);
      } else libs.push("DT_NEEDED(strtab 未定位)");
    }
  }
  return { libs };
}

function cstr(buf: Buffer, off: number): string {
  if (!Number.isFinite(off) || off < 0 || off >= buf.length) return "";
  const z = buf.indexOf(0, off);
  return buf.subarray(off, z < 0 ? Math.min(buf.length, off + 256) : z).toString("latin1");
}

const PE_MACHINE: Record<number, string> = {
  0x014c: "x86", 0x8664: "x86-64", 0x01c0: "ARM", 0x01c4: "ARM(v7)", 0xaa64: "ARM64",
  0x01c2: "ARM64(EC)", 0x8086: "x86(兼容)", 0x200: "IA64", 0x9041: "M32R", 0xc0ee: "EBC", 0x0ebc: "RISC-V32",
  0x5032: "RISC-V32(be)", 0x5064: "RISC-V64", 0x5128: "RISC-V128",
};
const PE_DIR = ["EXPORT", "IMPORT", "RESOURCE", "EXCEPTION", "CERT", "BASERELOC", "DEBUG", "ARCH", "GLOBALPTR", "TLS", "LOAD_CONFIG", "BOUND", "IAT", "COR20"];
const PE_CHARS = [
  [0x0001, "RELOCS_STRIPPED"], [0x0020, "EXEC_IMAGE"], [0x0040, "LINENUMS"], [0x0080, "DEBUG_STRIPPED"],
  [0x0100, "REM_RUNABLE"], [0x0200, "NET_RUN_FROM_SWAP"], [0x1000, "UP_SYSTEM_ONLY"], [0x2000, "DLL"],
  [0x0002, "NO_ENTRY"], [0x0008, "AGGRESSIVE_WS"], [0x0010, "LARGE_ADDR_AWARE"], [0x0004, "LINE_NUMS_STRIPPED"],
];
const PE_DLL = [
  [0x0001, "HIGH_ENTROPY_VA"], [0x0020, "DYNAMIC_BASE(ASLR)"], [0x0040, "FORCE_INTEGRITY"], [0x0080, "NO_ISOLATION"],
  [0x0100, "NX_COMPAT(DEP)"], [0x0200, "NO_SEH"], [0x0400, "NO_BIND"], [0x0800, "APPCONTAINER"],
  [0x1000, "WDM_DRIVER"], [0x2000, "GUARD_CF"], [0x4000, "TERMINAL_SERVER_AWARE"], [0x0010, "XBOX_CODE_COMPAT"],
];
const SEC_FLAGS = (f: number) =>
  (f & 0x04000000 ? "DISCARDABLE" : "") + (f & 0x02000000 ? "NOT_PAGED" : "") + (f & 0x01000000 ? "PAGED" : "") +
  (f & 0x00800000 ? "INIT" : "") + (f & 0x00400000 ? "UNINIT_DATA" : "") + (f & 0x00200000 ? "IDENTICAL" : "") +
  (f & 0x00000020 ? "CNT_CODE" : "") + (f & 0x00000040 ? "CNT_INIT" : "") + (f & 0x00000080 ? "CNT_UNINIT" : "") +
  (f & 0x08000000 ? "RD" : "") + (f & 0x20000000 ? "EX" : "") + (f & 0x40000000 ? "WR" : "");

/** PE/COFF（含 PE32 与 PE32+）。RVA 一律经节表反查为文件偏移。 */
export function parsePe(buf: Buffer): Parsed {
  const p = blank("PE");
  if (!buf || buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) {
    p.notes.push("缺 DOS MZ 头，未解析");
    return p;
  }
  const lf = readHex(buf, 0x3c, 4, true);
  if (!Number.isFinite(lf) || lf + 24 >= buf.length || !has(buf, lf, "50450000")) {
    p.notes.push(`e_lfanew=${hex(lf)} 处未见 PE\\0\\0，可能是纯 DOS 或截断`);
    return p;
  }
  const coff = lf + 4;
  const machine = readHex(buf, coff, 2, true);
  const nsec = readHex(buf, coff + 2, 2, true);
  const syms = readHex(buf, coff + 12, 4, true);
  const optSize = readHex(buf, coff + 16, 2, true);
  const chars = readHex(buf, coff + 18, 2, true);
  const opt = coff + 20;
  const magic = readHex(buf, opt, 2, true);
  const plus = magic === 0x20b;
  if (magic !== 0x10b && magic !== 0x20b) {
    p.notes.push(`OptionalHeader.Magic=0x${magic.toString(16)} 非 PE32/PE32+，停止`);
    return p;
  }
  p.bits = plus ? 64 : 32;
  p.endian = "LE";
  p.arch = PE_MACHINE[machine] ?? "machine 0x" + machine.toString(16);
  p.format = plus ? "PE32+" : "PE32";
  p.entry = readHex(buf, opt + 16, 4, true);
  p.base = readHex(buf, plus ? opt + 24 : opt + 28, plus ? 8 : 4, true);
  const nDir = readHex(buf, (plus ? opt + 108 : opt + 92), 4, true);
  const dirBase = (plus ? opt + 112 : opt + 96);
  const dirs: Record<string, { rva: number; size: number }> = {};
  for (let i = 0; i < Math.min(nDir, 16); i++) {
    const rva = readHex(buf, dirBase + i * 8, 4, true);
    const size = readHex(buf, dirBase + i * 8 + 4, 4, true);
    if (rva > 0 || size > 0) dirs[PE_DIR[i] ?? "DIR" + i] = { rva, size };
  }
  p.raw = {
    e_lfanew: hex(lf), "PE签名": hexAt(buf, lf, 4), Machine: hex(machine) + "(" + p.arch + ")",    NumberOfSections: String(nsec), TimeDateStamp: hex(readHex(buf, coff + 4, 4, true)),
    PointerToSymbolTable: hex(syms), NumberOfSymbols: hex(readHex(buf, coff + 12, 4, true)),
    SizeOfOptionalHeader: hex(optSize), Magic: hex(magic), Characteristics: hex(chars),
    AddressOfEntryPoint: hex(p.entry), ImageBase: hex(p.base),
    SizeOfImage: hex(readHex(buf, opt + 56, 4, true)), SizeOfHeaders: hex(readHex(buf, opt + 60, 4, true)),
    CheckSum: hex(readHex(buf, opt + 64, 4, true)), DllCharacteristics: hex(readHex(buf, opt + 70, 2, true)),
    NumberOfRvaAndSizes: String(nDir),
  };
  p.type = chars & 0x2000 ? "DLL" : chars & 0x0002 ? "EXE(no entry)" : "EXE";
  const secBase = opt + optSize;
  const rva2off = (rva: number): number => {
    if (!Number.isFinite(rva) || rva <= 0) return NaN;
    for (const s of p.sections) {
      const sz = Math.max(s.size, 0);
      if (rva >= s.addr && rva < s.addr + Math.max(sz, 1)) return Number.isFinite(s.offset) ? s.offset + (rva - s.addr) : NaN;
    }
    return rva < 0x1000 ? rva : NaN;
  };
  if (!Number.isFinite(secBase) || secBase >= buf.length) {
    p.notes.push(`节表偏移 ${hex(secBase)} 越界（文件 ${buf.length}B）`);
    return p;
  }
  for (let i = 0; i < Math.min(nsec, 96); i++) {
    const o = secBase + i * 40;
    if (o + 40 > buf.length) {
      p.notes.push(`节 ${i} 表项 ${o}+40 越界，停止`);
      break;
    }
    const nm = buf.subarray(o, o + 8).toString("latin1").replace(/\0.*$/, "").replace(/^\/(\d+)$/, "strtab+$1");
    p.sections.push({
      name: nm,
      addr: readHex(buf, o + 12, 4, true),
      size: readHex(buf, o + 8, 4, true),
      offset: readHex(buf, o + 20, 4, true),
      type: "raw:" + hex(readHex(buf, o + 16, 4, true)),
      flags: SEC_FLAGS(readHex(buf, o + 36, 4, true)),
    });
  }
  const dll = readHex(buf, opt + 70, 2, true);
  p.hardening.aslr = dll & 0x0020 ? "DYNAMIC_BASE" : "无 DYNAMIC_BASE";
  p.hardening.dep = dll & 0x0100 ? "NX_COMPAT" : "无 NX_COMPAT";
  p.hardening.cfg = dll & 0x2000 ? "GUARD_CF" : "无 GUARD_CF";
  p.hardening.integrity = dll & 0x0040 ? "FORCE_INTEGRITY" : "-";
  p.hardening.seh = dll & 0x0200 ? "NO_SEH" : "-";
  p.notes.push(`${p.format} ${p.arch} 节 ${p.sections.length} 目录 ${Object.keys(dirs).length} DllChars=0x${(dll >>> 0).toString(16)}`);

  // 导入表
  const imp = dirs.IMPORT;
  if (imp) {
    const io = rva2off(imp.rva);
    for (let d = 0; d < 256 && Number.isFinite(io); d++) {
      const base = io + d * 20;
      if (base + 20 > buf.length) break;
      const intRva = readHex(buf, base, 4, true);
      const nameRva = readHex(buf, base + 12, 4, true);
      const firstRva = readHex(buf, base + 16, 4, true);
      if (!intRva && !nameRva && !firstRva) break;
      const dn = rva2off(nameRva);
      const dllName = Number.isFinite(dn) ? cstr(buf, dn) : "";
      if (!dllName) continue;
      let thunk = Number.isFinite(intRva) && intRva ? rva2off(intRva) : rva2off(firstRva);
      const names: string[] = [];
      for (let i = 0; i < 4096 && Number.isFinite(thunk); i++) {
        const v = readHex(buf, thunk + i * (plus ? 8 : 4), plus ? 8 : 4, true);
        if (!Number.isFinite(v) || v === 0) break;
        if (v & (plus ? 0x8000_0000_0000_0000 : 0x8000_0000)) {
          names.push(dllName + "#" + (v & 0xffff));
          continue;
        }
        const no = rva2off(v);
        if (!Number.isFinite(no) || no + 2 > buf.length) continue;
        const fn = cstr(buf, no + 2);
        if (fn) names.push(dllName + "!" + fn);
      }
      p.imports.push(...names.slice(0, 2048));
      if (!p.libs.includes(dllName)) p.libs.push(dllName);
    }
  }
  // 导出表
  const exp = dirs.EXPORT;
  if (exp) {
    const eo = rva2off(exp.rva);
    if (Number.isFinite(eo) && eo + 40 <= buf.length) {
      const nn = readHex(buf, eo + 24, 4, true);
      const namesRva = readHex(buf, eo + 32, 4, true);
      const en = rva2off(namesRva);
      p.exports = [
        `DLL=${cstr(buf, rva2off(readHex(buf, eo + 12, 4, true))) || "?"} Base=${readHex(buf, eo + 16, 4, true)} NumberOfFunctions=${readHex(buf, eo + 20, 4, true)} NumberOfNames=${nn}`,
      ];
      const list: string[] = [];
      for (let i = 0; i < Math.min(nn, 8192) && Number.isFinite(en); i++) {
        const so = rva2off(readHex(buf, en + i * 4, 4, true));
        const nm = Number.isFinite(so) ? cstr(buf, so) : "";
        if (nm) list.push(nm);
      }
      p.exports.push(...list);
    }
  }
  // TLS 回调
  const tls = dirs.TLS;
  if (tls) {
    const to = rva2off(tls.rva);
    if (Number.isFinite(to) && to + 24 <= buf.length) {
      const cb = rva2off(readHex(buf, to + (plus ? 24 : 12), plus ? 8 : 4, true));
      let n = 0;
      for (let i = 0; i < 64 && Number.isFinite(cb); i++) {
        const v = readHex(buf, cb + i * (plus ? 8 : 4), plus ? 8 : 4, true);
        if (!Number.isFinite(v) || v === 0) break;
        n++;
      }
      p.hardening.tls_callbacks = String(n);
    }
  }
  if (dirs.COR20 && dirs.COR20.rva) {
    const co = rva2off(dirs.COR20.rva);
    p.hardening.dotnet = Number.isFinite(co) ? `COR20@${hex(dirs.COR20.rva)} size=${dirs.COR20.size}` : "COR20 RVA 不可定位";
    p.notes.push("含 COM 描述符，按 .NET 程序集处理");
  }
  // IMAGE_DEBUG_DIRECTORY 每项 28B：Type@12 SizeOfData@16 AddressOfRawData(RVA)@20 PointerToRawData(文件)@24
  // 只取 Type=2 CodeView：RSDS + 16B GUID + 4B age + NUL 结尾路径
  for (const e of debugEntries(buf, dirs.DEBUG, rva2off)) {
    const at = Number.isFinite(e.pointer) && e.pointer > 0 && e.pointer < buf.length ? e.pointer : e.rvaOff;
    if (!Number.isFinite(at) || at + 24 > buf.length) {
      p.notes.push("CodeView 项数据不可定位，PDB 路径未取");
      continue;
    }
    const sig = hexAt(buf, at, 4);
    if (sig !== "52534453") {
      p.notes.push("Debug 签名 " + sig + " 非 RSDS，PDB 路径未取");
      continue;
    }
    p.libs.push("PDB:" + cstr(buf, at + 24));
    p.raw["debug.guid"] = hexAt(buf, at + 4, 16);
    p.raw["debug.age"] = String(readHex(buf, at + 20, 4, true));
  }
  void syms;
  void chars;
  void PE_CHARS;
  return p;
}

/** PE 调试目录：返回 Type=2（CodeView）项的 RVA 与可定位偏移。 */
function debugEntries(buf: Buffer, dir: { rva: number; size: number } | undefined, rva2off: (r: number) => number) {
  const out: { pointer: number; rvaOff: number }[] = [];
  if (!dir || !dir.rva) return out;
  const base = rva2off(dir.rva);
  if (!Number.isFinite(base) || base <= 0 || base >= buf.length) return out;
  const span = Math.max(dir.size || 0, 28);
  for (let o = base; o + 28 <= buf.length && o < base + span; o += 28) {
    if (readHex(buf, o + 12, 4, true) !== 2) continue;
    out.push({ pointer: readHex(buf, o + 24, 4, true), rvaOff: rva2off(readHex(buf, o + 20, 4, true)) });
  }
  return out;
}

// ---------------------------------------------------------------- Mach-O
// 字段偏移取自 mach-o/loader.h，逐条核对：不认识的 load command 只记名，不猜字段。
const CPU: Record<number, string> = {
  7: "x86", 0x01000007: "x86-64", 12: "ARM", 0x0100000c: "ARM64", 18: "PowerPC", 0x01000012: "PowerPC64",
  0x7000007: "x86(abi)", 0x70000007: "x86-64(abi)", 0x7000000c: "ARM64(abi)",
};
const MTYPE: Record<number, string> = {
  1: "OBJECT", 2: "EXECUTE", 3: "FVMLIB", 4: "CORE", 5: "PRELOAD", 6: "DYLIB", 7: "DYLINKER", 8: "BUNDLE",
  9: "DYLIB_STUB", 10: "DSYM", 11: "KEXT", 12: "FILESET",
};
const LCN: Record<number, string> = {
  0x1: "SEGMENT", 0x2: "SYMTAB", 0x3: "SYMSEG", 0x4: "THREAD", 0x5: "UNIXTHREAD", 0x6: "LOADFVMLIB",
  0x7: "IDFVMLIB", 0x8: "IDENT", 0x9: "FVMFILE", 0xa: "PREPAGE", 0xb: "DYSYMTAB", 0xc: "LOAD_DYLIB",
  0xd: "ID_DYLIB", 0xe: "LOAD_DYLINKER", 0xf: "ID_DYLINKER", 0x10: "PREBOUND_DYLIB", 0x11: "ROUTINES",
  0x12: "SUB_FRAMEWORK", 0x13: "SUB_UMBRELLA", 0x14: "SUB_CLIENT", 0x15: "SUB_LIBRARY", 0x16: "TWOLEVEL_HINTS",
  0x17: "PREBIND_CKSUM", 0x18: "LOAD_WEAK_DYLIB", 0x19: "SEGMENT_64", 0x1a: "ROUTINES_64", 0x1b: "UUID",
  0x1c: "RPATH", 0x1d: "CODE_SIGNATURE", 0x1e: "SEGMENT_SPLIT_INFO", 0x1f: "REEXPORT_DYLIB",
  0x20: "LAZY_LOAD_DYLIB", 0x21: "ENCRYPTION_INFO", 0x22: "DYLD_INFO", 0x24: "VERSION_MIN_MACOSX",
  0x25: "VERSION_MIN_IPHONEOS", 0x26: "FUNCTION_STARTS", 0x27: "DYLD_ENVIRONMENT", 0x29: "DATA_IN_CODE",
  0x2a: "SOURCE_VERSION", 0x2b: "DYLIB_CODE_SIGN_DRS", 0x2c: "ENCRYPTION_INFO_64", 0x2d: "LINKER_OPTION",
  0x2e: "LINKER_OPT_HINT", 0x2f: "VERSION_MIN_TVOS", 0x30: "VERSION_MIN_WATCHOS", 0x31: "NOTE", 0x32: "BUILD_VERSION",
  0x80000018: "LOAD_WEAK_DYLIB", 0x8000001f: "REEXPORT_DYLIB", 0x80000022: "DYLD_INFO_ONLY",
  0x80000028: "MAIN", 0x80000033: "DYLD_EXPORTS_TRIE", 0x80000034: "DYLD_CHAINED_FIXUPS", 0x80000035: "FILESET_ENTRY",
};
const PLATFORM: Record<number, string> = { 1: "macOS", 2: "iOS", 3: "tvOS", 4: "watchOS", 5: "bridgeOS", 6: "macOS", 7: "iOS-macCatalyst", 12: "visionOS" };
const DYLIB_CMDS = [0xc, 0xd, 0x18, 0x1f, 0x80000018, 0x8000001f, 0xe, 0xf, 0x27, 0x10];
const ver = (v: number) => `${(v >> 16) & 0xffff}.${(v >> 8) & 0xff}.${v & 0xff}`;
const prot = (v: number) => (!Number.isFinite(v) ? "?" : (v & 1 ? "r" : "-") + (v & 2 ? "w" : "-") + (v & 4 ? "x" : "-"));

/** Mach-O 32/64，端序由 magic 决定。load command 逐条走，越界即停并记录。 */
export function parseMacho(buf: Buffer): Parsed {
  const p = blank("Mach-O");
  if (!buf || buf.length < 28) {
    p.notes.push("不足 Mach-O 头长度，未解析");
    return p;
  }
  const m = buf.readUInt32BE(0);
  if (![0xfeedface, 0xfeedfacf, 0xcffaedfe, 0xcefaedfe].includes(m >>> 0)) {
    p.notes.push(`magic 0x${(m >>> 0).toString(16)} 非 Mach-O`);
    return p;
  }
  const le = m === 0xfeedface || m === 0xfeedfacf;
  const bits = m === 0xfeedfacf || m === 0xcffaedfe ? 64 : 32;
  const w = bits === 64 ? 8 : 4;
  p.bits = bits;
  p.format = `Mach-O${bits}`;
  p.endian = le ? "LE" : "BE";
  const g = (off: number, len: 1 | 2 | 4 | 8) => readHex(buf, off, len, le);
  const hdr = bits === 64 ? 32 : 28;
  const cpu = g(4, 4);
  p.arch = CPU[cpu >>> 0] ?? "cpu 0x" + ((cpu >>> 0) as number).toString(16);
  const ft = g(12, 4);
  p.type = MTYPE[ft >>> 0] ?? "filetype" + ft;
  p.entry = 0;
  const ncmds = g(16, 4),
    sizeofcmds = g(20, 4);
  p.raw = {
    magic: hexAt(buf, 0, 4),
    cputype: hex(cpu) + "(" + p.arch + ")",
    cpusubtype: hex(g(8, 4)),
    filetype: hex(ft) + "(" + p.type + ")",
    ncmds: String(ncmds),
    sizeofcmds: String(sizeofcmds),
    flags: hex(g(24, 4)),
  };
  if (bits === 64) p.raw.reserved = hex(g(28, 4));
  if (!ncmds || ncmds > 8192 || hdr + 8 > buf.length) {
    p.notes.push(`ncmds=${ncmds} 或头长不合理，仅回头部`);
    return p;
  }
  let strtab = "";
  const syms: { symoff: number; nsyms: number; stroff: number; strsize: number }[] = [];
  let o = hdr;
  for (let i = 0; i < ncmds; i++) {
    if (o + 8 > buf.length) {
      p.notes.push(`cmd ${i} 头越界（o=${hex(o)}），停止遍历`);
      break;
    }
    const cmd = g(o, 4) >>> 0,
      size = g(o + 4, 4) >>> 0;
    if (size < 8 || o + size > buf.length) {
      p.notes.push(`cmd ${i}(${LCN[cmd] ?? cmd.toString(16)}) cmdsize=${size} 越界，停止`);
      break;
    }
    const nm = LCN[cmd] ?? "0x" + cmd.toString(16);
    if (cmd === 0x1 || cmd === 0x19) {
      const is64 = cmd === 0x19;
      const ww = is64 ? 8 : 4;
      const seg = buf.subarray(o + 8, o + 24).toString("latin1").replace(/\0.*$/, "");
      const nsects = g(o + (is64 ? 64 : 48), 4);
      p.segments.push({
        type: "SEG:" + (seg || "(empty)"),
        vaddr: g(o + (is64 ? 24 : 24), ww),
        offset: g(o + (is64 ? 40 : 32), ww),
        filesz: g(o + (is64 ? 48 : 36), ww),
        memsz: g(o + (is64 ? 32 : 28), ww),
        flags: prot(g(o + (is64 ? 56 : 40), 4)) + "/" + prot(g(o + (is64 ? 60 : 44), 4)),
      });
      const esz = is64 ? 80 : 68;
      for (let s = 0; s < nsects && s < 4096; s++) {
        const q = o + (is64 ? 72 : 56) + s * esz;
        if (q + esz > buf.length) {
          p.notes.push(`段 ${seg} 节 ${s} 越界，停止`);
          break;
        }
        p.sections.push({
          name: buf.subarray(q + 16, q + 32).toString("latin1").replace(/\0.*$/, "") + "," + buf.subarray(q, q + 16).toString("latin1").replace(/\0.*$/, ""),
          addr: g(q + 32, ww),
          size: g(q + (is64 ? 40 : 36), ww),
          offset: g(q + (is64 ? 48 : 40), 4),
          type: "seg:" + buf.subarray(q + 16, q + 32).toString("latin1").replace(/\0.*$/, ""),
          flags: hex(g(q + (is64 ? 64 : 56), 4)),
        });
      }
    } else if (cmd === 2) {
      syms.push({ symoff: g(o + 8, 4), nsyms: g(o + 12, 4), stroff: g(o + 16, 4), strsize: g(o + 20, 4) });
    } else if (cmd === 0x1b) {
      p.raw.uuid = hexAt(buf, o + 8, 16);
    } else if (cmd === 0x80000028) {
      p.entry = g(o + 8, 8);
      p.raw["main.entryoff"] = hex(p.entry);
      p.raw["main.stacksize"] = hex(g(o + 16, 8));
    } else if (cmd === 5 || cmd === 4) {
      p.raw["thread.count"] = String((size - 8) / (bits === 64 ? 8 : 4));
      if (cmd === 5) p.entry = g(o + 8 + (bits === 64 ? 16 * 8 : 10 * 4), w);
    } else if (DYLIB_CMDS.includes(cmd)) {
      const no = g(o + 8, 4);
      const s = no >= 8 && o + no < buf.length ? cstr(buf, o + no) : "";
      if (s) {
        const tag = cmd === 0xd ? "" : cmd === 0x1f ? "（reexport）" : cmd === 0x18 || cmd === 0x80000018 ? "（weak）" : "";
        const item = s + tag;
        if (!p.libs.includes(item)) p.libs.push(item);
        if (cmd === 0xd) p.type += "|self=" + s;
      }
    } else if (cmd === 0x32) {
      p.raw.build = `${PLATFORM[g(o + 8, 4)] ?? "platform" + g(o + 8, 4)} min=${ver(g(o + 12, 4))} sdk=${ver(g(o + 16, 4))} ntools=${g(o + 20, 4)}`;
    } else if (cmd === 0x24 || cmd === 0x25 || cmd === 0x2f || cmd === 0x30) {
      p.raw.minos = `${{ 0x24: "macOS", 0x25: "iOS", 0x2f: "tvOS", 0x30: "watchOS" }[cmd]} ${ver(g(o + 8, 4))} sdk ${ver(g(o + 12, 4))}`;
    } else if (cmd === 0x21 || cmd === 0x2c) {
      const idat = cmd === 0x2c ? 16 : 12;
      const cid = g(o + idat, 4);
      p.hardening.crypt = `offset=${g(o + 8, 4)} size=${g(o + 12, 4)} cryptid=${cid}`;
      if (cid === 1) p.notes.push("cryptid=1：加密 Mach-O（Apple 打包，需 decryption）");
    } else if (cmd === 0x22 || cmd === 0x80000022) {
      p.hardening.dyld_info = `rebase@${hex(g(o + 8, 4))}:${g(o + 12, 4)} bind@${hex(g(o + 16, 4))}:${g(o + 20, 4)} lazy@${hex(g(o + 32, 4))}:${g(o + 36, 4)}`;
    } else if (cmd === 0x80000034 || cmd === 0x80000033) {
      p.hardening.chained = `${nm}@${hex(g(o + 8, 4))} size=${g(o + 12, 4)}（dyld3，符号在链里，不在 LC_SYMTAB）`;
    } else if (cmd === 0x1d) {
      p.raw.codesig = `offset=${g(o + 8, 4)} size=${g(o + 12, 4)}`;
    } else if (cmd === 0x1c) {
      const no = g(o + 8, 4);
      if (no && o + no < buf.length) p.libs.push("rpath:" + cstr(buf, o + no));
    }
    o += size;
  }
  for (const e of syms) {
    if (e.stroff > 0 && e.stroff < buf.length)
      strtab = buf.subarray(e.stroff, Math.min(buf.length, e.stroff + Math.max(e.strsize, 0))).toString("latin1");
  }
  for (const e of syms) {
    const esz = bits === 64 ? 16 : 12;
    const sample: string[] = [];
    let defined = 0;
    for (let i = 0; i < e.nsyms && i < 500000; i++) {
      const q = e.symoff + i * esz;
      if (q + esz > buf.length) break;
      const type = g(q + 4, 1);
      if (type && !(type & 0x80)) defined++;
      const sx = g(q, 4);
      const z = strtab.indexOf("\0", sx);
      const name = strtab.slice(sx, z < 0 ? undefined : z);
      if (name && sample.length < 4096) sample.push(name);
    }
    p.symbols.push({ count: e.nsyms, kind: "nlist", sample });
    p.exports = sample.slice(0, 1024);
    p.raw["symtab"] = `symoff=${hex(e.symoff)} nsyms=${e.nsyms} stroff=${hex(e.stroff)} strsize=${e.strsize} 已定义=${defined}`;
  }
  p.notes.push(`${bits}位 ${p.endian} ${p.arch} ${p.type} cmd=${ncmds}/${sizeofcmds}B 段 ${p.segments.length} 节 ${p.sections.length} 符号 ${p.symbols.map((s) => s.count).join("/") || "无"} 库 ${p.libs.length}`);
  return p;
}

/** fat 容器：列出各架构；deep=true 时逐个解析成员。 */
export function parseFat(buf: Buffer, deep = false) {
  const arches: { arch: string; cpu: number; sub: number; offset: number; size: number; align: number }[] = [];
  const members: Parsed[] = [];
  const m = buf && buf.length >= 8 ? buf.readUInt32BE(0) >>> 0 : 0;
  const be = m === 0xcafebabe;
  if (!be && m !== 0xbebafeca) return { arches, note: `magic 0x${m.toString(16)} 非 fat`, members };
  const le = !be;
  const n = be ? buf.readUInt32BE(4) : readHex(buf, 4, 4, le);
  // fat_arch 20B，fat_arch_64 32B：按首个 offset 是否 > 4096 且 n*20 越界来试探 64 位表
  let wide = false;
  if (n > 0 && 8 + n * 20 <= buf.length) {
    const off32 = be ? buf.readUInt32BE(16) : readHex(buf, 16, 4, le);
    const sz32 = be ? buf.readUInt32BE(20) : readHex(buf, 20, 4, le);
    wide = !(off32 > 0 && off32 < buf.length && sz32 > 0 && off32 + sz32 <= buf.length);
  }
  const esz = wide ? 32 : 20;
  for (let i = 0; i < Math.min(n, 64); i++) {
    const o = 8 + i * esz;
    if (o + esz > buf.length) break;
    const cpu = readHex(buf, o, 4, le);
    const sub = readHex(buf, o + 4, 4, le);
    const off = wide ? readHex(buf, o + 8, 8, le) : readHex(buf, o + 8, 4, le);
    const size = wide ? readHex(buf, o + 16, 8, le) : readHex(buf, o + 12, 4, le);
    const align = readHex(buf, o + (wide ? 24 : 16), 4, le);
    arches.push({ arch: CPU[cpu >>> 0] ?? "cpu 0x" + (cpu >>> 0).toString(16), cpu, sub, offset: off, size, align });
    if (deep && Number.isFinite(off) && Number.isFinite(size) && off + size <= buf.length) {
      const q = parseMacho(buf.subarray(off, off + size));
      q.arch = `${q.arch}#fat${i}`;
      members.push(q);
    }
  }
  return { arches, note: `${be ? "大端" : "小端"} fat ${wide ? "64" : "32"} 位表，${n} 个架构，头 ${8 + n * esz}B${deep ? "，成员已解析" : "，成员未解析（deep=false）"}`, members };
}
