import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { join, parse } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters as plain } from "node:util";

// Exercise the same terminal width rules and modules as the installed Pi.
const pkg = process.env.UD_PI_HOME || join(import.meta.dirname, "../cli/node_modules/@earendil-works/pi-coding-agent");
const fromPi = createRequire(join(pkg, "package.json"));
registerHooks({
  resolve(name, ctx, next) {
    if (name === "@earendil-works/pi-coding-agent")
      return { shortCircuit: true, url: pathToFileURL(join(pkg, "dist/index.js")).href };
    if (name === "@earendil-works/pi-tui")
      return { shortCircuit: true, url: pathToFileURL(fromPi.resolve(name)).href };
    return next(name, ctx);
  },
});
const { Container, Text, Spacer, visibleWidth } = await import("@earendil-works/pi-tui");
const { welcome, clean, split, hideSkillWarnings, elapsedTime, workingFrames, commandMenu, removeToggleStatus } = await import("./layout.ts");
const { registerTools } = await import("./tools.ts");
const { answerText } = await import("./reply.ts");
const { default: ui } = await import("./index.ts");
function loadUI(overrides = {}) {
  const handlers = {};
  ui({on(name, handler) { handlers[name] = handler; }, registerCommand() {}, registerToolRenderer() {}, registerMarkdownTransformer() {}, ...overrides});
  return handlers;
}
const info = { model: "中文模型", provider: "lab", thinking: "xhigh", context: 65536, ud: true };

// Use the real command and overlay, but never contact a model in the test suite.
function sideQuestion(stream, branch = []) {
  const calls = [], prompts = [], frames = [], diagnostics = [];
  const tui = { terminal: { rows: 24 }, requestRender() { frames.push(view()); } };
  const theme = { fg: (_, s) => s, bold: s => s };
  let cmd, panel;
  const handlers = loadUI({
    events: { on() {}, emit: (...data) => diagnostics.push(data) },
    registerCommand(name, value) { if (name === "btw") cmd = value; },
  });
  const ctx = {
    mode: "tui", model: {id:"lab"}, sessionManager: {getBranch:() => branch},
    modelRegistry: {streamSimple(model, prompt, options) {
      calls.push({model, prompt, options});
      return stream(options.signal, calls.length);
    }},
    ui: {
      input: async () => prompts.shift(),
      custom(factory, options) {
        assert.equal(options.overlay, true);
        return new Promise(resolve => {
          panel = factory(tui, theme, {}, () => { panel.dispose(); resolve(); });
        });
      },
    },
  };
  const view = (w = 72) => panel.render(w).map(plain).join("\n");
  const press = key => panel.handleInput(key);
  return { run: q => cmd.handler(q,ctx), calls, prompts, frames, tui, handlers, view, press, diagnostics };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const reply = text => ({type:"done", reason:"stop", message:{content:[{type:"text",text}]}});

test("/btw streams only visible text and never submits a turn or exposes tools", async () => {
  const message = (role, content) => ({type:"message", message:{role,content,stopReason:"stop"}});
  const branch = [message("user","当前计划"), message("assistant","错误草稿"),
    {type:"custom_message",customType:"web-check",content:"内部指令"},
    message("toolResult","工具数据"), message("assistant",[{type:"thinking", thinking:"隐藏推理"},
      {type:"text",text:"<think>隐藏思考</think>已整理清单"}])];
  const app = sideQuestion(async function* () {
    yield {type:"thinking_delta",delta:"隐藏推理"};
    for (const delta of ["<thi","nk>隐藏思考","</think>","简短回答"]) yield {type:"text_delta",delta};
    yield reply("<think>隐藏思考</think>简短回答");
  }, branch);
  const task = app.run("接下来做什么");
  await tick();
  const {prompt, options} = app.calls[0];
  const body = JSON.stringify(prompt);
  assert.match(body,/当前计划.*已整理清单.*接下来做什么/);
  assert.doesNotMatch(body,/隐藏|内部指令|错误草稿|工具数据/);
  assert.equal(prompt.tools, undefined);
  assert.equal(options.cacheRetention, "none");
  assert.doesNotMatch(app.frames.join(""),/隐藏|<thi/);
  assert.match(app.view(),/简短回答/);
  app.press("\x1b");
  await task;
  assert.equal(branch.length,5);
  await app.run("");
  assert.equal(app.calls.length,1);
});

test("/btw cancellation and session changes discard late replies and provider errors", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const app = sideQuestion(async function* (_, i) {
    if (i === 1) { await gate; yield reply("迟到的结果"); }
    else throw Error("私有连接信息");
  });
  const first = app.run("取消问题");
  assert.match(app.view(), /Esc 取消/);
  app.press("\x1b");
  await first;
  assert.equal(app.calls[0].options.signal.aborted,true);
  const second = app.run("新问题");
  release();
  await tick();
  assert.doesNotMatch(app.frames.join("") + app.view(),/迟到的结果|私有连接信息/);
  assert.deepEqual(app.diagnostics, [["ud:btw-failed", "btw"]]);
  assert.match(app.view(),/稍后再试/);
  assert.doesNotMatch(JSON.stringify(app.calls[1].prompt),/取消问题/);
  app.handlers.session_shutdown();
  await second;
  await app.run("");
  assert.equal(app.calls.length,2);
});

test("/btw starts fresh after every close key and never sends a previous side question or answer", async () => {
  const app = sideQuestion(async function* (_, i) { yield reply("临时回答" + i); });
  for (const [i, key] of ["\x1b","\r"," ","\x03"].entries()) {
    const task = app.run("临时问题" + i);
    await tick();
    assert.match(app.view(),/Esc 关闭并清空/);
    assert.doesNotMatch(app.view(),/X 清空|\[ \] 切换/);
    app.press(key);
    await task;
    assert.equal(app.calls.at(-1).options.signal.aborted,true);
    app.prompts.push("新问题");
    const next = app.run("");
    await tick();
    assert.match(app.view(),/新问题/);
    const prompt = app.calls.at(-1).prompt.messages[0].content;
    assert.match(prompt,/本次问题 新问题/);
    assert.doesNotMatch(prompt,/临时问题|临时回答|previous/);
    app.press("\x1b");
    await next;
  }
});

test("/btw long answers scroll in place without history shortcuts", async () => {
  const app = sideQuestion(async function* (_, i) {
    yield reply("回答" + i + "\n" + "中英文 ABC ".repeat(32) + "\n结束");
  });
  app.prompts.push("提问1");
  const task = app.run("");
  await tick();
  for (const key of ["[","]","x","X"]) app.press(key);
  assert.equal(app.calls[0].options.signal.aborted,false);
  assert.match(app.view(),/回答1/);
  for (const [width,rows] of [[10,7],[22,12],[38,16],[68,22]]) {
    app.tui.terminal.rows = rows;
    const lines = app.view(width).split("\n");
    assert.ok(lines.length <= rows - 2);
    assert.ok(lines.every(line => visibleWidth(line) <= width));
  }
  app.tui.terminal.rows = 13;
  assert.match(app.view(),/滚动/);
  for (let i = 0; i < 30; i++) app.press("\x1b[B");
  assert.match(app.view(),/结束/);
  app.press("\x1b");
  await task;
});

test("reasoning envelopes never flash while streaming and code examples are literal", () => {
  for (const tag of ["think", "Thinking", "analysis", "REASONING"]) {
    const block = "<"+tag+">第一行\n<think>第二行</think>\n</"+tag+">";
    for (let i = 1; i <= block.length; i++)
      assert.equal(answerText(block.slice(0,i), true), "", tag + " prefix " + i);
    assert.equal(answerText(block + "\n\n正文"), "正文");
    assert.equal(answerText("A"+block+"B"+block+"C"), "ABC");
  }
  assert.equal(answerText("已有内容\n<think>未结束"), "已有内容\n");
  assert.equal(answerText("<think>draft</think>\n\n    indented code"), "    indented code");
  assert.equal(answerText("<think>内部例子 `</think>` 结束</think>正文"), "正文");
  for (const example of ["`<think>原样</think>`", "```xml\n<analysis>原样</analysis>\n```",
    "~~~html\n<thinking>原样\n~~~", "x < y && y > z", "  保留缩进\n", "思考过程和答案", "末尾 <thi"]) {
    assert.equal(answerText(example), example);
  }
});

test("Pi renders live and resumed messages with no hidden rows, and a gutter on explicit expansion", async () => {
  const {AssistantMessageComponent, initTheme} = await import("@earendil-works/pi-coding-agent");
  initTheme("dark");
  let render;
  loadUI({registerMarkdownTransformer(fn, options) {
    assert.deepEqual(options.messageTypes, ["assistant", "assistant-thinking"]);
    render = fn;
  }});
  const message = text => ({role:"assistant",stopReason:"stop",content:[
    {type:"thinking",thinking:"NATIVE_MARKER"}, {type:"text",text},
  ]});
  const component = new AssistantMessageComponent(undefined, true, undefined, "", 1, [render]);
  const rows = (c, w) => c.render(w).map(line => plain(line).trim()).filter(Boolean);
  component.updateContent(message(""), true);
  assert.deepEqual(component.render(50), []);
  const prefix = "<think>TAGGED_MARKER</think>";
  for (let i = 1; i <= prefix.length; i++) {
    component.updateContent(message(prefix.slice(0,i)), true);
    assert.deepEqual(rows(component,50), []);
  }
  const complete = message(prefix+"正文");
  component.updateContent(complete, false);
  const resumed = new AssistantMessageComponent(complete, true, undefined, "", 1, [render], "old-id");
  for (const c of [component, resumed]) {
    assert.deepEqual(rows(c,50), ["正文"]);
    c.setHideThinkingBlock(false);
    assert.deepEqual(rows(c,50), ["│ 思考", "│ NATIVE_MARKER", "正文"]);
    c.setHideThinkingBlock(true);
    for (const width of [16,40,120]) assert.deepEqual(rows(c,width), ["正文"]);
  }
});

