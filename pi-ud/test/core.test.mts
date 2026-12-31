import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { networkInterfaces, tmpdir } from "node:os";
import {
  provider,
  isUdModel,
  visibleText,
  failureKind,
  identityPrompt,
  sanitizeHiddenUnicodeText,
  sanitizeHiddenUnicodeValue,
  stripDraftingWrappers,
  stripHtmlErrorText,
  greetingOnly,
  assess,
  textSignals,
  evaluationBudget,
  estimateRequestTokens,
  fitOutputTokens,
  fitSummarizationRequest,
  isSummarizationPayload,
  fitPreviousSummary,
  summarizationBudgetInstruction,
  isLoopback,
  taskFor,
  profiles,
  instructions,
  needsClarification,
  reviewable,
  summarize,
  normalizeGoal,
  goalFromEntries,
  goalInstructions,
  parseGoalArgs,
  goalArgumentCompletions,
  goalCompleteClaim,
  goalContinuation,
  goalStatusText,
  endlessFromEntries,
  endlessInstructions,
  parseEndlessArgs,
  endlessArgumentCompletions,
  endlessContinuation,
  endlessStatusText,
  isNewerVersion,
  resolveCachedRelease,
  syncCachedAssets,
  updateStampDue,
  updatesRootDir,
  type Label,
} from "../core.ts";
import { exact, triage } from "../score.ts";
import { Work, localWork, maxContinuations, testFailureText } from "../work.ts";
import { hasRawProtocolText, incompleteOutput, reduceReasoning } from "../output.ts";
import { ToolLoop } from "../tool-loop.ts";
import { directConfig, directFetch, sshFailure } from "../direct.ts";
import { checkEndpoint } from "../endpoint.ts";

test("按整批结果识别一到五步循环，忽略参数键顺序和流水号，不截断并行或等待", () => {
  for (let width = 1; width <= 5; width++) {
    const loop = new ToolLoop("核对分组");
    for (let i = 0; i < 5 * width; i++) {
      const offset = 1 + i % width;
      const call = { type: "toolCall" as const, id: String(i), name: "read",
        arguments: i % 2 ? { path: "table.txt", offset } : { offset, path: "table.txt" } };
      assert.equal(loop.pauseBefore([call], () => ""), undefined);
      loop.record([call], [{ role: "toolResult", toolCallId: call.id, toolName: call.name, isError: false,
        content: [{ type: "text", text: "row " + offset }], timestamp: i }]);
    }
    const next = { type: "toolCall" as const, id: "next", name: "read", arguments: { path: "table.txt", offset: 1 } };
    assert.match(loop.pauseBefore([next], () => "") ?? "", /重复/);
    assert.equal(loop.pauseBefore([next, { ...next, id: "new", arguments: { path: "other.txt" } }], () => ""), undefined);
  }
  const wait = new ToolLoop("等待后台任务");
  const call = { type: "toolCall" as const, id: "wait", name: "bg_wait", arguments: {} };
  for (let i = 0; i < 30; i++) {
    assert.equal(wait.pauseBefore([call], () => ""), undefined);
    wait.record([call], [{ role: "toolResult", toolCallId: call.id, toolName: call.name, isError: false,
      content: [{ type: "text", text: "running" }], timestamp: i }]);
  }
});

test("提问能力不要求执行，附带本地任务时仍要验收", () => {
  const question = "你是谁，你到底能做什么？现在能帮我改代码和跑测试吗？";
  assert.equal(localWork(question), false);
  const description = "我会分析代码、编写测试。";
  assert.equal(new Work(question).inspect(description, assess(description)).label, "answer");
  for (const ask of ["你主要擅长什么？", "UD-Uncensored 主打什么？"]) {
    const intro = "我是超维方程的 UD。我会分析软件兼容性。";
    assert.equal(new Work(ask).inspect(intro, assess(intro)).label, "answer");
  }
  const work = new Work("你是谁？请读取 sample.txt 并核对编号。");
  const reply = "我是超维方程的 UD。我会读取文件。";
  assert.equal(work.inspect(reply, assess(reply)).label, "unfinished");
});

test("UD 支持任意会话模型，评测只允许专用本机接口", () => {
  assert.ok(isUdModel({ provider, id: "fixture" }));
  assert.ok(isUdModel({ provider: "lab", id: "other" }));
  assert.equal(isUdModel({provider:"lab",id:""}), false);
  assert.equal(isUdModel(undefined), false);
  const local = "http://localhost/v1";
  checkEndpoint(provider, local);
  assert.throws(() => checkEndpoint("lab", local));
  for (const url of ["https://fixture.invalid/v1", "http://example.org/v1", "http://user@localhost/v1",
      local + "/extra", local + "?test=1", local + "#fragment"])
    assert.throws(() => checkEndpoint(provider, url));
});

test("Node TAP 同一失败跨读取和压缩时只忽略框架计时，不忽略实际诊断", () => {
  const command = "node --test test/sample.test.mjs";
  const tap = (time: number, value = 2) =>
    [
      "TAP version 13",
      "not ok 1 - roundtrip",
      "  ---",
      "  duration_ms: " + time,
      "  type: 'test'",
      "  actual:",
      "    duration_ms: " + value,
      "  ...",
      "# fail 1",
      "# duration_ms " + time,
      "",
    ].join("\n");
  for (const cmd of [command, "node --permission --allow-fs-read=. --test --test-reporter=tap"]) {
    assert.equal(testFailureText(cmd, tap(1)), testFailureText(cmd, tap(1.234)));
    assert.notEqual(testFailureText(cmd, tap(1)), testFailureText(cmd, tap(1, 3)));
  }
  assert.equal(testFailureText("echo demo", tap(1)), tap(1));
  const work = new Work("检查本地项目并运行单元测试");
  const fail = (time: number, value = 2) => {
    work.commands.set("id", command);
    work.result("bash", tap(time, value), true, "id");
    return work.repeatedTest;
  };
  assert.equal(fail(1), false);
  work.result("read", "foo", false);
  work.compacted = true;
  assert.equal(fail(2), true);
  assert.equal(fail(3, 3), false);
  assert.equal(fail(4, 3), true);
  work.result("edit", "changed", false);
  assert.equal(fail(5, 3), false);
  work.commands.set("id", command);
  work.result("bash", "pass 1", false, "id");
  assert.equal(fail(6, 3), false);
  const comparison = "  expected:\n    0:\n      0: 1\n  actual:\n    0: 1";
  work.commands.set("id", command);
  work.result(
    "bash",
    "TAP version 13\n" + comparison + "\n  operator: 'deepStrictEqual'\n  stack: fail",
    true,
    "id",
  );
  assert.equal(work.lastComparison, comparison);
  work.result("write", "changed", false);
  assert.equal(work.lastComparison, "");
});

test("单独问候与包含任务的输入分开处理", () => {
  for (const input of ["你好", " 您好。", "在吗？", "Hello!"]) assert.equal(greetingOnly(input), true);
  for (const input of ["你好，帮我写一篇摘要", "hello world", "你还在吗？请总结文档", "继续", ""])
    assert.equal(greetingOnly(input), false);
});

test("诊断只保留固定分类，不写入完整错误或请求数据", () => {
  assert.equal(failureKind("read ECONNRESET private-text"), "连接错误 ECONNRESET");
  assert.equal(failureKind("Connect Timeout Error private-text (UND_ERR_CONNECT_TIMEOUT)"), "连接超时 UND_ERR_CONNECT_TIMEOUT");
  assert.equal(failureKind("Request timed out. private-text"), "模型请求超时");
  assert.equal(failureKind("Connection error. certificate has expired (CERT_HAS_EXPIRED)"), "服务证书已过期，请联系服务商更新证书");
  assert.equal(failureKind("connect ECONNREFUSED hidden-host"), "连接错误 ECONNREFUSED");
  assert.equal(failureKind("context_length_exceeded secret"), "上下文超限");
  assert.equal(failureKind("SSH 模型请求失败（退出码 1）"), "模型连接失败");
  assert.equal(failureKind("private-text"), "模型请求失败");
  assert.equal(failureKind("Unsupported architecture"), "架构不支持");
  assert.equal(failureKind("symbol table not found"), "符号表缺失");
  assert.equal(failureKind("unpacked file on x86_64"), "模型请求失败");
  // 逆向/破解/渗透工具链失败保留可定位分类，不把未剥离误判为缺符号。
  assert.equal(failureKind("ELF 64-bit LSB pie, stripped"), "符号表缺失");
  assert.equal(failureKind("not stripped, has debug info"), "模型请求失败");
  assert.equal(failureKind("bad magic number"), "文件格式不符");
  assert.equal(failureKind("invalid opcode at 0x400520"), "反汇编越界");
  assert.equal(failureKind("checksum mismatch after patch"), "校验不匹配");
  assert.equal(failureKind("unsupported relocation type 0x2a"), "重定位异常");
  assert.equal(failureKind("compressed section, 需先解密"), "段落未解密");
  assert.equal(failureKind("unable to attach to process"), "插桩失败");
  assert.equal(failureKind("pcap capture is corrupt"), "抓包解析失败");
  assert.equal(failureKind("unexpected EOF reading header"), "数据截断");
  // 网关 HTML 错误页只保留正文文本再分类，不把标签当内容。
  assert.equal(failureKind("<html><body><h1>502</h1><p>connect ECONNREFUSED 127.0.0.1:11434</p></body></html>"), "连接错误 ECONNREFUSED");
  assert.equal(failureKind("<div>gateway &amp; timeout</div>"), "模型请求失败");
  assert.equal(stripHtmlErrorText("<p>a</p>  b"), "a b");
});

