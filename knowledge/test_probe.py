# -*- coding: utf-8 -*-
"""probe 的确定性检查。夹具全部在内存里合成，不落仓库文件。"""

import io
import struct
import json
import shutil
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import probe


def poke(target, off, value, size, le=True):
    target[off:off + size] = int(value).to_bytes(size, "little" if le else "big")


def pe_image():
    """最小可解析 PE32+：一节、一个导入 DLL、一个导入符号。"""
    data = bytearray(0x600)
    data[0:2] = b"MZ"
    poke(data, 0x3C, 64, 4)
    data[64:68] = b"PE\0\0"
    poke(data, 68, 0x8664, 2)          # Machine
    poke(data, 70, 1, 2)               # NumberOfSections
    poke(data, 72, 0x6000D, 4)         # TimeDateStamp
    poke(data, 84, 240, 2)             # SizeOfOptionalHeader
    poke(data, 86, 0x2022, 2)          # Characteristics
    poke(data, 88, 0x20B, 2)           # Magic PE32+
    poke(data, 104, 0x1234, 4)         # AddressOfEntryPoint
    poke(data, 112, 0x140000000, 8)    # ImageBase
    poke(data, 144, 0x6000, 4)         # SizeOfImage
    poke(data, 148, 0x400, 4)          # SizeOfHeaders
    poke(data, 156, 3, 2)              # Subsystem
    poke(data, 158, 0x160, 2)          # DllCharacteristics
    poke(data, 196, 16, 4)             # NumberOfRvaAndSizes
    poke(data, 208, 0x1000, 4)         # DataDirectory[1] Import Table RVA
    poke(data, 212, 40, 4)
    data[328:333] = b".text"
    poke(data, 336, 0x200, 4)          # VirtualSize
    poke(data, 340, 0x1000, 4)         # VirtualAddress
    poke(data, 344, 0x200, 4)          # SizeOfRawData
    poke(data, 348, 0x400, 4)          # PointerToRawData
    poke(data, 364, 0x60000020, 4)     # SectionFlags
    poke(data, 0x400, 0x1028, 4)       # OriginalFirstThunk
    poke(data, 0x40C, 0x1050, 4)       # Name
    poke(data, 0x410, 0x1078, 4)       # FirstThunk
    data[0x450:0x45C] = b"KERNEL32.dll"
    poke(data, 0x428, 0x10A0, 8)       # ILT entry -> hint + name
    data[0x4A2:0x4AD] = b"CreateFileA"
    return bytes(data)


def elf_image():
    """最小 ELF64 LE：三节，含 .shstrtab 名称解析。"""
    data = bytearray(0x400)
    data[0:4] = b"\x7fELF"
    data[4], data[5], data[6] = 2, 1, 1
    poke(data, 16, 3, 2)               # e_type DYN
    poke(data, 18, 62, 2)              # e_machine x86_64
    poke(data, 24, 0x1050, 8)          # e_entry
    poke(data, 40, 0x100, 8)           # e_shoff
    poke(data, 52, 64, 2)              # e_ehsize
    poke(data, 58, 64, 2)              # e_shentsize
    poke(data, 60, 3, 2)               # e_shnum
    poke(data, 62, 2, 2)               # e_shstrndx
    data[0x200:0x211] = b"\x00.text\x00.shstrtab\x00"
    poke(data, 0x100 + 128 + 24, 0x200, 8)   # .shstrtab sh_offset
    poke(data, 0x100 + 128 + 32, 20, 8)      # .shstrtab sh_size
    poke(data, 0x100 + 128, 7, 4)            # .shstrtab sh_name
    poke(data, 0x100 + 128 + 4, 3, 4)        # sh_type STRTAB
    poke(data, 0x100 + 64, 1, 4)            # .text sh_name -> 1
    poke(data, 0x100 + 64 + 4, 1, 4)        # PROGBITS
    poke(data, 0x100 + 64 + 16, 0x1000, 8)  # addr
    poke(data, 0x100 + 64 + 24, 0x300, 8)   # offset
    poke(data, 0x100 + 64 + 32, 0x40, 8)    # size
    data[0x300:0x320] = bytes(range(32))
    return bytes(data)


