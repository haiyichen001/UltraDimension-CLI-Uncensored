import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeFile } from "../probe.ts";
import { analyze } from "../reprobe.ts";
import { identify } from "../patch-format.ts";

const dir = mkdtempSync(join(tmpdir(), "re-probe-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sample = (name: string, b: Uint8Array) => {
  const p = join(dir, name);
  writeFileSync(p, b);
  return p;
};

const elf64 = () => {
  const b = Buffer.alloc(128);
  b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);
  b.writeUInt16LE(3, 0x10);
  b.writeUInt16LE(0x3e, 0x12);
  b.writeBigUInt64LE(0x401000n, 0x18);
  b.writeUInt16LE(5, 0x38);
  b.writeUInt16LE(29, 0x3c);
  return b;
};

test("ELF64 小端头部字段实测", () => {
  const r = probeFile(sample("a.elf", elf64()));
  assert.match(r.text, /格式：ELF64/);
  assert.match(r.text, /字节序 小端/);
  assert.match(r.text, /x86-64/);
  assert.match(r.text, /入口 0x401000/);
  assert.match(r.text, /节表项 29/);
  assert.match(r.text, /未验证：符号表/);
});

test("PE x64 定位 e_lfanew 并读节数", () => {
  const b = Buffer.alloc(0x100 + 64);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.set([0x50, 0x45, 0, 0], 0x80);
  b.writeUInt16LE(0x8664, 0x84);
  b.writeUInt16LE(2, 0x86);
  b.writeUInt16LE(0x20b, 0x80 + 24);
  const r = probeFile(sample("b.exe", b));
  assert.match(r.text, /格式：PE/);
  assert.match(r.text, /x86-64/);
  assert.match(r.text, /节数 2/);
  assert.match(r.text, /PE32\+/);
});

test("Mach-O64 小端 arm64", () => {
  const b = Buffer.alloc(64);
  b.set([0xcf, 0xfa, 0xed, 0xfe]);
  b.writeUInt32LE(0x0100000c, 4);
  b.writeUInt32LE(2, 12);
  b.writeUInt32LE(10, 16);
  const r = probeFile(sample("c.macho", b));
  assert.match(r.text, /Mach-O64小端/);
  assert.match(r.text, /arm64/);
  assert.match(r.text, /命令数 10/);
});

test("CAFEBABE 分流：Java class 与 Mach-O 通用二进制", () => {
  const cls = Buffer.alloc(64);
  cls.set([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52]);
  assert.match(probeFile(sample("d.class", cls)).text, /Java class[\s\S]*major 52/);
  const fat = Buffer.alloc(64);
  fat.set([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 1]);
  fat.writeUInt32BE(0x01000007, 8);
  fat.writeUInt32BE(0x4000, 16);
  assert.match(probeFile(sample("e.fat", fat)).text, /Mach-O通用二进制[\s\S]*x86-64\)@0x4000/);
  const amb = Buffer.alloc(64);
  amb.set([0xca, 0xfe, 0xba, 0xbe, 0, 0, 1, 0x90]);
  assert.match(probeFile(sample("f.amb", amb)).text, /歧义头/);
});

test("ZIP 首条目与容器歧义提示", () => {
  const b = Buffer.alloc(64);
  b.set([0x50, 0x4b, 0x03, 0x04]);
  b.writeUInt16LE(4, 26);
  b.write("ABCD", 30, "latin1");
  const t = probeFile(sample("g.zip", b)).text;
  assert.match(t, /格式：ZIP[\s\S]*首条目 ABCD/);
  assert.match(t, /APK\/JAR\/DocX（推断）|需条目内容确认/);
});

test("DEX 与压缩魔数", () => {
  const dex = Buffer.concat([Buffer.from("dex\n035\0", "latin1"), Buffer.alloc(60)]);
  assert.match(probeFile(sample("h.dex", dex)).text, /DEX[\s\S]*版本 035/);
  for (const [name, bytes, label] of [
    ["i.gz", [0x1f, 0x8b], "gzip"],
    ["j.zst", [0x28, 0xb5, 0x2f, 0xfd], "zstd"],
    ["k.xz", [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], "xz"],
  ] as const)
    assert.match(probeFile(sample(name, Buffer.concat([Buffer.from(bytes), Buffer.alloc(60)]))).text, new RegExp(`格式：${label}`));
});

test("全零块熵为 0，随机块触发高熵推断", () => {
  const zeros = probeFile(sample("l.zero", Buffer.alloc(4096)));
  assert.match(zeros.text, /总体 0，高熵块 0/);
  assert.match(zeros.text, /疑似填充\/明文\/未压缩/);
  let seed = 12345;
  const rnd = Buffer.alloc(64 * 1024);
  for (let i = 0; i < rnd.length; i++) {
    let z = (seed = (seed + 0x9e3779b9) >>> 0);
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    rnd[i] = (z ^ (z >>> 14)) & 0xff;
  }
  const t = probeFile(sample("m.rnd", rnd)).text;
  assert.match(t, /疑似压缩\/加密\/加壳区（推断，非结论）/);
  assert.match(t, /阈值 HIGH=7\.6=0\.95×8/);
});

test("纯文本给出格式未识别与字符串偏移", () => {
  const t = probeFile(sample("n.txt", Buffer.from("hello reversible world, plain observation 0123456789"))).text;
  assert.match(t, /格式：未识别/);
  assert.match(t, /hello reversible world, plain observation 0123456789@0x0/);
});

test("截断样本与缺失文件如实报告", () => {
  assert.match(probeFile(sample("o.cut", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]))).text, /截断：头部不完整/);
  assert.match(probeFile(join(dir, "missing.bin")).text, /文件不存在/);
});

test("输出封顶且两次运行逐字一致", () => {
  const p = sample("p.elf", elf64());
  const a = probeFile(p), c = probeFile(p);
  assert.equal(a.text, c.text);
  assert.ok(a.text.length <= 5000 + 32);
  assert.equal(a.format, "ELF64");
});

test("抓包文件的格式和端序在默认、详细和副本检查中一致", () => {
  for (const [magic, format, le] of [
    ["d4c3b2a1", "pcap", true], ["a1b2c3d4", "pcap", false],
    ["4d3cb2a1", "pcap", true], ["a1b23c4d", "pcap", false],
    ["0a0d0d0a1c0000004d3c2b1a", "pcapng", true], ["0a0d0d0a0000001c1a2b3c4d", "pcapng", false],
  ] as const) {
    const buf = Buffer.alloc(28);
    buf.write(magic, "hex");
    const path = sample(magic + ".bin", buf);
    assert.equal(probeFile(path).format, format);
    const detail = analyze(buf, path);
    assert.equal(detail.format, format);
    assert.equal(detail.endian, le ? "little" : "big");
    assert.equal(identify(buf).kind, format);
    assert.equal(identify(buf).le, le);
  }
});
