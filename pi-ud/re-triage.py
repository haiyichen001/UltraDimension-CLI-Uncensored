# -*- coding: utf-8 -*-
"""re-triage: 离线二进制 / 固件 / 样本取证分析器。

给一个文件路径，输出可复现的结构化观察：容器格式、体系结构、字节序、
位宽、头部字段、压缩与加壳签名、熵分布、可读字符串和哈希。

设计约束（与仓库内其它 Python 工具一致）：
  - 只用标准库，不联网，不写盘，只读输入文件；
  - 解析对截断 / 畸形头部降级为“已识别但字段未取全”，不抛异常中断任务；
  - 所有结论都是对给定字节的直接观察，不等于对样本行为的完整判定。

用法:
  python re-triage.py <file> [--json] [--max N] [--min-strlen N] [--strings N]
                         [--window N] [--no-strings]

分析动作、体系结构、加壳与混淆的取舍仍需在具体任务里复核；本工具负责
把“魔数、文件头、段表、熵、字符串”这一步做成确定性、可回归的证据。
"""
import argparse
import hashlib
import json
import math
import os
import struct
import sys

DEFAULT_MAX = 64 << 20          # 单次最多分析 64 MiB，超出部分标注截断
DEFAULT_WINDOW = 1 << 12        # 熵分块窗口 4 KiB
DEFAULT_MIN_STRLEN = 4
DEFAULT_STRINGS = 200
HIGH_ENTROPY = 7.5              # 高于此值视为压缩 / 加密区段

# Mach-O / Fat 魔数（磁盘字节）→ (端序, 位宽)。cffaedfe=0xfeedfacf 64 位小端，
# cefaedfe=0xfeedface 32 位小端；大端为字节反序。
MACHO_MAGIC = {
    b"\xce\xfa\xed\xfe": ("little", 32), b"\xfe\xed\xfa\xce": ("big", 32),
    b"\xcf\xfa\xed\xfe": ("little", 64), b"\xfe\xed\xfa\xcf": ("big", 64),
    b"\xca\xfe\xba\xbe": ("big", None),  b"\xbe\xba\xfe\xca": ("little", None),
}

# 常见容器与压缩的魔数前缀。value 为 (标签, 说明, 解析器名)。
MAGIC = [
    (b"\x7fELF", "ELF", "可执行与链接格式", "elf"),
    (b"MZ", "PE/DOS", "Windows 可执行", "pe"),
    (b"dex\n", "DEX", "Dalvik 字节码", "dex"),
    (b"PK\x03\x04", "ZIP", "归档 / APK / JAR", "zip"),
    (b"\xed\xab\xee\xdb", "RPM", "RPM 包", None),
    (b"\x1f\x8b", "GZIP", "压缩流", None),
    (b"BZh", "BZIP2", "压缩流", None),
    (b"\xfd7zXZ\x00", "XZ", "压缩流", None),
    (b"7z\xbc\xaf\x27\x1c", "7Z", "压缩归档", None),
    (b"\x28\xb5\x2f\xfd", "ZSTD", "压缩流", None),
    (b"\x04\x22\x4d\x18", "LZ4", "压缩流", None),
    (b"\xd0\x0d\xfe\xed", "FDT", "设备树", None),
    (b"ustar\x00", "TAR", "归档", None),
]

# ELF e_machine → 体系结构名（仅收录常见值，未知如实标注）。
ELF_MACH = {
    0x03: "x86", 0x08: "MIPS", 0x0A: "PowerPC", 0x14: "ARM", 0x15: "PPC64",
    0x17: "PPC64", 0x28: "ARM", 0x2A: "SuperH", 0x32: "IA-64", 0x3E: "x86-64",
    0xB7: "AArch64", 0xF3: "RISC-V", 0x162: "RISC-V",
}
# PE Machine → 体系结构名。
PE_MACH = {
    0x014c: "x86", 0x8664: "x64", 0x01c0: "ARM", 0x01c4: "ARM(Thumb)",
    0xAA64: "ARM64", 0x0200: "IA-64", 0x01f0: "PowerPC", 0x0266: "PPC64",
    0xa641: "RISC-V32", 0xa642: "RISC-V64", 0xa643: "RISC-V128",
}
# Mach-O cputype → 体系结构名。
MACH_CPU = {
    7: "x86", 0x01000007: "x86", 12: "ARM", 0x0100000c: "x86-64",
    16777228: "x86-64", 18: "SPARC", 0x01000012: "PowerPC64", 0x0100000c: "x86-64",
    (12 | (18 << 6)): "ARM(64)",
}
# 加壳 / 压缩器在样本内的可打印签名。
PACKER_SIGS = [
    (b"UPX!", "UPX"), (b"\x9aMn\xcc", "MPRESS"), (b"aspack", "ASPack"),
    (b"PECompact2", "PECompact"), (b".enigma1", "Enigma"), (b".enigma2", "Enigma2"),
    (b"VMProtect", "VMProtect"), (b"Themida", "Themida"), (b"yPach", "yPack"),
    (b"petite", "Petite"),
]
COMPRESS_SIGS = [
    (b"\x78\x9c", "zlib"), (b"\x78\x01", "zlib"), (b"\x78\xda", "zlib"),
    (b"\x1f\x8b\x08", "gzip"), (b"\x28\xb5\x2f\xfd", "zstd"),
]


