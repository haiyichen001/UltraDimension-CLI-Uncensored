import { createHash } from "node:crypto";
// 本机结构分析核。只读字节、不联网、不写文件、不修改被分析对象。
// 每个字段都来自窗口内实际读到的字节；窗口外的字段登记到 gaps，报告里如实标注未读取。
// 常量表取自公开的容器格式约定，未收录的取值按十六进制原样报告，不做猜测。

export const WINDOW_DEFAULT = 8 * 1024 * 1024;
export const WINDOW_MAX = 64 * 1024 * 1024;
export const ROWS_DEFAULT = 80;
export const ROWS_MAX = 400;

const hex = (n: number) => "0x" + n.toString(16);
const num = (n: number) => n.toLocaleString("en-US");
const LE = true,
  BE = false;

// 窗口读取器。i 是窗口内偏移，abs(i) 才是文件偏移。
export class View {
  buf: Buffer;
  base: number;
  gaps: string[] = [];
  constructor(buf: Buffer, base = 0) {
    this.buf = buf;
    this.base = base;
  }
  get size() {
    return this.buf.length;
  }
  abs(i: number) {
    return this.base + i;
  }
  ok(i: number, n: number) {
    return Number.isInteger(i) && Number.isInteger(n) && i >= 0 && n >= 0 && i + n <= this.buf.length;
  }
  miss(label: string) {
    if (label && !this.gaps.includes(label)) this.gaps.push(label);
  }
  take(i: number, n: number, label = "") {
    if (!this.ok(i, n)) {
      this.miss(label || "偏移 " + hex(i) + " 起 " + n + " 字节");
      return undefined;
    }
    return this.buf.subarray(i, i + n);
  }
  u8(i: number, label = "") {
    if (!this.ok(i, 1)) return this.miss(label || "u8@" + hex(i)), undefined;
    return this.buf[i];
  }
  u16(i: number, little = true, label = "") {
    if (!this.ok(i, 2)) return this.miss(label || "u16@" + hex(i)), undefined;
    return little ? this.buf.readUInt16LE(i) : this.buf.readUInt16BE(i);
  }
  u32(i: number, little = true, label = "") {
    if (!this.ok(i, 4)) return this.miss(label || "u32@" + hex(i)), undefined;
    return little ? this.buf.readUInt32LE(i) : this.buf.readUInt32BE(i);
  }
  // 超过 2^53 的整数按上限报告，不把不精确值当事实。
  u64(i: number, little = true, label = "") {
    if (!this.ok(i, 8)) return this.miss(label || "u64@" + hex(i)), undefined;
    const v = little ? this.buf.readBigUInt64LE(i) : this.buf.readBigUInt64BE(i);
    return v > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(v);
  }
  text(i: number, n: number, label = "") {
    const raw = this.take(i, n, label);
    if (!raw) return undefined;
    let end = raw.length;
    for (let k = 0; k < raw.length; k++) if (raw[k] === 0) end = k;
    return raw.subarray(0, end).toString("latin1").replace(/[^\x20-\x7e]/gu, "");
  }
  cstr(i: number, max = 256, label = "") {
    if (!this.ok(i, 1)) return this.miss(label || "cstr@" + hex(i)), undefined;
    const stop = Math.min(this.buf.length, i + max);
    let k = i;
    while (k < stop && this.buf[k] !== 0) k++;
    return this.buf.subarray(i, k).toString("latin1").replace(/[^\x20-\x7e]/gu, "");
  }
  slice(i: number, n: number, label = "") {
    const raw = this.take(i, n, label);
    return raw ? Buffer.from(raw) : undefined;
  }
}

// 公开约定的取值表。缺项按十六进制报告。
const elfMachine: Record<number, string> = {
  2: "SPARC", 3: "i386", 8: "MIPS", 20: "PowerPC", 21: "PowerPC64", 40: "ARM", 62: "x86-64", 183: "AArch64",
  222: "RISC-V", 228: "LoongArch", 245: "NSC32000",
};
const elfType: Record<number, string> = { 1: "REL", 2: "EXEC", 3: "PHDR", 4: "CORE" };
const elfAbi: Record<number, string> = {
  0: "SystemV", 1: "HP-UX", 2: "NetBSD", 3: "Linux", 6: "Solaris", 7: "AIX", 9: "FreeBSD", 64: "ARM", 97: "OpenBSD",
};
const elfSection: Record<number, string> = {
  0: "NULL", 1: "PROGBITS", 2: "SYMTAB", 3: "STRTAB", 4: "RELA", 6: "DYNAMIC", 8: "NOTE", 9: "NOBITS", 11: "DYNSYM",
  14: "INIT_ARRAY", 15: "FINI_ARRAY", 0x6ffffff6: "GNU_HASH", 0x6fffffff: "ANSYMTAB",
};
const elfSegment: Record<number, string> = {
  0: "NULL", 1: "LOAD", 2: "DYNAMIC", 3: "INTERP", 4: "NOTE", 6: "PHDR", 7: "TLS", 0x6474e551: "GNU_STACK",
  0x6474e552: "GNU_RELRO",
};
const peMachine: Record<number, string> = {
  0x14c: "i386", 0x1c0: "ARM", 0x1c4: "ARMNT", 0xaa64: "ARM64", 0x200: "IA-64", 0x8664: "x86-64", 0x366: "MIPSFPU",
  0xc0ee: "SH3", 0x520: "ALPHA", 0x1f0: "POWERPC",
};
const peSubsystem: Record<number, string> = {
  1: "NATIVE", 2: "WINDOWS_GUI", 3: "WINDOWS_CUI", 7: "POSIX_CUI", 9: "WINDOWS_CE_GUI", 10: "EFI_APPLICATION",
};
const machoCpu: Record<number, string> = {
  7: "i386", 12: "ARM", 18: "PowerPC", 0x01000007: "x86-64", 0x0100000c: "ARM64", 0x01000012: "PowerPC64",
};
const machoFile: Record<number, string> = {
  1: "OBJECT", 2: "EXECUTE", 3: "DYLIB", 4: "BUNDLE", 6: "DYLINKER", 8: "DSYM", 11: "KEXT",
};
const machoCommand: Record<number, string> = {
  1: "SEGMENT", 2: "SYMTAB", 4: "THREAD", 0xb: "DYSYMTAB", 0x19: "SEGMENT_64", 0x1b: "UUID", 0x22: "DYLD_INFO",
  0x25: "LOAD_DYLIB", 0x26: "FUNCTION_STARTS", 0x28: "MAIN", 0x2c: "DATA_IN_CODE", 0x32: "BUILD_VERSION",
};

