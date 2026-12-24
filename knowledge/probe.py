# -*- coding: utf-8 -*-
"""离线工件结构分析。纯标准库、不联网、只读输入、只写 stdout、输出有界。

用法:
  python probe.py triage <文件> [--cap N] [--block N]   容器识别、结构摘要、下一步
  python probe.py sections <文件> [--cap N]              段落、表节与依赖清单
  python probe.py blocks <文件> [--block N] [--hi F] [--lo F]   分块熵图
  python probe.py text <文件> [--enc E] [--min N] [--grep RE] [--limit N] [--off N]
  python probe.py dump <文件> [--off N] [--len N]        区间十六进制视图
  python probe.py diff <A> <B> [--gap N] [--limit N]     字节级变更区段
  python probe.py net <文件> [--limit N] [--packets N]   抓包文件协议分层摘要
  python probe.py index                                  本机检索索引目录行

约束：单次读入上限 --cap（默认 48 MiB），超出部分标记 truncated；解析失败降级为
partial 加原因，不抛异常；同输入两次输出逐字节一致。不加载被分析文件的代码。
"""

import json
import math
import re
import sys
from collections import Counter
from hashlib import sha256
from pathlib import Path

CAP_DEFAULT = 48 << 20
HASH_CHUNK = 1 << 20
BLOCK_DEFAULT = 4096
HI_DEFAULT = 7.6
LO_DEFAULT = 1.0
MAX_SECTIONS = 128
MAX_HITS = 64
MAX_TEXT = 200
TEXT_LIMIT = 400
PACKET_LIMIT = 50_000
MAP_CAP = 8 << 20

CPU = {0x01000007: "x86_64", 0x0100000C: "arm64", 0x0100000E: "arm64_32", 7: "i386", 12: "arm",
       18: "mips", 17: "powerpc", 21: "powerpc64", 243: "riscv"}
ELF_MACHINE = {3: "x86", 8: "mips", 20: "ppc", 21: "ppc64", 40: "arm", 62: "x86_64", 103: "aarch64",
               180: "arc", 183: "aarch64", 243: "riscv", 228: "riscv"}
ELF_TYPE = {1: "REL", 2: "EXEC", 3: "DYN", 4: "CORE"}
PE_MACHINE = {0x014C: "i386", 0x8664: "x86_64", 0x01C0: "arm", 0xAA64: "arm64", 0x01C4: "arm_nt",
              0x01A2: "mips16", 0x0000: "any", 0x5032: "rx", 0x0EBC: "sh"}
MACHO_TYPE = {1: "OBJECT", 2: "EXECUTE", 4: "CORE", 6: "DYLIB", 7: "DYLINKER", 8: "BUNDLE",
              11: "DYKIT", 12: "KEXT"}
MACHO_CMD = {0x1: "SEGMENT", 0x19: "SEGMENT_64", 0x2: "SYMTAB", 0xB: "DYSYMTAB", 0xC: "LOAD_DYLIB",
             0x18: "ID_DYLIB", 0x1F: "DATA_IN_CODE", 0x20: "LOAD_DYLINKER", 0x22: "UUID",
             0x25: "BUILD_VERSION", 0x26: "SOURCE_VERSION", 0x27: "MAIN", 0x80000018: "LOAD_WEAK_DYLIB",
             0x80000028: "ROUTINE_64", 0x90000020: "REEXPORT_DYLIB", 0x80000030: "LOAD_UPWARD_DYLIB",
             0x28: "VERSION_MIN", 0x29: "LP64"}
PCAP_MAGIC = {b"\xd4\xc3\xb2\xa1": "le-us", b"\xa1\xb2\xc3\xd4": "be-us",
              b"\x4d\x3c\xb2\xa1": "le-ns", b"\xa1\xb2\x3c\x4d": "be-ns"}
MACHO_MAGIC = {b"\xcf\xfa\xed\xfe": "64-le", b"\xce\xfa\xed\xfe": "32-le",
               b"\xfe\xed\xfa\xcf": "64-be", b"\xfe\xed\xfa\xce": "32-be"}
LINKTYPE = {0: "null", 1: "ethernet", 12: "raw", 101: "raw", 113: "linux-sll", 19: "loop",
            105: "ieee80211", 228: "ipv4", 229: "ipv6", 276: "sll2", 253: "pflog"}
PROTO = {1: "icmp", 6: "tcp", 17: "udp", 2: "igmp", 47: "gre", 50: "esp", 51: "ah", 58: "icmp6",
         132: "sctp"}
METHODS = ("GET ", "POST ", "HEAD ", "PUT ", "DELETE ", "OPTIONS ", "PATCH ", "TRACE ")


def clean(value, limit=200):
    """压缩空白并截断，保持单行 JSON 可读。"""
    if isinstance(value, (bytes, bytearray)):
        value = value.decode("utf-8", "replace")
    return re.sub(r"[\s\x00-\x1f\x7f]+", " ", str(value or "")).strip()[:limit]


class Bin:
    """按偏移取字节，越界返回 None。所有解析建立在它之上，避免裸切片越界。"""

    __slots__ = ("d", "truncated")

    def __init__(self, data, truncated=False):
        self.d = data
        self.truncated = truncated

    def __len__(self):
        return len(self.d)

    def s(self, off, n):
        if type(off) is not int or off < 0 or type(n) is not int or n < 0 or off + n > len(self.d):
            return None
        return self.d[off:off + n]

    def u(self, off, n, le=True):
        raw = self.s(off, n)
        return None if raw is None else int.from_bytes(raw, "little" if le else "big")

    def cstr(self, off, span=256):
        return cstr(self, off, span)

    def hex(self, off, n):
        raw = self.s(off, min(n, 64))
        return None if raw is None else raw.hex()


def cstr(data, off, span=256):
    """Bin.cstr 的显式版本：NUL 结尾的可见 ASCII，越界返回 None。"""
    raw = data.s(off, min(span, len(data) - off)) if isinstance(off, int) else None
    if raw is None:
        return None
    cut = raw.find(b"\0")
    if cut < 0:
        raw = raw
    else:
        raw = raw[:cut]
    out = bytearray()
    for code in raw:
        if 0x20 <= code < 0x7F:
            out.append(code)
        else:
            break
    return out.decode("ascii") or None


def load(path, cap=CAP_DEFAULT):
    """读入分析窗口。sha256 覆盖整个文件，窗口只影响结构解析范围。"""
    target = Path(path)
    if not target.is_file():
        raise ValueError("需要已存在的普通文件: %s" % target)
    size = target.stat().st_size
    digest = sha256()
    with target.open("rb") as handle:
        for chunk in iter(lambda: handle.read(HASH_CHUNK), b""):
            digest.update(chunk)
    with target.open("rb") as handle:
        data = handle.read(min(size, cap) if cap > 0 else size)
    return dict(box=Bin(data, size > len(data)), size=size, window=len(data), truncated=size > len(data),
                sha256=digest.hexdigest(), cap=cap)


def entropy(data):
    """Shannon 熵，256 分桶，值域 0 到 8。空输入按 0。"""
    if not data:
        return 0.0
    total = len(data)
    value = 0.0
    for count in Counter(data).values():
        part = count / total
        value -= part * math.log2(part)
    return round(value, 4)


