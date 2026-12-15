"""Deterministic binary samples for re_triage tests. Standard library only.

Every writer lays bytes out from the published format tables so the triage
worker is checked against an independent implementation of the same spec.
"""

import marshal
import struct
import sys
import zlib
from pathlib import Path

CODE = bytes(range(256)) * 4


def elf(wide=True, endian="<", machine=62, etype=3, sym=True, libs=("libc.so.6", "libm.so.6"),
        code=None, note=""):
    """ELF32/64 with program headers, sections, symbols and DT_NEEDED entries."""
    e = endian
    n = 8 if wide else 4
    ni = {2: "H", 4: "I", 8: "Q"}
    code = CODE if code is None else code
    names = [""] + ([".text", ".interp", ".dynamic", ".dynsym", ".dynstr", ".symtab", ".strtab",
                     ".shstrtab"] if sym else [".text", ".interp", ".shstrtab"])
    shstrtab = b"\0" + b"\0".join(x.encode() for x in names[1:]) + b"\0"

    def shn(item):
        return shstrtab.index(b"\0" + item.encode() + b"\0") + 1

    dynstr = b"\0" + b"\0".join(x.encode() for x in libs) + b"\0"
    strtab = b"\0main\0_start\0init\0"

    def dsn(item):
        return dynstr.index(b"\0" + item.encode() + b"\0") + 1

    hdr = 64 if wide else 52
    phent = 56 if wide else 32
    shent = 64 if wide else 40
    body = hdr + phent * 2
    text_at = body
    interp_at = text_at + len(code)
    dyn_at = interp_at + 16
    syms_at = dyn_at + (64 if sym else 0)
    dstr_at = syms_at + (4 * 24 if sym else 0)
    str_at = dstr_at + (len(dynstr) if sym else 0)
    shstr_at = str_at + (len(strtab) if sym else 0)
    tail = shstr_at + len(shstrtab)
    out = bytearray(b"\0" * tail)
    out[0:16] = (b"\x7fELF" + bytes([2 if wide else 1, 2 if e == ">" else 1, 1, 0]) + b"\0" * 8)
    def put(off, size, value):
        out[off:off + size] = struct.pack(e + ni[size], value)
    put(16, 2, etype)
    put(18, 2, machine)
    put(20, 4, 1)
    put(24, n, 0x1000)
    put(32 if wide else 28, n, hdr)
    put(40 if wide else 32, n, shstr_at + len(shstrtab))
    put(48 if wide else 36, 4, 0)
    put(52 if wide else 40, 2, hdr)
    put(54 if wide else 42, 2, phent)
    put(56 if wide else 44, 2, 2)
    put(58 if wide else 46, 2, shent)
    put(60 if wide else 48, 2, len(names))
    put(62 if wide else 50, 2, names.index(".shstrtab"))
    out[text_at:text_at + len(code)] = code
    out[interp_at:interp_at + 13] = b"/lib64/ld.so\0"
    if sym:
        out[dyn_at:dyn_at + 8 * n] = (struct.pack(e + ("QQ" if wide else "II"), 1, dsn(libs[0]))
                                   + struct.pack(e + ("QQ" if wide else "II"), 1, dsn(libs[1]))
                                   + struct.pack(e + ("QQ" if wide else "II"), 14, dsn(libs[0]))
                                   + struct.pack(e + ("QQ" if wide else "II"), 0, 0))
        entries = [(b"", 0, 0), (b"main", 0x12, 8), (b"_start", 0x12, 16), (b"init", 0x20, 4)]
        blob = b""
        for name, info, value in entries:
            ref = strtab.index(b"\0" + name + b"\0") + 1 if name else 0
            blob += (struct.pack(e + "IBBHQQ", ref, info, 0, 1, 0x1000 + value, 4) if wide
                     else struct.pack(e + "III" + "BB" + "H", ref, 0x1000 + value, 4, info, 0, 1))
        out[syms_at:syms_at + len(blob)] = blob
        out[dstr_at:dstr_at + len(dynstr)] = dynstr
        out[str_at:str_at + len(strtab)] = strtab
    out[shstr_at:tail] = shstrtab
    rows = [(shn(".text"), 1, 6, 0x1000, text_at, len(code), 0, 0),
            (shn(".interp"), 1, 2, 0x2000, interp_at, 13, 0, 0)]
    if sym:
        rows += [(shn(".dynamic"), 6, 3, 0, dyn_at, 8 * n, names.index(".dynstr"), 0),
                 (shn(".dynsym"), 11, 0, 0, syms_at, len(blob), names.index(".strtab"), 1),
                 (shn(".dynstr"), 3, 0, 0, dstr_at, len(dynstr), 0, 0),
                 (shn(".symtab"), 2, 0, 0, syms_at, len(blob), names.index(".strtab"), 1),
                 (shn(".strtab"), 3, 0, 0, str_at, len(strtab), 0, 0)]
    rows.append((shn(".shstrtab"), 3, 0, 0, shstr_at, len(shstrtab), 0, 0))
    sh = bytes(shent)  # section 0 is reserved
    for item in rows:
        entsize = {2: 24 if wide else 16, 11: 24 if wide else 16, 6: 2 * n}.get(item[1], 0)
        sh += struct.pack(e + ("IIQQQQIIQQ" if wide else "10I"), *item, 1, entsize)
    whole = bytes(out) + sh
    if note:
        whole += note.encode()
    return whole


