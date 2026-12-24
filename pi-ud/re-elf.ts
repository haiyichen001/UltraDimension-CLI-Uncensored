import { K } from "./kernel.ts";
/**
 * ELF 与 Mach-O 字段提取。端序和位宽都来自容器头，不按宿主假设。
 * 只观察结构，不加载、不执行样本。
 */
import { Reader, UNKNOWN, hex, entropy, cpuName } from "./re.ts";

const d = (name: string, value: string, off?: number) =>
  `${name} ${value}${off === undefined ? "" : " @" + hex(off)}`;
const SEC = new Map<number, string>([
  [0, "NULL"], [1, "PROGBITS"], [2, "SYMTAB"], [3, "STRTAB"], [4, "RELA"], [6, "DYNAMIC"], [7, "NOTE"],
  [8, "NOBITS"], [9, "REL"], [11, "DYNSYM"], [14, "INIT_ARRAY"], [15, "FINI_ARRAY"],
  [0x6ffffff6, "GNU_HASH"], [0x6fffffff, "GNU_ATTRIBUTES"],
]);
const PH = new Map<number, string>([
  [0, "NULL"], [1, "LOAD"], [2, "DYNAMIC"], [3, "INTERP"], [4, "NOTE"], [6, "PHDR"], [7, "TLS"],
  [0x6474e550, "EH_FRAME"], [0x6474e551, "STACK"],
]);
const ARCH = new Map(Object.entries(K.elf.machines).map(([id, label]) => [Number(id), label]));
const DT = new Map<number, string>([
  [0, "NULL"], [1, "NEEDED"], [2, "RELA"], [3, "RELASZ"], [4, "HASH"], [5, "STRTAB"], [6, "SYMTAB"],
  [7, "REL"], [8, "RELSZ"], [10, "STRSZ"], [11, "SYMENT"], [23, "JMPREL"], [30, "FLAGS"],
]);
export const elfArch = (v?: number) => (v === undefined ? UNKNOWN : (ARCH.get(v) ?? `e_machine ${hex(v)}`));

export type ElfSection = {
  name: string;
  type: number;
  addr: number;
  off: number;
  size: number;
  link: number;
  entsize: number;
};