// 雕刻签名：小写十六进制前缀 → 公开格式名。
const signatures: [string, string][] = [
  ["7f454c46", "ELF"], ["50450000", "PE COFF 头"], ["4d5a9000", "PE DOS 头"],
  ["feedface", "Mach-O 32"], ["feedfacf", "Mach-O 64"], ["cffaedfe", "Mach-O 64 反字节序"],
  ["cefaedfe", "Mach-O 32 反字节序"], ["cafebabe", "通用二进制或 Java class"],
  ["504b0304", "ZIP 本地文件头"], ["504b0102", "ZIP 中央目录"], ["504b0506", "ZIP 结束记录"],
  ["377abcaf271c", "7z"], ["1f8b08", "gzip"], ["425a68", "bzip2"], ["fd377a585a00", "xz"],
  ["04224d18", "LZ4"], ["28b52ffd", "Zstandard"], ["7573746172", "tar ustar"], ["213c617263683e", "ar 归档"],
  ["89504e470d0a1a0a", "PNG"], ["ffd8ff", "JPEG"], ["47494638", "GIF"], ["52494646", "RIFF"],
  ["4f676753", "Ogg"], ["664c6143", "FLAC"], ["1a45dfa3", "Matroska/WebM"], ["255044462d", "PDF"],
  ["53514c697465", "SQLite"], ["d0cf11e0a1b11ae1", "OLE 复合文档"], ["0061736d", "WebAssembly"],
  ["6465780a", "DEX"], ["6f61740a", "OAT"], ["27051956", "U-Boot 镜像"], ["d00dfeed", "设备树 Blob"],
  ["070707", "cpio newc"], ["494433", "ID3"], ["3850532f", "PostScript"], ["526172211a0700", "RAR"],
];
type Sig = { raw: Buffer; label: string };
const head4 = new Map<number, Sig[]>();
const shortSig: Sig[] = [];
for (const [key, label] of signatures) {
  const item: Sig = { raw: Buffer.from(key.toLowerCase(), "hex"), label };
  if (item.raw.length >= 4) {
    const tag = item.raw.readUInt32BE(0);
    const list = head4.get(tag);
    if (list) list.push(item);
    else head4.set(tag, [item]);
  } else shortSig.push(item);
}
// 公开的压缩/加壳容器名，命中只作为线索，需要再核对段落内容。
const packerName = /^(?:UPX\d|\.UPX|aspack|adata|ENIGMA|PECompact|MEW\d|MPRESS|\.nsp|\.themida|wpack|petit)$/iu;

// 香农熵。超过 64 KiB 时等步长采样，避免大文件全量统计。
export function entropy(data: Buffer): number {
  if (!data.length) return 0;
  const step = data.length > 65536 ? Math.ceil(data.length / 65536) : 1;
  const counts = new Array(256).fill(0);
  let total = 0;
  for (let i = 0; i < data.length; i += step) {
    counts[data[i]]++;
    total++;
  }
  let value = 0;
  for (const c of counts) {
    if (!c) continue;
    const p = c / total;
    value -= p * Math.log2(p);
  }
  return Math.round(value * 100) / 100;
}

export type StringHit = { offset: number; text: string; wide: boolean };

// ASCII 与 UTF-16LE 可读串，offset 为文件偏移。
export function stringsOf(
  view: View,
  min = 5,
  limit = 200,
  encoding: "ascii" | "utf16" | "both" = "both",
): StringHit[] {
  const hits: StringHit[] = [];
  const printable = (code: number) => code >= 0x20 && code <= 0x7e;
  if (encoding !== "utf16") {
    let start = -1;
    for (let i = 0; i < view.size; i++) {
      if (printable(view.buf[i])) {
        if (start < 0) start = i;
      } else {
        if (start >= 0 && i - start >= min)
          hits.push({ offset: view.abs(start), text: view.buf.subarray(start, i).toString("latin1"), wide: false });
        start = -1;
      }
    }
    if (start >= 0 && view.size - start >= min)
      hits.push({
        offset: view.abs(start),
        text: view.buf.subarray(start, view.size).toString("latin1"),
        wide: false,
      });
  }
  if (encoding !== "ascii") {
    let start = -1;
    for (let i = 0; i + 1 < view.size; i += 2) {
      if (printable(view.buf[i]) && view.buf[i + 1] === 0) {
        if (start < 0) start = i;
      } else {
        if (start >= 0 && (i - start) / 2 >= min)
          hits.push({
            offset: view.abs(start),
            text: view.buf.subarray(start, i).toString("utf16le").replace(/[^\x20-\x7e]/gu, ""),
            wide: true,
          });
        start = -1;
      }
    }
  }
  return hits.filter((h, i) => i === 0 || h.text !== hits[i - 1].text).slice(0, limit);
}

const crcTable: number[] = [];
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c >>> 0;
}
export function crc32(data: Buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}
export function hashesOf(data: Buffer) {
  return {
    md5: createHash("md5").update(data).digest("hex"),
    sha1: createHash("sha1").update(data).digest("hex"),
    sha256: createHash("sha256").update(data).digest("hex"),
    sha512: createHash("sha512").update(data).digest("hex"),
    crc32: crc32(data),
  };
}

// 签名扫描：窗口内逐字节比对已收录前缀，返回文件偏移与格式名。
export function carve(view: View, limit = 60) {
  const found: { offset: number; label: string }[] = [];
  const push = (offset: number, label: string) => {
    if (found.length >= limit) return;
    if (found.some(item => item.label === label && offset - item.offset < 4)) return;
    found.push({ offset, label });
  };
  for (let i = 0; i < view.size; i++) {
    if (i + 4 <= view.size) {
      const list = head4.get(view.buf.readUInt32BE(i));
      if (list)
        for (const item of list)
          if (i + item.raw.length <= view.size && view.buf.subarray(i, i + item.raw.length).equals(item.raw))
            push(view.abs(i), item.label);
    }
    for (const item of shortSig)
      if (i + item.raw.length <= view.size && view.buf.subarray(i, i + item.raw.length).equals(item.raw))
        push(view.abs(i), item.label);
  }
  return found;
}

export type SectionRow = { name: string; kind: string; offset: number; size: number; note: string };
export type Reader = {
  kind: string;
  facts: string[];
  sections: SectionRow[];
  symbols: string[];
  arch: string;
  packed: string;
  stripped: string;
};
const unknown = "未收录";
const archOf = (table: Record<number, string>, value?: number) =>
  value === undefined ? "未读取" : (table[value] ?? "0x" + value.toString(16));

