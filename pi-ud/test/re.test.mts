/** 离线工件探针回归。夹具全部现场合成，不依赖外部样本或网络。 */
import test from "node:test";
import assert from "node:assert/strict";
import { Reader, entropy, sniff, cpuName, hex } from "../re.ts";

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