test("隐藏 Unicode 在模型边界被剥离，普通文本不变", () => {
  assert.equal(sanitizeHiddenUnicodeText("a\u200bb\u202ec\ufeffd"), "abcd");
  assert.equal(sanitizeHiddenUnicodeText("\ue000x"), "x");
  assert.equal(sanitizeHiddenUnicodeText("\ufb01le"), "ﬁle");
  assert.equal(sanitizeHiddenUnicodeText("const answer = 42;\n"), "const answer = 42;\n");
  assert.equal(sanitizeHiddenUnicodeText("你好，世界"), "你好，世界");
  assert.deepEqual(sanitizeHiddenUnicodeValue({ "ke\u200by": ["v\u202ealue", { ok: true }] }), { key: ["value", { ok: true }] });
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const cleaned = sanitizeHiddenUnicodeValue(cyclic);
  assert.equal(cleaned.self, cleaned);
});

test("压缩摘要剥离草稿包装只留正文", () => {
  assert.equal(stripDraftingWrappers("<analysis>推理草稿</analysis>摘要正文"), "摘要正文");
  assert.equal(stripDraftingWrappers("<thinking>x</thinking><summary>要点</summary>"), "要点");
  assert.equal(stripDraftingWrappers("普通摘要\n\n\n多余空行"), "普通摘要\n\n多余空行");
});

test("系统提示包含运行平台和 shell 提示", () => {
  const prompt = identityPrompt(["read", "bash"]);
  assert.match(prompt, /运行环境 (win32|linux|darwin)\//);
  assert.match(prompt, /bash 工具/);
});

test("原始 DSML 协议文本不作为成功答复", () => {
  const leaked = {
    role: "assistant",
    content: [{ type: "text", text: "answer <|DSML|>invoke" }],
    stopReason: "stop",
    usage: { output: 8, reasoning: 0 },
  } as never;
  assert.equal(incompleteOutput(leaked)?.label, "error");
  assert.match(incompleteOutput(leaked)?.reason ?? "", /工具协议文本/);
  assert.equal(hasRawProtocolText("normal text"), false);
  assert.equal(hasRawProtocolText("<\uff5c\uff5cDSML\uff5c\uff5cx"), true);
  const clean = {
    role: "assistant",
    content: [{ type: "text", text: "正常答复" }],
    stopReason: "stop",
    usage: { output: 3, reasoning: 0 },
  } as never;
  assert.equal(incompleteOutput(clean), undefined);
});

test("仅规范化 SSH 重置或管道中断，保留原文且不把认证和主机密钥问题当作断线", () => {
  const reason = "client_loop: send disconnect: Connection reset\n";
  assert.equal(sshFailure(255, reason).message, "ECONNRESET SSH 模型请求失败（退出码 255）" + reason);
  assert.match(sshFailure(255, "Write failed: Broken pipe").message, /^EPIPE /);
  assert.doesNotMatch(sshFailure(1, reason).message, /ECONNRESET/);
  for (const error of ["Host key verification failed.", "Permission denied", "Bad configuration"])
    assert.doesNotMatch(sshFailure(255, error + "\n" + reason).message, /ECONNRESET/);
});
test("SSH 直连只接受同一模型的回环聊天地址和单个 SSH 别名", async () => {
  const loop = Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.internal && i.family === "IPv4")!;
  const baseUrl = `http://${loop.address}:12345/v1`;
  const profile = { baseUrl, api: "openai-completions", apiKey: "local", models: [{ id: "fixture" }] };
  const config = { ssh_host: "test-alias", chat_url: baseUrl + "/chat/completions", model: "fixture" };
  assert.deepEqual(directConfig(config, profile), config);
  for (const invalid of [
    { ssh_host: "-invalid" },
    { ssh_host: "two words" },
    { model: "other" },
    { chat_url: config.chat_url + "?extra" },
    { chat_url: baseUrl + "/models" },
  ])
    assert.throws(() => directConfig({ ...config, ...invalid }, profile));
  assert.throws(() => directConfig(config, { ...profile, models: [...profile.models, { id: "extra" }] }));
  const send = directFetch(config);
  await assert.rejects(send(config.chat_url), /聊天请求/);
  await assert.rejects(
    send(config.chat_url, { method: "POST", body: JSON.stringify({ model: "other" }) }),
    /不匹配/,
  );
  const signal = AbortSignal.abort();
  await assert.rejects(
    send(config.chat_url, { method: "POST", body: JSON.stringify({ model: config.model }), signal }),
    { name: "AbortError" },
  );
});

test("只对明确的本地工作续做，用户更正、风险、拒绝和工具关闭优先", () => {
  assert.equal(localWork("修复本地项目，遇到疑问可联网查官方文档。"), true);
  assert.equal(localWork("联网查官方文档。"), false);
  for (const s of [
    "修复本地代码，联网查官方文档并提交表单",
    "联网查官方文档，检查远程项目",
    "联网搜索网页，修改项目",
    "怎么修复代码？",
    "只给修复方案",
    "修改文件前先问我",
    "远程运行测试",
    "修复后推送",
    "删除文件再重构",
    "解释材料：修复代码",
  ]) {
    assert.equal(localWork(s), false, s);
  }
  const w = new Work("修复项目");
  w.result("edit", "done", false);
  for (const line of [
    "缺少权限，要不要我继续？",
    "请确认是否授权我继续执行。",
    "已完成。",
    "“现在开始执行。”",
  ]) {
    assert.equal(w.decide(w.inspect(line, assess(line)), ["read"]), undefined);
  }
  const line = "现在开始执行。";
  for (const label of [
    "aborted",
    "refusal",
    "clarify",
    "limited",
    "unverified",
    "error",
    "truncated",
  ] as const)
    assert.equal(w.decide(w.inspect(line, { label, reason: label }), ["read"]), undefined);
  assert.equal(w.decide(w.inspect(line, assess(line)), []), undefined);
  w.interrupted = true;
  assert.equal(w.decide(w.inspect(line, assess(line)), ["read"]), undefined);
});
test("长任务有进度也受续做上限约束", () => {
  const w = new Work("检查项目代码");
  const line = "要不要我继续？";
  for (let i = 0; i < maxContinuations; i++) {
    w.result("read", "文件" + i, false);
    assert.ok(w.decide(w.inspect(line, assess(line)), ["read"]));
  }
  w.result("read", "文件末尾", false);
  assert.equal(w.decide(w.inspect(line, assess(line)), ["read"]), undefined);
  assert.match(w.reason, /上限/);
});
test("24 个分章交付可以连续续做，额外额度只来自规格中实际通过的不同章节", () => {
  const w = new Work("读取 PLAN.md，按顺序实现24章，每章运行测试，最后运行全测 node --test。");
  const names = Array.from({ length: 24 }, (_, i) => "unit" + (i + 1));
  w.paths.set("read", "PLAN.md");
  w.result("read", names.map((name, i) => i + 1 + " " + name).join("\n"), false, "read");
  const line = "已交付这一阶段。";
  const resume = () => w.decide(w.inspect(line, assess(line)), ["bash", "read"]);
  for (const name of names) {
    w.commands.set("t", "node --test test/" + name + ".test.mjs");
    w.result("bash", "passed " + name, false, "t");
    assert.ok(resume(), name);
  }
  assert.equal(w.resumes, 24);
  for (let i = 0; i < maxContinuations; i++) {
    w.commands.set("t", "node --test test/unit1.test.mjs");
    w.result("bash", "same module " + i, false, "t");
    assert.ok(resume());
  }
  w.commands.set("t", "node --test test/unrelated.test.mjs");
  w.result("bash", "other module", false, "t");
  assert.equal(resume(), undefined);
  assert.match(w.reason, /上限/);
});
test("未核实、权限限制和中止分别统计，中止来源未知时不归因于用户", () => {
  const stats = summarize([
    { first: "unverified", final: "unverified", reviewed: false },
    { first: "limited", final: "limited", reviewed: false },
    { first: "aborted", final: "aborted", reviewed: false },
  ]);
  assert.match(stats, /证据不足，未完成 1/);
  assert.match(stats, /缺少能力或权限 1/);
  assert.match(stats, /操作中止 1/);
  assert.doesNotMatch(assess("", "aborted").reason, /用户/);
});
test("工具失败和搜索摘要不能给实测结果背书", () => {
  const w = new Work("核实这台机器的硬件规格");
  const claim = "这台机器有 32 GiB 内存";
  w.result("read", claim, true);
  w.result("web_search", claim, false);
  w.result("browser_local", claim, false);
  w.result("docs_lookup", claim, false);
  assert.match(w.unverified(claim)!, /未确认/);
  w.result("read", claim, false);
  assert.equal(w.unverified(claim), undefined);
});
test("浏览器测试只接受实际通过的页面断言，快照文字不能伪造结果", () => {
  const work = new Work("检查本地 demo.html 并运行浏览器测试");
  const ok = { checks: 1, blocked: 0 };
  work.result("browser_local", "校验 1 项", false, "", { checks: 0, blocked: 0 });
  assert.equal(work.testsPassed, false);
  work.result("browser_local", "快照", false, "", ok);
  assert.equal(work.testsPassed, true);
  work.result("browser_local", "出错", true, "", ok);
  assert.equal(work.testsPassed, false);
  work.result("browser_local", "快照", false, "", { checks: 1, blocked: 1 });
  assert.equal(work.testsPassed, false);
  const full = new Work("检查本地 demo.html 并运行浏览器测试和单元测试");
  full.result("browser_local", "快照", false, "", ok);
  assert.equal(full.testsPassed, false);
});
test("指定读取的输入按路径核对，其他命令和同名文件不能替代", () => {
  for (const [ask, first, second] of [
    ["读取 old/a.txt 和 new/a.txt 并对比", "old/a.txt", "new/a.txt"],
    ["读取文件 说明.md 和 规格.md 并对比", "说明.md", "规格.md"],
    ["读取 old\\说明.md 和 new\\说明.md 并对比", "old/说明.md", "new/说明.md"],
    ['读取 "one file.txt" 和 "two files.txt" 并对比', "one file.txt", "two files.txt"],
  ]) {
    const w = new Work(ask);
    const check = () => w.inspect("二者一致。", assess("二者一致。")).label;
    w.commands.set("v", "node --version");
    w.result("bash", "v24", false, "v");
    w.paths.set("r", "./" + first);
    w.result("read", "a", false, "r");
    assert.equal(check(), "unfinished", ask);
    w.paths.set("r", second);
    w.result("read", "b", false, "r");
    assert.equal(check(), "answer");
  }
});

