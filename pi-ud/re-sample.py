"""Triage one local binary sample: container, headers, sections, symbols, entropy, strings.

Standard library only. One JSON request on stdin, one JSON report on stdout.
The sample is never written and no external analyser is invoked; next-step
commands are printed as text so the operator decides.
"""

import json
import math
import struct
import sys
from pathlib import Path
from stat import S_ISLNK

MAX_FILE = 48 << 20
MAX_SCAN = 4 << 20
MAX_TEXT = 11000
MAX_SECTIONS = 40
SAMPLE = b""
PY_MAGIC = (0, 0)
MAX_NAMES = 20
MAX_STRINGS = 80
BLOCK = 4096
RESERVED = {"CON", "PRN", "AUX", "NUL"} | {"COM%d" % n for n in range(1, 10)} | {"LPT%d" % n for n in range(1, 10)}

KIND = {
    "elf": "ELF", "pe": "PE/COFF", "macho": "Mach-O", "fat": "Mach-O Fat",
    "zip": "ZIP 族", "class": "Java class", "dex": "DEX", "wasm": "WebAssembly",
    "pyc": "Python 字节码", "gz": "gzip", "zlib": "zlib", "bz2": "bzip2",
    "xz": "xz/LZMA2", "zstd": "Zstandard", "7z": "7z", "rar": "RAR",
    "pdf": "PDF", "sqlite": "SQLite", "cfb": "CFB/OLE", "png": "PNG",
    "jpeg": "JPEG", "gif": "GIF", "bmp": "BMP", "tar": "tar", "blob": "未识别容器",
}
ELF_MACHINE = {2: "SPARC", 3: "x86", 8: "MIPS", 20: "PowerPC", 21: "PowerPC64", 22: "s390",
               40: "ARM", 42: "SuperH", 62: "x86-64", 83: "AArch64", 183: "AArch64", 243: "RISC-V"}
ELF_TYPE = {0: "无类型", 1: "REL", 2: "EXEC", 3: "DYN(PIE/共享库)", 4: "CORE"}
ELF_OSABI = {0: "SysV", 3: "Linux", 64: "ARM", 97: "Solaris"}
CPU = {7: "ppc", 0x01000007: "x86-64", 12: "arm", 0x0100000C: "arm64",
       18: "ppc", 0x01000012: "ppc64", 8: "mips", 24: "sparc", 0x0100000C: "arm64"}
PE_MACHINE = {0x014C: "x86", 0x8664: "x86-64", 0x01C0: "ARM", 0x01C4: "ARM(Thumb2)",
              0xAA64: "ARM64", 0x01C2: "ARM64(EC)", 0x0200: "IA64", 0x1F0: "PowerPC",
              0x9041: "M32R", 0x520F: "TRICORE", 0x466: "RISC-V32", 0x4668: "RISC-V64",
              0x5128: "RISCV32", 0x5130: "RISCV64", 0x5132: "RISCV128", 0: "未知"}
MACHO_FILE = {1: "OBJECT", 2: "EXECUTE", 4: "CORE", 6: "DYLIB", 7: "DYLINKER",
              8: "BUNDLE", 10: "DSYM", 11: "KEXT"}
ZIP_METHOD = {0: "stored", 6: "implode", 8: "deflate", 9: "deflate64", 10: "bz2",
              12: "lzma", 14: "zstd", 93: "xz", 98: "ppmd"}
SHELL_TAGS = ("UPX", "aspack", "Themida", "VMProtect", "vmp", "MPRESS", "PECompact",
              "enigma", "armadillo", ".petite", "Mew32", "MEW")
NESTED = [(b"\x7fELF", "elf"), (b"PK\x03\x04", "zip"), (b"\x1f\x8b\x08", "gz"),
          (b"BZh", "bz2"), (b"\xfd7zXZ\x00", "xz"), (b"%PDF", "pdf"),
          (b"SQLite format 3", "sqlite"), (b"\x89PNG", "png"), (b"\xff\xd8\xff", "jpeg"),
          (b"\x00asm", "wasm"), (b"7z\xbc\xaf'\x1c", "7z"), (b"Rar!\x1a\x07", "rar"),
          (b"\xd0\xcf\x11\xe0", "cfb"), (b"dex\n0", "dex")]


try:
    from importlib.util import MAGIC_NUMBER as _MAGIC
    PY_MAGIC = (int.from_bytes(bytes(_MAGIC[:2]), "little"), 0)
except Exception:
    PY_MAGIC = (0, 0)


def uint(b, off, n, e="<"):
    """One scalar of n bytes, or None when the offset runs past the sample."""
    fmt = e + {2: "H", 4: "I", 8: "Q"}[n]
    if off is None or off < 0 or off + struct.calcsize(fmt) > len(b):
        return None
    return struct.unpack_from(fmt, b, off)[0]


def fixed(b, off, size):
    raw = b[off:off + size]
    return raw if len(raw) == size else None


def text_at(b, off, limit=200):
    if off is None or not 0 <= off < len(b):
        return ""
    end = b.find(b"\0", off, off + limit)
    raw = b[off:end if end > 0 else min(off + limit, len(b))]
    return raw.decode("utf-8", "replace").strip("\x00 ")


def entropy(data):
    """Shannon entropy in bits per byte."""
    if not data:
        return 0.0
    counts = [0] * 256
    for index in range(0, len(data)):
        counts[data[index]] += 1
    total = float(len(data))
    return -sum((c / total) * math.log2(c / total) for c in counts if c)