def _entropy(data):
    """Shannon 熵（bit/byte，0..8），保留两位小数。"""
    n = len(data)
    if n == 0:
        return 0.0
    counts = [0] * 256
    for b in data:
        counts[b] += 1
    ent = 0.0
    for c in counts:
        if c:
            p = c / n
            ent -= p * math.log2(p)
    return round(ent, 2)


def _window_entropy(data, window):
    """按固定窗口分块，返回每块熵值（区分代码段与压缩/加密段）。"""
    out = []
    for i in range(0, len(data), window):
        chunk = data[i:i + window]
        if len(chunk) < 16:
            continue
        out.append((i, _entropy(chunk)))
    return out


def _strings(data, min_len, limit):
    """提取可打印 ASCII 串（含制表/换行），返回 (offset, text) 列表。"""
    found = []
    cur = bytearray()
    start = 0
    for i, b in enumerate(data):
        if 0x20 <= b < 0x7f or b in (0x09, 0x0A, 0x0D):
            if not cur:
                start = i
            cur.append(b)
        else:
            if len(cur) >= min_len:
                found.append((start, cur.decode("latin-1")))
                if len(found) >= limit:
                    return found
            cur = bytearray()
    if len(cur) >= min_len and len(found) < limit:
        found.append((start, cur.decode("latin-1")))
    return found


def _u16(b, off, le=True):
    return struct.unpack_from("<H" if le else ">H", b, off)[0] if off + 2 <= len(b) else None


def _u32(b, off, le=True):
    return struct.unpack_from("<I" if le else ">I", b, off)[0] if off + 4 <= len(b) else None


def _parse_elf(b):
    info = {"format": "ELF", "class": None, "endian": None, "arch": None,
            "type": None, "entry": None, "phnum": None, "shnum": None, "notes": []}
    if len(b) < 6:
        info["notes"].append("ELF 头截断")
        return info
    le = b[5] == 1
    info["endian"] = "little" if le else "big"
    info["class"] = {1: "ELF32", 2: "ELF64"}.get(b[4], "unknown")
    is64 = info["class"] == "ELF64"
    etype, emach = _u16(b, 16, le), _u16(b, 18, le)
    if etype is not None:
        info["type"] = {1: "REL", 2: "EXEC", 3: "DYN", 4: "CORE"}.get(etype, "0x%x" % etype)
    if emach is not None:
        info["arch"] = ELF_MACH.get(emach, "unknown(0x%x)" % emach)
    try:
        if is64:
            info["entry"] = hex(struct.unpack_from("<Q" if le else ">Q", b, 24)[0]) if len(b) >= 32 else None
            info["phnum"], info["shnum"] = _u16(b, 56, le), _u16(b, 60, le)
        else:
            info["entry"] = hex(_u32(b, 24, le)) if len(b) >= 28 else None
            info["phnum"], info["shnum"] = _u16(b, 44, le), _u16(b, 48, le)
    except struct.error:
        info["notes"].append("头部截断，entry/段计数未取全")
    if len(b) < 64:
        info["notes"].append("文件小于 ELF 头部，字段可能不完整")
    return info


