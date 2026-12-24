# -*- coding: utf-8 -*-
"""re-triage 的确定性回归检查：格式识别、字段解析、熵、签名与降级路径。

运行： python -m unittest test_re_triage   或   python test_re_triage
"""
import importlib.util
import json
import os
import random
import struct
import tempfile
import unittest
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("re_triage", os.path.join(HERE, "re-triage.py"))
rt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rt)
_spec_rs = importlib.util.spec_from_file_location("re_sample", os.path.join(HERE, "re-sample.py"))
rs = importlib.util.module_from_spec(_spec_rs)
_spec_rs.loader.exec_module(rs)


def setUpModule():
    global TMP
    samples = tempfile.TemporaryDirectory(prefix="re-triage-test-")
    unittest.addModuleCleanup(samples.cleanup)
    TMP = samples.name


def write(name, data):
    path = os.path.join(TMP, name)
    with open(path, "wb") as f:
        f.write(data)
    return path


def elf64(machine=0x3E, endian=1, etype=2, phnum=4, shnum=5):
    b = bytearray(b"\x7fELF\x02" + bytes([endian]) + b"\x01" + b"\x00" * 9)
    le = endian == 1
    pk = "<" if le else ">"
    b += struct.pack(pk + "HHI", etype, machine, 1)
    b += struct.pack(pk + "QQQ", 0x401000, 64, 0) + struct.pack(pk + "I", 0)
    b += struct.pack(pk + "HHHHHH", 64, 56, phnum, 64, shnum, 6) + b"\x00" * 64
    return bytes(b)


def elf32(machine=0x08, endian=2, etype=2):
    b = bytearray(b"\x7fELF\x01" + bytes([endian]) + b"\x01" + b"\x00" * 9)
    pk = "<" if endian == 1 else ">"
    b += struct.pack(pk + "HHI", etype, machine, 1)
    b += struct.pack(pk + "III", 0x10000, 52, 0) + struct.pack(pk + "I", 0)
    b += struct.pack(pk + "HHHHHH", 52, 32, 3, 40, 4, 3) + b"\x00" * 40
    return bytes(b)


def pe(machine=0x8664, magic=0x20b, sections=2, nlfa=0x80):
    b = bytearray(nlfa)
    b[0:2] = b"MZ"
    b[0x3C:0x40] = struct.pack("<I", nlfa)
    b += b"PE\x00\x00" + struct.pack("<HHIIIHH", machine, sections, 0x65000000, 0, 0, 224, 0x0022)
    opt = bytearray(224)
    opt[0:2] = struct.pack("<H", magic)
    opt[70:72] = struct.pack("<H", 0x0160)
    return bytes(b + opt)


def macho(magic=0xFEEDFACF, cputype=0x0100000C, filetype=2, ncmds=3, endian="little"):
    pk = "<" if endian == "little" else ">"
    return struct.pack(pk + "IIIII", magic, cputype, 3, filetype, ncmds) + b"\x00" * 20


def apk():
    import zipfile
    import io
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("AndroidManifest.xml", "<manifest/>")
        zf.writestr("classes.dex", "dex\n035\x00")
        zf.writestr("res/layout.xml", "<x/>")
    return z.getvalue()


class TestFormats(unittest.TestCase):
    def test_elf64_x86_64(self):
        r = rt.analyze(write("e64", elf64()))
        self.assertEqual(r["container"], "ELF")
        self.assertEqual(r["fields"]["class"], "ELF64")
        self.assertEqual(r["fields"]["arch"], "x86-64")
        self.assertEqual(r["fields"]["endian"], "little")
        self.assertEqual(r["fields"]["type"], "EXEC")
        self.assertEqual(r["fields"]["phnum"], 4)
        self.assertEqual(r["fields"]["shnum"], 5)

    def test_elf32_mips_big_endian(self):
        r = rt.analyze(write("e32", elf32(machine=0x08, endian=2)))
        self.assertEqual(r["fields"]["class"], "ELF32")
        self.assertEqual(r["fields"]["arch"], "MIPS")
        self.assertEqual(r["fields"]["endian"], "big")

    def test_pe_x64(self):
        r = rt.analyze(write("x.exe", pe()))
        self.assertEqual(r["container"], "PE/DOS")
        self.assertEqual(r["fields"]["arch"], "x86-64")  # canonical：内核 pe.machines.34404
        self.assertEqual(r["fields"]["bits"], "PE32+")
        self.assertEqual(r["fields"]["sections"], 2)

    def test_pe_x86(self):
        r = rt.analyze(write("x86.exe", pe(machine=0x14C, magic=0x10B)))
        self.assertEqual(r["fields"]["arch"], "x86")
        self.assertEqual(r["fields"]["bits"], "PE32")

    def test_macho64(self):
        r = rt.analyze(write("m64", macho()))
        self.assertEqual(r["container"], "Mach-O/Fat")
        self.assertEqual(r["fields"]["bits"], "Mach-O64")
        self.assertEqual(r["fields"]["arch"], "ARM64")  # 修正：0x0100000c=ARM64（旧表错标 x86-64）
        self.assertEqual(r["fields"]["filetype"], "EXECUTE")

    def test_macho32_big_endian_ppc(self):
        r = rt.analyze(write("m32be", macho(magic=0xFEEDFACE, cputype=18, filetype=6, endian="big")))
        self.assertEqual(r["fields"]["bits"], "Mach-O32")
        self.assertEqual(r["fields"]["endian"], "big")
        self.assertEqual(r["fields"]["arch"], "PowerPC")  # 修正：Mach-O cputype 18=PowerPC（旧表错标 SPARC）

    def test_apk_zip(self):
        r = rt.analyze(write("a.apk", apk()))
        self.assertEqual(r["container"], "ZIP")
        self.assertEqual(r["fields"]["kind"], "APK")
        self.assertEqual(r["fields"]["entries"], 3)

    def test_dex(self):
        r = rt.analyze(write("c.dex", b"dex\n035\x00" + b"\x00" * 100))
        self.assertEqual(r["container"], "DEX")
        self.assertEqual(r["fields"]["version"], "035")