def bands(data, limit=64):
    """Entropy per BLOCK-sized window, capped so the report stays printable."""
    out = []
    for index in range(0, min(len(data), limit * BLOCK), BLOCK):
        piece = data[index:index + BLOCK]
        if len(piece) < 512:
            break
        out.append((index, round(entropy(piece), 2)))
    return out


def grade(value):
    if value >= 7.30:
        return "高熵，疑似压缩或加密"
    if value >= 6.50:
        return "中熵，可能含压缩数据"
    if value < 4.00:
        return "低熵，多为代码或文本"
    return "常规熵"


def runs(data, base=0, minlen=5, cap=MAX_STRINGS, utf16=False):
    """Offset-tagged printable runs. utf16=True scans UTF-16LE pairs."""
    step, index, size, found = (2 if utf16 else 1), 0, len(data), []
    while index + step * minlen <= size and len(found) < cap:
        def printable(at):
            unit = data[at:at + step]
            if len(unit) < step:
                return False
            return 32 <= unit[0] < 127 and (unit[1] == 0 if utf16 else True)
        if not all(printable(index + k * step) for k in range(minlen)):
            index += 1
            continue
        start = index
        while index + step <= size and (index - start) // step < 512 and printable(index):
            index += step
        chunk = data[start:index]
        if chunk:
            found.append((base + start, (chunk.decode("utf-16-le" if utf16 else "ascii", "replace"))))
        index += 1
    return found


class Facts(dict):
    """Bounded triage record. Keys stay small so the harness can print them."""

    def __init__(self, kind):
        dict.__init__(self)
        self["kind"] = kind
        self["label"] = KIND.get(kind, kind)
        for key in ("sections", "symbols", "imports", "libs", "notes", "hints", "nested"):
            self[key] = []

    def note(self, item):
        if len(self["notes"]) < 20:
            self["notes"].append(item)
        return self

    def hint(self, item):
        if len(self["hints"]) < 10:
            self["hints"].append(item)
        return self

    def section(self, name, off, size, extra=""):
        if len(self["sections"]) >= MAX_SECTIONS or off is None:
            return
        piece = SAMPLE[off:off + min(size or 0, 1 << 18)] if 0 <= off < len(SAMPLE) else b""
        value = round(entropy(piece), 2) if len(piece) > 512 else None
        self["sections"].append({"name": name or "?", "off": off, "size": size or 0,
                                 "ent": value, "extra": extra})


def elf(b):
    """ELF32/64 headers, sections, symbols and dynamic dependencies."""
    wide, e = b[4] == 2, (">" if b[5] == 2 else "<")
    n = 8 if wide else 4
    f = Facts("elf")
    f["bits"], f["endian"] = 64 if wide else 32, "大端" if e == ">" else "小端"
    machine = uint(b, 18, 2, e)
    f["arch"] = ELF_MACHINE.get(machine, "未知架构(0x%x)" % (machine or 0))
    f["objtype"] = ELF_TYPE.get(uint(b, 16, 2, e), "未知")
    f["os"] = ELF_OSABI.get(b[7], "ABI%d" % b[7])
    f["entry"] = uint(b, 24, n, e)
    phoff = uint(b, 32 if wide else 28, n, e) or 0
    phent, phnum = uint(b, 54 if wide else 42, 2, e) or 0, uint(b, 56 if wide else 44, 2, e) or 0
    shoff = uint(b, 40 if wide else 32, n, e) or 0
    shent = uint(b, 58 if wide else 46, 2, e) or 0
    shnum, shstrndx = uint(b, 60 if wide else 48, 2, e) or 0, uint(b, 62 if wide else 50, 2, e) or 0
    if not shoff or shent < (64 if wide else 40) or not shnum:
        f["symcount"], f["symkind"] = 0, "无"
        f.note("节头表缺失或 e_shoff/e_shentsize 非法，位数与架构取自文件头，段布局未知")
        for index in range(min(phnum, 24)):
            at = phoff + index * (phent or (56 if wide else 32))
            f.section("seg%d" % index, uint(b, at + (8 if wide else 4), n, e) or 0,
                      uint(b, at + (32 if wide else 16), n, e) or 0, "ptype=0x%x" % (uint(b, at, 4, e) or 0))
        f.hint("符号表缺失：写清推断依据，不要把地址当成函数名")
        return f
    rows = []
    for index in range(min(shnum, 1024)):
        at = shoff + index * shent
        rows.append({"name": uint(b, at, 4, e) or 0, "type": uint(b, at + 4, 4, e) or 0,
                     "flags": uint(b, at + 8, n, e) or 0, "addr": uint(b, at + (16 if wide else 12), n, e) or 0,
                     "off": uint(b, at + (24 if wide else 16), n, e) or 0,
                     "size": uint(b, at + (32 if wide else 20), n, e) or 0,
                     "link": uint(b, at + (40 if wide else 24), 4, e) or 0,
                     "entsize": uint(b, at + (56 if wide else 36), n, e) or 0})
    head = rows[shstrndx] if shstrndx < len(rows) else None

    def label(at):
        return text_at(b, head["off"] + at, 96) if (head and at and at < head["size"]) else ""

    def pool(row):
        other = rows[row["link"]] if row["link"] < len(rows) else None
        return (other["off"], other["size"]) if (other and other["type"] == 3) else None

    syms, kind, dynamic = 0, "", []
    for index, row in enumerate(rows):
        if row["type"] in (2, 11) and row["size"]:
            step, table = row["entsize"] or (24 if wide else 16), pool(row)
            count = row["size"] // step
            syms, kind = syms + count, "符号表" if row["type"] == 2 else "动态符号表"
            if table:
                for slot in range(min(count, 8)):
                    item, ref = row["off"] + slot * step, uint(b, row["off"] + slot * step, 4, e)
                    if ref and ref < table[1]:
                        f["symbols"].append("%s @0x%x" % (text_at(b, table[0] + ref, 96),
                                                          uint(b, item + (8 if wide else 4), n, e) or 0))
        if row["type"] == 6 and row["size"]:
            table = pool(row)
            for slot in range(0, min(row["size"], 4096), n * 2):
                tag, val = uint(b, row["off"] + slot, n, e), uint(b, row["off"] + slot + n, n, e)
                if tag == 0:
                    break
                if tag in (1, 14) and table and val is not None and val < table[1]:
                    dynamic.append("%s %s" % ("DT_NEEDED" if tag == 1 else "DT_SONAME",
                                              text_at(b, table[0] + val, 128)))
        if label(row["name"]) == ".note.gnu.build-id" and row["size"] >= 32:
            f["buildid"] = b[row["off"] + 16:row["off"] + 32].hex()
        f.section(label(row["name"]) or "sec%d" % index, row["off"], row["size"],
                  "type=%s addr=0x%x%s" % ({1: "PROGBITS", 2: "SYMTAB", 3: "STRTAB", 6: "DYNAMIC",
                                            8: "NOTE", 0x6FFFFFF6: "GNU_HASH",
                                            0x70000003: "ARM_EXIDX"}.get(row["type"], "0x%x" % row["type"]),
                                           row["addr"], " AX" if row["flags"] & 4 else ""))
    f["symcount"], f["symkind"] = syms, kind or "无"
    f["imports"] = dynamic[:MAX_NAMES]
    f["libs"] = [item[9:] for item in dynamic if item.startswith("DT_NEEDED ")]
    f.note("e_shoff=0x%x e_shentsize=%d e_phoff=0x%x e_phentsize=%d e_flags=0x%x"
           % (shoff, shent, phoff, phent, uint(b, 48, 4, e) or 0))
    if not syms:
        f.hint("符号表缺失：写清推断依据，不要把地址当成函数名")
    return f


