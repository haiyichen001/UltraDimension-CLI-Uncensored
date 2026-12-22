import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { registerHooks, createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
const home = process.env.UD_PI_HOME || join(import.meta.dirname, "../cli/node_modules/@earendil-works/pi-coding-agent");
test("Pi Web 事件及权限", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pi-web-events-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "extensions/pi-web");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "runtime.json"), JSON.stringify({ python: process.env.PI_WEB_TEST_PYTHON || "python" }));
  const requirePi = createRequire(join(home!, "package.json"));
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "typebox")
        return { shortCircuit: true, url: pathToFileURL(requirePi.resolve("typebox")).href };
      if (specifier === "@earendil-works/pi-coding-agent")
        return {
          shortCircuit: true,
          url:
            "data:text/javascript," +
            encodeURIComponent("export const getAgentDir=()=>" + JSON.stringify(root)),
        };
      return next(specifier, context);
    },
  });
  const { default: install } = await import("./index.ts");
  hooks.deregister();
  const handlers: Record<string, Function> = {};
  const commands: Record<string, any> = {};
  const tools: Record<string, any> = {};
  const notices: string[] = [];
  const ctx = { mode: "rpc", ui: { notify: (x: string) => notices.push(x) } };
  const done = { entries: [], outcome: "completed", context: { pendingMessages: [] }, continue: false };
  let active = ["web_search", "web_open", "web_find", "web_research", "docs_lookup"];
  const bus = new Map<string, Function>();
  install({
    events: {
      on: (key: string, fn: Function) => bus.set(key, fn),
      emit: (key: string, data: unknown) => bus.get(key)?.(data),
    },
    on: (name: string, fn: Function) => {
      handlers[name] = fn;
    },
    getActiveTools: () => active,
    setActiveTools: (names: string[]) => {
      active = names;
    },
    registerTool: (tool: any) => {
      tools[tool.name] = tool;
    },
    registerCommand: (name: string, cmd: any) => {
      commands[name] = cmd;
    },
  } as any);
  assert.ok(handlers.session_start);
  handlers.session_start();
  const start = (prompt: string) =>
    handlers.before_agent_start({ messageType: "user", prompt, systemPromptOptions: { sections: {} } });
  await t.test("仅在需要出处且终答漏列时附上已读链接，未中止才提示", async (t) => {
    const { References, topicURL } = await import("./reference.ts");
    const source = topicURL("Array.flat")!;
    t.mock.method(References.prototype, "sources", () => [source]);
    const finish = (text: string, aborted = false, context: typeof ctx & { hasUI?: boolean } = ctx) => {
      handlers.message_end({
        message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text }] },
      });
      handlers.agent_settled({ aborted }, context);
    };
    const before = notices.length;
    start("JavaScript Array.flat 说明并给出处");
    finish("官方文档 " + source);
    finish("中止", true);
    assert.equal(notices.length, before);
    finish("依据官方文档");
    assert.equal(notices.length, before + 1);
    assert.ok(notices.at(-1)?.includes(source));
    start("只回答一句话");
    finish("不附链接");
    assert.equal(notices.length, before + 1);
    start("JavaScript Array.flat 说明并给出处");
    finish("依据官方文档", false, { ...ctx, mode: "tui", hasUI: true });
    assert.equal(notices.at(-1), "本轮查阅的资料\n" + source);
  });
  await t.test("要求文档注明出处时，只对完整写入且漏引的资料提示一次", async (t) => {
    const { References, topicURL } = await import("./reference.ts");
    const url = topicURL("Array.reduce")!;
    t.mock.method(References.prototype, "sources", () => [url]);
    const written = (content: string, toolName = "write") =>
      handlers.tool_result({
        toolName,
        input: { path: "docs/stats.md", content },
        content: [{ type: "text", text: "ok" }],
        isError: false,
      });
    start("查官方文档，将实际来源链接及结论写进该章文档。");
    assert.equal(written("通过 MDN 查阅 " + url), undefined);
    assert.equal(written("通过 MDN 查阅", "edit"), undefined);
    assert.equal(written("计算公式及示例"), undefined);
    const hint = written("通过 docs_lookup 查阅了 reduce。");
    assert.ok(hint.content.at(-1).text.includes(url));
    assert.equal(written("通过 MDN 查阅"), undefined);
    t.mock.method(References.prototype, "missingIn", (text: string) =>
      text.includes("Math.max") ? ["Math.max"] : [],
    );
    const claim = "通过 MDN 查阅 Math.max " + url;
    assert.match(written(claim).content.at(-1).text, /Math.max.*补查/);
    assert.equal(written(claim), undefined);
    start("只要求答复附上来源。");
    assert.equal(written(claim), undefined);
    assert.equal(written("通过 MDN 查阅"), undefined);
  });
  await t.test("要求真实出处时写入前核对方法页、父页和页内锚点，保留示例与未核实说明", async (t) => {
    const { References, topicURL } = await import("./reference.ts");
    const page = topicURL("Array.slice")!,
      parent = topicURL("Array")!;
    let pages = [page];
    t.mock.method(References.prototype, "sources", () => pages);
    const write = (content: string, path = "docs/note.md") =>
      handlers.tool_call({ toolName: "write", input: { path, content } });
    const claim = "- **来源**: [MDN](" + parent + ")";
    start("使用 docs_lookup 核对实际来源，写进该章文档。");
    const error = write(claim);
    assert.ok(error.block);
    assert.ok(error.reason.includes(page));
    assert.equal(write("来源 " + page + "#examples"), undefined);
    assert.equal(write("未核实的来源 " + parent), undefined);
    assert.equal(write("~~~\n" + claim + "\n~~~"), undefined);
    assert.equal(write(claim, "example.txt"), undefined);
    assert.equal(write("方法概述 " + parent), undefined);
    pages = [parent];
    assert.ok(write("来源 " + page).block);
    start("给这份文档注明来源。");
    assert.equal(write("来源 " + page), undefined);
  });
  await t.test("公开 API 问答遇到不确定时可主动咨询一次，不重放工具", () => {
    const unsure = () =>
      handlers.message_end({
        message: {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: "我不确定，建议你查看官方文档。" }],
        },
      });
    start("JavaScript Array.flat 遇到空位会怎样？");
    unsure();
    assert.equal(handlers.agent_before_settle({ ...done, context: { pendingMessages: [{}] } }, ctx), undefined);
    assert.equal(handlers.agent_before_settle({ ...done, outcome: "aborted" }, ctx), undefined);
    assert.equal(handlers.agent_before_settle(done, ctx).entries[0].customType, "docs-question");
    assert.equal(handlers.agent_before_settle(done, ctx), undefined);
    assert.equal(handlers.tool_call({ toolName: "bash" }).block, true);
    assert.equal(handlers.tool_call({ toolName: "docs_lookup" }), undefined);
    assert.equal(handlers.tool_call({ toolName: "docs_lookup" }), undefined);
    for (const prompt of [
      "JavaScript Array.flat 怎么处理？不要联网",
      "明天要不要出发？",
      "核对内网服务器 Map 配置",
    ]) {
      start(prompt);
      unsure();
      assert.equal(handlers.agent_before_settle(done, ctx), undefined);
    }
    start("JavaScript Array.flat 遇到空位会怎样？");
    handlers.tool_call({ toolName: "docs_lookup" });
    unsure();
    assert.equal(handlers.agent_before_settle(done, ctx), undefined);
  });
  await t.test("公开技术问答遇到知识空缺可补查原文，私有任务、已用工具和新输入不触发", () => {
    const respond = (text = "我不确定。") =>
      handlers.message_end({
        message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text }] },
      });
    const prompt = "CSV 公开标准如何规定换行符？";
    start(prompt);
    respond();
    assert.equal(handlers.agent_before_settle({ ...done, context: { pendingMessages: [{}] } }, ctx), undefined);
    assert.equal(handlers.agent_before_settle(done, ctx).entries[0].customType, "web-question");
    assert.equal(handlers.agent_before_settle(done, ctx), undefined);
    for (const toolName of ["bash", "read", "edit", "web_save", "web_crawl"])
      assert.equal(handlers.tool_call({ toolName }).block, true);
    for (const toolName of ["web_search", "web_open", "web_find"])
      assert.equal(handlers.tool_call({ toolName }), undefined);
    start(prompt);
    handlers.tool_call({ toolName: "read" });
    respond();
    assert.equal(handlers.agent_before_settle(done, ctx), undefined);
    for (const q of [
      "我的项目的 CSV 规范是什么？",
      "不要上网，CSV 标准是什么？",
      "我的内网 SQLite 地址是什么？",
      "你觉得晚饭吃什么？",
    ]) {
      start(q);
      respond();
      assert.equal(handlers.agent_before_settle(done, ctx), undefined);
    }
    start("JavaScript Object.keys 排序规则，附官方出处");
    respond("已经查过文档。");
    assert.equal(handlers.agent_before_settle(done, ctx).entries[0].customType, "docs-question");
  });
  await t.test("本地测试失败提示查询，文档工具不改变普通网页隔离", () => {
    handlers.session_start({}, ctx);
    start("修复文件，遇到不懂的上网查资料");
    const failed = {
      toolName: "bash",
      isError: true,
      content: [{ type: "text", text: "AssertionError test data" }],
    };
    assert.equal(handlers.tool_result({ ...failed, isError: false }), undefined);
    function retryHint() {
      const sections: Record<string,string> = {};
      handlers.context_with_system({messages:[{role:"system", sections}]});
      return sections.ud_retry;
    }
    assert.equal(retryHint(), undefined);
    for (let i = 0; i < 2; i++) {
      assert.equal(handlers.tool_result(failed), undefined);
      assert.match(retryHint(), /docs_lookup/);
      assert.equal(retryHint(), undefined);
      assert.deepEqual(failed.content, [{type:"text",text:"AssertionError test data"}]);
    }
    assert.equal(handlers.tool_result(failed), undefined);
    assert.equal(retryHint(), undefined);
    assert.equal(handlers.tool_call({ toolName: "docs_lookup" }), undefined);
    assert.equal(handlers.tool_call({ toolName: "edit" }), undefined);
    handlers.tool_call({ toolName: "web_open" });
    assert.equal(handlers.tool_call({ toolName: "docs_lookup" }), undefined);
    assert.ok(handlers.tool_call({ toolName: "edit" }).block);
  });
  await t.test("主会话拒绝读文件后，独立子任务仍能查网页，不能绕过本机限制和禁网", async () => {
    handlers.session_start({}, ctx);
    await start("核对资料");
    const spawn = () => {
      let scope = <T,>(action: () => T) => action();
      bus.get("ud:web-child")?.((run: typeof scope) => { scope = run; });
      return scope;
    };
    const left = spawn(), right = spawn();
    const call = (toolName: string) => handlers.tool_call({ toolName, input: {} });
    const visible = () => handlers.before_provider_request({payload: {tools: ["web_find","edit"]}})?.tools ?? [];
    assert.equal(left(() => call("web_open")), undefined);
    assert.ok(call("read").block);
    assert.deepEqual(visible(), []);
    await Promise.all([
      left(async () => { await Promise.resolve(); assert.ok(call("edit").block); assert.deepEqual(visible(), []); }),
      right(async () => { await Promise.resolve(); assert.deepEqual(visible(), ["web_find"]); assert.equal(call("web_find"), undefined); }),
    ]);
    assert.deepEqual(visible(), []);
    await start("不要联网，处理本地文件");
    assert.equal(call("edit"), undefined);
    assert.ok(right(() => call("web_find")).block);
    assert.ok(right(() => call("read")).block);
    const wake = () => handlers.before_agent_start({ messageType: "custom",
      message: { customType: "subagent-incremental-child-notify" }, systemPromptOptions: { sections: {} } });
    await wake();
    assert.ok(call("web_search").block);
    assert.equal(call("read"), undefined);
    await start("查询网页");
    assert.equal(call("web_open"), undefined);
    await wake();
    assert.ok(call("read").block);
    await start("查看本机文件");
    assert.equal(call("read"), undefined);
  });
  await t.test("明确禁止联网时网页工具都不查询，本机官方文档仍可用", async () => {
    handlers.session_start({}, ctx);
    start("检查代码，不要联网");
    const payload={tools:["edit","web_search","docs_lookup","web_save"]};
    // Offline blocks web access only; the local official-docs corpus is a
    // read-only local channel and stays available.
    assert.deepEqual(handlers.before_provider_request({payload}).tools,["edit","docs_lookup"]);
    assert.equal(handlers.tool_call({ toolName: "docs_lookup" }), undefined);
    assert.ok(handlers.tool_call({ toolName: "web_search" }).block);
    start("如果不会就上网查");
    assert.equal(handlers.tool_call({ toolName: "docs_lookup" }), undefined);
    assert.deepEqual(handlers.before_provider_request({payload}).tools,["edit","web_search","docs_lookup"]);
    handlers.tool_call({toolName:"web_search",input:{}});
    assert.deepEqual(handlers.before_provider_request({payload}).tools,["web_search","docs_lookup"]);
    assert.ok(handlers.tool_call({toolName:"edit"}).block);
  });
  await t.test("广搜、站点直查和指定索引使用同一套工具权限，显式来源优先", async (t) => {
    const { Library } = await import("./library.ts");
    const run = t.mock.method(Library.prototype, "run", async (_request: import("./library.ts").Request) => "done");
    handlers.session_start();
    await commands.web.handler("wide 离散数学", ctx);
    assert.deepEqual(run.mock.calls[0].arguments[0], {
      action: "research", queries: ["离散数学"], engine: "wide", deep: undefined,
    });
    await commands.web.handler("mode wide", ctx);
    await commands.web.handler("search 海洋", ctx);
    assert.equal(run.mock.calls[1].arguments[0].engine, "wide");
    await commands.web.handler("site example.org,news.example.org 海洋", ctx);
    assert.deepEqual(run.mock.calls[2].arguments[0], {
      action: "research", queries: ["海洋 site:example.org", "海洋 site:news.example.org"], engine: "site", deep: true,
    });
    await commands.web.handler("search --engine hf atlas", ctx);
    assert.equal(run.mock.calls[3].arguments[0].engine, "hf");
    await commands.web.handler("site example.org/path demo", ctx);
    assert.match(notices.at(-1)!, /用法/);
    await commands.web.handler("off", ctx);
    await commands.web.handler("wide demo", ctx);
    assert.match(notices.at(-1)!, /未启用/);
    await commands.web.handler("on", ctx);
    await commands.web.handler("mode auto", ctx);
    assert.equal(run.mock.callCount(), 4);
  });
  await t.test("GitHub 命令使用已有搜索工具，关闭联网时不执行", async (t) => {
    const { Library } = await import("./library.ts");
    const run = t.mock.method(Library.prototype, "run", async (_request: import("./library.ts").Request) => "done");
    await commands.web.handler("github repo:example/lib is:pr update", ctx);
    assert.deepEqual(run.mock.calls[0].arguments[0], {
      action: "search", query: "repo:example/lib is:pr update", engine: "github", deep: undefined,
    });
    await commands.web.handler("off", ctx);
    await commands.web.handler("github example/lib", ctx);
    assert.match(notices.at(-1)!, /未启用/);
    assert.equal(run.mock.callCount(), 1);
    await commands.web.handler("on", ctx);
    await start("帮我搜 GitHub 上的公开仓库");
    assert.equal(handlers.agent_before_settle(done, ctx).continue, true);
  });
  await t.test("跨页命令和工具都只查缓存，关闭工具或限定摘录时不放行", async () => {
    handlers.session_start();
    await commands.web.handler("recall 蓝鲸 2024", ctx);
    assert.match(notices.at(-1)!, /本次未联网.*还没有可查/);
    const input = { url: "all", pattern: "蓝鲸 2024" };
    const call = (args = input) => handlers.tool_call({ toolName: "web_find", input: args });
    await start("不要联网，只查已读网页");
    const payload = { tools: ["edit", "web_open", "web_search", "web_find", "web_research"] };
    assert.deepEqual(handlers.before_provider_request({ payload }).tools, ["edit", "web_find", "web_research"]);
    assert.equal(call(), undefined);
    assert.deepEqual(handlers.before_provider_request({ payload }).tools, ["web_find", "web_research"]);
    const result = await tools.web_find.execute("id", input);
    assert.match(result.content[0].text, /本次未联网/);
    assert.equal(result.details.cached, true);
    assert.ok(call({ ...input, url: "https://example.org/" }).block);
    await start("不要联网，只看摘录");
    assert.deepEqual(handlers.before_provider_request({ payload }).tools, ["edit"]);
    assert.ok(call().block);
    await assert.rejects(tools.web_find.execute("id", input), /联网已关闭/);
    await commands.web.handler("off", ctx);
    await commands.web.handler("recall 蓝鲸 2024", ctx);
    assert.match(notices.at(-1)!, /未启用/);
    await commands.web.handler("on", ctx);
  });
  await t.test("反查命令支持本机候选列表，离线时仅放行明确指定本机的调查", async () => {
    handlers.session_start();
    await commands.web.handler("solve --local 夜航,长夜 => 青松奖 | 星河社", ctx);
    assert.match(notices.at(-1)!, /仅本机，未联网[\s\S]*夜航 · 0\/2[\s\S]*长夜 · 0\/2/);
    await commands.web.handler("solve --locl 青松奖 | 星河社", ctx);
    assert.match(notices.at(-1)!, /用法/);
    const input = { solve: true, queries: ["青松奖", "星河社"], localOnly: true };
    const invoke = (args = input) => handlers.tool_call({ toolName: "web_research", input: args });
    await start("不要联网，只查已读网页");
    assert.equal(invoke(), undefined);
    const res = await tools.web_research.execute("id", input);
    assert.match(res.content[0].text, /仅本机，未联网/);
    assert.ok(invoke({ ...input, localOnly: false }).block);
    await assert.rejects(tools.web_research.execute("id", { ...input, localOnly: false }), /联网已关闭/);
    await start("离线，只查摘录");
    assert.ok(invoke().block);
  });
  await t.test("明确联网却没查时最多补提醒一次", () => {
    start("请上网查发布日期");
    assert.equal(handlers.agent_before_settle(done, ctx).continue, true);
    assert.equal(handlers.agent_before_settle(done, ctx).continue, false);
    assert.match(notices.at(-1)!, /尚未执行联网/);
    start("不要上网查询");
    assert.equal(handlers.agent_before_settle(done, ctx), undefined);
  });
  await t.test("终端保留未核实提醒，区分没有查阅和没有取得资料", () => {
    const tui = { ...ctx, mode: "tui", hasUI: true };
    start("请上网查发布日期");
    assert.equal(handlers.agent_before_settle(done, tui).continue, true);
    const unchecked = handlers.agent_before_settle(done, tui).entries[0];
    assert.equal(unchecked.display, true);
    assert.equal(unchecked.content, "尚未查阅资料核实本次回答。");
    start("请上网查发布日期");
    handlers.tool_call({ toolName: "web_search", input: {} });
    const unavailable = handlers.agent_before_settle(done, tui).entries[0];
    assert.equal(unavailable.display, true);
    assert.equal(unavailable.content, "未取得可用资料，本次回答尚未核实。");
  });
  await t.test("网页复核只有一次，尊重快速模式、用户消息和中止，复核只能查询", async (t) => {
    const { Library } = await import("./library.ts");
    const url = "https://example.org/results";
    t.mock.method(Library.prototype, "run", async function (this: any, r: any) {
      this.add({ page: { url, title: "记录", lines: ["统计了 10 个样品"] } });
      return "[W1] 记录\n" + url + "\nL1 统计了 10 个样品";
    });
    const attempt = async (mode: string, value: number, prompt = "请联网核实") => {
      handlers.session_start();
      await commands.web.handler("mode " + mode, ctx);
      await start(prompt);
      handlers.tool_call({ toolName: "web_open", input: { url } });
      await tools.web_open.execute("id", { url }, undefined, undefined, ctx);
      handlers.message_end({ message: { role: "assistant", stopReason: "stop",
        content: [{ type: "text", text: value + " 个样品 [W1](" + url + ") L1" }] } });
    };
    await attempt("deep", 99);
    assert.notEqual(handlers.agent_before_settle({ ...done, context: { pendingMessages: [{}] } }, ctx)?.continue, true);
    assert.notEqual(handlers.agent_before_settle(done, { ...ctx, signal: AbortSignal.abort() })?.continue, true);
    const retry = handlers.agent_before_settle(done, ctx);
    assert.equal(retry.continue, true);
    assert.equal(retry.entries[0].customType, "web-check");
    assert.match(retry.entries[0].content, /99个/);
    assert.equal(handlers.tool_call({ toolName: "web_find" }), undefined);
    assert.equal(handlers.tool_call({ toolName: "web_save" }).block, true);
    assert.equal(handlers.agent_before_settle(done, ctx).continue, false);
    await attempt("quick", 99);
    assert.equal(handlers.agent_before_settle(done, ctx).continue, false);
    await attempt("auto", 99, "只查一次，不要复核");
    assert.equal(handlers.agent_before_settle(done, ctx).continue, false);
    await attempt("auto", 10);
    assert.equal(handlers.agent_before_settle(done, ctx), undefined);
  });
  await t.test("离线问答可查用户摘录，网址、搜索、刷新和本机命令仍受限", async () => {
    handlers.session_start();
    await commands.web.handler("clip https://example.org/reports 第一行\n样品为 25 个", ctx);
    const sections: Record<string, string> = {};
    await handlers.before_agent_start({ messageType: "user", prompt: "不要联网，只看摘录",
      systemPromptOptions: { sections } });
    assert.match(sections.pi_web, /W1 \(example.org\)/);
    assert.doesNotMatch(sections.pi_web, /25/);
    for (const [toolName, input] of [
      ["web_search", { query: "data" }], ["web_open", { url: "https://example.org/reports" }],
      ["web_open", { url: "W1", refresh: true }], ["web_open", { url: "W1.1" }],
      ["web_find", { url: "W2", pattern: "样品" }],
    ] as const) {
      assert.equal(handlers.tool_call({ toolName, input }).block, true);
      await assert.rejects(tools[toolName].execute("id", input), /联网已关闭/);
    }
    const input = { url: "W1", pattern: "样品" };
    assert.equal(handlers.tool_call({ toolName: "web_find", input }), undefined);
    const result = await tools.web_find.execute("id", input);
    assert.match(result.content[0].text, /未访问原站[\s\S]*L2 样品为 25 个/);
    handlers.message_end({ message: { role: "assistant", stopReason: "stop",
      content: [{ type: "text", text: "25 个 [W1](https://example.org/reports) L2" }] } });
    const settled = handlers.agent_before_settle(done, ctx);
    assert.equal(settled.continue, false);
    assert.match(settled.entries[0].content, /用户摘录，未核实原站/);
    await commands.web.handler("evidence", ctx);
    assert.match(notices.at(-1)!, /W1 L2.*用户摘录/);
    assert.equal(handlers.tool_call({ toolName: "bash" }).block, true);
    await commands.web.handler("clear", ctx);
    await assert.rejects(tools.web_find.execute("id", input), /联网已关闭/);
  });
  await t.test("只有交互用户确认的网址才可读取标签页，拒绝后不重问，非交互工具禁用", {
    skip: process.platform !== "win32",
  }, async (t) => {
    const { Library } = await import("./library.ts");
    const url = "https://example.org/story";
    const calls: string[] = [], approvals: string[] = [];
    let allow = false;
    const tui = { ...ctx, mode: "tui", hasUI: true, ui: {
      ...ctx.ui, confirm: async (_title: string, message: string) => { approvals.push(message); return allow; },
    } };
    t.mock.method(Library.prototype, "run", async () => { throw Error("HTTP 403，要求验证"); });
    t.mock.method(Library.prototype, "tab", async function (this: any, target: string) {
      calls.push(target);
      return this.add({ page: { url: target, title: "内容", lines: ["这是一段公开正文"], links: [], browserTab: true } }).id;
    });
    handlers.session_start();
    const open = (args: object, context = tui) => tools.web_open.execute("id", args, undefined, undefined, context);
    await start("读取 " + url);
    await assert.rejects(open({ url: url + "2" }), /403/);
    assert.equal(approvals.length, 0);
    await assert.rejects(open({ url }), /未授权/);
    await assert.rejects(open({ url, tab: true }), /未授权/);
    assert.equal(approvals.length, 1);
    assert.match(approvals[0], /https:\/\/example.org\/story/);
    assert.deepEqual(calls, []);
    allow = true;
    await start("读取 " + url);
    await assert.rejects(open({ url, tab: true }, { ...tui, mode: "rpc" }), /未授权/);
    const result = await open({ url });
    assert.match(result.content[0].text, /浏览器快照[\s\S]*公开正文/);
    await start("读取我打开的页面");
    assert.match((await open({ url, tab: true })).content[0].text, /浏览器快照/);
    await start("不要联网");
    await assert.rejects(open({ url, tab: true }), /联网已关闭/);
    assert.deepEqual(calls, [url, url]);
  });
  await t.test("拒绝网页诱导的读写、命令和未授权导出", async () => {
    start("阅读网页");
    handlers.tool_call({ toolName: "web_open" });
    for (const name of ["read", "bash", "write", "grep"])
      assert.equal(handlers.tool_call({ toolName: name }).block, true);
    await assert.rejects(tools.web_save.execute("x", {}), /没有网页导出授权/);
    start("本机代码检查");
    assert.equal(handlers.tool_call({ toolName: "read" }), undefined);
  });
  await t.test("用户开头明确要求联网后操作本机时同轮放行，网页不能新增授权", async () => {
    start("搜索资料并把结果写入 notes/result.md");
    handlers.tool_call({ toolName: "web_open" });
    assert.equal(handlers.tool_call({ toolName: "bash" }), undefined);
    assert.equal(handlers.tool_call({ toolName: "write", input: { path: "x.md", content: "y" } }), undefined);
    // 授权是会话级用户授权："继续"轮没有意图词也继承；网页内容不能新增授权，
    // 用户明确否定写入才撤销，重启会话不再继承。
    start("继续");
    handlers.tool_call({ toolName: "web_open" });
    assert.equal(handlers.tool_call({ toolName: "write", input: { path: "x.md", content: "y" } }), undefined);
    start("不要再写文件了，只查资料");
    handlers.tool_call({ toolName: "web_open" });
    assert.ok(handlers.tool_call({ toolName: "bash" }).block);
    handlers.session_start({}, ctx);
    start("搜索资料");
    handlers.tool_call({ toolName: "web_open" });
    assert.ok(handlers.tool_call({ toolName: "bash" }).block);
    // 核实/刷新类动词同样构成"查完再操作本机"意图
    start("核实资料并刷新 GOALS.md");
    handlers.tool_call({ toolName: "web_open" });
    assert.equal(handlers.tool_call({ toolName: "write", input: { path: "GOALS.md", content: "y" } }), undefined);
    // 授权回合的系统提示必须说明网页不能扩大授权，而不是宣称本轮不能操作本机
    start("检索公开资料并创建 notes/index.md");
    handlers.tool_call({ toolName: "web_search" });
    const messages: Array<Record<string, any>> = [{ role: "system", sections: {}, toolsAdded: [{ name: "bash" }] }];
    handlers.context_with_system({ messages });
    assert.match(messages[0].sections.tools, /不得新增或扩大本机操作/);
    handlers.session_start({}, ctx);
  });
  await t.test("同一轮大量网页查询可继续调用，用户关闭联网仍立即生效", async () => {
    start("逐项查阅多份公开原文");
    for (let i = 1; i <= 1024; i++)
      assert.equal(handlers.tool_call({ toolName: active[i % 4] }), undefined, "call " + i);
    assert.ok(handlers.tool_call({ toolName: "edit" }).block);
    await commands.web.handler("off", ctx);
    assert.equal(handlers.tool_call({ toolName: "web_open" }).reason, "联网已关闭");
    await commands.web.handler("on", ctx);
    assert.equal(handlers.tool_call({ toolName: "web_open" }), undefined);
  });
  await t.test("截断时最多续写一次，不干扰用户新输入或后续查证", () => {
    start("搜索研究");
    handlers.tool_call({ toolName: "web_search" });
    handlers.message_end({ message: { role: "assistant", content: [], stopReason: "length" } });
    assert.notEqual(
      handlers.agent_before_settle({ ...done, context: { pendingMessages: [{}] } }, ctx)?.continue,
      true,
    );
    assert.equal(handlers.agent_before_settle(done, ctx).continue, true);
    assert.equal(handlers.agent_before_settle(done, ctx).continue, false);
    assert.equal(handlers.tool_call({ toolName: "web_search" }), undefined);
    assert.equal(handlers.agent_before_settle({ ...done, outcome: "aborted" }, ctx), undefined);
  });
  await t.test("关闭后无法调用，恢复时保持原工具列表", async () => {
    const original = active;
    await commands.web.handler("off", ctx);
    assert.equal(active.length, 0);
    await assert.rejects(tools.web_open.execute("x", {}), /关闭/);
    await commands.web.handler("on", ctx);
    assert.deepEqual(active, original);
  });
  await t.test("定向查证离线只查本机索引、尊重用户中断，官方目录未命中不转用知识源", async (t) => {
    const { Knowledge, Catalog } = await import("./knowledge.ts");
    const context = {
      ...ctx,
      cwd: process.cwd(),
      isProjectTrusted: () => false,
      hasPendingMessages: () => false,
    };
    const begin = (prompt: string) =>
      handlers.before_agent_start(
        { messageType: "user", prompt, systemPromptOptions: { sections: {} } },
        context,
      );
    const original = active;
    active = [...active, "knowledge_lookup"];
    t.mock.method(Catalog.prototype, "load", () => ({
      origin: "test",
      domains: [{ name: "vue", keywords: ["watchEffect"], sources: [] }],
    }));
    const result = { content: [{ type: "text", text: "test excerpt" }], details: { sources: [] } };
    const lookup = t.mock.method(Knowledge.prototype, "lookup", async () => result);
    const automatic = t.mock.method(Knowledge.prototype, "automatic", async (reason: string) =>
      reason === "unsure" ? result : undefined,
    );
    // Offline prompts keep the local brain index (local-only inside
    // Knowledge); only an explicit knowledge ban closes the channel.
    for (const prompt of ["请离线回答 Vue", "不要联网，Vue"]) {
      await begin(prompt);
      assert.equal(handlers.tool_call({ toolName: "knowledge_lookup" }), undefined);
      assert.equal(await tools.knowledge_lookup.execute("x", { topic: "Vue" }), result);
    }
    await begin("不要查知识库，Vue");
    assert.ok(handlers.tool_call({ toolName: "knowledge_lookup" }).block);
    await assert.rejects(tools.knowledge_lookup.execute("x", { topic: "Vue" }), /未开放/);
    assert.equal(automatic.mock.callCount(), 0);
    await begin("Vue watchEffect 如何用？");
    const observe = t.mock.method(Knowledge.prototype, "observe", () => {});
    handlers.tool_result({ toolName:"browser_local", input:{steps:[{action:"expect",target:"done"}]},
      content:[], isError:false, details:{checks:1} });
    assert.equal(observe.mock.callCount(),1);
    assert.deepEqual(observe.mock.calls[0].arguments[4], {checks:1});
    const event = {
      ...done,
      message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "我不确定" }] },
    };
    handlers.message_end(event);
    await handlers.turn_end({ ...event, outcome: "aborted" }, context);
    await handlers.turn_end(event, { ...context, hasPendingMessages: () => true });
    assert.equal(automatic.mock.callCount(), 1);
    assert.equal((await handlers.turn_end(event, context)).entries[0].customType, "pi-knowledge");
    // A topic outside the official catalog reports no match; it must not
    // silently widen into community/knowledge sources.
    await assert.rejects(tools.docs_lookup.execute("x", { topic: "Vue watchEffect" }), /文档目录未命中/);
    assert.equal(lookup.mock.callCount(), 2);
    assert.equal(handlers.tool_call({ toolName: "edit" }), undefined);
    handlers.tool_call({ toolName: "web_search" });
    assert.equal(handlers.tool_call({ toolName: "knowledge_lookup" }), undefined);
    assert.ok(handlers.tool_call({ toolName: "edit" }).block);
    active = original;
  });
});