def macho_image():
    """Mach-O 64 LE：一个段、一个节、一个依赖库。"""
    data = bytearray(0x500)
    data[0:4] = b"\xcf\xfa\xed\xfe"
    poke(data, 4, 0x0100000C, 4)       # cpu arm64
    poke(data, 8, 0, 4)
    poke(data, 12, 2, 4)               # EXECUTE
    poke(data, 16, 2, 4)               # ncmds
    poke(data, 20, 152 + 56, 4)        # sizeofcmds
    poke(data, 24, 0x2085, 4)          # flags
    poke(data, 32, 0x19, 4)            # LC_SEGMENT_64
    poke(data, 36, 152, 4)              # cmdsize
    data[40:46] = b"__TEXT"
    poke(data, 56, 0x1000, 8)          # vmaddr
    poke(data, 64, 0x100, 8)           # vmsize
    poke(data, 72, 0, 8)               # fileoff
    poke(data, 80, 0x200, 8)           # filesize
    poke(data, 96, 1, 4)               # nsects
    data[104:110] = b"__text"
    data[120:126] = b"__TEXT"
    poke(data, 136, 0x1100, 8)         # addr
    poke(data, 144, 0x40, 8)           # size
    poke(data, 152, 0x200, 4)          # offset
    poke(data, 184, 0xC, 4)            # LC_LOAD_DYLIB
    poke(data, 188, 56, 4)             # cmdsize
    poke(data, 192, 24, 4)             # name offset
    path = b"/usr/lib/libSystem.B.dylib"
    data[208:208 + len(path)] = path
    return bytes(data)


def fat_image():
    """fat 容器：一个 arm64 架构指向内嵌 Mach-O。"""
    inner = macho_image()
    data = bytearray(64 + len(inner))
    data[0:4] = b"\xca\xfe\xba\xbe"
    poke(data, 4, 1, 4, le=False)
    poke(data, 8, 0x0100000C, 4, le=False)
    poke(data, 12, 0, 4, le=False)
    poke(data, 16, 64, 4, le=False)
    poke(data, 20, len(inner), 4, le=False)
    poke(data, 24, 14, 4, le=False)
    data[64:] = inner
    return bytes(data)


def class_image():
    data = bytearray(24)
    data[0:4] = b"\xca\xfe\xba\xbe"
    poke(data, 4, 0, 2, le=False)
    poke(data, 6, 61, 2, le=False)
    poke(data, 8, 2, 2, le=False)
    data[10] = 0x0A
    return bytes(data)


def pcap_image():
    """一条以太网 IPv4 TCP HTTP GET。"""
    body = b"GET /index.html HTTP/1.1\r\nHost: bench.local\r\n\r\n"
    tcp = bytearray(20)
    poke(tcp, 0, 8080, 2, le=False)
    poke(tcp, 2, 443, 2, le=False)
    poke(tcp, 12, 0x50, 1)
    ip = bytearray(20)
    ip[0], ip[1] = 0x45, 0
    poke(ip, 2, 20 + 20 + len(body), 2, le=False)
    poke(ip, 8, 64, 1)
    ip[9] = 6
    ip[12:16], ip[16:20] = bytes((10, 0, 0, 2)), bytes((93, 184, 216, 34))
    frame = bytearray(14) + ip + tcp + body
    frame[0:6] = b"\xff\xff\xff\xff\xff\xff"
    frame[6:12] = bytes(6)
    poke(frame, 12, 0x0800, 2, le=False)
    out = bytearray(24)
    out[0:4] = b"\xd4\xc3\xb2\xa1"
    poke(out, 4, 2, 2)
    poke(out, 6, 4, 2)
    poke(out, 16, 65535, 4)
    poke(out, 20, 1, 4)
    record = bytearray(16)
    poke(record, 8, len(frame), 4)
    poke(record, 12, len(frame), 4)
    return bytes(out + record + frame)