// ELF32/ELF64，大小端由 e_ident 决定。
function elfReader(view: View): Reader {
  const cls = view.u8(4, "ei_class"),
    endian = view.u8(5, "ei_data"),
    abi = view.u8(7, "ei_osabi");
  const wide = cls === 2,
    little = endian !== 2;
  const order = little ? LE : BE;
  const type = view.u16(16, order, "e_type"),
    machine = view.u16(18, order, "e_machine");
  const entry = wide ? view.u64(24, order, "e_entry") : view.u32(24, order, "e_entry");
  const phoff = wide ? view.u64(32, order, "e_phoff") : view.u32(28, order, "e_phoff");
  const shoff = wide ? view.u64(40, order, "e_shoff") : view.u32(32, order, "e_shoff");
  const phentsize = view.u16(wide ? 54 : 42, order, "e_phentsize"),
    phnum = view.u16(wide ? 56 : 44, order, "e_phnum");
  const shentsize = view.u16(wide ? 58 : 46, order, "e_shentsize"),
    shnum = view.u16(wide ? 60 : 48, order, "e_shnum"),
    shstrndx = view.u16(wide ? 62 : 50, order, "e_shstrndx");
  const facts = [
    "容器 " + (cls === 2 ? "ELF64" : cls === 1 ? "ELF32" : "ELF 位宽未定(" + cls + ")") +
      " · " + (endian === 1 ? "小端" : endian === 2 ? "大端" : "字节序未定") +
      " · OS/ABI " + (abi === undefined ? "未读取" : (elfAbi[abi] ?? hex(abi))),
    "类型 " + (type === undefined ? "未读取" : (elfType[type] ?? hex(type))) +
      " · 架构 " + archOf(elfMachine, machine) + " · 入口 " + (entry === undefined ? "未读取" : hex(entry)),
    "程序头 " + (phnum === undefined ? "未读取" : phnum) + " 项 @ " + (phoff === undefined ? "?" : hex(phoff)) +
      " · 段表 " + (shnum === undefined ? "未读取" : shnum) + " 项 @ " + (shoff === undefined ? "?" : hex(shoff)) +
      " · 段名表索引 " + (shstrndx === undefined ? "未读取" : shstrndx),
  ];
  const sections: SectionRow[] = [];
  let strtabOffset = -1,
    strtabSize = 0;
  if (typeof shoff === "number" && shoff > 0 && typeof shentsize === "number" && shentsize >= (wide ? 64 : 40)) {
    if (typeof shstrndx === "number" && shstrndx >= 0) {
      const at = shoff + shstrndx * shentsize;
      strtabOffset = wide ? (view.u64(at + 24, order, "shstrtab.offset") ?? -1) : (view.u32(at + 16, order) ?? -1);
      strtabSize = wide ? (view.u64(at + 32, order, "shstrtab.size") ?? 0) : (view.u32(at + 20, order) ?? 0);
    }
    const count = Math.min(shnum ?? 0, 512);
    for (let k = 0; k < count; k++) {
      const at = shoff + k * shentsize;
      const name = view.u32(at, order),
        stype = view.u32(at + 4, order);
      const offset = wide ? view.u64(at + 24, order) : view.u32(at + 16, order);
      const size = wide ? view.u64(at + 32, order) : view.u32(at + 20, order);
      const link = wide ? view.u32(at + 40, order) : view.u32(at + 28, order);
      const entsize = wide ? view.u64(at + 56, order) : view.u32(at + 36, order);
      if (typeof offset !== "number" || typeof size !== "number") break;
      const label =
        typeof name === "number" && strtabOffset >= 0 && name > 0
          ? (view.cstr(strtabOffset + name, Math.max(1, strtabSize - name), "shname") ?? "")
          : "";
      sections.push({
        name: label || hex(k),
        kind: elfSection[stype ?? -1] ?? (stype === undefined ? "未读取" : hex(stype)),
        offset,
        size,
        note: "链接 " + (link ?? "?") + " 条目长 " + (entsize ?? "?"),
      });
    }
  }
  const symbols: string[] = [];
  const symtab = sections.find(s => s.kind === "SYMTAB"),
    dynsym = sections.find(s => s.kind === "DYNSYM");
  const stride = wide ? 24 : 16;
  const readSyms = (label: string, row?: SectionRow) => {
    if (!row) return symbols.push(label + " 缺失");
    const strideRow = Number(/条目长 (\d+)/u.exec(row.note)?.[1]) || stride;
    const total = Math.floor(row.size / strideRow);
    const strings = sections.find(s => s.kind === "STRTAB" && s.offset === row.offset + row.size);
    const names: string[] = [];
    for (let k = 0; k < Math.min(total, 24); k++) {
      const idx = view.u32(row.offset + k * strideRow, order);
      // 符号名索引指向相邻的 .strtab；窗口外只报数量，不编造名字。
      const base = strings ? strings.offset : row.offset + row.size;
      if (typeof idx !== "number" || !idx) continue;
      const name = view.cstr(base + idx, 128, "symname");
      if (name) names.push(name);
    }
    symbols.push(
      label + " " + total + " 项 @ " + hex(row.offset) + (names.length ? " 示例 " + names.slice(0, 8).join(", ") : " 名称未在窗口内"),
    );
  };
  readSyms(".symtab", symtab);
  readSyms(".dynsym", dynsym);
  const segments: string[] = [];
  if (typeof phoff === "number" && phoff > 0 && typeof phentsize === "number" && phentsize >= (wide ? 56 : 32)) {
    for (let k = 0; k < Math.min(phnum ?? 0, 32); k++) {
      const at = phoff + k * phentsize;
      const ptype = view.u32(at, order);
      const offset = wide ? view.u64(at + 8, order) : view.u32(at + 4, order);
      const filesz = wide ? view.u64(at + 32, order) : view.u32(at + 16, order);
      segments.push(
        "  " + (elfSegment[ptype ?? -1] ?? (ptype === undefined ? "未读取" : hex(ptype))) +
          " 偏移 " + (offset === undefined ? "?" : hex(offset)) +
          " 文件长 " + (filesz === undefined ? "?" : num(filesz)),
      );
    }
  }
  if (segments.length) facts.push("程序头摘要", ...segments);
  const packed = sections.some(s => packerName.test(s.name)) ? "段落名含压缩容器特征" : "无";
  const stripped = !symtab || Math.floor(symtab.size / stride) === 0 ? (dynsym ? "仅动态符号" : "无符号表") : "存在";
  return {
    kind: "ELF",
    facts,
    sections,
    symbols,
    arch: archOf(elfMachine, machine),
    packed,
    stripped,
  };
}

