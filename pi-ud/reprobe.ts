// 产物取证：只读本机字节，不联网、不执行样本、不写文件。
// 逆向分析里“格式与架构”必须是可定位的字节证据，不能是文档转述。
// 已核实：PE 可选头偏移来自微软 pe-format 原文 L336-L420（偏移相对可选头起始），
// 并与本机 31/31 个 System32 PE32+ 实测一致：NumberOfRvaAndSizes 在 +108，数据目录在 +112，
// Subsystem 在 +68，DllCharacteristics 在 +70；同页 L1832「delay import 在偏移 200」
// 反证 (200-96)/8=13，即目录序 0=Export…12=IAT、13=DelayImport、14=CLR。
// 规范推断：ELF 与 Mach-O 偏移取自各自规范，本机无真实样本，仅用合成夹具验证解析自洽。

import { detect } from "./probe.ts";
import { identify, View } from "./probe-window.ts";

export const MAX_FILE = 32 * 1024 * 1024;
const MAX_TABLE = 4096;

export type Fact = { field: string; value: string; offset: number; length: number };
export type Guess = { claim: string; basis: string; tier: "直接观察" | "规范推断" };
export type Section = { name: string; offset: number; size: number; vaddr: string; entropy: number };
export type Found = { offset: number; text: string; encoding: string };
export type Probe = {
  path: string;
  size: number;
  format: string;
  arch: string;
  bits: number;
  endian: string;
  entry: string;
  facts: Fact[];
  guesses: Guess[];
  sections: Section[];
  strings: Found[];
  notes: string[];
};

const hex = (n: number) => "0x" + n.toString(16);
const slice = (b: Buffer, at: number, len: number) =>
  at >= 0 && at + len <= b.length ? b.subarray(at, at + len) : undefined;
const u8 = (b: Buffer, at: number) => (at >= 0 && at + 1 <= b.length ? b[at] : undefined);
const u16 = (b: Buffer, at: number, be = false) => {
  const s = slice(b, at, 2);
  return s ? (be ? s.readUInt16BE(0) : s.readUInt16LE(0)) : undefined;
};
const u32 = (b: Buffer, at: number, be = false) => {
  const s = slice(b, at, 4);
  return s ? (be ? s.readUInt32BE(0) : s.readUInt32LE(0)) : undefined;
};
const u64 = (b: Buffer, at: number, be = false) => {
  const s = slice(b, at, 8);
  return s ? Number(be ? s.readBigUInt64BE(0) : s.readBigUInt64LE(0)) : undefined;
};
// 名称字段一律可打印化，非 ASCII 丢弃，避免把二进制噪声当作文本证据。
const name = (b: Buffer | undefined, at: number, len = 48) => {
  const s = b && at >= 0 ? slice(b, at, len) : undefined;
  if (!s) return "";
  const end = s.indexOf(0);
  return (end < 0 ? s : s.subarray(0, end)).toString("latin1").replace(/[^\x20-\x7e]/gu, "");
};
const push = (p: Probe, field: string, value: string | number | undefined, offset: number, length: number) => {
  if (value === undefined) {
    p.notes.push(field + " 偏移 " + hex(offset) + " 越界，文件被截断");
    return undefined;
  }
  p.facts.push({ field, value: typeof value === "number" ? hex(value) : value, offset, length });
  return typeof value === "number" ? value : undefined;
};
const text = (value: string | number | undefined, fallback = "未记录") =>
  value === undefined ? fallback : typeof value === "number" ? hex(value) : value;

// 香农熵，bit/byte。大于 7.2 且体积足够时按压缩或加密区处理，属于推断不是结论。
export function entropy(b: Buffer, from = 0, to = b.length): number {
  const start = Math.max(0, Math.min(from, b.length));
  const end = Math.max(start, Math.min(to, b.length));
  const span = end - start;
  if (!span) return 0;
  const hist = new Uint32Array(256);
  const step = span > 1 << 20 ? Math.floor(span / (1 << 20)) : 1;
  let seen = 0;
  for (let i = start; i < end; i += step) {
    hist[b[i]]++;
    seen++;
  }
  let bits = 0;
  for (const c of hist) if (c) bits -= (c / seen) * Math.log2(c / seen);
  return Math.round(bits * 1000) / 1000;
}