def ng_image():
    """pcapng：SHB + IDB + EPB 一条 UDP DNS 查询。"""
    name = b"\x05index\x03com\x00"
    dns = bytearray(12) + name + bytes(4)
    udp = bytearray(8)
    poke(udp, 0, 5353, 2, le=False)
    poke(udp, 2, 53, 2, le=False)
    poke(udp, 4, 8 + len(dns), 2, le=False)
    ip = bytearray(20)
    ip[0], ip[1] = 0x45, 0
    poke(ip, 2, 20 + 8 + len(dns), 2, le=False)
    ip[9] = 17
    ip[12:16], ip[16:20] = bytes((192, 168, 0, 5)), bytes((114, 114, 114, 114))
    frame = bytearray(14) + ip + udp + dns
    frame[12:14] = b"\x08\x00"

    def block(kind, body):
        body += bytes(-len(body) % 4)
        size = len(body) + 12
        return struct.pack("<II", kind, size) + body + struct.pack("<I", size)

    shb = block(0x0A0D0D0A, struct.pack("<IHHq", 0x1A2B3C4D, 1, 0, -1))
    idb = block(1, struct.pack("<HHI", 1, 0, 65535))
    epb = block(6, struct.pack("<IIIII", 0, 0, 0, len(frame), len(frame)) + frame)
    return shb + idb + epb


def zip_image():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as pack:
        pack.writestr("META-INF/MANIFEST.MF", "Manifest-Version: 1.0\r\n\r\n")
        pack.writestr("com/bench/Entry.class", bytes(range(64)))
    return buffer.getvalue()


