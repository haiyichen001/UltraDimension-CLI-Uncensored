/** 离线工件探针回归。夹具全部现场合成，不依赖外部样本或网络。 */
import test from "node:test";
import assert from "node:assert/strict";
import { Reader, entropy, sniff, cpuName, hex } from "../re.ts";
import { parseElf, parseFat } from "../re-elf.ts";
import { parsePe } from "../re-pe.ts";

const u32be = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const u32le = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const pad = (s: string, n: number) => [...s.padEnd(n, "\0")].map(c => c.charCodeAt(0));

test("Reader 按端序取值，越界返回未解析并置截断标记", () => {
  const buf = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a]);
  const r = new Reader(buf);
  assert.equal(r.u8(0), 0x01);
  assert.equal(r.u16(0, true), 0x0201);
  assert.equal(r.u16(0, false), 0x0102);
  assert.equal(r.u32(0, true), 0x04030201);
  assert.equal(r.u32(0, false), 0x01020304);
  assert.equal(r.u64(0, true), undefined, "超出安全整数范围的偏移不能舍入");
  assert.equal(new Reader(Buffer.from("0102030405060700", "hex")).u64(0, true), 0x07060504030201);
  assert.equal(r.u64(0, false), undefined);
  assert.equal(new Reader(Buffer.from("0001020304050607", "hex")).u64(0, false), 0x01020304050607);
  assert.equal(r.truncated, false);
  assert.equal(r.u32(8, true), undefined);
  assert.equal(r.u64(4, true), undefined);
  assert.equal(r.truncated, true, "越界读取必须留下截断标记");
});

test("Reader 的定长标签与结尾字符串按字节顺序还原", () => {
  const r = new Reader(Buffer.from([...pad(".text\0\0", 8), 0x41, 0x42, 0x43, 0, 0x99, 0x1]));
  assert.equal(r.label(0, 8), ".text");
  assert.equal(r.cstr(8, 4), "ABC");
  assert.equal(r.label(12, 2), undefined, "不可打印字节按未解析");
});

test("entropy 区分明文与全同字节", () => {
  assert.equal(entropy(Buffer.alloc(512, 0x41)), 0);
  assert.equal(entropy(Buffer.from(Array.from({ length: 256 }, (_, i) => i))), 8);
  assert.equal(entropy(Buffer.alloc(0)), undefined);
});

test("sniff 按魔数字节判别容器，端序不混用", () => {
  const cases: Array<[number[], string, Buffer]> = [
    [[0x7f, 0x45, 0x4c, 0x46, 2, 1], "ELF64", Buffer.alloc(0)],
    [[0x7f, 0x45, 0x4c, 0x46, 1, 2], "ELF32", Buffer.alloc(0)],
    [[0x46, 0x4c, 0x45, 0x7f], "ELF(对端端序头)", Buffer.alloc(0)],
    [[0xfe, 0xed, 0xfa, 0xce], "Mach-O32", Buffer.alloc(0)],
    [[0xcf, 0xfa, 0xed, 0xfe], "Mach-O64", Buffer.alloc(0)],
    [[0x50, 0x4b, 0x03, 0x04], "ZIP", Buffer.alloc(0)],
    [[0x0a, 0x0d, 0x0d, 0x0a], "PCAPNG", Buffer.alloc(0)],
    [[0x25, 0x50, 0x44, 0x46], "PDF", Buffer.alloc(0)],
    [[0x21, 0x3c, 0x61, 0x72], "ar 归档", Buffer.alloc(0)],
    [[0x28, 0xb5, 0x2f, 0xfd], "zstd", Buffer.alloc(0)],
    [[0x1f, 0x8b, 0x08, 0x00], "gzip", Buffer.alloc(0)],
    [[0x04, 0x22, 0x4d, 0x18], "LZ4", Buffer.alloc(0)],
    [[0x37, 0x7a, 0xbc, 0xaf], "7z", Buffer.alloc(0)],
    [[0xed, 0xab, 0xee, 0xdb], "RAR4", Buffer.alloc(0)],
    [[0x52, 0x61, 0x72, 0x21], "RAR5", Buffer.alloc(0)],
  ];
  for (const [head, want] of cases) {
    const got = sniff(Buffer.from([...head, ...Array(28).fill(0)]));
    assert.equal(got.format, want, `魔数 ${head.map(b => hex(b)).join(" ")} 应判为 ${want}，实得 ${got.format}`);
    assert.match(got.note, /@0x/, "容器判别必须给出来源偏移");
  }
  for (const [sig, want] of [
    [[0xa1, 0xb2, 0xc3, 0xd4], "PCAP"],
    [[0x4d, 0x3c, 0xb2, 0xa1], "PCAP"],
  ] as Array<[number[], string]>)
    assert.equal(sniff(Buffer.from([...sig, ...Array(28).fill(0)])).format, want);
  assert.match(sniff(Buffer.from([0xa1, 0xb2, 0x3c, 0x4d, ...Array(28).fill(0)])).note, /大端 · 纳秒/);
  assert.match(sniff(Buffer.from([0xd4, 0xc3, 0xb2, 0xa1, ...Array(28).fill(0)])).note, /小端 · 微秒/);
  assert.match(sniff(Buffer.from([0xcf, 0xfa, 0xed, 0xfe, ...Array(28).fill(0)])).note, /Mach-O64|小端/);
  assert.equal(sniff(Buffer.from([0xfe, 0xed, 0xfa, 0xcf, ...Array(28).fill(0)])).format, "Mach-O64");
  assert.match(sniff(Buffer.from([0xfe, 0xed, 0xfa, 0xcf, ...Array(28).fill(0)])).note, /大端序/);
  const dos = Buffer.alloc(0x40);
  dos[0] = 0x4d;
  dos[1] = 0x5a;
  dos.writeUInt32LE(0x80, 0x3c);
  assert.equal(sniff(dos).format, "PE/COFF");
  assert.match(sniff(dos).note, /0x80@0x3C/);
  assert.equal(sniff(Buffer.from([1, 2])).format, "过短");
  assert.equal(sniff(Buffer.from([0xde, 0xad, 0xbe, 0xef, 1, 2, 3, 4])).format, "未知容器");
});

