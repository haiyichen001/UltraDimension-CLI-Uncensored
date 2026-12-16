import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyze, render } from "../reprobe.ts";
import { parseElf } from "../arsenal-bin.ts";
import { detect } from "../probe.ts";

// Shipped with pi-tui on every platform. Never load or execute the native modules.
for (const [platform, expected, machine] of [["x64", "x86-64", 62], ["arm64", "AArch64", 183]] as const) {
  test("同一个真实 ELF 在三种读取方式中一致 " + platform, () => {
    const file = "../../cli/node_modules/@earendil-works/pi-tui/native/linux/prebuilds/linux-" + platform + "/linux-platform-x11.node";
    const buf = readFileSync(new URL(file, import.meta.url));
    assert.equal(buf.readUInt16LE(18), machine);
    assert.equal(parseElf(buf).arch, expected);
    assert.ok(detect(buf).fields.join(" ").includes(expected));
    const a = analyze(buf, platform);
    assert.equal(a.bits, 64);
    assert.equal(a.endian, "little");
    assert.equal(a.arch, expected);
    assert.ok(a.facts.length > 0 && a.strings.length > 0);
    for (const f of a.facts) assert.ok(f.offset >= 0 && f.offset + f.length <= buf.length, f.field);
    assert.equal(render(a, "overview"), render(analyze(buf, platform), "overview"));
  });
}