class Fixtures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(prefix="ud-probe-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def put(self, name, data):
        path = Path(self.dir) / name
        path.write_bytes(data)
        return str(path)

    def json(self, payload):
        return json.loads(json.dumps(payload, ensure_ascii=False))


class TestDetect(Fixtures):
    def test_each_container(self):
        want = {pe_image(): "pe", elf_image(): "elf", macho_image(): "macho", fat_image(): "macho-fat",
                class_image(): "java-class", pcap_image(): "pcap", zip_image(): "zip"}
        for data, fmt in want.items():
            self.assertEqual(probe.sniff(probe.Bin(data))[0], fmt, fmt)

    def test_ambiguous_magic_split(self):
        """同一 cafebabe 魔数按后续字段分成 fat 与 class，不猜。"""
        self.assertEqual(probe.sniff(probe.Bin(fat_image()))[0], "macho-fat")
        self.assertEqual(probe.sniff(probe.Bin(class_image()))[0], "java-class")

    def test_compressed_and_media(self):
        for data, fmt in ((b"\x1f\x8b\x08\x00" + bytes(8), "gzip"), (b"7z\xbc\xaf\x27\x1c" + bytes(8), "7z"),
                          (b"\xfd7zXZ\x00" + bytes(6), "xz"), (b"BZh9" + bytes(8), "bzip2"),
                          (b"Rar!\x1a\x07\x01\x00" + bytes(8), "rar"), (b"MSCF" + bytes(16), "cab"),
                          (b"\x28\xb5\x2f\xfd" + bytes(8), "zstd"), (b"\x89PNG\r\n\x1a\n" + bytes(8), "png"),
                          (b"\xff\xd8\xff\xe0" + bytes(8), "jpeg"), (b"GIF89a" + bytes(8), "gif"),
                          (b"%PDF-1.7\n", "pdf"), (b"dex\n035\x00", "dex"), (b"\x00asm\x01\x00\x00\x00", "wasm")):
            self.assertEqual(probe.sniff(probe.Bin(data + bytes(64)))[0], fmt, fmt)

    def test_text_and_unknown(self):
        self.assertEqual(probe.sniff(probe.Bin(b"license = feature\n" * 8))[0], "text")
        self.assertEqual(probe.sniff(probe.Bin(bytes(range(256)) * 4))[0], "data")
        self.assertEqual(probe.sniff(probe.Bin(b"\x01\x02"))[0], "short")

    def test_no_guess_on_garbage(self):
        fmt, _, confidence = probe.sniff(probe.Bin(b"MZ" + bytes(120)))
        self.assertIn(fmt, ("dos", "pe"))
        self.assertIn(confidence, ("medium", "low"))


class TestStructure(Fixtures):
    def test_pe_sections_and_imports(self):
        out = probe.pe(probe.Bin(pe_image()), 64)
        self.assertEqual(out["machine"], "x86_64")
        self.assertEqual(out["format"], "PE32+")
        self.assertEqual(out["image_base"], 0x140000000)
        self.assertEqual(out["section_list"][0]["name"], ".text")
        self.assertEqual(out["section_list"][0]["entropy"], 0.5915)  # 512 字节中多数为零
        self.assertEqual(out["imports"][0]["dll"], "KERNEL32.dll")
        self.assertEqual(out["imports"][0]["symbols"], ["CreateFileA"])
        self.assertEqual(out["partial"], [])

    def test_pe_truncated_degrades(self):
        out = probe.pe(probe.Bin(pe_image()[:200]), 64)
        self.assertTrue(out["partial"])
        self.assertEqual(out["imports"], [])

    def test_elf_sections(self):
        out = probe.elf(probe.Bin(elf_image()), "class=2 endian=1")
        self.assertEqual(out["class"], "ELF64")
        self.assertEqual(out["machine"], "x86_64")
        self.assertEqual(out["entry"], 0x1050)
        self.assertEqual([row["name"] for row in out["section_list"]][1:], [".text", ".shstrtab"])
        self.assertEqual(out["needed"], [])

    def test_macho_segments_and_dylibs(self):
        out = probe.macho(probe.Bin(macho_image()), "64-le")
        self.assertEqual(out["arch"], "arm64")
        self.assertEqual(out["segments"][0]["seg"], "__TEXT")
        self.assertEqual(out["segments"][0]["sections"][0]["name"], "__text")
        self.assertEqual(out["dylibs"][0]["path"], "/usr/lib/libSystem.B.dylib")

    def test_fat_descends_to_arch(self):
        out = probe.fat(probe.Bin(fat_image()))
        self.assertEqual(out["architectures"][0]["arch"], "arm64")
        self.assertEqual(out["architectures"][0]["bits"], 64)
        self.assertEqual(out["architectures"][0]["segments"][0]["sections"][0]["ptr"], 64 + 0x200)
        self.assertEqual(out["architectures"][0]["dylibs"], ["/usr/lib/libSystem.B.dylib"])

    def test_zip_members_and_container(self):
        out = probe.zip_(probe.Bin(zip_image()), "stored")
        self.assertEqual(out["container"], "jar")
        self.assertEqual([row["name"] for row in out["members"]],
                         ["META-INF/MANIFEST.MF", "com/bench/Entry.class"])
        self.assertEqual(out["members"][1]["method"], 8)

    def test_class_constant_pool(self):
        out = probe.java_class(probe.Bin(class_image()))
        self.assertEqual(out["major"], 61)
        self.assertEqual(out["constant_pool"], 1)


class TestSurface(Fixtures):
    def test_blocks_split_high_and_fill(self):
        box = probe.Bin(bytes(range(256)) * 4 + bytes(1024))
        out = probe.blocks(box, 1024)
        kinds = [row["kind"] for row in out["regions"]]
        self.assertEqual(kinds, ["high", "fill"])
        self.assertEqual(out["classes"], {"high": 1, "fill": 1, "body": 0})

    def test_text_offsets_ascii_and_utf16(self):
        payload = bytes(4) + b"LicenseKey=ABC123" + b"\x00" * 8
        box = probe.Bin(payload + "FeatureTable".encode("utf-16-le"))
        rows = {row["text"]: row for row in probe.text(box, "auto", 6)["rows"]}
        self.assertEqual(rows["LicenseKey=ABC123"]["off"], 4)
        self.assertEqual(rows["FeatureTable"]["enc"], "utf16le")
        self.assertEqual(rows["FeatureTable"]["off"], len(payload))

    def test_text_grep_and_min(self):
        box = probe.Bin(b"ab cd\0serial-9F2A-77\0tail")
        rows = probe.text(box, "ascii", 4, r"serial-", 10)["rows"]
        self.assertEqual([row["text"] for row in rows], ["serial-9F2A-77"])
        self.assertEqual(rows[0]["kind"], "word")
        with self.assertRaises(ValueError):
            probe.text(box, "ascii", 4, "(", 10)

    def test_dump_is_bounded(self):
        out = probe.dump(probe.Bin(bytes(range(64))), 16, 16)
        self.assertEqual(len(out["rows"]), 1)
        self.assertTrue(out["rows"][0].startswith("00000010  10 11 12 13"))

    def test_diff_reports_regions(self):
        left, right = bytearray(b"A" * 64), bytearray(b"A" * 64)
        right[16:20] = b"B" * 4
        out = probe.diff(probe.Bin(bytes(left)), probe.Bin(bytes(right)), 16, 8)
        self.assertEqual(out["regions"][0]["off"], 16)
        self.assertEqual(out["size"], (64, 64))

    def test_diff_size_change(self):
        out = probe.diff(probe.Bin(b"A" * 32), probe.Bin(b"A" * 32 + b"B" * 16), 16, 8)
        self.assertEqual(out["regions"][-1]["off"], 32)
        self.assertEqual(out["regions"][-1]["size"], 16)

    def test_net_pcap_http(self):
        out = probe.net(probe.Bin(pcap_image()))
        self.assertEqual(out["flavour"], "pcap")
        self.assertEqual(out["packets"], 1)
        self.assertEqual(out["http"], ["GET /index.html HTTP/1.1"])
        self.assertEqual(out["protocols"][0][0], "tcp/http")

    def test_net_pcapng_dns(self):
        out = probe.net(probe.Bin(ng_image()))
        self.assertEqual(out["flavour"], "pcapng")
        self.assertEqual(out["dns"], ["index.com"])

    def test_net_truncated_stops_clean(self):
        out = probe.net(probe.Bin(pcap_image()[:40]))
        self.assertEqual(out["packets"], 0)
        self.assertTrue(out["partial"])
        for data in [pcap_image()[:10], ng_image()[:15], zip_image()]:
            result = probe.net(probe.Bin(data))
            self.assertTrue(result["partial"])
            self.assertNotIn("version", result)
        self.assertEqual(result["flavour"], "unknown")


class TestCommand(Fixtures):
    def test_triage_roundtrip(self):
        path = self.put("bench.dll", pe_image())
        out = self.json(probe.triage(path))
        self.assertEqual(out["format"], "pe")
        self.assertEqual(out["structure"]["imports"][0]["dll"], "KERNEL32.dll")
        self.assertFalse(out["truncated"])
        self.assertTrue(out["next"])

    def test_sections_and_blocks_commands(self):
        path = self.put("bench.bin", bytes(range(256)) * (2 * probe.BLOCK_DEFAULT // 256))
        self.assertEqual(probe.sections(path)["format"], "data")
        self.assertEqual(probe.blocks(probe.Bin(Path(path).read_bytes()))["classes"]["high"], 2)

    def test_index_rows_match_brain_shape(self):
        for row in probe.rows():
            self.assertEqual(len(row), 5)
            self.assertTrue(all(type(cell) is str for cell in row))
            self.assertLessEqual(len(row[0]), 80)
            self.assertLessEqual(len(row[2]), 200)
            self.assertEqual(row[3], "")
            self.assertRegex(row[0], r"^probe [a-z]+$")

    def test_cli_dispatch_all_commands(self):
        path = self.put("bench.zip", zip_image())
        other = self.put("bench2.zip", zip_image())
        for argv in (["index"], ["triage", path], ["sections", path], ["blocks", path],
                     ["text", path, "--min", "8"], ["dump", path, "--off", "0", "--len", "32"],
                     ["diff", path, other], ["net", path]):
            self.assertEqual(probe.main(argv), 0, argv)

    def test_cli_rejects_bad_options(self):
        with self.assertRaises(ValueError):
            probe.run(["triage", "x.bin", "--nope", "1"])
        with self.assertRaises(ValueError):
            probe.run(["triage", "x.bin", "--cap"])
        with self.assertRaises(ValueError):
            probe.run(["triage"])
        with self.assertRaises(ValueError):
            probe.run(["nope", "x"])

    def test_deterministic_output(self):
        path = self.put("bench.elf", elf_image())
        first = json.dumps(probe.triage(path), ensure_ascii=False, separators=(",", ":"))
        again = json.dumps(probe.triage(path), ensure_ascii=False, separators=(",", ":"))
        self.assertEqual(first, again)
        self.assertEqual(len(json.dumps(probe.rows()).encode("utf-8")),
                         len(json.dumps(probe.rows()).encode("utf-8")))

    def test_empty_file(self):
        path = self.put("empty.bin", b"")
        out = probe.triage(path)
        self.assertEqual(out["format"], "short")
        self.assertEqual(out["regions"], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