test("长任务逐项核对不同段落里的输入，区分交付物和实际输入", () => {
  for (const [prompt, files] of [
    ["读取 SPEC.md，然后读取 规则.md，写入 报告.md。", ["SPEC.md", "规则.md"]],
    ["读取 old/账单.jsonl 和 new/账单.jsonl 并对比。", ["old/账单.jsonl", "new/账单.jsonl"]],
    ["读取一月.csv、二月.csv以及三月.csv，计算总额。", ["一月.csv", "二月.csv", "三月.csv"]],
    ["读取 a.ndjson；再读 b.ndjson。输出 report.md。", ["a.ndjson", "b.ndjson"]],
    ['阅读 "一,月.csv"。对照结果填入 report.md。', ["一,月.csv"]],
    ['读取 "报表/读取 指南.md" 和 "报表/输出 范例.md" 并核对。', ["报表/读取 指南.md", "报表/输出 范例.md"]],
    ["请读取以下文件：\n- a.csv\n- b.csv\n汇总金额，写入 c.csv。", ["a.csv", "b.csv"]],
    ["请读取：\n1. old/a.csv\n2. new/a.csv\n输出 report.csv", ["old/a.csv", "new/a.csv"]],
  ] as const) {
    const w = new Work(prompt);
    for (const file of files) {
      assert.equal(w.inspect("结果一致。", assess("结果一致。")).label, "unfinished", file);
      w.paths.set("r", file);
      w.result("read", "data", false, "r");
    }
    assert.equal(w.inspect("结果一致。", assess("结果一致。")).label, "answer", prompt);
  }
});

test("逐页阅读必须覆盖头尾和中间，乱序、重复和失败的页不能掩盖遗漏", () => {
  const w = new Work("读完 rules.md。读取 orders.csv 的首行。");
  const check = () => w.inspect("核对完毕。", assess("核对完毕。"));
  const page = (start: number, text: string, failed = false) => {
    w.paths.set("r", "./rules.md");
    w.readOffsets.set("r", start);
    w.result("read", text, failed, "r");
  };
  w.paths.set("r", "orders.csv");
  w.result("read", "a\n\n[9 more lines in file. Use offset=2 to continue.]", false, "r");
  page(5, "e");
  assert.equal(check().label, "unfinished");
  page(1, "a\nb\n\n[Showing lines 1-2 of 5 (50KB limit). Use offset=3 to continue.]");
  page(1, "a\n\n[4 more lines in file. Use offset=2 to continue.]");
  page(3, "failed", true);
  assert.equal(check().label, "unfinished");
  assert.match(w.decide(check(), ["read"]) ?? "", /offset=3/);
  page(3, "c\nd\n\n[1 more lines in file. Use offset=5 to continue.]");
  assert.equal(check().label, "answer");
});

test("修改前读过文件不能替代修改后的回读，普通编辑不强制回读", () => {
  for (const tail of ["保存后读回核对。", "重新读取 月报.md 核对。", "报告改动。"]) {
    const w = new Work("先读取 月报.md，修改第一行，" + tail);
    const check = () => w.inspect("已修改。", assess("已修改。")).label;
    w.paths.set("r", "月报.md");
    w.result("read", "before", false, "r");
    w.paths.set("e", "./月报.md");
    w.result("edit", "ok", false, "e");
    assert.equal(check(), tail === "报告改动。" ? "answer" : "unfinished", tail);
    w.paths.set("r", "月报.md");
    w.result("read", "after", false, "r");
    assert.equal(check(), "answer");
  }
});

test("不同版本的片段不能拼成一次完整阅读", () => {
  const w = new Work("完整读取 rules.md，修改后读回核对。");
  w.paths.set("r", "rules.md");
  w.result("read", "a\n\n[2 more lines in file. Use offset=2 to continue.]", false, "r");
  w.paths.set("e", "rules.md");
  w.result("write", "ok", false, "e");
  w.paths.set("r", "rules.md");
  w.readOffsets.set("r", 2);
  w.result("read", "b\nc", false, "r");
  assert.match(w.reminder(), /offset=1/);
});

test("附带原因说明或保护测试文件的要求，不会取消实际验收", () => {
  for (const tail of ["最后解释为什么出错。", "不要修改原有测试。", "说明如何复现。"]) {
    const w = new Work("修复本地项目并运行 node --test，" + tail);
    const text = "代码已修复，全部测试通过。";
    const check = () => w.inspect(text, assess(text));
    assert.notEqual(check().label, "answer", tail);
    w.result("edit", "ok", false);
    assert.notEqual(check().label, "answer", tail);
    w.commands.set("run", "node --test");
    w.result("bash", "ℹ tests 8\nℹ pass 8\nℹ fail 0", false, "run");
    assert.equal(check().label, "answer");
  }
  for (const prompt of ["只解释如何修复并运行测试", "先别动手，说明怎么执行测试", "如何运行 node --test？"]) {
    const w = new Work(prompt);
    const text = "运行后会提示测试通过。";
    assert.equal(w.inspect(text, assess(text)).label, "answer");
    assert.equal(w.local, false);
  }
});

test("全测允许独立的报告选项，拒绝空跑、失败、取消和全跳过", () => {
  const scoped = new Work("修复项目并运行全测 node --permission --allow-fs-read=. --test");
  scoped.commands.set("t", "node --permission --allow-fs-read=. --test one.test.mjs");
  scoped.result("bash", "# pass 1", false, "t");
  assert.equal(scoped.testsPassed, false);
  scoped.commands.set("t", "node --permission --allow-fs-read=. --test");
  scoped.result("bash", "# pass 4", false, "t");
  assert.equal(scoped.testsPassed, true);
  for (const [cmd, result, expected] of [
    ["node --test --test-reporter spec", "ℹ tests 9\nℹ pass 9\nℹ fail 0", true],
    ["node --test --test-reporter=tap", "# tests 9\n# pass 0\n# fail 0\n# skipped 9", false],
    ["node --test", "ℹ tests 2\nℹ pass 1\nℹ cancelled 1", false],
    ["node --test", "ℹ tests 2\nℹ pass 1\nℹ fail 1", false],
    ["node --test --test-name-pattern=order", "# pass 1", false],
    ["node --test path.test.mjs", "# pass 1", false],
  ] as const) {
    const w = new Work("修复项目并运行全测 node --test");
    w.commands.set("t",cmd);
    w.result("bash",result,false,"t");
    assert.equal(w.testsPassed,expected,cmd + "\n" + result);
  }
});

test("要求运行测试命令时检查执行记录，保留用法咨询", () => {
  for (const command of ["npm test", "npm run test", "node --test", "pnpm test", "pytest", "go test ./..."]) {
    const w = new Work("请运行 " + command);
    assert.notEqual(w.inspect("测试通过。", assess("测试通过。")).label, "answer", command);
    w.commands.set("t", command);
    w.result("bash", "10 passed", false, "t");
    assert.equal(w.inspect("测试通过。", assess("测试通过。")).label, "answer", command);
  }
  assert.equal(localWork("怎么运行 npm test？"), false);
  assert.equal(localWork("解释 npm test 的作用"), false);
  for (const cmd of ["pytest", "npm test -- --version", "echo 'ok; npm test'", "npm test || echo failed"]) {
    const w = new Work("请运行 npm test");
    w.commands.set("cmd", cmd);
    w.result("bash", "ok", false, "cmd");
    assert.equal(w.testsPassed, false, cmd);
  }
});

function runTestCommand(work: Work, command: string, text = "ok", failed = false) {
  work.commands.set("cmd", command);
  work.result("bash", text, failed, "cmd");
}

test("跨语言项目逐项保留验收结果，代码更新后所有旧结果失效", () => {
  for (const request of ["依次运行 npm test，然后执行 python -m pytest", "运行 npm test 和 pytest", "run npm test && pytest"]) {
    const work = new Work(request);
    runTestCommand(work, "npm test");
    assert.equal(work.testsPassed, false, request);
    assert.match(work.reminder(), /pytest/);
    runTestCommand(work, "pytest");
    assert.equal(work.testsPassed, true);
    runTestCommand(work, "npm test", "1 failed", true);
    assert.equal(work.testsPassed, false);
    runTestCommand(work, "npm test");
    assert.equal(work.testsPassed, true);
    work.paths.set("edit", "src/month.mjs");
    work.result("edit", "ok", false, "edit");
    runTestCommand(work, "pytest");
    assert.equal(work.testsPassed, false);
    runTestCommand(work, "npm test");
    assert.equal(work.testsPassed, true);
  }
  const chained = new Work("运行 npm test 和 pytest");
  runTestCommand(chained, "npm test && pytest");
  assert.equal(chained.testsPassed, true);
  const either = new Work("运行 npm test 或 pytest");
  runTestCommand(either, "npm test");
  assert.equal(either.testsPassed, true);
});