const elfMachine: Record<number, string> = {
  2: "SPARC", 3: "x86", 4: "m68k", 8: "MIPS", 15: "Alpha", 20: "PowerPC", 21: "PowerPC64", 22: "S390",
  40: "ARM", 42: "SH", 50: "IA-64", 62: "x86-64", 94: "Xtensa", 183: "AArch64", 190: "CUDA",
  191: "WebAssembly", 243: "RISC-V", 247: "eBPF", 245: "RH850", 250: "LOONGARCH",
};
const elfType: Record<number, string> = { 1: "REL", 2: "EXEC", 3: "DYN", 4: "CORE" };
const elfSection: Record<number, string> = {
  0: "NULL", 1: "PROGBITS", 2: "SYMTAB", 3: "STRTAB", 4: "RELA", 5: "HASH", 6: "DYNAMIC", 7: "NOTE",
  8: "NOBITS", 9: "REL", 10: "SHLIB", 11: "DYNSYM", 14: "INIT_ARRAY", 15: "FINI_ARRAY", 17: "GROUP",
  18: "SYMTAB_SHNDX", 0x6ffffff6: "GNU_HASH", 0x6ffffffd: "GNU_VERDEF", 0x6ffffffe: "GNU_VERNEED",
  0x6fffffff: "GNU_VERSYM",
};
const elfSegment: Record<number, string> = {
  0: "NULL", 1: "LOAD", 2: "DYNAMIC", 3: "INTERP", 4: "NOTE", 5: "SHLIB", 6: "PHDR", 7: "TLS",
  0x6474e550: "GNU_EH_FRAME", 0x6474e551: "GNU_STACK", 0x6474e552: "GNU_RELRO", 0x6474e553: "GNU_PROPERTY",
};
const peMachine: Record<number, string> = {
  0x0: "UNKNOWN", 0x14c: "x86", 0x8664: "x86-64", 0x1c0: "ARM", 0x1c4: "ARMNT", 0xaa64: "ARM64",
  0xebc: "THUMB", 0x200: "IA64", 0x93: "SH3", 0x94: "SH3DSP", 0x98: "SH4", 0x9c: "SH5", 0x1f0: "PPC",
  0x1f1: "PPCFP", 0x5128: "PPCEMBEDDED", 0xc0ee: "EBC",
};
const peDllBits: [number, string][] = [
  [0x20, "HIGH_ENTROPY_VA"], [0x40, "DYNAMIC_BASE"], [0x100, "NX_COMPAT"], [0x200, "NO_ISOLATION"],
  [0x400, "NO_SEH"], [0x800, "NO_BIND"], [0x1000, "WDM_DRIVER"], [0x2000, "TERMINAL_SERVER_AWARE"],
  [0x4000, "GUARD_CF"],
];
const peCoffBits: [number, string][] = [
  [0x1, "RELOCS_STRIPPED"], [0x4, "LINE_NUMS_STRIPPED"], [0x20, "DEBUG_STRIPPED"],
  [0x100, "32BIT_MACHINE"], [0x2000, "DLL"], [0x8000, "LARGE_ADDRESS_AWARE"],
];
const peDirs = ["Export", "Import", "Resource", "Exception", "Certificate", "BaseReloc", "Debug",
  "Architecture", "GlobalPtr", "TLS", "LoadConfig", "BoundImport", "IAT", "DelayImport", "CLR", "Reserved"];
const machoCpu: Record<number, string> = {
  7: "x86", 0x01000007: "x86-64", 12: "ARM", 0x0100000c: "ARM64", 18: "PowerPC", 0x01000012: "PowerPC64",
};
const machoFile: Record<number, string> = {
  1: "OBJECT", 2: "EXECUTE", 4: "CORE", 5: "PRELOAD", 6: "DYLIB", 7: "DYLINKER", 8: "BUNDLE", 13: "KEXT",
};
const LC = {
  SEGMENT: 0x1, SYMTAB: 0x2, DYSYMTAB: 0x3, LOAD_DYLIB: 0xc, ID_DYLIB: 0xd, LOAD_WEAK_DYLIB: 0x18,
  SEGMENT_64: 0x19, UUID: 0x1b, LOAD_UPWARD_DYLIB: 0x80000018, VERSION_MIN_MACOSX: 0x24,
  VERSION_MIN_IPHONEOS: 0x25, SOURCE_VERSION: 0x2a, BUILD_VERSION: 0x32, MAIN: 0x80000028,
};
const LC_DYLIB = new Set([LC.LOAD_DYLIB, LC.ID_DYLIB, LC.LOAD_WEAK_DYLIB, LC.LOAD_UPWARD_DYLIB]);
// 命中即直接观察；未命中不代表不存在，只写入 notes 的“未见特征”。
const marks: [string, string][] = [
  ["UPX!", "UPX 壳"], ["UPX0", "UPX 段"], ["UPX1", "UPX 段"], ["mscoree.dll", ".NET 运行时"],
  ["_CorExeMain", ".NET 入口"], ["_CorDllMain", ".NET 入口"], ["PyInstaller", "PyInstaller"],
  ["_MEIPASS2", "PyInstaller"], ["NullsoftInst", "NSIS"], ["AE_V3_", "AutoIt"], ["TPF0", "Borland"],
  ["GCC: (", "GCC 构建"], ["clang version", "clang 构建"], ["rust_eh_personality", "Rust 运行时"],
  ["runtime.g0", "Go 运行时"], ["GLIBC_", "glibc 版本"], ["libpython", "CPython"], ["Qt5Core", "Qt"],
  ["libstdc++", "libstdc++"], ["KERNEL32.dll", "Win32"], ["ntdll.dll", "NTDLL"],
];

type Table = { name: string; type: number; off: number; size: number; link: number; info: number; entsize: number; addr: number };

