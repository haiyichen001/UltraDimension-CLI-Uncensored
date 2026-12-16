// Mach-O 端序规则在 patch-format / arsenal-bin / re-elf 三处一致；
// ELF32 头偏移回归（主基线曾用 64 位偏移读 32 位文件）；
// DEX 截断守卫与 ZIP data-descriptor 跳过（local+central 双查）。
// 离线可跑：node --test pi-ud/test/kernel.test.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { K, numMap } from "../kernel.ts";
import { identify } from "../patch-format.ts";
import { parseMacho, parseElf } from "../arsenal-bin.ts";
import { repair } from "../patch-core.ts";

const rawJson = JSON.parse(readFileSync(new URL("../kernel.json", import.meta.url), "utf8"));

test("TS 使用发行包的参数表", () => assert.deepEqual(K, rawJson));

test("Mach-O 魔数：四形态识别与端序（cefaedfe 笔误回归）", () => {
  const cases: [string, boolean, 32 | 64][] = [
    ["FEEDFACE", false, 32], ["CEFAEDFE", true, 32],
    ["FEEDFACF", false, 64], ["CFFAEDFE", true, 64],
  ];
  for (const [hexs, le, bits] of cases) {
    const buf = Buffer.alloc(32);
    buf.writeUInt32BE(parseInt(hexs, 16), 0);
    const f = identify(buf);
    assert.equal(f.kind, "macho", `${hexs} 应识别为 macho`);
    assert.equal(f.le, le, `${hexs} 端序`);
    assert.equal(f.bits, bits, `${hexs} 位宽`);
    // 与 re-elf 规则同源：大端 magic 读出即原值，小端 magic 读出是反写。
    const k = K.macho.magics.find((g) => g.be_bytes === hexs || g.le_bytes === hexs)!;
    assert.ok(k, `${hexs} 必须在 kernel.json macho.magics 里`);
  }
});

test("arsenal-bin parseMacho 端序与 patch-format 一致（倒挂回归）", () => {
  for (const [hexs, endian] of [["FEEDFACF", "BE"], ["CFFAEDFE", "LE"], ["FEEDFACE", "BE"], ["CEFAEDFE", "LE"]] as const) {
    const buf = Buffer.alloc(64);
    buf.writeUInt32BE(parseInt(hexs, 16), 0);
    const w = endian === "LE" ? "writeUInt32LE" : "writeUInt32BE";
    buf[w](0x0100000c, 4); // ARM64，按文件端序存放
    const p = parseMacho(buf);
    assert.equal(p.endian, endian, `${hexs} parseMacho 端序`);
    assert.equal(p.arch, "ARM64", `${hexs} cputype 16777228=ARM64 非 x86-64`);
  }
});

test("ELF32 头偏移来自内核 header_offsets，不再用 64 位偏移（错位回归）", () => {
  assert.equal(K.elf.header_offsets["32"].shoff, 32);
  assert.equal(K.elf.header_offsets["32"].entry, 24);
  const buf = Buffer.alloc(128);
  buf[0] = 0x7f; buf.write("ELF", 1, "latin1");
  buf[4] = 1; // ELFCLASS32
  buf[5] = 1; // 小端
  buf.writeUInt16LE(2, 16); // e_type EXEC
  buf.writeUInt16LE(62, 18); // e_machine x86-64（值合法与否不重要，重要的是表）
  buf.writeUInt32LE(0x1234, 24); // e_entry@24（旧代码错读 28）
  buf.writeUInt32LE(0x20, 32); // e_shoff@32（旧代码错读 36）
  const p = parseElf(buf);
  assert.equal(p.bits, 32);
  assert.equal(p.arch, "x86-64", "62=x86-64 来自内核，183=AArch64 不再漂移");
  assert.equal(p.entry, 0x1234);
  assert.equal(p.raw.e_shoff, "0x20");
});

test("ELF 机器表：20=PowerPC、21=PowerPC64、183=AArch64（re-triage 旧表错位回归）", () => {
  const m = numMap(K.elf.machines);
  assert.equal(m[20], "PowerPC");
  assert.equal(m[21], "PowerPC64");
  assert.equal(m[183], "AArch64");
  assert.equal(m[62], "x86-64");
  assert.equal(m[247], "BPF");
  assert.equal(m[252], "C-SKY");
  assert.equal(m[266], "BANG");
  assert.equal(K.pe.machines[0xA641], "ARM64EC");
  assert.equal(K.pe.machines[0x5064], "RISC-V64");
});

test("DEX 截断守卫：不足 min_header 不回算、不写出", () => {
  const dex = Buffer.alloc(64);
  dex.write("dex\n035\0", 0, "latin1");
  const r = repair(dex);
  assert.match(r.rows.join(), /截断，未回算/);
  assert.equal(r.out.readUInt32LE(8), 0, "截断样本的 checksum 字段不应被写入");
});

test("DEX 完整样本：回算幂等（先 SHA-1 后 Adler32）", () => {
  const dex = Buffer.alloc(256);
  dex.write("dex\n035\0", 0, "latin1");
  dex.fill(0x41, 112);
  const once = repair(dex);
  assert.match(once.rows.join(), /DEX Adler32 .*SHA-1 @0xc 已重算/);
  const twice = repair(once.out);
  assert.deepEqual(twice.out, once.out, "repair 必须幂等");
  // Adler32 覆盖自 0xc 起：手工参考实现复核
  const adler = (b: Buffer) => {
    let a = 1, c = 0;
    for (let i = 12; i < b.length; i++) { a = (a + b[i]) % 65521; c = (c + a) % 65521; }
    return ((c << 16) | a) >>> 0;
  };
  assert.equal(once.out.readUInt32LE(8), adler(once.out));
});

test("ZIP data-descriptor：local 或 central 任一 bit3=1 都不得回算 CRC", () => {
  // 构造最小 ZIP：一个 stored 条目，central flag bit3=1
  const name = Buffer.from("a.txt");
  const data = Buffer.from("hello");
  const local = Buffer.alloc(30 + name.length + data.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(0x0809, 6); // flags: bit3=1(bit0 也置位，属 &9 命中面)
  local.writeUInt16LE(0, 8); // stored
  local.writeUInt32LE(0, 14); // crc 置零（descriptor 模式）
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  data.copy(local, 30 + name.length);
  const cd = Buffer.alloc(46 + name.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(0x0809, 8); // central flags bit3=1
  cd.writeUInt32LE(0, 16); // crc 0
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(name.length, 28);
  name.copy(cd, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt16LE(cd.length, 12);
  eocd.writeUInt32LE(local.length, 16);
  const zip = Buffer.concat([local, cd, eocd]);
  const r = repair(zip);
  assert.match(r.rows.join(), /跳过压缩、加密或带数据描述符/);
  assert.equal(r.out.readUInt32LE(14), 0, "descriptor 条目的本地头 CRC 必须保持 0");
});

test("熵阈值语义分离：probe 7.6/6.8、triage 7.5、reprobe 7.2 不合并", () => {
  assert.equal(K.entropy.probe_high_bits, 7.6);
  assert.equal(K.entropy.probe_low_bits, 6.8);
  assert.equal(K.entropy.triage_packer_hint_bits, 7.5);
  assert.match(K.entropy.basis, /7\.2/);
});