test("only clean assistant text for human-facing modes, preserving signatures, tools and protocols", () => {
  const handlers = loadUI();
  const native = {type:"thinking",thinking:"native",thinkingSignature:"signature"};
  const call = {type:"toolCall",name:"read",arguments:{path:"test.md"}};
  const message = {role:"assistant",content:[native,{type:"text",text:"<think>draft</think>正文",textSignature:"id"},call]};
  for (const mode of ["tui","print"]) {
    const result = handlers.message_end({message},{mode});
    assert.deepEqual(result.message.content,[native,{type:"text",text:"正文",textSignature:"id"},call]);
    assert.equal(handlers.message_end({message:result.message},{mode}), undefined);
    assert.equal(handlers.message_end({message:{...message,role:"user"}},{mode}), undefined);
  }
  for (const mode of ["json","rpc"]) assert.equal(handlers.message_end({message},{mode}), undefined);
  assert.equal(message.content[1].text,"<think>draft</think>正文");
});

test("colored title, five cells and plain terminal fallback", () => {
  const old = process.env.NO_COLOR;
  try {
    delete process.env.NO_COLOR;
    for (const resumed of [false, true]) {
      const title = welcome(info, 100, 30, resumed)[0];
      assert.match(plain(title), /超维方程  \/  UltraDimension/);
      const letters = [...title.matchAll(/\x1b\[38;2;([\d;]+)m([A-Za-z])\x1b\[39m/g)];
      assert.equal(letters.map(m => m[2]).join(""), "UltraDimension");
      assert.equal(new Set(letters.map(m => m[1])).size, 14);
    }
    const frames = workingFrames();
    for (const s of frames) assert.equal(visibleWidth(s), 5);
    process.env.NO_COLOR = "1";
    assert.equal(welcome(info, 100, 30, true)[0], "超维方程  /  UltraDimension   ·   中文模型");
    assert.deepEqual(workingFrames(), frames.map(plain));
    assert.deepEqual(workingFrames().map(s => s.indexOf("▰")), [0,1,2,3,4,3,2,1]);
  } finally {
    if (old === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = old;
  }
});

test("tab title follows session names and keeps the UD brand", async () => {
  const handlers = loadUI();
  for (const name of ["", "报告"]) {
    let title;
    handlers.session_info_changed({}, {mode:"tui",sessionManager:{getSessionName:()=>name},
      ui:{setTitle:value=>{title=value;}}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(title, name ? name + " · UD" : "超维方程 · UltraDimension");
  }
});

const {sessionTitles, titleFrom} = await import("./title.ts");
const tickTitle = () => new Promise(resolve => setImmediate(resolve));
function titleSession(t) {
  const env = {...process.env};
  delete env.UD_TITLE_MODE;
  delete env.PI_OFFLINE;
  delete env.PI_SUBAGENT_CHILD;
  const previous = process.env;
  process.env = env;
  t.after(() => {process.env = previous;});
  const handlers = {}, entries = [], calls = [];
  let title, name;
  const ctx = {
    mode:"tui", model:{provider:"lab"},
    sessionManager:{getSessionName:()=>name, getSessionId:()=>"one", getEntries:()=>entries, getBranch:()=>entries},
    ui:{setTitle:text=>{title=text;}},
    modelRegistry:{complete:async (model,input,opts)=>{
      const {promise,resolve} = Promise.withResolvers();
      calls.push({model,input,opts,finish:text=>resolve({stopReason:"stop",content:[{type:"text",text}]})});
      return promise;
    }},
  };
  const append = entry=>entries.push({...entry,id:String(entries.length),parentId:entries.at(-1)?.id});
  const rename = value=>{
    name=value;
    append({type:"session_info",name});
    titles.changed(ctx);
  };
  const titles=sessionTitles({on:(event,fn)=>{handlers[event]=fn;},setSessionName:rename,
    appendEntry:(customType,data)=>append({type:"custom",customType,data})});
  t.after(titles.reset);
  const ask = prompt=>handlers.before_agent_start({messageType:"user",prompt},ctx);
  const finish = ()=>{
    append({type:"message",message:{role:"assistant",stopReason:"stop",content:[
      {type:"thinking",thinking:"hidden"},{type:"text",text:"完成。"},{type:"toolCall",name:"hidden"}]}});
    titles.settled(ctx);
  };
  titles.start(ctx);
  return {ctx,entries,calls,titles,rename,ask,finish,get title(){return title;},get name(){return name;}};
}

test("short task titles are plain, bounded, and skip acknowledgements", () => {
  assert.equal(titleFrom("标题：“内容”"), "内容");
  assert.equal(titleFrom("继续"),"");
  assert.equal(titleFrom("你去做"),"");
  assert.equal(titleFrom("请帮我修复登录 token=private"),"修复登录");
  const title=titleFrom("\x1b]0;fake\x07修复会话恢复和标题的历史记录回读异常");
  assert.ok(!title.includes("fake") && [...title].length<=10 && title===plain(title));
});

const demoPath = join(parse(process.cwd()).root, "home", "workspace", "demo");
const longRequest = `请先阅读示例项目 "${demoPath}"\n你（UD）是一个终端助手。\n` +
  '背景材料'.repeat(850) + '\n这次的目标是修复会话恢复，完成后跑测试。';

test("prefer the goal over preambles, paths, preparatory steps and postscript", () => {
  assert.equal(titleFrom(longRequest), "修复会话恢复");
  assert.equal(titleFrom("请先阅读文档（UD）\n如果你要提升自己的能力，请先调研，合并留给维护者"), "提升UD能力");
  assert.equal(titleFrom("先读代码，帮我修复 UD 启动报错，然后跑测试"), "修复UD启动报错");
  assert.equal(titleFrom("请先阅读文档（UD）"), "");
  assert.equal(titleFrom("请先看一下 README，然后帮我优化登录页面"), "优化登录页面");
  assert.equal(titleFrom("会话得摘要还是有问题，标题经常超过十个字"), "修复会话摘要");
  assert.equal(titleFrom("先读文档，接下来把会话标题缩短到10个字以内"), "缩短会话标题");
  assert.equal(titleFrom("# Files mentioned by the user:\n截图.png\n## My request:\n帮我修复登录超时"), "修复登录超时");
  assert.equal(titleFrom("你去做吧"), "");
  assert.equal(titleFrom("继续上面的任务"), "");
  assert.equal(titleFrom("Fix login"), "Fix login");
  assert.equal(titleFrom("会话恢复有问题"), "修复会话恢复");
  assert.equal(titleFrom("检查会话恢复为什么失败"), "排查会话恢复失败");
});

test("summarize during a long task, save only when successful and do not request twice", async t=>{
  const s=titleSession(t);
  s.ask(longRequest + " token=not-for-title");
  await tickTitle();
  assert.equal(s.title,"修复会话恢复");
  const prompt=JSON.parse(s.calls[0].input.messages[0].content);
  assert.match(prompt.question,/修复会话恢复/);
  assert.doesNotMatch(prompt.question,/not-for-title|workspace/);
  assert.ok(prompt.question.length<=900);
  s.calls[0].finish("标题：修复历史会话恢复失败");
  await tickTitle(); // resolve model promise
  await tickTitle(); // host title update
  assert.equal(s.title,"修复历史会话恢复失败");
  assert.equal([...s.title].length,10);
  assert.equal(s.name,undefined);
  s.finish();
  assert.equal(s.name,s.title);
  assert.equal(s.calls.length,1);
  assert.equal(s.entries.filter(e=>e.type==="session_info").length,1);
});

test("discard reasoning envelopes before saving a generated title",async t=>{
  const s=titleSession(t);
  s.ask("检查模块配置文件");
  s.calls[0].finish("<think>草稿</think>\n检查模块配置");
  await tickTitle();
  s.finish();
  assert.equal(s.name,"检查模块配置");
});

test("spoken problems name the object and symptom, not a clipped sentence or delivery step", () => {
  for (const [question, expected] of [
    ["你这个会话自动命名怎么这么奇怪，根本看不懂", "优化会话自动命名"],
    ["登录怎么又报错了？", "修复登录报错"],
    ["帮我修一下，打开设置页就闪退，然后测试，推送到仓库", "修复设置页闪退"],
    ["帮我看看，为什么每次登录都会超时？", "排查登录超时"],
    ["把工具栏放到底部，完成后跑测试", "工具栏移至底部"],
    ["给我解释一下什么是递归", "解释递归"],
    ["修复桌面客户端中的标签乱码", "修复标签乱码"],
    ["帮我重构一个新的配置文件管理器", "重构配置文件管理器"],
  ]) assert.equal(titleFrom(question),expected,question);
  for (const prompt of ["改一下","现在呢","不对啊","还是这样","修复一个问题","帮我看下这个",
    "分析为什么点击菜单中的设置按钮之后会一直等待响应"])
    assert.equal(titleFrom(prompt),"",prompt);
});

test("unrelated model titles cannot replace a useful local task even after settlement",async t=>{
  for (const answer of ["云落山","春天来了","检查模块配置","检查远程仓库","处理一下","代码怎么改","检查代码的"]) {
    const s=titleSession(t);
    s.ask("帮我检查代码");
    s.finish();
    s.calls[0].finish(answer);
    await tickTitle();
    await tickTitle();
    assert.equal(s.name,"检查代码",answer);
    assert.equal(s.title,s.name,answer);
    assert.equal(s.entries.filter(e=>e.type==="session_info").length,1);
  }
});

test("brief corrections keep the subject and never trigger a fresh summary",async t=>{
  const s=titleSession(t);
  s.ask("帮我修复登录超时"); s.finish();
  for (const prompt of ["还是不行","现在呢？","你去修复","再试一次","然后推送远程仓库","继续吧"]) {
    s.ask(prompt); s.finish();
    assert.equal(s.name,"修复登录超时");
  }
  assert.equal(s.calls.length,1);
  s.ask("新任务，优化设置页面"); s.finish();
  assert.equal(s.name,"优化设置页面");
});

test("repair short or unrelated automatic tab previews without touching stored or manual names",async t=>{
  for (const name of ["云落山","编写菜谱"]) {
    const s=titleSession(t);
    s.entries.push({type:"message",message:{role:"user",content:"为什么每次登录都会超时？"}});
    s.rename(name);
    s.entries.push({type:"custom",customType:"ud-auto-title",parentId:s.entries.at(-1).id});
    s.entries.push({type:"message",message:{role:"user",content:"继续"}});
    const count=s.entries.length;
    s.titles.start(s.ctx); s.titles.show(s.ctx);
    await tickTitle();
    assert.equal(s.title,"排查登录超时");
    assert.equal(s.name,name);
    assert.equal(s.entries.length,count);
    assert.equal(s.calls.length,0);
    s.rename(name);
    s.titles.start(s.ctx); s.titles.show(s.ctx);
    await tickTitle();
    assert.equal(s.title,name+" · UD");
  }
});

test("do not save verbose, echoed, partial or empty model replies",async t=>{
  const s=titleSession(t);
  for(const reply of ["请先阅读文档", "修复这个软件的桌面会话恢复问题", "修复桌面会话…", "SKIP", "标题\n解释", ""]) {
    s.ask("新任务，修复桌面会话");
    s.calls.at(-1).finish(reply);
    await tickTitle();
    s.finish();
    assert.equal(s.name,"修复桌面会话");
  }
});

test("rebuild bad legacy previews without changing stored or manual names on open",async t=>{
  const s=titleSession(t);
  s.entries.push({type:"message",message:{role:"user",content:longRequest}});
  s.rename("请先阅读文档（示例项目…");
  s.entries.push({type:"custom",customType:"ud-auto-title",parentId:s.entries.at(-1).id});
  s.titles.start(s.ctx);
  s.titles.show(s.ctx);
  await tickTitle();
  assert.equal(s.title,"修复会话恢复");
  assert.equal(s.name,"请先阅读文档（示例项目…");
  assert.equal(s.calls.length,0);
  s.rename("项目专用的自定义长标题");
  s.titles.start(s.ctx);
  s.titles.show(s.ctx);
  s.ask("新任务，修复登录");
  await tickTitle();
  assert.equal(s.title,"项目专用的自定义长标题 · UD");
  assert.equal(s.calls.length,0);
});

test("failed runs cancel in-flight titles and never write an automatic name",async t=>{
  const s=titleSession(t);
  s.ask("修复会话恢复");
  s.titles.settled(s.ctx,false);
  assert.ok(s.calls[0].opts.signal.aborted);
  s.calls[0].finish("迟到的标题");
  await tickTitle();
  assert.equal(s.name,undefined);
  assert.notEqual(s.title,"迟到的标题");
  s.ask("优化登录流程");
  assert.equal(s.calls.length,2);
});

test("honor local/off modes and use only the currently selected provider for summaries",async t=>{
  const s=titleSession(t);
  process.env.UD_TITLE_MODE="off";
  s.ask("优化注册流程"); s.finish();
  assert.equal(s.name,undefined);
  process.env.UD_TITLE_MODE="local";
  s.ask(longRequest); s.finish();
  assert.equal(s.name,"修复会话恢复");
  delete process.env.UD_TITLE_MODE;
  process.env.PI_SUBAGENT_CHILD="1";
  s.ask("新任务，更新文档"); s.finish();
  assert.equal(s.name,"修复会话恢复");
  delete process.env.PI_SUBAGENT_CHILD;
  s.ctx.model.provider="other";
  s.ask("新任务，优化登录"); s.finish();
  assert.equal(s.name,"优化登录");
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].model.provider,"other");
});

test("a late summary cannot revert a newer turn or a different session",async t=>{
  const s=titleSession(t);
  s.ask("你好"); s.finish();
  assert.equal(s.calls.length,0);
  s.ask("优化注册流程"); s.finish();
  s.ctx.sessionManager.getSessionId=()=>"two";
  s.calls[0].finish("替换注册流程");
  await tickTitle();
  assert.equal(s.name,"优化注册流程");
  s.ask("新任务，更新文档");
  await tickTitle();
  assert.equal(s.title,"更新文档");
  s.titles.settled(s.ctx,false);
  await tickTitle();
  assert.equal(s.title,"优化注册流程");
});

test("title previews immediately, summarizes via only the active model, and survives resume", async t=>{
  const s=titleSession(t);
  s.ask("帮我检查桌面会话列表");
  await tickTitle();
  assert.equal(s.title,"检查桌面会话列表");
  assert.equal(s.calls.length,1);
  assert.equal(s.name,undefined);
  s.finish();
  assert.equal(s.name,"检查桌面会话列表");
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].model,s.ctx.model);
  assert.ok(!s.calls[0].input.tools && !JSON.stringify(s.calls[0].input).includes("hidden"));
  s.calls[0].finish("检查会话列表");
  await tickTitle();
  assert.equal(s.name,"检查会话列表");
  s.titles.start(s.ctx);
  s.titles.show(s.ctx);
  await tickTitle();
  assert.equal(s.title,"检查会话列表");
  s.ask("继续"); s.finish();
  assert.equal(s.calls.length,1);
  s.ask("新任务，修改标签"); s.finish();
  assert.equal(s.calls.length,2);
  s.rename("我的名称");
  s.calls.at(-1).finish("迟到的结果");
  await tickTitle();
  assert.equal(s.title,"我的名称 · UD");
  s.titles.start(s.ctx);
  s.ask("现在重新命名"); s.finish();
  assert.equal(s.calls.length,2);
});

test("offline extraction and old session previews need no model and do not rename on open",async t=>{
  const s=titleSession(t);
  process.env.PI_OFFLINE="1";
  for (const content of ["帮我检查安装包", "继续"])
    s.entries.push({type:"message",message:{role:"user",content}});
  s.titles.start(s.ctx);
  s.titles.show(s.ctx);
  await tickTitle();
  assert.equal(s.title,"检查安装包");
  assert.equal(s.name,undefined);
  s.ask("测试桌面入口"); s.finish();
  assert.equal(s.name,"测试桌面入口");
  assert.equal(s.calls.length,0);
});

test("new prompts and shutdown cancel stale names; non-interactive sessions are excluded",async t=>{
  const s=titleSession(t);
  s.ask("检查新版本"); s.finish();
  s.ask("分析另外的问题");
  assert.ok(s.calls[0].opts.signal.aborted);
  s.calls[0].finish("旧结果");
  await tickTitle();
  assert.equal(s.name,"检查新版本");
  s.ask("现在检查编译"); s.finish();
  s.titles.reset();
  assert.ok(s.calls[1].opts.signal.aborted);
  s.ctx.mode="rpc";
  s.ask("后台任务"); s.finish();
  assert.equal(s.calls.length,2);
});

test("the timer carries a short dim plan notice across phases and omits it when space runs out", t => {
  const bus = {};
  const handlers = loadUI({events:{on(name,fn) { bus[name] = fn; }}});
  t.after(() => handlers.session_shutdown());
  t.mock.method(performance, "now", () => 0);
  let message, summary;
  const theme = {fg:(role,s) => role === "dim" ? "\x1b[90m"+s+"\x1b[39m" : s};
  const ctx = {mode:"tui",ui:{theme,
    setWorkingMessage(text) { message = text; },
    setWidget(key,fn) { assert.equal(key,"ud-summary"); summary = fn?.(null,theme); },
  }};
  const update = (status,reason = "task_mutation") => bus["pi-tasks:state"]({version:1,reason,
    state:{activeTaskId:status === "active" ? "T1" : undefined, tasks:{T1:{
      status, progress:66, nextAction:"internal notes", title:"private label",
      planSteps:["skipped","done","active","pending","pending"].map(status=>({status})),
    }}}});
  update("active","session_start");
  handlers.agent_start({},ctx);
  handlers.before_provider_request({},ctx);
  assert.equal(message,"等待模型响应 · 00:00\x1b[90m · 计划还剩 3 步\x1b[39m");
  handlers.tool_execution_start({toolName:"subagent"},ctx);
  assert.equal(plain(message),"子代理执行中 · 00:00 · 计划还剩 3 步");
  update("blocked");
  assert.match(plain(message),/任务受阻$/);
  update("active");
  handlers.tool_execution_end({isError:false},ctx);
  handlers.agent_settled({aborted:false},ctx);
  const full = " 本轮结束 · 用时 <1s · 计划还剩 3 步";
  for (let width=1; width<90; width++) {
    const lines = summary.render(width).map(plain);
    assert.equal(lines.length,1);
    assert.ok(visibleWidth(lines[0])<=width);
    if (width>=visibleWidth(full)) assert.equal(lines[0],full);
    else assert.doesNotMatch(lines[0],/计划|还剩/);
  }
  update("review");
  assert.match(plain(summary.render(90)[0]),/计划待验收$/);
  update("done");
  assert.doesNotMatch(plain(summary.render(90)[0]),/计划/);
  update("active");
  update("blocked","session_tree");
  handlers.agent_start({},ctx);
  assert.equal(message,"处理中 · 00:00");
  update("active");
  handlers.session_shutdown();
  handlers.agent_start({},ctx);
  assert.equal(message,"处理中 · 00:00");
});

test("the settled parent follows live workers past an hour, including a folded dock", async t => {
  const {fleetProgress, workflowRow} = await import("../cli/suite/team-display.mjs");
  const bus = {};
  const handlers = loadUI({events:{on(name,fn) { bus[name] = fn; }}});
  t.after(() => handlers.session_shutdown());
  let now = 0, message, summary;
  t.mock.method(performance,"now",()=>now);
  const theme = {fg:(_,s)=>s};
  const ctx = {mode:"tui",ui:{theme,setWorkingMessage:s=>message=s,setWidget:(_,fn)=>summary=fn?.(null,theme)}};
  const group = {key:"batch",workflowWrapper:true,startedAt:0,workflowChecklist:{
    total:10, done:5, running:4, failed:1, bottleneck:"internal error: no output",
  }};
  const child = {parentKey:"batch",state:"running"};
  const live = fleetProgress([group,child,child,child,child]);
  assert.equal(live,"4 项执行中 · 1 项失败");
  assert.doesNotMatch(workflowRow(group,1,true,theme,160),/error|internal|bottleneck/);
  handlers.agent_start({},ctx);
  handlers.tool_execution_start({toolName:"subagent"},ctx);
  now = 3_609_000;
  bus["ud:agent-progress"](live);
  assert.match(message,/01:00:09.*4 项执行中/);
  handlers.tool_execution_end({isError:true},ctx);
  handlers.agent_settled({aborted:false},ctx);
  const status = () => summary.render(100)[0].trim();
  assert.equal(status(),"子代理 4 项执行中 · 1 项失败");
  bus["ud:agent-dock"](false);
  bus["ud:agent-progress"]("1 项执行中 · 1 项失败");
  assert.equal(status(),"子代理 1 项执行中 · 1 项失败");
  bus["ud:agent-progress"](fleetProgress([]));
  assert.match(status(),/^本轮结束 · 用时 01:00:09/);
  assert.doesNotMatch(status(),/完成/);
  handlers.before_agent_start({messageType:"custom", message:{customType:"subagent-notify"}});
  handlers.agent_start({},ctx);
  handlers.agent_settled({aborted:false},ctx);
  assert.match(status(),/^本轮结束/);
});

test("clock follows one agent run across tools, stops on settle or shutdown and resets", async t => {
  assert.equal(elapsedTime(3599999), "59:59");
  assert.equal(elapsedTime(3600000), "01:00:00");
  assert.equal(elapsedTime(90061000), "25:01:01");
  const handlers = loadUI(), messages = [];
  let summary;
  const ctx = {mode:"tui", ui:{
    setWorkingMessage(s) { messages.push(s); },
    setWidget(_, factory) { summary = factory?.(null, {fg: (_, s) => s}).render(80)[0]; }
  }};
  let now = 0, tick;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setInterval", (fn, ms) => {
    assert.equal(ms, 1000);
    tick = fn;
    return {unref() { return this; }};
  });
  t.mock.method(globalThis, "clearInterval", () => { tick = undefined; });
  handlers.agent_start({}, ctx);
  assert.equal(messages.at(-1), "处理中 · 00:00");
  handlers.before_provider_request({}, ctx);
  assert.equal(messages.at(-1), "等待模型响应 · 00:00");
  const update = type => handlers.message_update({assistantMessageEvent: {type}}, ctx);
  update("thinking_start");
  const count = messages.length;
  update("thinking_delta");
  assert.equal(messages.length, count);
  assert.equal(messages.at(-1), "思考中 · 00:00");
  update("text_start");
  assert.equal(messages.at(-1), "正在回复 · 00:00");
  now = 30000;
  tick();
  assert.match(messages.at(-1), /没有新响应.*Esc/);
  update("text_delta");
  tick();
  assert.equal(messages.at(-1), "正在回复 · 00:30");
  handlers.message_end({message:{role:"assistant",stopReason:"error",content:[]}},ctx);
  handlers.before_provider_request({}, ctx);
  assert.equal(messages.at(-1), "正在重试模型请求 · 00:30");
  handlers.tool_execution_start({}, ctx);
  handlers.tool_execution_start({}, ctx);
  handlers.tool_execution_start({parentToolCallId:"group", toolName:"subagent_launch"}, ctx);
  handlers.tool_execution_end({parentToolCallId:"group", isError:false}, ctx);
  handlers.tool_execution_end({isError:false}, ctx);
  now = 67450;
  tick();
  assert.equal(messages.at(-1), "执行工具 · 00:37");
  handlers.tool_execution_end({isError:false}, ctx);
  handlers.agent_start({}, ctx);
  tick();
  assert.equal(messages.at(-1), "处理中 · 01:07");
  handlers.agent_settled({aborted:true}, ctx);
  assert.equal(tick, undefined);
  assert.match(summary, /已中断 · 用时 01:07 · 工具 2/);
  handlers.agent_start({}, ctx);
  assert.equal(messages.at(-1), "处理中 · 00:00");
  now += 63200;
  handlers.agent_settled({aborted:false}, ctx);
  assert.equal(summary.trim(), "完成 · 用时 01:03");
  assert.equal(tick, undefined);
  handlers.agent_start({}, ctx);
  handlers.session_shutdown();
  assert.equal(tick, undefined);
  handlers.agent_start({}, {mode:"rpc"});
  assert.equal(tick, undefined);
});

