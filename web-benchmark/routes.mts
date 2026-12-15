/** Opt-in paired public page reads. No search engine, browser profile, model, or port allocation. */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { worker } from "../pi-web/library.ts";

const dir = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"), "extensions/pi-web");
const request = worker(dir, JSON.parse(readFileSync(join(dir, "runtime.json"), "utf8")));
const urls = [
  "https://news.ycombinator.com/", "https://linux.do/",
  "https://docs.python.org/3/", "https://www.gov.cn/",
  "https://github.com/", "https://developer.mozilla.org/zh-CN/",
  "https://arxiv.org/", "https://www.wikipedia.org/",
  "https://huggingface.co/", "https://stackoverflow.com/",
];
const when = new Date().toISOString().replace(/[:.]/g, "-");
const output = join(import.meta.dirname, "../benchmarks/local/web-routes", when);
mkdirSync(output, { recursive: true });
async function read(url: string, doh: boolean) {
  const start = Date.now();
  const prev = process.env.PI_WEB_DOH;
  process.env.PI_WEB_DOH = doh ? "1" : "0";
  try {
    const p = (await request({ action: "open", url })).pages?.[0];
    if (!p?.lines.length || p.metadataOnly) throw Error("未取得正文");
    return { ok: true, ms: Date.now() - start, lines: p.lines.length, title: p.title, url: p.url };
  } catch (error) {
    return { ok: false, ms: Date.now() - start, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (prev === undefined) delete process.env.PI_WEB_DOH;
    else process.env.PI_WEB_DOH = prev;
  }
}
const rows = [];
for (const [index, url] of urls.entries()) {
  const system = await read(url, false);
  const fallback = /要求验证|HTTP (?:401|403|429)/.test(system.error ?? "") ? undefined : await read(url, true);
  const row = { url, system, fallback };
  console.log(JSON.stringify(row));
  rows.push(row);
  writeFileSync(join(output, index + ".json"), JSON.stringify(row, null, 2), { flag: "wx" });
}
console.log("共", rows.length, "系统解析成功", rows.filter((r) => r.system.ok).length,
  "允许备用解析成功", rows.filter((r) => r.fallback?.ok).length,
  "因验证或限流未重复访问", rows.filter((r) => !r.fallback).length, output);