function elfTables(b: Buffer, base: number, count: number, wide: boolean, be: boolean, limit: number) {
  const stride = wide ? 64 : 40;
  const out: Table[] = [];
  for (let i = 0; i < Math.min(count, limit); i++) {
    const at = base + i * stride;
    if (at + stride > b.length) {
      out.length = 0;
      return { out, truncated: true, stride };
    }
    out.push({
      name: "",
      type: u32(b, at + 4, be) ?? 0,
      off: (wide ? u64(b, at + 24, be) : u32(b, at + 16, be)) ?? 0,
      size: (wide ? u64(b, at + 32, be) : u32(b, at + 20, be)) ?? 0,
      link: u32(b, at + (wide ? 40 : 24), be) ?? 0,
      info: u32(b, at + (wide ? 44 : 28), be) ?? 0,
      entsize: (wide ? u64(b, at + 56, be) : u32(b, at + 36, be)) ?? 0,
      addr: (wide ? u64(b, at + 16, be) : u32(b, at + 12, be)) ?? 0,
    });
  }
  return { out, truncated: count > limit, stride };
}

function probeElf(b: Buffer, p: Probe) {
  const be = b[5] === 2;
  const wide = b[4] === 2;
  const read = (at: number, size: number) => (size === 8 ? u64(b, at, be) : u32(b, at, be));
  const word = wide ? 8 : 4;
  p.format = "ELF" + (wide ? "64" : "32");
  p.bits = wide ? 64 : 32;
  p.endian = be ? "big" : "little";
  const type = u16(b, 16, be);
  const machine = u16(b, 18, be);
  p.arch = elfMachine[machine ?? -1] ?? "machine " + text(machine);
  push(p, "e_type", elfType[type ?? -1] ?? text(type), 16, 2);
  p.facts.push({ field: "e_machine", value: p.arch + " (" + text(machine) + ")", offset: 18, length: 2 });
  p.entry = text(read(wide ? 24 : 24, word));
  push(p, "e_entry", p.entry, 24, word);
  const phoff = read(wide ? 32 : 28, word) ?? 0;
  const shoff = read(wide ? 40 : 32, word) ?? 0;
  push(p, "e_phoff", phoff, wide ? 32 : 28, word);
  push(p, "e_shoff", shoff, wide ? 40 : 32, word);
  const phnum = u16(b, wide ? 56 : 44, be) ?? 0;
  const shnum = u16(b, wide ? 60 : 48, be) ?? 0;
  const shstrndx = u16(b, wide ? 62 : 50, be) ?? 0;
  const phentsize = u16(b, wide ? 54 : 42, be) ?? 0;
  const shentsize = u16(b, wide ? 58 : 46, be) ?? 0;
  push(p, "e_phnum", phnum, wide ? 56 : 44, 2);
  push(p, "e_shnum", shnum, wide ? 60 : 48, 2);
  push(p, "e_shstrndx", shstrndx, wide ? 62 : 50, 2);
  if ((u16(b, wide ? 52 : 40, be) ?? 0) !== (wide ? 64 : 52))
    p.notes.push("e_ehsize 与 " + p.format + " 规范长度不一致，可能是非标准生成器");
  if (phnum === 0xffff || shnum === 0xffff) p.notes.push("数量使用 SHN_XINDEX 扩展，真实值在 shdr[0].sh_size");
  if (shentsize && shentsize !== (wide ? 64 : 40)) p.notes.push("e_shentsize=" + shentsize + "，按实际步长解析");

  const stride = shentsize || (wide ? 64 : 40);
  void shstrndx;
  const { out: sections, truncated } = elfTables(b, shoff, shnum, wide, be, MAX_TABLE);
  if (truncated) p.notes.push("节头超过 " + MAX_TABLE + " 项，只解析前 " + MAX_TABLE + " 项");
  const strtab = sections[shstrndx];
  sections.forEach((s, i) => {
    s.name = (strtab ? name(b, strtab.off + (u32(b, shoff + i * stride, be) ?? 0), 40) : "") ||
      elfSection[s.type] || "section";
    if (s.size > 0 && s.off + s.size <= b.length)
      p.sections.push({ name: s.name, offset: s.off, size: s.size, vaddr: hex(s.addr), entropy: entropy(b, s.off, s.off + Math.min(s.size, 1 << 20)) });
  });
  const symtab = sections.find((s) => s.type === 2);
  const dynsym = sections.find((s) => s.type === 11);
  const listed = symtab ?? dynsym;
  const strOf = (t: Table) => {
    const s = sections[t.link];
    return s && s.type === 3 ? s : undefined;
  };
  if (listed) {
    const step = listed.entsize || (wide ? 24 : 16);
    const strings = strOf(listed);
    const total = Math.floor(listed.size / step);
    const found: string[] = [];
    for (let i = 0; i < Math.min(total, 300); i++) {
      const at = listed.off + i * step;
      const info = u8(b, at + (wide ? 4 : 12));
      const label = strings ? name(b, strings.off + (u32(b, at, be) ?? 0), 40) : "";
      if (label && info !== undefined && (info >> 4) !== 0) found.push(label);
    }
    p.guesses.push({
      claim: (symtab ? ".symtab" : ".dynsym") + " 共 " + total + " 项，前 " + found.length + " 个具名条目：" +
        (found.slice(0, 24).join(", ") || "无"),
      basis: "偏移 " + hex(listed.off) + "，条目 " + hex(step) + " 字节，字符串表 " + text(strings ? hex(strings.off) : "缺失"),
      tier: "直接观察",
    });
  } else p.guesses.push({ claim: "无 .symtab，函数名只能靠动态符号或字符串推断", basis: "节头表未出现 SHT_SYMTAB", tier: "直接观察" });
  if (!symtab) p.guesses.push({ claim: "可能已 strip 或仅存动态符号", basis: "缺 SHT_SYMTAB，" + (dynsym ? "存在 SHT_DYNSYM" : "也无 SHT_DYNSYM"), tier: "规范推断" });

  const dyn = sections.find((s) => s.type === 6);
  if (dyn) {
    const step = wide ? 16 : 8;
    const strings = strOf(dyn);
    const needed: string[] = [];
    for (let i = 0; i < Math.floor(dyn.size / step); i++) {
      const at = dyn.off + i * step;
      const tag = (wide ? u64(b, at, be) : u32(b, at, be)) ?? 0;
      if (tag === 0) break;
      if (tag === 1) needed.push((strings ? name(b, strings.off + (read(at + word, word) ?? 0), 40) : "") || "?");
    }
    p.facts.push({ field: "DT_NEEDED", value: needed.slice(0, 24).join(", ") || "无", offset: dyn.off, length: dyn.size });
  }
  const ph: string[] = [];
  for (let i = 0; i < Math.min(phnum, 64); i++) {
    const at = phoff + i * (phentsize || (wide ? 56 : 32));
    if (at + (wide ? 56 : 32) > b.length) break;
    const kind = u32(b, at, be) ?? 0;
    const off = (wide ? u64(b, at + 8, be) : u32(b, at + 4, be)) ?? 0;
    const size = (wide ? u64(b, at + 32, be) : u32(b, at + 16, be)) ?? 0;
    ph.push(elfSegment[kind] ?? hex(kind));
    if (kind === 3) p.facts.push({ field: "PT_INTERP", value: name(b, off, 64) || "越界", offset: off, length: size });
  }
  p.facts.push({ field: "程序头", value: ph.slice(0, 24).join(", ") || "无", offset: phoff, length: phnum * (phentsize || 56) });
}