/** ELF 观测。符号计数按 entsize 折算，entsize 为 0 时只报字节长度。 */
export function parseElf(buf: Buffer, cap = 24): string[] {
  const out: string[] = [];
  if (!(buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46))
    return [d("e_ident", "非 ELF 魔数@0x0，未按 ELF 解析")];
  const wide = buf[4] === 2,
    le = buf[5] === 1,
    word = wide ? 8 : 4;
  const r = new Reader(buf);
  const u = (o: number, n: number) => (n === 8 ? r.u64(o, le) : n === 4 ? r.u32(o, le) : r.u16(o, le));
  const hdr = (o: number) => u(o, word);
  const type = u(16, 2),
    machine = u(18, 2);
  out.push(
    d("e_ident", `类别 ${wide ? "64" : "32"}@0x4 端序 ${le ? "小" : "大"}@0x5 OSABI ${hex(buf[7] ?? 0)}@0x7 ABI ${buf[8] ?? UNKNOWN}@0x8`),
    d("e_type", ["", "REL", "EXEC", "DYN", "CORE", "PLT"][type ?? 0] || hex(type), 16),
    d("e_machine", elfArch(machine) + (machine === undefined ? "" : ` (${hex(machine)})`), 18),
    d("e_version", String(u(20, 4) ?? UNKNOWN), 20),
    d("e_entry", hex(hdr(24)), 24),
    d("e_phoff", hex(hdr(wide ? 32 : 28)), wide ? 32 : 28),
    d("e_shoff", hex(hdr(wide ? 40 : 32)), wide ? 40 : 32),
    d("e_flags", hex(u(wide ? 48 : 36, 4) ?? 0), wide ? 48 : 36),
    d("e_ehsize", String(u(wide ? 52 : 40, 2) ?? UNKNOWN), wide ? 52 : 40),
  );
  const phentsize = u(wide ? 54 : 42, 2) ?? 0,
    phnum = u(wide ? 56 : 44, 2) ?? 0,
    shentsize = u(wide ? 58 : 46, 2) ?? 0,
    shnum = u(wide ? 60 : 48, 2) ?? 0,
    shstrndx = u(wide ? 62 : 50, 2) ?? 0;
  out.push(
    d("程序头", `每项 ${phentsize} 字节 共 ${phnum} 项`, wide ? 54 : 42),
    d("节头", `每项 ${shentsize} 字节 共 ${shnum} 项`, wide ? 58 : 46),
    d("e_shstrndx", String(shstrndx), wide ? 62 : 50),
  );
  const shBase = hdr(wide ? 40 : 32),
    secSize = wide ? 64 : 40;
  const strOff = shBase === undefined ? undefined : u(shBase + shstrndx * (shentsize || secSize) + (wide ? 24 : 16), 4);
  const secs: ElfSection[] = [];
  if (shBase !== undefined)
    for (let i = 0; i < Math.min(shnum, 192); i++) {
      const s = shBase + i * (shentsize || secSize);
      const nameOff = u(s, 4) ?? 0,
        t = u(s + 4, 4) ?? 0;
      const addr = u(s + (wide ? 16 : 12), word) ?? 0,
        o = u(s + (wide ? 24 : 16), word) ?? 0,
        size = u(s + (wide ? 32 : 20), word) ?? 0,
        link = u(s + (wide ? 40 : 24), 4) ?? 0,
        entsize = u(s + (wide ? 56 : 36), word) ?? 0;
      const name = strOff === undefined ? `#${i}` : (r.cstr(strOff + nameOff, 64) ?? `#${i}`);
      secs.push({ name, type: t, addr, off: o, size, link, entsize });
      out.push(
        d(
          `节[${i}] ${name}`,
          `${SEC.get(t) ?? hex(t)} 地址 ${hex(addr)} 偏移 ${hex(o)} 长度 ${size} link ${link} 每项 ${entsize} 熵 ${size ? (entropy(buf, o, Math.min(size, buf.length - o)) ?? UNKNOWN) : 0}`,
          s,
        ),
      );
    }
  const a2o = (a?: number) => {
    if (!a) return undefined;
    const hit = secs.find(s => s.size && a >= s.addr && a < s.addr + s.size);
    return hit ? hit.off + (a - hit.addr) : undefined;
  };
  for (const kind of [2, 11]) {
    for (const s of secs.filter(x => x.type === kind)) {
      const unit = s.entsize || (wide ? 24 : 16);
      const tab = secs[s.link];
      const names: string[] = [];
      if (tab)
        for (let i = 0; i < Math.min(Math.floor(s.size / unit), cap); i++) {
          const e = s.off + i * unit;
          const nm = r.cstr(tab.off + (u(e, 4) ?? 0), 96);
          const val = u(e + (wide ? 8 : 4), word);
          if (nm) names.push(`${nm}:${hex(val)}`);
          if (names.length >= 8) break;
        }
      out.push(
        d(
          kind === 2 ? "SHT_SYMTAB" : "SHT_DYNSYM",
          `${s.name} 项数 ${s.entsize ? Math.floor(s.size / s.entsize) : UNKNOWN} 每项 ${s.entsize || unit} 字节 偏移 ${hex(s.off)}${names.length ? " 前若干 " + names.join(" ") : ""}`,
          s.off,
        ),
      );
    }
  }
  if (!secs.some(s => s.type === 2)) out.push(d("符号表", "无 SHT_SYMTAB，按已剥离处理（不代表源码符号不存在）"));
  const dyn = secs.find(s => s.type === 6);
  if (dyn) {
    const unit = wide ? 16 : 8;
    const str = secs.find(s => s.type === 3 && s.addr);
    const base = str ? str.off : 0;
    const need: string[] = [];
    const tags: string[] = [];
    for (let i = 0; i < Math.floor(dyn.size / unit); i++) {
      const e = dyn.off + i * unit;
      const tag = wide ? r.u64(e, le) : (r.u32(e, le) ?? 0);
      const val = u(e + (wide ? 8 : 4), word) ?? 0;
      if (tag === 0) break;
      const label = DT.get(tag) ?? hex(tag);
      if (tags.length < 12) tags.push(label);
      if (tag === 1) {
        const nm = r.cstr(base + val, 128);
        if (nm) need.push(nm);
      }
    }
    out.push(
      d(".dynamic", `每项 ${unit} 字节 项数 ${Math.floor(dyn.size / unit)} 偏移 ${hex(dyn.off)} 标记 ${tags.join(" ")}`, dyn.off),
      d("DT_NEEDED", need.length ? need.join(" ") : "未取到名称（strtab 偏移不足）"),
    );
  }
  for (const n of secs.filter(s => s.type === 7)) {
    const namesz = u(n.off, 4) ?? 0,
      desc = u(n.off + 4, 4) ?? 0;
    if ((r.label(n.off + 12, 3) ?? "") === "GNU" && namesz === 4 && desc)
      out.push(d("build-id", (r.bytes(n.off + 12 + ((namesz + 3) & ~3), desc)?.toString("hex") ?? UNKNOWN), n.off));
  }
  const phOff = hdr(wide ? 32 : 28);
  if (phOff !== undefined && phnum) {
    const kinds: string[] = [];
    let interp: string | undefined;
    for (let i = 0; i < Math.min(phnum, 64); i++) {
      const p = phOff + i * (phentsize || (wide ? 56 : 32));
      const t = u(p, 4) ?? 0,
        o = u(p + (wide ? 8 : 4), word) ?? 0;
      kinds.push(PH.get(t) ?? hex(t));
      if (t === 3 && !interp) interp = r.cstr(o, 128);
      if (kinds.length >= 10) break;
    }
    out.push(d("程序头标记", kinds.join(" "), phOff));
    if (interp) out.push(d("PT_INTERP", interp));
  }
  const entry = hdr(24);
  if (entry !== undefined) {
    const hit = secs.find(s => s.size && entry >= s.addr && entry < s.addr + s.size);
    out.push(d("入口所在节", hit ? hit.name : "不在任何节内"));
  }
  if (r.truncated) out.push(d("解析状态", "存在越界读取，后续字段未取"));
  return out;
}