def cname(b, at, size):
    raw = fixed(b, at, size) or b""
    return raw.split(b"\0")[0].decode("ascii", "replace").strip()


def pe(b):
    """PE/COFF: file header, optional header, sections, imports, exports, debug."""
    f = Facts("pe")
    f["endian"] = "小端"
    at = uint(b, 0x3C, 4)
    if at is None or fixed(b, at, 4) != b"PE\0\0":
        f["symcount"], f["symkind"] = 0, "无"
        f.note("MS-DOS 头有效但缺 PE 签名，按 OBJ 或杂项处理")
        return f
    coff = at + 4
    machine, nsec = uint(b, coff, 2), uint(b, coff + 2, 2) or 0
    chars, sym_ptr = uint(b, coff + 18, 2) or 0, uint(b, coff + 8, 4) or 0
    sym_num = uint(b, coff + 12, 4) or 0
    f["arch"] = PE_MACHINE.get(machine, "未知架构(0x%x)" % (machine or 0))
    f["objtype"] = "DLL" if chars & 0x2000 else "EXE"
    opt, optsz = coff + 20, uint(b, coff + 16, 2) or 0
    wide = uint(b, opt, 2) == 0x20B
    f["bits"], f["entry"] = (64 if wide else 32), uint(b, opt + 16, 4)
    f["imagebase"] = uint(b, opt + (24 if wide else 28), 8 if wide else 4)
    table = {0: "导出", 1: "导入", 2: "资源", 3: "异常", 5: "TLS", 6: "调试", 9: "重定位", 14: "CLI(.NET)"}
    # 实测：PE32+ 数据目录在可选头 +112（240-128），PE32 在 +96；目录数在其前 4 字节。
    heads = opt + (112 if wide else 96)
    num = uint(b, heads - 4, 4) or 0
    if not 0 < num <= 32 and optsz >= 128:
        heads, num = opt + optsz - 128, uint(b, opt + optsz - 132, 4) or 0
    dd = {}
    for index, tag in table.items():
        rva, size = uint(b, heads + index * 8, 4), uint(b, heads + index * 8 + 4, 4)
        if rva:
            dd[index] = (rva, size)
    slots = []

    def offset_of(rva):
        for va, vsz, praw, raw in slots:
            if va <= rva < va + max(vsz, raw, 1):
                return praw + (rva - va)
        return rva if rva < len(b) else None

    start = opt + optsz
    for index in range(min(nsec, 96)):
        item = start + index * 40
        if uint(b, item + 12, 4) is None:
            break
        name = cname(b, item, 8) or "sec%d" % index
        vsz, va = uint(b, item + 8, 4) or 0, uint(b, item + 12, 4) or 0
        raw, praw = uint(b, item + 16, 4) or 0, uint(b, item + 20, 4) or 0
        flag = uint(b, item + 36, 4) or 0
        slots.append((va, vsz, praw, raw))
        f.section(name, praw, raw, "va=0x%x %s" % (va, "".join(
            x for x, bit in (("r", 0x40000000), ("w", 0x80000000), ("x", 0x20000000)) if flag & bit)))
        if any(tag in name for tag in SHELL_TAGS):
            f.hint("段名 %s 指向已知壳，先剥离再分析" % name)
    if 1 in dd:
        base = offset_of(dd[1][0]) or 0
        for block in range(24):
            entry = base + block * 20
            dll_rva, first, orig = uint(b, entry + 12, 4), uint(b, entry + 16, 4), uint(b, entry, 4)
            if not dll_rva:
                break
            dll = text_at(b, offset_of(dll_rva) or 0, 64)
            thunk, step = offset_of(orig or first), 8 if wide else 4
            got = []
            for slot in range(64):
                item = uint(b, (thunk or 0) + slot * step, 8 if wide else 4)
                if not item or (item >> (63 if wide else 31)) & 1:
                    break
                fn = text_at(b, (offset_of(item & 0x7FFFFFFF) or 0) + 2, 64)
                if fn:
                    got.append(fn)
                if len(got) >= 6:
                    break
            f["libs"].append(dll)
            f["imports"].append("%s!%s" % (dll, ",".join(got)))
    if 0 in dd:
        base = offset_of(dd[0][0])
        if base is not None:
            f["expose"] = "%s 导出函数 %d 命名 %d 序号基 %d" % (
                text_at(b, offset_of(uint(b, base + 12, 4) or 0) or 0, 96), uint(b, base + 20, 4) or 0,
                uint(b, base + 24, 4) or 0, uint(b, base + 16, 4) or 0)
    if 14 in dd:
        base = offset_of(dd[14][0])
        spot = b.find(b"BSJB", base or 0, (base or 0) + 8192) if base is not None else -1
        if spot > 0:
            f["runtime"] = ".NET 元数据 " + text_at(b, spot + 4, 32)
    if 6 in dd:
        base = offset_of(dd[6][0]) or 0
        for block in range(8):
            entry = base + block * 28
            if not uint(b, entry + 12, 4):
                break
            ptr = uint(b, entry + 24, 4)
            if ptr and fixed(b, ptr, 4) == b"RSDS":
                f["pdb"] = text_at(b, ptr + 24, 260)
                break
    f["symcount"], f["symkind"] = (sym_num, "COFF 符号表") if sym_num else (0, "无")
    if sym_ptr and sym_num:
        f["symbols"] = [cname(b, sym_ptr + slot * 18, 8) for slot in range(min(sym_num, 8))]
    f.note("PE32%s 链接器 %d.%d ImageBase=0x%x SizeOfImage=0x%x SizeOfHeaders=0x%x 子系统 %d "
           "DllCharacteristics=0x%x 校验和 0x%x" % ("+" if wide else "", b[opt + 2], b[opt + 3],
           f["imagebase"] or 0, uint(b, opt + (56 if wide else 52), 4) or 0,
           uint(b, opt + (60 if wide else 56), 4) or 0, uint(b, opt + (68 if wide else 64), 2) or 0,
           uint(b, opt + (70 if wide else 66), 2) or 0, uint(b, opt + (64 if wide else 60), 4) or 0))
    f.note("e_lfanew=0x%x 节 %d 数据目录 %d 项 @0x%x %s" % (at, nsec, num, heads - opt,
           " ".join("%s@0x%x(%d)" % (table[k], v[0], v[1]) for k, v in sorted(dd.items()))))
    if not sym_num:
        f.hint("符号表缺失：写清推断依据，不要把地址当成函数名")
    return f