test("the working line times the oldest running tool and reminds after a minute", t => {
  const handlers = loadUI(), messages = [];
  const ctx = {mode:"tui", ui:{setWorkingMessage(s) { messages.push(s); }, setWidget() {}}};
  let now = 0, tick;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setInterval", fn => { tick = fn; return {unref() { return this; }}; });
  t.mock.method(globalThis, "clearInterval", () => { tick = undefined; });
  handlers.agent_start({}, ctx);
  now = 5000;
  handlers.before_provider_request({}, ctx);
  now = 20000;
  tick();
  assert.equal(messages.at(-1), "等待模型响应 · 00:20");
  handlers.tool_execution_start({toolCallId:"a", toolName:"bash"}, ctx);
  assert.equal(messages.at(-1), "执行工具 bash · 00:00");
  now = 30000;
  tick();
  assert.equal(messages.at(-1), "执行工具 bash · 00:10");
  // A call started later must not reset the wait shown for the first one.
  handlers.tool_execution_start({toolCallId:"b", toolName:"read"}, ctx);
  now = 80000;
  tick();
  assert.equal(messages.at(-1), "工具 bash 已执行 01:00，按 Esc 中断");
  handlers.tool_execution_end({toolCallId:"a", isError:false}, ctx);
  tick();
  assert.equal(messages.at(-1), "执行工具 read · 00:50");
  now = 95000;
  tick();
  assert.equal(messages.at(-1), "工具 read 已执行 01:05，按 Esc 中断");
  handlers.tool_execution_end({toolCallId:"b", isError:false}, ctx);
  assert.equal(messages.at(-1), "处理中 · 01:35");
  handlers.tool_execution_start({toolCallId:"c", toolName:"subagent"}, ctx);
  assert.equal(messages.at(-1), "子代理执行中 · 00:00");
  now = 100000;
  tick();
  assert.equal(messages.at(-1), "子代理执行中 · 00:05");
  handlers.tool_execution_end({toolCallId:"c", isError:false}, ctx);
  handlers.agent_settled({aborted:false}, ctx);
});