const MACHO_FILE = ["", "OBJECT", "EXECUTE", "FVMLIB", "CORE", "PRELOAD", "DYLIB", "DYLINKER", "BUNDLE"];
const LC = new Map<number, string>([
  [0x1, "LC_SEGMENT"], [0x2, "LC_SYMTAB"], [0x4, "LC_THREAD"], [0x5, "LC_UNIXTHREAD"], [0xb, "LC_DYSYMTAB"],
  [0xc, "LC_LOAD_DYLIB"], [0x18, "LC_LOAD_WEAK_DYLIB"], [0x19, "LC_SEGMENT_64"], [0x1b, "LC_UUID"],
  [0x1c, "LC_RPATH"], [0x1f, "LC_REEXPORT_DYLIB"], [0x22, "LC_DYLD_INFO"], [0x25, "LC_LOAD_UPWARD_DYLIB"],
  [0x26, "LC_DYLD_INFO_ONLY"], [0x2a, "LC_SOURCE_VERSION"], [0x32, "LC_BUILD_VERSION"], [0x80000028, "LC_MAIN"],
]);
const nver = (v?: number) => (v === undefined ? UNKNOWN : `${(v >> 16) & 0xffff}.${(v >> 8) & 0xff}.${v & 0xff}`);
const qver = (v?: number) =>
  v === undefined ? UNKNOWN : `${(v / 2 ** 40) | 0}.${(v >> 30) & 0x3ff}.${(v >> 20) & 0x3ff}.${(v >> 10) & 0x3ff}.${v & 0x3ff}`;