def _parse_pe(b):
    info = {"format": "PE", "arch": None, "bits": None, "sections": None,
            "timestamp": None, "characteristics": None, "notes": []}
    nlfa = _u32(b, 0x3C, True)
    if nlfa is None or nlfa + 24 > len(b) or b[nlfa:nlfa + 4] != b"PE\x00\x00":
        info["notes"].append("e_lfanew 越界或 PE 签名缺失，未解析 COFF 头")
        return info
    coff = nlfa + 4
    mach = _u16(b, coff, True)
    info["arch"] = PE_MACH.get(mach, "unknown(0x%x)" % mach) if mach is not None else None
    info["sections"] = _u16(b, coff + 2, True)
    info["timestamp"] = _u32(b, coff + 4, True)
    info["characteristics"] = _u16(b, coff + 18, True)
    opt = coff + 20
    magic = _u16(b, opt, True)
    info["bits"] = {0x10b: "PE32", 0x20b: "PE32+"}.get(magic, "unknown")
    if magic is None:
        info["notes"].append("可选头越界，位宽未判定")
    dll = _u16(b, opt + 70, True)
    if dll is not None:
        info["dll_characteristics"] = hex(dll)
    return info


def _parse_macho(b):
    info = {"format": "Mach-O", "bits": None, "arch": None, "cputype": None,
            "cpusubtype": None, "filetype": None, "ncmds": None, "endian": None, "notes": []}
    det = MACHO_MAGIC.get(b[:4])
    if not det:
        info["notes"].append("Mach-O 魔数未知，端序/位宽未判定")
        return info
    endian, bits = det
    le = endian == "little"
    info["endian"], info["bits"] = endian, ("Mach-O%d" % bits if bits else "fat")
    if len(b) < 20:
        info["notes"].append("文件过小，未解析 Mach-O 头")
        return info
    ct = _u32(b, 4, le)
    info["cputype"] = hex(ct) if ct is not None else None
    info["arch"] = MACH_CPU.get(ct, "unknown(%s)" % (hex(ct) if ct is not None else "?"))
    info["cpusubtype"] = _u32(b, 8, le)
    ft = _u32(b, 12, le)
    info["filetype"] = {1: "OBJECT", 2: "EXECUTE", 6: "DYLIB", 8: "DYLINKER",
                        11: "KEXT"}.get(ft, hex(ft) if ft is not None else None)
    info["ncmds"] = _u32(b, 16, le)
    return info


def _parse_zip(b):
    info = {"format": "ZIP", "entries": None, "notes": []}
    idx = b.rfind(b"PK\x05\x06")  # EOCD
    if idx != -1 and idx + 12 <= len(b):
        info["entries"] = _u16(b, idx + 10, True)
    else:
        info["entries"] = b.count(b"PK\x03\x04")
        info["notes"].append("未定位中央目录，条目数为本地文件头计数")
    if b.find(b"AndroidManifest.xml") != -1:
        info["kind"] = "APK"
    elif b.find(b"classes.dex") != -1:
        info["kind"] = "APK/DEX"
    return info


def _parse_dex(b):
    ver = b[4:8].split(b"\x00")[0].decode("latin-1", "replace") if len(b) > 8 else "?"
    return {"format": "DEX", "version": ver, "arch": "Dalvik bytecode", "notes": []}


PARSERS = {"elf": _parse_elf, "pe": _parse_pe, "macho": _parse_macho,
           "zip": _parse_zip, "dex": _parse_dex}


def _sniff(b):
    """按魔数识别容器；返回 (label, detail, parser_name) 或 None。"""
    if b[:4] in MACHO_MAGIC:
        return ("Mach-O/Fat", "magic 见头 4 字节", "macho")
    for sig, label, detail, parser in MAGIC:
        if b.startswith(sig):
            return label, detail, parser
    return None


def _scan_sigs(b, sigs):
    hits = []
    for sig, name in sigs:
        pos = b.find(sig)
        if pos != -1:
            hits.append({"name": name, "offset": pos, "sig": sig.hex()})
    return hits


