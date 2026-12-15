/** re_patch 回归：构造真实字节，用朴素参考实现交叉校验表驱动实现。 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adler32, applyOps, crc32, derive, identify, peChecksum, repair, verify, zipIndex } from "../patch-core.ts";
import { patchCompare, patchWrite } from "../patch-tool.ts";

// ------------------------------------------------------------ 朴素参考实现

function refCrc32(b: Buffer, from = 0, to = b.length) {
  let c = ~0;
  for (let i = from; i < to; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function refAdler(b: Buffer, from = 0, to = b.length) {
  let a = 1, h = 0;
  for (let i = from; i < to; i++) {
    a = (a + b[i]) % 65521;
    h = (h + a) % 65521;
  }
  return ((h << 16) | a) >>> 0;
}

function refPeSum(b: Buffer, skip: number) {
  let sum = 0;
  for (let i = 0; i + 1 < b.length; i += 2) {
    const w = i === skip || i === skip + 2 ? 0 : b.readUInt16LE(i);
    sum = (sum + w) & 0xffffffff;
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return ((sum & 0xffff) + (sum >>> 16) + b.length) >>> 0;
}

// ------------------------------------------------------------ 夹具

const put = (b: Buffer, p: number, v: number, n: 1 | 2 | 4 | 8, le = true) => {
  if (n === 1) b[p] = v;
  else if (n === 2) le ? b.writeUInt16LE(v, p) : b.writeUInt16BE(v, p);
  else if (n === 4) le ? b.writeUInt32LE(v, p) : b.writeUInt32BE(v, p);
  else b.writeBigUInt64LE(BigInt(v), p);
  return b;
};

function elf64(bad = false): Buffer {
  const b = Buffer.alloc(512);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]).copy(b, 0);
  put(b, 16, 3, 2);
  put(b, 18, 0x3e, 2);
  put(b, 24, 0x1000, 8);
  put(b, 32, 64, 8);
  put(b, 40, bad ? 0xfffff : 120, 8);
  put(b, 52, 64, 2);
  put(b, 54, 56, 2);
  put(b, 56, 1, 2);
  put(b, 58, 64, 2);
  put(b, 60, 2, 2);
  put(b, 62, 1, 2);
  put(b, 64, 1, 4);
  put(b, 68, 5, 4);
  return b;
}

function pe64(): Buffer {
  const b = Buffer.alloc(1024);
  b.write("MZ", 0, "latin1");
  put(b, 0x3c, 0x80, 4);
  b.write("PE\u0000\u0000", 0x80, "latin1");
  put(b, 0x84, 0x8664, 2);
  put(b, 0x86, 1, 2);
  put(b, 0x94, 240, 2);
  const opt = 0x98;
  put(b, opt, 0x20b, 2);
  put(b, opt + 16, 0x1230, 4);
  put(b, opt + 108, 16, 4);
  b.write(".text\u0000\u0000\u0000", opt + 240, "latin1");
  put(b, opt + 240 + 8, 0x40, 4);
  put(b, opt + 240 + 12, 0x1000, 4);
  put(b, opt + 240 + 16, 0x40, 4);
  put(b, opt + 240 + 20, 0x200, 4);
  return b;
}

function zip1(data = "hello"): Buffer {
  const name = "a.txt";
  const body = Buffer.from(data, "latin1");
  const crc = refCrc32(body);
  const local = Buffer.alloc(30 + name.length);
  local.write("PK\u0003\u0004", 0, "latin1");
  put(local, 10, 0, 2);
  put(local, 14, crc, 4);
  put(local, 18, body.length, 4);
  put(local, 22, body.length, 4);
  put(local, 26, name.length, 2);
  local.write(name, 30, "latin1");
  const cd = Buffer.alloc(46 + name.length);
  cd.write("PK\u0001\u0002", 0, "latin1");
  put(cd, 10, 0, 2);
  put(cd, 16, crc, 4);
  put(cd, 20, body.length, 4);
  put(cd, 24, body.length, 4);
  put(cd, 28, name.length, 2);
  put(cd, 42, 0, 4);
  cd.write(name, 46, "latin1");
  const eocd = Buffer.alloc(22);
  eocd.write("PK\u0005\u0006", 0, "latin1");
  put(eocd, 8, 1, 2);
  put(eocd, 10, 1, 2);
  put(eocd, 12, cd.length, 4);
  put(eocd, 16, local.length + body.length, 4);
  return Buffer.concat([local, body, cd, eocd]);
}

function dex(n = 160): Buffer {
  const b = Buffer.alloc(n);
  b.write("dex\n035\0", 0, "latin1");
  put(b, 32, n, 4);
  put(b, 36, 0x70, 4);
  put(b, 40, 0x12345678, 4);
  put(b, 56, 1, 4);
  put(b, 60, 0x70, 4);
  return b;
}

// ------------------------------------------------------------ 用例

test("校验算法与朴素实现逐字节一致，且命中公开向量", () => {
  const samples = [Buffer.from("123456789"), Buffer.from("hello"), Buffer.alloc(0), dex(), elf64()];
  for (const s of samples) {
    assert.equal(crc32(s), refCrc32(s, 0, s.length), "crc32 偏移");
    assert.equal(adler32(s), refAdler(s, 0, s.length), "adler32 偏移");
  }
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.equal(adler32(Buffer.from("")), 1);
  assert.equal(adler32(Buffer.from("Wikipedia")), 0x11e60398);
});

test("格式识别按头部字节给出格式、位宽与字节序", () => {
  const cases: [Buffer, string, number][] = [
    [elf64(), "elf", 64],
    [pe64(), "pe", 64],
    [Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2, 1, 0]), "elf", 32],
    [put(Buffer.alloc(64), 0, 0xfeedfacf, 4, false), "macho", 64],
    [Buffer.from("cafebabe000000010100000c00000000", "hex"), "fat", 0],
    [zip1(), "zip", 0],
    [dex(), "dex", 0],
    [Buffer.from("cafebabe00000034000201000141", "hex"), "class", 0],
    [Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), "wasm", 0],
    [Buffer.from([0xd4, 0xc3, 0xb2, 0xa1]), "pcap", 0],
    [Buffer.from([1, 2, 3, 4, 5]), "generic", 0],
  ];
  for (const [buf, kind, bits] of cases) {
    const f = identify(buf);
    assert.equal(f.kind, kind, f.sub);
    assert.equal(f.bits, bits);
  }
});

test("Java class 与 Mach-O 通用容器共用魔数，区分常量池、架构和端序", () => {
  const cls = Buffer.from("cafebabe00000034000401000141", "hex");
  const fat = Buffer.from("cafebabe000000010100000700000003", "hex");
  assert.equal(identify(cls).kind, "class");
  assert.equal(identify(cls).le, false);
  assert.equal(identify(fat).kind, "fat");
  assert.equal(identify(fat).le, false);
  assert.equal(identify(Buffer.from("bebafeca010000000c00000100000000", "hex")).le, true);
  assert.equal(identify(put(Buffer.alloc(32), 8, 0x0100000c, 4, false)).kind, "generic");
});

test("ELF 改写后复解析：表在界内通过，越界失败", () => {
  const good = verify(elf64());
  assert.equal(good.ok, true);
  assert.match(good.rows.join(), /ELF64 程序头 1@0x40 节头 2@0x78/);
  const broken = verify(elf64(true));
  assert.equal(broken.ok, false);
  assert.match(broken.rows.join(), /节头表越界/);
});

test("PE 改写会重算 CheckSum，且与朴素实现同值", () => {
  const b = pe64();
  const { out, log } = applyOps(b, [{ at: 0x200, bytes: "90909090" }]);
  assert.equal(log.length, 1);
  const { out: fixed, rows } = repair(out);
  assert.match(rows.join(), /PE CheckSum/);
  const at = 0x80 + 24 + 64;
  assert.equal(rd(fixed, at, 4, true), refPeSum(fixed, at));
  assert.equal(rd(fixed, at, 4, true), peChecksum(out, at));
  assert.equal(verify(fixed).ok, true);
});

test("ZIP 中央目录和本地头分别核对，拒绝越界条目", () => {
  const zip = zip1("abc");
  zip.writeUInt32LE(0, 14);
  assert.equal(repair(zip).out.readUInt32LE(14), refCrc32(Buffer.from("abc")));
  const item = zipIndex(zip).items[0];
  zip.writeUInt32LE(item.size + 1, item.central + 20);
  assert.equal(verify(zip).ok, false);
  assert.equal(verify(zip1().subarray(0, -1)).ok, false);
});

test("奇数长度的校验和覆盖末字节", () => {
  assert.equal(peChecksum(Buffer.from([1, 0, 3]), 8), 7);
});

test("ZIP 改数据会同步本地头与中央目录 CRC32", () => {
  const b = zip1("hello");
  const dataAt = 30 + 5;
  const { out } = applyOps(b, [{ at: dataAt, bytes: Buffer.from("H", "latin1").toString("hex") }]);
  const { out: fixed } = repair(out);
  const e = zipIndex(fixed);
  assert.equal(e.items.length, 1);
  assert.equal(e.items[0].name, "a.txt");
  const want = refCrc32(fixed.subarray(e.items[0].data, e.items[0].dataEnd));
  assert.equal(rd(fixed, e.items[0].local + 14, 4, true), want, "本地头 CRC");
  const cdEntry = rd(fixed, e.cd + 16, 4, true);
  assert.equal(rd(fixed, cdEntry + 16, 4, true), want, "中央目录 CRC");
  assert.equal(verify(fixed).ok, true);
});

test("DEX 改写会重算 Adler32 与 SHA-1 签名", () => {
  const b = dex();
  const { out } = applyOps(b, [{ at: 0x80, bytes: "ff" }]);
  const { out: fixed, rows } = repair(out);
  assert.match(rows.join(), /Adler32/);
  assert.equal(rd(fixed, 8, 4, true), refAdler(fixed, 12, fixed.length));
  assert.equal(
    fixed.subarray(12, 32).toString("hex"),
    createHash("sha1").update(fixed.subarray(32)).digest("hex"),
  );
  assert.equal(verify(fixed).ok, true);
  const lying = Buffer.from(fixed);
  put(lying, 8, 0xdeadbeef, 4, true);
  assert.notEqual(rd(lying, 8, 4, true), refAdler(lying, 12, lying.length));
});

test("改写支持整字写入与位翻转，越界只报错不越写", () => {
  const b = pe64();
  const { out, log, errors } = applyOps(b, [
    { at: 0x98, value: 0x10b, width: 2 },
    { at: 0x80 + 70, or: 0x40 },
    { at: 0x80 + 70, andnot: 0x40 },
    { at: 4000, bytes: "00" },
    { at: 10, bytes: "ZZ" },
  ]);
  assert.equal(log.length, 3);
  assert.equal(errors.length, 2);
  assert.equal(out.length, b.length);
  assert.equal(b.readUInt16LE(0x200), 0, "输入缓冲未被改写");
});

test("补丁反推给出可复现的偏移段", () => {
  const a = elf64();
  const b = Buffer.from(a);
  b[0x100] = 0xaa;
  b[0x101] = 0xbb;
  b[0x180] = 0xcc;
  const r = derive(a, b);
  assert.equal(r.runs.length, 2);
  assert.deepEqual(r.runs.map((x) => x.at), [0x100, 0x180]);
  assert.equal(r.runs[0].before, "0000");
  assert.equal(r.runs[0].after, "AABB");
  assert.equal(derive(a, Buffer.from(a)).same, true);
});

test("re_patch 端到端：写新文件、输入不变、破损不落盘", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ud-patch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, "sample.bin");
  writeFileSync(src, elf64());
  const before = readFileSync(src);
  assert.equal(patchWrite({path: "sample.bin"}, dir).details.written, false);
  assert.equal(patchWrite({path: "sample.bin", ops: [{ at: 0, bytes: "41" }, { at: 99999, bytes: "42" }]}, dir).details.written, false);
  assert.throws(() => patchWrite({path: "../sample.bin"}, dir), /工作目录内/);
  const done = patchWrite({ path: "sample.bin", ops: [{ at: 0x100, bytes: "c3" }] }, dir);
  assert.match(done.text, /复解析通过/);
  assert.match(done.text, /@0x100 00→C3/);
  assert.ok(done.details.written);
  const out = readFileSync(join(dir, "sample.patched.bin"));
  assert.equal(out.length, before.length, "输出等长");
  assert.equal(out[0x100], 0xc3);
  assert.deepEqual(Buffer.compare(readFileSync(src), before), 0, "输入必须原样");
  const again = patchWrite({ path: "sample.bin", ops: [{ at: 0x100, bytes: "c3" }] }, dir);
  assert.match(again.text, /sample\.patched1\.bin/, "不覆盖已有输出");
  const bad = patchWrite({ path: "sample.bin", ops: [{ at: 40, value: 0xfffff, width: 4 }] }, dir);
  assert.match(bad.text, /未写盘/);
  assert.equal(bad.details.written, false);
  const cmp = patchCompare("sample.bin", "sample.patched.bin", dir);
  assert.match(cmp.text, /补丁反推/);
  assert.match(cmp.text, /@0x100 00→C3 1 字节/);
  assert.equal(readFileSync(src).length, before.length, "反推也不写盘");
});

test("未知格式回落为无结构表，不编造字段", () => {
  const f = identify(Buffer.from([1, 2, 3, 4, 5, 6]));
  assert.equal(f.kind, "generic");
  assert.equal(f.sub, "");
  const c = verify(Buffer.from([1, 2, 3, 4]));
  assert.equal(c.ok, true);
  assert.match(c.rows.join(), /无结构表可校验/);
});

const rd = (b: Buffer, p: number, n: 1 | 2 | 4, le: boolean) =>
  n === 1 ? b[p] : n === 2 ? (le ? b.readUInt16LE(p) : b.readUInt16BE(p)) : le ? b.readUInt32LE(p) : b.readUInt32BE(p);

test("64 位运算保留两种字节序的高位和低位，日志不损失精度", () => {
  for (const le of [true, false]) {
    const b = Buffer.from("FEDCBA9800000003", "hex");
    if (le) b.reverse();
    const r = applyOps(b, [{ at: 0, width: 8, le, or: 0x100000000, andnot: 2 }]);
    assert.deepEqual(r.errors, []);
    assert.equal(le ? r.out.readBigUInt64LE() : r.out.readBigUInt64BE(), 0xfedcba9900000001n);
    assert.equal(r.log[0].before, "FEDCBA9800000003");
    assert.equal(r.log[0].after, "FEDCBA9900000001");
    assert.equal(applyOps(b, [{ at: 0, width: 8, value: 0x100000001 }]).out.readBigUInt64LE(), 0x100000001n);
  }
});

test("非法和含糊的操作不会静默截断，零值有效", () => {
  const b = Buffer.alloc(8, 0xff);
  const r = applyOps(b, [
    { at: 0 }, { at: 0, bytes: "00", value: 1 }, { at: 0, width: 1, value: 256 },
    { at: 0, width: 2, or: -1 }, { at: 0, width: 8, value: 2 ** 53 },
  ]);
  assert.equal(r.errors.length, 5);
  assert.deepEqual(r.out, b);
  assert.equal(applyOps(b, [{ at: 0, width: 2, value: 0 }]).out.readUInt16LE(), 0);
});

test("已知格式损坏、截断或失去签名时校验失败", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ud-verify-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "in.bin"), elf64());
  const broken = patchWrite({ path: "in.bin", ops: [{ at: 0, bytes: "00" }] }, dir);
  assert.equal(broken.failed, true);
  assert.equal(broken.details.written, false);
  assert.equal(verify(elf64().subarray(0, 12)).ok, false);
  const zip = Buffer.alloc(22);
  zip.writeUInt32LE(0x06054b50);
  assert.equal(verify(zip).checked, true);
  assert.equal(verify(zip).ok, true);
  writeFileSync(join(dir, "plain.bin"), Buffer.alloc(5));
  const plain = patchWrite({ path: "plain.bin", ops: [{ at: 0, bytes: "01" }] }, dir);
  assert.equal(plain.details.checked, false);
  assert.doesNotMatch(plain.text, /复解析通过/);
});

test("文件长度不同也列出尾部差异，长区间限制输出", () => {
  const a = Buffer.from("ab"), b = Buffer.from("abc");
  assert.equal(derive(a, b).runs[0].after, "63");
  assert.equal(derive(b, a).runs[0].before, "63");
  const long = derive(Buffer.alloc(4096), Buffer.alloc(4096, 1));
  assert.equal(long.truncated, true);
  assert.equal(long.runs[0].after.length, 512);
});
