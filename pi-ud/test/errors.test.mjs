import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { diagnostics, errorCommand, errorReport, formatReport, modelTag } from "../errors.mjs";
import { reduceReasoning } from "../output.ts";
import { childOutput, resolveCall, toolContract } from "../runtime.mjs";
import { piAiAdapterPath } from "../direct.ts";

// All writes go to test-owned temporary directories.
process.env.UD_DIAGNOSTICS = "1";

function setup(t) {
  const agent = mkdtempSync(join(tmpdir(), "ud-diagnostics-"));
  t.after(() => rmSync(agent, { recursive: true, force: true }));
  return { agent, dir: join(agent, "ud", "errors"), log: diagnostics(agent, "1.2.3") };
}
const model = { api: "openai-completions", provider: "private-provider", id: "qwen-private-deployment" };
const today = () => new Date().toISOString().slice(0, 10) + ".jsonl";

test("tool resolution requires an unambiguous active declaration and complete JSON", () => {
  const call = {type:"toolCall", name:"Edit", arguments:{edits:'[{"oldText":"a","newText":"b"}]',path:"file"}};
  const declaration = {name:"edit",parameters:{properties:{edits:{type:"array"},path:{type:"string"}}}};
  const tools=[declaration], active=new Set(["edit"]);
  const actual=resolveCall(call,tools,active);
  assert.equal(actual.name,"edit");
  assert.deepEqual(actual.arguments.edits,[{oldText:"a",newText:"b"}]);
  assert.equal(typeof call.arguments.edits,"string");
  assert.equal(resolveCall(call,tools,new Set()),call);
  assert.equal(resolveCall(call,[...tools,{name:"EDIT"}],active),call);
  for(const extra of [{namespace:"ns"},{argumentsError:"invalid"},{name:"edit",arguments:{edits:'[{"oldText":"a"'}}]) {
    const raw={...call,...extra};
    assert.equal(resolveCall(raw,tools,active),raw);
  }
  const hooks={};
  toolContract({on:(key,handler)=>hooks[key]=handler});
  const messages=[{role:"toolResult",toolName:"write",isError:true,content:[{type:"text",
    text:'Invalid arguments for tool "write": Unterminated string in JSON'}]}];
  assert.match(hooks.context({messages}).messages[0].content[0].text,/未执行/);
  assert.equal(messages[0].content.length,1);
  assert.equal(hooks.context({messages:[...messages,{role:"user"}]}),undefined);
});

test("subagent tasks normalize from a JSON string, bare strings and a missing role", () => {
  const declaration = {name:"subagent",parameters:{properties:{tasks:{type:"array"},async:{type:"boolean"}}}};
  const tools=[declaration], active=new Set(["subagent"]);
  const taskObjects=[{agent:"worker",label:"C1",task:"do x"},{agent:"reviewer",task:"do y"}];
  const fromString={type:"toolCall",name:"subagent",arguments:{tasks:JSON.stringify(taskObjects)}};
  assert.deepEqual(resolveCall(fromString,tools,active).arguments.tasks,taskObjects);
  assert.equal(typeof fromString.arguments.tasks,"string");
  const longTask="x".repeat(70000);
  const fromLongString={type:"toolCall",name:"subagent",arguments:{tasks:JSON.stringify([{agent:"worker",task:longTask}])}};
  assert.equal(resolveCall(fromLongString,tools,active).arguments.tasks[0].task,longTask);
  const bareInString={type:"toolCall",name:"subagent",arguments:{tasks:JSON.stringify(["do x"])}};
  assert.deepEqual(resolveCall(bareInString,tools,active).arguments.tasks,[{agent:"delegate",task:"do x"}]);
  const mixed={type:"toolCall",name:"subagent",arguments:{tasks:["do x",taskObjects[0]]}};
  const resolvedMixed=resolveCall(mixed,tools,active);
  assert.deepEqual(resolvedMixed.arguments.tasks[0],{agent:"delegate",task:"do x"});
  assert.equal(resolvedMixed.arguments.tasks[1],taskObjects[0]);
  const proper={type:"toolCall",name:"subagent",arguments:{tasks:taskObjects}};
  assert.equal(resolveCall(proper,tools,active),proper);
  const single={type:"toolCall",name:"subagent",arguments:{task:"do x"}};
  assert.deepEqual(resolveCall(single,tools,active).arguments,{task:"do x",agent:"delegate"});
  const invalid={type:"toolCall",name:"subagent",arguments:{tasks:"not json"}};
  assert.equal(resolveCall(invalid,tools,active),invalid);
});

