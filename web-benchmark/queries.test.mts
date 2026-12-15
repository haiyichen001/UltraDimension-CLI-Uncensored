import test from "node:test";
import assert from "node:assert/strict";
import { checkArgs, invalidQuery } from "./queries.ts";
const q = "某个研究项目，何时首次发布？";
test("允许事实性检索和官网，拒绝整题和日志仓库", () => {
  assert.ok(checkArgs({ query: "xbench 发布日期" }, q));
  assert.ok(checkArgs({ url: "https://xbench.org/about" }, q));
  assert.equal(checkArgs({ query: "xbench-evals" }, q), false);
  assert.equal(checkArgs({ url: "https://example.org/xbench%2Devals" }, q), false);
  assert.ok(invalidQuery("前缀" + encodeURIComponent(q), q));
  assert.ok(invalidQuery(q.replace("，", " "), q));
  assert.ok(invalidQuery("研究A+B？", "研究A+B？"));
  assert.equal(checkArgs({ queries: ["某个研究项目", "何时首次发布？"] }, q), false);
});
test("短英文关键词组合允许超过 85 个字符，拦截整段复制", () => {
  const term =
    "international conference proceedings university department computer graphics publication year";
  assert.ok(term.length > 85);
  assert.equal(invalidQuery(term, q), false);
  assert.ok(invalidQuery("long ".repeat(24), q));
  assert.ok(invalidQuery("过长".repeat(32), q));
});