class TestSignals(unittest.TestCase):
    def test_random_high_entropy(self):
        rnd = bytes(random.getrandbits(8) for _ in range(8192))
        r = rt.analyze(write("r.bin", rnd))
        self.assertEqual(r["container"], "raw/unknown")
        self.assertGreaterEqual(r["entropy"]["whole"], 7.7)

    def test_zeros_low_entropy(self):
        r = rt.analyze(write("z.bin", b"\x00" * 8192))
        self.assertEqual(r["entropy"]["whole"], 0.0)

    def test_entropy_ordering(self):
        zeros = rt.analyze(write("o1", b"\x00" * 4096))["entropy"]["whole"]
        text = rt.analyze(write("o2", (b"hello world " * 400)))["entropy"]["whole"]
        rnd = rt.analyze(write("o3", bytes(random.getrandbits(8) for _ in range(4096))))["entropy"]["whole"]
        self.assertLess(zeros, text)
        self.assertLess(text, rnd)

    def test_packer_signature(self):
        r = rt.analyze(write("p.bin", b"UPX!" + b"\x00" * 200 + b"UPX0" + b"\x78\x9c" * 50))
        names = [s["name"] for s in r["signatures"]["packer"]]
        self.assertIn("UPX", names)
        comp = [s["name"] for s in r["signatures"]["compression"]]
        self.assertIn("zlib", comp)

    def test_strings_extraction(self):
        payload = b"\x00\x01" + b"ReadableToken123" + b"\x00\x02" + b"ab" + b"\x00"
        r = rt.analyze(write("s.bin", payload), min_strlen=4)
        texts = [s["text"] for s in r["strings"]]
        self.assertIn("ReadableToken123", texts)
        self.assertNotIn("ab", texts)  # 短于 min_strlen 被过滤


class TestDegradation(unittest.TestCase):
    def test_truncated_elf_no_crash(self):
        r = rt.analyze(write("t.elf", elf64()[:20]))
        self.assertEqual(r["container"], "ELF")
        self.assertTrue(any("截断" in w or "不完整" in w for w in r["warnings"]))

    def test_empty_file(self):
        r = rt.analyze(write("empty", b""))
        self.assertIn("空文件", r["warnings"])
        self.assertEqual(r["hash"], {})

    def test_max_bytes_truncation(self):
        r = rt.analyze(write("big", elf64() + b"\x00" * 100000), max_bytes=64)
        self.assertTrue(r["truncated"])
        self.assertEqual(r["observed_bytes"], 64)
        self.assertIn("note", r["hash"])

    def test_determinism(self):
        p = write("d.bin", elf64())
        a, b = rt.analyze(p), rt.analyze(p)
        self.assertEqual(a["hash"]["sha256"], b["hash"]["sha256"])
        self.assertEqual(json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True))


class TestCli(unittest.TestCase):
    def test_json_shape(self):
        p = write("c.json", elf64())
        code = rt.main([p, "--json", "--no-strings"])
        self.assertEqual(code, 0)

    def test_missing_file_returns_2(self):
        self.assertEqual(rt.main([os.path.join(TMP, "nope.bin")]), 2)


class TestSampleMachO(unittest.TestCase):
    def test_detect_and_endianness_of_all_four_mach_o_magics(self):
        cases = [
            (b"\xcf\xfa\xed\xfe", "<", 64, "小端", "arm64"),
            (b"\xce\xfa\xed\xfe", "<", 32, "小端", "arm"),
            (b"\xfe\xed\xfa\xce", ">", 32, "大端", "arm"),
            (b"\xfe\xed\xfa\xcf", ">", 64, "大端", "arm64"),
        ]
        for magic, order, bits, endian, arch in cases:
            with self.subTest(magic=magic.hex()):
                cputype = 0x0100000C if bits == 64 else 12
                head = magic + struct.pack(order + "IIIIII", cputype, 0, 2, 0, 0, 0) + b"\x00" * 32
                kind, facts = rs.detect(head)
                self.assertEqual(kind, "macho")
                self.assertEqual((facts["bits"], facts["endian"]), (bits, endian))
                self.assertEqual(facts["arch"], arch)
                self.assertEqual(facts["objtype"], "EXECUTE")


if __name__ == "__main__":
    unittest.main(verbosity=2)
