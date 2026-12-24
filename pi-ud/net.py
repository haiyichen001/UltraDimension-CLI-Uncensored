"""Summarize a local pcap or pcapng file. Read record headers, skip payloads.

One JSON request on stdin with a workspace-relative path, one JSON result on
stdout. Counts describe only the inspected prefix when complete is false.
"""

import json
import struct
import sys
from pathlib import Path, PureWindowsPath
from stat import S_ISLNK

MAX_FILE = 96 << 20
RESERVED = {"CON", "PRN", "AUX", "NUL"} | {"COM%d" % n for n in range(1, 10)} | {"LPT%d" % n for n in range(1, 10)}
MAX_PACKETS = 4000
PCAP_MAGICS = {
    b"\xd4\xc3\xb2\xa1": ("<", "us"), b"\xa1\xb2\xc3\xd4": (">", "us"),
    b"\x4d\x3c\xb2\xa1": ("<", "ns"), b"\xa1\xb2\x3c\x4d": (">", "ns"),
}
SECTION = b"\x0a\x0d\x0d\x0a"
BYTE_ORDER = {b"\x4d\x3c\x2b\x1a": "<", b"\x1a\x2b\x3c\x4d": ">"}


class Report(dict):
    def __init__(self, container):
        super().__init__(container=container, packets=0, bytes=0, truncated=0,
                         complete=True, notes=[])

    def note(self, item):
        self["complete"] = False
        if len(self["notes"]) < 16:
            self["notes"].append(item)
        return self

    def count(self, captured, original):
        if captured > original:
            raise ValueError("记录长度大于原始长度")
        self["packets"] += 1
        self["bytes"] += captured
        self["truncated"] += int(captured < original)


def classic(stream, size, magic):
    order, unit = PCAP_MAGICS[magic]
    if size < 24:
        raise ValueError("pcap 文件头不完整")
    major, minor, _, _, snap, link = struct.unpack(order + "HHIIII", stream.read(20))
    if (major, minor) != (2, 4) or not snap:
        raise ValueError("不支持的 pcap 版本或截取长度")
    report = Report("pcap")
    report.update(resolution=unit, link=link & 0xffff, snaplen=snap)
    while stream.tell() < size:
        if report["packets"] >= MAX_PACKETS:
            return report.note("达到记录上限，仅统计文件前段")
        header = stream.read(16)
        if len(header) != 16:
            return report.note("末条记录头不完整")
        captured, original = struct.unpack_from(order + "II", header, 8)
        if captured > snap or captured > size - stream.tell():
            return report.note("末条记录越界或超过截取长度")
        report.count(captured, original)
        stream.seek(captured, 1)
    return report


def next_generation(stream, size):
    report = Report("pcapng")
    report.update(sections=0, interfaces=0)
    order = None
    interfaces = []
    stream.seek(0)
    for _ in range(MAX_PACKETS * 2):
        start = stream.tell()
        if start == size:
            return report
        if report["packets"] >= MAX_PACKETS:
            return report.note("达到记录上限，仅统计文件前段")
        header = stream.read(12)
        if len(header) < 12:
            return report.note("块头不完整")
        if header[:4] == SECTION:
            order = BYTE_ORDER.get(header[8:12])
        if not order:
            raise ValueError("pcapng 字节序标记无效")
        kind, length = struct.unpack_from(order + "II", header)
        if length < 12 or length % 4 or start + length > size:
            return report.note("块长度无效或超出文件")
        stream.seek(start + length - 4)
        if stream.read(4) != header[4:8]:
            return report.note("块首尾长度不一致")
        stream.seek(start + 8)
        if header[:4] == SECTION:
            if length < 28 or struct.unpack_from(order + "H", stream.read(6), 4)[0] != 1:
                raise ValueError("pcapng 节头不完整或版本不支持")
            interfaces.clear()
            report["sections"] += 1
        elif kind == 1:
            if length < 20:
                return report.note("接口描述块不完整")
            interfaces.append(struct.unpack_from(order + "I", stream.read(8), 4)[0])
            report["interfaces"] += 1
        elif kind in (2, 3, 6):
            minimum = 16 if kind == 3 else 32
            if length < minimum:
                return report.note("数据块头不完整")
            fields = stream.read(minimum - 12)
            # EPB 的 Interface ID 是 u32，DPB 的 Interface ID 是 u16 后跟 u16 Drops Count。
            iface = 0 if kind == 3 else struct.unpack_from(order + ("I" if kind == 2 else "H"), fields)[0]
            if iface >= len(interfaces):
                return report.note("记录引用了未声明的接口")
            snap = interfaces[iface]
            if kind == 3:
                original, = struct.unpack(order + "I", fields)
                captured = min(snap or original, original)
            else:
                captured, original = struct.unpack_from(order + "II", fields, 12)
            if (snap and captured > snap) or captured > length - minimum:
                return report.note("记录长度超过块或接口限制")
            report.count(captured, original)
        stream.seek(start + length)
    return report if stream.tell() == size else report.note("达到块数上限，仅统计文件前段")


def run(request):
    name = request.get("path") if isinstance(request, dict) else None
    if not isinstance(name, str) or not name or PureWindowsPath(name).anchor:
        raise ValueError("需要工作目录内的相对路径")
    target = Path.cwd()
    for part in PureWindowsPath(name).parts:
        if part == ".." or ":" in part or part.endswith((" ", ".")) or part.split(".")[0].rstrip().upper() in RESERVED:
            raise ValueError("不接受上级目录或设备路径")
        target /= part
        info = target.lstat()
        if S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 1024:
            raise ValueError("不跟随符号链接或目录联接")
    if not target.is_file() or target.stat().st_size > MAX_FILE:
        raise ValueError("只接受不超过 96 MiB 的普通文件")
    with target.open("rb") as stream:
        size = stream.seek(0, 2)
        stream.seek(0)
        magic = stream.read(4)
        if magic in PCAP_MAGICS:
            report = classic(stream, size, magic)
        elif magic == SECTION:
            report = next_generation(stream, size)
        else:
            raise ValueError("未匹配 pcap 或 pcapng 文件头")
    report["text"] = "%s · %d 条记录 · %d 字节 · 截短 %d 条" % (
        report["container"], report["packets"], report["bytes"], report["truncated"])
    if report["notes"]:
        report["text"] += " · " + "，".join(report["notes"])
    return report


if __name__ == "__main__":
    try:
        print(json.dumps(run(json.load(sys.stdin))))
    except (OSError, ValueError, struct.error) as error:
        print(json.dumps({"error": str(error)}))
        sys.exit(1)