def macho(b):
    """Mach-O 32/64, little or big endian: load commands, segments, symbols, dylibs."""
    # 按大端读出的魔数：0xFEEDFACE/0xFEEDFACF 是大端文件本身，
    # 0xCEFAEDFE/0xCFFAEDFE 是小端文件字节的反写值。
    magic = uint(b, 0, 4, ">")
    wide = magic in (0xFEEDFACF, 0xCFFAEDFE)
    e = ">" if magic in (0xFEEDFACE, 0xFEEDFACF) else "<"
    n = 8 if wide else 4
    f = Facts("macho")
    f["bits"], f["endian"] = (64 if wide else 32), "大端" if e == ">" else "小端"
    cpu = uint(b, 4, 4, e)
    f["arch"] = CPU.get(cpu, "未知CPU(0x%x)" % (cpu or 0))
    f["objtype"] = MACHO_FILE.get(uint(b, 12, 4, e), "未知")
    ncmds, cmdsize = uint(b, 16, 4, e) or 0, uint(b, 20, 4, e) or 0
    f.note("头 %s magic=0x%x ncmds=%d sizeofcmds=%d flags=0x%x"
           % ("64 位" if wide else "32 位", magic or 0, ncmds, cmdsize, uint(b, 24, 4, e) or 0))
    at, syms, kind = 32 if wide else 28, 0, ""
    for _ in range(min(ncmds, 256)):
        cmd, size = uint(b, at, 4, e), uint(b, at + 4, 4, e)
        if not size:
            break
        if cmd in (1, 0x19):
            seg = cname(b, at + 8, 16)
            nsect = uint(b, at + (64 if wide else 48), 4, e) or 0
            f.note("LC_SEGMENT %s vm=0x%x vmsize=0x%x off=0x%x filesz=0x%x %d节"
                   % (seg, uint(b, at + 24, n, e) or 0, uint(b, at + (32 if wide else 28), n, e) or 0,
                      uint(b, at + (40 if wide else 32), n, e) or 0,
                      uint(b, at + (48 if wide else 36), n, e) or 0, nsect))
            for slot in range(min(nsect, 24)):
                item = at + (80 if wide else 64) + slot * (80 if wide else 68)
                f.section("%s,%s" % (seg, cname(b, item, 16)), uint(b, item + (48 if wide else 40), n, e) or 0,
                          uint(b, item + (40 if wide else 36), n, e) or 0,
                          "addr=0x%x flags=0x%x" % (uint(b, item + (32 if wide else 32), n, e) or 0,
                                                    uint(b, item + 56, 4, e) or 0))
        elif cmd == 2:
            symoff, nsyms, stroff, strsize = (uint(b, at + 8 + i * 4, 4, e) for i in range(4))
            syms, kind = nsyms or 0, "LC_SYMTAB"
            f.note("LC_SYMTAB %d 符号 @0x%x 字符串表 0x%x+%d" % (nsyms or 0, symoff or 0, stroff or 0, strsize or 0))
            for slot in range(min(nsyms or 0, 8)):
                ref, size = uint(b, (symoff or 0) + slot * (16 if wide else 12), 4, e), 16 if wide else 12
                if ref and strsize and ref < strsize:
                    f["symbols"].append(text_at(b, (stroff or 0) + ref, 96))
        elif cmd in (0xC, 0xD, 0xF, 0x18, 0x1C):
            shift = uint(b, at + 8, 4, e)
            if shift:
                f["libs"].append(text_at(b, at + shift, 160))
        elif cmd == 0x32:
            f.note("LC_BUILD_VERSION platform=%d minos=0x%x sdk=0x%x"
                   % (uint(b, at + 8, 4, e) or 0, uint(b, at + 12, 4, e) or 0, uint(b, at + 16, 4, e) or 0))
        elif cmd in (0x24, 0x25, 0x26, 0x27):
            f.note("版本命令 0x%x min=0x%x sdk=0x%x" % (cmd, uint(b, at + 8, 4, e) or 0, uint(b, at + 12, 4, e) or 0))
        elif cmd == 0x80000028:
            f["entry"] = uint(b, at + 16, 8, e)
        elif cmd == 5:
            f.note("LC_UNIXTHREAD 存在，入口需按 flavor 与寄存器宽度解析")
        at += size
    f["symcount"], f["symkind"] = syms, kind or "无"
    if not syms:
        f.hint("符号表缺失：写清推断依据，不要把地址当成函数名")
    return f


