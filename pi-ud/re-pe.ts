/**
 * PE/COFF 字段提取。RVA 经节表换算，越界记为未解析，不猜测长度。
 * 只观察样本结构，不执行样本、不改写文件。
 */
import { Reader, UNKNOWN, hex, entropy } from "./re.ts";

const ARCH = new Map<number, string>([
  [0x014c, "x86"],
  [0x8664, "x86-64"],
  [0x01c0, "ARM"],
  [0x01c2, "ARM(NT)"],
  [0x01c4, "ARM(Thumb)"],
  [0xaa64, "ARM64"],
  [0x0200, "IA-64"],
  [0x01f0, "PowerPC"],
  [0x01f1, "PowerPC(FP)"],
  [0x0184, "Alpha"],
  [0x0266, "MIPS16"],
  [0x0366, "MIPS(FPU)"],
  [0x0466, "MIPS(FPU16)"],
  [0x5032, "RISC-V 32"],
  [0x5064, "RISC-V 64"],
  [0x5128, "RISC-V 128"],
]);
export const peArch = (v?: number) =>
  v === undefined ? UNKNOWN : (ARCH.get(v) ?? `Machine ${hex(v)}`);
const SHELL = new Set(["UPX0", "UPX1", ".UPX0", ".UPX1", "MPRESS1", "MPRESS2", "PECompact2", "NsPack", "VMProtect"]);
const d = (name: string, value: string, off?: number) =>
  `${name} ${value}${off === undefined ? "" : " @" + hex(off)}`;

export type Section = {
  name: string;
  va: number;
  vsize: number;
  ptr: number;
  len: number;
  ent?: number;
};

/** 节表：名称、虚拟地址、原始偏移与逐节熵。熵 ≥7.5 只说明可能是压缩或加密段。 */
export function peSections(r: Reader, base: number, nsec: number, cap = 96): Section[] {
  const out: Section[] = [];
  for (let i = 0; i < Math.min(nsec, cap); i++) {
    const s = base + i * 40;
    const vsize = r.u32(s + 8, true),
      va = r.u32(s + 12, true),
      len = r.u32(s + 16, true),
      ptr = r.u32(s + 20, true);
    if (vsize === undefined || va === undefined || len === undefined || ptr === undefined) break;
    const name = r.label(s, 8) ?? `#${i}`;
    const ent = len ? entropy(r.buf, ptr, Math.min(len, r.buf.length - ptr)) : undefined;
    out.push({ name, va, vsize, ptr, len, ent });
  }
  return out;
}

export function rvaToOffset(secs: Section[], rva?: number) {
  if (!rva) return undefined;
  const hit = secs.find(s => rva >= s.va && rva < s.va + Math.max(s.vsize, s.len));
  return hit ? hit.ptr + (rva - hit.va) : undefined;
}

/** 数据目录项。index 超出 NumberOfRvaAndSizes 时按未导出处理。 */
export function peDir(r: Reader, dirBase: number, count: number | undefined, index: number) {
  if (count !== undefined && index >= count) return undefined;
  const at = dirBase + index * 8;
  const rva = r.u32(at, true);
  return rva === undefined ? undefined : { rva, size: r.u32(at + 4, true), at };
}

/** 导入表：DLL 名与前若干函数名或序号。INT 与 IAT 都为空的项是结束标记。 */
export function peImports(r: Reader, at: number, secs: Section[], wide: boolean, dlls = 24, fn = 6) {
  const out: Array<{ dll: string; names: string[]; ordinalOnly: boolean }> = [];
  for (let i = 0; i < dlls; i++) {
    const e = at + i * 20;
    const orig = r.u32(e, true),
      name = r.u32(e + 12, true),
      thunk = r.u32(e + 16, true);
    if (orig === undefined || name === undefined || thunk === undefined) break;
    if (!orig && !name && !thunk) break;
    const dll = name ? r.cstr(rvaToOffset(secs, name) ?? -1, 256) : undefined;
    if (!dll) break;
    const table = rvaToOffset(secs, orig || thunk);
    const names: string[] = [];
    let ordinalOnly = false;
    if (table !== undefined)
      for (let k = 0; k < fn; k++) {
        const t = wide ? r.u64(table + k * 8, true) : r.u32(table + k * 4, true);
        if (!t) break;
        const flag = wide ? 2 ** 63 : 2 ** 31;
        if (t >= flag) {
          names.push("#" + (t & 0xffff));
          ordinalOnly = true;
          continue;
        }
        const where = rvaToOffset(secs, t);
        const nm = where === undefined ? undefined : r.cstr(where + 2, 128);
        if (nm) names.push(nm);
      }
    out.push({ dll, names, ordinalOnly });
  }
  return out;
}