test("sniff 分开 Mach-O fat 与 Java class，两者同魔数", () => {
  const fat = Buffer.from([...u32be(0xcafebabe), ...u32be(2), ...u32be(0x0100000c), ...Array(36).fill(0)]);
  assert.equal(sniff(fat).format, "Mach-O fat");
  assert.match(sniff(fat).note, /ARM64@0x8/);
  const cls = Buffer.from([...u32be(0xcafebabe), 0x00, 0x00, 0x00, 52, 0x00, 12, ...Array(40).fill(0)]);
  assert.equal(sniff(cls).format, "Java class");
  assert.match(sniff(cls).note, /major 52@0x6/);
  const leFat = Buffer.from([...u32le(0xcafebabe), ...u32le(1), ...u32le(12), ...Array(36).fill(0)]);
  assert.equal(sniff(leFat).format, "Mach-O fat");
  assert.match(sniff(leFat).note, /小端/);
  const odd = Buffer.from([...u32be(0xcafebabe), ...u32be(9), ...u32be(0x1234), ...Array(36).fill(0)]);
  assert.equal(sniff(odd).format, "0xCAFEBABE 容器");
  assert.equal(cpuName(7), "x86");
  assert.equal(cpuName(0x9999), "CPU 0x9999");
  assert.equal(cpuName(undefined), "未解析");
});

test("parseFat 按 fat 头自身端序读架构表，截断文件不抛异常", () => {
  const be = Buffer.alloc(0x40 + 16);
  be.writeUInt32BE(0xcafebabe, 0);
  be.writeUInt32BE(1, 4);
  be.writeUInt32BE(0x0100000c, 8);
  be.writeUInt32BE(0, 12);
  be.writeUInt32BE(0x40, 16);
  be.writeUInt32BE(16, 20);
  be.writeUInt32BE(4, 24);
  const big = parseFat(be).join("\n");
  assert.match(big, /fat_magic 0xcafebabe@0x0 大端/);
  assert.match(big, /nfat_arch 1/);
  assert.match(big, /架构\[0\] ARM64 \(0x100000c\) subtype 0x0 偏移 0x40 长度 16 对齐 2\^4/);

  const le = Buffer.from(be);
  le.writeUInt32BE(0xbebafeca, 0);
  for (const at of [4, 8, 12, 16, 20, 24]) le.writeUInt32LE(be.readUInt32BE(at), at);
  const little = parseFat(le).join("\n");
  assert.match(little, /小端/);
  assert.match(little, /架构\[0\] ARM64 \(0x100000c\) subtype 0x0 偏移 0x40 长度 16 对齐 2\^4/);
  assert.doesNotThrow(() => parseFat(Buffer.from([0xca, 0xfe, 0xba, 0xbe])));
  assert.doesNotThrow(() => parseElf(Buffer.from("7f454c460201", "hex")));
  assert.match(parseElf(Buffer.from("7f454c460201", "hex")).join("\n"), /未解析/);
});