// PE：偏移已对微软 pe-format 原文与本机真实 PE32+ 双向核对，见文件头。
function probePe(b: Buffer, p: Probe, lfanew: number) {
  const machine = u16(b, lfanew + 4) ?? 0;
  const nsec = u16(b, lfanew + 6) ?? 0;
  const coff = u16(b, lfanew + 22) ?? 0;
  const optSize = u16(b, lfanew + 20) ?? 0;
  const opt = lfanew + 24;
  const magic = u16(b, opt) ?? 0;
  const wide = magic === 0x20b;
  const word = wide ? 8 : 4;
  p.format = wide ? "PE32+" : magic === 0x10b ? "PE32" : "PE(magic " + hex(magic) + ")";
  p.bits = wide ? 64 : 32;
  p.endian = "little";
  p.arch = peMachine[machine] ?? "machine " + hex(machine);
  push(p, "e_lfanew", lfanew, 0x3c, 4);
  p.facts.push({ field: "Machine", value: p.arch + " (" + hex(machine) + ")", offset: lfanew + 4, length: 2 });
  push(p, "NumberOfSections", nsec, lfanew + 6, 2);
  push(p, "TimeDateStamp", u32(b, lfanew + 8), lfanew + 8, 4);
  push(p, "PointerToSymbolTable", u32(b, lfanew + 12), lfanew + 12, 4);
  push(p, "NumberOfSymbols", u32(b, lfanew + 16), lfanew + 16, 4);
  push(p, "SizeOfOptionalHeader", optSize, lfanew + 20, 2);
  p.facts.push({ field: "Characteristics", value: peCoffBits.filter(([m]) => coff & m).map(([, s]) => s).join("|") || hex(coff), offset: lfanew + 22, length: 2 });
  push(p, "ImageBase", wide ? u64(b, opt + 24) : u32(b, opt + 28), wide ? 24 : 28, word);
  p.entry = hex(u32(b, opt + 16) ?? 0);
  push(p, "AddressOfEntryPoint", u32(b, opt + 16), opt + 16, 4);
  push(p, "SectionAlignment", u32(b, opt + 32), opt + 32, 4);
  push(p, "FileAlignment", u32(b, opt + 36), opt + 36, 4);
  push(p, "SizeOfImage", u32(b, opt + 56), opt + 56, 4);
  push(p, "SizeOfHeaders", u32(b, opt + 60), opt + 60, 4);
  push(p, "CheckSum", u32(b, opt + 64), opt + 64, 4);
  push(p, "Subsystem", u16(b, opt + 68), opt + 68, 2);
  const dll = u16(b, opt + 70) ?? 0;
  p.facts.push({ field: "DllCharacteristics", value: peDllBits.filter(([m]) => dll & m).map(([, s]) => s).join("|") || hex(dll), offset: opt + 70, length: 2 });
  push(p, "SizeOfStackReserve", wide ? u64(b, opt + 72) : u32(b, opt + 72), opt + 72, word);
  push(p, "SizeOfHeapReserve", wide ? u64(b, opt + 88) : u32(b, opt + 80), opt + (wide ? 88 : 80), word);
  const nrd = u32(b, opt + (wide ? 108 : 92)) ?? 0;
  push(p, "NumberOfRvaAndSizes", nrd, opt + (wide ? 108 : 92), 4);
  const dirs = opt + (wide ? 112 : 96);
  if (optSize !== (wide ? 240 : 224) && nrd === 16)
    p.notes.push("SizeOfOptionalHeader=" + optSize + "，与 " + p.format + " 常见的 " + (wide ? 240 : 224) + " 不同");

  const map: { ptr: number; va: number; size: number }[] = [];
  const secBase = opt + optSize;
  for (let i = 0; i < Math.min(nsec, MAX_TABLE); i++) {
    const at = secBase + i * 40;
    if (at + 40 > b.length) {
      p.notes.push("段表在第 " + i + " 项越界，文件被截断或 SizeOfOptionalHeader 不符");
      break;
    }
    const va = u32(b, at + 12) ?? 0;
    const vs = u32(b, at + 8) ?? 0;
    const ptr = u32(b, at + 20) ?? 0;
    const ps = u32(b, at + 16) ?? 0;
    map.push({ ptr, va, size: Math.max(vs, ps) });
    p.sections.push({
      name: name(b, at, 8) || "section" + i, offset: ptr, size: ps, vaddr: hex(va),
      entropy: ps ? entropy(b, ptr, ptr + Math.min(ps, 1 << 20)) : 0,
    });
  }
  if (nsec > MAX_TABLE) p.notes.push("段数超过 " + MAX_TABLE + "，只解析前 " + MAX_TABLE + " 项");
  const file = (r: number) => {
    for (const s of map) if (r >= s.va && r < s.va + Math.max(1, s.size)) return s.ptr + (r - s.va);
    return -1;
  };
  for (let i = 0; i < Math.min(nrd, 16); i++) {
    const r = u32(b, dirs + i * 8) ?? 0;
    if (!r) continue;
    const to = file(r);
    p.facts.push({
      field: "目录 " + peDirs[i], value: "rva " + hex(r) + " size " + hex(u32(b, dirs + i * 8 + 4) ?? 0) +
        (to >= 0 ? " → 文件 " + hex(to) : " → 不在任何段内"), offset: dirs + i * 8, length: 8,
    });
  }
  const impRva = u32(b, dirs + 8) ?? 0;
  const impOff = file(impRva);
  if (impOff >= 0) {
    const dlls: string[] = [], calls: string[] = [];
    for (let i = 0; i < 64; i++) {
      const d = impOff + i * 20;
      const orig = u32(b, d) ?? 0, nm = u32(b, d + 12) ?? 0, first = u32(b, d + 16) ?? 0;
      if (!orig && !nm && !first) break;
      const dn = nm ? name(b, file(nm), 40) : "";
      if (dn) dlls.push(dn);
      let th = orig ? file(orig) : -1;
      if (th < 0) th = file(first);
      const got: string[] = [];
      while (th >= 0 && got.length < 12) {
        const e = wide ? u64(b, th) ?? 0 : u32(b, th) ?? 0;
        th += word;
        if (!e) break;
        if (e >= (wide ? 2 ** 63 : 0x8000_0000)) {
          // 序号形式：高位标志置位，低 16 位是导出序号。u64 已经转成 Number，不能再走 BigInt 位运算。
          got.push("#" + (e % 0x10000));
          continue;
        }
        // IMAGE_IMPORT_BY_NAME = { WORD Hint; CHAR Name[] }，取名字要跳过 2 字节 Hint。
        const into = file(Number(e));
        const t = into >= 0 ? name(b, into + 2, 40) : "";
        if (!t) break;
        got.push(t);
      }
      if (dn && got.length) calls.push(dn.replace(".dll", "") + ": " + got.join(" "));
    }
    p.guesses.push({
      claim: "导入 " + (dlls.length || "0") + " 个模块：" + (dlls.join(", ") || "无") +
        (calls.length ? "\n   " + calls.join("\n   ") : ""),
      basis: "IMAGE_DIRECTORY_ENTRY_IMPORT rva " + hex(impRva) + " @文件 " + hex(impOff), tier: "直接观察",
    });
  } else if (impRva) p.notes.push("导入表 rva " + hex(impRva) + " 无法映射，段表可能被改或地址被混淆");
  const expRva = u32(b, dirs) ?? 0, expOff = file(expRva);
  if (expOff >= 0) {
    const nn = u32(b, expOff + 24) ?? 0, nf = u32(b, expOff + 20) ?? 0;
    const names = file(u32(b, expOff + 32) ?? 0), funcs = file(u32(b, expOff + 28) ?? 0), ords = file(u32(b, expOff + 36) ?? 0);
    const list: string[] = [];
    for (let i = 0; names >= 0 && funcs >= 0 && i < Math.min(nn, 48); i++) {
      const fn = name(b, file(u32(b, names + i * 4) ?? 0), 40);
      const ord = ords >= 0 ? u16(b, ords + i * 2) ?? 0 : i;
      const ea = file(u32(b, funcs + ord * 4) ?? 0);
      if (fn) list.push(fn + (ea >= 0 ? "@" + hex(ea) : ""));
    }
    p.guesses.push({
      claim: "导出 " + nn + " 个名称（函数 " + nf + "），模块名 " + (name(b, file(u32(b, expOff + 12) ?? 0), 40) || "未记录") +
        "：" + (list.slice(0, 24).join(", ") || "名称表不可读"),
      basis: "IMAGE_EXPORT_DIRECTORY rva " + hex(expRva) + " @文件 " + hex(expOff), tier: "直接观察",
    });
  }
  const clr = u32(b, dirs + 14 * 8) ?? 0;
  if (clr) p.guesses.push({ claim: ".NET 元数据头 rva " + hex(clr) + "，运行时版本 " + hex(u16(b, file(clr) + 4) ?? 0) + "." + hex(u16(b, file(clr) + 6) ?? 0), basis: "目录 14 CLR Runtime Header", tier: "直接观察" });
}

