import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { analyze, entropy, render, scopes } from "../reprobe.ts";

const w16 = (b: Buffer, at: number, v: number, be = false) => (be ? b.writeUInt16BE(v, at) : b.writeUInt16LE(v, at));
const w32 = (b: Buffer, at: number, v: number, be = false) => (be ? b.writeUInt32BE(v, at) : b.writeUInt32LE(v, at));
const w64 = (b: Buffer, at: number, v: number, be = false) =>
  be ? b.writeBigUInt64BE(BigInt(v), at) : b.writeBigUInt64LE(BigInt(v), at);
const put = (b: Buffer, at: number, s: string) => b.write(s, at, "latin1");
const has = (p: ReturnType<typeof analyze>, field: string) => p.facts.find((f) => f.field === field)?.value;

// 夹具字段由规范常量构造，断言解析器还原同一组常量：证明偏移与步长自洽，不代表真实样本。
const elf64 = () => {
  const b = Buffer.alloc(224);
  put(b, 0, "\x7fELF");
  b[4] = 2; b[5] = 1;
  w16(b, 16, 3); w16(b, 18, 183); w32(b, 20, 1);
  w64(b, 24, 0x4000); w64(b, 32, 0); w64(b, 40, 96); w32(b, 48, 0);
  w16(b, 52, 64); w16(b, 54, 56); w16(b, 56, 0); w16(b, 58, 64); w16(b, 60, 2); w16(b, 62, 1);
  put(b, 64, ".text\x00.shstrtab\x00");
  put(b, 80, "ABCDEFGH");
  w32(b, 160, 6); w32(b, 164, 3); w64(b, 184, 64); w64(b, 192, 16); w64(b, 208, 1);
  return b;
};

test("ELF64 小端：容器、架构、入口与节头自洽", () => {
  const p = analyze(elf64(), "fixture.elf");
  assert.equal(p.format, "ELF64");
  assert.equal(p.arch, "AArch64");
  assert.equal(p.bits, 64);
  assert.equal(p.endian, "little");
  assert.equal(p.entry, "0x4000");
  assert.equal(has(p, "e_type"), "DYN");
  assert.equal(has(p, "e_shnum"), "0x2");
  assert.equal(has(p, "e_shstrndx"), "0x1");
  assert.equal(p.sections.length, 1, "NULL 节不计体积");
  assert.equal(p.sections[0].name, ".shstrtab");
  assert.equal(p.sections[0].offset, 64);
  assert.match(p.guesses[0].claim, /无 \.symtab/);
  assert.deepEqual(p.notes, [], "规范长度的头部不应报漂移");
});

test("ELF32 大端：PowerPC 与 32 位字宽", () => {
  const b = Buffer.alloc(64);
  put(b, 0, "\x7fELF");
  b[4] = 1; b[5] = 2;
  w16(b, 16, 2, true); w16(b, 18, 20, true); w32(b, 20, 1, true);
  w32(b, 24, 0x1000, true); w32(b, 28, 0, true); w32(b, 32, 64, true);
  w16(b, 40, 52, true); w16(b, 42, 32, true); w16(b, 44, 0, true); w16(b, 46, 40, true); w16(b, 48, 0, true);
  const p = analyze(b, "fixture.ppc");
  assert.equal(p.format, "ELF32");
  assert.equal(p.arch, "PowerPC");
  assert.equal(p.endian, "big");
  assert.equal(p.bits, 32);
  assert.equal(p.entry, "0x1000");
  assert.equal(p.sections.length, 0);
});

