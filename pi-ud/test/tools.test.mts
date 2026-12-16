import test from "node:test";
import assert from "node:assert/strict";
import { parseSpans, checkInvariants, snapshot, render } from "../invariants.ts";
import { parsePcap } from "../pcap.ts";

test("补丁段解析：十六进制、十进制、非法写法", () => {
  assert.deepEqual(parseSpans("0x3c:4,1024:2"), [
    { offset: 60, length: 4 },
    { offset: 1024, length: 2 },
  ]);
  assert.deepEqual(parseSpans(undefined), []);
  assert.deepEqual(parseSpans("8"), [{ offset: 8, length: 1 }]);
  assert.throws(() => parseSpans("abc"), /offset:len/);
  for (const bad of ["0:-1", "3err", "1:1:1", "1:9007199254740991", "0:0", "1,,2"]) {
    assert.throws(() => parseSpans(bad), /offset:len/);
  }
});

test("不变量：零改动通过，格式变了判破损", () => {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(0x7f454c46, 0);
  const same = checkInvariants(snapshot("a", b), snapshot("a", Buffer.from(b)), []);
  assert.equal(same.ok, true, render(same));
  assert.match(render(same), /通过/);

  const broken = Buffer.alloc(64);
  const r = checkInvariants(snapshot("a", b), snapshot("a", broken), []);
  assert.equal(r.ok, false);
  assert.equal(r.checks[0].status, "fail");
  assert.match(render(r), /容器格式稳定：ELF → unmatched/);
});

test("不变量：改动溢出声明范围即失败，声明内即通过", () => {
  const b = Buffer.alloc(64, 0x11);
  b.writeUInt32BE(0x7f454c46, 0);
  const inside = Buffer.from(b);
  inside[10] = 0x22;
  assert.equal(checkInvariants(snapshot("a", b), snapshot("a", inside), [{ offset: 10, length: 1 }]).ok, true);
  const spill = Buffer.from(b);
  spill[20] = 0x33;
  const r = checkInvariants(snapshot("a", b), snapshot("a", spill), [{ offset: 10, length: 1 }]);
  assert.equal(r.ok, false);
  assert.match(render(r), /1 个未声明偏移变化/);
});

test("跨页、重叠、过长区间和文件增减都按实际字节校验", () => {
  const base = Buffer.alloc(65536);
  const next = Buffer.from(base);
  next[65535] = 1;
  const check = (b: Buffer, spans: string) =>
    checkInvariants(snapshot("a", base), snapshot("b", b), parseSpans(spans)).ok;
  assert.equal(check(next, "0:4096"), false);
  assert.equal(check(next, "65530:6,65529:3,65531:1"), true);
  assert.equal(check(next, "0:9007199254740991"), false);
  assert.equal(check(base.subarray(1), ""), false);
  assert.equal(check(Buffer.alloc(65537), ""), false);
});

test("pcapng 与截断抓包在工具层保持只识别不解析", () => {
  const ng = parsePcap(Buffer.concat([(() => { const b = Buffer.alloc(4); b.writeUInt32BE(0x0a0d0d0a, 0); return b; })(), Buffer.alloc(60)]));
  assert.equal(ng.format, "pcapng");
  assert.equal(ng.parsed, false);
  assert.match(ng.warnings.join(), /只识别未解析/);
  const empty = parsePcap(Buffer.alloc(0));
  assert.equal(empty.format, "unknown");
  assert.equal(empty.parsed, false);
});