test("delegated reasoning can only finish once without tools, partial batches never dispatch", () => {
  const hooks = {};
  const event = {outcome:"completed", entries:[], context:{pendingMessages:[]}};
  const ctx = {hasPendingMessages:()=>false};
  const message = {role:"assistant", stopReason:"length", content:[{type:"thinking"}]};
  let enabled = false;
  childOutput({on:(key,handler)=>hooks[key]=handler,getActiveTools:()=>["read"]},()=>enabled,reduceReasoning);
  hooks.message_end({message});
  assert.equal(hooks.turn_end(event,ctx),undefined);
  enabled = true;
  assert.equal(hooks.turn_end(event,{...ctx,signal:AbortSignal.abort()}),undefined);
  assert.equal(hooks.turn_end(event,ctx).continue,true);
  assert.deepEqual(hooks.before_provider_request({payload:{tools:["read"],tool_choice:"required"}}),{});
  assert.equal(hooks.tool_call().block,true);
  hooks.message_end({message});
  assert.equal(hooks.turn_end(event,ctx),undefined);
  hooks.agent_settled();
  assert.equal(hooks.tool_call(),undefined);
  const partial = hooks.message_end({message:{...message,stopReason:"toolUse",content:[
    {type:"toolCall",name:"read"},{type:"toolCall",argumentsError:"incomplete"}]}});
  assert.equal(partial.message.stopReason,"error");
  assert.deepEqual(partial.message.content,[]);
});

test("a child gets one text-only recovery for a partial or empty reply", () => {
  const hooks = {};
  childOutput({on:(key,handler)=>hooks[key]=handler,getActiveTools:()=>["read"]},()=>true,reduceReasoning);
  const event = {outcome:"completed", entries:[], context:{pendingMessages:[]}};
  const ctx = {hasPendingMessages:()=>false, model:{reasoning:true}};
  const payload = {tools:["read"], reasoning_effort:"xhigh"};
  const send = (stopReason, content) => hooks.message_end({message:{role:"assistant", stopReason, content}});
  for (const [reason, content] of [["length", [{type:"text",text:"已有部分结论"}]], ["stop", []]]) {
    hooks.before_agent_start();
    send(reason,content);
    assert.equal(hooks.turn_end(event,ctx)?.continue,true);
    assert.deepEqual(hooks.before_provider_request({payload},ctx), {reasoning_effort:"medium"});
    assert.equal(payload.reasoning_effort,"xhigh");
    assert.equal(hooks.tool_call().terminate,true);
    const end=send("stop",[]);
    assert.equal(end.message.stopReason,"error");
    if(content.length) assert.match(end.message.content[0].text,/已有部分结论/);
    assert.equal(hooks.turn_end(event,ctx),undefined);
    hooks.agent_settled();
    assert.equal(hooks.before_provider_request({payload},ctx),undefined);
  }
  for(const reason of ["aborted","error","stop"]) {
    hooks.before_agent_start();
    send(reason,[{type:"text",text:"正文"}]);
    assert.equal(hooks.turn_end(event,ctx),undefined);
  }
});

test("only bounded diagnostic fields survive storage and reporting", t => {
  const { agent, dir, log } = setup(t);
  const turn = randomUUID();
  const marker = "private-" + randomUUID();
  const error = new TypeError("unknown parameter " + marker);
  error.stack = "TypeError: " + marker + "\n    at " + marker + " (/" + marker + "/lib/profile.mjs:40:3)";
  log.record("cli", error);
  for (let i = 0; i < 2; i++)
    log.record("model", "tools are not supported " + marker, { turn, model, status: 400 });
  log.record("tool", marker, { turn, model: { ...model, api: marker }, tool: marker, reason: marker });
  log.settle(turn, "answered");
  const raw = readFileSync(join(dir, today()), "utf8");
  assert.doesNotMatch(raw, /private|unknown parameter|tools are not/);
  assert.equal(JSON.parse(raw.split("\n")[0]).frame, "lib/profile.mjs:40:3");
  const report = errorReport(agent);
  assert.deepEqual([report.count, report.affected, report.answered, report.stopped], [4, 2, 1, 1]);
  const issue = report.issues.find(row => row.scope === "model");
  assert.deepEqual([issue.code, issue.http, issue.affected, issue.count], ["tools", 400, 1, 2]);
  assert.equal(issue.model, modelTag(model));
  assert.notEqual(issue.model, modelTag({ ...model, id: model.id + "-2" }));
  assert.equal(report.issues.find(row => row.scope === "tool").tool, "other");
  assert.doesNotMatch(JSON.stringify(report) + formatReport(report), /private/);
});

test("platform, network, model compatibility and CLI errors use stable categories", t => {
  const { agent, log } = setup(t);
  const examples = [
    ["architecture", "ERR_DLOPEN_FAILED"], ["dependency", "ModuleNotFoundError"], ["file", "spawn ENOENT"],
    ["permission", "EPERM"], ["disk", "ENOSPC"], ["timeout", "UND_ERR_HEADERS_TIMEOUT"],
    ["network", "fetch failed"], ["certificate", "certificate has expired"], ["context", "context_length_exceeded"],
    ["vision", "does not support image input"], ["reasoning", "unsupported reasoning_effort"],
    ["protocol", "unsupported_parameter"], ["unavailable", "model_not_found"], ["quota", "HTTP 429"],
    ["auth", "401 invalid key"], ["server", "HTTP 503"], ["command", "Command exited with code 2"],
    ["encoding", "UnicodeEncodeError"], ["policy", "本轮未开放定向查阅"], ["stale", "编号已过期或不存在"],
    ["tools", "Tool Read not found"], ["agent", "Unknown agent"], ["evidence", "quality gate"],
    ["reset", "stream ended without finish_reason"], ["invalid", "Validation failed for tool edit: oldText"],
  ];
  for (const [, message] of examples) log.record("model", message);
  const report = errorReport(agent);
  assert.deepEqual(report.issues.map(r => r.code).sort(), examples.map(([code]) => code).sort());
  assert.equal(report.versions["1.2.3"], examples.length);
});