// Mach-O：偏移取自规范，本机无真实样本，只用合成夹具验证解析自洽。
function probeMacho(b: Buffer, p: Probe, at: number, be: boolean, wide: boolean) {
  const cpu = u32(b, at + 4, be) ?? 0;
  const sub = u32(b, at + 8, be) ?? 0;
  const ft = u32(b, at + 12, be) ?? 0;
  const ncmds = u32(b, at + 16, be) ?? 0;
  const sizeofcmds = u32(b, at + 20, be) ?? 0;
  p.format = "Mach-O" + (wide ? "64" : "32");
  p.bits = wide ? 64 : 32;
  p.endian = be ? "big" : "little";
  p.arch = machoCpu[cpu] ?? "cputype " + hex(cpu);
  p.facts.push({ field: "filetype", value: machoFile[ft] ?? hex(ft), offset: at + 12, length: 4 });
  p.facts.push({ field: "cpusubtype", value: hex(sub), offset: at + 8, length: 4 });
  push(p, "ncmds", ncmds, at + 16, 4);
  const dylibs: string[] = [];
  let sym: { off: number; n: number; str: number; strSize: number } | undefined;
  let lc = at + (wide ? 32 : 28);
  const stop = lc + sizeofcmds;
  for (let i = 0; i < Math.min(ncmds, 512) && stop <= b.length; i++) {
    const cmd = u32(b, lc, be) ?? 0;
    const size = u32(b, lc + 4, be) ?? 0;
    if (!size) break;
    if (cmd === LC.SEGMENT || cmd === LC.SEGMENT_64) {
      const big = cmd === LC.SEGMENT_64;
      const seg = name(b, lc + 8, 16);
      const addr = (big ? u64(b, lc + 24, be) : u32(b, lc + 24, be)) ?? 0;
      const off = (big ? u64(b, lc + 40, be) : u32(b, lc + 32, be)) ?? 0;
      const fsz = (big ? u64(b, lc + 48, be) : u32(b, lc + 36, be)) ?? 0;
      const nsects = u32(b, lc + (big ? 64 : 48), be) ?? 0;
      p.facts.push({ field: "段 " + (seg || "?"), value: "addr " + hex(addr) + " off " + hex(off) + " size " + hex(fsz) + " 节 " + nsects, offset: lc, length: size });
      const stride = big ? 80 : 68;
      for (let k = 0; k < Math.min(nsects, 128); k++) {
        const sAt = lc + (big ? 72 : 56) + k * stride;
        const sect = name(b, sAt, 16);
        const sAddr = (big ? u64(b, sAt + 32, be) : u32(b, sAt + 32, be)) ?? 0;
        const sSize = (big ? u64(b, sAt + 40, be) : u32(b, sAt + 36, be)) ?? 0;
        const sOff = u32(b, sAt + (big ? 48 : 40), be) ?? 0;
        if (sSize && sOff + sSize <= b.length)
          p.sections.push({ name: (seg || "?") + "," + (sect || "?"), offset: sOff, size: sSize, vaddr: hex(sAddr), entropy: entropy(b, sOff, sOff + Math.min(sSize, 1 << 20)) });
      }
    }
    if (LC_DYLIB.has(cmd)) {
      const dn = name(b, lc + (u32(b, lc + 8, be) ?? 0), 96);
      if (dn) dylibs.push((cmd === LC.ID_DYLIB ? "自身 " : "") + dn);
    }
    if (cmd === LC.SYMTAB) sym = { off: u32(b, lc + 8, be) ?? 0, n: u32(b, lc + 12, be) ?? 0, str: u32(b, lc + 16, be) ?? 0, strSize: u32(b, lc + 20, be) ?? 0 };
    if (cmd === LC.MAIN) p.entry = hex(u64(b, lc + 8, be) ?? 0);
    if (cmd === LC.BUILD_VERSION) {
      const v = (x: number | undefined) => (x === undefined ? "?" : [(x >> 16) & 0xff, (x >> 8) & 0xff, x & 0xff].join("."));
      p.facts.push({ field: "BUILD_VERSION", value: "platform " + text(u32(b, lc + 8, be)) + " minos " + v(u32(b, lc + 12, be)) + " sdk " + v(u32(b, lc + 16, be)), offset: lc, length: size });
    }
    if (cmd === LC.VERSION_MIN_MACOSX || cmd === LC.VERSION_MIN_IPHONEOS) {
      const v = (x: number | undefined) => (x === undefined ? "?" : [(x >> 16) & 0xff, (x >> 8) & 0xff, x & 0xff].join("."));
      p.facts.push({ field: cmd === LC.VERSION_MIN_MACOSX ? "macOS 最低版本" : "iOS 最低版本", value: v(u32(b, lc + 8, be)) + " sdk " + v(u32(b, lc + 12, be)), offset: lc, length: size });
    }
    lc += size;
  }
  if (stop > b.length) p.notes.push("加载命令区越界，文件被截断");
  if (dylibs.length) p.guesses.push({ claim: "依赖动态库：" + dylibs.join(", "), basis: "LC_LOAD_DYLIB 系列，共 " + dylibs.length + " 条", tier: "直接观察" });
  if (sym) {
    const stride = wide ? 16 : 12;
    const list: string[] = [];
    for (let i = 0; i < Math.min(sym.n, 200) && sym.off + i * stride + stride <= b.length; i++) {
      const at2 = sym.off + i * stride;
      const type = u8(b, at2 + 4) ?? 0;
      if (type & 0xe0) continue;
      if (!(type & 0x01) || (type & 0x0e) === 0) continue;
      const s = name(b, sym.str + (u32(b, at2, be) ?? 0), 48);
      if (s) list.push(s);
      if (list.length >= 24) break;
    }
    p.guesses.push({ claim: "符号表 " + sym.n + " 项，外部定义符号：" + (list.join(", ") || "不可读") + "，字符串表 @ " + hex(sym.str) + " 长度 " + hex(sym.strSize), basis: "LC_SYMTAB @ 偏移 " + hex(sym.off) + (wide ? "，nlist_64 16 字节" : "，nlist 12 字节"), tier: "直接观察" });
  } else p.guesses.push({ claim: "无 LC_SYMTAB，符号只能靠字符串推断", basis: "加载命令区未出现 SYMTAB", tier: "直接观察" });
}