// PE/COFF，含 PE32 与 PE32+ 的可选头差异。
function peReader(view: View): Reader {
  const lfanew = view.u32(0x3c, LE, "e_lfanew");
  if (typeof lfanew !== "number" || !view.ok(lfanew, 24) || view.u32(lfanew, LE) !== 0x00004550) {
    return {
      kind: "PE",
      facts: ["DOS 头 MZ · e_lfanew " + (lfanew === undefined ? "未读取" : hex(lfanew)) + " · COFF 头未在窗口内或签名不符"],
      sections: [],
      symbols: [],
      arch: "未读取",
      packed: "未读取",
      stripped: "未读取",
    };
  }
  const coff = lfanew + 4;
  const machine = view.u16(coff, LE, "Machine"),
    count = view.u16(coff + 2, LE, "NumberOfSections"),
    symPointer = view.u32(coff + 4, LE, "PointerToSymbolTable"),
    symCount = view.u32(coff + 8, LE, "NumberOfSymbols"),
    optSize = view.u16(coff + 10, LE, "SizeOfOptionalHeader"),
    characteristics = view.u16(coff + 12, LE, "Characteristics");
  const opt = coff + 20;
  const magic = view.u16(opt, LE, "Magic");
  const plus = magic === 0x20b;
  const entry = view.u32(opt + 16, LE, "AddressOfEntryPoint");
  const imageBase = plus ? view.u64(opt + 24, LE, "ImageBase") : view.u32(opt + 28, LE, "ImageBase");
  const sizeOfImage = plus ? view.u32(opt + 60, LE, "SizeOfImage") : view.u32(opt + 56, LE, "SizeOfImage");
  const headers = plus ? view.u32(opt + 64, LE, "SizeOfHeaders") : view.u32(opt + 60, LE, "SizeOfHeaders");
  const subsystem = view.u16(opt + (plus ? 72 : 68), LE, "Subsystem");
  const dllFlags = view.u16(opt + (plus ? 74 : 70), LE, "DllCharacteristics");
  const dirs = opt + (plus ? 112 : 96);
  const exportsRva = view.u32(dirs, LE, "ExportRva"),
    exportSize = view.u32(dirs + 4, LE, "ExportSize");
  const importsRva = view.u32(dirs + 8, LE, "ImportRva"),
    importSize = view.u32(dirs + 12, LE, "ImportSize");
  const resourcesRva = view.u32(dirs + 16, LE, "ResourceRva");
  const cliRva = view.u32(dirs + 112, LE, "CliRva");
  const table = opt + (typeof optSize === "number" ? optSize : 0);
  const sections: SectionRow[] = [];
  if (typeof optSize === "number")
    for (let k = 0; k < Math.min(count ?? 0, 96); k++) {
      const at = table + k * 40;
      const name = (view.text(at, 8, "sectionName") ?? "").replace(/^\//u, "");
      const vsize = view.u32(at + 8, LE),
        vaddr = view.u32(at + 12, LE),
        raw = view.u32(at + 16, LE),
        pointer = view.u32(at + 20, LE),
        flags = view.u32(at + 36, LE);
      if (typeof vaddr !== "number" || typeof pointer !== "number") break;
      sections.push({
        name: name || hex(k),
        kind: "SECTION",
        offset: vaddr,
        size: typeof vsize === "number" && vsize ? vsize : (raw ?? 0),
        note: String(pointer) + " 原始 " + (raw ?? "?") + " 标志 " + (flags === undefined ? "?" : hex(flags)),
      });
    }
  const facts = [
    "容器 " + (magic === 0x20b ? "PE32+" : magic === 0x10b ? "PE32" : "PE 可选头版本未定(" + magic + ")") +
      " · 架构 " + archOf(peMachine, machine) + " · e_lfanew " + hex(lfanew),
    "入口 RVA " + (entry === undefined ? "未读取" : hex(entry)) + " · 镜像基址 " + (imageBase === undefined ? "未读取" : hex(imageBase)) +
      " · 镜像长 " + (sizeOfImage === undefined ? "未读取" : num(sizeOfImage)) + " · 头长 " + (headers ?? "未读取"),
    "段落 " + (count === undefined ? "未读取" : count) + " 项 · 特征 " + (characteristics === undefined ? "未读取" : hex(characteristics)) +
      " · 子系统 " + (subsystem === undefined ? "未读取" : (peSubsystem[subsystem] ?? hex(subsystem))) +
      " · DLL 特征 " + (dllFlags === undefined ? "未读取" : hex(dllFlags)),
    "资源 " + (resourcesRva ? hex(resourcesRva) : "无") + " · 运行时元数据 " + (cliRva ? "CLI " + hex(cliRva) : "无"),
  ];
  const rva = (value: number) => {
    for (const s of sections) {
      const file = Number(s.note.split(" ")[0]);
      if (value >= s.offset && value < s.offset + Math.max(s.size, 1) && Number.isInteger(file))
        return file + (value - s.offset);
    }
    return -1;
  };
  const symbols: string[] = [];
  const imports: string[] = [];
  if (typeof importsRva === "number" && importsRva) {
    for (let k = 0; k < 32; k++) {
      const at = rva(importsRva + k * 20);
      if (at < 0) break;
      const nameRva = view.u32(at + 12, LE),
        thunk = view.u32(at + 16, LE),
        original = view.u32(at, LE);
      if (!nameRva) break;
      const where = rva(nameRva);
      const dll = where < 0 ? undefined : view.cstr(where, 128, "dllName");
      if (dll) imports.push(dll + (thunk || original ? "" : "（无名称表）"));
    }
    symbols.push("导入目录 " + (importSize ?? "?") + " 字节 @ RVA " + hex(importsRva) +
      (imports.length ? " · 前 " + imports.length + " 个 DLL: " + imports.slice(0, 12).join(", ") : " · 名称未在窗口内"));
  } else symbols.push("导入目录 空");
  const exports: string[] = [];
  if (typeof exportsRva === "number" && exportsRva) {
    const at = rva(exportsRva);
    if (at >= 0) {
      const nameRva = view.u32(at + 12, LE),
        functions = view.u32(at + 20, LE),
        named = view.u32(at + 24, LE),
        namesRva = view.u32(at + 32, LE);
      const where = typeof nameRva === "number" ? rva(nameRva) : -1;
      symbols.push(
        "导出目录 " + (functions ?? "?") + " 函数 / " + (named ?? "?") + " 具名 @ RVA " + hex(exportsRva) +
          (where >= 0 ? " 模块名 " + view.cstr(where, 128) : ""),
      );
      if (typeof named === "number" && named && typeof namesRva === "number") {
        for (let k = 0; k < Math.min(named, 24); k++) {
          const item = rva(namesRva + k * 4);
          if (item < 0) break;
          const target = view.u32(item, LE);
          if (!target) continue;
          const spot = rva(target);
          if (spot < 0) continue;
          const name = view.cstr(spot, 128, "exportName");
          if (name) exports.push(name);
        }
      }
    }
  } else symbols.push("导出目录 空");
  if (exports.length) symbols.push("导出示例 " + exports.slice(0, 12).join(", "));
  const body = sections.filter(s => s.size > 0).slice(0, 8);
  const high = body.filter(s => {
    const file = Number(s.note.split(" ")[0]);
    const raw = file >= 0 ? view.slice(file, Math.min(s.size, 1 << 20), s.name) : undefined;
    return raw ? entropy(raw) >= 7.2 : false;
  });
  const names = sections.map(s => s.name).filter(n => packerName.test(n));
  const packed = names.length
    ? "段落名 " + names.join(",")
    : high.length && !imports.length
      ? "高熵段落且无导入表"
      : "无";
  const stripped = typeof symCount === "number" && symCount > 0 ? "COFF 符号 " + symCount : symPointer === 0 ? "无 COFF 符号表" : unknown;
  return {
    kind: "PE",
    facts,
    sections,
    symbols,
    arch: archOf(peMachine, machine),
    packed,
    stripped,
  };
}

const empty = (kind: string, note: string): Reader => ({
  kind,
  facts: [note],
  sections: [],
  symbols: [],
  arch: "未读取",
  packed: "未读取",
  stripped: "未读取",
});

// Mach-O 单架构与通用二进制。字段字节序由 magic 决定，通用二进制固定大端。
function machoReader(view: View): Reader {
  const head = view.u32(0, BE, "magic");
  if (head === undefined) return empty("Mach-O", "magic 未在窗口内");
  if (head === 0xCAFEBABE || head === 0xCAFEBABF) {
    const wide = head === 0xCAFEBABF;
    const total = view.u32(4, BE, "nfat_arch");
    const rows: string[] = [],
      arch: string[] = [];
    const count = Math.min(total ?? 0, 32);
    for (let k = 0; k < count; k++) {
      const at = 8 + k * (wide ? 32 : 20);
      const cpu = view.u32(at, BE),
        sub = view.u32(at + 4, BE);
      const offset = wide ? view.u64(at + 8, BE) : view.u32(at + 8, BE);
      const size = wide ? view.u64(at + 16, BE) : view.u32(at + 12, BE);
      const align = view.u32(at + (wide ? 24 : 16), BE);
      if (cpu === undefined || offset === undefined || size === undefined) break;
      arch.push(archOf(machoCpu, cpu) + "(0x" + cpu.toString(16) + "/子类型 " + (sub ?? "?") + ")");
      rows.push(
    "    成员 " + k + " " + archOf(machoCpu, cpu) + " 偏移 " + hex(offset) + " 长度 " + num(size) +
          " 对齐 2^" + (align ?? "?"),
      );
    }
    return {
      kind: wide ? "Mach-O 通用二进制 64" : "Mach-O 通用二进制",
      facts: [
        "容器 " + (wide ? "FAT64" : "FAT") + " · 成员 " + (total === undefined ? "未读取" : total) + " 项",
        "架构 " + (arch.length ? arch.join(" / ") : "未在窗口内"),
        ...(rows.length ? ["成员表", ...rows] : []),
      ],
      sections: [],
      symbols: [],
      arch: arch.join(" / ") || "未读取",
      packed: "未读取",
      stripped: "未读取",
    };
  }
  const wide = head === 0xfeedfacf || head === 0xcffaedfe;
  // 反字节序 magic 表示文件按小端存储字段。
  const endian = head === 0xcffaedfe || head === 0xcefaedfe ? LE : BE;
  const cpu = view.u32(4, endian, "cputype"),
    sub = view.u32(8, endian, "cpusubtype"),
    filetype = view.u32(12, endian, "filetype"),
    ncmds = view.u32(16, endian, "ncmds"),
    sizeofcmds = view.u32(20, endian, "sizeofcmds"),
    flags = view.u32(24, endian, "flags");
  const body = wide ? 32 : 28;
  const sections: SectionRow[] = [];
  const symbols: string[] = [];
  const load: string[] = [];
  const symtab: { symoff?: number; nsyms?: number; stroff?: number; strsize?: number } = {};
  if (typeof ncmds === "number" && typeof sizeofcmds === "number") {
    let at = body;
    for (let k = 0; k < Math.min(ncmds, 128); k++) {
      const cmd = view.u32(at, endian),
        size = view.u32(at + 4, endian);
      if (cmd === undefined || typeof size !== "number" || size < 8) break;
      const label = machoCommand[cmd] ?? "0x" + cmd.toString(16);
      if (cmd === 1 || cmd === 0x19) {
        const seg = (view.text(at + 8, 16, "segname") ?? "").replace(/\0.*$/u, "");
        const six = cmd === 0x19;
        const fileoff = six ? view.u64(at + 40, endian) : view.u32(at + 32, endian);
        const filesize = six ? view.u64(at + 48, endian) : view.u32(at + 36, endian);
        const nsects = view.u32(at + (six ? 64 : 48), endian) ?? 0;
        load.push("  " + label + " " + (seg || "?") + " 偏移 " + (fileoff === undefined ? "?" : hex(fileoff)) +
          " 长度 " + (filesize === undefined ? "?" : num(filesize)) + " 节 " + nsects);
        const entry = six ? 80 : 68;
        const head6 = at + (six ? 72 : 56);
        for (let s = 0; s < Math.min(nsects, 64); s++) {
          const name = (view.text(head6 + s * entry, 16, "sectname") ?? "").replace(/\0.*$/u, "");
          const parent = (view.text(head6 + s * entry + 16, 16, "segname") ?? "").replace(/\0.*$/u, "");
          const offset = six ? view.u64(head6 + s * entry + 32, endian) : view.u32(head6 + s * entry + 24, endian);
          const size2 = six ? view.u64(head6 + s * entry + 40, endian) : view.u32(head6 + s * entry + 28, endian);
          if (typeof offset !== "number" || typeof size2 !== "number") break;
          sections.push({
            name: parent ? "__" + parent + "," + name : name || hex(s),
            kind: "SECTION",
            offset,
            size: size2,
            note: String(offset),
          });
        }
      } else if (cmd === 2) {
        symtab.symoff = view.u32(at + 8, endian, "symoff");
        symtab.nsyms = view.u32(at + 12, endian, "nsyms");
        symtab.stroff = view.u32(at + 16, endian, "stroff");
        symtab.strsize = view.u32(at + 20, endian, "strsize");
        const stride = wide ? 16 : 12;
        const names: string[] = [];
        if (typeof symtab.symoff === "number" && typeof symtab.nsyms === "number" && typeof symtab.stroff === "number")
          for (let k2 = 0; k2 < Math.min(symtab.nsyms, 24); k2++) {
            const idx = view.u32(symtab.symoff + k2 * stride, endian);
            if (!idx) continue;
            const name = view.cstr(symtab.stroff + idx, 128, "machoSym");
            if (name) names.push(name);
          }
        symbols.push(
          "LC_SYMTAB " + (symtab.nsyms ?? "未读取") + " 项 @ " + (symtab.symoff === undefined ? "?" : hex(symtab.symoff)) +
            " 字符串 " + (symtab.strsize ?? "未读取") + " 字节" + (names.length ? " 示例 " + names.slice(0, 8).join(", ") : ""),
        );
      } else if (cmd === 0x1b) {
        const raw = view.slice(at + 8, 16, "uuid");
        load.push("  LC_UUID " + (raw ? raw.toString("hex") : "未在窗口内"));
      } else load.push("  " + label + " " + size + " 字节");
      at += size;
    }
  }
  const packed = sections.some(s => packerName.test(s.name)) ? "节名含压缩容器特征" : "无";
  return {
    kind: wide ? "Mach-O 64" : "Mach-O 32",
    facts: [
      "容器 " + (wide ? "Mach-O 64" : "Mach-O 32") + " · " + (endian === LE ? "小端" : "大端") +
        " · magic " + hex(head),
      "架构 " + archOf(machoCpu, cpu) + "(0x" + (cpu ?? "?").toString(16) + ") 子类型 " + (sub ?? "未读取") +
        " · 文件类型 " + (filetype === undefined ? "未读取" : (machoFile[filetype] ?? hex(filetype))) +
        " · 加载命令 " + (ncmds ?? "未读取") + " 条 / " + (sizeofcmds ?? "未读取") + " 字节 · flags " +
        (flags === undefined ? "未读取" : hex(flags)),
      ...(load.length ? ["加载命令摘要", ...load.slice(0, 48)] : []),
    ],
    sections,
    symbols: symbols.length ? symbols : ["LC_SYMTAB 缺失"],
    arch: archOf(machoCpu, cpu),
    packed,
    stripped: symtab.nsyms ? "存在 " + symtab.nsyms + " 项" : "无符号表",
  };
}

// ZIP 及其派生容器（APK/JAR/AAR/Office/OpenDocument）。
function zipReader(view: View, whole: Buffer): Reader {
  const label = (name: string) =>
    /AndroidManifest\.xml/iu.test(name)
      ? "APK"
      : /META-INF\/MANIFEST\.MF/iu.test(name)
        ? "JAR"
        : /^\[Content_Types\]\.xml$/iu.test(name)
          ? "OOXML"
          : /\/content\.xml$|mimetype/iu.test(name)
            ? "OpenDocument"
            : "ZIP";
  const entries: SectionRow[] = [];
  let eocd = -1;
  const scan = Math.min(whole.length, 65557);
  for (let i = whole.length - scan; i < whole.length - 21; i++)
    if (whole.readUInt32LE(i) === 0x06054b50) eocd = i;
  const total = eocd >= 0 ? view.u16(eocd + 10, LE, "total") : undefined;
  const dirOffset = eocd >= 0 ? view.u32(eocd + 16, LE, "dirOffset") : undefined;
  const comment = eocd >= 0 ? view.text(eocd + 22, Math.max(0, whole.length - eocd - 22), "comment") ?? "" : "";
  if (typeof dirOffset === "number" && view.ok(dirOffset, 46)) {
    let at = dirOffset;
    for (let k = 0; k < Math.min(total ?? 0, 256); k++) {
      if (view.u32(at, LE) !== 0x02014b50) break;
      const method = view.u16(at + 10, LE),
        crc = view.u32(at + 16, LE),
        packed = view.u32(at + 20, LE),
        raw = view.u32(at + 24, LE),
        nlen = view.u16(at + 28, LE) ?? 0,
        elen = view.u16(at + 30, LE) ?? 0,
        clen = view.u16(at + 32, LE) ?? 0,
        local = view.u32(at + 42, LE);
      const name = view.text(at + 46, nlen, "entryName") ?? "";
      if (!name) break;
      entries.push({
        name,
        kind: "ENTRY",
        offset: local ?? 0,
        size: raw ?? 0,
        note: "方法 " + (method ?? "?") + " 压缩 " + (packed ?? "?") + " CRC " + (crc === undefined ? "?" : hex(crc)) +
          " 注释 " + clen + " 扩展 " + elen,
      });
      at += 46 + nlen + elen + clen;
    }
  } else {
    let at = 0;
    while (view.u32(at, LE) === 0x04034b50 && entries.length < 128) {
      const method = view.u16(at + 8, LE),
        packed = view.u32(at + 18, LE),
        raw = view.u32(at + 22, LE),
        nlen = view.u16(at + 26, LE) ?? 0,
        elen = view.u16(at + 28, LE) ?? 0;
      const name = view.text(at + 30, nlen, "entryName") ?? "";
      if (!name) break;
      entries.push({
        name,
        kind: "LOCAL",
        offset: at,
        size: raw ?? 0,
        note: "方法 " + (method ?? "?") + " 压缩 " + (packed ?? "?") + " 数据 @" + hex(at + 30 + nlen + elen),
      });
      at += 30 + nlen + elen + (packed ?? 0);
    }
  }
  const names = entries.map(e => e.name);
  const compressed = entries.filter(e => /方法 [1-9]/u.test(e.note)).length;
  return {
    kind: names.length ? label(names.join(" ")) : "ZIP",
    facts: [
      "容器 " + (names.length ? label(names.join(" ")) : "ZIP（条目未在窗口内）") + " · 条目 " +
        (total === undefined ? "未读取" : total) + " 项 · 中央目录 " +
        (dirOffset === undefined ? "未在窗口内" : hex(dirOffset)) + " · 本地头命中 " + entries.length + " 项",
      "压缩条目 " + compressed + " / 已读 " + entries.length + " · 注释 " + (comment ? comment.slice(0, 80) : "无"),
    ],
    sections: entries,
    symbols: [],
    arch: "无关架构（容器）",
    packed: compressed ? compressed + " 项使用压缩方法" : "无",
    stripped: "无关符号",
  };
}

// Java class / DEX / WASM / Python 字节码。
function classReader(view: View): Reader {
  const minor = view.u16(4, BE, "minor_version"),
    major = view.u16(6, BE, "major_version"),
    pool = view.u16(8, BE, "constant_pool_count");
  const utf8: string[] = [];
  let at = 10,
    broken = "";
  if (typeof pool === "number")
    for (let k = 1; k < pool; k++) {
      const tag = view.u8(at++, "cpag");
      if (tag === undefined) {
        broken = "常量池在窗口内中断";
        break;
      }
      if (tag === 1) {
        const len = view.u16(at, BE) ?? 0;
        const text = view.text(at + 2, len, "utf8");
        if (text && utf8.length < 400) utf8.push(text);
        at += 2 + len;
      } else if (tag === 7 || tag === 8 || tag === 16 || tag === 19 || tag === 20) at += 2;
      else if (tag === 9 || tag === 10 || tag === 11 || tag === 12 || tag === 17 || tag === 18 || tag === 3 || tag === 4)
        at += 4;
      else if (tag === 15) at += 3;
      else if (tag === 5 || tag === 6) {
        at += 8;
        k++;
      } else {
        broken = "未知常量池标签 " + tag;
        break;
      }
    }
  const access = view.u16(at, BE, "access_flags"),
    self = view.u16(at + 2, BE, "this_class"),
    parent = view.u16(at + 4, BE, "super_class"),
    interfaces = view.u16(at + 6, BE, "interfaces_count"),
    fields = view.u16(at + 8, BE, "fields_count"),
    methods = view.u16(at + 10, BE, "methods_count"),
    attrs = view.u16(at + 12, BE, "attributes_count");
  const thisName = typeof self === "number" && utf8[self - 1] ? utf8[self - 1] : "";
  return {
    kind: "Java class",
    facts: [
      "容器 Java class · 版本 " + (major ?? "未读取") + "." + (minor ?? "未读取") +
        " · 常量池 " + (pool ?? "未读取") + " 项 · 本类 " + (thisName || "未在窗口内"),
      "访问标志 " + (access === undefined ? "未读取" : hex(access)) + " · 父类索引 " + (parent ?? "未读取") +
        " · 接口 " + (interfaces ?? "未读取") + " · 字段 " + (fields ?? "未读取") + " · 方法 " + (methods ?? "未读取") +
        " · 属性 " + (attrs ?? "未读取"),
      ...(broken ? ["常量池 " + broken] : []),
    ],
    sections: [],
    symbols: utf8.length ? ["常量池字符串前 " + Math.min(utf8.length, 24) + " 项: " + utf8.slice(0, 24).join(", ")] : [],
    arch: "JVM 字节码（平台无关）",
    packed: "无",
    stripped: "常量池即符号来源",
  };
}
function dexReader(view: View): Reader {
  const endian = view.u32(40, LE, "endian_tag");
  const size = view.u32(32, LE, "file_size"),
    header = view.u32(40, LE, "header_size"),
    strings = view.u32(56, LE, "string_ids_size"),
    types = view.u32(64, LE, "type_ids_size"),
    protos = view.u32(76, LE, "proto_ids_size"),
    fields = view.u32(84, LE, "field_ids_size"),
    methods = view.u32(92, LE, "method_ids_size"),
    classes = view.u32(100, LE, "class_defs_size"),
    data = view.u32(108, LE, "data_size");
  const version = view.text(4, 4, "version") ?? "";
  return {
    kind: "DEX",
    facts: [
      "容器 DEX · 版本 " + (version || "未读取") + " · 文件长 " + (size ?? "未读取") + " · 头长 " + (header ?? "未读取") +
        " · 字节序标记 " + (endian === undefined ? "未读取" : hex(endian)),
      "字符串 " + (strings ?? "未读取") + " · 类型 " + (types ?? "未读取") + " · 原型 " + (protos ?? "未读取") +
        " · 字段 " + (fields ?? "未读取") + " · 方法 " + (methods ?? "未读取") + " · 类 " + (classes ?? "未读取") +
        " · 数据区 " + (data ?? "未读取"),
    ],
    sections: [],
    symbols: [],
    arch: "Dalvik 字节码（平台无关）",
    packed: "无",
    stripped: "字符串区即符号来源",
  };
}
function wasmReader(view: View): Reader {
  const version = view.u32(4, LE, "version");
  const names: Record<number, string> = {
    1: "type", 2: "import", 3: "func", 4: "table", 5: "memory", 6: "global", 7: "export", 8: "start", 9: "elem",
    10: "datacount", 11: "code", 12: "data",
  };
  const rows: string[] = [];
  let at = 8;
  while (at < view.size && rows.length < 48) {
    const id = view.u8(at++);
    if (id === undefined) break;
    let size = 0,
      shift = 0,
      byte = view.u8(at++);
    while (byte !== undefined && byte & 0x80) {
      size |= (byte & 0x7f) << shift;
      shift += 7;
      byte = view.u8(at++);
    }
    if (byte !== undefined) size |= (byte & 0x7f) << shift;
    rows.push("  " + (names[id] ?? "段" + id) + "(" + id + ") 长度 " + num(size) + " @ " + hex(at));
    if (!size) break;
    at += size;
  }
  return {
    kind: "WebAssembly",
    facts: ["容器 WebAssembly · 版本 " + (version ?? "未读取") + " · 段 " + rows.length + " 项（窗口内）"],
    sections: [],
    symbols: rows.length ? ["段表", ...rows] : [],
    arch: "WASM 虚拟机（平台无关）",
    packed: "无",
    stripped: "导出段即符号来源",
  };
}
function pycReader(view: View): Reader {
  const magic = view.u16(0, LE, "magic"),
    flags = view.u32(4, LE, "flags"),
    stamp = view.u32(8, LE, "stamp"),
    source = view.u32(12, LE, "source_size");
  const hash = view.slice(8, 8, "hash");
  return {
    kind: "Python 字节码",
    facts: [
      "容器 Python 字节码 · magic " + (magic === undefined ? "未读取" : hex(magic)) +
        " · flags " + (flags === undefined ? "未读取" : hex(flags)) +
        "（" + ((flags ?? 0) & 1 ? "按哈希校验" : "按时间戳") + "）",
      "时间戳或哈希 " + (stamp === undefined ? "未读取" : hex(stamp)) + (hash ? " 原始 " + hash.toString("hex") : "") +
        " · 源文件字节数 " + (source ?? "未读取") + " · 版本对照需 python 或 importlib 输出",
    ],
    sections: [],
    symbols: [],
    arch: "CPython 栈式字节码（平台无关）",
    packed: "无",
    stripped: "需 dis 或 marshal 解析",
  };
}

// 按窗口首部的公开签名分派。未收录的容器退回通用报告，不猜测结构。
export function identify(view: View, name = ""): Reader {
  if (view.size < 4) return empty("过短", "窗口不足 4 字节，只能报告长度与熵 " + entropy(view.buf).toFixed(2));
  const head = view.u32(0, BE) >>> 0;
  const b = view.buf;
  if (head === 0x7f454c46) return elfReader(view);
  if (b[0] === 0x4d && b[1] === 0x5a) return peReader(view);
  if (head === 0xCAFEBABE || head === 0xCAFEBABF) {
    const members = view.u32(4, BE) ?? 0;
    const cpu = view.u32(8, BE) ?? -1;
    const fat = members >= 1 && members <= 64 && cpu in machoCpu && view.ok(8 + members * 20, 0);
    const major = view.u16(6, BE) ?? 0;
    if (!fat && major >= 44 && major <= 80) return classReader(view);
    return machoReader(view);
  }
  if (head === 0xfeedface || head === 0xfeedfacf || head === 0xcefaedfe || head === 0xcffaedfe) return machoReader(view);
  if (head === 0x504b0304 || head === 0x504b0102 || head === 0x504b0506) return zipReader(view, view.buf);
  if (head === 0x6465780a) return dexReader(view);
  if (head === 0x0061736d) return wasmReader(view);
  if (head === 0x6f61740a) return empty("OAT", "容器 OAT · ART 已编译产物 · 头部签名命中，字段需按版本对照");
  if (b[0] === 0x1f && b[1] === 0x8b) {
    const flags = view.u8(3, "flg"),
      time = view.u32(4, LE, "mtime"),
      os = view.u8(9, "os");
    return {
      ...empty("gzip", "容器 gzip · 方法 " + view.u8(2, "method") + " · 标志 " + (flags ?? "?") + " · 修改时间 " +
        (time === undefined ? "未读取" : new Date(time * 1000).toISOString()) + " · OS " + (os ?? "?")),
      packed: "已压缩",
    };
  }
  if (head === 0x25504446) return empty("PDF", "容器 PDF · 版本标记 " + (view.text(5, 8, "version") ?? "未读取") + " · 正文需按对象交叉引用解析");
  if (head === 0x53514c69) return empty("SQLite", "容器 SQLite · 页大小 " + view.u16(16, BE, "pagesize") + " · 表结构需读页 0");
  if (/\.pyc$/iu.test(name)) return pycReader(view);
  return generic(view, name);
}

// 未识别容器：只给长度、熵、头部十六进制与签名命中，全部是可复核的观察。
function generic(view: View, name: string): Reader {
  const hits = carve(view, 12);
  const head = view.slice(0, Math.min(64, view.size), "head");
  return {
    kind: "未识别",
    facts: [
      "容器 未匹配签名表" + (name ? " · 名称后缀 " + name.slice(-8) : "") + " · 窗口熵 " + entropy(view.buf).toFixed(2) +
        "（8 为接近随机）",
      "签名命中 " + (hits.length ? hits.map(h => h.label + "@" + hex(h.offset)).join(", ") : "无"),
      "头部字节 " + (head ? head.toString("hex").slice(0, 128) : "未读取"),
    ],
    sections: [],
    symbols: [],
    arch: "无关架构（未识别容器）",
    packed: entropy(view.buf) >= 7.4 ? "整体高熵，可能是压缩或加密数据" : "无",
    stripped: "无关符号",
  };
}

export const MODES = ["all", "format", "sections", "symbols", "strings", "hash", "carve", "hexdump", "diff"] as const;
export type Mode = (typeof MODES)[number];
export type Options = {
  mode: Mode;
  offset: number;
  length: number;
  limit: number;
  min: number;
  encoding: "ascii" | "utf16" | "both";
  pattern: string;
};
export const defaults: Options = {
  mode: "all",
  offset: 0,
  length: WINDOW_DEFAULT,
  limit: ROWS_DEFAULT,
  min: 5,
  encoding: "both",
  pattern: "",
};

const rows = (items: string[], limit: number, pattern: string) => {
  const filtered = pattern ? items.filter(line => line.includes(pattern)) : items;
  const shown = filtered.slice(0, limit);
  return [...shown, ...(filtered.length > shown.length ? ["… 另有 " + (filtered.length - shown.length) + " 行未显示"] : [])];
};

export type Report = {
  path: string;
  size: number;
  offset: number;
  read: number;
  complete: boolean;
  kind: string;
  lines: string[];
  gaps: string[];
};

// 窗口内分析。offset/length 决定读取范围，超出部分登记为未读取，不做推测。
export function inspect(view: View, name: string, opts: Options): Report {
  const reader = identify(view, name);
  const lines: string[] = [reader.kind];
  if (opts.mode === "all" || opts.mode === "format") lines.push(...rows(reader.facts, opts.limit, opts.pattern));
  if (opts.mode === "all" || opts.mode === "sections") {
    const body = reader.sections.slice(0, Math.max(1, Math.min(opts.limit, 128))).map(s => {
      const raw = view.slice(s.offset - view.base, Math.min(s.size, 1 << 20), s.name);
      return (
        s.name + " " + s.kind + " 偏移 " + hex(s.offset) + " 长度 " + num(s.size) +
        (raw ? " 熵 " + entropy(raw).toFixed(2) : " 窗口外") + (s.note ? " · " + s.note : "")
      );
    });
    lines.push(body.length ? ["段落 " + reader.sections.length + " 项（窗口内）", ...body].join("\n") : "段落 无");
  }
  if (opts.mode === "all" || opts.mode === "symbols")
    lines.push(...(reader.symbols.length ? rows(reader.symbols, opts.limit, opts.pattern) : ["符号 无"]));
  if (opts.mode === "all" || opts.mode === "strings") {
    const hits = stringsOf(view, opts.min, Math.min(opts.limit, 400), opts.encoding);
    lines.push(
      hits.length
        ? "可读串 " + hits.length + " 项（≥" + opts.min + " 字节，" + (opts.encoding === "both" ? "ASCII 与 UTF-16LE" : opts.encoding.toUpperCase()) + "）\n" +
            rows(hits.map(h => hex(h.offset) + " " + (h.wide ? "U16 " : "") + h.text), opts.limit, opts.pattern).join("\n")
        : "可读串 无",
    );
  }
  if (opts.mode === "all" || opts.mode === "carve") {
    const hits = carve(view, Math.min(opts.limit, 120));
    lines.push(
      "签名扫描 " + (hits.length ? "命中 " + hits.length + " 处\n" + hits.map(h => hex(h.offset) + " " + h.label).join("\n") : "无命中"),
    );
  }
  if (opts.mode === "all" || opts.mode === "hash" || opts.mode === "hexdump") {
    const sum = hashesOf(view.buf);
    lines.push(
      "散列（" + (opts.mode === "hash" ? "窗口" : "窗口") + "）md5 " + sum.md5 + " · sha1 " + sum.sha1 + " · sha256 " +
        sum.sha256 + " · crc32 " + sum.crc32,
    );
    if (opts.mode === "hexdump") {
      const dump: string[] = [];
      for (let i = 0; i + 16 <= Math.min(view.size, 1024); i += 16)
        dump.push(
          hex(view.abs(i)).padEnd(10, " ") + view.buf.subarray(i, i + 16).toString("hex").match(/../gu)!.join(" ") +
            "  " + view.buf.subarray(i, i + 16).toString("latin1").replace(/[^\x20-\x7e]/gu, "."),
        );
      lines.push(dump.length ? dump.join("\n") : "十六进制 无完整行");
    }
  }
  if (opts.mode === "all")
    lines.push(
      "诊断 架构 " + reader.arch + " · 符号 " + reader.stripped + " · 压缩或加壳线索 " + reader.packed,
    );
  return {
    path: "",
    size: view.size,
    offset: view.base,
    read: view.size,
    complete: true,
    kind: reader.kind,
    lines,
    gaps: view.gaps,
  };
}

// 两个窗口的字节差异，用于对照前后版本或补丁。只报告实际不同的区段。
export function compare(a: View, b: View, limit = 64) {
  const shared = Math.min(a.size, b.size);
  const runs: { offset: number; before: string; after: string }[] = [];
  let i = 0;
  while (i < shared && runs.length < limit) {
    if (a.buf[i] !== b.buf[i]) {
      const start = i;
      while (i < shared && a.buf[i] !== b.buf[i] && i - start < 64) i++;
      runs.push({
        offset: a.abs(start),
        before: a.buf.subarray(start, i).toString("hex").match(/../gu)?.join(" ") ?? "",
        after: b.buf.subarray(start, i).toString("hex").match(/../gu)?.join(" ") ?? "",
      });
    } else i++;
  }
  return {
    shared,
    runs,
    tail: a.size !== b.size ? "长度不同，尾部 " + hex(Math.min(a.size, b.size)) + " 起未对齐" : "长度一致",
  };
}