test("终端区分截断、暂停、中断、失败和重试后完成", async () => {
  const handlers = loadUI();
  let summary;
  let leaf;
  const ctx = {mode:"tui", ui:{setWorkingMessage(){}, setWidget(_, widget) {
    summary = widget?.(null, {fg:(_, s)=>s}).render(80)[0].trim();
  }}};
  ctx.sessionManager = {getLeafId:()=>leaf?.id, getLeafEntry:()=>leaf};
  for (const [reasons, label] of [
    [["length"],"已截断"], [["stop","pause"],"已暂停"], [["error"],"失败"],
    [["length","stop"],"完成"], [["error","stop"],"完成"], [["aborted"],"已中断"],
    [["stop","appended"],"已暂停"],
    [["stop","loop"],"已暂停"],
    [["empty"],"未收到正文"],
  ]) {
    leaf = undefined;
    handlers.agent_start({},ctx);
    if (reasons.at(-1) === "appended") {
      leaf = {id:"notice",type:"custom_message",customType:"ud-paused"};
      reasons.pop();
    }
    if (reasons.at(-1) === "loop") {
      leaf = {id:"loop",type:"message",message:{role:"assistant",stopReason:"error",errorMessage:"UD 已暂停。重复操作。"}};
      reasons.pop();
    }
    for (const stopReason of reasons) handlers.message_end({message:stopReason==="pause"
      ? {role:"custom",customType:"ud-paused"} : {role:"assistant",stopReason:stopReason==="empty"?"stop":stopReason,
        content:[{type:"text",text:stopReason==="empty"?"<think>sample":"正文"}]}},ctx);
    handlers.agent_settled({aborted:reasons.includes("aborted")},ctx);
    assert.equal(summary.split(" · ")[0],label);
  }
});

async function agentUI(t, overrides = {}) {
  const {initTheme} = await import("@earendil-works/pi-coding-agent");
  const {getKeybindings, setKeybindings} = await import("@earendil-works/pi-tui");
  const {KeybindingsManager} = await import(pathToFileURL(join(pkg,"dist/core/keybindings.js")).href);
  const previous = getKeybindings();
  setKeybindings(new KeybindingsManager());
  t.after(() => setKeybindings(previous));
  const component = join(pkg,"dist/modes/interactive/components","tool-execution.js");
  const {ToolExecutionComponent} = await import(pathToFileURL(component).href);
  initTheme("dark");
  let resolve;
  const handlers = loadUI({registerToolRenderer(fn) {resolve = fn;}, ...overrides});
  const make = (id, args, name="subagent") => new ToolExecutionComponent(
    name, id, args, {}, resolve(name, () => undefined), {requestRender(){}}, ".");
  const lines = (component, width=80) => {
    const out = component.render(width).map(plain).filter(Boolean);
    for (const line of out) {
      assert.ok(visibleWidth(line)<=width,line);
      assert.doesNotMatch(line,/HIDDEN|<think|PRIVATE|prompt redacted|↑|↓|➜|❯/);
    }
    return out;
  };
  return {handlers, make, lines};
}

