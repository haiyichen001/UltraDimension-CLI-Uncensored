/** Opt-in. Uses installed Pi and public sites. Route checks add a second model prompt. */
import { isUdModel } from "../pi-ud/core.ts";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = process.env.UD_PI_HOME;
if (!home) throw Error("请先设置 UD_PI_HOME");
const child = spawn(
  process.execPath,
  [
    join(home, "dist", "bundle", "cli.js"),
    "--mode",
    "rpc",
    "--no-session",
    "--no-context-files",
    "--no-prompt-templates",
    "--no-mcp",
    "--no-skills",
    "--tools",
    "web_*,knowledge_lookup",
  ],
  { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
);
const ended = once(child, "close");
child.stderr.pipe(process.stderr);
const stream = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
let index = 0;
async function send(message?: string, clipOnly?: string) {
  const id = String(++index);
  const type = message ? "prompt" : "get_state";
  child.stdin.write(JSON.stringify({ id, type, message }) + "\n");
  let text = "",
    modelText = "",
    reply: any,
    settled = false;
  const tools: string[] = [];
  for (;;) {
    const line = await stream.next();
    if (line.done) throw Error("Pi 已提前退出");
    const e = JSON.parse(line.value);
    if (e.type === "extension_error") throw Error(line.value);
    if (e.type === "extension_ui_request" && e.method === "notify") {
      if (e.notifyType === "error") throw Error(e.message);
      text += e.message;
    }
    if (e.type === "response" && e.id === id) {
      assert.ok(e.success, e.error);
      reply = e.data;
    }
    if (e.type === "agent_settled") settled = true;
    if (e.type === "tool_execution_start") {
      assert.match(e.toolName, /^web_/);
      if (clipOnly) {
        assert.match(e.toolName, /^web_(open|find)$/);
        assert.equal(e.args.url, clipOnly);
      }
      tools.push(e.toolName);
    }
    if (e.type === "tool_execution_end" && e.isError) throw Error(JSON.stringify(e.result));
    if (e.type === "message_end" && e.message.role === "assistant") {
      if (e.message.stopReason === "error") throw Error(e.message.errorMessage);
      modelText = e.message.content
        .filter((v: any) => v.type === "text")
        .map((v: any) => v.text)
        .join("");
      text += modelText;
    }
    if (reply && (reply.disposition !== "started" || settled)) return { text, tools, reply, modelText };
  }
}
async function check(message: string, re: RegExp) {
  const { text } = await send(message);
  assert.match(text, re);
  console.log("通过", message, text.split("\n")[0].slice(0, 75));
  return text;
}
try {
  const { model } = (await send()).reply;
  assert.ok(isUdModel(model));
  console.log(model.provider, model.id);
  await check("/web status", /web_search.*web_research/);
  await check("/web off", /未启用/);
  await check("/web on", /已启用/);
  await check("/web open https://docs.pi.dev/latest/cli", /Command Line/);
  await check("/web find W1 Default enabled tools", /read.*bash.*edit.*write/);
  await check("/web links W1", /W1\.1/);
  await check("/web open W1.1", /读取时间/);
  await check("/web open https://www.gov.cn/", /中国政府网/);
  await check(
    "/web open https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
    /Dummy PDF file/,
  );
  await check("/web render https://quotes.toscrape.com/js/", /动态渲染[\s\S]*Albert Einstein/);
  await check("/web table https://quotes.toscrape.com/ .quote 作者=.author,标签=.tag", /已提取 10 行数据/);
  const saved = await check("/web save", /已保存 1 页/);
  const folder = saved.trim().split("\n").at(-1)!;
  const tsv = readFileSync(join(folder, "records.tsv"), "utf8");
  assert.equal(tsv.split("\r\n").length, 11);
  assert.ok(tsv.includes("Albert Einstein"));
  console.log("表格导出", folder);
  const crawled = await check(
    "/web crawl https://quotes.toscrape.com/ 3 toscrape.com/page/ 2",
    /成功读取 3 页/,
  );
  assert.ok(crawled.includes("toscrape.com/page/3/"));
  const guide = await check("/web search Python asyncio TaskGroup 官方文档", /https?:\/\/.*python/i);
  assert.match(guide, /\nhttps:\/\/docs\.python\.org\/3\/library\/asyncio-task\.html\n[^\n]* · 原文 · /);
  await check("/web mode deep", /模式 deep/);
  await check(
    "/web research Python asyncio TaskGroup documentation | Python asyncio 官方文档",
    /Q1 .*Q2 [\s\S]*成功读取 [1-4] 页/,
  );
  await check("/web evidence", /TaskGroup documentation → W\d+/);
  await check("/web mode auto", /模式 auto/);
  await check("/web clear", /清空/);
  await check("/web evidence", /暂无证据/);
  await check("/web clip https://example.org/report 公开摘录\n样品数为 10 个", /用户摘录，未核实原站/);
  const copies = await check("/web sources", /用户摘录/);
  const clipId = copies.match(/\[(W\d+)\] 用户摘录/)?.[1];
  assert.ok(clipId);
  await check("/web find " + clipId + " 样品数", /用户摘录，未核实原站[\s\S]*L2 样品数为 10 个/);
  await check("/web clear", /清空/);
  if (process.env.PI_WEB_TEST_ROUTES === "1") {
    await check("/web kb", /linux\.do[\s\S]*hackernews/i);
    await check("/web open https://news.ycombinator.com/", /Hacker News[\s\S]*读取时间/);
    await check("/web kb Hacker News", /定向查阅 · hackernews/);
    const forum = await check("/web kb linux.do", /定向查阅 · linux\.do|已匹配 linux\.do.*未核实[\s\S]*要求验证/);
    if (forum.includes(" · profile · ")) {
      assert.match(forum, /https:\/\/github.com\/linux-do[\s\S]*主站正文未核实[\s\S]*Where possible begins/i);
    }
    console.log("社区读取状态", forum.split("\n").slice(0, 4).join(" "));
    const total = randomInt(1000, 10000);
    const note = await check("/web clip https://example.org/test 合成测试摘录\n样品数为 " + total + " 个", /用户摘录/);
    const ref = note.match(/W\d+/)?.[0];
    assert.ok(ref);
    const local = await send(
      "不要联网。请用 web_find 在最新的用户摘录中查找“样品数”，只回答样品数、来源为用户摘录和行号。", ref,
    );
    assert.ok(local.tools.length > 0 && local.modelText.includes(String(total)));
    assert.match(local.modelText, /用户摘录|用户提供/);
    assert.match(local.modelText, /L2|第\s*2\s*行/);
    console.log("离线摘录核对通过", ref, local.tools);
    await check("/web clear", /清空/);
  }
  const answer = await send(
    "请实际打开 https://docs.pi.dev/latest/cli ，用页内查找核对 Default enabled tools，告诉我默认四个工具，附文档链接。仅两句话。",
  );
  console.log("模型工具调用", answer.tools.join(", "), "回答", answer.text);
  assert.ok(answer.tools.includes("web_open") || answer.tools.includes("web_find"));
  for (const s of ["read", "bash", "edit", "write", "https://docs.pi.dev/latest/cli"])
    assert.ok(answer.modelText.includes(s), s);
} finally {
  child.stdin.end();
  await ended;
}