def sniff(box):
    """容器识别。返回 (格式, 说明, 置信度)。歧义魔数走显式判别，不猜。"""
    d = box.d

    def at(off, raw):
        return d[off:off + len(raw)] == raw

    n = len(d)
    if n < 4:
        return "short", "不足 4 字节，无法判定容器", "low"
    if at(0, b"\x7fELF"):
        return "elf", "class=%d endian=%d" % (d[4] if n > 4 else 0, d[5] if n > 5 else 0), "high"
    if at(0, b"MZ") and n >= 64:
        lfanew = int.from_bytes(d[0x3C:0x40], "little")
        if 0 < lfanew < n - 4 and d[lfanew:lfanew + 4] == b"PE\0\0":
            return "pe", "e_lfanew=%d" % lfanew, "high"
        return "dos", "MZ 头但 e_lfanew 指向区外，按 DOS/裸 COFF 处理", "medium"
    if at(0, b"%PDF"):
        return "pdf", clean(d[5:40], 60), "high"
    if at(0, b"PK\x03\x04") or at(0, b"PK\x05\x06") or at(0, b"PK\x07\x08"):
        return "zip", {3: "stored", 5: "empty", 7: "spanned"}[d[2]], "high"
    if at(0, b"\x1f\x8b"):
        return "gzip", "deflate 流", "high"
    if at(0, b"\x28\xb5\x2f\xfd"):
        return "zstd", "帧格式", "high"
    if at(0, b"7z\xbc\xaf\x27\x1c"):
        return "7z", "7-Zip 容器", "high"
    if at(0, b"\xfd7zXZ\x00"):
        return "xz", "xz 容器", "high"
    if at(0, b"BZh") and 0x31 <= d[3] <= 0x39:
        return "bzip2", "级别 %c" % d[3], "high"
    if at(0, b"Rar!\x1a\x07"):
        return "rar", "新版" if n > 6 and d[6] == 1 else "旧版", "high"
    if at(0, b"MSCF"):
        return "cab", "Microsoft 压缩归档", "high"
    if at(0, b"\x89PNG\r\n\x1a\n"):
        return "png", clean(d[12:16], 8), "high"
    if at(0, b"\xff\xd8\xff"):
        return "jpeg", "JFIF 段流", "high"
    if at(0, b"GIF8"):
        return "gif", clean(d[4:8], 8), "high"
    if at(0, b"SQLite format 3\x00"):
        return "sqlite", "页式数据库", "high"
    if at(0, b"PAR1"):
        return "parquet", "列式文件", "high"
    if at(0, b"ARROW1"):
        return "arrow", "IPC 流", "high"
    if at(0, b"dex\n"):
        return "dex", "版本 " + clean(d[4:7], 8), "high"
    if at(0, b"\x00asm"):
        return "wasm", "模块版本 %d" % (int.from_bytes(d[4:8], "little") if n > 8 else 0), "high"
    if at(0, b"BC\xc0\xde"):
        return "llvm-bitcode", "位码流", "high"
    if at(0, b"\xac\xed\x00\x05"):
        return "java-serialized", "Java 序列化对象流", "high"
    if at(0, b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "ole-cfb", "复合文档", "high"
    if at(0, b"\x0a\x0d\x0d\x0a") and n >= 12:
        return "pcapng", "块总长 %d" % int.from_bytes(d[8:12], "little"), "high"
    if d[:4] in PCAP_MAGIC:
        return "pcap", PCAP_MAGIC[d[:4]], "high"
    if at(0, b"\xca\xfe\xba\xbe") or at(0, b"\xbe\xba\xfe\xca"):
        le = at(0, b"\xbe\xba\xfe\xca")
        count = int.from_bytes(d[4:8], "big" if not le else "little")
        first = int.from_bytes(d[8:12], "big" if not le else "little")
        # 同一魔数既是 Java class 也是 Mach-O fat。class 的主版本号在 6..8 且小，
        # fat 的 cpu type 在 8..12 且落在 CPU 表内，按这两个特征分开。
        if first in CPU and 0 < count <= 64:
            return "macho-fat", "架构数 %d" % count, "high"
        minor, major = (int.from_bytes(d[4:6], "big"), int.from_bytes(d[6:8], "big"))
        if major and major < 300:
            return "java-class", "major=%d minor=%d" % (major, minor), "high"
        return "macho-fat", "架构数 %d（魔数歧义，按 fat 处理）" % count, "medium"
    if d[:4] in MACHO_MAGIC:
        return "macho", MACHO_MAGIC[d[:4]], "high"
    if at(0, b"ustar"):
        return "tar", "ustar", "high"
    if n >= 257 and d[257:262] == b"ustar":
        return "tar", "ustar@257", "high"
    if d[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return "utf16-text", "BOM %s" % d[:2].hex(), "medium"
    if at(0, b"\xef\xbb\xbf"):
        return "utf8-text", "BOM efbbbf", "medium"
    if d[:1] == b"<" and d.find(b">", 0, 4096) > 0:
        return "xml", clean(d[:120], 100), "medium"
    if d[:1] in (b"{", b"[") and _jsonish(d[:4096]):
        return "json", "文本", "medium"
    if d[:1] in (b"\x1b[", b"\x1b]") or at(0, b"%!"):
        return "text", "终端序列或 PostScript", "low"
    if printable_ratio(d[:4096]) >= 0.94:
        return "text", "可打印比例 %.3f" % printable_ratio(d[:4096]), "medium"
    return "data", "无匹配魔数，可打印比例 %.3f" % printable_ratio(d[:4096]), "low"


def _jsonish(chunk):
    try:
        import json

        json.loads(chunk.decode("utf-8", "strict"))
        return True
    except Exception:
        return False


def printable_ratio(data):
    if not data:
        return 0.0
    ok = sum(1 for c in data if 0x20 <= c < 0x7F or c in (9, 10, 13))
    return round(ok / len(data), 4)


# ---------------------------------------------------------------- 容器结构解析


def name_of(raw):
    """节名/段名字段：NUL 填充的定长 ASCII。"""
    if not raw:
        return None
    cut = raw.find(b"\0")
    return clean(raw[:cut] if cut >= 0 else raw, 32) or None


def rva_to_off(secs, rva):
    """相对虚拟地址到文件偏移。命中第一个覆盖区间。"""
    if rva is None:
        return None
    for sec in secs:
        va, vs = sec.get("addr"), sec.get("vsize") or 0
        ptr = sec.get("ptr")
        if va is None or ptr is None:
            continue
        span = max(vs or 0, sec.get("size") or 0, 1)
        if va <= rva < va + span:
            return ptr + (rva - va)
    return None


def pe(box, lfanew):
    """PE/COFF：文件头、可选头、节表、导入清单。截断即 partial。"""
    out = {"kind": "pe", "partial": []}
    machine, nsec = box.u(lfanew + 4, 2), box.u(lfanew + 6, 2)
    out["machine"] = PE_MACHINE.get(machine, "0x%04x" % machine if machine is not None else None)
    out["sections"] = nsec
    out["timestamp"] = box.u(lfanew + 8, 4)
    out["symbols"] = box.u(lfanew + 16, 4)
    sizeopt, chars = box.u(lfanew + 20, 2), box.u(lfanew + 22, 2)
    out["characteristics"] = "0x%04x" % chars if chars is not None else None
    opt = lfanew + 24
    magic = box.u(opt, 2)
    out["format"] = {0x10B: "PE32", 0x20B: "PE32+", 0x107: "ROM"}.get(magic, "unknown")
    if magic not in (0x10B, 0x20B, 0x107):
        out["partial"].append("可选头魔数未知，后续字段按 PE32 偏移读取")
    wide = 8 if magic == 0x20B else 4
    out["entry_rva"] = box.u(opt + 16, 4)
    out["image_base"] = box.u(opt + (24 if wide == 8 else 28), wide)
    out["size_image"] = box.u(opt + 56, 4)
    out["size_headers"] = box.u(opt + 60, 4)
    out["subsystem"] = box.u(opt + 68, 2)
    out["dll_characteristics"] = "0x%04x" % v if (v := box.u(opt + 70, 2)) is not None else None
    dirs = opt + (112 if wide == 8 else 96)
    out["data_directories"] = box.u(dirs - 4, 4)
    table = opt + (sizeopt if sizeopt is not None else 0)
    secs, limit = [], min(nsec if nsec is not None else 0, MAX_SECTIONS)
    for idx in range(limit):
        head = table + idx * 40
        vsize, vaddr = box.u(head + 8, 4), box.u(head + 12, 4)
        rsize, ptr = box.u(head + 16, 4), box.u(head + 20, 4)
        raw = box.s(ptr, rsize) if rsize and ptr is not None else None
        secs.append({"name": name_of(box.s(head, 8)), "addr": vaddr, "vsize": vsize, "ptr": ptr,
                     "size": rsize, "entropy": entropy(raw) if raw else None,
                     "flags": "0x%08x" % v if (v := box.u(head + 36, 4)) is not None else None})
        if raw is None and rsize:
            out["partial"].append("第 %d 节数据在分析窗口外" % idx)
            break
    out["section_list"] = secs
    if nsec is not None and nsec > MAX_SECTIONS:
        out["partial"].append("节数 %d 超过显示上限 %d" % (nsec, MAX_SECTIONS))
    imports = []
    dll_rva = box.u(dirs + 8, 4)
    start = rva_to_off(secs, dll_rva)
    if dll_rva and start is not None:
        for idx in range(48):
            desc = start + idx * 20
            name_rva = box.u(desc + 12, 4)
            thunk = box.u(desc, 4) or box.u(desc + 16, 4)
            if not name_rva and not thunk:
                break
            dll = cstr(box, rva_to_off(secs, name_rva) or -1, 128) if name_rva else None
            entries, at = [], rva_to_off(secs, thunk)
            if dll is None:
                out["partial"].append("第 %d 个导入描述的名称在窗口外" % idx)
                break
            if at is not None:
                for pos in range(64):
                    item = box.u(at + pos * wide, wide)
                    if not item:
                        break
                    if item >> (63 if wide == 8 else 31) & 1:
                        entries.append("#%d" % (item & 0xFFFF))
                        continue
                    pos_name = rva_to_off(secs, item)
                    label = cstr(box, pos_name + 2, 96) if pos_name is not None else None
                    if label:
                        entries.append(label)
            imports.append({"dll": dll, "count": len(entries), "symbols": entries[:48]})
        if len(imports) >= 48:
            out["partial"].append("导入描述按 48 项截断")
    else:
        out["partial"].append("无导入表或 RVA 无法映射，导入清单缺失")
    out["imports"] = imports
    out["formats"] = {"code": "pe/%s" % (out["format"] or "?").lower(),
                      "arch": out["machine"], "sections": limit}
    return out


def elf(box, note):
    """ELF：标识、头、节表、动态依赖。支持 32/64 与大小端。"""
    out = {"kind": "elf", "partial": []}
    wide = 8 if len(box.d) > 4 and box.d[4] == 2 else 4
    le = not (len(box.d) > 5 and box.d[5] == 2)
    out["class"] = "ELF%d" % (32 if wide == 4 else 64)
    out["endian"] = "le" if le else "be"
    out["version"] = box.d[6] if len(box.d) > 6 else None
    out["type"] = ELF_TYPE.get(box.u(16, 2, le))
    machine = box.u(18, 2, le)
    out["machine"] = ELF_MACHINE.get(machine, "0x%04x" % machine if machine is not None else None)
    out["entry"] = box.u(24, wide, le)
    phoff, shoff = box.u(28 if wide == 4 else 32, wide, le), box.u(32 if wide == 4 else 40, wide, le)
    out["phoff"], out["shoff"] = phoff, shoff
    out["flags"] = "0x%08x" % v if (v := box.u(36 if wide == 4 else 48, 4, le)) is not None else None
    phnum = box.u(44 if wide == 4 else 56, 2, le)
    shnum, shstrndx = box.u(48 if wide == 4 else 60, 2, le), box.u(50 if wide == 4 else 62, 2, le)
    out["segments"], out["sections"] = phnum, shnum
    if (phnum or 0) == 0 or (shnum or 0) == 0:
        out["partial"].append("头内计数为 0，需读 section 0 或 GNU 扩展")
    stride = 40 if wide == 4 else 64
    base = (shoff or 0) + (stride if shoff else 0)
    names = {}
    if shstrndx:
        span = (shoff or 0) + shstrndx * stride
        ptr, size = box.u(span + (16 if wide == 4 else 24), wide, le), box.u(
            span + (20 if wide == 4 else 32), wide, le)
        names["strtab"] = (ptr, size)
    secs = []
    for idx in range(min(shnum if shnum is not None else 0, MAX_SECTIONS)):
        head = (shoff or 0) + idx * stride
        noff = box.u(head, 4, le)
        label = None
        if names.get("strtab") and noff is not None:
            start, span = names["strtab"]
            if start and span and noff < span:
                label = cstr(box, start + noff, min(48, span - noff))
        size = box.u(head + (20 if wide == 4 else 32), wide, le)
        ptr = box.u(head + (16 if wide == 4 else 24), wide, le)
        raw = box.s(ptr, size) if ptr is not None and size else None
        secs.append({"name": label, "type": "0x%08x" % v if (v := box.u(head + 4, 4, le)) is not None else None,
                     "addr": box.u(head + (12 if wide == 4 else 16), wide, le), "size": size, "ptr": ptr,
                     "entropy": entropy(raw) if raw else None})
        if label is None and noff:
            out["partial"].append("第 %d 节名在窗口外" % idx)
    out["section_list"] = secs
    needed = []
    for sec in secs:
        if sec.get("name") not in (".dynamic",):
            continue
        stride64, stride32 = 16, 8
        step = stride64 if wide == 8 else stride32
        for idx in range(128):
            at = (sec["ptr"] or 0) + idx * step
            tag, val = box.u(at, wide, le), box.u(at + wide, wide, le)
            if tag in (None, 0) or idx * step >= (sec["size"] or 0):
                break
            if tag == 1:
                text = cstr(box, (names.get("strtab", (None, 0))[0] or 0) + (val or 0), 96)
                if text:
                    needed.append(text)
        break
    out["needed"] = needed
    out["partial"].append("节名解析依赖 shstrtab，缺失时名称为 null")
    out["formats"] = {"code": out["class"].lower(), "arch": out["machine"],
                      "sections": min(shnum or 0, MAX_SECTIONS)}
    return out


def macho(box, tag, base=0):
    """Mach-O：单架构头与命令流。fat 容器逐架构下钻到各自基址。"""
    out = {"kind": "macho", "partial": [], "flavour": tag, "base": base}
    le = tag.endswith("le")
    wide = 64 if "64" in tag else 32
    if box.s(base, 4) in (b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca"):
        return fat(box)
    cpu = box.u(base + 4, 4, le)
    out["arch"] = CPU.get(cpu if cpu is not None else -1, "0x%08x" % cpu if cpu is not None else None)
    out["arch_abi"] = bool(cpu is not None and cpu & 0x01000000)
    out["filetype"] = MACHO_TYPE.get(box.u(base + 12, 4, le), box.u(base + 12, 4, le))
    ncmds, cmdsize = box.u(base + 16, 4, le), box.u(base + 20, 4, le)
    out["ncmds"], out["sizeofcmds"] = ncmds, cmdsize
    out["flags"] = "0x%08x" % v if (v := box.u(base + 24, 4, le)) is not None else None
    at, segs, libs, limit = base + (32 if wide == 64 else 28), [], [], min(ncmds or 0, MAX_SECTIONS)
    for idx in range(limit):
        head = box.u(at, 4, le)
        size = box.u(at + 4, 4, le)
        if not head or not size or at + size > len(box.d):
            out["partial"].append("第 %d 条命令越界，命令流在此中断" % idx)
            break
        label = MACHO_CMD.get(head, "0x%08x" % head)
        if head in (0x1, 0x19):
            seg = name_of(box.s(at + 8, 16))
            if wide == 64:
                foff, fsize, nsects = box.u(at + 40, 8, le), box.u(at + 48, 8, le), box.u(at + 64, 4, le)
                sbase, sstride = at + 72, 80
            else:
                foff, fsize, nsects = box.u(at + 32, 4, le), box.u(at + 36, 4, le), box.u(at + 48, 4, le)
                sbase, sstride = at + 56, 68
            raw = box.s(base + foff, fsize) if foff is not None and fsize else None
            item = {"seg": seg, "off": foff, "size": fsize,
                    "entropy": entropy(raw) if raw else None, "sections": []}
            for pos in range(min(nsects or 0, 64)):
                spot = sbase + pos * sstride
                if spot + sstride > len(box.d):
                    break
                ssize = box.u(spot + (40 if wide == 64 else 36), 8 if wide == 64 else 4, le)
                sptr = box.u(spot + (48 if wide == 64 else 40), 4, le)
                body = box.s(base + sptr, ssize) if sptr is not None and ssize else None
                item["sections"].append({"name": name_of(box.s(spot, 16)), "seg": name_of(
                    box.s(spot + 16, 16)), "size": ssize, "ptr": (base + sptr) if sptr is not None else None,
                    "entropy": entropy(body) if body else None})
            segs.append(item)
        elif head in (0xC, 0x18, 0x80000018, 0x90000020, 0x80000030, 0x1F):
            path = cstr(box, at + (box.u(at + 8, 4, le) or 0), 192)
            libs.append({"cmd": label, "path": path, "version": box.u(at + 16, 4, le)})
        elif head == 0x25:
            out["platform"] = box.u(at + 8, 4, le)
            out["minos"] = "0x%08x" % v if (v := box.u(at + 12, 4, le)) is not None else None
            out["sdk"] = "0x%08x" % v if (v := box.u(at + 16, 4, le)) is not None else None
        elif head == 0x22:
            out["uuid"] = (box.s(at + 8, 16) or b"").hex()
        elif head == 0x80000028:
            out["entry_off"] = box.u(at + 8, 8, le)
        at += size
    out["segments"] = segs
    out["dylibs"] = libs
    if ncmds and ncmds > limit:
        out["partial"].append("命令数 %d 超过显示上限 %d" % (ncmds, limit))
    out["formats"] = {"code": "macho-%d" % wide, "arch": out["arch"], "sections": len(segs)}
    return out


def fat(box):
    """fat 容器：按 20 字节架构表逐项下钻，基址交给 macho。"""
    out = {"kind": "macho-fat", "partial": [], "flavour": "fat"}
    count = box.u(4, 4, False)
    if count is None or not 0 < count <= 64:
        out["partial"].append("架构表长度 %s 异常，只报识别结论" % count)
        out["architectures"] = []
        out["formats"] = {"code": "macho-fat", "arch": None, "sections": 0}
        return out
    items = []
    for idx in range(min(count, 16)):
        head = 8 + idx * 20
        cpu, off, size = box.u(head, 4, False), box.u(head + 8, 4, False), box.u(head + 12, 4, False)
        inner = macho(box, MACHO_MAGIC[box.s(off, 4)], off) if box.s(off, 4) in MACHO_MAGIC else None
        if inner is None:
            out["partial"].append("第 %d 项架构数据在分析窗口外" % idx)
        items.append({"arch": CPU.get(cpu if cpu is not None else -1,
                                      "0x%08x" % cpu if cpu is not None else None),
                      "off": off, "size": size,
                      "bits": (64 if "64" in inner["flavour"] else 32) if inner else None,
                      "segments": inner["segments"] if inner else [],
                      "dylibs": [row["path"] for row in inner["dylibs"]] if inner else []})
    out["architectures"] = items
    out["formats"] = {"code": "macho-fat", "arch": ",".join(
        str(row["arch"]) for row in items[:8]), "sections": len(items)}
    return out


def java_class(box):
    """Java class：主次版本与常量池计数，够用于判定字节码代际。"""
    out = {"kind": "java-class", "partial": []}
    out["minor"], out["major"] = box.u(4, 2, False), box.u(6, 2, False)
    count = box.u(8, 2, False)
    out["constant_pool"] = (count - 1) if count else None
    if out["major"] is not None and not 40 <= out["major"] <= 300:
        out["partial"].append("主版本号 %s 不在已知 class 版本区间" % out["major"])
    out["formats"] = {"code": "class%d" % (out["major"] or 0), "arch": "jvm", "sections": 1}
    return out


def zip_(box, note):
    """ZIP：中央目录清单。EOCD 从尾部 64 KiB 内回扫，zip64 只报存在。"""
    out = {"kind": "zip", "partial": [], "flavour": note}
    tail = box.d[-(65_557 if len(box.d) > 65_557 else len(box.d)):]
    base = len(box.d) - len(tail)
    spot = tail.rfind(b"PK\x05\x06")
    if spot < 0:
        out["partial"].append("尾部 64 KiB 内无 EOCD，可能是流式打包或分段归档")
        out["formats"] = {"code": "zip", "arch": None, "sections": 0}
        return out
    eocd = base + spot
    total, disk = box.u(eocd + 10, 2), box.u(eocd + 4, 2)
    cdsize, cdoff = box.u(eocd + 12, 4), box.u(eocd + 16, 4)
    cmtlen = box.u(eocd + 20, 2)
    out["entries"], out["cd_offset"], out["cd_size"], out["comment"] = total, cdoff, cdsize, cmtlen
    if total == 0xFFFF or cdoff == 0xFFFFFFFF:
        out["partial"].append("计数为 0xFFFF/0xFFFFFFFF，zip64 需读定位块，此处按截断报告")
    members, at = [], cdoff or 0
    for idx in range(min(total if total is not None else 0, MAX_SECTIONS)):
        head = box.s(at, 46)
        if head is None or head[:4] != b"PK\x01\x02":
            out["partial"].append("第 %d 项中央目录头缺失" % idx)
            break
        method = box.u(at + 10, 2)
        crc, csize, usize = box.u(at + 16, 4), box.u(at + 20, 4), box.u(at + 24, 4)
        nlen, elen, clen = box.u(at + 28, 2), box.u(at + 30, 2), box.u(at + 32, 2)
        start = box.u(at + 42, 4)
        label = cstr(box, at + 46, nlen or 64)
        raw = box.s(start, csize) if start is not None and csize else None
        members.append({"name": label, "method": method, "crc": "0x%08x" % crc if crc is not None else None,
                        "size": usize, "packed": csize, "local": start,
                        "entropy": entropy(raw) if raw else None})
        at += 46 + (nlen or 0) + (elen or 0) + (clen or 0)
    out["members"] = members
    kinds = {str(m["name"]) for m in members}
    out["container"] = ("apk" if "AndroidManifest.xml" in kinds or "classes.dex" in kinds else
                        "jar" if "META-INF/MANIFEST.MF" in kinds else
                        "jar" if any(str(m["name"]).endswith(".class") for m in members) else "zip")
    out["formats"] = {"code": out["container"], "arch": None, "sections": len(members)}
    return out


# ---------------------------------------------------------------- 抓包分层


def l4(box, at, proto, out):
    """传输层端口与会话计数。返回 ((源端口, 目的端口, 负载偏移), 协议名)。"""
    if proto == 6:
        sport, dport = box.u(at, 2, False), box.u(at + 2, 2, False)
        span = box.u(at + 12, 1)
        head = ((span >> 4) & 0xF) << 2 if span is not None else 0
        return ((sport, dport, at + max(head, 20)), "tcp")
    if proto == 17:
        return ((box.u(at, 2, False), box.u(at + 2, 2, False), at + 8), "udp")
    if proto in (1, 58):
        kind = box.u(at, 1)
        return ((None, None, at + 4), "icmp%d" % (kind if kind is not None else 0))
    return ((None, None, None), PROTO.get(proto, "ip%d" % proto if proto is not None else "?"))


def l3(box, at, ethertype, out):
    """网络层地址与下一层偏移。只解析到端口，不重组流。"""
    if ethertype == 0x0806:
        out["arp"] += 1
        return (ip4(box.u(at + 14, 4, False)), ip4(box.u(at + 24, 4, False)), None)
    if ethertype not in (0x0800, 0x86DD):
        return (None, None, None)
    if ethertype == 0x0800:
        ihl = box.u(at, 1)
        total = box.u(at + 2, 2, False)
        proto = box.u(at + 9, 1)
        src, dst = box.u(at + 12, 4, False), box.u(at + 16, 4, False)
        head = (ihl & 0xF) << 2 if ihl is not None else 0
        return (ip4(src), ip4(dst), (at + max(head, 20), proto, total))
    plen, nxt = box.u(at + 4, 2, False), box.u(at + 6, 1)
    src, dst = box.s(at + 8, 16), box.s(at + 24, 16)
    return (ip6(src), ip6(dst), (at + 40, nxt, (plen or 0) + 40))


def ip4(value):
    return None if value is None else "%d.%d.%d.%d" % ((value >> 24) & 255, (value >> 16) & 255,
                                                       (value >> 8) & 255, value & 255)


def ip6(raw):
    if not raw or len(raw) != 16:
        return None
    parts = [int.from_bytes(raw[i:i + 2], "big") for i in range(0, 16, 2)]
    return ":".join("%x" % p for p in parts)


def l7(box, at, sport, dport, out, limit):
    """应用层只认三类可复核特征：HTTP 请求行、DNS 查询名、TLS SNI。"""
    if at is None:
        return None
    head = box.s(at, min(24, len(box) - at))
    if not head or len(head) < 2:
        return None
    if sport == 53 or dport == 53:
        name = dns_name(box, at + 12)
        if name:
            out["dns"].append(name)
            return "dns"
        return "dns?"
    text = box.s(at, min(8, len(head)))
    if text and (text.startswith(b"HTTP/") or any(text.startswith(m.encode()) for m in METHODS)):
        line = box.s(at, min(512, len(box) - at)) or b""
        cut = line.find(b"\r\n")
        out["http"].append(clean(line[:cut if cut > 0 else 512], 200))
        return "http"
    if head[0] == 0x16 and head[1] == 0x03:
        name = tls_sni(box, at)
        if name:
            out["tls"].append(name)
        return "tls"
    return None


def dns_name(box, at):
    """DNS qname：长度前缀标签序列，遇 0 结束。"""
    labels, pos, guard = [], at, 0
    while guard < 12:
        size = box.u(pos, 1)
        if not size:
            break
        if size & 0xC0:
            break
        label = box.s(pos + 1, size)
        if not label:
            break
        labels.append(clean(label, 40))
        pos += 1 + size
        guard += 1
    return ".".join(labels) if labels else None


def tls_sni(box, at):
    """Client Hello 的 server_name 扩展。任何一步越界即放弃，不做推测。"""
    try:
        if box.u(at + 5, 1) != 1:
            return None
        body = at + 9 + 2 + 32
        sid = box.u(body, 1)
        if sid is None:
            return None
        pos = body + 1 + sid + 2
        ciphers = box.u(pos, 2)
        if ciphers is None:
            return None
        pos += 2 + ciphers
        comps = box.u(pos, 1)
        if comps is None:
            return None
        pos += 1 + comps
        exts, total = box.u(pos, 2), box.u(pos, 2)
        if not exts:
            return None
        walk, end = pos + 2, pos + 2 + total
        while walk + 4 <= end:
            kind, span = box.u(walk, 2), box.u(walk + 2, 2)
            if kind == 0 and span:
                list_off = walk + 4 + 2
                host = box.u(list_off, 2)
                name = box.s(list_off + 2, host) if host else None
                if name and 0 < host <= 255:
                    return clean(name.decode("ascii", "ignore"), 120)
            if not span:
                break
            walk += 4 + span
        return None
    except (ValueError, TypeError, IndexError):
        return None


def net(box, limit=40, packets=PACKET_LIMIT):
    """pcap 与 pcapng 的协议分层摘要。只统计，不导出报文本体。"""
    out = dict(kind="capture", partial=[], http=[], dns=[], tls=[], arp=0,
               conv={}, proto={}, bytelen=0)
    linktype, count = 1, 0
    if box.d[:4] == b"\x0a\x0d\x0d\x0a":
        shb = box.u(8, 4)
        if len(box.d) < 28 or shb not in (0x1A2B3C4D, 0x4D3C2B1A):
            out.update(flavour="pcapng", packets=0)
            out["partial"].append("pcapng 节头不完整或字节序无效")
            return _capture_tail(out, packets)
        le, at = shb == 0x1A2B3C4D, 0
        while at + 8 <= len(box.d) and count < packets:
            kind, size = box.u(at, 4, le), box.u(at + 4, 4, le)
            if not size or size < 16 or at + size > len(box.d) or size % 4:
                out["partial"].append("块 %d 长度异常，解析在偏移 %d 停止" % (count, at))
                break
            if kind == 1:
                linktype = box.u(at + 8, 2, le)
            elif kind == 2 and size >= 32:
                # 增强分组块 EPB：接口 ID@8、时间戳@12+16、cap@20、orig@24、数据@28。
                cap = box.u(at + 20, 4, le)
                if cap and cap <= size - 32 and _packet(box, at + 28, cap, linktype, le, out, limit):
                    count += 1
            elif kind == 6 and size >= 32:
                cap = box.u(at + 20, 4, le)
                if cap and cap <= size - 32 and _packet(box, at + 28, cap, linktype, le, out, limit):
                    count += 1
            elif kind == 3:
                cap = min(box.u(at + 8, 4, le) or 0, size - 16)
                if _packet(box, at + 12, cap, linktype, le, out, limit):
                    count += 1
            at += size
        out["flavour"], out["linktype"] = "pcapng", LINKTYPE.get(linktype, "0x%x" % linktype)
        out["packets"] = count
        return _capture_tail(out, packets)
    magic = PCAP_MAGIC.get(box.d[:4])
    if not magic or len(box.d) < 24:
        out.update(flavour="pcap" if magic else "unknown", packets=0)
        out["partial"].append("pcap 文件头不完整" if magic else "无法识别抓包格式")
        return _capture_tail(out, packets)
    order, out["resolution"] = magic.split("-")
    le = order == "le"
    at = 24
    out["flavour"] = "pcap"
    out["version"] = "%d.%d" % (box.u(4, 2, le) or 0, box.u(6, 2, le) or 0)
    out["snaplen"], linktype = box.u(16, 4, le), box.u(20, 4, le)
    out["linktype"] = LINKTYPE.get(linktype, "0x%x" % linktype if linktype is not None else None)
    while at + 16 <= len(box.d) and count < packets:
        cap = box.u(at + 8, 4, le)
        if at + 16 + cap > len(box.d):
            break
        _packet(box, at + 16, cap, linktype, le, out, limit)
        count += 1
        at += 16 + cap
    out["packets"] = count
    if at < len(box.d):
        out["partial"].append("报文数按 %d 截断" % packets if count >= packets else "记录在偏移 %d 处不完整" % at)
    return _capture_tail(out, packets)


def _packet(box, at, span, linktype, le, out, limit):
    """单包：链路层到端口。返回 False 表示数据不足。"""
    frame = box.s(at, span)
    if not frame:
        return False
    box, at = Bin(frame), 0
    out["bytelen"] += span
    body, ethertype = at, 0x0800
    if linktype == 1:
        ethertype = box.u(at + 12, 2, False)
        body = at + 14
        while ethertype in (0x8100, 0x88A8):
            ethertype = box.u(body + 2, 2, False)
            body += 4
    elif linktype == 113:
        ethertype, body = box.u(at + 14, 2, False), at + 16
    elif linktype in (0, 19):
        family = box.u(at, 4, False)
        ethertype, body = (0x0800 if family == 2 else 0x86DD if family == 10 else 0), at + 4
    elif linktype in (12, 101):
        body, ethertype = at, 0x0800
    else:
        out["partial"].append("链路类型 %s 未解析，只统计包数" % linktype)
        return True
    src, dst, l4info = l3(box, body, ethertype, out)
    if not l4info:
        return True
    off, proto, total = l4info
    flow, label = l4(box, off, proto, out)
    if flow[0] is not None:
        key = "%s>%s %s %s:%s" % (src, dst, label, flow[0], flow[1])
        out["conv"][key] = out["conv"].get(key, 0) + 1
    name = l7(box, flow[2], flow[0], flow[1], out, limit)
    tag = "%s/%s" % (label, name) if name else label
    out["proto"][tag] = out["proto"].get(tag, 0) + 1
    return True


def _capture_tail(out, packets):
    """聚合视图截断，保持输出有界。"""
    out["conversations"] = sorted(out.pop("conv").items(), key=lambda kv: (-kv[1], kv[0]))[:MAX_HITS]
    out["protocols"] = sorted(out.pop("proto").items(), key=lambda kv: (-kv[1], kv[0]))[:MAX_HITS]
    for key in ("http", "dns", "tls"):
        seen, rows = set(), []
        for item in out[key]:
            if item and item not in seen:
                seen.add(item)
                rows.append(item)
        out[key] = rows[:MAX_HITS]
    out["formats"] = {"code": out.get("flavour"), "arch": out.get("linktype"),
                      "sections": out.get("packets", 0)}
    return out


# ---------------------------------------------------------------- 熵、文本、差异


def blocks(box, size=BLOCK_DEFAULT, hi=HI_DEFAULT, lo=LO_DEFAULT):
    """分块熵图。高熵段是压缩或加密候选，低熵段是填充。扫描上限 MAP_CAP。"""
    data, rows = box.d[:MAP_CAP if MAP_CAP < len(box.d) else len(box.d)], []
    for pos in range(0, len(data), size):
        rows.append((pos, entropy(data[pos:pos + size])))
    classes = {"high": 0, "fill": 0, "body": 0}
    runs, cur = [], None
    for pos, value in rows:
        kind = "high" if value >= hi else "fill" if value <= lo else "body"
        classes[kind] += 1
        if cur and cur[2] == kind and pos == cur[1]:
            cur[1] = pos + size
            continue
        if cur:
            runs.append([cur[0], min(cur[1], len(data)), cur[2]])
        cur = [pos, pos + size, kind]
    if cur:
        runs.append([cur[0], min(cur[1], len(data)), cur[2]])
    return dict(kind="blocks", partial=[], block=size, hi=hi, lo=lo, scanned=len(data),
                total=round(entropy(data), 4), classes=classes,
                regions=[dict(off=a, end=b, kind=c, size=b - a) for a, b, c in runs[:MAX_HITS]],
                head=[dict(off=p, entropy=v) for p, v in rows[:MAX_HITS]],
                formats={"code": "entropy", "arch": None, "sections": len(rows)},
                partial_note=("分块 %d 超过显示上限 %d，戒未列出的块见 head 截断" % (len(rows), MAX_HITS)
                              if len(rows) > MAX_HITS else None))


def scan(data, enc, start, minrun):
    """按编码扫描可读串，产出 (偏移, 文本)。"""
    pos, n = max(start, 0), len(data)
    while pos < n:
        if enc == "ascii":
            if not 0x20 <= data[pos] < 0x7F:
                pos += 1
                continue
            at = pos
            while pos < n and 0x20 <= data[pos] < 0x7F:
                pos += 1
            if pos - at >= minrun:
                yield at, data[at:pos].decode("ascii")
            continue
        step = 2
        if pos + step > n:
            break
        pair = data[pos:pos + step]
        good = (pair[1] == 0 and 0x20 <= pair[0] < 0x7F) if enc == "utf16le" else (
            pair[0] == 0 and 0x20 <= pair[1] < 0x7F)
        if not good:
            pos += 1
            continue
        at, out = pos, []
        while pos + step <= n:
            pair = data[pos:pos + step]
            code = pair[0] if enc == "utf16le" else pair[1]
            if pair[1 if enc == "utf16le" else 0] != 0 or not (0x20 <= code < 0x7F):
                break
            out.append(chr(code))
            pos += step
        if len(out) >= minrun:
            yield at, "".join(out)


def text(box, enc="auto", minrun=4, grep=None, limit=MAX_TEXT, start=0):
    """带文件偏移的文本抽取。auto 同时给 ascii 与 utf16le 两路。"""
    want = None
    if grep:
        try:
            want = re.compile(grep)
        except re.error as exc:
            raise ValueError("grep 不是合法正则: %s" % exc) from None
    rows, seen = [], set()
    modes = ("ascii", "utf16le") if enc == "auto" else (enc,)
    for mode in modes:
        for off, value in scan(box.d, mode, start, max(minrun, 1)):
            if len(value) > TEXT_LIMIT:
                value = value[:TEXT_LIMIT]
            if want and not want.search(value):
                continue
            if (off, value) in seen:
                continue
            seen.add((off, value))
            rows.append(dict(off=off, enc=mode, len=len(value), kind=classify(value), text=value))
            if len(rows) >= limit:
                break
    rows.sort(key=lambda r: (r["off"], r["enc"]))
    return dict(kind="text", partial=[], encoding=enc, minrun=minrun, matched=len(rows),
                rows=rows, formats={"code": "text", "arch": None, "sections": len(rows)})


def classify(value):
    """文本形态标签，只描述形状，不判断含义。"""
    if re.fullmatch(r"https?://\S+", value):
        return "url"
    if re.fullmatch(r"[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", value):
        return "guid"
    if re.fullmatch(r"\d+(\.\d+){1,3}(\.\d+)?", value):
        return "version"
    if re.fullmatch(r"[A-Za-z0-9+/]{16,}={0,2}", value):
        return "base64"
    if re.fullmatch(r"[0-9a-fA-F]{8,}", value):
        return "hex"
    if re.fullmatch(r"[\w.+-]{1,64}(?:\.[A-Za-z]{2,6})+", value):
        return "domain"
    if "/" in value or "\\" in value:
        return "path"
    if re.fullmatch(r"[\d.,;:\-+eE]+", value):
        return "number"
    return "word"


def dump(box, off=0, size=256):
    """区间十六进制视图，带 ASCII 侧栏。"""
    rows = []
    for pos in range(max(off, 0), min(off + size, len(box.d)), 16):
        raw = box.d[pos:pos + 16]
        side = "".join(chr(c) if 0x20 <= c < 0x7F else "." for c in raw)
        rows.append("%08x  %-47s  |%s|" % (pos, " ".join("%02x" % c for c in raw), side))
    return dict(kind="dump", partial=[], offset=max(off, 0), length=size, rows=rows[:128],
                formats={"code": "hex", "arch": None, "sections": len(rows)})


def diff(left, right, gap=16, limit=MAX_HITS):
    """字节级变更区段。按 16 字节窗口对齐，只报偏移与两侧上下文。"""
    a, b = left.d, right.d
    shared, tail = min(len(a), len(b)), abs(len(a) - len(b))
    runs, pos = [], 0
    while pos < shared:
        window = min(16, shared - pos)
        if a[pos:pos + window] == b[pos:pos + window]:
            pos += window
            continue
        start = pos
        while pos < shared:
            window = min(16, shared - pos)
            if a[pos:pos + window] == b[pos:pos + window]:
                nxt = pos + window
                probe = 0
                while probe < gap and nxt + probe < shared:
                    if a[nxt + probe:nxt + probe + 16] != b[nxt + probe:nxt + probe + 16]:
                        break
                    probe += 16
                if probe < gap or nxt + probe >= shared:
                    pos += window
                    continue
                break
            pos += window
        runs.append((start, pos))
    rows = [dict(off=s, end=e, size=e - s, left=a[s:min(e, s + 32)].hex(),
                 right=b[s:min(e, s + 32)].hex()) for s, e in runs[:limit]]
    if tail:
        rows.append(dict(off=shared, end=shared + tail, size=tail,
                         left=a[shared:shared + 32].hex() if len(a) > shared else "",
                         right=b[shared:shared + 32].hex() if len(b) > shared else ""))
    return dict(kind="diff", partial=[], changed=len(runs), gap=gap, regions=rows,
                size=(len(a), len(b)), truncated=left.truncated or right.truncated,
                formats={"code": "diff", "arch": None, "sections": len(runs)})


# ---------------------------------------------------------------- 命令入口

STRUCTURE = ("pe", "elf", "macho", "macho-fat", "zip", "java-class", "pcap", "pcapng")
NEXT = {
    "pe": ["sections 取节表与导入清单", "blocks 定位高熵节", "text --enc utf16le 取资源串"],
    "elf": ["sections 取节表与动态依赖", "blocks 定位代码段边界"],
    "macho": ["sections 取段表与 dylib 清单", "blocks 定位 __TEXT 与 __LINKEDIT"],
    "macho-fat": ["sections 逐架构下钻", "text 取符号名"],
    "zip": ["sections 取成员清单", "text --grep 定位清单文件"],
    "java-class": ["sections 取常量池计数", "text 取字面量"],
    "pcap": ["net 取会话与协议分布", "text --grep 取报文体文本"],
    "pcapng": ["net 取块与接口", "text 取报文体文本"],
    "gzip": ["blocks 判定压缩范围", "diff 与解包结果对照"],
    "text": ["text 取字段", "diff 与上一版对照"],
    "data": ["blocks 先分区", "dump 精读候选偏移"],
}


def lfanew(box):
    value = box.u(0x3C, 4)
    return value if value is not None and 0 < value < len(box.d) - 4 else None


def structure(box, fmt, note):
    """容器结构解析入口。未收录的容器返回 partial，不猜字段。"""
    if fmt == "pe":
        spot = lfanew(box)
        return pe(box, spot) if spot else dict(kind="pe", partial=["e_lfanew 越界"], imports=[],
                                               section_list=[], formats=None)
    if fmt == "elf":
        return elf(box, note)
    if fmt in ("macho", "macho-fat"):
        return macho(box, note if fmt == "macho" else "64-le")
    if fmt == "zip":
        return zip_(box, note)
    if fmt in ("pcap", "pcapng"):
        return net(box)
    if fmt == "java-class":
        return java_class(box)
    return dict(kind=fmt, partial=["未收录该容器的结构解析器，只给识别结论"], formats=None)


def triage(path, cap=CAP_DEFAULT, block=BLOCK_DEFAULT):
    """识别、结构、熵、下一步。一次调用给出可复核的现场快照。"""
    loaded, box = load(path, cap), None
    box = loaded["box"]
    fmt, note, confidence = sniff(box)
    map_ = blocks(box, block) if len(box.d) else blocks(Bin(b""), block)
    result = dict(file=str(Path(path).name), size=loaded["size"], sha256=loaded["sha256"],
                  window=loaded["window"], truncated=loaded["truncated"], format=fmt, detail=note,
                  confidence=confidence, entropy=map_["total"],
                  head_entropy=entropy(box.d[:1 << 16]),
                  high=map_["classes"]["high"], fill=map_["classes"]["fill"],
                  regions=map_["regions"][:16],
                  structure=structure(box, fmt, note) if fmt in STRUCTURE else None,
                  next=NEXT.get(fmt, NEXT["data"]),
                  probe="python knowledge/probe.py")
    if fmt not in STRUCTURE:
        result["note"] = "该容器无结构解析器，识别结论来自魔数，需人工确认"
    return result


def sections(path, cap=CAP_DEFAULT):
    loaded = load(path, cap)
    fmt, note, confidence = sniff(loaded["box"])
    return dict(file=str(Path(path).name), format=fmt, detail=note, confidence=confidence,
                truncated=loaded["truncated"], structure=structure(loaded["box"], fmt, note))


def rows():
    """本机检索索引目录行，形状与 knowledge-brain.json 一致。"""
    tool = [
        ("probe triage", "离线容器识别与结构快照"),
        ("probe sections", "段落表节与依赖清单"),
        ("probe blocks", "分块熵图与高熵区段定位"),
        ("probe text", "带偏移的可读串抽取"),
        ("probe dump", "区间十六进制视图"),
        ("probe diff", "字节级变更区段对照"),
        ("probe net", "抓包文件协议分层摘要"),
        ("probe index", "本机检索索引目录行导出"),
    ]
    return [[clean(name, 80), "本机命令", clean(use, 200), "", "本机实测"] for name, use in tool]


def parse(rest, allowed):
    """位置参数与选项一次解析。选项必须成对，未定义项与缺值直接报错。"""
    opts, args, pos = {}, [], 0
    while pos < len(rest):
        item = rest[pos]
        if not item.startswith("--"):
            args.append(item)
            pos += 1
            continue
        name = item[2:]
        if name not in allowed:
            raise ValueError("未定义选项 %s，可用 %s" % (item, " ".join("--" + a for a in sorted(allowed))))
        if pos + 1 >= len(rest) or rest[pos + 1].startswith("--"):
            raise ValueError("%s 缺少取值" % item)
        opts[name] = rest[pos + 1]
        pos += 2
    return args, opts


def need(args, count):
    """校验文件参数个数。"""
    if len(args) != count:
        raise ValueError("需要 %d 个文件参数，收到 %d 个" % (count, len(args)))
    return args if count > 1 else args[0]


def integer(value, name, low, high):
    """选项取值转整数，缺省值已是整数时直接校验区间。"""
    number = value if type(value) is int else _number(value, name, int)
    if not low <= number <= high:
        raise ValueError("%s 应在 %d 到 %d" % (name, low, high))
    return number


def decimal(value, name, low, high):
    number = _number(value, name, float) if type(value) is str else float(value)
    if not low <= number <= high:
        raise ValueError("%s 应在 %.1f 到 %.1f" % (name, low, high))
    return round(number, 4)


def _number(text, name, cast):
    try:
        return cast(text, 0) if cast is int else cast(text)
    except ValueError:
        raise ValueError("%s 需要 %s，收到 %s" % (name, cast.__name__, text)) from None


def run(argv):
    if not argv:
        raise ValueError(__doc__)
    cmd, rest = argv[0], argv[1:]
    if cmd in ("-h", "--help", "help"):
        return dict(usage=__doc__.strip().splitlines()[:12], commands=sorted(COMMANDS),
                    limits=dict(cap=CAP_DEFAULT, block=BLOCK_DEFAULT, hits=MAX_HITS,
                                text=MAX_TEXT, packets=PACKET_LIMIT))
    if cmd == "index":
        return dict(kind="index", rows=rows())
    if cmd not in COMMANDS:
        raise ValueError("未知命令 %s，可用 %s" % (cmd, " ".join(sorted(COMMANDS))))
    args, opts = parse(rest, COMMANDS[cmd])
    if cmd == "triage":
        return triage(need(args, 1), integer(opts.get("cap", CAP_DEFAULT), "cap", 1 << 12, 1 << 30),
                      integer(opts.get("block", BLOCK_DEFAULT), "block", 256, 1 << 20))
    if cmd == "sections":
        return sections(need(args, 1), integer(opts.get("cap", CAP_DEFAULT), "cap", 1 << 12, 1 << 30))
    if cmd == "blocks":
        box = load(need(args, 1), CAP_DEFAULT)["box"]
        return blocks(box, integer(opts.get("block", BLOCK_DEFAULT), "block", 256, 1 << 20),
                      decimal(opts.get("hi", HI_DEFAULT), "hi", 0.0, 8.0),
                      decimal(opts.get("lo", LO_DEFAULT), "lo", 0.0, 8.0))
    if cmd == "text":
        box = load(need(args, 1), CAP_DEFAULT)["box"]
        enc = opts.get("enc", "auto")
        if enc not in ("auto", "ascii", "utf16le", "utf16be"):
            raise ValueError("enc 可选 auto ascii utf16le utf16be")
        return text(box, enc, integer(opts.get("min", 4), "min", 1, 64), opts.get("grep", ""),
                    integer(opts.get("limit", MAX_TEXT), "limit", 1, MAX_TEXT),
                    integer(opts.get("off", 0), "off", 0, 1 << 40))
    if cmd == "dump":
        box = load(need(args, 1), CAP_DEFAULT)["box"]
        return dump(box, integer(opts.get("off", 0), "off", 0, 1 << 40),
                    integer(opts.get("len", 256), "len", 16, 4096))
    if cmd == "diff":
        pair = need(args, 2)
        return diff(load(pair[0])["box"], load(pair[1])["box"],
                    integer(opts.get("gap", 16), "gap", 0, 4096),
                    integer(opts.get("limit", MAX_HITS), "limit", 1, MAX_HITS))
    box = load(need(args, 1), CAP_DEFAULT)["box"]
    return net(box, integer(opts.get("limit", MAX_HITS), "limit", 1, MAX_TEXT),
               integer(opts.get("packets", PACKET_LIMIT), "packets", 1, PACKET_LIMIT))


COMMANDS = {
    "triage": ("cap", "block"),
    "sections": ("cap",),
    "blocks": ("block", "hi", "lo"),
    "text": ("enc", "min", "grep", "limit", "off"),
    "dump": ("off", "len"),
    "diff": ("gap", "limit"),
    "net": ("limit", "packets"),
    "index": (),
}


def main(argv):
    """输出固定 UTF-8，Windows 控制台默认代码页会把中文写成乱码。"""
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    try:
        payload = run(argv)
    except (ValueError, OSError) as exc:
        sys.stdout.write(json_text(dict(error=str(exc))) + "\n")
        return 1
    sys.stdout.write(json_text(payload) + "\n")
    return 0


def json_text(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
