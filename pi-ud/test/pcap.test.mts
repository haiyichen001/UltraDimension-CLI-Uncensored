import test from "node:test";
import assert from "node:assert/strict";
import { parsePcap } from "../pcap.ts";
import { probeFile } from "../probe.ts";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkInvariants, snapshot, render } from "../invariants.ts";
import { buildRequest, ingest, TOOLS } from "../handoff.ts";

const be32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n, 0);
  return b;
};

/** 构造：pcap 头(小端) + 一条 Ethernet/IPv4/UDP/DNS 查询。 */
function pcapLE(dnsName = "ultradimension"): Buffer {
  const g = Buffer.alloc(24);
  g.writeUInt32LE(0xa1b2c3d4, 0);
  g.writeUInt16LE(2, 4);
  g.writeUInt16LE(4, 6);
  g.writeInt32LE(0, 8);
  g.writeUInt32LE(0, 12);
  g.writeUInt32LE(65535, 16);
  g.writeUInt32LE(1, 20);

  const qname = Buffer.concat([Buffer.from([dnsName.length]), Buffer.from(dnsName, "latin1"), Buffer.from([0])]);
  const dns = Buffer.concat([
    Buffer.from([0x12, 0x34, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    qname,
    Buffer.from([0x00, 0x01, 0x00, 0x01]),
  ]);
  const udp = Buffer.alloc(8);
  udp.writeUInt16BE(41234, 0);
  udp.writeUInt16BE(53, 2);
  udp.writeUInt16BE(8 + dns.length, 4);
  const ip = Buffer.alloc(20);
  ip[0] = 0x45;
  ip.writeUInt16BE(20 + udp.length + dns.length, 2);
  ip[15] = 42;
  ip[8] = 64;
  ip[9] = 17;
  const eth = Buffer.alloc(14);
  eth.write("AABBCCDDEEFF", 0, "hex");
  eth.write("112233445566", 6, "hex");
  eth.writeUInt16BE(0x0800, 12);
  const payload = Buffer.concat([eth, ip, udp, dns]);
  const rec = Buffer.alloc(16);
  rec.writeUInt32LE(1_700_000_000, 0);
  rec.writeUInt32LE(123456, 4);
  rec.writeUInt32LE(payload.length, 8);
  rec.writeUInt32LE(payload.length, 12);
  return Buffer.concat([g, rec, payload]);
}

test("pcap 全局头：端序、版本、链路类型都带偏移", () => {
  const r = parsePcap(pcapLE());
  assert.equal(r.format, "pcap");
  assert.equal(r.parsed, true);
  assert.equal(r.byte_order, "little");
  assert.equal(r.version, "2.4");
  assert.equal(r.snaplen, 65535);
  assert.equal(r.network, 1);
  assert.deepEqual(
    r.fields.map((f) => f.offset),
    [4, 8, 12, 16, 20],
  );
});

test("pcap 记录层：Ethernet→IPv4→UDP→DNS 逐层落偏移", () => {
  const r = parsePcap(pcapLE("sample"));
  assert.equal(r.packets.length, 1);
  const p = r.packets[0];
  assert.equal(p.captured, p.original);
  assert.equal(p.link.find((f) => f.field === "etype")?.value, "0x0800");
  assert.equal(p.net?.find((f) => f.field === "src")?.value, Array.from(pcapLE().subarray(66,70)).join("."));
  assert.equal(p.net?.find((f) => f.field === "proto")?.value, "UDP");
  assert.equal(p.l4?.find((f) => f.field === "dport")?.value, "53");
  assert.equal(p.app?.find((f) => f.field === "qname_labels")?.value, "sample");
  assert.equal(p.notes.length, 0, `不该有降级说明：${p.notes.join(";")}`);
});

test("只报告记录内完整的 DNS 问题，数量为零时忽略后面的字节", () => {
  const data = pcapLE("sample");
  const udp = 24 + 16 + 14 + 20;
  const count = udp + 8 + 4;
  data.writeUInt16BE(0, count);
  const empty = parsePcap(data).packets[0];
  assert.ok(!empty.app?.some(f => f.field === "qname_labels"));
  assert.deepEqual(empty.notes, []);
  data.writeUInt16BE(1, count);
  for (const length of [20, 21, data.length - udp - 1]) {
    data.writeUInt16BE(length, udp + 4);
    const packet = parsePcap(data).packets[0];
    assert.ok(packet.app?.every(f => f.offset < udp + length));
    assert.ok(!packet.app?.some(f => f.field === "qname_labels"));
    assert.match(packet.notes.join(), /DNS/);
  }
});

test("异常时间和长度只提示，不把小数位错当有效时间", () => {
  const data = pcapLE();
  data.writeUInt32LE(1000000, 28);
  data.writeUInt32LE(1, 36);
  data.writeUInt32LE(2, 16);
  const packet = parsePcap(data).packets[0];
  assert.equal(packet.ts, "无效");
  assert.match(packet.notes.join(), /时间戳.*原始长度.*抓包上限/);
});

test("非首片和空载荷不从后续字节猜测传输层", () => {
  const data = pcapLE();
  const start = 24 + 16 + 14;
  data.writeUInt16BE(1, start + 6);
  const fragment = parsePcap(data).packets[0];
  assert.equal(fragment.l4, undefined);
  assert.match(fragment.notes.join(), /非首片/);
  assert.equal(fragment.net?.find(f => f.field === "proto")?.value, "UDP");
  data.writeUInt16BE(0, start + 6);
  data.writeUInt16BE(20, start + 2);
  data[start + 9] = 1;
  assert.equal(parsePcap(data).packets[0].l4, undefined);
});

test("pcap 截断只降级，不抛异常，不假装解析完成", () => {
  const full = pcapLE();
  for (const cut of [0, 4, 12, 24, 30, full.length - 5]) {
    const r = parsePcap(full.subarray(0, cut));
    assert.equal(r.warnings.length > 0, cut !== 24);
    if (cut < 24) assert.equal(r.parsed, false, `${cut}B 不该报已解析`);
  }
  const ng = parsePcap(Buffer.concat([be32(0x0a0d0d0a), Buffer.alloc(60)]));
  assert.equal(ng.format, "pcapng");
  assert.equal(ng.parsed, false);
  assert.match(ng.warnings.join(), /只识别未解析/);
});

test("不变量：改对的范围通过，溢出改动判破损", () => {
  const before = snapshot("a.bin", pcapLE());
  const after = Buffer.from(before.head);
  after[30] ^= 0xff;
  const ok = checkInvariants(before, snapshot("a.bin", after), [{ offset: 30, length: 1 }]);
  assert.equal(ok.ok, true, render(ok));
  const spill = Buffer.from(before.head);
  spill[40] ^= 0x01;
  const bad = checkInvariants(before, snapshot("a.bin", spill), [{ offset: 30, length: 1 }]);
  assert.equal(bad.ok, false);
  assert.match(render(bad), /未溢出|改动未溢出/);
});

test("外部分析器交接：缺工具必须写降级，不留空", () => {
  const req = buildRequest("readelf", "missing-file");
  assert.equal(req.schema, 1);
  assert.equal(req.scope, "structure");
  assert.ok(Array.isArray(req.argv) && req.argv[0] === TOOLS.readelf.cmd);
  assert.match(req.degrade, /未覆盖/);
  const ing = ingest("Class: ELF64\nMachine: Advanced Micro Devices\n", "readelf");
  assert.equal(ing.facts.find((f) => f.field === "class")?.value, "ELF64");
});

test("re_probe 命中 pcap 时读到记录层，不停在魔数", () => {
  const dir = mkdtempSync(join(tmpdir(), "ud-pcap-"));
  try {
    const f = join(dir, "cap.pcap");
    writeFileSync(f, pcapLE("sample"));
    const r = probeFile(f);
    assert.match(r.text, /pcap/);
    assert.match(r.text, /抓包：小端，时间精度为微秒/);
    assert.match(r.text, /包\[0\] @0x18 .*qname sample/);
    const ng = join(dir, "cap.pcapng");
    writeFileSync(ng, Buffer.concat([be32(0x0a0d0d0a), Buffer.alloc(60)]));
    assert.match(probeFile(ng).text, /只识别未解析/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