test("long runs of commands collapse without losing errors or mixing user turns", async t => {
  const {handlers,make,lines} = await agentUI(t);
  const components = [];
  const send = (role,content) => handlers.message_end({message:{role,content}},{mode:"tui"});
  const add = i => {
    const call = {type:"toolCall",name:i%2?"bash":"powershell",id:"c"+i,arguments:{command:"echo sample"+i}};
    const c = make(call.id,call.arguments,call.name);
    send("assistant",[call]);
    c.markExecutionStarted();
    c.updateResult({isError:i===3,content:[{type:"text", text:i===3?
      "Traceback\nValueError: max() iterable argument is empty\nCommand exited with code 1":"ok"}]});
    components.push(c);
  };
  for (let i=0;i<100;i++) add(i);
  const rows = () => components.flatMap(c=>lines(c)).map(line=>line.trim()).filter(Boolean);
  assert.deepEqual(rows(),["已执行 100 条命令 · 1 条失败（没有可计算的数据）  Ctrl+O 详情"]);
  assert.equal(lines(components.at(-1),48)[0].trim(),"已执行 100 条命令 · 1 条失败  Ctrl+O 详情");
  components.forEach(c=>c.setExpanded(true));
  assert.match(rows().join("\n"),/Traceback\nValueError/);
  components.forEach(c=>c.setExpanded(false));
  send("user","继续");
  add(101);
  send("assistant",[{type:"text",text:"新的结果"}]);
  add(102);
  assert.equal(rows().length,3);
  assert.doesNotMatch(rows().join(" "),/sample|Traceback/);
});

test("read batches keep the question visible and preserve expanded results, errors and boundaries", async t => {
  const {handlers, make, lines} = await agentUI(t);
  const calls = Array.from({length:8}, (_,i) => ({
    type:"toolCall", name:"read", id:"read-"+i, arguments:{path:"项目-"+i+".md"},
  }));
  const components = calls.map(c => make(c.id, c.arguments, c.name));
  handlers.message_end({message:{role:"assistant",content:calls}},{mode:"tui"});
  for (const component of components) component.markExecutionStarted();
  const rows = (width=80) => components.flatMap(c => lines(c,width));
  assert.match(rows().join(" "), /读取中 8 个文件/);
  for (const [i,component] of components.entries())
    component.updateResult({content:[{type:"text",text:"文件内容"+i}]});
  assert.equal(rows().length,1);
  assert.match(rows(24)[0],/已读取 8 个文件/);
  components[0].updateResult({isError:true,content:[{type:"text",text:"文件不存在"}]});
  assert.match(rows().join(" "),/读取失败.*文件不存在.*已读取 7 个文件/);
  components[1].setExpanded(true);
  assert.match(rows().join(" "),/文件内容1.*已读取 6 个文件/);
  components.forEach(c=>c.setExpanded(true));
  const expanded = rows().join(" ");
  for (let i=1;i<8;i++) assert.ok(expanded.includes("文件内容"+i));
  components.forEach(c=>c.setExpanded(false));
  assert.doesNotMatch(rows().join(" "),/文件内容/);
  const separate = [calls[0], {type:"text",text:"分隔"}, calls[1]];
  handlers.message_end({message:{role:"assistant",content:separate}},{mode:"tui"});
  for (const c of [calls[0],calls[1]]) {
    const read = make(c.id,c.arguments,"read");
    assert.ok(lines(read).join(" ").includes(c.arguments.path));
  }
});

test("the default dock and keyboard focus do not duplicate running rows in the transcript", async t => {
  let focus, dock;
  const {make, lines} = await agentUI(t,{events:{on(key,listener) {
    if (key==="ud:agent-list") focus=listener;
    if (key==="ud:agent-dock") dock=listener;
  }}});
  const group = make("parallel",{tasks:["安装","配置"].map(label=>({agent:"reviewer",label}))});
  group.markExecutionStarted();
  assert.match(lines(group).join(" "),/安装.*配置/);
  dock(true);
  assert.equal(lines(group).length,1);
  assert.match(lines(group)[0],/已完成 0\/2/);
  group.setExpanded(true);
  assert.match(lines(group).join(" "),/安装.*配置/);
  group.setExpanded(false);
  group.updateResult({content:[],details:{asyncId:"batch",results:[]}});
  assert.match(lines(group)[0],/2 项已提交/);
  assert.doesNotMatch(lines(group)[0],/安装|配置/);
  focus(true);
  dock(false);
  assert.equal(lines(group).length,1);
  focus(false);
  assert.match(lines(group).join(" "),/安装.*配置/);
  const {agentLabel} = await import("../cli/suite/team-display.mjs");
  assert.equal(agentLabel("\x1b[35m安装\x1b[0m<think>HIDDEN</think>\n要求"),"安装 要求");
  assert.equal(agentLabel(undefined),undefined);
});

test("agent rows protect both token counters before clipping long task names", async () => {
  const {agentHeader,agentRow} = await import("../cli/suite/team-display.mjs");
  const theme = {fg:(_,s) => s};
  const entry = {state:"running",agent:"reviewer",displayLabel:"核对文档".repeat(40)+"<think>HIDDEN</think>",
    startedAt:0,window:34400,tokens:205500};
  const row = width => plain(agentRow(entry,20,true,theme,width,undefined,273000));
  assert.match(row(105),/● .*▰.*20\. 核对文档.*273s · ↓ 34\.4k window · 205\.5k spent$/);
  assert.match(row(59),/核对文档.*34\.4k.*205\.5k/);
  assert.match(row(40),/↓ 34\.4k  累计 205\.5k$/);
  for (let width=1;width<=160;width++) {
    for (const line of [row(width),agentHeader(theme,width,20,{focused:true,range:"11–20/20"}),agentHeader(theme,width,20,{folded:true})]) {
      assert.ok(visibleWidth(line)<=width,line);
      assert.doesNotMatch(line,/HIDDEN|<think|➜|❯/);
    }
  }
  const pending = plain(agentRow({...entry,window:undefined,tokens:0,state:"queued"},1,false,theme,90,undefined,0));
  assert.match(pending,/排队中.*0 tokens$/);
  assert.doesNotMatch(pending,/window|▰/);
});

test("routine plan updates stay off the transcript, with failures and forced completion still visible", async t => {
  const {make,lines} = await agentUI(t);
  const content = [{type:"text",text:"pi-tasks resume\nNext allowed actions: task_update"}];
  for (const name of ["task_next","task_focus","task_resume","task_checkpoint","task_granularity_check",
    "task_decompose","task_list","task_update","task_evidence","task_decision","task_complete"]) {
    const tool = make(name,{task_id:"T1"},name);
    tool.markExecutionStarted();
    assert.deepEqual(lines(tool),[]);
    tool.updateResult({content});
    assert.deepEqual(lines(tool),[]);
    tool.setExpanded(true);
    assert.match(lines(tool).join(" "),/Next allowed actions/);
    tool.setExpanded(false);
    assert.deepEqual(lines(tool),[]);
  }
  const failed = make("failed",{task_id:"T1"},"task_update");
  failed.updateResult({content,isError:true});
  assert.equal(lines(failed).join("").trim(),"更新进度失败  Ctrl+O 详情");
  failed.setExpanded(true);
  assert.match(lines(failed).join(" "),/pi-tasks resume/);
  const forced = make("forced",{force_with_reason:"override"},"task_complete");
  forced.updateResult({content});
  assert.match(lines(forced).join(" "),/强制结束任务.*Ctrl\+O 详情/);
});

test("successful plan calls stay compact and validation details are available on expansion", async t => {
  const {make,lines}=await agentUI(t);
  const plan = make("plan",{title:"检查依赖"},"task_plan");
  plan.updateResult({content:[{type:"text",text:"Plan validation failed:\n- Plan step 2 failed semantic assessment: step contains multiple independent actions\nRecovery:\nretry_with: task_plan"}],isError:true});
  assert.match(lines(plan).join(" "),/检查依赖.*第 2 步需要拆分.*Ctrl\+O 详情/);
  assert.doesNotMatch(lines(plan).join(" "),/Recovery|retry_with/);
  plan.setExpanded(true);
  assert.match(lines(plan).join(" "),/Recovery:.*retry_with/);
  const next = make("next",{title:"验证配置"},"task_plan");
  next.updateResult({content:[{type:"text",text:"raw parameters"}]});
  assert.match(lines(next).join(" "),/验证配置/);
  assert.doesNotMatch(lines(next).join(" "),/raw parameters/);
});

test("agent details protect the return shortcut on narrow screens and use configured keys", async () => {
  const {liveAgentDetails,inspectorHints} = await import("../cli/suite/team-display.mjs");
  const keys = {close:["escape"],selectUp:["up"],selectDown:["down"],inspect:["return"],stop:["D"]};
  for (let width=34;width<=110;width++) {
    const hint = inspectorHints(keys,width,"2/5");
    assert.ok(visibleWidth(hint)<=width);
    assert.match(hint,/Esc 返回.*2\/5/);
  }
  assert.match(inspectorHints({...keys,close:["q"]},40,"1/3"),/q 返回/);
  const lines = liveAgentDetails({model:"lab/model:high",thinking:"high",taskLabel:"配置加载",toolCount:2},
    "正文。PRIVATE","3s").join(" ");
  assert.match(lines,/配置加载.*已运行 3s.*工具 2.*lab\/model.*推理强度.*high/);
  assert.doesNotMatch(lines, /PRIVATE|:high/);
});

