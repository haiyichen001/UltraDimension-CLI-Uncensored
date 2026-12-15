/** Adversarial monotone data, no sleeps. Inspect growth separately from correctness. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

const lib = await import(pathToFileURL(resolve(process.argv[2], "src/rolling.mjs")).href);
for (const [name, sign] of [
  ["movingMin", 1],
  ["movingMax", -1],
] as const) {
  for (const n of [5000, 40000, 80000, 160000]) {
    const a = Array.from({ length: n }, (_, i) => sign * i);
    const start = performance.now();
    const result = lib[name](a, n / 2);
    const elapsed = performance.now() - start;
    assert.equal(result.length, n / 2 + 1);
    for (let i = 0; i < result.length; i++) assert.ok(result[i] === a[i]);
    console.log(name, n, Math.round(elapsed * 100) / 100, "ms");
  }
}