def analyze(path, max_bytes=DEFAULT_MAX, window=DEFAULT_WINDOW,
            min_strlen=DEFAULT_MIN_STRLEN, string_limit=DEFAULT_STRINGS, want_strings=True):
    res = {"file": os.path.basename(path), "size": 0, "truncated": False,
           "observed_bytes": 0, "hash": {}, "container": None, "container_detail": None,
           "fields": {}, "entropy": {}, "signatures": {"packer": [], "compression": []},
           "strings": [], "warnings": []}
    try:
        res["size"] = os.path.getsize(path)
    except OSError as e:
        res["warnings"].append("无法读取文件: %s" % e)
        return res
    if res["size"] == 0:
        res["warnings"].append("空文件")
        return res
    with open(path, "rb") as f:
        data = f.read(max_bytes)
    if len(data) < res["size"]:
        res["truncated"] = True
        res["warnings"].append("仅分析前 %d 字节，其余未读" % len(data))
    res["observed_bytes"] = len(data)
    res["hash"] = {"sha256": hashlib.sha256(data).hexdigest(), "md5": hashlib.md5(data).hexdigest()}
    if res["truncated"]:
        res["hash"]["note"] = "哈希基于截断后的分析窗口，非整文件"

    sniff = _sniff(data)
    if sniff:
        label, detail, parser = sniff
        res["container"], res["container_detail"] = label, detail
        fn = PARSERS.get(parser) if parser else None
        if fn:
            try:
                fields = fn(data)
                res["warnings"].extend(fields.pop("notes", []))
                res["fields"] = fields
            except Exception as e:  # 畸形头部降级，不中断
                res["warnings"].append("字段解析未完成: %s" % type(e).__name__)
    else:
        res["container"], res["container_detail"] = "raw/unknown", "无已知魔数，按原始字节分析"

    win = _window_entropy(data, window)
    if win:
        ents = [e for _, e in win]
        high = [1 for _, e in win if e >= HIGH_ENTROPY]
        res["entropy"] = {"whole": _entropy(data), "window": window, "blocks": len(win),
                          "mean": round(sum(ents) / len(ents), 2), "max": max(ents),
                          "min": min(ents), "high_blocks": len(high),
                          "high_ratio": round(len(high) / len(win), 3)}
    res["signatures"]["packer"] = _scan_sigs(data, PACKER_SIGS)
    res["signatures"]["compression"] = _scan_sigs(data, COMPRESS_SIGS)
    if want_strings:
        res["strings"] = [{"offset": o, "text": t} for o, t in _strings(data, min_strlen, string_limit)]
    return res


def _fmt(res):
    L = ["re-triage · %s · %d 字节%s" % (res["file"], res["size"],
                                         "（截断分析）" if res["truncated"] else ""),
         "sha256 %s" % res["hash"].get("sha256", "-")]
    if res["container"]:
        L.append("容器 %s · %s" % (res["container"], res["container_detail"]))
    if res["fields"]:
        L.append("字段 " + " ".join("%s=%s" % (k, v) for k, v in res["fields"].items() if v is not None))
    ent = res["entropy"]
    if ent:
        L.append("熵 全=%.2f 均值=%.2f 峰=%.2f 高熵块=%d/%d(%.0f%%)" % (
            ent["whole"], ent["mean"], ent["max"], ent["high_blocks"], ent["blocks"],
            ent["high_ratio"] * 100))
    sig = res["signatures"]
    if sig["packer"]:
        L.append("加壳签名 " + ", ".join("%s@%d" % (s["name"], s["offset"]) for s in sig["packer"]))
    if sig["compression"]:
        L.append("压缩签名 " + ", ".join("%s@%d" % (s["name"], s["offset"]) for s in sig["compression"]))
    if res["strings"]:
        L.append("字符串（前 %d 条，@偏移）：" % len(res["strings"]))
        for s in res["strings"][:20]:
            L.append("  %d  %s" % (s["offset"], s["text"].replace("\n", "\\n")[:72]))
    if res["warnings"]:
        L.append("提示 " + "；".join(res["warnings"]))
    L.append("以上为对给定字节的直接观察，未做动态验证，不等同于样本行为结论。")
    return "\n".join(L)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="re-triage", description="离线二进制/固件样本取证分析")
    ap.add_argument("file", help="待分析文件路径")
    ap.add_argument("--json", action="store_true", help="输出机器可读 JSON")
    ap.add_argument("--max", type=int, default=DEFAULT_MAX, help="最多分析字节数")
    ap.add_argument("--window", type=int, default=DEFAULT_WINDOW, help="熵分块窗口")
    ap.add_argument("--min-strlen", type=int, default=DEFAULT_MIN_STRLEN, help="字符串最短长度")
    ap.add_argument("--strings", type=int, default=DEFAULT_STRINGS, help="字符串最大条数")
    ap.add_argument("--no-strings", action="store_true", help="跳过字符串提取")
    a = ap.parse_args(argv)
    if not os.path.isfile(a.file):
        print("re-triage: 文件不存在: %s" % a.file, file=sys.stderr)
        return 2
    res = analyze(a.file, max_bytes=a.max, window=a.window, min_strlen=a.min_strlen,
                  string_limit=a.strings, want_strings=not a.no_strings)
    print(json.dumps(res, ensure_ascii=False, indent=2) if a.json else _fmt(res))
    return 0


if __name__ == "__main__":
    sys.exit(main())
