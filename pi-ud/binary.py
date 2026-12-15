"""Read-only structural triage for local binary files. Standard library only."""

import io
import json
import math
import re
import struct
import sys
import tarfile
import zipfile
import hashlib
from pathlib import Path, PureWindowsPath

MAX_FILE = 64 << 20          # 超过此大小只读前窗口，避免整读大文件
SNIFF = 1 << 16              # 格式判定窗口
SCAN = 4 << 20               # 字符串与熵的默认扫描窗口
MAX_LINES = 120              # 字符串条数上限
MAX_SECTIONS = 48
MAX_ENTRIES = 40
BLOCK = 1 << 12              # 熵统计块
REPORT = 9000

ASCII_RUN = re.compile(rb"[\x20-\x7e]{4,}")
UTF16_RUN = re.compile(rb"(?:[\x20-\x7e]\x00){4,}")
PACKERS = {
    b"UPX!": "UPX",
    b".aspack": "ASPack",
    b"MPRESS1": "MPRESS",
    b"PETITE --": "PETITE",
    b"NsPacLe": "nspac",
}

# 架构编号只登记能够确定的取值，其余原样输出编号，避免把猜测写成结论。
ELF_MACHINE = {
    0: "无", 2: "SPARC", 3: "x86-32", 4: "m68k", 8: "MIPS", 10: "SPARC-plus",
    20: "PowerPC", 21: "PowerPC64", 40: "ARM", 42: "SuperH", 43: "SPARCv9",
    50: "IA-64", 62: "x86-64", 183: "AArch64", 189: "MicroBlaze",
    243: "RISC-V", 258: "LoongArch", 4032: "Alpha",
}
ELF_TYPE = {1: "REL 重定位", 2: "EXEC 可执行", 3: "DYN 共享对象", 4: "CORE 核心转储"}
ELF_SECTION = {
    0: "NULL", 1: "PROGBITS", 2: "SYMTAB", 3: "STRTAB", 4: "RELA", 5: "HASH",
    6: "LITERAL", 7: "DYNAMIC", 8: "NOTE", 9: "NOBITS", 11: "DYNSYM",
    0x6FFFFFF6: "GNU_HASH", 0x6FFFFFF8: "GNU_VERNEED",
}
PE_MACHINE = {
    0x14C: "x86-32", 0x8664: "x86-64", 0x1C0: "ARM", 0x1C4: "ARMv7/THUMB2",
    0xAA64: "AArch64", 0x200: "IA-64", 0xEBC: "EFI bytecode",
}
PE_FLAG = {0x2000: "DYNAMIC_BASE", 0x0100: "NO_SEH", 0x0020: "LARGE_ADDRESS_AWARE"}
PE_SUBSYSTEM = {1: "native", 2: "Windows GUI", 3: "Windows CUI", 11: "Windows CUI"}
MACHO_CPU = {
    7: "x86-32", 0x01000007: "x86-64", 12: "ARM", 0x0100000C: "AArch64",
    18: "PowerPC", 19: "PowerPC64",
}
MACHO_TYPE = {1: "OBJECT", 2: "EXECUTE", 6: "DYLIB", 7: "BUNDLE", 8: "DYLINKER", 11: "KIT"}
LC_SEGMENT, LC_SYMTAB, LC_LOAD_DYLIB, LC_ID_DYLIB, LC_SEGMENT_64 = 0x1, 0x2, 0xC, 0xD, 0x19
# 名称只描述位含义，原始掩码同时输出，避免把表错读当成结论。
PE_FILEFLAG = {0x0001: "RELOCS_STRIPPED", 0x0002: "EXECUTABLE_IMAGE", 0x0020: "DEBUG_STRIPPED",
               0x0100: "32BIT_MACHINE", 0x2000: "LARGE_ADDRESS_AWARE"}
PE_DLLFLAG = {0x0020: "HIGH_ENTROPY_VA", 0x0040: "DYNAMIC_BASE", 0x0080: "FORCE_INTEGRITY",
              0x0100: "NX_COMPAT", 0x0200: "NO_ISOLATION", 0x0400: "NO_SEH", 0x0800: "NO_BIND",
              0x1000: "APPCONTAINER", 0x2000: "WDM_DRIVER", 0x8000: "TERMINAL_SERVER_AWARE"}