/** 导出表：函数与名称计数、前若干名称。名称表偏移是 RVA。 */
export function peExports(r: Reader, at: number, secs: Section[], cap = 12) {
  const nf = r.u32(at + 20, true),
    nn = r.u32(at + 24, true),
    list = r.u32(at + 32, true),
    base = r.u32(at + 16, true);
  const names: string[] = [];
  const start = rvaToOffset(secs, list);
  if (start !== undefined)
    for (let i = 0; i < Math.min(nn ?? 0, cap); i++) {
      const nm = r.cstr(rvaToOffset(secs, r.u32(start + i * 4, true)) ?? -1, 128);
      if (!nm) break;
      names.push(nm);
    }
  return { functions: nf, named: nn, ordinalBase: base, names };
}

/** CodeView 调试目录：PDB 路径与 GUID 是定位构建来源的直接证据。 */
export function peCodeView(r: Reader, at: number, count: number) {
  const out: Array<{ pdb?: string; guid?: string; age?: number; type: number; data?: number }> = [];
  for (let i = 0; i < Math.min(count, 8); i++) {
    const e = at + i * 28;
    const type = r.u32(e + 12, true),
      ptr = r.u32(e + 24, true);
    if (type === undefined) break;
    if (type === 2 && ptr && r.label(ptr, 4) === "RSDS")
      out.push({
        type,
        pdb: r.cstr(ptr + 24, 1024),
        guid: r.bytes(ptr + 4, 16)?.toString("hex"),
        age: r.u32(ptr + 20, true),
        data: ptr,
      });
    else out.push({ type, data: ptr });
  }
  return out;
}