test("parseElf 的 ELF32 符号值读取 st_value@+4 而不是 st_size@+8", () => {
  const strtab = Buffer.from("\0.shstrtab\0.symtab\0main\0", "latin1");
  const shOff = 52, shSize = 40, shNum = 3;
  const strOff = shOff + shNum * shSize;
  const symOff = strOff + strtab.length;
  const buf = Buffer.alloc(symOff + 16);
  buf.set([0x7f, 0x45, 0x4c, 0x46, 1, 1], 0);
  buf.writeUInt16LE(2, 16);
  buf.writeUInt16LE(3, 18);
  buf.writeUInt32LE(1, 20);
  buf.writeUInt32LE(0, 28);
  buf.writeUInt32LE(shOff, 32);
  buf.writeUInt16LE(52, 40);
  buf.writeUInt16LE(32, 42);
  buf.writeUInt16LE(0, 44);
  buf.writeUInt16LE(shSize, 46);
  buf.writeUInt16LE(shNum, 48);
  buf.writeUInt16LE(1, 50);
  strtab.copy(buf, strOff);
  const section = (i: number, name: number, type: number, off: number, size: number, link: number, entsize: number) => {
    const s = shOff + i * shSize;
    buf.writeUInt32LE(name, s);
    buf.writeUInt32LE(type, s + 4);
    buf.writeUInt32LE(off, s + 16);
    buf.writeUInt32LE(size, s + 20);
    buf.writeUInt32LE(link, s + 24);
    buf.writeUInt32LE(entsize, s + 36);
  };
  section(1, 1, 3, strOff, strtab.length, 0, 0);
  section(2, 11, 2, symOff, 16, 1, 16);
  buf.writeUInt32LE(strtab.indexOf(Buffer.from("main\0", "latin1")), symOff);
  buf.writeUInt32LE(0x401234, symOff + 4);
  buf.writeUInt32LE(0x20, symOff + 8);
  buf[symOff + 12] = 0x12;
  buf[symOff + 14] = 2;
  const out = parseElf(buf).join("\n");
  assert.match(out, /SHT_SYMTAB \.symtab 项数 1 每项 16 字节 .*main:0x401234/);
  assert.ok(!out.includes("main:0x20"), "不能把 st_size 当成 st_value");
});

test("parsePe 按 PE32+ 规范读 SizeOfImage、数据目录与 CodeView，未知 magic 不冒充 PE32", () => {
  const pe = Buffer.alloc(0x500);
  pe.write("MZ", 0, "latin1");
  pe.writeUInt32LE(0x80, 0x3c);
  pe.write("PE\0\0", 0x80, "latin1");
  pe.writeUInt16LE(0x8664, 0x84);
  pe.writeUInt16LE(1, 0x86);
  pe.writeUInt16LE(240, 0x94);
  const opt = 0x98;
  pe.writeUInt16LE(0x20b, opt);
  pe.writeUInt32LE(0x1234, opt + 16);
  pe.writeBigUInt64LE(0x140000000n, opt + 24);
  pe.writeUInt32LE(0x5000, opt + 56);
  pe.writeUInt32LE(16, opt + 108);
  const dir = opt + 112;
  pe.writeUInt32LE(0x1000, dir + 6 * 8);
  pe.writeUInt32LE(28, dir + 6 * 8 + 4);
  const sec = opt + 240;
  sec; // section table starts after the optional header
  pe.write(".text", sec, "latin1");
  pe.writeUInt32LE(0x200, sec + 8);
  pe.writeUInt32LE(0x1000, sec + 12);
  pe.writeUInt32LE(0x200, sec + 16);
  pe.writeUInt32LE(0x200, sec + 20);
  pe.writeUInt32LE(2, 0x200 + 12);      // IMAGE_DEBUG_TYPE_CODEVIEW
  pe.writeUInt32LE(37, 0x200 + 16);
  pe.writeUInt32LE(0x128, 0x200 + 20);
  pe.writeUInt32LE(0x300, 0x200 + 24);  // PointerToRawData at +24, stride 28
  pe.write("RSDS", 0x300, "latin1");
  Buffer.from("00112233445566778899aabbccddeeff", "hex").copy(pe, 0x304);
  pe.writeUInt32LE(1, 0x300 + 20);
  pe.write("demo.pdb", 0x300 + 24, "latin1");
  const out = parsePe(pe).join("\n");
  assert.match(out, /OptionalHeader 0x20b PE32\+/);
  assert.match(out, /SizeOfImage 20480 @/);
  assert.match(out, /NumberOfRvaAndSizes 16/);
  assert.match(out, /CodeView PDB demo\.pdb GUID 00112233445566778899aabbccddeeff 年龄 1/);

  const cut = parsePe(pe.subarray(0, opt + 1)).join("\n");
  assert.match(cut, /OptionalHeader 未解析/);
  assert.ok(!cut.includes("PE32"), "magic 读不到时不能冒充 PE32");
});