def macho(wide=True, endian="<", cpu=0x01000007, sub=3, segs=(("__TEXT", ".text", CODE),),
          syms=("_main", "_start"), libs=("/usr/lib/libSystem.B.dylib",), kext=False):
    """Mach-O with one segment, a symbol table and dylib load commands."""
    e = endian
    head = 32 if wide else 28
    address = 0x100000000 if wide else 0x1000
    sizes = "QQ" if wide else "II"
    sect_ent = 80 if wide else 68
    seg_size = (72 if wide else 56) + sect_ent * len(segs)
    strtab = b"\0" + b"\0".join(x.encode() for x in syms) + b"\0"
    dylibs = bytearray()
    for lib in libs:
        raw = lib.encode() + b"\0"
        raw += bytes(-len(raw) % 8)
        dylibs += struct.pack(e + "6I", 0xC, 24 + len(raw), 24, 0, 0, 0) + raw
    command_size = seg_size + 24 + len(dylibs) + 24 + 24
    body_at = head + command_size
    data = bytearray()
    sections = bytearray()
    for segment, sect, raw in segs:
        item = struct.pack(e + "16s16s" + sizes + "IIIII", sect.encode(), segment.encode(),
                           address + len(data), len(raw), body_at + len(data), 0, 0, 0, 0x80000400)
        sections += item.ljust(sect_ent, b"\0")
        data += raw
    commands = struct.pack(e + "II16s" + sizes * 2 + "IIII", 0x19 if wide else 1, seg_size,
                           segs[0][0].encode(), address, len(data), body_at, len(data), 7, 5, len(segs), 0)
    symbols = bytearray()
    for name in syms:
        ref = strtab.index(b"\0" + name.encode() + b"\0") + 1
        symbols += struct.pack(e + ("IBBHQ" if wide else "IBBHI"), ref, 0x0f, 1, 0, address)
    symoff = body_at + len(data)
    commands += sections + struct.pack(e + "6I", 2, 24, symoff, len(syms), symoff + len(symbols), len(strtab))
    commands += dylibs + struct.pack(e + "6I", 0x32, 24, 2, 0x000D0000, 0x000D0000, 0)
    commands += struct.pack(e + "IIQQ", 0x80000028, 24, body_at, 0)
    header = struct.pack(e + "7I", 0xFEEDFACF if wide else 0xFEEDFACE, cpu, sub, 11 if kext else 2,
                         4 + len(libs), len(commands), 0)
    return header.ljust(head, b"\0") + commands + data + symbols + strtab


def fat(parts, cpus=((0x01000007, 3), (0x0100000C, 0))):
    """Universal Mach-O container holding the given slices."""
    count = len(parts)
    head = 8 + 20 * count
    table, body = b"", b""
    offset = head
    for index, (cpu, sub) in enumerate(cpus):
        piece = parts[index] if isinstance(parts[index], bytes) else parts[index][0]
        body += bytes(-offset % 4096)
        offset = head + len(body)
        table += struct.pack(">IIIII", cpu, sub, offset, len(piece), 12)
        body += piece
        offset += len(piece)
    return b"\xca\xfe\xba\xbe" + struct.pack(">I", count) + table + body


