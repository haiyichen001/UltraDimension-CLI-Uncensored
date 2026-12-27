import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pkg from "./package.json" with { type: "json" };
import { applyModelContext, clearManagedBudget, endpointLimits } from "./lib/context.mjs";
import { createStreamJsonLineGuard } from "./lib/stdout-guard.mjs";
import { createMobileServer } from "./lib/mobile.mjs";

const entry = resolve(process.env.UD_TEST_ENTRY || join(import.meta.dirname, "ud.mjs"));
const node = process.env.UD_TEST_NODE || process.execPath;
const scratch = mkdtempSync(join(tmpdir(), "ud smoke 中文 "));
const env = {...process.env, UD_HOME: join(scratch,"profile"), PI_CODING_AGENT_DIR:join(scratch,"other"),
  PI_OFFLINE:"1"};
delete env.NODE_OPTIONS;
const agent = join(env.UD_HOME,"agent");
const read = name => JSON.parse(readFileSync(join(agent,name),"utf8"));
test.after(() => rmSync(scratch, {recursive:true,force:true}));

function run(args, opts = {}, expected = 0) {
  const r = spawnSync(node, [entry,...args], {env,cwd:scratch,encoding:"utf8",timeout:60000,...opts});
  assert.ifError(r.error);
  assert.equal(r.status, expected, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout + r.stderr, /mock-secret/);
  return r.stdout;
}
test("stream-json stdout guard keeps NDJSON lines and diverts plain text", () => {
  const json = [], diverted = [];
  const guard = createStreamJsonLineGuard(line => json.push(line), line => diverted.push(line));
  guard.write('{"type":"agent_end"}\nplain log\n{"part');
  guard.write('ial":true}\n');
  guard.write("tail without newline");
  guard.flush();
  assert.deepEqual(json, ['{"type":"agent_end"}\n', '{"partial":true}\n']);
  assert.deepEqual(diverted, ["[stdout-guard] plain log\n", "[stdout-guard] tail without newline\n"]);
});
test("stream-json stdout guard reassembles UTF-8 split across chunks", () => {
  const json = [], diverted = [];
  const guard = createStreamJsonLineGuard(line => json.push(line), line => diverted.push(line));
  const bytes = Buffer.from('{"text":"中文"}\n', "utf8");
  // "中" starts at byte 9; split inside its 3-byte sequence.
  guard.write(bytes.subarray(0, 10));
  guard.write(bytes.subarray(10, 12));
  guard.write(bytes.subarray(12));
  guard.flush();
  assert.deepEqual(json, ['{"text":"中文"}\n']);
  assert.deepEqual(diverted, []);
});
test("mobile rejects an empty inline token instead of prompting for one", () => {
  // Separate profile: the mobile command prepares the agent directory before
  // parsing its arguments, and the help test below asserts it stays absent.
  const r = spawnSync(node, [entry, "mobile", "--token="], {
    env: { ...env, UD_HOME: join(scratch, "mobile-token-profile") }, cwd: scratch, encoding: "utf8", timeout: 60000,
  });
  assert.ifError(r.error);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /--token 不能为空/);
});
test("mobile server serves the app and completes a mock RPC turn over SSE", async () => {
  const transport = new URL("./test/transport.mjs", import.meta.url).href;
  const mobileEnv = { ...env, UD_HOME: join(scratch, "mobile-profile") };
  const loginEnv = { ...mobileEnv, NODE_OPTIONS: "--import=" + transport, UD_TEST_ACTIONS: "[]",
    UD_TEST_TRACE: join(scratch, "mobile-login-trace.jsonl") };
  writeFileSync(loginEnv.UD_TEST_TRACE, "");
  const login = spawnSync(node, [entry, "login", "--base-url", "https://example.invalid/v1", "--key-stdin"],
    { env: loginEnv, cwd: scratch, encoding: "utf8", timeout: 60000, input: "fake-key\n" });
  assert.equal(login.status, 0, login.stderr + login.stdout);

  const traceFile = join(scratch, "mobile-trace.jsonl");
  writeFileSync(traceFile, "");
  const server = createMobileServer({
    port: 0, host: "127.0.0.1", token: "test-token", entry, cwd: scratch, captureStderr: true,
    piArgs: ["--offline", "--no-context-files", "--no-mcp", "--no-skills", "--ud-continue", "off"],
    env: { ...mobileEnv, NODE_OPTIONS: "--import=" + transport,
      UD_TEST_ACTIONS: JSON.stringify(Array(8).fill("UD_MOBILE_OK")), UD_TEST_TRACE: traceFile },
  });
  await server.listen();
  const base = "http://127.0.0.1:" + server.port;
  const reader = { cancel: async () => {} };
  try {
    const page = await (await fetch(base + "/")).text();
    assert.match(page, /UD 手机端/);
    assert.match(page, /viewport/);
    assert.match(await (await fetch(base + "/app.js")).text(), /EventSource/);
    assert.equal((await fetch(base + "/api/status")).status, 401);
    const status = await (await fetch(base + "/api/status", { headers: { "x-ud-token": "test-token" } })).json();
    assert.equal(status.version, pkg.version);
    assert.equal((await fetch(base + "/nope")).status, 404);
    assert.equal((await fetch(base + "/%2e%2e/package.json")).status, 404);

    const eventsRes = await fetch(base + "/api/events", { headers: { "x-ud-token": "test-token" } });
    assert.equal(eventsRes.status, 200);
    const bodyReader = eventsRes.body.getReader();
    reader.cancel = () => bodyReader.cancel().catch(() => {});
    const decoder = new TextDecoder();
    const events = [];
    let buffer = "";
    const pump = (async () => {
      for (;;) {
        const { value, done } = await bodyReader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          for (const line of chunk.split("\n"))
            if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
        }
      }
    })();
    const waitFor = async (pred, ms = 90000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (events.some(pred)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail("mobile SSE timeout: " + JSON.stringify({ events: events.slice(-6), stderr: server.bridge.stderrTail }));
    };

    const posted = await fetch(base + "/api/prompt", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ud-token": "test-token" },
      body: JSON.stringify({ message: "请回复确认标记" }),
    });
    assert.equal(posted.status, 202);
    const tooLong = await fetch(base + "/api/prompt", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ud-token": "test-token" },
      body: JSON.stringify({ message: "x".repeat(20001) }),
    });
    assert.equal(tooLong.status, 400);
    assert.match((await tooLong.json()).error, /too long/);
    await waitFor((e) => e.type === "assistant" && e.text.includes("UD_MOBILE_OK"));
    await waitFor((e) => e.type === "done");
    assert.ok(events.some((e) => e.type === "user" && e.text.includes("确认标记")));
    assert.ok(!events.some((e) => e.type === "error"), JSON.stringify(events));
    await reader.cancel();
    await pump.catch(() => {});
  } finally {
    await server.close();
  }
  assert.equal(server.bridge.child, null);
});
test("help and version do not write user files", () => {
  const help = run(["--help"]);
  assert.match(help,/ud --resume/);
  assert.ok(help.includes(pkg.repository.url));
  assert.ok(help.includes("/ud repo"));
  assert.equal(run(["--version"]).trim(),"UltraDimension " + pkg.version);
  for (const cmd of ["login","models","use","logout","doctor","errors","web","web install","web use","update"]) {
    for (const flag of ["--help","-h"]) {
      const help = run([...cmd.split(" "), flag]);
      assert.ok(help.startsWith("ud " + cmd), cmd);
      assert.doesNotMatch(help, /UD_HOME|^Node /m);
    }
  }
  assert.ok(!existsSync(agent));
});
test("offline diagnostics work without a model, respect opt-out and recover from broken settings", () => {
  const profile = join(scratch, "error-profile");
  const local = { ...env, UD_HOME: profile, UD_DIAGNOSTICS: "1" };
  const report = () => JSON.parse(run(["errors","--json"], { env: local }));
  assert.equal(report().count, 0);
  assert.ok(!existsSync(profile));
  run(["--agent-dir","private-text"], { env: { ...local, UD_DIAGNOSTICS: "0" } }, 1);
  run(["--no-session","--agent-dir","private-text"], { env: local }, 1);
  assert.ok(!existsSync(profile));
  run(["--agent-dir","private-text"], { env: local }, 1);
  assert.equal(report().count, 1);
  assert.doesNotMatch(JSON.stringify(report()), /private-text/);
  const input = '{"type":"prompt","message":"/ud errors 1"}\n';
  const output = run(["--offline","--no-session","--no-tools","--mode","rpc"], { input, env: local });
  const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.ok(events.some(e => e.method === "notify" && /本地错误.*1 次/.test(e.message)));
  assert.ok(!events.some(e => e.type === "agent_start"));
  const settings = join(profile, "agent", "settings.json");
  writeFileSync(settings, "{");
  run(["doctor"], { env: local }, 1);
  assert.equal(report().count, 2);
  assert.match(run(["errors", "--days", "30"], { env: local }), /配置异常/);
  run(["errors", "clear"], { env: local });
  assert.equal(report().count, 0);
  assert.equal(readFileSync(settings, "utf8"), "{");
});
test("the repository command works offline without a configured model", () => {
  const input = ["help", "repo"].map(cmd => JSON.stringify({type:"prompt", message:"/ud " + cmd})).join("\n") + "\n";
  const output = run(["--offline","--no-session","--no-tools","--mode","rpc"], {
    input, env: {...env, UD_HOME: join(scratch, "repo-profile")},
  });
  const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
  const notices = events.filter(e => e.method === "notify").map(e => e.message);
  assert.ok(notices.some(text => text.includes("/ud repo")));
  assert.ok(notices.includes(pkg.repository.url));
  assert.ok(!events.some(e => e.type === "agent_start"));
});
test("bootstrap, preservation and offline update checks", () => {
  assert.match(run(["doctor"]), /Thinking xhigh/);
  const wrapper=readFileSync(join(agent,"extensions/ud-team/index.ts"),"utf8");
  assert.ok(wrapper.includes("team-runtime.mjs?ud="+pkg.version));
  assert.equal(read("settings.json").theme,"ultradimension");
  assert.equal(read("settings.json").hideThinkingBlock,true);
  assert.ok(existsSync(join(agent,"themes/ultradimension.json")));
  const installed = name => existsSync(join(agent,"extensions/ultradimension",name));
  for (const name of ["net.py","kernel.json","moderation-signals.ts","pcap-tool.ts","verify-tool.ts","tool-loop.ts"])
    assert.ok(installed(name),name);
  for (const name of ["cases.json","bench.mts","handoff.ts","install.mjs","test","endpoint.ts"])
    assert.ok(!installed(name),name);
  assert.ok(existsSync(join(agent,"ud/file-compatibility/SKILL.md")));
  writeFileSync(join(agent,"settings.json"),JSON.stringify({...read("settings.json"),custom:42,hideThinkingBlock:false}));
  run(["doctor"]);
  assert.equal(read("settings.json").custom,42);
  assert.equal(read("settings.json").hideThinkingBlock,false);
  run(["update",entry,"0".repeat(64)],{},1);
  assert.ok(!existsSync(env.PI_CODING_AGENT_DIR));
});
test("a staged update bundle never prepares the profile", () => {
  // The previous version's installer validates the new bundle with UD_HOME
  // pointing at the live profile; the staged doctor must leave it untouched.
  const dir = mkdtempSync(join(tmpdir(), "ud-staged-"));
  try {
    const staged = join(dir, ".stage-test", "bundle", "package");
    mkdirSync(join(staged, "lib"), {recursive: true});
    mkdirSync(join(staged, "assets", "extensions", "ultradimension"), {recursive: true});
    copyFileSync(join(import.meta.dirname, "ud.mjs"), join(staged, "ud.mjs"));
    copyFileSync(join(import.meta.dirname, "package.json"), join(staged, "package.json"));
    for (const name of readdirSync(join(import.meta.dirname, "lib")))
      copyFileSync(join(import.meta.dirname, "lib", name), join(staged, "lib", name));
    for (const name of ["errors.mjs", "runtime.mjs"])
      copyFileSync(join(import.meta.dirname, "assets", "extensions", "ultradimension", name),
        join(staged, "assets", "extensions", "ultradimension", name));
    symlinkSync(join(import.meta.dirname, "node_modules"), join(staged, "node_modules"),
      process.platform === "win32" ? "junction" : "dir");
    const home = join(dir, "home");
    const r = spawnSync(node, [join(staged, "ud.mjs"), "doctor"], {
      env: {...env, UD_HOME: home}, cwd: dir, encoding: "utf8", timeout: 60000,
    });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!existsSync(home), "staged doctor wrote to the profile");
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
test("only an untouched UD 3.12 team profile migrates to dynamic scheduling", () => {
  run(["doctor"]);
  const config="extensions/subagent/config.json";
  const current=read(config);
  assert.equal(current.globalConcurrencyLimit,undefined);
  assert.equal(current.maxSubagentSpawnsPerRun,undefined);
  const legacy={asyncByDefault:false,globalConcurrencyLimit:3,maxSubagentSpawnsPerRun:6,...current};
  for (const override of [{globalConcurrencyLimit:1},{maxSubagentSpawnsPerRun:12},{custom:true},{}]) {
    const original=JSON.stringify({...legacy,...override},null,2)+"\n";
    writeFileSync(join(agent,config),original);
    writeFileSync(join(agent,"ud/distribution.json"),JSON.stringify({version:"3.12.5"}));
    run(["doctor"]);
    if (Object.keys(override).length) assert.equal(readFileSync(join(agent,config),"utf8"),original);
    else assert.deepEqual(read(config),current);
  }
});
test("Pi native compaction uses the selected model budget and honors user settings", async () => {
  const {SettingsManager, shouldCompact} = await import("@earendil-works/pi-coding-agent");
  const model = {provider:"lab",id:"test"};
  const state = {}, settings = {};
  const sync = data => applyModelContext(model.provider,model,settings,state,data,{contextWindow:32768,maxTokens:8192});
  const key = model.provider + "/" + model.id;
  const policy = () => SettingsManager.inMemory(settings).getCompactionSettings(model);
  sync();
  assert.equal(model.contextWindow,32768);
  assert.equal(model.maxTokens,8192);
  assert.equal(shouldCompact(24576,model.contextWindow,policy()),false);
  assert.equal(shouldCompact(24577,model.contextWindow,policy()),true);
  assert.equal(SettingsManager.inMemory(settings).getCompactionSettings({provider:"another",id:"test"}).reserveTokens,16384);
  assert.equal(endpointLimits({context_length:-1,max_tokens:12,contextWindow:1.1}).contextWindow,undefined);
  assert.equal(endpointLimits({n_ctx:"48000",context_length:"64000",context_window:"unknown"}).contextWindow,48000);
  sync({id:"test",context_length:1_048_576,top_provider:{context_length:131072},max_output_tokens:8192});
  assert.equal(model.contextWindow,131072);
  assert.equal(model.maxTokens,8192);
  assert.equal(policy().reserveTokens,16384);
  sync({id:"test",max_tokens:256});
  assert.equal(model.contextWindow,131072);
  assert.equal(model.maxTokens,8192);
  sync({id:"test",max_model_len:1_048_576,max_completion_tokens:32768});
  assert.equal(model.contextWindow,1_048_576);
  assert.equal(model.maxTokens,32768);
  assert.equal(policy().keepRecentTokens,104857);
  settings.compaction.enabled=false;
  settings.compaction.modelOverrides[key].keepRecentTokens=12345;
  settings.compaction.reserveTokens=45678;
  model.contextWindow=200000;
  sync();
  assert.equal(model.contextWindow,200000);
  assert.deepEqual(policy(),{enabled:false,reserveTokens:45678,keepRecentTokens:12345});
  clearManagedBudget(settings,state);
  assert.deepEqual(settings.compaction.modelOverrides[key],{keepRecentTokens:12345});
});
test("login verifies destination and catalog, Pi RPC loads UD and xhigh, logout keeps other providers", () => {
  const url = "https://example.invalid/v1";
  const pinFile = "ud/providers/ud-custom.json";
  const mock = join(scratch,"mock.mjs");
  writeFileSync(mock, `globalThis.fetch = async (url, opts) => {
    if (url !== "https://example.invalid/v1/models" || opts.redirect !== "error" || opts.headers.Authorization !== "Bearer mock-secret") throw Error("unexpected request");
    return Response.json({data:[{id: "sample", reasoning:true, reasoning_efforts:["high","xhigh"], ...JSON.parse(process.env.UD_TEST_META || "{}")}]});
  }`);
  const login = (url, key, code) => run(["login","--base-url",url,"--key-stdin"],{ input:key,env:{...env,
    NODE_OPTIONS:"--import="+pathToFileURL(mock).href}},code);
  login("http://example.invalid/v1","mock-secret",1);
  login(url,"bad",1);
  assert.ok(!existsSync(join(agent,"auth.json")));
  writeFileSync(join(agent,"auth.json"),JSON.stringify({other:{type:"api_key",key:"other"}}));
  login(url,"mock-secret",0);
  login("https://other.invalid/v1","mock-secret",1);
  assert.equal(read("auth.json")["ud-custom"].key,"mock-secret");
  const stdout = run(["--offline","--no-session","--mode","rpc"],{input:'{"type":"get_state"}\n{"type":"get_commands"}\n'});
  const replies = stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  const state = replies.find(r=>r.command==="get_state").data;
  assert.equal(state.model.provider,"ud-custom");
  assert.equal(read("models.json").providers["ud-custom"].models[0].contextWindow,undefined);
  assert.match(run(["doctor"]),/上下文 未知/);
  assert.ok(Number.isSafeInteger(state.model.contextWindow) && state.model.contextWindow > 0);
  assert.equal(state.model.maxTokens,8192);
  assert.equal(state.thinkingLevel,"xhigh");
  const commands=replies.find(r=>r.command==="get_commands").data.commands.map(c=>c.name);
  for (const name of ["ud","ud-suite","tasks","autoresearch","subagents","skill:ud-research"])
    assert.ok(commands.includes(name),name);
  assert.ok(!commands.includes("skill:autoresearch-create"));
  const write = (file,data) => writeFileSync(join(agent,file),JSON.stringify(data));
  const stored = read(pinFile);
  assert.equal(stored.baseUrl,url);
  assert.equal(stored.api,"openai-completions");
  assert.match(run(["doctor"]),/默认服务 已配置/);
  stored.contexts.sample.checkedAt = 0;
  write(pinFile,stored);
  const rpc = run(["--no-session","--mode","rpc"],{input:'{"type":"get_state"}\n{"type":"prompt","message":"/ud context"}\n{"type":"prompt","message":"/ud status"}\n',
    env:{...env,PI_OFFLINE:"",NODE_OPTIONS:"--import="+pathToFileURL(mock).href,
      UD_TEST_META:JSON.stringify({context_length:131072,max_output_tokens:4096})}});
  const events = rpc.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const changed = events.find(e=>e.command==="get_state").data.model;
  assert.equal(changed.contextWindow,131072);
  assert.equal(changed.maxTokens,4096);
  const notices = events.filter(e=>e.method==="notify").map(e=>e.message).join("\n");
  assert.match(notices,/超过 114688 时自动压缩/);
  assert.match(notices,/产物取证 re_probe/);
  assert.match(notices,/文件改写 re_patch/);
  const restricted = run(["--no-session","--no-tools","--mode","rpc"],
    {input:'{"type":"prompt","message":"/ud status"}\n'});
  assert.match(restricted,/产物取证 已禁用/);
  assert.match(restricted,/文件改写 已禁用/);
  assert.match(run(["doctor"]),/131072 tokens/);
  const pin = read(pinFile);
  pin.contexts.sample.checkedAt = 0;
  write(pinFile, pin);
  const launch = meta => run(["--no-session","--mode","rpc"],{input:'{"type":"get_state"}\n',
    env:{...env,PI_OFFLINE:"",NODE_OPTIONS:"--import="+pathToFileURL(mock).href,UD_TEST_META:meta}});
  launch("invalid");
  assert.ok(read(pinFile).contexts.sample.failedAt > 0);
  launch('{"context_length":262144}');
  assert.match(run(["doctor"]),/131072 tokens/);
  run(["logout"]);
  assert.deepEqual(Object.keys(read("auth.json")),["other"]);
  assert.ok(!read("models.json").providers["ud-custom"]);
  assert.ok(!read("settings.json").defaultProvider);
});