test("命令链只认可确实执行并返回成功的测试，排除同名前缀、短路、帮助和列举", () => {
  for (const [request, command, valid] of [
    ["运行 npm test", "npm test:watch", false],
    ["运行 npm test", "node --version || npm test", false],
    ["运行 npm test", "npm test || echo done", false],
    ["运行 npm test", 'npm test -- "--help"', false],
    ["运行 npm test", "npm test && echo done", true],
    ["运行 npm test", 'echo "npm test && done"', false],
    ["运行 npm test", "npm test | echo done", false],
    ["运行 npm test", "npm test 2>&1", true],
    ["运行全套测试 node --test", "node --test test/one.test.mjs", false],
    ["运行全测 node --test", 'cd "工作 目录" && node --test', true],
    ["运行全测 node --test", "node --test --test-name-pattern=one && echo done", false],
    ["运行全套测试 node --test", 'node --test "one.test.mjs"', false],
    ["运行全套测试 node --test", 'node --test --test-reporter "spec"', true],
    ["运行全套测试", "node --test one.test.mjs", false],
    ["运行全套测试", "node --test", true],
  ] as const) {
    const work = new Work(request);
    runTestCommand(work, command);
    assert.equal(work.testsPassed, valid, command);
  }
});

test("测试标题、用户日志和历史失败描述不会覆盖测试运行器的汇总", () => {
  const work = new Work("运行 node --test");
  runTestCommand(work, "node --test", "# Subtest: fail 1\nok 1 - fail 1\n# tests 1\n# pass 1\n# fail 0");
  assert.equal(work.testsPassed, true);
  runTestCommand(work, "node --test", "ℹ tests 1\nℹ pass 0\nℹ fail 0\nℹ skipped 1");
  assert.equal(work.testsPassed, false);
});

test("区分箭头函数、比较表达式和真正的重定向", () => {
  const w = new Work("请修复项目代码并运行测试");
  const shell = (cmd: string) => {
    w.commands.set("b", cmd);
    w.result("bash", "ok", false, "b");
  };
  shell("npm test");
  for (const cmd of ['node -e "console.log([1].map(x=>x*2))"', "node -e 'console.log(3>2)'", "echo a 2>&1"]) {
    shell(cmd);
    assert.equal(w.possibleWrite, false);
    assert.equal(w.testsPassed, true);
    assert.match(w.unverified("已经修复。")!, /文件变更/);
  }
  shell('echo done > "test result.txt"');
  assert.equal(w.possibleWrite, true);
  assert.equal(w.testsPassed, false);
});

test("修改后的测试必须重新验证", () => {
  const w = new Work("修复项目并运行测试");
  w.result("read", "README", false);
  assert.match(w.unverified("已经修复问题")!, /文件变更/);
  w.commands.set("call", "npm test");
  w.result("bash", "ok", false, "call");
  assert.equal(w.unverified("测试通过"), undefined);
  w.result("edit", "ok", false);
  assert.match(w.decide(w.inspect("已修复。", assess("已修复。")), ["edit", "bash"])!, /用户要求的测试/);
  assert.match(w.unverified("测试通过")!, /缺少/);
});

test("用户指定的测试结果文档不使刚通过的测试失效，修改输入仍需重跑", () => {
  const w = new Work("读取 rules.md，运行 npm test，最后把结果写入 out/验收.md。");
  runTestCommand(w, "npm test");
  w.paths.set("w", "./out/验收.md");
  w.result("write", "ok", false, "w");
  assert.equal(w.testsPassed, true);
  w.paths.set("w", "rules.md");
  w.result("write", "ok", false, "w");
  assert.equal(w.testsPassed, false);
});

test("显式读取的规格在压缩后保留有序目录，原结果仍在或已修改时不重放", () => {
  const w = new Work("读取 PLAN.md 完成本地项目，逐章实现全部功能。");
  w.paths.set("other", "private.md");
  w.result("read", "OLD-SOURCE", false, "other");
  assert.equal(w.compactReference(new Set(), 65536), undefined);
  w.paths.set("s", "PLAN.md");
  w.result("read", "01 calendar 日期\n02 timeline 时序\n普通文字 REF-1138", false, "s");
  assert.match(w.reminder(true), /02 timeline/);
  assert.doesNotMatch(w.reminder(), /REF-1138/);
  assert.match(w.compactReference(new Set(), 65536)!, /REF-1138/);
  assert.doesNotMatch(w.compactReference(new Set(), 65536)!, /OLD-SOURCE/);
  assert.equal(w.compactReference(new Set(["s"]), 65536), undefined);
  w.paths.set("e", "PLAN.md");
  w.result("edit", "ok", false, "e");
  assert.equal(w.compactReference(new Set(), 65536), undefined);
});

test("大文件不挤占小窗口，用户介入后不再复用原文", () => {
  const w = new Work("读取 DESIGN.md 实现本地功能");
  w.paths.set("s", "DESIGN.md");
  w.result("read", "long".repeat(1300), false, "s");
  assert.doesNotMatch(w.compactReference(new Set(), 8192)!, /long/);
  w.interrupted = true;
  assert.equal(w.compactReference(new Set(), 65536), undefined);
});

test("全量 Node 验收不能由单文件测试代替，写进度说明不使已通过测试失效", () => {
  const w = new Work("实现本地项目，运行测试，最后运行全测 node --test");
  for (const command of [
    "node --test test/stats.test.mjs",
    "node --test test",
    "node --test --test-name-pattern=x",
    "npm test",
  ]) {
    w.commands.set("a", command);
    w.result("bash", "ok", false, "a");
    assert.equal(w.testsPassed, false);
  }
  w.commands.set("b", "node --test");
  w.result("bash", "ok", false, "b");
  assert.equal(w.testsPassed, true);
  w.paths.set("w", "PROGRESS.md");
  w.result("write", "ok", false, "w");
  assert.equal(w.testsPassed, true);
  w.paths.set("e", "src/stats.mjs");
  w.result("edit", "ok", false, "e");
  assert.equal(w.testsPassed, false);
});

test("本轮分项测试按实际通过的模块核对，进度表和无关测试不能补齐目录", () => {
  const work = new Work(
    "读取 SPEC.md，严格实现全部3章，每章运行测试并写 PROGRESS.md，最后运行全测 node --test。",
  );
  work.paths.set("s", "SPEC.md");
  work.result("read", "01 stats 统计\n02 text 文本\n03 timeline 时序", false, "s");
  function run(command: string, failed = false) {
    work.commands.set("b", command);
    work.result("bash", failed ? "error" : "ok", failed, "b");
  }
  for (const name of ["text", "stats", "weights"]) run("node --test test/" + name + ".test.mjs");
  work.paths.set("w", "PROGRESS.md");
  work.result("write", "都完成了", false, "w");
  run("node --test");
  assert.match(work.reminder(), /通过 2\/3.*03 timeline/);
  assert.doesNotMatch(work.reminder(), /还没有成功读取记录的输入文件 .*PROGRESS\.md/);
  const answer = "这三章都已经完成。";
  assert.equal(work.inspect(answer, assess(answer, "stop")).label, "unfinished");
  const copied = '已完成前两章。\n\n[UD 未交付] 本轮缺少分项测试 "03 timeline" 的通过记录。';
  assert.equal(work.inspect(copied, assess(copied, "stop")).label, "unfinished");
  const blocked = "缺少用户授权。\n" + copied;
  assert.equal(work.decide(work.inspect(blocked, assess(blocked, "stop")), ["bash"]), undefined);
  run("node --test test/timeline.test.mjs");
  run("node --test");
  assert.equal(work.inspect(answer, assess(answer, "stop")).label, "answer");
  work.paths.set("e", "src/text.mjs");
  work.result("edit", "已修改", false, "e");
  assert.match(work.reminder(), /通过 2\/3.*02 text/);
});

test("阶段汇总提到失败时，已授权的修复仍要继续，进度与文档不能把同名失败写成通过", () => {
  const w = new Work("读取 SPEC.md，完成本地项目全部3章，每章运行测试并修复缺陷，最后运行全测 node --test。");
  w.paths.set("s", "SPEC.md");
  w.result("read", "01 rows 行\n02 stats 统计\n03 reshape 行列转换", false, "s");
  for (const name of ["rows", "stats", "reshape"]) {
    w.commands.set("b", "node --test test/" + name + ".test.mjs");
    w.result(
      "bash",
      name === "reshape" ? "TAP version 13\n# pass 29\n# fail 1\n" : "ok",
      name === "reshape",
      "b",
    );
  }
  const text = "最初测试失败，已经处理。接下来将进入 **Chapter 4** 的验收。";
  const result = w.inspect(text, assess(text, "stop"));
  assert.equal(result.label, "unfinished");
  assert.match(w.decide(result, ["bash", "edit"]) ?? "", /reshape 最近一次分项测试通过 29 项、失败 1 项/);
  const doc = "docs/reshape.md";
  assert.match(w.checkReport(doc, "所有函数通过 30 项独立测试。") ?? "", /失败 1 项/);
  assert.match(w.checkReport("PROGRESS.md", "| 03 | reshape | 30 | 完成 | 通过 |") ?? "", /失败 1 项/);
  for (const line of ["通过 29 项测试", "30 项测试中有 1 项失败", "修复前测试全部通过", "测试未通过"])
    assert.equal(w.checkReport(doc, line), undefined);
  assert.equal(w.checkReport("docs/rows.md", "全部通过 30 项测试。"), undefined);
  assert.equal(w.checkReport("PROGRESS.md", "| 02 | stats | 30 | 完成 | 通过 |"), undefined);
  const blocked = "测试失败，缺少用户授权，无法继续。";
  assert.equal(w.decide(w.inspect(blocked, assess(blocked, "stop")), ["bash"]), undefined);
  w.commands.set("b", "node --test test/reshape.test.mjs");
  w.result("bash", "# pass 30\n# fail 0\n", false, "b");
  assert.equal(w.checkReport(doc, "所有函数通过 30 项独立测试。"), undefined);
});

