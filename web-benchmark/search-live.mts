/** Public search and body extraction via the installed Pi Web. No model API or browser. */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"), "extensions/pi-web");
const { worker, Library } = await import(pathToFileURL(join(dir, "library.ts")).href);
const fetchData = worker(dir, JSON.parse(readFileSync(join(dir, "runtime.json"), "utf8")));
const cases = [
  { engine: "github", query: "MiroThinker", domain: "github.com", expected: /mirothinker/i },
  { engine: "hn", query: "Python", domain: "news.ycombinator.com", expected: /python/i },
  { engine: "ddg", query: "Python asyncio", domain: "docs.python.org", expected: /asyncio/i },
];
const when = new Date().toISOString().replace(/[:.]/g, "-");
const output = join(import.meta.dirname, "../benchmarks/local/web-search", when);
mkdirSync(output, { recursive: true });
await Promise.all(cases.map(async ({ engine, query, domain, expected }) => {
  const start = performance.now();
  let response: any;
  const lib = new Library(async (args: any) => response = await fetchData(args));
  try {
    const text = await lib.run({ action: "search", engine, query, domain, count: 4 });
    const body = response.pages?.[0];
    const scoped = !!body && new URL(body.url).hostname === domain;
    const hit = scoped && body.lines.some((s: string) => expected.test(s)) &&
      text.split("\n").some((s: string) => /^L\d+ /.test(s) && expected.test(s));
    const result = { engine, seconds: +(0.001 * (performance.now() - start)).toFixed(2),
      candidates: response.results.length, url: body?.url, hit, trace: response.trace,
      warnings: response.warnings, errors: response.errors };
    writeFileSync(join(output, engine + ".json"), JSON.stringify(result, null, 2) + "\n");
    console.log(result);
    if (!hit) process.exitCode = 1;
  } catch (error) {
    console.error(engine, error);
    process.exitCode = 1;
  }
}));