test("adjacent calls share a single expanding Pi row and keep results in request order", async t => {
  const {handlers, make, lines} = await agentUI(t);
  const calls = ["配置","发布","文档"].map((task,i)=>({
    type:"toolCall",name:"subagent",id:"job-"+i,arguments:{agent:"reviewer",task:task+"。PRIVATE"},
  }));
  const [first,second,third] = calls.map(c=>make(c.id,c.arguments));
  handlers.message_end({message:{role:"assistant",content:calls}},{mode:"tui"});
  for (const component of [first,second,third]) component.markExecutionStarted();
  assert.equal(lines(first).length,4);
  assert.deepEqual(second.render(80),[]);
  assert.deepEqual(third.render(80),[]);
  const finish = (c,answer) => c.updateResult({content:[],details:{results:[
    {agent:"reviewer",sessionName:"PRIVATE",task:"[prompt redacted]",exitCode:0,
      finalOutput:"<think>HIDDEN</think>"+answer,progressSummary:{toolCount:2,durationMs:1500}},
  ]}});
  finish(third,"第三项");
  assert.match(lines(first)[0],/1\/3/);
  finish(first,"第一项");
  finish(second,"第二项");
  assert.equal(lines(first).length,1);
  assert.match(lines(first)[0],/3 项已完成.*Ctrl\+O 详情/);
  first.setExpanded(true);
  assert.match(lines(first).join(" "),/第一项.*第二项.*第三项/);
  first.setExpanded(false);
  assert.equal(lines(first).length,1);
  const again = make("job-0",{agent:"worker",task:"新委派"});
  assert.match(lines(again)[0],/新委派/);
  assert.doesNotMatch(lines(again)[0],/配置/);
});

test("parallel workflow labels follow child IDs, keep rejected work visible and bound the list", async t => {
  const {make,lines} = await agentUI(t);
  const tasks = Array.from({length:8},(_,i)=>({agent:"scout",task:"PRIVATE",label:"任务"+(i+1)}));
  const component = make("batch",{tasks});
  const details = {workflowChildren:{children:[
    {childId:"task-8",state:"running"},{childId:"task-3",state:"completed"},
  ]},results:[{workflowKey:"task-3",exitCode:0,acceptance:{status:"rejected"},finalOutput:"<think>HIDDEN"}]};
  component.updateResult({details,content:[{type:"text",text:"PRIVATE"}]},true);
  const compact = lines(component,42);
  assert.equal(compact.length,6);
  assert.match(compact[1],/任务3.*未通过/);
  assert.match(compact[2],/任务8.*执行中/);
  assert.match(compact.at(-1),/另有 4 项/);
  component.setExpanded(true);
  assert.equal(lines(component).filter(s=>s.includes("任务")).length,8);
  for(let width=1;width<=96;width++) lines(component,width);
  component.updateResult({content:[],details:{results:tasks.map((t,i)=>({
    workflowKey:"task-"+(i+1),exitCode:0,acceptance:{status:i===7?"rejected":"not-required"},
  }))}});
  component.setExpanded(false);
  assert.match(lines(component)[0],/已完成 7\/8.*1 项需处理/);
  assert.match(lines(component)[1],/任务8.*未通过/);
});

test("rejected batches show one actionable reason without inventing eight failed children",async t=>{
  const {make,lines}=await agentUI(t);
  const tasks=Array.from({length:8},()=>({agent:"worker",task:"PRIVATE"}));
  for (const legacy of [true,false]) {
    const c=make("reject-"+legacy,{tasks,async:true});
    const reason=legacy?"tasks input exceeds 16384 bytes.":"tasks 共 280000 字节，超过 262144 字节。请保留所有任务并分批提交。";
    c.updateResult({content:[{type:"text",text:reason}],isError:true,
      details:legacy?undefined:{mode:"workflow",admission:"rejected",results:[]}});
    const view=lines(c,42).join("");
    assert.match(view,/未启动 8 项/);
    assert.match(view,legacy?/16384/:/分批/);
    assert.doesNotMatch(view,/失败|已完成|需处理/);
    for(let width=1;width<=96;width++) lines(c,width);
    c.setExpanded(true);
    assert.ok(lines(c,100).join("").includes(reason));
  }
});

test("mixed child failures keep successes and distinguish timeout from truncated output",async t=>{
  const {make,lines}=await agentUI(t);
  const c=make("mixed",{tasks:["甲","乙","丙"].map(label=>({agent:"worker",label}))});
  c.updateResult({content:[],isError:true,details:{results:[
    {workflowKey:"task-2",exitCode:1,error:"Subagent timed out after 30000ms."},
    {workflowKey:"task-3",exitCode:1,error:"Response was truncated: the model reached its maximum output length."},
    {workflowKey:"task-1",exitCode:0},
  ]}});
  const view=lines(c).join(" ");
  assert.match(view,/已完成 1\/3.*2 项需处理/);
  assert.match(view,/甲.*已完成.*乙.*超时.*丙.*输出截断/);
  const wait=make("wait-mixed",{},"bg_wait");
  wait.updateResult({content:[],isError:true,details:{completions:[{success:false,results:[
    {agent:"reviewer",success:true},{agent:"worker",success:false,error:"Subagent timed out after 30000ms."},
  ]}]}});
  wait.setExpanded(true);
  assert.match(lines(wait).join(" "),/1 项需处理.*reviewer.*已完成.*worker.*超时/);
});

test("chains, errors and background receipts distinguish queued, stopped, submitted and completed work", async t => {
  const {make,lines} = await agentUI(t);
  const chain = make("chain",{chain:[{agent:"a",task:"准备"},{parallel:[{agent:"b",task:"整理"},{agent:"c",task:"检查"}]}]});
  chain.updateResult({content:[],details:{workflowChildren:{children:[
    {childId:"step-2-2",state:"stopped"},{childId:"step-1",state:"completed"},
  ]}}},true);
  assert.match(lines(chain).join(" "),/准备.*已完成.*整理.*排队中.*检查.*已停止/);
  const call = make("one",{agent:"scout",task:"检查"});
  call.updateResult({content:[{type:"text",text:"角色不存在\nPRIVATE"}],isError:true});
  assert.match(lines(call).join(" "),/失败.*角色不存在/);
  call.updateResult({content:[{type:"text",text:"Subagent produced no output after terminal assistant stopReason"}],isError:true});
  assert.match(lines(call).join(" "),/失败.*没有返回结果/);
  const background = make("bg",{async:true,tasks:[{agent:"a"},{agent:"b"}]});
  background.updateResult({content:[],details:{asyncId:"async",results:[]}});
  assert.match(lines(background)[0],/2 项已提交/);
  const wait = make("wait",{},"bg_wait");
  wait.updateResult({content:[{type:"text",text:"PRIVATE"}],details:{completions:[{success:false}]}});
  assert.match(lines(wait)[0],/1 项需处理/);
  wait.updateResult({content:[{type:"text",text:"PRIVATE"}],details:{
    completions:[{success:true,results:[{agent:"reviewer",success:true}]}],
  }});
  wait.setExpanded(true);
  assert.match(lines(wait).join(" "),/reviewer.*已完成/);
  const {backgroundSummary} = await import("../cli/suite/team-display.mjs");
  assert.equal(backgroundSummary([{status:"complete"}]),"");
  assert.equal(backgroundSummary([{mode:"workflow",status:"running"}]),"");
  assert.equal(backgroundSummary([{mode:"workflow",status:"failed"}]),"");
  assert.equal(backgroundSummary([{mode:"workflow",status:"failed"},{status:"paused"}]),"后台任务  1 项已暂停");
  assert.equal(backgroundSummary([{status:"complete"},{status:"failed"}]),"后台任务  1 项已完成 · 1 项失败");
});

test("editor hints follow Pi's live expansion state, configured keys and restored sessions", async () => {
  const {KeybindingsManager} = await import(pathToFileURL(join(pkg,"dist/core/keybindings.js")).href);
  const keys = new KeybindingsManager();
  let editor, expanded = false, hidden = true;
  const handlers = loadUI({getCommands:()=>[], getSettings:()=>({hideThinkingBlock:hidden})});
  const ctx = {
    mode:"tui",
    sessionManager:{getBranch:()=>[], getSessionName:()=>undefined},
    ui:{
      theme:{fg:(_,s)=>"\x1b[36m"+s+"\x1b[39m", bold:s=>s},
      getToolsExpanded:()=>expanded,
      setEditorComponent(factory) {
        editor = factory({terminal:{rows:24}}, {borderColor:s=>s}, keys);
      },
      setHeader(){}, setFooter(){}, setHiddenThinkingLabel(){}, setWorkingMessage(){}, setWorkingIndicator(){},
    },
  };
  const border = width => {
    const line = editor.render(width)[0];
    assert.equal(visibleWidth(line), width);
    return plain(line);
  };
  handlers.session_start({reason:"startup"},ctx);
  assert.match(plain(editor.render(80)[1]),/输入消息，按 \/ 查看命令/);
  assert.equal(editor.getText(),"");
  editor.addToHistory("上个任务");
  editor.addToHistory("/btw 这不应写入输入历史");
  editor.handleInput("\x1b[A");
  assert.equal(editor.getText(), "上个任务");
  editor.handleInput("\x1b[B");
  assert.equal(editor.getText(), "");
  assert.equal(visibleWidth(editor.render(80)[1]),80);
  let escapes = 0;
  editor.onEscape=()=>escapes++;
  editor.handleInput("\x1b继");
  editor.handleInput("续");
  assert.equal(escapes,1);
  assert.equal(editor.getText(),"继续");
  assert.doesNotMatch(plain(editor.render(80)[1]),/输入消息/);
  editor.setText("");
  assert.match(border(80), /UltraDimension .*Ctrl\+O 展开工具输出  Ctrl\+T 展开思考/);
  assert.match(border(42), /UD .*Ctrl\+O 展开工具  Ctrl\+T 展开思考/);
  assert.match(border(26), /Ctrl\+O 展开工具 $/);
  assert.doesNotMatch(border(16), /Ctrl/);
  expanded = true;
  assert.match(border(80), /Ctrl\+O 收起工具输出  Ctrl\+T 展开思考/);
  hidden = false;
  assert.match(border(80), /Ctrl\+O 收起工具输出  Ctrl\+T 收起思考/);
  handlers.session_start({reason:"resume"},ctx);
  assert.match(border(42), /Ctrl\+O 收起工具  Ctrl\+T 收起思考/);
  keys.setUserBindings({"app.tools.expand":["shift+ctrl+e","f4"], "app.thinking.toggle":[]});
  assert.match(border(80), /Shift\+Ctrl\+E 收起工具输出/);
  assert.doesNotMatch(border(80), /Ctrl\+[OT]|思考/);
  for (let w = 1; w <= 120; w++) {
    const line = border(w);
    if (line.includes("Shift")) assert.match(line,/Shift\+Ctrl\+E 收起工具/);
  }
  keys.setUserBindings({"app.tools.expand":[], "app.thinking.toggle":"f6"});
  assert.match(border(80), /F6 收起思考/);
  assert.doesNotMatch(border(80), /工具/);
  keys.setUserBindings({});
  editor.setText("滚动输入\n".repeat(12));
  assert.match(border(80), /more/);
  assert.doesNotMatch(border(80), /Ctrl/);
  handlers.session_shutdown();
});