def fat(b):
    """Universal Mach-O container: one slice per architecture."""
    magic, count = uint(b, 0, 4, ">"), uint(b, 4, 4, ">") or 0
    six = magic == 0xCAFEBABF
    f = Facts("fat")
    f["endian"] = "大端(容器头)"
    step = 32 if six else 20
    for index in range(min(count, 32)):
        at = 8 + index * step
        cpu, sub = uint(b, at, 4, ">"), uint(b, at + 4, 4, ">") or 0
        off = uint(b, at + 8, 8 if six else 4, ">") or 0
        size = uint(b, at + (16 if six else 12), 8 if six else 4, ">") or 0
        f.section("arch%d %s" % (index, CPU.get(cpu, "0x%x" % cpu)), off, size, "subtype=%d" % sub)
    f.note("%d 个架构切片%s，逐个按 Mach-O 解析" % (count, "（64 位偏移）" if six else ""))
    f.hint("切片偏移已给出，读取对应架构再判断位数")
    return f


def zipf(b):
    """ZIP container read through the central directory; APK/JAR stay one level deep."""
    f = Facts("zip")
    tail = b.rfind(b"PK\x05\x06", max(0, len(b) - 66000))
    if tail < 0:
        f.note("未找到中央目录结束记录，按 ZIP 裸数据块处理")
        return f
    count = uint(b, tail + 10, 2) or 0
    at, cd = uint(b, tail + 16, 4) or 0, uint(b, tail + 12, 4) or 0
    f.note("中央目录 0x%x+%d，%d 项，注释 %d 字节" % (cd, count, count, len(b) - tail - 22))
    names, index, seen = [], at, 0
    while index + 46 <= len(b) and seen < count:
        if uint(b, index, 4) != 0x02014B50:
            break
        method, csize, usize = uint(b, index + 10, 2) or 0, uint(b, index + 20, 4) or 0, uint(b, index + 24, 4) or 0
        nlen, elen, dlen = uint(b, index + 28, 2) or 0, uint(b, index + 30, 2) or 0, uint(b, index + 32, 2) or 0
        local = uint(b, index + 42, 4) or 0
        name = text_at(b, index + 46, nlen or 200)
        names.append(name)
        if seen < MAX_SECTIONS:
            f.section(name, local, usize, "%s %d->%d" % (ZIP_METHOD.get(method, "m%d" % method), csize, usize))
        seen += 1
        index += 46 + nlen + elen + dlen
    low = [n.lower() for n in names]
    if "androidmanifest.xml" in low and any(n.endswith(".dex") for n in names):
        f["container"] = "APK"
    elif any(n.startswith("META-INF/") for n in names):
        f["container"] = "JAR/WAR"
    f.note("成员 %d 项，内层魔数探测见 nested" % len(names))
    f["nested"] = ["%s@0x%x" % (n, o) for o, n in scan(b, 8)]
    return f


CLASS_POOL = {1: ("Utf8", -1), 3: ("Integer", 4), 4: ("Float", 4), 5: ("Long", 8), 6: ("Double", 8),
              7: ("Class", 2), 8: ("String", 2), 9: ("Fieldref", 4), 10: ("Methodref", 4),
              11: ("InterfaceMethodref", 4), 12: ("MethodHandle", 3), 15: ("MethodType", 2),
              16: ("Dynamic", 4), 17: ("InvokeDynamic", 4), 19: ("Module", 2), 20: ("Package", 2)}
WASM_SECTION = {0: "custom", 1: "type", 2: "import", 3: "function", 4: "table", 5: "memory",
                6: "global", 7: "export", 8: "start", 9: "element", 10: "code", 11: "data"}