const pe64 = () => {
  const b = Buffer.alloc(0x300);
  put(b, 0, "MZ");
  w32(b, 0x3c, 0x80);
  put(b, 0x80, "PE\x00\x00");
  w16(b, 0x84, 0x8664); w16(b, 0x86, 1); w32(b, 0x88, 0x6000_0000); w16(b, 0x94, 240); w16(b, 0x96, 0x0102);
  const o = 0x98; // 可选头在 PE 签名 4 字节 + COFF 文件头 20 字节之后
  w16(b, o, 0x20b); b[o + 2] = 14;
  w32(b, o + 4, 0x100); w32(b, o + 8, 0x100); w32(b, o + 16, 0x1234);
  w32(b, o + 20, 0x1000); w32(b, o + 24, 0x200); w32(b, o + 56, 0x3000); w32(b, o + 60, 0x200);
  w32(b, o + 64, 0xabcd); w16(b, o + 68, 3); w16(b, o + 70, 0x4160);
  w64(b, o + 72, 0x40000); w64(b, o + 80, 0x1000); w64(b, o + 88, 0x100000); w64(b, o + 96, 0x1000);
  w32(b, o + 108, 16);
  const d = o + 112;
  w32(b, d + 8, 0x1000); w32(b, d + 12, 20);
  const sec = o + 240;
  put(b, sec, ".text"); w32(b, sec + 8, 0x100); w32(b, sec + 12, 0x1000); w32(b, sec + 16, 0x100); w32(b, sec + 20, 0x200);
  w32(b, 0x200, 0x1020); w32(b, 0x20c, 0x1040); w32(b, 0x210, 0x1060);
  put(b, 0x240, "USER32.dll");
  w64(b, 0x220, 0x1080); w64(b, 0x260, 0x1080);
  w16(b, 0x280, 0); put(b, 0x282, "MessageBoxW");
  return b;
};

test("PE32+ 夹具：数据目录在 +112，导入名跳过 Hint", () => {
  const p = analyze(pe64(), "fixture.exe");
  assert.equal(p.format, "PE32+");
  assert.equal(p.arch, "x86-64");
  assert.equal(p.bits, 64);
  assert.equal(p.entry, "0x1234");
  assert.equal(has(p, "NumberOfRvaAndSizes"), "0x10");
  assert.equal(has(p, "目录 Import"), "rva 0x1000 size 0x14 → 文件 0x200");
  assert.match(has(p, "DllCharacteristics") ?? "", /DYNAMIC_BASE/);
  assert.match(has(p, "DllCharacteristics") ?? "", /GUARD_CF/);
  assert.match(has(p, "Characteristics") ?? "", /32BIT_MACHINE/);
  assert.equal(p.sections[0].name, ".text");
  const imports = p.guesses.find((g) => g.claim.startsWith("导入"));
  assert.ok(imports, "应给出导入模块");
  assert.match(imports.claim, /USER32\.dll/);
  assert.match(imports.claim, /MessageBoxW/, "Hint 两字节必须跳过");
});

test("Mach-O64 小端：加载命令链与外部符号", () => {
  const b = Buffer.alloc(0x400);
  w32(b, 0, 0xfeedfacf); w32(b, 4, 0x0100000c); w32(b, 12, 2); w32(b, 16, 2); w32(b, 20, 96);
  w32(b, 32, 0x19); w32(b, 36, 72); put(b, 40, "__TEXT");
  w64(b, 56, 0x1000); w64(b, 64, 0x1000); w64(b, 72, 0); w64(b, 80, 0x200); w32(b, 88, 7); w32(b, 92, 7); w32(b, 96, 0);
  w32(b, 104, 2); w32(b, 108, 24); w32(b, 112, 0x200); w32(b, 116, 1); w32(b, 120, 0x220); w32(b, 124, 6);
  w32(b, 0x200, 0); b[0x204] = 0x0f; b[0x205] = 1; w64(b, 0x208, 0x1234);
  put(b, 0x220, "_main\x00");
  const p = analyze(b, "fixture.macho");
  assert.equal(p.format, "Mach-O64");
  assert.equal(p.arch, "ARM64");
  assert.equal(p.endian, "little");
  assert.equal(has(p, "filetype"), "EXECUTE");
  assert.equal(has(p, "ncmds"), "0x2");
  const sym = p.guesses.find((g) => g.claim.startsWith("符号表"));
  assert.match(sym?.claim ?? "", /_main/);
  assert.match(sym?.basis ?? "", /nlist_64 16 字节/);
});