test("command menu localizes labels without changing completion values or file arguments", async () => {
  const { CombinedAutocompleteProvider }=await import("@earendil-works/pi-tui");
  const provider = commandMenu(new CombinedAutocompleteProvider([
    {name:"settings",description:"Open settings menu"},
    {name:"custom",description:"扩展说明",getArgumentCompletions:()=>[{value:"a",label:"a"}]},
  ]));
  const get = s => provider.getSuggestions([s],0,s.length,{signal:new AbortController().signal});
  const {items,prefix}=await get("/");
  assert.deepEqual(items[0],{value:"settings",label:"/settings",description:"偏好设置"});
  assert.equal(items[1].description,"扩展说明");
  assert.deepEqual(provider.applyCompletion(["/"],0,1,items[0],prefix).lines,["/settings "]);
  assert.deepEqual((await get("/custom ")).items,[{value:"a",label:"a"}]);
});

test("live and restored compaction summaries keep mouse and keyboard expansion", async t => {
  await agentUI(t);
  const {styleSummary} = await import("./layout.ts");
  const {CompactionSummaryMessageComponent} = await import("@earendil-works/pi-coding-agent");
  for (const resumed of [true,false]) {
    const doc = new Container(), head = new Container(), chat = new Container(), banner = new Text("UD");
    head.addChild(banner);
    for (const part of [head,new Container(),chat]) doc.addChild(part);
    const row = new CompactionSummaryMessageComponent({summary:"保留的摘要",tokensBefore:98000});
    const transcript = Array.from({length:12},()=>new Text("历史记录"));
    if (!resumed) for (const item of transcript) chat.addChild(item);
    chat.addChild(new Spacer(1));
    chat.addChild(row);
    if (resumed) for (const item of transcript) chat.addChild(item);
    chat.addChild(new Spacer(1));
    chat.addChild(new Text(resumed ? "Session compacted 2 times" : "保留用量",1,0));
    const count = chat.children.length;
    for (let i=0;i<3;i++) styleSummary([doc],banner,{fg:(_,s)=>s});
    assert.equal(chat.children.length,count-(resumed?2:0));
    assert.deepEqual(row.render(80),[" 已整理较早的对话  Ctrl+O 查看摘要"]);
    assert.ok(visibleWidth(row.render(10)[0])<=10);
    assert.equal(row.handleMouse({type:"click",button:"left",x:2,y:0,screenX:2,screenY:4,width:80}).handled,true);
    assert.match(row.render(80).map(plain).join(""),/保留的摘要/);
    row.setExpanded(false);
    assert.equal(row.render(80).length,1);
  }
});

test("only the matching toggle notice at the tail of the current Pi chat is removed", () => {
  const doc = new Container(), head = new Container(), chat = new Container(), banner = new Text("UD");
  head.addChild(banner);
  for (const part of [head,new Container(),chat]) doc.addChild(part);
  const status = "Tool output: collapsed";
  const notice = new Text(status,1,0), keep = new Text("工具失败",1,0);
  for (const part of [keep,new Spacer(1),notice]) chat.addChild(part);
  removeToggleStatus([doc],new Text("other"),status);
  removeToggleStatus([doc],banner,"Thinking blocks: hidden");
  assert.equal(chat.children.length,3);
  removeToggleStatus([doc],banner,status);
  assert.deepEqual(chat.children,[keep]);
});

test("source caveats remain readable and legacy review instructions stay private", async () => {
  const { initTheme } = await import("@earendil-works/pi-coding-agent");
  initTheme("dark");
  const renderers = new Map();
  loadUI({registerMessageRenderer(name, render) { renderers.set(name, render); }});
  const note = renderers.get("web-sources")({content:"仅取得摘要"}, {outputPad:1});
  assert.match(note.render(60).map(plain).join(""), /来源核对.*仅取得摘要/);
  assert.deepEqual(renderers.get("web-check")({content:"内部复查指令"}).render(60), []);
});

test("web review only retires the trailing assistant message in the active chat", async () => {
  const { AssistantMessageComponent, initTheme } = await import("@earendil-works/pi-coding-agent");
  const { retireDraft } = await import("./layout.ts");
  initTheme("dark");
  const doc = new Container(), head = new Container(), chat = new Container(), header = new Text("UD");
  head.addChild(header);
  for (const part of [head, new Container(), chat]) doc.addChild(part);
  const user = new Text("请核实");
  chat.addChild(user);
  chat.addChild(new AssistantMessageComponent());
  retireDraft([doc], new Text("other"));
  assert.equal(chat.children.length, 2);
  retireDraft([doc], header);
  retireDraft([doc], header);
  assert.deepEqual(chat.children, [user]);
});

test("model and settings cursors are styled without changing transcript arrows", async () => {
  const {ModelSelectorComponent,SettingsSelectorComponent}=await import("@earendil-works/pi-coding-agent");
  const {nativeSelectorOpen}=await import("./layout.ts");
  const slot = new Container(), chat = new Container();
  chat.addChild(new Text("→ 原文",0,0));
  assert.equal(nativeSelectorOpen([chat]),false);
  for (const Component of [ModelSelectorComponent,SettingsSelectorComponent]) {
    slot.clear();
    const dialog = Object.create(Component.prototype);
    dialog.render=()=>["\x1b[36m→ 选项\x1b[0m","  A → B"];
    slot.addChild(dialog);
    assert.equal(nativeSelectorOpen([chat,slot]),true);
    const render = dialog.render;
    nativeSelectorOpen([chat,slot]);
    assert.equal(dialog.render,render);
    assert.deepEqual(dialog.render(40).map(plain),["● 选项","  A → B"]);
    assert.equal(chat.render(40)[0].trim(),"→ 原文");
  }
});

test("footer keeps the model, token usage and version independent of active tools", async () => {
  let footer, hiddenLabel;
  const statuses = new Map([["ud", "UD · 自动 · 复核开 · 空闲"], ["ud-version", "UD v9.8.7"]]);
  let active = ["web_search"];
  const handlers = loadUI({
    getCommands: () => [{name:"ud"}], getActiveTools: () => active, getThinkingLevel: () => "xhigh"});
  const ctx = {
    mode:"tui", cwd:"项目", model:{provider:"lab", id:"sample-long-id-Uncensored"},
    getContextUsage: () => ({percent:12, contextWindow:65536}),
    sessionManager:{getSessionName: () => undefined, getBranch: () => [], getLeafId: () => "a"},
    ui:{
      setHeader() {}, setEditorComponent() {}, setWorkingMessage() {}, setWorkingIndicator() {},
      setHiddenThinkingLabel(label) { hiddenLabel = label; },
      setFooter(factory) {
        footer = factory({}, {fg: (role, text) => (role === "thinkingText" ? "\x1b[94m" : "\x1b[36m") + text + "\x1b[39m"}, {
          onBranchChange: () => () => {}, getExtensionStatuses: () => statuses, getGitBranch: () => "main"
        });
      }
    }
  };
  handlers.session_start({reason:"resume"}, ctx);
  assert.equal(hiddenLabel, "");
  const lines = footer.render(100).map(plain);
  assert.match(lines[0], /^lab · sample-long-id-Uncensored +xhigh  12%\/64K$/);
  active = [];
  assert.deepEqual(footer.render(100).map(plain), lines);
  assert.ok(footer.render(100)[1].startsWith("\x1b[94mUD v9.8.7 Uncensored\x1b[39m"));
  assert.match(lines[1], /^UD v9\.8\.7 Uncensored · 项目  \(main\) +UD · 自动/);
  ctx.model.contextWindow = 1_000_000;
  ctx.getContextUsage = () => ({percent:5.4083, contextWindow:ctx.model.contextWindow});
  assert.match(plain(footer.render(100)[0]), /5\.4%\/1M/);
  ctx.model.contextWindow = 1_048_576;
  assert.match(plain(footer.render(100)[0]), /5\.4%\/1M/);
  assert.equal(ctx.model.id, "sample-long-id-Uncensored");
  statuses.set("extra", "长状态".repeat(30));
  for (let width = 1; width <= 120; width++) {
    const rows = footer.render(width);
    if (width >= 40) assert.ok(plain(rows[0]).includes(ctx.model.id), String(width));
    assert.ok(rows.every(row => visibleWidth(row) <= width), String(width));
    const badge = "UD v9.8.7 Uncensored";
    if (width >= visibleWidth(badge)) assert.ok(plain(rows[1]).startsWith(badge), String(width));
  }
  statuses.delete("extra");
  ctx.model.id = "Other";
  assert.doesNotMatch(plain(footer.render(100).join("")), /Uncensored/);
  assert.match(plain(footer.render(100)[1]), /^UD v9\.8\.7 · 项目/);
  statuses.clear();
  ctx.model.id = "Other-Uncensored";
  assert.match(plain(footer.render(100)[0]), /Other-Uncensored/);
  assert.match(plain(footer.render(100)[1]), /^项目/);
  footer.dispose();
});