/** PE 全量观测。返回带偏移的行，供探针输出；不含任何改写建议。 */
export function parsePe(buf: Buffer, cap = 24): string[] {
  const r = new Reader(buf);
  const out: string[] = [];
  const pe = r.u32(0x3c, true);
  if (pe === undefined) return [d("e_lfanew", UNKNOWN, 0x3c), d("说明", "不足 0x40 字节，未解析 COFF")];
  if (!(r.u8(pe) === 0x50 && r.u8(pe + 1) === 0x45 && r.u8(pe + 2) === 0 && r.u8(pe + 3) === 0))
    return [d("e_lfanew", hex(pe), 0x3c), d("签名", "该处不是 PE\\0\\0，不按 COFF 继续")];
  const coff = pe + 4,
    opt = coff + 20;
  const machine = r.u16(coff, true),
    nsec = r.u16(coff + 2, true) ?? 0,
    symtab = r.u32(coff + 8, true),
    nsyms = r.u32(coff + 12, true),
    optSize = r.u16(coff + 16, true),
    chars = r.u16(coff + 18, true);
  const magic = r.u16(opt, true),
    wide = magic === 0x20b;
  const stamp = r.u32(coff + 4, true);
  out.push(
    d("e_lfanew", hex(pe), 0x3c),
    d("签名", "PE\\0\\0", pe),
    d("Machine", peArch(machine) + (machine === undefined ? "" : ` (${hex(machine)})`), coff),
    d("NumberOfSections", String(nsec), coff + 2),
    d("TimeDateStamp", stamp === undefined ? UNKNOWN : hex(stamp), coff + 4),
    d("Characteristics", chars === undefined ? UNKNOWN : hex(chars), coff + 18),
    d("OptionalHeader", wide === undefined ? UNKNOWN : wide ? "0x20b PE32+" : "0x10b PE32", opt),
    d("SizeOfOptionalHeader", String(optSize), coff + 16),
  );
  if (symtab) out.push(d("PointerToSymbolTable", hex(symtab), coff + 8), d("NumberOfSymbols", String(nsyms), coff + 12));
  const entry = r.u32(opt + 16, true);
  out.push(d("AddressOfEntryPoint", entry === undefined ? UNKNOWN : hex(entry), opt + 16));
  out.push(
    wide
      ? d("ImageBase", hex(r.u64(opt + 24, true)), opt + 24)
      : d("ImageBase", hex(r.u32(opt + 28, true)), opt + 28),
  );
  out.push(
    wide
      ? d("SizeOfImage", String(r.u32(opt + 60, true)), opt + 60)
      : d("SizeOfImage", String(r.u32(opt + 52, true)), opt + 52),
  );
  const ndir = wide ? r.u16(opt + 116, true) : r.u16(opt + 92, true);
  const dirBase = wide ? opt + 120 : opt + 96;
  out.push(d("NumberOfRvaAndSizes", ndir === undefined ? UNKNOWN : String(ndir), wide ? opt + 116 : opt + 92));
  const secs = peSections(r, opt + (optSize ?? 0), nsec);
  for (const [i, s] of secs.entries())
    out.push(
      d(
        `节[${i}] ${s.name}`,
        `VA ${hex(s.va)} 虚长 ${s.vsize} 原始 ${hex(s.ptr)} 原始长 ${s.len} 熵 ${s.ent ?? UNKNOWN}`,
        opt + (optSize ?? 0) + i * 40,
      ),
    );
  const rva = (i: number) => {
    const dir = peDir(r, dirBase, ndir, i);
    return dir ? { ...dir, at: rvaToOffset(secs, dir.rva) } : undefined;
  };
  const exp = rva(0),
    imp = rva(1),
    dbg = rva(6),
    tls = rva(9),
    cli = rva(14);
  if (imp?.at === undefined && imp) out.push(d("导入表 RVA", hex(imp.rva), imp.at), d("导入表", "RVA 不在节内，未解析"));
  if (imp?.at !== undefined) {
    for (const it of peImports(r, imp.at, secs, wide, cap))
      out.push(
        d(
          `DLL ${it.dll}`,
          `${it.names.length ? it.names.join(" ") : "无数值项"}${it.ordinalOnly ? " 含序号导出" : ""}`,
        ),
      );
    out.push(d("导入表偏移", hex(imp.at), imp.at), d("导入目录大小", String(imp.size ?? UNKNOWN)));
  }
  if (exp?.at !== undefined) {
    const e = peExports(r, exp.at, secs, 8);
    out.push(
      d("导出函数数", String(e.functions ?? UNKNOWN), exp.at + 20),
      d("导出名数", String(e.named ?? UNKNOWN), exp.at + 24),
      d("序号基址", String(e.ordinalBase ?? UNKNOWN), exp.at + 16),
      d("导出名", e.names.length ? e.names.join(" ") : "未取到名称"),
    );
  } else if (exp) out.push(d("导出表 RVA", hex(exp.rva), exp.at), d("导出表", "RVA 不在节内，未解析"));
  if (dbg?.at !== undefined)
    for (const c of peCodeView(r, dbg.at, Math.floor((dbg.size ?? 0) / 28)))
      out.push(
        c.pdb
          ? d("CodeView", `PDB ${c.pdb} GUID ${c.guid ?? UNKNOWN} 年龄 ${c.age ?? UNKNOWN}`, c.data ?? dbg.at)
          : d("调试目录", `类型 ${c.type} 数据 ${c.data === undefined ? UNKNOWN : hex(c.data)}`, dbg.at),
      );
  if (tls) out.push(d("TLS 目录 RVA", hex(tls.rva), tls.at), d("TLS 回调", "字段是 VA，未换算基址，不报告回调数"));
  if (cli?.at !== undefined)
    out.push(
      d(
        "CLI 头",
        `大小 ${cli.at ? String(r.u32(cli.at, true)) : UNKNOWN} 元数据 RVA ${hex(r.u32(cli.at + 12, true))}`,
        cli.at,
      ),
      d("托管程序集", "存在 CLI 头，元数据需按 ECMA-335 另解"),
    );
  else if (cli) out.push(d("CLI 头 RVA", hex(cli.rva), cli.at), d("CLI 头", "RVA 不在节内，未解析"));
  const shell = secs.filter(s => SHELL.has(s.name));
  const high = secs.filter(s => s.len && (s.ent ?? 0) >= 7.5);
  out.push(
    d(
      "壳线索",
      shell.length
        ? `节名 ${shell.map(s => s.name).join(" ")} 属已知加壳器段名`
        : high.length
          ? `${high.length} 个节熵 ≥7.5，可能是压缩或加密段`
          : "无已知段名，也无高熵节",
    ),
  );
  if (entry !== undefined && secs.length) {
    const hit = secs.find(s => entry >= s.va && entry < s.va + Math.max(s.vsize, s.len));
    out.push(d("入口所在节", hit ? hit.name : "不在任何节内，可能是壳入口"));
  }
  if (r.truncated) out.push(d("解析状态", "存在越界读取，后续字段未取"));
  return out;
}