// 0xcafebabe 同时是 Mach-O fat 与 Java class 的魔数，用架构表是否自洽区分。
const fatMacho = (b: Buffer, be: boolean) => {
  const n = be ? b.readUInt32BE(4) : b.readUInt32LE(4);
  if (!n || n > 64 || 8 + n * 20 > b.length) return 0;
  const a = be ? b.readUInt32BE(8) : b.readUInt32LE(8);
  const off = be ? b.readUInt32BE(16) : b.readUInt32LE(16);
  return machoCpu[a] !== undefined && off > 0 && 8 + n * 20 <= b.length ? n : 0;
};

export function analyze(b: Buffer, path: string, grep?: string, limit = 60): Probe {
  const p: Probe = {
    path, size: b.length, format: "未识别", arch: "未识别", bits: 0, endian: "未识别",
    entry: "未记录", facts: [], guesses: [], sections: [], strings: [], notes: [],
  };
  const header = detect(b);
  p.format = header.format;
  if (header.endian) p.endian = header.endian;
  if (b.length < 16) {
    p.notes.push("文件小于 16 字节，未展开结构表", ...header.fields, ...header.inferred);
    p.strings = scan(b, 0, b.length, grep, limit);
    return p;
  }
  const be32 = b.readUInt32BE(0);
  if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) {
    if (b[4] !== 1 && b[4] !== 2) p.notes.push("EI_CLASS=" + b[4] + " 非 1/2，按 ELF64 小端解析");
    if (b[5] !== 1 && b[5] !== 2) p.notes.push("EI_DATA=" + b[5] + " 非 1/2，按小端解析");
    probeElf(b, p);
  } else if (b[0] === 0x4d && b[1] === 0x5a) {
    const lfanew = u32(b, 0x3c);
    if (lfanew === undefined) p.notes.push("MZ 头被截断，无法读取 e_lfanew");
    else if (lfanew + 24 <= b.length && b.toString("latin1", lfanew, lfanew + 4) === "PE\0\0") probePe(b, p, lfanew);
    else {
      p.format = "MZ（DOS 或 16 位，未继续）";
      p.notes.push("e_lfanew=" + hex(lfanew) + " 处无 PE 签名，可能是 16 位或伪装头");
    }
  } else if (be32 === 0xfeedface || be32 === 0xcefaedfe) probeMacho(b, p, 0, be32 === 0xfeedface, false);
  else if (be32 === 0xfeedfacf || be32 === 0xcffaedfe) probeMacho(b, p, 0, be32 === 0xfeedfacf, true);
  else if (header.format === "Java class") p.notes.push(...header.fields);
  else if (be32 === 0xcafebabe || be32 === 0xbebafeca) {
    const be = be32 === 0xcafebabe;
    const n = fatMacho(b, be);
    if (!n) {
      p.format = "0xcafebabe：Java class 或 fat 架构表不自洽";
      p.notes.push("未按 Mach-O fat 解析，需要人工确认");
    } else {
      p.format = "Mach-O fat（" + n + " 个架构）";
      const shell = p.format;
      for (let i = 0; i < n; i++) {
        const a = 8 + i * 20;
        const cpu = be ? b.readUInt32BE(a) : b.readUInt32LE(a);
        const off = be ? b.readUInt32BE(a + 8) : b.readUInt32LE(a + 8);
        const size = be ? b.readUInt32BE(a + 12) : b.readUInt32LE(a + 12);
        p.facts.push({ field: "架构[" + i + "]", value: (machoCpu[cpu] ?? hex(cpu)) + " @ " + hex(off) + " 长度 " + hex(size), offset: a, length: 20 });
        // 分片自身的魔数决定宽窄与端序，不能沿用 fat 头的。
        if (size < 4 || off + size > b.length) {
          p.notes.push("分片[" + i + "] 越界或被截断");
          continue;
        }
        const self = b.readUInt32BE(off);
        if (i === 0 && (self === 0xfeedface || self === 0xcefaedfe || self === 0xfeedfacf || self === 0xcffaedfe)) {
          probeMacho(b, p, off, self === 0xfeedface || self === 0xfeedfacf, self === 0xfeedfacf || self === 0xcffaedfe);
          // 内层解析会把容器名改成单架构，fat 身份必须保留，否则调用方看不出这是多架构文件。
          p.format = shell;
          p.facts.push({ field: "分片[0]", value: shell, offset: off, length: 4 });
        }
      }
    }
  } else if (header.format === "未识别") {
    p.notes.push("未匹配内置签名，格式未验证");
  } else {
    p.notes.push(...header.fields, ...header.inferred);
    if (header.format === "ZIP") {
      const view = new View(b);
      const archive = identify(view);
      p.notes.push(...archive.facts, ...view.gaps.slice(0, 4));
    }
  }
  p.strings = scan(b, 0, b.length, grep, limit);
  const packed = p.sections.filter((s) => s.size > 0x1000 && s.entropy > 7.2);
  if (packed.length) p.guesses.push({ claim: "高熵区：" + packed.map((s) => s.name + " " + hex(s.size) + "@" + hex(s.offset) + " 熵 " + s.entropy).join("，") + " —— 压缩或加密的候选，不是结论", basis: "香农熵 > 7.2 bit/byte 且体积 > 4 KiB", tier: "规范推断" });
  const hits = marks.filter(([needle]) => b.includes(needle, 0, "latin1"));
  if (hits.length) p.guesses.push({ claim: "特征串命中：" + hits.map(([m, w]) => w + "(" + m + ")").join("，"), basis: "字节级子串扫描，偏移未逐一记录", tier: "直接观察" });
  return p;
}