def klass(b):
    """Java class file: version, constant pool shape, declared class name."""
    f = Facts("class")
    f["bits"], f["endian"] = 32, "大端"
    minor, major, count = uint(b, 4, 2, ">"), uint(b, 6, 2, ">"), uint(b, 8, 2, ">") or 0
    f["objtype"] = "Java 字节码 %d.%d" % (major, minor)
    f["symkind"], f["symcount"] = "常量池", count
    index, pool, tags, slot = 10, {}, {}, 0
    while slot < count - 1 and index + 1 < len(b):
        tag = b[index]
        kind, width = CLASS_POOL.get(tag, ("未知标签%d" % tag, 0))
        tags[kind] = tags.get(kind, 0) + 1
        index += 1
        pool[slot] = (tag, index)
        if tag == 1:
            size = uint(b, index, 2, ">") or 0
            index += 2
            if size and len(f["symbols"]) < 12 and 3 <= size <= 120:
                f["symbols"].append(b[index:index + size].decode("utf-8", "replace"))
            index += size
        else:
            index += max(width, 0)
        slot += 2 if tag in (5, 6) else 1
    f.note("常量池 %d 项，遍历 %d 项，标签分布 %s" % (count, slot,
           " ".join("%s=%d" % kv for kv in sorted(tags.items()))))
    declared, head = "", index
    self_ref = uint(b, head + 2, 2, ">") if head + 4 <= len(b) else None
    owner = pool.get(self_ref)
    if owner and owner[0] == 7:
        named = pool.get(uint(b, owner[1], 2, ">"))
        if named and named[0] == 1:
            at, size = named[1], uint(b, named[1], 2, ">") or 0
            declared = b[at + 2:at + 2 + size].decode("utf-8", "replace")
    f["expose"] = declared
    f.note("声明类 %s 接口 %d 个，字段/方法计数需继续遍历表" % (declared or "未解析",
           uint(b, head + 6, 2, ">") or 0))
    return f


def dexf(b):
    f = Facts("dex")
    f["bits"], f["endian"] = 32, "小端"
    f["objtype"] = "DEX %s" % b[4:7].decode("ascii", "replace")
    f["symkind"], f["symcount"] = "string_ids", uint(b, 28, 4) or 0
    f.note("endian_tag=0x%x file_size=%d map_off=0x%x type_ids=%d class_defs=%d"
           % (uint(b, 40, 4) or 0, uint(b, 32, 4) or 0, uint(b, 24, 4) or 0,
              uint(b, 36, 4) or 0, uint(b, 68, 4) or 0))
    f.hint("下一步：apktool/jadx 取源码，或 r2 -a arm 反汇编方法体")
    return f


def wasm(b):
    f = Facts("wasm")
    f["bits"], f["endian"] = 32, "小端(LEB128)"
    f["objtype"] = "WebAssembly 版本 %d" % (uint(b, 4, 4) or 0)
    index, seen, count = 8, {}, 0
    while index < len(b) and count < 64:
        ident = b[index]
        size, shift, at = 0, 0, index + 1
        while at < len(b):
            byte = b[at]
            size |= (byte & 0x7F) << shift
            at += 1
            shift += 7
            if not byte & 0x80:
                break
        name = WASM_SECTION.get(ident, "section%d" % ident)
        seen[name] = seen.get(name, 0) + 1
        if count < MAX_SECTIONS:
            f.section(name, at, size, "id=%d" % ident)
        index, count = at + size, count + 1
    f.note("段计数 %s，长度前缀为 LEB128" % " ".join("%s=%d" % kv for kv in sorted(seen.items())))
    return f


def pyc(b):
    f = Facts("pyc")
    f["bits"], f["endian"] = 32, "小端"
    magic = uint(b, 0, 2) or 0
    f["objtype"] = "Python 字节码 magic=0x%04x %s" % (
        magic, "与当前解释器 %d.%d 一致" % PY_MAGIC[:2] if magic == PY_MAGIC else "需对照版本表")
    f["symkind"], f["symcount"] = "marshal 代码对象", max(0, len(b) - 16)
    f.note("头 16 字节：magic+flags+mtime+size（3.7+），其后为 marshal 序列化代码对象")
    f.hint("下一步：decompyle3/xdis 读字节码，或直接跑 pyc 的 dis 输出")
    return f


def compressed(b):
    """Container headers for the stream formats an analyst meets first."""
    head, tail = b[:4], b[:64]
    if head.startswith(b"\x1f\x8b"):
        flags, out = uint(b, 3, 1) or 0, "gzip 方法 %d mtime=0x%x xfl=%d os=%d" % (
            b[8], uint(b, 4, 4) or 0, b[9], b[10])
        if flags & 8:
            out += " 原名 " + text_at(b, 10, 256)
        return "gz", out
    if head.startswith(b"BZh"):
        return "bz2", "bzip2 层级 %s" % tail[3:4].decode("ascii", "replace")
    if head.startswith(b"\xfd7zXZ\x00"):
        return "xz", "xz/LZMA2 块大小指示=%d" % b[6]
    if head.startswith(b"\x28\xb5\x2f\xfd"):
        return "zstd", "Zstandard 帧描述符=0x%02x 窗口由 flags 决定" % b[4]
    if head.startswith(b"7z\xbc\xaf\x27\x1c"):
        return "7z", "7z 版本 %d.%d，下一头 %s" % (b[6], b[7], "已截断" if len(b) < 32 else "0x%x" % (uint(b, 12, 8) or 0))
    if head.startswith(b"Rar!\x1a\x07"):
        return "rar", "RAR %s" % ("5.0+" if tail[6:7] == b"\x01" else "旧版")
    if head.startswith(b"\x89PNG"):
        return "png", "PNG %dx%d 位深 %d 颜色 %d" % (uint(b, 16, 4, ">") or 0, uint(b, 20, 4, ">") or 0, b[24], b[25])
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg", "JPEG 起始 SOI，尺寸需扫描 SOF 段"
    if head.startswith(b"GIF8"):
        return "gif", "GIF %s %dx%d" % (tail[4:5].decode(), uint(b, 6, 2) or 0, uint(b, 8, 2) or 0)
    if head.startswith(b"BM"):
        return "bmp", "BMP %dx%d %dbpp 数据偏移 0x%x" % (uint(b, 18, 4) or 0, uint(b, 22, 4) or 0,
                                                    uint(b, 28, 2) or 0, uint(b, 10, 4) or 0)
    if head.startswith(b"%PDF"):
        return "pdf", "PDF %s 对象 %d 处，尾部 %%EOF %s" % (
            tail[5:6].decode("ascii", "replace"), b.count(b"obj", 0, MAX_SCAN),
            "有" if b.rfind(b"%%EOF") > 0 else "缺")
    if head.startswith(b"SQLite format 3"):
        return "sqlite", "SQLite 页 %d 字节 表 %d 页 编码 %d" % (uint(b, 16, 2) or 0, uint(b, 28, 4) or 0,
                                                        uint(b, 56, 4) or 0)
    if head.startswith(b"\xd0\xcf\x11\xe0"):
        return "cfb", "CFB/OLE 扇区位移 %d 目录扇区 0x%x 最小扇区 %d" % (
            uint(b, 30, 2) or 0, uint(b, 48, 4) or 0, uint(b, 56, 4) or 0)
    if head.startswith(b"\x78") and (uint(b, 0, 2) or 1) % 31 == 0:
        return "zlib", "zlib 方法 %d 窗口 %d fcheck %d 级别 %d" % (
            b[0] & 0xF, b[0] >> 4, b[1] & 0x1F, (b[1] >> 6) & 3)
    return "blob", ""


