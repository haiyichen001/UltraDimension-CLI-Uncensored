/** Compare literal documentation examples with the local implementation.
 * Never evaluate Markdown as code. Unparsed examples require manual review.
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve, basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

const project = resolve(process.argv[2]);
const documents = readdirSync(resolve(project, "docs")).filter((name) => /^[a-z0-9-]+\.md$/.test(name));
const failures: string[] = [];
const unparsed: string[] = [];
const links: Record<string, string[]> = {};
let matched = 0;
let passed = 0;
for (const name of documents) {
  const id = basename(name, ".md");
  const text = readFileSync(resolve(project, "docs", name), "utf8")
    .replace(/\$\s*\\(?:rightarrow|to)\s*\$/gu, "→");
  const lib = await import(pathToFileURL(resolve(project, "src", id + ".mjs")).href);
  links[id] = [...new Set(text.match(/https:\/\/[\w./-]+/g) || [])];
  const checked = new Set<string>();
  for (const m of text.matchAll(/`(?:\w+\.)?(\w+)\(([^\n`]*)\)`\s*(?:->|=>|→)\s*`([^`\n]+)`/g)) {
    const [, fn, input, expectedText] = m;
    let args, expected;
    try {
      args = JSON.parse("[" + input + "]");
      expected = JSON.parse(expectedText);
    } catch {
      continue;
    }
    checked.add(fn);
    matched++;
    try {
      const actual = lib[fn](...args);
      if (
        isDeepStrictEqual(actual, expected) ||
        (typeof actual === "number" &&
          typeof expected === "number" &&
          Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)))
      )
        passed++;
      else failures.push(id + " " + m[0] + " 实际 " + JSON.stringify(actual));
    } catch (err) {
      failures.push(id + " " + m[0] + " " + String(err));
    }
  }
  for (const fn of Object.keys(lib)) if (!checked.has(fn)) unparsed.push(id + "." + fn);
}
console.log(
  JSON.stringify(
    {
      matched,
      passed,
      failures,
      unparsed,
      links: Object.fromEntries(Object.entries(links).filter(([, urls]) => urls.length)),
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