// 字符串取证：ASCII 与 UTF-16LE 连续段，带偏移。默认上限 60 条，避免淹没上下文。
function scan(b: Buffer, from: number, to: number, want: string | undefined, limit: number): Found[] {
  const cap = limit > 0 ? Math.min(limit, 400) : 60;
  const start = Math.max(0, Math.min(from, b.length));
  const end = Math.max(start, Math.min(to, b.length));
  if (want && /[^\x20-\x7e]/u.test(want)) return [];
  const out: Found[] = [];
  for (const step of [1, 2]) {
    const encoding = step === 1 ? "ascii" : "utf16le";
    const needle = want && Buffer.from(want, encoding);
    let at = start;
    for (let i = start; i <= end && out.length < cap; i += step) {
      if (i + step <= end && b[i] >= 0x20 && b[i] < 0x7f && (step === 1 || b[i + 1] === 0)) continue;
      if (i - at >= step * 4 && (!needle || b.subarray(at, i).includes(needle))) {
        out.push({ offset: at, text: b.toString(encoding, at, Math.min(i, at + step * 240)), encoding });
      }
      at = i + step;
    }
  }
  return out;
}

export const scopes = ["overview", "sections", "symbols", "strings", "full"] as const;
export type Scope = (typeof scopes)[number];