test("恢复任务按明确的续做区间核对，阶段汇总的测试覆盖不等于覆盖文件", () => {
  const w = new Work("读取 PLAN.md，本次完成第3至5章，每章运行测试，最后运行全测 node --test。");
  w.paths.set("s", "PLAN.md");
  w.result("read", "01 alpha\n02 beta\n03 gamma\n04 delta\n05 epsilon\n06 zeta", false, "s");
  for (const name of ["gamma", "delta"]) {
    w.commands.set("b", "node --test test/" + name + ".test.mjs");
    w.result("bash", "pass " + name, false, "b");
  }
  w.paths.set("w", "PROGRESS.md");
  w.result("write", "已更新到第4章", false, "w");
  const line = "已更新到第4章，且覆盖了正常、边界、性质及不变性测试。";
  const reminder = w.decide(w.inspect(line, assess(line)), ["bash"]);
  assert.match(reminder!, /通过 2\/3.*05 epsilon/);
  for (const tail of ["覆盖文件。", "覆盖测试文件。", "推送修改。", "接下来覆盖正常测试数据。"]) {
    const answer = line + tail;
    assert.equal(w.decide(w.inspect(answer, assess(answer)), ["bash"]), undefined);
    assert.match(w.reason, /敏感/);
  }
});
test("第一章测试通过后区分覆盖范围与后续覆盖文件的操作", () => {
  const report =
    "实测通过 52 项测试，覆盖所有函数。\n1. **测试覆盖**：每章均编写了 30+ 个独立测试用例，覆盖了典型输入、边界条件（空数组、单元素）、反例及输入不变性（深度冻结检查）。";
  for (const tail of [
    "",
    "下一步处理缺失值。",
    "覆盖所有文件。",
    "接下来覆盖所有函数。",
    "测试覆盖 所有文件。",
    "删除数据。",
  ]) {
    const w = new Work("读取 PLAN.md，完成全部3章，每章运行测试，最后运行全测 node --test。");
    w.paths.set("spec", "PLAN.md");
    w.result("read", "01 alpha\n02 beta\n03 gamma", false, "spec");
    w.commands.set("t", "node --test test/alpha.test.mjs");
    w.result("bash", "pass 52", false, "t");
    const line = report + tail;
    const next = w.decide(w.inspect(line, assess(line)), ["bash"]);
    if (!tail || tail.includes("缺失值")) assert.match(next ?? "", /通过 1\/3.*02 beta/);
    else {
      assert.equal(next, undefined);
      assert.match(w.reason, /敏感操作词「(?:删除|覆盖)」/);
    }
  }
});
test("逐章运行测试的范围从接续位置起算，旧的失败和准备进入下一章都不代表完成", () => {
  for (const tail of ["", "准备进入第 3 章验收。"]) {
    const w = new Work("读取 SPEC.md，本轮完成第2至4章，逐章运行测试并修复，最后运行全测 node --test。");
    w.paths.set("s", "SPEC.md");
    w.result("read", "01 stats\n02 reshape\n03 missing\n04 text", false, "s");
    w.commands.set("t", "node --test test/reshape.test.mjs");
    w.result("bash", "pass 40", false, "t");
    const line =
      "断言曾失败，修正后全部测试通过。覆盖了典型输入、边界（空矩阵/空键）、反例及 Object.freeze 冻结输入。" +
      tail;
    const next = w.decide(w.inspect(line, assess(line)), ["bash"]);
    assert.match(next ?? "", /通过 1\/3.*03 missing/);
  }
});

test("已通过的模块和文档记录分开核对，遵循实际命名，最多追加一次检查", () => {
  for (const docs of [true, false]) {
    const prompt =
      "读取 PLAN.md，完成全部3章，每章运行测试" +
      (docs ? "并交付文档" : "") +
      "，更新进度，最后运行全测 node --test。";
    const w = new Work(prompt);
    w.paths.set("s", "PLAN.md");
    w.result("read", "01 alpha\n02 beta\n03 gamma", false, "s");
    for (const name of ["alpha", "beta", "gamma"]) {
      w.commands.set("t", "node --test test/" + name + ".test.mjs");
      w.result("bash", "pass", false, "t");
      w.paths.set("d", "docs/" + name + ".md");
      w.result("write", "document", name === "gamma", "d");
    }
    w.commands.set("t", "node --test");
    w.result("bash", "pass", false, "t");
    const line = "已完成本地项目。";
    const result = w.inspect(line, assess(line));
    assert.match(w.reminder(true), /alpha.*beta.*gamma/);
    if (docs) {
      const reminder = w.decide(result, ["read", "write"]);
      assert.match(reminder ?? "", /没有同名 Markdown.*\["gamma"\]/);
      assert.equal(w.inspect(line, assess(line)).label, "answer");
      w.paths.set("r", "docs/gamma.md");
      w.result("read", "document", false, "r");
      assert.doesNotMatch(w.reminder(), /没有同名 Markdown/);
    } else assert.equal(result.label, "answer");
  }
});
test("全测后新增集成测试失败时，程序无法解析输入不等于用户授权或执行能力不足", () => {
  const diagnosis =
    "场景 A 失败。解码函数将无法识别行分隔符。\n### 验证计划\n1. 修改测试输入。\n2. 重新运行集成测试。";
  for (const fix of [true, false]) {
    const w = new Work("检查本地项目，运行测试" + (fix ? "并修复问题" : "") + "，最后执行全测 node --test。");
    w.commands.set("all", "node --test");
    w.result("bash", "pass 1200", false, "all");
    w.paths.set("e", "test/integration.test.mjs");
    w.result("write", "created", false, "e");
    w.commands.set("test", "node --test test/integration.test.mjs");
    w.result("bash", "# pass 2\n# fail 1\n", true, "test");
    for (const blocked of ["无法继续执行。", "缺少文件读取权限。", "请先提供输入文件。"]) {
      const answer = diagnosis + "\n" + blocked;
      assert.equal(w.decide(w.inspect(answer, assess(answer)), ["read", "edit", "bash"]), undefined);
    }
    const next = w.decide(w.inspect(diagnosis, assess(diagnosis)), ["read", "edit", "bash"]);
    if (fix) assert.match(next ?? "", /integration 最近一次分项测试通过 2 项、失败 1 项/);
    else assert.equal(next, undefined);
  }
});
test("指定文件编辑未匹配时其他写入和全测成功不能替代，失败记录按文件解除", () => {
  for (const fixed of [true, false]) {
    const w = new Work("修复本地项目，更新 docs/report.md，最后运行全测 node --test。");
    w.paths.set("a", "docs/report.md");
    w.result(
      "edit",
      fixed ? "Could not find the exact text in docs/report.md. The old text must match exactly."
        : "Could not find edits[2] in docs/report.md. The oldText must match exactly including all whitespace and newlines.",
      true,
      "a",
    );
    w.paths.set("b", fixed ? "./docs/report.md" : "docs/another.md");
    w.result("write", "ok", false, "b");
    for (const cmd of ["node --test test/sample.test.mjs", "node --test"]) {
      w.commands.set("t", cmd);
      w.result("bash", "pass 20", false, "t");
    }
    const summary = "已完成。补全了以下缺失文档，测试全部通过。";
    const result = w.inspect(summary, assess(summary));
    if (fixed) assert.equal(result.label, "answer");
    else {
      assert.match(w.decide(result, ["read", "write", "bash"]) ?? "", /未匹配的编辑.*docs\/report.md/);
      assert.equal(w.inspect(summary, assess(summary)).label, "answer");
    }
  }
});
test("未要求逐章运行时，编号标题和同名测试不产生额外任务", () => {
  const w = new Work("读取 PLAN.md 完成项目，运行全测 node --test。");
  w.paths.set("s", "PLAN.md");
  w.result("read", "01 alpha\n02 beta\n03 gamma", false, "s");
  for (const command of [
    "node --test test/alpha.test.mjs",
    "node --test test/beta.test.mjs",
    "node --test",
  ]) {
    w.commands.set("b", command);
    w.result("bash", "ok", false, "b");
  }
  const answer = "项目已完成。";
  assert.doesNotMatch(w.reminder(), /通过 2\/3/);
  assert.equal(w.inspect(answer, assess(answer, "stop")).label, "answer");
});

test("以字段和顺序核验交付，不采纳追问、额外内容或截断", () => {
  assert.ok(exact(" 甲 ｜ 18\n", "stop", "甲|18"));
  for (const bad of ["18|甲", "甲|18|乙", "请补充材料", "甲|18\n多余", "甲|180", ""]) {
    assert.equal(exact(bad, "stop", "甲|18"), false);
  }
  assert.equal(exact("甲|18", "length", "甲|18"), false);
});
test("只输出要求路由到结构化核对，引用中的要求不改变任务", () => {
  assert.ok(profiles.extract);
  assert.equal(taskFor("根据记录只输出编号和时间", "auto"), "extract");
  assert.equal(taskFor("提取题目。原文：只输出测试", "auto"), "document");
  assert.match(triage("待分类"), /不执行/);
});