def scan(data, cap=12):
    """First-level magic sweep, used for firmware and blob triage."""
    found, window = [], data[:MAX_SCAN]
    for marker, kind in NESTED:
        index = window.find(marker)
        while index >= 0 and len(found) < cap:
            found.append((index, kind))
            index = window.find(marker, index + 1)
    return sorted(found)[:cap]


def detect(b):
    if b[:4] == b"\x7fELF":
        return "elf", elf(b)
    if b[:4] in (b"\xfe\xed\xfa\xce", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe"):
        return "macho", macho(b)
    if b[:4] == b"\xca\xfe\xba\xbf":
        return "fat", fat(b)
    if b[:4] == b"\xca\xfe\xba\xbe":
        return ("class", klass(b)) if uint(b, 4, 2, ">") == 0 else ("fat", fat(b))
    if b[:4] == b"PK\x03\x04":
        return "zip", zipf(b)
    if b[:2] == b"MZ" or (uint(b, 0x3C, 4) or 0) and fixed(b, uint(b, 0x3C, 4), 4) == b"PE\0\0":
        return "pe", pe(b)
    if b[:4] == b"\x00asm":
        return "wasm", wasm(b)
    if b[:4] == b"dex\n":
        return "dex", dexf(b)
    if b[2:4] == b"\r\n" and 2000 < (uint(b, 0, 2) or 0) < 10000:
        return "pyc", pyc(b)
    if b[257:262] == b"ustar":
        out = Facts("tar")
        out["bits"], out["endian"] = 0, "-"
        out.note("tar ustar 头，条目名 0x00 长度 0x1f 偏移 0x125")
        out.hint("下一步：tar -tf 列目录，binwalk 找内层文件系统")
        return "tar", out
    kind, detail = compressed(b)
    out = Facts(kind)
    out["bits"], out["endian"] = (0, "-") if kind in ("blob",) else (None, None)
    if detail:
        out.note(detail)
    return kind, out


HINTS = {
    "elf": "下一步：r2 -a <arch> -b <bits> -c 'aaa;afl' 或 ghidra analyzeHeadless 建工程",
    "pe": "下一步：dnSpy/ILSpy 看 .NET，或 x64dbg 动态跟；导入表已给出依赖",
    "macho": "下一步：otool -L / class-dump（Swift 需 swiftdemangle）",
    "fat": "下一步：lipo -thin 或按切片偏移单独加载",
    "zip": "下一步：解包后逐个样本再初筛；APK 用 apktool/jadx",
    "class": "下一步：javap -c -p 或 CFR 反编译",
    "dex": "下一步：jadx / baksmali",
    "wasm": "下一步：wasm2wat 或 wasmtime 运行",
    "pyc": "下一步：与解释器版本一致的 decompyle3/xdis",
    "blob": "下一步：binwalk -e 找内层容器，再按偏移切块",
}


def analyze(data):
    """Full triage of one sample: container, layout, symbols, entropy, next steps."""
    global SAMPLE
    SAMPLE = data
    kind, f = detect(data)
    f["size"] = len(data)
    f["digest"] = __import__("hashlib").sha256(data).hexdigest()[:32]
    f["ent"] = round(entropy(data[:1 << 22]), 2)
    f["bands"] = bands(data)
    if not f.get("nested"):
        f["nested"] = ["0x%x=%s" % (off, KIND.get(k, k)) for off, k in scan(data)]
    if f["ent"] >= 7.30 and not f.get("symcount"):
        f.hint("整文件高熵且无符号表，先确认是否加壳或压缩，别直接按代码读")
    if not f.get("arch"):
        f.hint("架构字段不适用或需内层解析，别把容器头当架构结论")
    if f.get("arch") and "未知" in str(f.get("arch")):
        f.hint("架构编号未在表内，给出十六进制原值让分析者判断")
    f.hint(HINTS.get(kind, HINTS["blob"]))
    if f.get("endian") == "大端":
        f.hint("大端样本，反汇编器需显式指定 big-endian")
    return kind, f


def render(f):
    lines = [
        "%s  %d 字节 sha256:%s…" % (f["label"], f["size"], f.get("digest", "")[:16]),
        "位数 %s · 字节序 %s · 架构 %s · 类型 %s" % (
            f.get("bits") or "未给出", f.get("endian") or "未给出",
            f.get("arch") or "未给出", f.get("objtype") or "未给出"),
        "入口 %s · 符号 %s(%s) · 依赖 %d" % (
            "0x%x" % f["entry"] if f.get("entry") is not None else "未给出",
            f.get("symkind") or "无", f.get("symcount", 0), len(f.get("libs") or [])),
    ]
    if f.get("os"):
        lines.append("ABI %s · e_flags/扩展 %s" % (f["os"], "0x%x" % (f.get("flags") or 0)))
    lines += ["备注 " + item for item in f["notes"]]
    if f.get("expose"):
        lines.append("导出 " + f["expose"])
    if f.get("runtime"):
        lines.append("运行时 " + f["runtime"])
    if f.get("pdb"):
        lines.append("调试 " + f["pdb"])
    if f.get("buildid"):
        lines.append("build-id " + f["buildid"])
    if f.get("sections"):
        lines.append("段/节 %d 项（熵为空表示样本过小）" % len(f["sections"]))
        for item in f["sections"]:
            lines.append("  %-18s 0x%-8x %8d %s%s" % (
                item["name"][:18], item["off"], item["size"],
                ("ent %.2f " % item["ent"] if item["ent"] is not None else "ent  --   "),
                item["extra"]))
    if f.get("imports"):
        lines.append("导入/动态 %d 项" % len(f["imports"]))
        lines += ["  " + item for item in f["imports"][:MAX_NAMES]]
    if f.get("symbols"):
        lines.append("符号样本 %d 个" % len(f["symbols"]))
        lines += ["  " + item for item in f["symbols"][:12]]
    if f.get("nested"):
        lines.append("内层魔数 " + " ".join(f["nested"][:24]))
    if f.get("bands"):
        lines.append("熵分布 %s 整文件 %.2f（%s）" % (
            " ".join("%d:%.2f" % (off // BLOCK, value) for off, value in f["bands"][:24]),
            f["ent"], grade(f["ent"])))
    lines += ["建议 " + item for item in f["hints"]]
    return "\n".join(lines)[:MAX_TEXT]


def head(b, count=64):
    out = []
    for index in range(0, min(len(b), count), 16):
        piece = b[index:index + 16]
        out.append("%08x  %-47s  %s" % (index, " ".join("%02x" % c for c in piece),
                                        "".join(chr(c) if 32 <= c < 127 else "." for c in piece)))
    return "\n".join(out)


def run(request):
    """Validate one request, read the sample read-only, return the triage report."""
    name = str(request.get("path") or "")
    parts = name.replace("\\", "/").split("/")
    here = Path.cwd()
    target = here
    for part in parts:
        if not part or part == ".":
            continue
        if part == ".." or part.upper().rstrip(". ") in RESERVED or any(ord(c) < 32 for c in part):
            raise ValueError("只接受工作目录内的相对路径，不接受上级目录或设备名")
        target = target / part
        meta = target.lstat() if target.exists() else None
        if meta is not None and (S_ISLNK(meta.st_mode) or getattr(meta, "st_file_attributes", 0) & 1024):
            raise ValueError("不跟随符号链接或目录联接")
    if not target.is_file():
        raise ValueError("样本不存在或不是普通文件")
    size = target.stat().st_size
    if size > MAX_FILE:
        raise ValueError("样本 %d 字节超过 %d 上限，请先切片" % (size, MAX_FILE))
    data = target.read_bytes()
    mode = str(request.get("mode") or "auto")
    if mode == "dump":
        start = max(0, min(int(request.get("offset") or 0), max(0, len(data) - 1)))
        span = data[start:start + min(int(request.get("length") or 256), 4096)]
        return {"text": "%s\n%s" % (head(span, len(span)), "\n".join(
            "0x%x  %s" % (start + off, value) for off, value in runs(span, start, 5, 40))),
            "kind": "dump", "size": len(span), "total": size}
    if mode == "entropy":
        rows = bands(data, 256)
        return {"text": "整文件 %.2f（%s）\n%s" % (entropy(data[:1 << 22]), grade(entropy(data[:1 << 22])),
                                            "\n".join("0x%-8x %.2f %s" % (off, value, grade(value))
                                                      for off, value in rows)),
                "kind": "entropy", "total": size, "block": BLOCK}
    if mode == "strings":
        minlen = max(3, min(int(request.get("minlen") or 5), 32))
        start = max(0, min(int(request.get("offset") or 0), max(0, len(data) - 1)))
        span = data[start:start + min(int(request.get("length") or 1 << 20), 1 << 22)]
        rows = runs(span, start, minlen, MAX_STRINGS, bool(request.get("utf16")))
        return {"text": "\n".join("0x%-8x %s" % (off, value) for off, value in rows) or "窗口内无满足长度的可打印串",
                "kind": "strings", "count": len(rows), "total": size}
    kind, facts = analyze(data)
    text = render(facts)
    if mode == "hex":
        text = head(data) + "\n" + text
    return {"text": text, "kind": kind, "label": facts["label"], "size": size,
            "arch": facts.get("arch"), "bits": facts.get("bits"), "endian": facts.get("endian"),
            "sections": len(facts.get("sections") or []), "symbols": facts.get("symcount"),
            "entropy": facts.get("ent"), "packing": grade(facts.get("ent") or 0)}


if __name__ == "__main__":
    try:
        print(json.dumps(run(json.load(sys.stdin)), ensure_ascii=False))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