test("incomplete rows, injected values, time windows and deletion stay isolated", t => {
  const { agent, dir, log } = setup(t);
  assert.equal(errorReport(agent).count, 0);
  assert.ok(!existsSync(dir));
  mkdirSync(dir, { recursive: true });
  const old = join(dir, "2000-01-01.jsonl"), unrelated = join(dir, "keep.jsonl");
  writeFileSync(old, "");
  writeFileSync(unrelated, "untouched");
  log.record("compact", "ETIMEDOUT", { turn: randomUUID() });
  assert.ok(!existsSync(old));
  const file = join(dir, today());
  const row = JSON.parse(readFileSync(file, "utf8"));
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  writeFileSync(join(dir, yesterday.slice(0, 10) + ".jsonl"), JSON.stringify({
    ...row, id: randomUUID(), time: yesterday, revision: "1.2.2",
  }) + "\n");
  appendFileSync(file, JSON.stringify({ ...row, tool: "\x1b[31mprivate" }) + "\n{");
  const summary = errorCommand(agent, ["--days", "1", "--json"]);
  assert.doesNotMatch(summary, /private/);
  assert.equal(JSON.parse(summary).skipped, 2);
  assert.equal(JSON.parse(summary).unknown, 1);
  assert.equal(errorReport(agent, 2).count, 2);
  assert.equal(errorReport(agent, 2).issues.length, 1);
  for (const args of [["--days","0"],["--days","31"],["clear","--json"],["--days","no"]])
    assert.throws(() => errorCommand(agent, args));
  errorCommand(agent, ["clear"]);
  assert.deepEqual(readdirSync(dir), ["keep.jsonl"]);
});

test("storage errors and a full journal cannot change execution", t => {
  const { dir, log } = setup(t);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, today()), Buffer.alloc(512 * 1024));
  assert.equal(log.record("runtime", "failure"), false);
  const other = setup(t);
  writeFileSync(join(other.agent, "ud"), "");
  assert.equal(other.log.record("runtime", "failure"), false);
  assert.doesNotThrow(() => other.log.settle(randomUUID(), "answered"));
});

test("uncaught errors retain the original exit and stderr, with no duplicate after reload", t => {
  const { agent, dir } = setup(t);
  const source = [
    'import { diagnostics, observeFatalErrors } from ' + JSON.stringify(new URL("../errors.mjs", import.meta.url).href),
    'const log = diagnostics(process.cwd(), "1.0.0")',
    "observeFatalErrors(log, true)",
    "observeFatalErrors(log)",
    'throw Error("private-crash")',
  ].join(";\n");
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", source], {
    cwd: agent, env: { ...process.env, UD_DIAGNOSTICS: "1" }, encoding: "utf8", windowsHide: true,
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /private-crash/);
  assert.equal(errorReport(agent).count, 1);
  assert.doesNotMatch(readFileSync(join(dir, today()), "utf8"), /private-crash/);
});

test("pi-ai adapter lookup finds nested and hoisted installs, not unrelated layouts", t => {
  const root = mkdtempSync(join(tmpdir(), "ud-direct-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tail = ["@earendil-works", "pi-ai", "dist", "api", "openai-completions.js"];
  const pkg = join(root, "node_modules", "@earendil-works", "pi-coding-agent");
  mkdirSync(pkg, { recursive: true });
  assert.equal(piAiAdapterPath(pkg), undefined);
  // Global npm layout: nested under the Pi package.
  const nested = join(pkg, "node_modules", ...tail);
  mkdirSync(dirname(nested), { recursive: true });
  writeFileSync(nested, "export const streamSimple = () => {};\n");
  assert.equal(piAiAdapterPath(pkg), nested);
  // Hoisted workspace layout: beside the Pi package.
  const other = join(root, "cli", "node_modules", "@earendil-works", "pi-coding-agent");
  mkdirSync(other, { recursive: true });
  const hoisted = join(root, "cli", "node_modules", ...tail);
  mkdirSync(dirname(hoisted), { recursive: true });
  writeFileSync(hoisted, "export const streamSimple = () => {};\n");
  assert.equal(piAiAdapterPath(other), hoisted);
  // The installation used by this test suite resolves as well.
  const real = join(import.meta.dirname, "..", "..", "cli", "node_modules", "@earendil-works", "pi-coding-agent");
  assert.ok(piAiAdapterPath(real)?.endsWith(join(...tail)));
});
