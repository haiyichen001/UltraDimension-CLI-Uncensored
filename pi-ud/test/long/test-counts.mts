/** Count actual Node test events per file, so grouping asserts cannot inflate the result. */
import { readdirSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { run } from "node:test";

const project = resolve(process.argv[2]);
const dir = resolve(project, "test");
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".test.mjs"))
  .sort();
const counts = new Map(files.map((file) => [file, 0]));
const problems: string[] = [];
const stream = run({
  files: files.map((file) => resolve(dir, file)),
  isolation: "none",
  concurrency: 1,
  timeout: 15000,
});
for await (const { type, data } of stream) {
  if (type !== "test:pass" && type !== "test:fail") continue;
  const file = data.file && basename(data.file);
  if (type === "test:fail" || data.skip || data.todo) {
    problems.push([file, data.name, data.details.error?.message || "跳过或待办"].join(" "));
    continue;
  }
  if (file && counts.has(file) && data.details.type === "test") counts.set(file, counts.get(file)! + 1);
}
const spec = readFileSync(resolve(project, "SPEC.md"), "utf8");
const perChapter = Number(/每章至少 (\d+) 个独立测试/u.exec(spec)?.[1] ?? 11);
const chapters = [...spec.matchAll(/^\d{2} ([a-z]+) /gm)].map((m) => m[1]);
if (![24, 36].includes(chapters.length)) throw Error("练习规格应有 24 或 36 章");
const expected = new Set([...chapters, "integration"].map((id) => id + ".test.mjs"));
for (const name of expected) if (!counts.has(name)) problems.push("缺少测试文件 " + name);
for (const [name, count] of counts) {
  const minimum = name === "integration.test.mjs" ? 3 : expected.has(name) ? perChapter : 1;
  if (count < minimum) problems.push(name + " 仅通过 " + count + " 项，最低 " + minimum);
}
console.log(
  JSON.stringify(
    { counts: Object.fromEntries(counts), passed: [...counts.values()].reduce((a, b) => a + b, 0), problems },
    null,
    2,
  ),
);
if (problems.length) process.exitCode = 1;