export function render(p: Probe, scope: Scope = "overview", limit = 60): string {
  const head = [
    "产物取证 " + p.path + " · " + p.size + " 字节 · " + p.format + " · " + p.arch +
      (p.bits ? " · " + p.bits + " 位 · " + p.endian + " 端 · 入口 " + p.entry : ""),
    "静态字节读取，未执行样本。PE 偏移经微软 pe-format 原文与本机真实 PE32+ 双向核对；ELF 与 Mach-O 偏移为规范推断，本机无真实样本。",
  ];
  const facts = () =>
    p.facts.length
      ? ["观察（字段 = 值 @偏移+长度）", ...p.facts.map((f) => "  " + f.field + " = " + f.value + " @" + hex(f.offset) + "+" + f.length)]
      : ["观察（无）"];
  const sections = () =>
    p.sections.length
      ? ["段（名称 偏移 大小 虚拟地址 熵）。熵 >7.2 是压缩或加密候选", ...p.sections.map((s) => "  " + (s.name || "?") + " " + hex(s.offset) + " " + hex(s.size) + " " + s.vaddr + " " + s.entropy)]
      : ["段（未记录）"];
  const guesses = () =>
    p.guesses.length
      ? ["符号与依赖（依据均为字节偏移）", ...p.guesses.map((g) => "  [" + g.tier + "] " + g.claim + "\n     依据 " + g.basis)]
      : ["符号与依赖（未记录）"];
  const strings = () =>
    p.strings.length
      ? ["字符串（偏移 编码 内容）", ...p.strings.slice(0, limit).map((s) => "  " + hex(s.offset) + " " + s.encoding + " " + s.text)]
      : ["字符串（未记录）"];
  const notes = () => ["说明", "  特征串未命中不代表未加壳；命中也只说明字节存在，需按偏移复核。"].concat(p.notes.map((n) => "  " + n));
  if (scope === "sections") return [head[0], ...sections(), ...notes()].join("\n");
  if (scope === "symbols") return [head[0], ...guesses(), ...notes()].join("\n");
  if (scope === "strings") return [head[0], ...strings(), ...notes()].join("\n");
  const body = scope === "full" ? [...facts(), ...sections(), ...guesses(), ...strings(), ...notes()] : [...facts(), ...sections(), ...guesses(), ...notes()];
  return [...head, ...body].join("\n");
}