test("wide, short, compact and resumed sessions", () => {
  const wide = plain(welcome(info, 100, 30, false).join("\n"));
  for (const text of ["超维方程", "UD-Uncensored · 开源终端助手", "65,536", "xhigh", "/ud", "/btw", "随口问"])
    assert.ok(wide.includes(text), text);
  const small = plain(welcome(info, 70, 24, false).join("\n"));
  assert.match(small, /\/btw +随口问/);
  for (const [width,rows,resume] of [[100,30,false],[70,24,false],[42,20,false],[80,18,false],[100,30,true]]) {
    const view = plain(welcome(info,width,rows,resume).join("\n"));
    assert.doesNotMatch(view,/联网|\/web|Web (ON|OFF)|已关闭|已开启/);
  }
  assert.match(small, /UD-Uncensored · 开源终端助手/);
  assert.match(wide.split("\n")[0], /^╭── 超维方程/);
  assert.equal(visibleWidth(wide.split("\n")[0]), 76);
  assert.equal(wide.split("\n").length, 17);
  assert.deepEqual(welcome(info, 205, 49, false), welcome(info, 76, 24, false));
  assert.equal(wide.split("\n").filter(line => /[\u2801-\u28ff]/u.test(line)).length, 13);
  assert.doesNotMatch(small, /[\u2801-\u28ff]/u);
  assert.equal(welcome(info, 120, 40, true).length, 1);
  assert.equal(plain(welcome({...info,model:"long-model-name"}, 42, 22, true)[0]), "超维方程  /  UltraDimension");
  assert.equal(welcome(info, 110, 10, false).length, 1);
});

test("hide only startup skill warnings, never chat, extension errors or other layouts", () => {
  const doc = new Container(), head = new Container(), resources = new Container(), chat = new Container();
  const banner = new Text("banner"), warning = new Text("\x1b[33m[Skill warnings]\x1b[0m\nexample", 0, 0);
  const issue = new Text("[Extension issues]", 0, 0);
  head.addChild(banner);
  for (const block of [head, resources, chat]) doc.addChild(block);
  for (const row of [warning, new Spacer(1), issue]) resources.addChild(row);
  chat.addChild(warning);
  hideSkillWarnings([doc], new Text("unrelated"));
  assert.equal(resources.children.length, 3);
  hideSkillWarnings([doc], banner);
  assert.deepEqual(resources.children, [issue]);
  assert.deepEqual(chat.children, [warning]);
});

test("CJK, long names, ANSI and narrow terminals respect the column budget", () => {
  const long = "测试·".repeat(60);
  for (let width = 1; width <= 130; width++) {
    const lines = welcome({ ...info, model: long }, width, 32, false);
    for (const line of lines) {
      assert.ok(visibleWidth(line) <= width, String(width));
      if (lines.length > 1) assert.equal(visibleWidth(line), visibleWidth(lines[0]));
    }
    assert.ok(visibleWidth(split(long, "状态", width)) <= width);
  }
  assert.equal(clean("a\n\x1b[31mb\x1b[0m"), "a b");
});

test("only presentation changes, all failures use safe summaries and successes retain native details", () => {
  let resolve;
  registerTools({ registerToolRenderer(fn) { resolve = fn; } });
  const original = { renderResult: () => new Text("native",0,0) };
  assert.equal(resolve("unrelated", () => original).renderShell, "self");
  const read = resolve("read", () => original);
  const theme = { fg: (_, s) => s };
  const ctx = { args: {path:"示例.md"}, isPartial:false, durationMs:43 };
  const open = resolve("web_open", () => original);
  assert.deepEqual(open.renderCall({url:"W9.1"}, theme, ctx).render(70), [" 查阅原文"]);
  const search = resolve("web_search", () => original);
  assert.deepEqual(search.renderCall({query:"格式规范"}, theme, ctx).render(70), [" 检索资料  格式规范"]);
  assert.match(open.renderCall({url:"W9.1"}, theme, {...ctx,expanded:true}).render(70)[0], /W9\.1/);
  const result = { content: [{ type: "text", text: "first\nsecond" }] };
  const call = opts => read.renderCall(ctx.args, theme, {...ctx,...opts});
  assert.deepEqual(call().render(70), [" 读取  示例.md"]);
  assert.deepEqual(call({isPartial:true}).render(70), [" 读取…  示例.md"]);
  assert.deepEqual(call({isError:true}).render(70), []);
  assert.deepEqual(call({durationMs:1234}).render(70), [" 读取  示例.md"]);
  for (let w = 1; w < 40; w++) assert.ok(visibleWidth(call().render(w)[0]) <= w);
  assert.deepEqual(read.renderResult(result, {}, theme, ctx).render(70), []);
  assert.deepEqual(read.renderResult(result, {isPartial:true}, theme, ctx).render(70), []);
  assert.equal(read.renderResult({content:[{type:"image"},...result.content]}, {}, theme, ctx).render(70)[0].trim(), "[图片]");
  assert.match(read.renderResult(result, { expanded: true }, theme, ctx).render(70)[0], /native/);
  const error = read.renderResult(result, {}, theme, { ...ctx, isError: true });
  assert.match(error.render(70).join("\n"), /读取失败/);
  assert.doesNotMatch(error.render(70).join("\n"), /first|second/);
  assert.equal(result.content[0].text, "first\nsecond");
});

test("malformed inputs and future tools never dump arguments, even on replay or when expanded", async t => {
  const {make,lines} = await agentUI(t);
  for (const name of ["edit","write","read","bash","web_open","task_plan","task_update","subagent","bg_wait","mcp__sample","unknown"]) {
    const args = {edits:"PRIVATE".repeat(1500)};
    const c = make(name,args,name);
    const error = "Validation failed for tool \""+name+"\":\n  - path: missing\n\nReceived arguments:\n"+JSON.stringify(args);
    const result = {content:[{type:"text",text:error}],isError:true};
    c.updateResult(result);
    const short = lines(c,100).join(" ");
    assert.doesNotMatch(short,/Received arguments|Validation failed|missing|edits/);
    assert.equal(lines(c,100).length,1);
    assert.match(short,/(未执行|未启动).*参数格式错误.*Ctrl\+O/);
    for(const width of [1,12,38,76,180]) lines(c,width);
    c.setExpanded(true);
    assert.match(lines(c,100).join(" "),/path: missing/);
    assert.doesNotMatch(lines(c,100).join(" "),/Received arguments|PRIVATE/);
    c.setExpanded(false);
    assert.equal(lines(c,100).join(" "),short);
    assert.equal(result.content[0].text,error);
  }
});

test("an extension cannot expose raw errors via native or broken fallback renderers", () => {
  let resolve;
  registerTools({registerToolRenderer(fn){ resolve=fn; }});
  const theme = {fg:(_,text)=>text}, args = {query:"PRIVATE INPUT"};
  const ctx = {args,isError:true,keyText:()=>"ctrl+o"};
  const fixture = ["unrecognized stack", ["Authorization","PRIVATE"].join(": "), "--token PRIVATE", "line\n".repeat(1000)];
  const result = {content:[{type:"text",text:fixture.join("\n")}]};
  const fail = () => { throw Error("PRIVATE"); };
  for (const next of [fail,()=>({renderCall:fail,renderResult:fail}),()=>({
    renderCall:()=>({render:fail,invalidate:fail}),renderResult:()=>new Text("PRIVATE")})]) {
    const ext = resolve("custom",next);
    const row = ext.renderResult(result,{},theme,ctx).render(120);
    assert.equal(row.length,1);
    assert.match(row[0],/扩展工具失败.*Ctrl\+O/);
    assert.doesNotMatch(row[0],/PRIVATE|stack/);
    const detail = ext.renderResult(result,{expanded:true},theme,ctx).render(80).join("");
    assert.equal(detail.includes("PRIVATE"),false);
    assert.match(detail,/已隐藏/);
    assert.match(detail,/unrecognized stack/);
    const call = ext.renderCall(args,theme,{...ctx,isError:false,expanded:true});
    assert.doesNotThrow(()=>call.invalidate());
    assert.doesNotThrow(()=>call.render(50));
  }
});

test("adjacent reads of the same file join across model steps, never across a reply", async t=>{
  const {make,lines,handlers} = await agentUI(t);
  const send = content => handlers.message_end({message:{role:"assistant",content}},{mode:"tui"});
  const read = (id,offset)=>{
    const args={path:"example.txt",offset};
    send([{type:"toolCall",name:"read",arguments:args,id}]);
    const c=make(id,args,"read");
    c.updateResult({content:[{type:"text",text:"chunk "+offset}]});
    return c;
  };
  const a=read("a",1), b=read("b",50);
  assert.match(lines(a)[0],/读取 example.txt · 2 次/);
  assert.deepEqual(lines(b),[]);
  send([{type:"text",text:"接下来检查另一段"}]);
  const c=read("c",75);
  assert.equal(lines(c).length,1);
  a.setExpanded(true);
  assert.match(lines(a).join(" "),/chunk 1/);
  assert.match(lines(b)[0],/example.txt/);
});