COMPRESSED = {
    b"\x1f\x8b": "gzip", b"BZh": "bzip2", b"\xfd7zXZ\x00": "xz",
    b"\x28\xb5\x2f\xfd": "zstd", b"\x04\x22\x4d\x18": "lz4", b"\x04\xde\xec": "lz4hc",
}
# 观察到的架构 -> 工具参数。仅为下一步建议，不代表本机已安装对应工具。
TARGETS = {
    "x86-64": ("x86:LE:64:default", "x86", "64"),
    "x86-32": ("x86:LE:32:default", "x86", "32"),
    "AArch64": ("AARCH64:LE:64:v8A", "arm", "64"),
    "ARM": ("ARM:LE:32:v7", "arm", "32"),
    "MIPS": ("MIPS:LE:32:r4000", "mips", "32"),
    "RISC-V": ("RISCV:LE:64:RV64GC", "riscv", "64"),
    "PowerPC": ("PowerPC:BE:32:default", "ppc", "32"),
}
MODES = ("overview", "sections", "strings", "entropy", "container", "inflate", "digest")


def local_file(root, name):
    # Reject Windows devices, UNC names and junctions before following any path.
    parts = str(name).replace("\\", "/").split("/")
    if not name or any(ord(c) < 32 or c in ':*?"<>|' for c in str(name)):
        raise ValueError("只接受工作目录中的相对文件路径")
    path = root
    for part in parts:
        if part == ".":
            continue
        if (not part or part.startswith(".") or part.endswith((" ", "."))
                or PureWindowsPath(part).is_reserved()):
            raise ValueError("禁止绝对路径、上级目录、隐藏文件或设备名")
        path = path / part
        meta = path.lstat()
        if is_link(meta):
            raise ValueError("不跟随链接或目录联接")
    if not path.is_file():
        raise ValueError("只支持工作目录内的普通文件")
    return path


def is_link(meta):
    import stat as flags

    return bool(flags.S_ISLNK(meta.st_mode)) or bool(getattr(meta, "st_file_attributes", 0) & 0x400)


def u16(data, off, endian="<"):
    return struct.unpack_from(endian + "H", data, off)[0] if off + 2 <= len(data) else 0


def u32(data, off, endian="<"):
    return struct.unpack_from(endian + "I", data, off)[0] if off + 4 <= len(data) else 0


def u64(data, off, endian="<"):
    return struct.unpack_from(endian + "Q", data, off)[0] if off + 8 <= len(data) else 0


def shannon(data):
    """Shannon entropy in bits per byte, 0..8."""
    if not data:
        return 0.0
    counts = [0] * 256
    for start in range(0, len(data), 1 << 16):
        chunk = data[start : start + (1 << 16)]
        for value in set(chunk):
            counts[value] += chunk.count(value)
    total = len(data)
    return -sum((seen / total) * math.log2(seen / total) for seen in counts if seen)


def entropy_map(data, off, length, size=BLOCK):
    out, end = [], min(len(data), off + length)
    for start in range(max(0, off), end, size):
        cut = data[start : min(start + size, end)]
        if cut:
            out.append((start, round(shannon(cut), 3)))
    return out


def find_strings(data, off, length, needle="", limit=MAX_LINES):
    """ASCII and UTF-16LE runs with file offsets; the workhorse of manual triage."""
    off, end = max(0, off), min(len(data), off + max(length, 16))
    window = data[off:end]
    want = needle.lower().encode("utf-8", "ignore") if needle else b""
    hits = []
    for pattern, wide in ((ASCII_RUN, False), (UTF16_RUN, True)):
        for match in pattern.finditer(window):
            text = match.group().decode("utf-16-le" if wide else "ascii", "ignore")
            if want and want not in text.lower().encode("utf-8", "ignore"):
                continue
            hits.append((off + match.start(), text[:200]))
            if len(hits) >= limit * 3:
                break
    hits.sort(key=lambda item: item[0])
    return hits[:limit]


def named(value, table):
    if not isinstance(value, int):
        return "未知"
    return table.get(value) or "未知 0x%x" % value


def cut(text, width=120):
    return re.sub(r"[\x00-\x1f\x7f]+", " ", str(text)).strip()[:width]