def klass(name="Demo", methods=("run", "toString"), fields=("count",), version=(0, 65)):
    """Java class file with a constant pool that consumes two slots for Long."""
    utf = ["java/lang/Object", name, "run", "Code", "count", "I"] + list(methods) + list(fields)
    pool = b""
    index = 1
    slot = {}
    for item in utf:
        raw = item.encode()
        pool += b"\x01" + struct.pack(">H", len(raw)) + raw
        slot[item] = index
        index += 1
    for item in (name, "java/lang/Object"):
        pool += b"\x07" + struct.pack(">H", slot[item])
        slot["C" + item] = index
        index += 1
    pool += b"\x0c" + struct.pack(">HH", slot["run"], slot["Code"])
    slot["NT"] = index
    index += 1
    pool += b"\n" + struct.pack(">HH", slot["C" + name], slot["NT"])
    index += 1
    pool += b"\x05" + struct.pack(">q", 1 << 40)
    index += 2
    pool += b"\x03" + struct.pack(">i", 42)
    index += 1
    head = b"\xca\xfe\xba\xbe" + struct.pack(">HH", version[0], version[1]) + struct.pack(">H", index)
    body = struct.pack(">HHH", 0x21, slot["C" + name], slot["Cjava/lang/Object"]) + struct.pack(">H", 0)
    body += struct.pack(">HH", len(fields), len(methods))
    return head + pool + body + b"\0" * 8


def dex(classes=8, strings=64, endian=0x12345678):
    """DEX header with the sizes an unpacker reads before any method body."""
    out = bytearray(b"dex\n039\0" + b"\0" * 0x68)
    def put(off, value):
        out[off:off + 4] = struct.pack("<I", value)
    put(8, 0x70)
    put(12, endian)
    put(24, 0x70)
    put(28, strings)
    put(32, 0x70)
    put(36, classes)
    put(68, classes // 2)
    put(72, 0x70 + 32 * classes)
    put(32, 0x70 + 0x100)
    return bytes(out)


def wasm(exports=("main", "add")):
    """WebAssembly module with the sections a loader walks by LEB128 size."""
    def leb(value):
        out = b""
        while True:
            byte, value = value & 0x7F, value >> 7
            out += bytes([byte | (0x80 if value else 0)])
            if not value:
                return out
    def section(ident, payload):
        return bytes([ident]) + leb(len(payload)) + payload
    body = b"\x00asm" + struct.pack("<I", 1)
    body += section(1, b"\x01\x60\x00\x01\x7f")
    body += section(3, b"\x01\x00")
    body += section(7, leb(len(exports)) + b"".join(leb(len(n)) + n.encode() + b"\x00\x00" for n in exports))
    body += section(10, b"\x01\x04\x00\x41\x2a\x0b")
    return body


def container(payload=b"sample-payload", name="inner.txt", compress=True):
    """ZIP with one member, deflate or stored."""
    import io
    import zipfile
    sink = io.BytesIO()
    with zipfile.ZipFile(sink, "w", zipfile.ZIP_DEFLATED if compress else zipfile.ZIP_STORED) as box:
        box.writestr(name, payload)
        box.writestr("META-INF/MANIFEST.MF", "Manifest-Version: 1.0\n")
    return sink.getvalue()


def pyc(source="def f(x):\n    return x + 1\n"):
    """PEP 552 style pyc header plus a marshal code object."""
    from importlib.util import MAGIC_NUMBER
    code = compile(source, "sample.py", "exec")
    return (MAGIC_NUMBER + struct.pack("<III", 0, 1700000000, len(source))
            + marshal.dumps(code))


def packed(source=CODE):
    """High entropy block: what a packer or an embedded archive looks like."""
    return zlib.compress(source, 9)


def build(target):
    root = Path(target)
    root.mkdir(parents=True, exist_ok=True)
    files = {
        "app.elf64": elf(),
        "stripped.elf64": elf(sym=False),
        "mips.elf32": elf(wide=False, endian=">", machine=8, etype=2),
        "app.macho64": macho(),
        "app.macho32": macho(wide=False, cpu=7, sub=3, endian=">"),
        "multi.fat": fat([macho(), macho(cpu=0x0100000C, sub=0)]),
        "Demo.class": klass(),
        "classes.dex": dex(),
        "mod.wasm": wasm(),
        "app.zip": container(),
        "stored.zip": container(compress=False),
        "sample.pyc": pyc(),
        "blob.bin": b"\x55" * 64 + elf() + b"\xAA" * 64 + container(),
        "packed.bin": packed(),
    }
    for name, blob in files.items():
        (root / name).write_bytes(blob)
    return sorted(files)


if __name__ == "__main__":
    print("\n".join(build(sys.argv[1] if len(sys.argv) > 1 else ".")))
