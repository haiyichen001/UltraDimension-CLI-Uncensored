/** Controlled citation mutations, not an answer-accuracy benchmark. No network. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Library } from "../pi-web/library.ts";
import assert from "node:assert/strict";

const root = join(import.meta.dirname, "../benchmarks/local/web-v2");
const file = join(root, "runtime/pi-web/library.ts");
assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"),
  "639b308c992a3a412c8e06c31b28d7e311aad6c9c0943ce8e562158aa8a28994");
const previous = await import(pathToFileURL(file).href);
const samples: { text: string; number: string }[] = [];
const seen = new Set<string>();
// At most one contiguous passage per original task. No prompts, labels or
// model answers are used. Give each passage a synthetic page and line ID.
for (let id = 101; id <= 200; id++) {
  const record = JSON.parse(readFileSync(join(root, "records", id + ".json"), "utf8"));
  const lines = record.events.filter((e: any) => !e.error).flatMap((e: any) =>
    (e.output ?? "").split("\n").filter((s: string) => /^L\d+ .+/.test(s)));
  for (const line of lines) {
    const text = line.replace(/^L\d+ /, "").normalize("NFKC");
    const number = text.match(/(?<![\d.,a-zA-Z-])(?:19|20)\d\d(?![\d.,a-zA-Z])/u)?.[0];
    if (!number || seen.has(text) || text.includes("88888888")) continue;
    samples.push({ text, number });
    seen.add(text);
    break;
  }
}
assert.ok(samples.length >= 2);
async function measure(Build: typeof Library) {
  const warnings = { unchanged: 0, swapped: 0, wrongNumber: 0, wrongLine: 0, beyondEnd: 0 };
  for (const { text, number } of samples) {
    const a = "https://example.org/a", b = "https://example.org/b";
    const lib = new Build(async ({ url }) => ({ pages: [{
      url: url!, title: "调查", lines: [text, "另一段文字"], links: [], mime: "text/html",
      retrieved: "fixture", rendered: false, truncated: false,
    }] }));
    for (const url of [a, b]) await lib.run({ action: "open", url });
    const ref = "[W1](" + a + ") L";
    warnings.unchanged += Number(!!lib.citations(number + " " + ref + "1"));
    warnings.swapped += Number(!!lib.citations("[W1](" + b + ") [W2](" + a + ")"));
    warnings.wrongNumber += Number(!!lib.citations("88888888 " + ref + "1"));
    warnings.wrongLine += Number(!!lib.citations(number + " " + ref + "2"));
    warnings.beyondEnd += Number(!!lib.citations(ref + "3"));
  }
  return warnings;
}
const current = await measure(Library);
console.log(JSON.stringify({ samples: samples.length, frozenV2: await measure(previous.Library), current }, null, 2));
assert.equal(current.unchanged, 0);
for (const k of ["swapped", "wrongNumber", "wrongLine", "beyondEnd"] as const)
  assert.equal(current[k], samples.length);