# --- 格式判定 -----------------------------------------------------------------


def sniff(head):
    """Format from magic only. Returns (key, note); unknown stays unknown."""
    if head[:4] == b"\x7fELF":
        return "elf", ""
    if head[:2] == b"MZ":
        return "pe", ""
    if head[:4] in (b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xce"):
        return "macho", ""
    if head[:4] in (b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca"):
        # 0xCAFEBABE is both a universal Mach-O header and a Java class header.
        endian = ">" if head[0] == 0xCA else "<"
        count, cpu = u32(head, 4, endian), u32(head, 8, endian)
        return ("fat", "") if 0 < count <= 64 and cpu in MACHO_CPU else ("class", "")
    if head[:4] == b"PK\x03\x04" or head[:4] in (b"PK\x05\x06", b"PK\x07\x08"):
        return "zip", ""
    if head[:4] == b"dex\n":
        return "dex", ""
    if head[:8] == b"!<arch>\n":
        return "ar", ""
    for magic, name in COMPRESSED.items():
        if head.startswith(magic):
            return "compressed", name
    if head[:4] == b"%PDF":
        return "pdf", ""
    if head[:4] == b"\x70\x74\x62\x6c":
        return "plist", ""
    return "raw", ""


# --- ELF ----------------------------------------------------------------------


def elf(data, arch):
    endian = "<" if data[5] == 1 else ">"
    bits = 32 if data[4] == 1 else 64
    wide = bits == 64
    machine = u16(data, 18, endian)
    arch.update(name=named(machine, ELF_MACHINE), bits=bits, endian=endian)
    entry = u64(data, 24, endian) if wide else u32(data, 24, endian)
    phoff, shoff = (u64(data, 32, endian), u64(data, 40, endian)) if wide else (
        u32(data, 28, endian), u32(data, 32, endian))
    phnum = u16(data, 56 if wide else 44, endian)
    shnum = u16(data, 60 if wide else 48, endian)
    shstrndx = u16(data, 62 if wide else 50, endian)
    step = u16(data, 58 if wide else 46, endian) or (64 if wide else 40)
    head = [
        "格式 ELF%d %s · %s · 架构 %s · 入口 0x%x"
        % (bits, "小端" if endian == "<" else "大端", named(u16(data, 16, endian), ELF_TYPE),
           arch["name"], entry),
        "  程序头 %d 项 @0x%x · 节头 %d 项 @0x%x · 标志 0x%x"
        % (phnum, phoff, shnum, shoff, u32(data, 48 if wide else 36, endian)),
    ]
    rows = []
    for index in range(min(shnum, MAX_SECTIONS)):
        at = shoff + index * step
        if at + step > len(data):
            break
        rows.append({
            "type": u32(data, at + 4, endian),
            "addr": u64(data, at + 16, endian) if wide else u32(data, at + 12, endian),
            "off": u64(data, at + 24, endian) if wide else u32(data, at + 16, endian),
            "size": u64(data, at + 32, endian) if wide else u32(data, at + 20, endian),
            "name": "",
        })
    if shstrndx < shnum:
        slot = shoff + shstrndx * step
        base = u64(data, slot + 24, endian) if wide else u32(data, slot + 16, endian)
        for index, row in enumerate(rows):
            row["name"] = cstr(data, base + u32(data, shoff + index * step, endian), 24)
    symtab = sum(1 for row in rows if row["type"] == 2)
    dynsym = sum(1 for row in rows if row["type"] == 11)
    head.append("  符号表 %s · 动态符号 %s · 说明 段名来自 shstrtab，未匹配则留空"
                % ("有 %d" % symtab if symtab else "无(已剥离或仅动态)", "有 %d" % dynsym if dynsym else "无"))
    head.append("  节 %d/%d：%s" % (len(rows), shnum, " ".join(
        "%s@0x%x+%d" % (row["name"] or named(row["type"], ELF_SECTION), row["off"], row["size"])
        for row in rows[:16])))
    arch["sections"] = [(row["off"], row["size"], row["name"]) for row in rows]
    arch["packed"] = [PACKERS[b"UPX!"]] if any(
        ".UPX" in (row["name"] or "").upper() for row in rows) else []
    arch["interp"], arch["needs"] = segments(data, phoff, phnum, endian, wide, head)
    arch["sym"] = "无(已剥离)" if not symtab and not dynsym else "有"
    return head


def cstr(data, off, width=64):
    if not off or off >= len(data):
        return ""
    return data[off : off + width].split(b"\x00")[0].decode("utf-8", "ignore").strip()


def segments(data, phoff, phnum, endian, wide, head):
    """PT_INTERP and DT_NEEDED reveal the runtime the loader will pull in.

    Dynamic entries hold virtual addresses, so every string read goes through
    the PT_LOAD map first; a linked image is never treated as a file offset.
    """
    step, loads, interp, dynamic = (56 if wide else 32), [], None, (0, 0)
    for index in range(min(phnum, 64)):
        at = phoff + index * step
        if at + step > len(data):
            break
        ptype = u32(data, at, endian)
        offset = u64(data, at + 8, endian) if wide else u32(data, at + 4, endian)
        vaddr = u64(data, at + 16, endian) if wide else u32(data, at + 8, endian)
        filesz = u64(data, at + 32, endian) if wide else u32(data, at + 16, endian)
        if ptype == 1:  # PT_LOAD
            loads.append((vaddr, offset, filesz))
        elif ptype == 3:  # PT_INTERP
            interp = cstr(data, offset, 128)
        elif ptype == 2:  # PT_DYNAMIC
            dynamic = (offset, filesz)

    def locate(addr):
        for vaddr, offset, filesz in loads:
            if vaddr <= addr < vaddr + filesz:
                return offset + (addr - vaddr)
        return addr if addr < len(data) else None

    need = []
    if dynamic[0]:
        scan = data[dynamic[0] : dynamic[0] + min(dynamic[1], 4096)]
        for position in range(0, len(scan) - (16 if wide else 8) + 1, 16 if wide else 8):
            tag = struct.unpack_from(endian + "q", scan, position)[0]
            value = u64(data, dynamic[0] + position + (8 if wide else 4), endian)
            if tag == 0:  # DT_NULL
                break
            if tag == 1 and value:  # DT_NEEDED
                at = locate(value)
                text = cstr(data, at, 96) if at is not None else ""
                if text:
                    need.append(text)
    if interp:
        head.append("  解释器 %s" % interp)
    if need:
        head.append("  依赖 %s" % " ".join(need[:12]))
    return interp, need


# --- PE -----------------------------------------------------------------------


def pe(data, arch):
    at = u32(data, 0x3C)
    head = []
    if not at or at + 24 > len(data) or data[at : at + 4] != b"PE\0\0":
        arch.update(name="未知", bits=0, endian="<")
        return ["MS-DOS 头存在但 PE 头缺失，可能是 16 位或已损坏"]
    machine, count = u16(data, at + 4), u16(data, at + 6)
    file_flags, sizeof_opt = u16(data, at + 22), u16(data, at + 20)
    arch.update(name=named(machine, PE_MACHINE), bits=64 if machine == 0x8664 else 32, endian="<")
    opt = at + 24
    magic = u16(data, opt)
    wide = magic == 0x20B
    if magic not in (0x10B, 0x20B):
        return ["PE 可选头魔数 0x%x 未知，未继续解析" % magic]
    image = u64(data, opt + 24) if wide else u32(data, opt + 28)
    dirs = opt + (112 if wide else 96)
    ndirs = u32(data, opt + (108 if wide else 92))
    subsystem = u16(data, opt + 68)
    dll_flags = u16(data, opt + 70)
    table = opt + sizeof_opt
    rows = []
    for index in range(min(count, MAX_SECTIONS)):
        slot = table + index * 40
        if slot + 40 > len(data):
            break
        rows.append({
            "name": data[slot : slot + 8].split(b"\x00")[0].decode("ascii", "ignore").strip(),
            "va": u32(data, slot + 12),
            "vsize": u32(data, slot + 8),
            "off": u32(data, slot + 20),
            "size": u32(data, slot + 16),
            "flags": u32(data, slot + 36),
        })
    arch["sections"] = [(row["off"], row["size"], row["name"]) for row in rows]
    arch["packed"] = sorted({"PE 包装器" for row in rows if row["name"].upper().startswith(("UPX", ".ASPACK"))})
    head.extend([
        "格式 PE%s · %s · %d 节 · 入口 RVA 0x%x · ImageBase 0x%x"
        % ("32+" if wide else "32", arch["name"], count, u32(data, opt + 16), image),
        "  文件特征 0x%04x(%s) · 子系统 %s · DLL 特征 0x%04x(%s)"
        % (file_flags, " ".join(n for v, n in sorted(PE_FILEFLAG.items()) if file_flags & v) or "无",
           PE_SUBSYSTEM.get(subsystem, "未知 %d" % subsystem), dll_flags,
           " ".join(n for v, n in sorted(PE_DLLFLAG.items()) if dll_flags & v) or "无"),
        "  节表 %d/%d @0x%x：%s" % (len(rows), count, table, " ".join(
            "%s va0x%x+0x%x off0x%x+0x%x" % (row["name"] or "未命名", row["va"], row["vsize"],
                                            row["off"], row["size"]) for row in rows[:12])),
    ])
    if ndirs:
        head.append("  数据目录 %d 项 @0x%x：导出 0x%x 导入 0x%x 资源 0x%x 重定位 0x%x"
                    % (ndirs, dirs, u32(data, dirs), u32(data, dirs + 8), u32(data, dirs + 16),
                       u32(data, dirs + 40)))
    arch["needs"] = imports(data, u32(data, dirs + 8) if ndirs > 1 else 0, rows, head)
    return head


def to_offset(rows, rva, size):
    """RVA to file offset. Falls back to the raw value only when it is in range."""
    for row in rows:
        if row["va"] <= rva < row["va"] + max(row["vsize"], row["size"]):
            return row["off"] + (rva - row["va"])
    return rva if rva < size else None


def imports(data, rva, rows, head):
    """Import descriptors give the DLL list the loader will bind before entry."""
    dlls = []
    if not rva:
        return dlls
    for block in range(24):
        slot = to_offset(rows, rva + block * 20, len(data))
        if slot is None or slot + 20 > len(data):
            break
        name_rva = u32(data, slot + 12)
        if not name_rva:
            break
        at = to_offset(rows, name_rva, len(data))
        text = cstr(data, at, 96) if at is not None else ""
        if not text:
            break
        dlls.append(text)
    if dlls:
        head.append("  导入 DLL %d 个：%s" % (len(dlls), " ".join(dlls[:12])))
    return dlls


# --- Mach-O -------------------------------------------------------------------


def macho(data, arch):
    endian = "<" if data[:4] in (b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe") else ">"
    wide = data[:4] in (b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf")
    head = []
    cpu, ncmds = u32(data, 4, endian), u32(data, 16, endian)
    arch.update(name=named(cpu & 0x100000FF if cpu > 0xFFFF else cpu, MACHO_CPU),
                bits=64 if wide else 32, endian=endian)
    if wide and cpu > 0xFFFF:
        arch["name"] = named(cpu, MACHO_CPU)
    out = [
        "格式 Mach-O%s %s · %s · %s · %d 命令 · 文件 %d 字节"
        % ("64" if wide else "32", "小端" if endian == "<" else "大端", arch["name"],
           named(u32(data, 12, endian), MACHO_TYPE), ncmds, len(data)),
    ]
    at, limit = (32 if wide else 28), (32 if wide else 28) + u32(data, 20 if wide else 16, endian)
    segs, libs, nsyms = [], [], 0
    while at + 8 <= min(limit, len(data)):
        cmd, size = u32(data, at, endian), u32(data, at + 4, endian)
        if size < 8:
            break
        if cmd in (LC_SEGMENT_64, LC_SEGMENT):
            segs.append((data[at + 8 : at + 24].split(b"\x00")[0].decode("ascii", "ignore"),
                         u64(data, at + 24, endian) if cmd == LC_SEGMENT_64 else u32(data, at + 24, endian),
                         u64(data, at + 56, endian) if cmd == LC_SEGMENT_64 else u32(data, at + 40, endian)))
        elif cmd == LC_SYMTAB:
            nsyms = u32(data, at + 12, endian)
        elif cmd in (LC_LOAD_DYLIB, LC_ID_DYLIB):
            libs.append(cstr(data, at + 24, 96))
        at += size
    out.append("  段 %d：%s" % (len(segs), " ".join("%s@0x%x+%d" % s for s in segs[:10]) or "无"))
    out.append("  符号 %d 个 · 依赖 %s" % (nsyms, " ".join(libs[:10]) or "无"))
    arch["sections"] = [(0, 0, name) for name, _, _ in segs]
    arch["needs"] = libs
    arch["packed"] = []
    arch["sym"] = "有 %d" % nsyms if nsyms else "无(已剥离)"
    head.extend(out)
    return head


def fat(data, arch):
    endian = ">" if data[0] == 0xCA else "<"
    count = u32(data, 4, endian)
    out = ["格式 Mach-O 通用二进制 · %d 架构" % count]
    names = []
    for index in range(min(count, 32)):
        slot = 8 + index * 20
        if slot + 20 > len(data):
            break
        cpu, _, offset, size = struct.unpack_from(endian + "IIII", data, slot)
        names.append("%s@0x%x+%d" % (named(cpu, MACHO_CPU), offset, size))
        arch.setdefault("slices", []).append((offset, size))
    arch.update(name="/".join(n.split("@")[0] for n in names), bits=0, endian=endian)
    out.append("  分片 " + " ".join(names))
    out.append("  分片需按偏移单独初检，用 offset 指定")
    return out


# --- 语言运行时与容器 ---------------------------------------------------------


def classfile(data, arch):
    major = u16(data, 6, ">")
    arch.update(name="JVM 字节码", bits=32, endian=">", packed=[], needs=[], sections=[], sym="不适用")
    return [
        "格式 Java class · 版本 %d（JDK 1.%d）· 常量池 %d 项 · 访问标志 0x%x"
        % (major, max(major - 44, 0), u16(data, 8, ">"), u16(data, 10, ">")),
        "  反编译建议交给 Java 侧工具，本机只做结构判定",
    ]


def dex(data, arch):
    version = data[4:8].decode("ascii", "ignore").strip("\x00\n")
    arch.update(name="Dalvik", bits=32, endian="<", packed=[], needs=[], sections=[], sym="不适用")
    return [
        "格式 DEX %s · 文件 %d 字节 · 字符串 %d · 类型 %d · 方法 %d"
        % (version, u32(data, 28), u32(data, 40), u32(data, 48), u32(data, 72)),
        "  Android 代码容器，交给 Java/Dalvik 侧工具继续",
    ]


def pyc(data, arch):
    arch.update(name="CPython 字节码", bits=0, endian="<", packed=[], needs=[], sections=[])
    return ["格式 CPython pyc · magic %d · 需与生成端小版本一致" % u16(data, 0, "<")]


def container(path, data, out, deep):
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        rows = archive.infolist()
    except Exception as error:
        out.append("ZIP 目录不可读，%s" % cut(str(error), 80))
        return []
    names = [row.filename for row in rows]
    joined = " ".join(names[:400])
    tag = ("APK" if "AndroidManifest.xml" in joined and "classes.dex" in joined
           else "AAR" if "AndroidManifest.xml" in joined
           else "JAR" if any(name.endswith(".class") for name in names[:200])
           else "zip")
    total, packed = sum(row.file_size for row in rows), sum(row.compress_size for row in rows)
    out.append("容器 ZIP · %s · %d 项 · 原始 %d → 压缩 %d 字节" % (tag, len(rows), total, packed))
    code = [name for name in names if name.endswith((".dex", ".class", ".so", ".dll", ".arsc"))][:8]
    if code:
        out.append("  代码项 " + " ".join(cut(name, 60) for name in code))
    if deep:
        out.extend("  %s %d→%d %s" % (cut(row.filename, 100), row.file_size, row.compress_size,
                                       "STORED" if row.compress_type == 0 else "DEFLATE")
                   for row in rows[:MAX_ENTRIES])
    else:
        out.extend("  " + cut(name, 100) for name in names[:12])
        if len(names) > 12:
            out.append("  ... 另有 %d 项，用 mode=container 展开" % (len(names) - 12))
    return tag


def archive(data, out):
    try:
        handle = tarfile.open(fileobj=io.BytesIO(data))
        names = handle.getnames()[:MAX_ENTRIES]
        return ["容器 TAR · %d 项(上限 %d)" % (len(names), MAX_ENTRIES)] + [
            "  " + cut(name, 100) for name in names[:12]]
    except Exception as error:
        return ["TAR 目录不可读，%s" % cut(str(error), 80)]


def ar(data, out):
    names, at = [], 16
    while at + 60 <= len(data) and len(names) < MAX_ENTRIES:
        name = data[at : at + 16].decode("ascii", "ignore").strip().rstrip("/")
        size = int(data[at + 48 : at + 58].decode("ascii", "ignore").strip() or 0)
        names.append("%s+%d" % (name or "未命名", size))
        at += 60 + (size + size % 2)
    return ["容器 ar 索引 · %d 项(上限 %d)：%s" % (len(names), MAX_ENTRIES, " ".join(names[:12]))]


def inflate(data, off, limit=1 << 20):
    """Decode one stdlib-supported stream; returns inner bytes or a short reason."""
    window = data[off : off + limit]
    try:
        if window[:2] == b"\x1f\x8b":
            import gzip

            return gzip.decompress(window), "gzip"
        if window[:3] == b"BZh":
            import bz2

            return bz2.decompress(window), "bzip2"
        if window[:6] == b"\xfd7zXZ\x00":
            import lzma

            return lzma.decompress(window), "xz"
        if window[:2] in (b"\x78\x01", b"\x78\x9c", b"\x78\xda"):
            import zlib

            return zlib.decompress(window), "zlib"
    except Exception as error:
        return None, "解压失败 %s" % cut(str(error), 60)
    return None, "不是 zlib/gzip/bzip2/xz 流，未尝试解压"


# --- 驱动 ---------------------------------------------------------------------


def plain(data):
    """Text-ish files still need an honest label instead of a fake binary parse."""
    sample = data[: min(len(data), 4096)]
    lines = sample.count(b"\n") or 1
    return [
        "格式 未识别为已知二进制容器 · 按文本处理 · %d 行 · 缩进 %s · 换行 %s"
        % (lines, "空格" if b"    " in sample else "制表",
           "CRLF" if sample.count(b"\r\n") > lines // 2 else "LF"),
    ]


def triage(path, mode, offset, length, needle):
    size = path.stat().st_size
    with path.open("rb") as source:
        body = source.read(MAX_FILE if size <= MAX_FILE else SNIFF)
    key, note = sniff(body[: max(SNIFF, 32)])
    arch = {"name": "", "bits": 0, "endian": "<", "packed": [], "needs": [], "sections": []}
    if key == "elf":
        lines = elf(body, arch)
    elif key == "pe":
        lines = pe(body, arch)
    elif key == "macho":
        lines = macho(body, arch)
    elif key == "fat":
        lines = fat(body, arch)
    elif key == "class":
        lines = classfile(body, arch)
    elif key == "dex":
        lines = dex(body, arch)
    elif key == "ar":
        lines = ar(body, [])
    elif key == "pdf":
        lines = ["格式 PDF · 版本 %s · %d 字节" % (body[5:8].decode("ascii", "ignore"), size)]
    else:
        lines = []
    if key == "zip":
        rows = []
        tag = container(path, body, rows, mode == "container")
        lines = (["格式 容器判定 %s" % tag] if tag else []) + rows
    elif not lines:
        lines = (["格式 压缩流 %s" % note] if key == "compressed" else []) + plain(body)
    if key == "compressed" and mode == "inflate":
        inner, why = inflate(body, 0)
        lines.append("  解压 %s" % (("得到 %d 字节，内部魔数 %s" % (
            len(inner), sniff(inner[:32])[0])) if inner else why))
    if mode == "digest":
        return lines + digest(body, size)
    if mode == "inflate":
        inner, why = inflate(body, offset)
        lines.append("  偏移 0x%x 解压 %s" % (offset, why if inner is None else
                                          "得到 %d 字节，内部格式 %s" % (len(inner), sniff(inner[:32])[0])))
        return lines
    if mode == "container":
        return lines
    if mode == "sections":
        return lines + ["  节区 %d 个：%s" % (len(arch["sections"]), " ".join(
            "%s@0x%x+%d" % (name or "未命名", off, size2) for off, size2, name in
            arch["sections"][:MAX_SECTIONS]))]
    if mode == "entropy":
        return lines + entropy_lines(body, offset, length or SCAN)
    if mode == "strings":
        return lines + strings_lines(body, offset, length or SCAN, needle)
    head = lines + entropy_lines(body, 0, min(len(body), SCAN), one=True)
    head.append("  大小 %d 字节 · SHA256 %s" % (size, hashlib.sha256(body).hexdigest()))
    if arch["packed"]:
        head.append("  疑似加壳 段名命中 %s，反编译前先剥离" % " ".join(arch["packed"]))
    if arch.get("sym"):
        head.append("  符号表 %s" % arch["sym"])
    return head + next_steps(key, arch, str(path.name))


def entropy_lines(body, offset, length, one=False):
    table = entropy_map(body, offset, min(length, len(body) - offset))
    if not table:
        return []
    if one:
        return ["  熵 %.3f/8（前 %d 字节）· %s" % (
            shannon(body[offset : offset + min(length, len(body) - offset)]),
            min(length, len(body) - offset),
            "高于 7.5 提示压缩或加密" if shannon(body[offset : offset + 1024]) > 7.5 else "低于 7.5")]
    high = [item for item in table if item[1] > 7.5]
    return ["  熵 全窗口 %.3f · %d 块 · 高熵块 %d/%d（压缩或加密候选）"
            % (shannon(body[offset : offset + min(length, len(body) - offset)]), len(table),
               len(high), len(table))] + [
        "  0x%x %.3f" % item for item in table[:24]]


def strings_lines(body, offset, length, needle):
    hits = find_strings(body, offset, min(length, len(body) - offset), needle)
    return ["  字符串 %d 条（偏移为文件位置，needle 过滤后）%s" % (
        len(hits), "· 窗口 %d 字节" % min(length, len(body) - offset))] + [
        "  0x%x %s" % (off, cut(text, 160)) for off, text in hits]


def digest(body, size):
    return ["摘要 · %d 字节" % size,
            "  MD5    " + hashlib.md5(body).hexdigest(),
            "  SHA1   " + hashlib.sha1(body).hexdigest(),
            "  SHA256 " + hashlib.sha256(body).hexdigest(),
            "  差分比对用摘要，不比对展示文本"]


def next_steps(key, arch, name):
    """Procedure hints for the observed format. Suggestions only, nothing run here."""
    target = TARGETS.get(arch["name"])
    tools = {
        "elf": "readelf -h / objdump -d / ghidra analyzeHeadless",
        "pe": "dumpbin /dependents / pedump / ghidra analyzeHeadless",
        "macho": "otool -hv -L / ipsw / ghidra analyzeHeadless",
        "fat": "按分片偏移分别初检后再交给对应工具",
        "zip": "unzip -l / apktool d / jadx -d",
        "class": "javap -c -p / CFR / Vineflower",
        "dex": "baksmali / jadx / apktool",
        "ar": "ar t / ar x",
        "compressed": "对应解压后重新初检内部格式",
        "pdf": "pdftotext / pdfplumber",
    }.get(key, "无对应结构解析器，只做熵与字符串")
    out = ["下一步（未执行，需本机已装工具）· 判定依据：%s" % (arch["name"] or key)]
    out.append("  结构 %s" % tools)
    if target:
        out.append("  Ghidra -processor %s · r2 -a %s -b %s" % target)
    else:
        out.append("  架构未定，先确认位数和字节序再选处理器型号")
    if arch["packed"]:
        out.append("  加壳候选，先定位 OEP 再反编译")
    return out


if __name__ == "__main__":
    try:
        args = json.load(sys.stdin)
        root = Path.cwd()
        report = triage(
            local_file(root, args.get("path", "")),
            args.get("mode") if args.get("mode") in MODES else "overview",
            int(args.get("offset") or 0),
            min(int(args.get("length") or SCAN), SCAN * 4),
            str(args.get("needle") or "")[:64],
        )
        text = "\n".join(report)[:REPORT]
        print(json.dumps({"report": text, "lines": len(report)}, ensure_ascii=False))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