test("Mach-O fat 与 Java class 共用 0xcafebabe，靠架构表自洽区分", () => {
  const b = Buffer.alloc(0x500);
  b.writeUInt32BE(0xcafebabe, 0);
  b.writeUInt32BE(1, 4);
  b.writeUInt32BE(0x0100000c, 8); b.writeUInt32BE(0, 12); b.writeUInt32BE(0x40, 16); b.writeUInt32BE(0x100, 20);
  b.writeUInt32BE(0xfeedfacf, 0x40); b.writeUInt32BE(0x0100000c, 0x44); b.writeUInt32BE(2, 0x4c); b.writeUInt32BE(0, 0x50);
  const p = analyze(b, "fixture.fat");
  assert.equal(p.format, "Mach-O fat（1 个架构）", "内层解析不能顶掉 fat 身份");
  assert.equal(p.arch, "ARM64");
  assert.equal(p.endian, "big");
  assert.match(has(p, "架构[0]") ?? "", /ARM64 @ 0x40/);
  assert.ok(has(p, "分片[0]"));
  const java = Buffer.alloc(0x400);
  java.writeUInt32BE(0xcafebabe, 0); java.writeUInt32BE(0, 4); java.writeUInt16BE(52, 6);
  assert.match(analyze(java, "Fixture.class").format, /Java class/);
});

test("截断与非二进制只降级，不抛异常", () => {
  assert.match(analyze(Buffer.from("MZ" + "a".repeat(16)), "short.exe").notes.join(" "), /截断/);
  const p = analyze(pe64().subarray(0, 300), "cut.exe");
  assert.equal(p.format, "PE32+");
  assert.ok(p.notes.some((n) => /越界|截断/.test(n)), "段表越界必须写进说明");
  const t = analyze(Buffer.from("hello world, 这不是二进制样本"), "note.txt");
  assert.equal(t.format, "未识别");
  assert.ok(t.notes.some((n) => /未匹配/.test(n)));
  assert.ok(t.strings.length > 0, "非二进制仍应给出字符串取证");
});

test("真实 PE32+ 交叉验证：夹具偏移与系统文件一致", { skip: process.platform !== "win32" || process.arch !== "x64" }, () => {
  const file = process.env.SystemRoot + "/System32/kernel32.dll";
  assert.ok(existsSync(file), "缺少交叉验证样本");
  const p = analyze(readFileSync(file), file);
  assert.equal(p.format, "PE32+");
  assert.equal(p.arch, "x86-64");
  assert.equal(has(p, "NumberOfRvaAndSizes"), "0x10");
  assert.match(has(p, "DllCharacteristics") ?? "", /DYNAMIC_BASE/);
  assert.ok(p.sections.some((s) => s.name === ".text"), "段表应能读出 .text");
  const imports = p.guesses.find((g) => g.claim.startsWith("导入"));
  assert.ok(imports && /api-ms-win|\.dll/i.test(imports.claim), "导入表应指向真实模块");
  assert.ok(p.sections.every((s) => s.entropy > 0 && s.entropy <= 8), "熵必须落在 0..8");
});

test("熵与渲染：确定性、范围和分段", () => {
  assert.equal(entropy(Buffer.from(Array.from({ length: 256 }, (_, i) => i))), 8, "256 个不同字节即 8 bit/byte");
  assert.equal(entropy(Buffer.alloc(1024)), 0, "全零无信息");
  const b = pe64();
  assert.equal(entropy(b), entropy(b), "同一缓冲区两次结果一致");
  const p = analyze(b, "fixture.exe");
  const all = render(p);
  assert.match(all, /静态字节读取/);
  assert.match(all, /观察（字段 = 值 @偏移\+长度）/);
  assert.match(all, /@0x/);
  assert.match(render(p, "sections"), /段（名称 偏移 大小 虚拟地址 熵）/);
  assert.match(render(p, "symbols"), /符号与依赖/);
  assert.match(render(p, "strings"), /字符串（偏移 编码 内容）/);
  assert.ok(!render(p, "sections").includes("DT_NEEDED"), "分段不应混入其他取证");
  assert.equal(scopes.length, 5);
});

test("识别空 ZIP、截断 ZIP 和短文件，字符串可终止于文件末尾", () => {
  const zip = Buffer.alloc(22);
  zip.writeUInt32LE(0x06054b50);
  const info = analyze(zip, "sample.bin");
  assert.equal(info.format, "ZIP");
  assert.match(render(info), /条目 0 项/);
  const partial = analyze(Buffer.from("504b0304", "hex"), "cut.bin");
  assert.equal(partial.format, "ZIP");
  assert.match(partial.notes.join(), /截断/);
  const wide = analyze(Buffer.from("wide-text", "utf16le"), "text.bin", "text");
  assert.equal(wide.strings[0].text, "wide-text");
});