/** Mach-O 观测。load command 按 cmdsize 前进，段表与符号表来自命令体。 */
export function parseMacho(buf: Buffer, cap = 24): string[] {
  const out: string[] = [];
  const probe = new Reader(buf);
  const be = probe.u32(0, false) ?? 0;
  if (![0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe].includes(be))
    return [d("magic", `${hex(be)}@0x0 非 Mach-O，未按 Mach-O 解析`)];
  // 大端写法读出的是原值，小端文件读出的是字节反写值。
  const le = be === 0xcffaedfe || be === 0xcefaedfe;
  const wide = be === 0xfeedfacf || be === 0xcffaedfe;
  const r = new Reader(buf);
  const u = (o: number, n: number) => (n === 8 ? r.u64(o, le) : n === 4 ? r.u32(o, le) : r.u16(o, le));
  const bit = wide ? 64 : 32;
  const cputype = u(4, 4),
    cpusub = u(8, 4),
    filetype = u(12, 4),
    ncmds = u(16, 4) ?? 0,
    sizeofcmds = u(20, 4) ?? 0;
  out.push(
    d("magic", `${hex(be)}@0x0 ${le ? "小" : "大"}端 ${bit} 位`),
    d("cputype", `${cpuName(cputype)} (${hex(cputype)})`, 4),
    d("cpusubtype", hex(cpusub), 8),
    d("filetype", MACHO_FILE[filetype ?? 0] ?? hex(filetype), 12),
    d("ncmds", String(ncmds), 16),
    d("sizeofcmds", String(sizeofcmds), 20),
  );
  let at = wide ? 32 : 28,
    segs = 0,
    syms: number | undefined,
    strsize: number | undefined,
    entry: number | undefined,
    version = "",
    uuid = "";
  const dylibs: string[] = [],
    rpaths: string[] = [],
    cmds: string[] = [];
  for (let i = 0; i < Math.min(ncmds, cap * 6); i++) {
    const cmd = u(at, 4) ?? 0,
      size = u(at + 4, 4) ?? 0;
    if (size < 8) break;
    cmds.push(LC.get(cmd) ?? hex(cmd));
    const six = cmd === 0x19;
    if (cmd === 0x1 || six) {
      const name = r.label(at + 8, 16) ?? "?";
      const fileoff = u(at + (six ? 40 : 32), six ? 8 : 4) ?? 0,
        filesize = u(at + (six ? 48 : 36), six ? 8 : 4) ?? 0,
        nsect = u(at + (six ? 56 : 48), 4) ?? 0;
      segs++;
      out.push(
        d(`段 ${name}`, `vmaddr ${hex(u(at + (six ? 16 : 24), six ? 8 : 4) ?? 0)} 偏移 ${hex(fileoff)} 长度 ${filesize} 节数 ${nsect}`, at),
      );
      if (filesize)
        out.push(d(`段 ${name} 熵`, String(entropy(buf, fileoff, Math.min(filesize, buf.length - fileoff)) ?? UNKNOWN)));
    }
    if (cmd === 0x2) {
      syms = u(at + 12, 4);
      strsize = u(at + 20, 4);
      out.push(
        d("LC_SYMTAB", `符号 ${syms ?? UNKNOWN} 个 每项 ${wide ? 16 : 12} 字节 字符串表 ${strsize ?? UNKNOWN} 字节 偏移 ${hex(u(at + 8, 4) ?? 0)}`, at),
      );
    }
    if (cmd === 0xb) out.push(d("LC_DYSYMTAB", `cmdsize ${size}，字段布局随版本变化，未展开`));
    if ([0xc, 0x18, 0x1f, 0x25].includes(cmd)) {
      const o = u(at + 8, 4);
      dylibs.push(o === undefined ? "?" : (r.cstr(at + o, 256) ?? "?"));
      out.push(d("依赖库", `${LC.get(cmd)} ${r.cstr(at + (o ?? 0), 256) ?? UNKNOWN} 时间 ${hex(u(at + 12, 4) ?? 0)} 兼容 ${nver(u(at + 16, 4))} 当前 ${nver(u(at + 20, 4))}`, at));
    }
    if (cmd === 0x1c) {
      const o = u(at + 8, 4);
      if (o !== undefined) rpaths.push(r.cstr(at + o, 256) ?? "?");
    }
    if (cmd === 0x80000028) entry = u(at + 8, 8);
    if (cmd === 0x32) version = `平台 ${u(at + 8, 4)} 最低 ${nver(u(at + 12, 4))} SDK ${nver(u(at + 16, 4))} 工具 ${u(at + 20, 4)}`;
    if (cmd === 0x2a) version = version || `源版本 ${qver(u(at + 8, 8))}`;
    if (cmd === 0x1b) uuid = r.bytes(at + 8, 16)?.toString("hex") ?? "";
    if (cmd === 0x5 || cmd === 0x4) out.push(d(LC.get(cmd) ?? "LC_THREAD", `cmdsize ${size}，寄存器状态按架构解释，未展开`));
    at += size;
  }
  out.push(d("命令序列", cmds.slice(0, cap * 2).join(" ")));
  out.push(d("段计数", String(segs)));
  if (dylibs.length) out.push(d("依赖库数", String(dylibs.length)));
  if (rpaths.length) out.push(d("LC_RPATH", rpaths.join(" ")));
  if (entry !== undefined) out.push(d("LC_MAIN entryoff", hex(entry)));
  if (version) out.push(d("版本", version));
  if (uuid) out.push(d("LC_UUID", uuid));
  if (syms === undefined) out.push(d("符号表", "无 LC_SYMTAB，按已剥离处理"));
  if (r.truncated) out.push(d("解析状态", "存在越界读取，后续字段未取"));
  return out;
}

/** fat 容器：逐个架构给出切片偏移，切片内部字段需按该偏移再探一次。 */
export function parseFat(buf: Buffer): string[] {
  const out: string[] = [];
  const r = new Reader(buf);
  // le 表示文件为小端：魔数按大端读成 0xbebafeca 时才是小端 fat，其余字段
  // 必须按同一端序读（原实现用 !le，把标准大端 fat 的架构表读成乱码）。
  const le = r.u32(0, false) === 0xbebafeca;
  const n = r.u32(4, le) ?? 0;
  out.push(d("fat_magic", `${hex(r.u32(0, false))}@0x0 ${le ? "小" : "大"}端`, 0), d("nfat_arch", String(n), 4));
  for (let i = 0; i < Math.min(n, 32); i++) {
    const a = 8 + i * 20;
    const cpu = r.u32(a, le),
      sub = r.u32(a + 4, le),
      off = r.u32(a + 8, le),
      size = r.u32(a + 12, le),
      align = r.u32(a + 16, le);
    out.push(
      d(
        `架构[${i}]`,
        `${cpuName(cpu)} (${hex(cpu)}) subtype ${hex(sub)} 偏移 ${hex(off)} 长度 ${size ?? UNKNOWN} 对齐 2^${align ?? UNKNOWN} 熵 ${off !== undefined && size ? (entropy(buf, off, Math.min(size, buf.length - off)) ?? UNKNOWN) : UNKNOWN}`,
        a,
      ),
    );
  }
  out.push(d("说明", "切片内部字段需按偏移再探一次，本节不推断切片内容"));
  return out;
}