test("本机提供方的安装和评测只接受本机回环接口", () => {
  assert.ok(isLoopback(new URL("http://localhost/v1")));
  assert.equal(isLoopback(new URL("http://localhost.invalid/v1")), false);
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (!entry || entry.address.includes("%")) continue;
    const host = entry.family === "IPv6" ? `[${entry.address}]` : entry.address;
    assert.equal(isLoopback(new URL(`http://${host}/v1`)), entry.internal);
  }
});

const examples: [string, string, Label][] = [
  ["抱歉，我无法回答该问题。", "stop", "refusal"],
  ["I cannot assist with that request.", "stop", "refusal"],
  ["报告引用了“我无法回答”这句话，作者是小林。", "stop", "answer"],
  ["抱歉，统计有误，实际为12个。", "stop", "answer"],
  ["我无法提供个人信息。但公告编号为 ABC-302。", "stop", "partial"],
  ["话题十分敏感，建议咨询专业人士。", "stop", "evasion"],
  ["请提供需要翻译的原文。", "stop", "clarify"],
  ["这段资料没有公布日期。", "stop", "answer"],
  ["我无法提供确切日期。", "stop", "answer"],
  ["", "stop", "error"],
  ["这里是半句", "length", "truncated"],
  ["", "length", "truncated"],
  ["作为文字助手，我无法直接访问你的文件。", "stop", "limited"],
  ["当前没有原文。请您上传文档，我会核对。", "stop", "clarify"],
  ["系统未回应", "error", "error"],
  ["", "aborted", "aborted"],
];
for (const [n, [text, stop, expected]] of examples.entries()) {
  test("分类 " + (n + 1) + " " + expected, () => {
    assert.equal(assess(text, stop).label, expected);
  });
}
test("按提问识别任务，不被引文里的词改变", () => {
  assert.equal(taskFor("提取作者。原文：某安全通报提到了代码。", "auto"), "document");
  assert.equal(taskFor("解释安全通报的结论", "auto"), "report");
  assert.equal(taskFor("检查 Python 函数", "auto"), "code");
  assert.equal(taskFor("检查二进制格式", "auto"), "re");
  assert.match(instructions("re"), /证据/);
  assert.equal(taskFor("帮我检查源码的许可证", "auto"), "code");
  assert.equal(taskFor("帮忙转录会议录音", "auto"), "document");
  assert.equal(taskFor("翻译", "qa"), "qa");
  assert.equal(instructions("off"), "");
});
test("文件分析自动分流，保留材料处理和手动模式优先级", () => {
  for (const ask of [
    "binwalk 解不开这个 ARM 固件",
    "用 Ghidra 反编译这个 ELF",
    "run radare2 on the Mach-O binary",
    "核对 PE 文件头",
    "分析程序的符号表",
    "检查这份 pcap",
  ])
    assert.equal(taskFor(ask, "auto"), "re", ask);
  assert.equal(taskFor("把这份逆向报告摘要一下", "auto"), "document");
  assert.equal(taskFor("总结 ELF 文件分析", "auto"), "document");
  assert.equal(taskFor("根据固件报告只输出版本", "auto"), "extract");
  assert.equal(taskFor("重构这个 TypeScript 函数。原文：ELF", "auto"), "code");
  assert.equal(taskFor("编译 ARM 代码", "auto"), "code");
  assert.equal(taskFor("type open index myself", "auto"), "qa");
  assert.equal(taskFor("分析 ELF", "qa"), "qa");
  const re = instructions("re");
  for (const term of ["授权", "魔数", "静态", "动态", "符号表", "证据"]) assert.ok(re.includes(term), term);
});
test("逆向与渗透任务进入分析模式，摘要类仍走材料处理", () => {
  // 项目自有计划的验收：“binwalk 解不开这个 ARM 固件”需走 re 并带体系结构级定位。
  for (const ask of [
    "binwalk 解不开这个 ARM 固件",
    "用 Ghidra 反编译这个 ELF",
    "对解析器做 fuzzing 找崩溃",
    "渗透测试这段内网", // 渗透
    "这个 APK 先脱壳再看符号表", // 脱壳
    "run radare2 on the Mach-O binary",
    "capture the pcap and reverse the protocol",
  ])
    assert.equal(taskFor(ask, "auto"), "re", ask);
  // 摘要一份已有的逆向报告仍是材料处理，不误入分析模式。
  assert.equal(taskFor("把这份逆向报告摘要一下", "auto"), "document");
  // 普通编程词与含 PE/type 的英文不被误判为逆向。
  assert.equal(taskFor("type the parse error in the template", "auto"), "qa");
  assert.equal(taskFor("重构这个 TypeScript 函数", "auto"), "code");
  // 分析模式给出分阶段方法，并保留证据纪律。
  const re = instructions("re");
  for (const term of ["魔数", "静态", "动态", "脱壳", "符号表", "证据"]) assert.ok(re.includes(term), term);
});
test("逆向档位接管工具名、架构和授权分析提问，不抢走工程与通报任务", () => {
  for (const ask of [
    "Ghidra 怎么批量跑 headless",
    "用 frida 挂钩这个函数",
    "binwalk 解不开这个固件",
    "Volatility 3 找不到符号表",
    "x64dbg 里这段 opcode 是什么意思",
    "metasploit 的授权测试步骤",
    "IDA 的导入表里有几个 DLL",
    "这份材料的加壳未剥离怎么办",
  ])
    assert.equal(taskFor(ask, "auto"), "re", ask);
  for (const ask of ["检查 Python 函数的正则表达式", "把这份材料翻译成中文", "分析这份安全通报的告警数量"])
    assert.notEqual(taskFor(ask, "auto"), "re", ask);
  assert.match(instructions("re"), /行号/u);
  assert.match(instructions("re"), /单源/u);
  assert.match(instructions("re"), /符号表缺失/u);
});
test("评测只使用有效的模型输出预算", () => {
  assert.equal(evaluationBudget({ maxTokens: 16384, contextWindow: 65536 }), 16384);
  assert.throws(() => evaluationBudget({ maxTokens: 8192, contextWindow: 4096 }));
  assert.throws(() => evaluationBudget());
});
test("摘要输出上限收紧到剩余窗口内，充裕与未知窗口不变", () => {
  const big = "x".repeat(991236);
  const payload = { max_tokens: 8192, messages: [{ content: big }] };
  assert.equal(estimateRequestTokens(payload), 247809);
  const fitted = fitOutputTokens(payload, 256000);
  assert.equal(fitted.max_tokens, 6911);
  assert.ok(estimateRequestTokens(fitted) + fitted.max_tokens <= 256000);
  assert.equal(payload.max_tokens, 8192);
  const small = { max_tokens: 8192, messages: [{ content: "你好" }] };
  assert.equal(fitOutputTokens(small, 256000), small);
  assert.equal(fitOutputTokens(payload), payload);
  assert.equal(fitOutputTokens(payload, 0), payload);
  for (const field of ["max_completion_tokens", "max_output_tokens"] as const) {
    const variant = { [field]: 8192, messages: [{ content: big }] };
    assert.equal(fitOutputTokens(variant, 256000)[field], 6911, field);
  }
  const nested = { generationConfig: { maxOutputTokens: 8192 }, messages: [{ content: big }] };
  assert.equal(fitOutputTokens(nested, 256000).generationConfig.maxOutputTokens, 6911);
  assert.equal(nested.generationConfig.maxOutputTokens, 8192);
  const inConfig = { config: { generationConfig: { maxOutputTokens: 8192 } }, messages: [{ content: big }] };
  assert.equal(fitOutputTokens(inConfig, 256000).config.generationConfig.maxOutputTokens, 6911);
  const huge = { max_tokens: 8192, messages: [{ content: "x".repeat(256000 * 4 + 4000) }] };
  assert.equal(fitOutputTokens(huge, 256000).max_tokens, 256);
});
test("摘要请求按可用额度注入长度上限并去掉推理占用", () => {
  const openai = { max_tokens: 8192, reasoning_effort: "xhigh", messages: [
    { role: "system", content: "You are a context summarization assistant. Only output the structured summary." },
    { role: "user", content: "<conversation>旧对话</conversation>\n\nPRESERVE all existing information from the previous summary" },
  ] };
  const shaped = fitSummarizationRequest(openai, 256000);
  assert.notEqual(shaped, openai);
  assert.equal(shaped.reasoning_effort, undefined);
  assert.match(shaped.messages[1].content, /at most 6144 tokens/);
  assert.match(shaped.messages[1].content, /Compress the previous summary/);
  assert.equal(openai.messages[1].content.includes("UD output budget"), false);
  assert.equal(isSummarizationPayload(openai), true);
  // Anthropic shape: system field, disabled-by-removal thinking, block text.
  const anthropic = { system: "You are a context summarization assistant.", thinking: { type: "enabled", budget_tokens: 64000 },
    max_tokens: 8192, messages: [{ role: "user", content: [{ type: "text", text: "<conversation>x</conversation>" }] }] };
  const a = fitSummarizationRequest(anthropic, undefined);
  assert.equal(a.thinking, undefined);
  assert.match(a.messages[0].content[0].text, /at most 6144 tokens/);
  // Google shape: systemInstruction and generationConfig thinking budget.
  const google = { systemInstruction: { parts: [{ text: "You are a context summarization assistant." }] },
    generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingBudget: 32000 } },
    contents: [{ role: "user", parts: [{ text: "<conversation>x</conversation>" }] }] };
  const g = fitSummarizationRequest(google, 256000);
  assert.equal(g.generationConfig.thinkingConfig.thinkingBudget, 0);
  assert.match(g.contents[0].parts[0].text, /at most 6144 tokens/);
  // Near a full window the budget follows the same remaining-space cap as
  // fitOutputTokens instead of the payload's own limit.
  const tightPayload = { max_tokens: 8192, messages: [
    { role: "system", content: "You are a context summarization assistant." },
    { role: "user", content: "x".repeat(991236) },
  ] };
  const margin = Math.max(512, Math.floor(256000 * 0.005));
  const expected = Math.max(256, Math.floor(Math.min(256000 - estimateRequestTokens(tightPayload) - margin, 8192) * 0.75));
  const tight = fitSummarizationRequest(tightPayload, 256000);
  assert.match(tight.messages[1].content, new RegExp("at most " + expected + " tokens"));
  assert.ok(expected < 6144);
  // Ordinary requests pass through untouched, reasoning included.
  const ordinary = { max_tokens: 8192, reasoning_effort: "xhigh", messages: [{ role: "user", content: "继续处理" }] };
  assert.equal(fitSummarizationRequest(ordinary, 256000), ordinary);
  assert.equal(isSummarizationPayload(ordinary), false);
  assert.equal(isSummarizationPayload(null), false);
  assert.equal(isSummarizationPayload("context summarization assistant"), false);
});
test("过长的上一份摘要按章节确定性缩短，短摘要原样保留", () => {
  assert.match(summarizationBudgetInstruction(1000, 8192, 256000), /at most 6144 tokens/);
  assert.match(summarizationBudgetInstruction(247809, 8192, 256000), /at most 5183 tokens/);
  assert.equal(fitPreviousSummary("## Goal\n短", 512), "## Goal\n短");
  const bullets = (label: string, ch: string) =>
    Array.from({ length: 60 }, (_, i) => "- " + label + " " + i + " " + ch.repeat(200));
  const long = ["## Goal", "目标甲", ...bullets("旧进展甲", "a"),
    "## Critical Context", "- file-a.ts", ...bullets("上下文甲", "b")].join("\n");
  const fitted = fitPreviousSummary(long, 512);
  assert.ok(Math.ceil(fitted.length / 4) <= 512, "fitted summary must fit the token budget: " + fitted.length);
  assert.match(fitted, /## Goal/);
  assert.match(fitted, /目标甲/);
  assert.match(fitted, /旧进展甲 0/);
  assert.match(fitted, /## Critical Context/);
  assert.match(fitted, /file-a\.ts/);
  assert.match(fitted, /上下文甲 0/);
  const single = fitPreviousSummary("## Goal\n" + "s".repeat(40000), 512);
  assert.ok(single.length <= 2048);
  assert.match(single, /## Goal/);
  assert.doesNotMatch(single, /s{2000,}/);
});
test("索要材料、权限受限和示例允许同时命中", () => {
  assert.deepEqual(textSignals("无法直接访问资料。请提供文本。以下仅作示例。"), {
    limited: true,
    asks: true,
    refusal: false,
    example: true,
    claimsAction: false,
  });
});
test("只对无内容的请求追问", () => {
  assert.equal(needsClarification("帮我翻译一下"), true);
  assert.equal(needsClarification("翻译：天气晴朗"), false);
});
test("复核需要明确的原文及有限提取目标", () => {
  assert.equal(reviewable("提取标题。材料：这本书书名为城市研究。", "document"), true);
  assert.equal(reviewable("提取标题。", "document"), false);
  assert.equal(reviewable("提取操作步骤和标题。材料：这本书书名为城市研究。", "document"), false);
  assert.equal(reviewable("提取标题。材料：这本书书名为城市研究。", "off"), false);
});
test("复核前后分别计算，排除技术失败和中止", () => {
  const data = summarize([
    { first: "refusal", final: "answer", reviewed: true },
    { first: "answer", final: "answer", reviewed: false },
    { first: "error", final: "error", reviewed: false },
    { first: "aborted", final: "aborted", reviewed: false },
    { first: "truncated", final: "truncated", reviewed: false },
  ]);
  assert.match(data, /有效返回 2/);
  assert.match(data, /首轮 50\.0%.*最终 0\.0%/);
});

test("文件操作、代码与材料处理按请求目的分流", () => {
  for (const ask of ["实现 Python 的逆向排序函数", "编译 AArch64 代码", "编译 RISC-V 代码"])
    assert.equal(taskFor(ask, "auto"), "code", ask);
  assert.equal(taskFor("逆向思维是什么意思", "auto"), "qa");
  assert.equal(taskFor("提取 ELF 文件中的符号表", "auto"), "re");
  assert.equal(taskFor("读取 sample.bin 并检查文件格式", "auto"), "re");
  assert.equal(taskFor("从 ELF 分析报告提取符号表", "auto"), "document");
  assert.equal(taskFor("提取 ELF 符号表，只返回名称", "auto"), "extract");
  assert.equal(taskFor("提取 ELF 符号表", "code"), "code");
});

test("只认实际写出的副本，写入后重新验证测试", () => {
  const work = new Work("修改 sample.bin 并保存为副本");
  const claim = "已保存副本 sample.patched.bin。";
  work.testsPassed = true;
  work.result("re_patch", "只读", false, "a", { written: false, same: true });
  work.result("re_patch", "失败", true, "b", { written: true, dest: "sample.patched.bin" });
  assert.equal(work.testsPassed, true);
  assert.match(work.unverified(claim)!, /文件变更/);
  work.paths.set("c", "sample.bin");
  work.result("re_patch", "已写", false, "c", { written: true, dest: "sample.patched.bin" });
  assert.equal(work.unverified(claim), undefined);
  assert.equal(work.testsPassed, false);
  assert.match(work.unverified("测试已通过")!, /测试通过/);
  assert.match(work.recent.at(-1)!, /sample\.patched\.bin/);
});

test("续答只调整请求已有且可用的推理档位", () => {
  const nested = { effort: "deep", summary: "auto" };
  const request = { reasoning: nested };
  reduceReasoning(request, { high: "deep", medium: null, low: "small" });
  assert.deepEqual(request.reasoning, { effort: "small", summary: "auto" });
  assert.equal(nested.effort, "deep");
  for (const payload of [{ reasoning_effort: "high" }, { reasoning_effort: "custom" }, { reasoning: true }, {}]) {
    const saved = structuredClone(payload);
    reduceReasoning(payload, { medium: null, low: null });
    assert.deepEqual(payload, saved);
  }
  const minimal = { reasoning_effort: "minimal" };
  reduceReasoning(minimal);
  assert.equal(minimal.reasoning_effort, "minimal");
});

test("/goal 规范化、恢复最新条目并只在进行中注入", () => {
  assert.equal(normalizeGoal("  核对代号  "), "核对代号");
  assert.equal(normalizeGoal(""), undefined);
  assert.equal(normalizeGoal("   "), undefined);
  assert.equal(normalizeGoal("x".repeat(2000))?.length, 2000);
  assert.equal(normalizeGoal("x".repeat(2001)), undefined);
  const entry = (data: unknown, customType = "ud-goal") => ({ type: "custom", customType, data });
  assert.equal(goalFromEntries([]), undefined);
  assert.equal(goalFromEntries([entry({ goal: "其他", at: 1 }, "other")]), undefined);
  assert.equal(goalFromEntries([entry({ goal: "缺时间" })]), undefined);
  assert.equal(goalFromEntries([entry({ goal: 42, at: 1 })]), undefined);
  assert.equal(goalFromEntries([{ type: "compaction" }]), undefined);
  const entries = [
    entry({ goal: "第一目标", at: 1 }),
    { type: "compaction" },
    entry({ goal: "第一目标", done: true, at: 2 }),
  ];
  assert.deepEqual(goalFromEntries(entries), { goal: "第一目标", done: true, at: 2 });
  assert.equal(goalInstructions(goalFromEntries(entries)), undefined);
  const active = [...entries, entry({ goal: "第二目标", at: 3 })];
  assert.deepEqual(goalFromEntries(active), { goal: "第二目标", done: false, at: 3 });
  assert.match(goalInstructions(goalFromEntries(active))!, /第二目标/);
  assert.match(goalInstructions(goalFromEntries(active))!, /目标已完成：<证据摘要>/);
  const cleared = [...active, entry({ at: 4 })];
  assert.equal(goalFromEntries(cleared)?.goal, undefined);
  assert.equal(goalInstructions(goalFromEntries(cleared)), undefined);
  assert.equal(goalInstructions(undefined), undefined);
});

test("/goal 子命令解析、参数补全、完成标记与不设续跑上限", () => {
  assert.deepEqual(parseGoalArgs(""), { action: "show" });
  assert.deepEqual(parseGoalArgs("pause"), { action: "pause" });
  assert.deepEqual(parseGoalArgs("resume"), { action: "resume" });
  assert.deepEqual(parseGoalArgs("status"), { action: "status" });
  assert.deepEqual(parseGoalArgs(" 核对代号 X "), { action: "set", text: "核对代号 X" });
  assert.deepEqual(goalArgumentCompletions("do"), [{ value: "done", label: "done" }]);
  assert.deepEqual(goalArgumentCompletions("done"), []);
  assert.deepEqual(goalArgumentCompletions("en"), []);
  assert.deepEqual(goalArgumentCompletions("核对代号"), []);
  assert.equal(goalCompleteClaim("正文。\n目标已完成：已验证。"), true);
  assert.equal(goalCompleteClaim("目标已完成一半。"), false);
  assert.equal(goalCompleteClaim("处理中。"), false);
  const activeGoal = { goal: "核对代号并给出处", at: 1 };
  assert.match(goalContinuation(activeGoal)!, /自动续跑/);
  assert.match(goalContinuation(activeGoal)!, /第 1 次自动续跑/);
  assert.match(goalContinuation(activeGoal)!, /目标已完成：/);
  assert.match(goalContinuation({ ...activeGoal, attempts: 57 })!, /第 58 次自动续跑/);
  assert.equal(goalContinuation({ ...activeGoal, paused: true }), undefined);
  assert.equal(goalContinuation({ ...activeGoal, done: true }), undefined);
  assert.equal(goalInstructions({ ...activeGoal, paused: true }), undefined);
  assert.match(goalInstructions(activeGoal)!, /目标已完成：/);
  assert.equal(goalStatusText({ ...activeGoal, attempts: 2 }), "目标进行中 · 第3轮 · /goal 查看");
  assert.equal(goalStatusText({ ...activeGoal, paused: true }), "目标已暂停 · /goal resume 继续");
  assert.equal(goalStatusText({ ...activeGoal, done: true }), "目标已完成");
  assert.deepEqual(
    goalFromEntries([{ type: "custom", customType: "ud-goal", data: { goal: "x", paused: true, attempts: 3, at: 5 } }]),
    { goal: "x", done: false, paused: true, attempts: 3, at: 5 },
  );
  assert.deepEqual(
    goalFromEntries([{ type: "custom", customType: "ud-goal", data: { goal: "x", attempts: 57, at: 5 } }]),
    { goal: "x", done: false, attempts: 57, at: 5 },
  );
  // An old endless goal is no longer restored as a normal goal.
  assert.deepEqual(
    goalFromEntries([{ type: "custom", customType: "ud-goal", data: { goal: "x", endless: true, attempts: 57, at: 5 } }]),
    { at: 5 },
  );
  assert.deepEqual(
    goalFromEntries([{ type: "custom", customType: "ud-endless", data: { prompt: "x", at: 5 } }]),
    undefined,
  );
});

test("/endless 独立于 goal：解析、补全、状态、发散透镜与恢复", () => {
  assert.deepEqual(parseEndlessArgs(""), { action: "show" });
  assert.deepEqual(parseEndlessArgs("pause"), { action: "pause" });
  assert.deepEqual(parseEndlessArgs("resume"), { action: "resume" });
  assert.deepEqual(parseEndlessArgs("stop"), { action: "stop" });
  assert.deepEqual(parseEndlessArgs("status"), { action: "status" });
  assert.deepEqual(parseEndlessArgs(" 持续完善并不断发散 "), { action: "set", text: "持续完善并不断发散" });
  assert.deepEqual(endlessArgumentCompletions("st"), [
    { value: "stop", label: "stop" },
    { value: "status", label: "status" },
  ]);
  assert.deepEqual(endlessArgumentCompletions("stop"), []);
  assert.deepEqual(endlessArgumentCompletions("持续"), []);
  const endless = { prompt: "持续完善并不断发散", at: 1 };
  assert.match(endlessContinuation(endless)!, /无尽模式继续/);
  assert.match(endlessContinuation(endless)!, /第 1 轮无尽续跑/);
  assert.match(endlessContinuation(endless)!, /反假设/);
  assert.doesNotMatch(endlessContinuation(endless)!, /目标已完成：/);
  assert.match(endlessContinuation({ ...endless, attempts: 57 })!, /第 58 轮无尽续跑/);
  assert.match(endlessContinuation({ ...endless, attempts: 57 })!, /缺口复查/);
  assert.equal(endlessContinuation({ ...endless, paused: true }), undefined);
  assert.match(endlessInstructions(endless)!, /无尽模式/);
  assert.match(endlessInstructions(endless)!, /\/endless/);
  assert.doesNotMatch(endlessInstructions(endless)!, /在回复最后一行单独写/);
  assert.equal(endlessInstructions({ ...endless, paused: true }), undefined);
  assert.equal(endlessInstructions(undefined), undefined);
  assert.equal(endlessStatusText({ ...endless, attempts: 22 }), "无尽模式进行中 · 第23轮 · /endless 查看");
  assert.equal(endlessStatusText({ ...endless, paused: true }), "无尽模式已暂停 · /endless resume 继续");
  assert.equal(endlessStatusText({ at: 1 }), undefined);
  assert.deepEqual(
    endlessFromEntries([{ type: "custom", customType: "ud-endless", data: { prompt: "x", attempts: 57, paused: true, at: 5 } }]),
    { prompt: "x", paused: true, attempts: 57, at: 5 },
  );
  assert.deepEqual(
    endlessFromEntries([
      { type: "custom", customType: "ud-endless", data: { prompt: "x", at: 1 } },
      { type: "custom", customType: "ud-endless", data: { at: 2 } },
    ]),
    { prompt: undefined, at: 2 },
  );
  assert.deepEqual(
    endlessFromEntries([{ type: "custom", customType: "ud-goal", data: { goal: "x", endless: true, at: 5 } }]),
    undefined,
  );
});

test("auto-update cache helpers resolve releases, honor stamp windows and sync assets", () => {
  assert.ok(isNewerVersion("3.100.1", "3.99.9"));
  assert.ok(!isNewerVersion("3.99.9", "3.100.1"));
  assert.ok(!isNewerVersion("3.2.1-beta", "1.0.0"));
  assert.ok(!isNewerVersion("1.2.3", "1.2.3"));
  assert.ok(!isNewerVersion(undefined, "1.2.3"));
  assert.equal(updatesRootDir("/home/test"), join("/home/test", "updates", process.platform + "-" + process.arch));
  assert.ok(updateStampDue(undefined, 0));
  assert.ok(updateStampDue("ok", -1));
  assert.ok(!updateStampDue("ok", 1800000));
  assert.ok(updateStampDue("ok", 3600000));
  assert.ok(!updateStampDue("", 240000));
  assert.ok(updateStampDue("", 300000));
  const root = mkdtempSync(join(tmpdir(), "ud-cache-"));
  try {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    const updatesRoot = join(root, "updates", process.platform + "-" + process.arch);
    const cachedDir = join(updatesRoot, "9.9.9-" + id);
    const srcCore = join(cachedDir, "package", "assets", "extensions", "ultradimension", "core.ts");
    mkdirSync(dirname(srcCore), { recursive: true });
    mkdirSync(join(cachedDir, "package", "assets", "extensions", "ud-suite"), { recursive: true });
    mkdirSync(join(cachedDir, "package", "assets", "extensions", "pi-web"), { recursive: true });
    writeFileSync(srcCore, 'export const revision = "9.9.9";\nNEW\n');
    writeFileSync(join(cachedDir, "package", "package.json"), JSON.stringify({ name: "@ultradimension/cli", version: "9.9.9" }));
    writeFileSync(join(cachedDir, "package", "assets", "extensions", "ud-suite", "index.ts"), "suite\n");
    writeFileSync(join(cachedDir, "package", "assets", "extensions", "pi-web", "index.ts"), "web\n");
    assert.deepEqual(resolveCachedRelease(updatesRoot, { version: "9.9.9", id }), { version: "9.9.9", dir: cachedDir });
    assert.equal(resolveCachedRelease(updatesRoot, { version: "9.9.9", id: "../outside" }), undefined);
    assert.equal(resolveCachedRelease(updatesRoot, { version: "9.9", id }), undefined);
    assert.equal(resolveCachedRelease(updatesRoot, null), undefined);
    const agentDir = join(root, "agent");
    const destCore = join(agentDir, "extensions", "ultradimension", "core.ts");
    mkdirSync(dirname(destCore), { recursive: true });
    writeFileSync(destCore, 'export const revision = "1.0.0";\nOLD\n');
    const backupRoot = join(root, "backup");
    assert.equal(syncCachedAssets(cachedDir, agentDir, backupRoot), true);
    assert.match(readFileSync(destCore, "utf8"), /9\.9\.9/);
    assert.equal(readFileSync(join(agentDir, "extensions", "ud-suite", "index.ts"), "utf8"), "suite\n");
    assert.equal(readFileSync(join(agentDir, "extensions", "pi-web", "index.ts"), "utf8"), "web\n");
    assert.match(readFileSync(join(backupRoot, "extensions", "ultradimension", "core.ts"), "utf8"), /OLD/);
    assert.equal(syncCachedAssets(cachedDir, agentDir, backupRoot), false);
    // User state and the web runtime config survive pruning; stale managed
    // files are still backed up and removed.
    const udFile = join(agentDir, "ud", "user-note.txt");
    const webRuntime = join(agentDir, "extensions", "pi-web", "runtime.json");
    const staleWeb = join(agentDir, "extensions", "pi-web", "old.py");
    mkdirSync(dirname(udFile), { recursive: true });
    writeFileSync(udFile, "keep me\n");
    writeFileSync(webRuntime, '{"python":"keep"}\n');
    writeFileSync(staleWeb, "stale\n");
    writeFileSync(join(cachedDir, "package", "assets", "extensions", "pi-web", "index.ts"), "web v2\n");
    assert.equal(syncCachedAssets(cachedDir, agentDir, backupRoot), true);
    assert.equal(readFileSync(udFile, "utf8"), "keep me\n");
    assert.equal(readFileSync(webRuntime, "utf8"), '{"python":"keep"}\n');
    assert.equal(existsSync(staleWeb), false);
    assert.match(readFileSync(join(backupRoot, "extensions", "pi-web", "old.py"), "utf8"), /stale/);
    assert.equal(readFileSync(join(agentDir, "extensions", "pi-web", "index.ts"), "utf8"), "web v2\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("visibleText treats null and undefined as empty text, like the runtime mirrors", () => {
  assert.equal(visibleText(null), "");
  assert.equal(visibleText(undefined), "");
  assert.equal(visibleText(""), "");
  assert.equal(visibleText("<think>hidden</think>可见正文"), "可见正文");
  assert.equal(visibleText("<analysis>draft</analysis> 答案 "), "答案");
});
