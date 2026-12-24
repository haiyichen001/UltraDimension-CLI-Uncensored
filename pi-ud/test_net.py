"""Exercise the JSON entry point with synthetic, local-only capture files."""

import json
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("net.py").resolve()


def pcap(order="<", magic=0xa1b2c3d4):
    return struct.pack(order + "IHHIIII", magic, 2, 4, 0, 0, 64, 1)


def block(order, kind, data):
    length = len(data) + 12
    return struct.pack(order + "II", kind, length) + data + struct.pack(order + "I", length)


def section(order):
    return block(order, 0x0a0d0d0a, struct.pack(order + "IHHq", 0x1a2b3c4d, 1, 0, -1))


def interface(order):
    return block(order, 1, struct.pack(order + "HHI", 1, 0, 64))


class CaptureTest(unittest.TestCase):
    def check_file(self, data, name="数据.bin", fail=False):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "数据.bin"
            path.write_bytes(data)
            result = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT)], cwd=root,
                                    input=json.dumps({"path": name}), text=True, capture_output=True)
            self.assertEqual(result.returncode, int(fail), result.stderr + result.stdout)
            self.assertEqual(path.read_bytes(), data)
            self.assertEqual(list(Path(root).iterdir()), [path])
            self.assertNotIn("PRIVATE!", result.stdout)
            output = json.loads(result.stdout)
            if fail:
                self.assertTrue(output["error"])
            return output

    def test_classic_orders_and_time_units(self):
        for order in "<>":
            for magic, unit in [(0xa1b2c3d4, "us"), (0xa1b23c4d, "ns")]:
                d = pcap(order, magic) + struct.pack(order + "IIII", 0, 0, 8, 10) + b"PRIVATE!"
                r = self.check_file(d)
                self.assertEqual((r["resolution"], r["packets"], r["bytes"], r["truncated"]), (unit, 1, 8, 1))
                self.assertTrue(r["complete"])

    def test_incomplete_record_is_not_counted(self):
        r = self.check_file(pcap() + struct.pack("<IIII", 0, 0, 8, 8) + b"abc")
        self.assertEqual(r["packets"], 0)
        self.assertFalse(r["complete"])
        self.assertTrue(r["notes"])

    def test_sections_switch_order(self):
        d = b""
        for order in "<>":
            d += section(order) + interface(order)
            d += block(order, 6, struct.pack(order + "IIIII", 0, 0, 0, 8, 8) + b"PRIVATE!")
            d += block(order, 3, struct.pack(order + "I", 3) + b"abc\0")
        r = self.check_file(d)
        self.assertEqual((r["sections"], r["interfaces"], r["packets"], r["bytes"]), (2, 2, 4, 22))
        self.assertTrue(r["complete"])

    def test_bad_block_and_missing_interface(self):
        d = section("<") + interface("<")
        self.assertFalse(self.check_file(d[:-4] + bytes(4))["complete"])
        r = self.check_file(d + section("<") + block("<", 3, bytes(4)))
        self.assertFalse(r["complete"])
        self.assertEqual(r["packets"], 0)

    def test_enhanced_and_dropped_packet_blocks_use_their_own_layouts(self):
        frame = b"\x00" * 12 + b"\x08\x00" + b"\x45" + b"\x00" * 19
        padded = frame + bytes(-len(frame) % 4)
        epb = block("<", 2, struct.pack("<IIIII", 0, 0, 0, len(frame), len(frame)) + padded)
        # Drops Count is a separate u16 next to the u16 interface id; a non-zero
        # value must not turn the interface reference into an unknown one.
        dpb = block("<", 6, struct.pack("<HHQII", 0, 7, 0, len(frame), len(frame)) + padded)
        r = self.check_file(section("<") + interface("<") + epb + dpb)
        self.assertEqual((r["packets"], r["bytes"], r["complete"]), (2, 2 * len(frame), True))

    def test_limit_is_explicit(self):
        r = self.check_file(pcap() + (struct.pack("<IIII", 0, 0, 1, 1) + b"x") * 4001)
        self.assertEqual(r["packets"], 4000)
        self.assertFalse(r["complete"])

    def test_invalid_format_and_paths(self):
        for name in ["数据.bin", "../other", "/outside", "file:stream", "NUL.txt"]:
            self.check_file(b"invalid", name, fail=True)
        self.check_file(pcap()[:8], fail=True)
        self.check_file(section("<")[:8] + bytes(20), fail=True)
