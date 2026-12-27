import test from "node:test";
import { registerHooks } from "node:module";
import { stripVTControlCharacters as plain } from "node:util";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import {createInterface} from "node:readline";
import {once} from "node:events";
import {setTimeout as delay} from "node:timers/promises";
import {existsSync,mkdtempSync,readdirSync,readFileSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {rm} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir,availableParallelism} from "node:os";
const root=mkdtempSync(join(tmpdir(),"UD test 中文 "));
const entry=resolve(process.env.UD_TEST_ENTRY || join(import.meta.dirname,"../ud.mjs"));
const node=process.env.UD_TEST_NODE||process.execPath;
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|comspec|windir|programfiles|programfiles\(x86\)|systemdrive|lang|programdata)$/i.test(k)));
Object.assign(env,{UD_HOME:join(root,"profile"),HOME:root,USERPROFILE:root,TEMP:root,TMP:root,TMPDIR:root,
  APPDATA:root,LOCALAPPDATA:root,PI_OFFLINE:"1",
  UD_TEST_TRACE:join(root,"trace.jsonl"),GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(root,".gitconfig"),
  NODE_OPTIONS:"--import="+new URL("./transport.mjs",import.meta.url).href});
test.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
function run(args,actions=[],cwd=root,extra={}) {
  writeFileSync(env.UD_TEST_TRACE,"");
  // Large model replies can exceed the OS environment variable size limit.
  const script=join(root,"fixture-actions.json");
  writeFileSync(script,JSON.stringify(actions));
  const r=spawnSync(node,[entry,...args],{env:{...env,...extra,UD_TEST_ACTIONS_FILE:script},cwd,
    encoding:"utf8",timeout:90000,maxBuffer:8*1024*1024,input:"fake-key\n"});
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stderr.slice(-1200)+r.stdout.slice(-1000));
  assert.doesNotMatch(r.stderr,/Failed to load|extension error|Cannot find|TypeError:/i);
  return r.stdout;
}
const lines=text=>text.trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
const trace=()=>lines(readFileSync(env.UD_TEST_TRACE,"utf8"));
const text=r=>r?.content?.map(c=>c.text).join("\n")||"";
function prompt(actions,{args=[],cwd=root,prompt="执行本次独立测试"}={}) {
  const raw=run(["-p","--mode","json","--offline","--no-context-files","--no-mcp","--ud-continue","off",...args,prompt],actions,cwd);
  return checkResults(lines(raw),actions);
}
function checkResults(events,actions) {
  const ends=events.filter(e=>e.type==="tool_execution_end");
  const launches=actions.reduce((n,[name,args])=>n+(name==="subagent" ? args.tasks?.length||0 : 0),0);
  if(launches) assert.equal(ends.filter(e=>e.toolName==="subagent_launch").length,launches);
  const results=ends.filter(e=>!e.parentToolCallId).map(e=>({...e.result,tool:e.toolName,error:e.isError}));
  if(process.env.UD_TEST_DEBUG)console.log(results.map(r=>[r.tool,r.error,text(r).slice(0,450)]),trace().map(t=>t.reply));
  assert.ok(events.some(e=>e.type==="agent_end"),JSON.stringify(events.slice(-3)).slice(-1000));
  assert.deepEqual(results.map(r=>r.tool),actions.map(([name])=>name));
  return results;
}
async function lab(cwd,actions) {
  writeFileSync(env.UD_TEST_TRACE,"");
  const child=spawn(node,[entry,"--mode","rpc","--offline","--no-context-files","--no-mcp","--ud-lab"],
    {cwd,env:{...env,UD_TEST_ACTIONS:JSON.stringify(actions)},timeout:30000});
  const done=once(child,"close"),events=[];
  let error="";
  child.stderr.on("data",b=>error+=b);
  createInterface({input:child.stdout}).on("line",line=>{
    const e=JSON.parse(line);
    events.push(e);
    if(e.type==="agent_end" || e.success===false) child.stdin.end();
  });
  child.stdin.write(JSON.stringify({type:"prompt",message:"/autoresearch resume"})+"\n");
  const [code]=await done;
  assert.equal(code,0,error+JSON.stringify(events.slice(-3)).slice(-900));
  return checkResults(events,actions);
}
test.before(()=>run(["login","--base-url","https://example.invalid/v1","--key-stdin"]));
test("the shipped task extension replays the plan without adding a widget or footer status", async () => {
  const { default: suite } = await import(new URL("./assets/extensions/ud-suite/index.js", pathToFileURL(entry)));
  const hooks = [], events = [], writes = [], noop = () => {};
  suite({
    registerFlag:noop, registerMessageRenderer:noop, registerCommand:noop, registerTool:noop, registerShortcut:noop,
    on(name,fn) { if (name === "session_tree") hooks.push(fn); },
    events:{ on:noop, emit(name,data) { if (name === "pi-tasks:state") events.push(data); } },
  });
  const data = {version:1, type:"task.created", id:"e1", taskId:"T1", createdAt:new Date().toISOString(),
    activate:true, title:"核对版本", objective:"检查版本号", acceptanceCriteria:["版本一致"], initialSteps:["读取版本"]};
  const branch = [{type:"custom",customType:"pi-tasks:event",data}];
  const record = key => writes.push(key);
  const ctx = {sessionManager:{getBranch:() => branch}, ui:{setWidget:record, setStatus:record, notify:noop}};
  for (const hook of hooks) await hook({},ctx);
  assert.equal(events[0].state.activeTaskId,"T1");
  assert.equal(events[0].state.tasks.T1.planSteps.length,1);
  branch.length = 0;
  for (const hook of hooks) await hook({},ctx);
  assert.equal(events.length,2);
  assert.equal(events[1].state.activeTaskId,undefined);
  assert.ok(!writes.includes("pi-tasks"));
});

test("the shipped fleet widget shows 20 agents, folds independently of focus and follows selection", async t => {
  // Inspect the actual adapted class without exposing a test API in the CLI.
  const runtime = new URL("./team-runtime.mjs", pathToFileURL(entry)).href;
  const hook = registerHooks({load(url, ctx, next) {
    const loaded = next(url, ctx);
    return url === runtime ? {...loaded, source:loaded.source + "\nexport { SubagentFleetStatus };"} : loaded;
  }});
  const { SubagentFleetStatus } = await import(runtime).finally(() => hook.deregister());
  const activeChildren = new Map();
  const state = {foregroundControls:new Map([["batch",{runId:"batch", activeChildren}]]), asyncJobs:new Map()};
  const start = Date.now();
  for (let i=0;i<20;i++) activeChildren.set(i,{
    agent:"reviewer", index:i, taskLabel:"检查任务"+i, tokens:205500, window:34400, startedAt:start-273000+i,
  });
  const noop = () => {};
  let draft = "", widget, key, inspected;
  const tui = {terminal:{rows:35}, requestRender:noop,
    focusedComponent:{render:noop, invalidate:noop, handleInput:noop, getText:noop, setText:noop}};
  const ui = {
    getEditorText:() => draft,
    onTerminalInput(fn) { key = fn; return noop; },
    setWidget(_, create, options) {
      if (create) assert.equal(options.placement, "belowEditor");
      widget = create?.(tui, {fg:(_,s) => s});
    },
  };
  const visible = [], focus = [], progress = [];
  const fleet = new SubagentFleetStatus(state, id => { inspected = id; },
    {onDock:value => visible.push(value), onFocus:value => focus.push(value), onProgress:value => progress.push(value)});
  t.after(() => fleet.dispose());
  fleet.setContext({hasUI:true, ui});
  const render = () => widget.render(110).map(plain);
  const down = "\x1b[B", f4 = "\x1bOS";
  assert.equal(render().length,21);
  assert.match(render()[0],/下方向键.*F4 收起/);
  assert.match(render()[20],/20\. 检查任务19.*↓ 34\.4k window · 205\.5k spent$/);
  // One selectable parent, one row per agent, no trailing phase or step preview.
  state.foregroundControls.get("batch").parentWorkflowRunId = "group";
  const steps = Array.from(activeChildren.values(), child => ({
    workflowKey:"task-"+(child.index+1), agent:child.agent, label:child.taskLabel, status:"running",
  }));
  state.asyncJobs.set("group",{asyncId:"group", mode:"workflow",status:"running",startedAt:start-274000,steps});
  fleet.refresh();
  const tree = render();
  assert.equal(tree.length,22);
  assert.match(tree[0],/子代理 20 /);
  assert.match(tree[1],/1\. 并行任务.*已完成 0\/20/);
  assert.equal(progress.at(-1),"20 项执行中");
  assert.match(tree[2],/├─.*2\. 检查任务0/);
  assert.match(tree.at(-1),/└─.*21\. 检查任务19.*↓ 34\.4k window · 205\.5k spent$/);
  assert.doesNotMatch(tree.join("\n"),/Workflow 20 active|hidden workflow steps|task-\d+/);
  assert.deepEqual(visible,[true]);
  assert.deepEqual(focus,[]);
  activeChildren.get(0).currentActivityState = "needs_attention";
  fleet.refresh();
  assert.match(render()[2],/检查任务0.*暂无进展.*34\.4k window · 205\.5k spent/);
  activeChildren.get(0).currentActivityState = "running";
  fleet.refresh();
  assert.match(render()[2],/检查任务0.*执行中/);
  draft = "中文草稿";
  assert.equal(key(down),undefined);
  assert.doesNotMatch(render()[0],/方向键/);
  assert.deepEqual(key(f4),{consume:true});
  assert.equal(render().length,1);
  assert.match(render()[0],/20.*F4 展开/);
  assert.equal(progress.at(-1),"20 项执行中");
  steps[0].status = "failed";
  steps[0].error = "Subagent produced no output";
  fleet.refresh();
  assert.equal(progress.at(-1),"19 项执行中 · 1 项失败");
  steps[0].status = "running";
  delete steps[0].error;
  fleet.refresh();
  assert.equal(draft,"中文草稿");
  draft = "";
  tui.terminal.rows = 18;
  key(down);
  for (let i=0;i<21;i++) key(down);
  assert.match(render()[0],/14–21\/21.*Esc 返回/);
  assert.match(render().at(-1),/● .*21\. 检查任务19/);
  key("\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inspected,"foreground-active:batch:19");
  assert.deepEqual(key("\x1b中"),{data:"中"});
  assert.deepEqual(focus,[true,false]);
  key(f4);
  activeChildren.clear();
  state.asyncJobs.clear();
  fleet.refresh();
  assert.equal(progress.at(-1),"");
  assert.equal(widget,undefined);
  assert.equal(key(f4),undefined);
  activeChildren.set(0,{agent:"reviewer",index:0,startedAt:start});
  fleet.refresh();
  assert.equal(render().length,2);
  assert.equal(visible.at(-1),true);
});

test("Windows shell memory cap stops only the failing tree and prevents a blind retry",
  {skip:process.platform!=="win32"},()=>{
  const cwd=join(root,"bounded-memory");
  mkdirSync(cwd);
  writeFileSync(join(cwd,"allocate.mjs"),[
    "import {appendFileSync} from 'node:fs';",
    "appendFileSync('attempts','x');",
    "const blocks=Array.from({length:200},()=>Buffer.alloc(1024*1024,1));",
    "console.log('unexpected', blocks.length);",
  ].join("\n"));
  const runOnce=["bash",{command:"node allocate.mjs"}];
  env.UD_COMMAND_MEMORY_MIB="128";
  try {
    const [first,again,ok,ps]=prompt([runOnce,runOnce,["bash",{command:"printf 'recovered'"}],
      ["powershell",{command:"Write-Output 'ps-ok'"}]],{cwd,args:["--tools","bash,read,powershell"]});
    assert.equal(first.error,true,text(first));
    assert.match(text(first),/内存上限.*128 MiB/);
    assert.match(text(again),/未再次执行/);
    assert.equal(readFileSync(join(cwd,"attempts"),"utf8"),"x");
    assert.match(text(ok),/recovered/);
    assert.match(text(ps),/ps-ok/);
  } finally {delete env.UD_COMMAND_MEMORY_MIB;}
});

test("delegated shell uses the same limit in the parent and a separate directory",
  {skip:process.platform!=="win32"},()=>{
  const cwd=join(root,"bounded-child");
  mkdirSync(cwd);
  const code="import {writeFileSync} from 'node:fs';writeFileSync('attempted','yes');"+
    "const blocks=Array.from({length:200},()=>Buffer.alloc(1024*1024,1));";
  for (const dir of [root,cwd]) writeFileSync(join(dir,"bounded.mjs"),code);
  env.UD_COMMAND_MEMORY_MIB="128";
  try {
    for (const dir of [root,cwd]) {
      const [result]=prompt([["subagent",{agent:"worker",task:"TEST_CALL_BOUNDED",cwd:dir,async:false}]]);
      assert.match(text(result),/内存上限.*128 MiB/);
      assert.ok(existsSync(join(dir,"attempted")));
    }
  } finally {delete env.UD_COMMAND_MEMORY_MIB;}
});
test("stop before repeating a batch again and resume in the same session",()=>{
  const cwd=join(root,"loop");
  mkdirSync(cwd);
  writeFileSync(join(cwd,"count.mjs"),"import {appendFileSync} from 'node:fs'; appendFileSync('count.txt','x');");
  const args=["-p","--offline","--no-context-files","--no-mcp","--no-skills","--tools","bash,read"];
  const step=["bash",{command:"node count.mjs"}];
  const events=lines(run([...args,"--mode","json","运行本地项目 count.mjs，核对结果。"],Array(8).fill(step),cwd));
  const last=events.filter(e=>e.type==="message_end").at(-1).message;
  assert.equal(last.stopReason,"error");
  assert.match(last.errorMessage,/UD 已暂停.*重复/);
  assert.equal(trace().length,6);
  assert.equal(readFileSync(join(cwd,"count.txt"),"utf8"),"xxxxx");
  const answer=run([...args,"--continue","再执行一次 count.mjs，读回 count.txt。"],
    [step,["read",{path:"count.txt"}],"文件里有 6 个 x。"],cwd);
  assert.equal(answer.trim(),"文件里有 6 个 x。");
  assert.equal(readFileSync(join(cwd,"count.txt"),"utf8"),"xxxxxx");
});
test("recover a long batch at a model boundary without replaying writes or changing the next effort",()=>{
  const cwd=join(root,"inventory");
  mkdirSync(cwd);
  const profile=join(env.UD_HOME,"agent","models.json");
  const saved=readFileSync(profile);
  const config=JSON.parse(saved);
  const provider=Object.values(config.providers)[0];
  const args=["-p","--offline","--no-context-files","--no-mcp","--no-skills","--tools","read,bash,write",
    "--model","inventory","--thinking","xhigh"];
  const result=join(cwd,"totals.txt");
  const job=["bash",{command:"node sum.mjs"}];
  try {
    provider.models.push({...provider.models[0],id:"inventory",name:"inventory",reasoning:true,
      contextWindow:131072,maxTokens:16384,thinkingLevelMap:{xhigh:"xhigh"},
      compat:{supportsReasoningEffort:true,thinkingFormat:"openai"}});
    writeFileSync(profile,JSON.stringify(config));
    const files=Array.from({length:16},(_,i)=>"items-"+i+".txt");
    for(const file of files) writeFileSync(join(cwd,file),"1\n2\n3\n".repeat(2500));
    writeFileSync(join(cwd,"sum.mjs"),[
      "import {readFileSync,appendFileSync} from 'node:fs';",
      "const files="+JSON.stringify(files)+";",
      "const total=files.reduce((n,f)=>n+readFileSync(f,'utf8').trim().split('\\n').reduce((n,v)=>n+Number(v),0),0);",
      "appendFileSync('totals.txt',total+'\\n');",
    ].join("\n"));
    const probe=["read",{path:"totals.txt"}];
    const answers=[...files.map(path=>["read",{path,limit:2}]),job,"TEST_EXHAUST_REASONING",probe,"共 240000 件。"];
    const answer=run([...args,"抽查本地文件，运行一次 sum.mjs，读取 totals.txt 核对库存。"],answers,cwd);
    assert.equal(answer.trim(),"共 240000 件。");
    assert.equal(readFileSync(result,"utf8"),"240000\n");
    assert.equal(trace().length,answers.length);
    assert.deepEqual(trace().slice(-3).map(t=>t.effort),["xhigh","medium","xhigh"]);
    assert.deepEqual(trace().slice(-3).map(t=>t.limit),[16384,16384,16384]);
    const response=run([...args,"--continue","再读取 totals.txt 核对库存，不更改文件。"],
      ["TEST_INVALID_BATCH",probe,"仍是 240000 件。"],cwd);
    assert.equal(response.trim(),"仍是 240000 件。");
    assert.equal(readFileSync(result,"utf8"),"240000\n");
    assert.equal(trace().length,3);
    assert.equal(trace().some(t=>t.markers.includes("BROKEN_ARGUMENTS")),false);
  } finally {
    writeFileSync(profile,saved);
  }
});
test("reconcile a batch, recover a missed input, then resume and process a correction",()=>{
  const cwd=join(root,"订单 回归");
  mkdirSync(cwd);
  const write=(file,content)=>writeFileSync(join(cwd,file),content);
  const read=file=>readFileSync(join(cwd,file),"utf8");
  const count=50000;
  const rows=Array.from({length:count},(_,i)=>JSON.stringify({cents:i%10}));
  write("SPEC.md","汇总每日订单，金额以分计。");
  write("规则.md","按整数分汇总，第二批在原总额上追加。");
  write("orders.jsonl",rows.join("\n"));
  write("sum.mjs","export const sum=items=>0;\n");
  write("sum.test.mjs",[
    "import assert from 'node:assert/strict';",
    "import {sum} from './sum.mjs';",
    "assert.equal(sum([{cents:8},{cents:-5}]),3);",
  ].join("\n"));
  const cli=["-p","--offline","--no-context-files","--no-mcp","--no-skills","--tools","read,write,bash"];
  const load=path=>["read",{path}];
  const shell=command=>["bash",{command}];
  const put=(path,content)=>["write",{path,content}];
  const check=shell("node --test --test-reporter spec");
  const build=shell("node batch.mjs");
  const batch=[
    "import {readFileSync,writeFileSync} from 'node:fs';",
    "import {sum} from './sum.mjs';",
    "const load=f=>readFileSync(f,'utf8').trim().split('\\n').map(JSON.parse);",
    "writeFileSync('result.json',JSON.stringify({net:sum(load('orders.jsonl'))}));",
  ].join("\n");
  const first=run([...cli,"先读取 SPEC.md，然后读取 规则.md。修复项目，运行全测 node --test。"],[
    load("SPEC.md"),check,
    put("sum.mjs","export const sum=items=>items.reduce((n,item)=>n+item.cents,0);\n"),
    put("batch.mjs",batch),build,check,"已完成，测试通过。",
    load("规则.md"),load("result.json"),"BATCH_ONE_DONE",
  ],cwd);
  assert.equal(first.trim(),"BATCH_ONE_DONE");
  assert.deepEqual(JSON.parse(read("result.json")),{net:225000});
  write("更正.jsonl",'{"cents":-500}\n{"cents":21}\n');
  const second=run([...cli,"--continue","读取 更正.jsonl，修改项目并运行全测 node --test，最后解释为什么有差额。"],[
    load("更正.jsonl"),load("batch.mjs"),
    put("batch.mjs",batch.replace("sum(load('orders.jsonl'))","sum([...load('orders.jsonl'),...load('更正.jsonl')])")),
    build,check,load("result.json"),"测试通过。更正后为 224521 分。",
  ],cwd);
  assert.equal(trace()[0].resumed,true);
  assert.equal(second.trim(),"测试通过。更正后为 224521 分。");
  assert.deepEqual(JSON.parse(read("result.json")),{net:224521});
  assert.equal(read("orders.jsonl"),rows.join("\n"));
});
test("a post-edit verification reads the latest version of the requested file",()=>{
  const cwd=join(root,"文档 校订");
  mkdirSync(cwd);
  const path="读取 指南.md";
  writeFileSync(join(cwd,path),"上月统计");
  const output=run(["-p","--offline","--no-context-files","--no-mcp","--no-skills","--tools","read,write",
    '读取 "读取 指南.md"，修改为本月统计，保存后读回核对。'],[
    ["read",{path}],["write",{path,content:"本月统计"}],"已修改并核对。",
    ["read",{path}],"核对完成，本月统计。",
  ],cwd);
  assert.equal(output.trim(),"核对完成，本月统计。");
  assert.deepEqual(trace().map(t=>t.reply),["read","write","已修改并核对。","read","核对完成，本月统计。"]);
  assert.equal(readFileSync(join(cwd,path),"utf8"),"本月统计");
});
test("Hermes persists corrections and scopes memory to the working directory",()=>{
  const call=(action,text="蓝鲸")=>["ud_memory",{action,category:"memory",text}];
  const a=prompt([call("add","蓝鲸版本七")],{prompt:"记住项目代号 蓝鲸样本513"});
  assert.equal(a[0].error,false,text(a[0]));
  const b=prompt([call("search"),["ud_history",{query:"蓝鲸样本513"}]]);
  assert.ok(trace()[0].recalled);
  assert.match(text(b[0]),/蓝鲸版本七/);
  assert.match(text(b[1]),/startLine/);
  const other=join(root,"other");mkdirSync(other);
  const c=prompt([call("search"),["ud_history",{query:"蓝鲸样本513"}]],{cwd:other});
  assert.equal(text(c[0]),"[]"); assert.equal(text(c[1]),"[]");
  assert.ok(!trace()[0].recalled);
  const d=prompt([call("remove","蓝鲸版本七"),call("search")]);
  assert.equal(text(d[1]),"[]");
});
test("Braid detects unresolved work and Deep Research checks source gaps",()=>{
  const verify=targetText=>["verify",{depth:"quick",target:"code",targetText}];
  const checkpoint=n=>["research_checkpoint",{depth:"quick",round:1,total_sources:n,
    sub_questions:[{question:"样本数",answered:true,confidence:90,source_count:n,best_source_tier:1}]}];
  const deep=verify("const x=1;");
  deep[1].depth="deep";
  const r=prompt([verify("// TODO"),verify("const x=1;"),checkpoint(1),checkpoint(3),deep,checkpoint(-1)]);
  assert.equal(r[0].details.passed,false);
  assert.equal(r[1].details.passed,true);
  assert.match(text(r[2]),/CONTINUE/);
  assert.match(text(r[3]),/PROCEED/);
  assert.match(text(r[4]),/fixture-defect/);
  assert.ok(r[5].error);
  assert.ok(!trace()[0].names.includes("experiment"));
});
test("tasks survive process restart and reject unsupported completion",()=>{
  const session=join(root,"plan.jsonl");
  const args=["--session",session];
  const plan=["task_plan",{title:"核对批次",objective:"核对批号",acceptance_criteria:["批号为 51"],
    plan_steps:[{text:"读取批次记录",expectedOutput:"批号 51"}]}];
  const a=prompt([plan],{args});
  assert.match(text(a[0]),/Created task T1/);
  const b=prompt([["task_resume",{}],["task_complete",{task_id:"T1",summary:"已完成",evidence_ids:[]}]],{args});
  assert.match(text(b[0]),/核对批次|核对批号/);
  assert.match(text(b[1]),/Plan step T1-S1 is not complete/);
  writeFileSync(join(root,"batch.txt"),"批号 51");
  const c=prompt([["read",{path:"batch.txt"}],
    ["task_evidence",{task_id:"T1",type:"file",level:"static_read",passed:"true",summary:"批号为 51",
      step_ids:["T1-S1"],criterion_ids:["T1-AC1"],references:["batch.txt"],
      quality:{source:"batch.txt",reproducible:true,verifier:"tool",command:"read batch.txt",artifactRefs:["batch.txt"],observedOutput:"批号 51"}}],
    ["task_update",{task_id:"T1",step_id:"T1-S1",step_status:"done",step_evidence_ids:["E1"]}],
    ["task_complete",{task_id:"T1",summary:"核对通过",evidence_ids:["E1"],
      criterion_results:[{criterionId:"T1-AC1",status:"satisfied",evidenceIds:["E1"]}]}]],{args});
  assert.match(text(c[0]),/批号 51/);
  assert.match(text(c[1]),/Recorded evidence E1/);
  assert.match(text(c[3]),/Completed task T1/);
});
test("one batch can exceed the legacy spawn budget and shares active tools",()=>{
  const items=Array.from({length:7},(_,i)=>"ITEM"+i);
  const r=prompt([["subagent",{tasks:items.map(item=>({agent:"reviewer",task:"RETURN_"+item}))}]],
    {prompt:"并行委派子智能体核查各项"});
  let last=-1;
  for(const c of items) {
    const index=text(r[0]).indexOf("CHILD_"+c);
    assert.ok(trace().some(t=>t.reply==="CHILD_"+c)&&index>last,text(r[0]));
    last=index;
  }
  for(const child of trace().filter(t=>t.reply.startsWith("CHILD_"))) {
    assert.ok(child.names.includes("read"));
    assert.ok(!child.names.includes("write") && !child.names.includes("bash"));
  }
  assert.ok(!r[0].error,text(r[0]));
  assert.match(text(r[0]),/7 admitted \(dynamic\)/);
});
test("builtin roles share the selected model and preserve project rules while reviewers use a fresh read-only context",async()=>{
  const profile=join(env.UD_HOME,"agent");
  const file=join(profile,"models.json");
  const saved=readFileSync(file);
  const config=JSON.parse(saved);
  const provider=Object.values(config.providers)[0];
  const skill=join(profile,"skills","probe");
  const instructions=join(profile,"AGENTS.md");
  mkdirSync(skill,{recursive:true});
  writeFileSync(join(skill,"SKILL.md"),"---\nname: probe\ndescription: SKILL_UD\n---\nFixture");
  writeFileSync(instructions,"INSTRUCTIONS_UD");
  const roles=["scout","researcher","reviewer","worker","oracle","delegate","evidence-auditor"];
  try {
    provider.models.push({...provider.models[0],id:"alternate",name:"alternate",reasoning:true,
      thinkingLevelMap:{xhigh:"xhigh"},compat:{supportsReasoningEffort:true,thinkingFormat:"openai"}});
    writeFileSync(file,JSON.stringify(config));
    const tasks=roles.map((agent,i)=>({agent,task:"RETURN_ITEM"+i}));
    const actions=[["subagent",{tasks}]];
    const result=checkResults(lines(run(["-p","--mode","json","--offline","--no-mcp","--model","alternate",
      "--thinking","xhigh","--exclude-tools","edit","--ud-continue","off","HISTORY_UD"],actions)),actions)[0];
    assert.equal(result.error,false,text(result));
    const [parent,...rest]=trace();
    assert.equal(parent.model,"alternate");
    assert.equal(parent.effort,"xhigh");
    assert.deepEqual(parent.markers,["HISTORY_UD","INSTRUCTIONS_UD","SKILL_UD"]);
    for(const [i,name] of roles.entries()){
      const child=rest.find(c=>c.reply==="CHILD_ITEM"+i);
      assert.ok(child,name);
      for(const key of ["effort","limit","model"]) assert.deepEqual(child[key],parent[key],name+" "+key);
      if(["reviewer","oracle","evidence-auditor"].includes(name)) {
        assert.deepEqual(child.markers,["INSTRUCTIONS_UD"],name);
        assert.ok(child.names.includes("read"),name);
        assert.ok(!child.names.some(n=>["edit","write","bash","subagent"].includes(n)),name);
        continue;
      }
      assert.deepEqual(child.markers,parent.markers,name);
      assert.ok(!child.names.includes("edit"));
      assert.deepEqual(parent.names.filter(n=>!child.names.includes(n)),[],name);
    }
  } finally {
    writeFileSync(file,saved);
    await rm(skill,{recursive:true,force:true});
    rmSync(instructions,{force:true});
  }
});
test("temporary parent history stays in memory and explicit fresh context wins",()=>{
  const calls=[["subagent",{agent:"scout",task:"RETURN_RED"}],
    ["subagent",{agent:"scout",task:"RETURN_BLUE",options:{context:"fresh"}}]];
  const results=prompt(calls,{args:["--no-session"],prompt:"HISTORY_UD"});
  for(const r of results) assert.equal(r.error,false,text(r));
  assert.ok(trace().find(t=>t.reply==="CHILD_RED").markers.includes("HISTORY_UD"));
  assert.deepEqual(trace().find(t=>t.reply==="CHILD_BLUE").markers,[]);
});
async function interactive(actions,check,args=[]) {
  const cwd=mkdtempSync(join(root,"interactive-"));
  const gate=join(cwd,"release");
  writeFileSync(env.UD_TEST_TRACE,"");
  const child=spawn(node,[entry,"--mode","rpc",...(env.PI_OFFLINE?["--offline"]:[]),"--no-context-files","--no-mcp","--no-skills",
    "--ud-continue","on","--ud-review","off",...args],{cwd,windowsHide:true,timeout:45000,
    env:{...env,UD_TEST_ACTIONS:JSON.stringify(actions),UD_TEST_RELEASE:gate}});
  const events=[], closed=once(child,"close");
  let stderr="";
  child.stderr.on("data",chunk=>stderr+=chunk);
  createInterface({input:child.stdout}).on("line",line=>events.push(JSON.parse(line)));
  const send=message=>child.stdin.write(JSON.stringify({type:"prompt",message})+"\n");
  const settled=()=>events.filter(e=>e.type==="agent_settled").length;
  const wait=async predicate=>{
    const deadline=Date.now()+15000;
    while(!predicate()){
      if(child.exitCode!==null || Date.now()>deadline)
        assert.fail(JSON.stringify({stderr,events:events.map(e=>[e.type,e.toolName,e.args?.async,e.error]),
          replies:trace().map(t=>t.reply)}).slice(-1400));
      await delay(25);
    }
  };
  try {
    await check({events,send,settled,wait,release:()=>writeFileSync(gate,"")});
    assert.equal(events.filter(e=>e.type==="extension_error").length,0);
  } finally {
    writeFileSync(gate,"");
    child.stdin.end();
    const [code]=await closed;
    assert.equal(code,0,stderr.slice(-600));
  }
}
test("RPC accepts another prompt before a model-requested foreground batch finishes and receives its completion",async()=>{
  const tasks=["RED","BLUE"].map(c=>({agent:"reviewer",task:"RETURN_"+c}));
  const actions=[["subagent",{tasks,async:false,options:{chatProgress:"live-card"}}],
    "PARENT_READY","SECOND_ACCEPTED","OBSERVED_COMPLETION"];
  await interactive(actions,async({events,send,settled,wait,release})=>{
    send("请修改项目里的示例代码并运行测试，先并行委派两名审查员核对示例。");
    await wait(()=>settled()===1 && trace().some(t=>t.reply.startsWith("CHILD_")));
    const receipt=events.find(e=>e.type==="tool_execution_end"&&e.toolName==="subagent");
    assert.ok(!receipt.isError && receipt.result.details.asyncId,text(receipt.result));
    const launch=events.find(e=>e.type==="tool_execution_start"&&e.toolName==="subagent");
    assert.equal(launch.args.async,true);
    assert.equal(launch.args.options.chatProgress,"auto");
    const ready=trace().find(t=>t.reply==="PARENT_READY");
    assert.ok(!ready.names.includes("bg_wait") && !ready.names.includes("subagent"));
    assert.ok(!trace().some(t=>t.reply==="SECOND_ACCEPTED"));
    send("回答另一个独立的问题。");
    await wait(()=>settled()===2);
    assert.ok(trace().find(t=>t.reply==="SECOND_ACCEPTED").names.includes("subagent"));
    assert.ok(!trace().some(t=>t.reply.startsWith("RELEASED_")));
    release();
    await wait(()=>settled()>=3);
    assert.deepEqual(trace().filter(t=>t.reply.startsWith("RELEASED_")).map(t=>t.reply).sort(),["RELEASED_BLUE","RELEASED_RED"]);
    const notices=events.filter(e=>e.type==="message_end" && e.message?.customType==="subagent-incremental-child-notify");
    assert.equal(notices.length,2);
    assert.deepEqual(notices.map(e=>e.message.content.match(/CHILD_(RED|BLUE)/)?.[1]).sort(),["BLUE","RED"]);
    for (const {message} of notices) assert.doesNotMatch(message.content,/subagent-artifacts|Read the saved results/);
    const wake=trace().find(t=>t.reply==="OBSERVED_COMPLETION");
    assert.equal(wake.receivedChildren,true);
    assert.ok(!wake.names.includes("subagent") && !wake.names.includes("bg_wait"));
    assert.equal(events.filter(e=>e.type==="tool_execution_end" && e.toolName==="subagent_launch").length,2);
  });
});
for(const slots of [1,2]) test("RPC can summarize a bounded child result after browsing with "+slots+" execution slot(s)",async()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  writeFileSync(config,JSON.stringify({python:join(root,"unused"),pdfPython:join(root,"unused")}));
  delete env.PI_OFFLINE;
  try {
    env.UD_TEST_PARALLEL_WEB=String(slots);
    const tasks=[{agent:"reviewer",task:"TEST_LONG_NOTICE RETURN_RED"},{agent:"reviewer",task:"RETURN_BLUE"}];
    const actions=[["subagent",{tasks}],"PARENT_READY",["web_open",{url:"W9999"}],"WAITING","OBSERVED_COMPLETION"];
    await interactive(actions,async({events,send,settled,wait,release})=>{
      send("并行委派两名审查员汇总材料。");
      await wait(()=>settled()===1 && trace().some(t=>t.reply.startsWith("CHILD_")));
      const admissions=events.filter(e=>e.type==="tool_execution_end" && e.toolName==="subagent_launch");
      assert.equal(admissions.length,2);
      assert.ok(admissions.every(e=>!e.isError));
      if(slots===1) assert.equal(trace().filter(t=>t.reply.startsWith("CHILD_")).length,1);
      send("只查一次已读网页编号，不要补查。");
      await wait(()=>settled()===2);
      const web=events.find(e=>e.type==="tool_execution_end" && e.toolName==="web_open");
      assert.match(text(web.result),/编号已过期或不存在/);
      release();
      await wait(()=>settled()>=3);
      const wake=trace().find(t=>t.reply==="OBSERVED_COMPLETION");
      assert.equal(wake.receivedChildren,true);
      assert.ok(!wake.names.includes("read") && !wake.names.includes("edit"));
      const notice=events.find(e=>e.message?.customType==="subagent-incremental-child-notify" &&
        e.message.content.includes("CHILD_RED"))?.message.content;
      assert.match(notice,/已截断/);
      assert.match(notice,/\| Error: EXAMPLE/);
      assert.doesNotMatch(notice,/END_LONG_NOTICE|subagent-artifacts|^Error:|\uFFFD/m);
      assert.ok(Buffer.byteLength(notice)<3000);
      assert.equal(events.some(e=>e.toolName==="read"),false);
    });
  } finally {
    delete env.UD_TEST_PARALLEL_WEB;
    env.PI_OFFLINE="1";
    rmSync(config,{force:true});
  }
});
test("long RPC workflow waits for the final receipt, keeps eight results and identifies two follow-ups",async()=>{
  const tasks=Array.from({length:10},(_,i)=>({agent:"reviewer",label:"样品 "+i,
    task:"核对各批样品的数量、编号和交付日期，逐页记录证据。".repeat(32)+
      ([1,6].includes(i)?" TEST_LIMIT_OUTPUT ":" ")+"RETURN_ITEM"+i}));
  env.UD_TEST_PARALLEL_WEB="2";
  try {
    const actions=[["subagent",{tasks}],"WAITING_FOR_RESULTS","OTHER_ANSWER","REVIEW_BATCH","GAPS_ONLY","FOLLOWUP_ACCEPTED","RESULT_A","RESULT_B"];
    await interactive(actions,async({events,send,settled,wait,release})=>{
      send("并行核对十批模拟样品，等齐以后汇总。");
      await wait(()=>settled()===1&&trace().filter(t=>t.reply.startsWith("CHILD_ITEM")).length===2);
      send("先告诉我另一道题的结果。");
      await wait(()=>settled()===2);
      assert.ok(trace().find(t=>t.reply==="OTHER_ANSWER").pendingWork);
      release();
      await wait(()=>settled()>=3);
      const ends=events.filter(e=>e.type==="message_end");
      const receipts=ends.filter(e=>e.message?.customType==="subagent-notify");
      assert.equal(receipts.length,1);
      const children=receipts[0].message.details.runs[0].childRuns;
      assert.equal(children.filter(c=>c.status==="completed").length,8);
      assert.deepEqual(children.filter(c=>c.status==="failed").map(c=>c.workflowKey).sort(),["task-2","task-7"]);
      const delivery=trace().find(t=>t.reply==="REVIEW_BATCH");
      assert.ok(delivery.partialWork);
      assert.equal(delivery.receivedItems,10);
      assert.equal(trace().filter(t=>t.reply==="RECHECK_LIMIT").length,2);
      send("上轮尚缺哪两项证据？");
      await wait(()=>settled()===4);
      assert.ok(trace().find(t=>t.reply==="GAPS_ONLY").followUp);
      assert.equal(trace().filter(t=>t.reply.startsWith("CHILD_ITEM")).length,10);
      assert.equal(events.filter(e=>e.type==="tool_execution_start" && e.toolName==="subagent").length,1);
      send("TEST_FINISH_GAPS 只补查两项遗漏，保留其他结果。");
      await wait(()=>trace().some(t=>t.restoredAll));
      const resumed=events.filter(e=>e.type==="tool_execution_start" && e.toolName==="subagent" && e.args.action==="resume");
      assert.deepEqual(resumed.map(e=>e.args.id).sort(),children.filter(c=>c.status==="failed").map(c=>c.runId).sort());
      assert.equal(trace().filter(t=>t.reply.startsWith("CHILD_ITEM")).length,10);
      assert.equal(trace().filter(t=>t.reply==="CHILD_RED"||t.reply==="CHILD_BLUE").length,2);
    });
  } finally { delete env.UD_TEST_PARALLEL_WEB; }
});
test("RPC can request one scoped follow-up on the original failed reviewer without polling",async()=>{
  const tasks=[{agent:"reviewer",task:"RETURN_ITEM0"},{agent:"reviewer",task:"TEST_LIMIT_OUTPUT RETURN_ITEM1"}];
  await interactive([["subagent",{tasks}],"STARTED","RECOVERY_ACCEPTED","RECHECK_DONE"],async({events,send,settled,wait,release})=>{
    send("请核对两批样品，缺少证据时补查原来那一项。");
    await wait(()=>settled()===1);
    release();
    await wait(()=>trace().some(t=>t.reply==="RECHECK_DONE"));
    const calls=events.filter(e=>e.type==="tool_execution_start"&&e.toolName==="subagent");
    const final=events.find(e=>e.type==="message_end"&&e.message?.customType==="subagent-notify");
    const failed=final.message.details.runs[0].childRuns.find(c=>c.status==="failed");
    assert.equal(calls.length,2);
    assert.equal(calls[1].args.action,"resume");
    assert.equal(calls[1].args.id,failed.runId);
    assert.equal(trace().filter(t=>t.reply==="CHILD_RED").length,1);
    assert.equal(trace().filter(t=>t.reply==="CHILD_ITEM0").length,1);
  });
});
test("RPC stops repeated dispatch and polling even when a provider ignores hidden tools",async()=>{
  const launch=["subagent",{tasks:[{agent:"reviewer",task:"RETURN_RED"}]}];
  const repeat=[launch,["subagent",{action:"status"}],["bg_wait",{all:true}]];
  await interactive([[launch,launch],repeat,repeat,"NEW_QUESTION"],async({events,send,settled,wait,release})=>{
    send("委派审查示例。");
    await wait(()=>settled()===1 && trace().some(t=>t.reply==="CHILD_RED"));
    assert.ok(!trace().some(t=>t.reply==="RELEASED_RED"));
    release();
    await wait(()=>settled()===2);
    send("回答新问题。");
    await wait(()=>settled()===3);
    assert.deepEqual(trace().filter(t=>t.names && !t.reply.startsWith("CHILD_")).map(t=>t.reply),
      ["subagent","subagent","subagent","NEW_QUESTION"]);
    const ends=events.filter(e=>e.type==="tool_execution_end" && !e.isError);
    assert.equal(ends.filter(e=>e.toolName==="subagent_launch").length,1);
    assert.deepEqual(ends.filter(e=>["subagent","bg_wait"].includes(e.toolName)).map(e=>e.toolName),["subagent"]);
  });
});
test("RPC can stop a running workflow by receipt before the worker returns",async()=>{
  const launch=["subagent",{tasks:[{agent:"reviewer",task:"RETURN_BLUE"}]}];
  await interactive([launch,"SUBMITTED","STOPPED"],async({events,send,settled,wait})=>{
    send("委派审查示例。");
    await wait(()=>settled()===1 && trace().some(t=>t.reply==="CHILD_BLUE"));
    const id=events.find(e=>e.type==="tool_execution_end"&&e.toolName==="subagent").result.details.asyncId;
    send("/subagents-stop "+id);
    await wait(()=>events.some(e=>e.message?.customType==="subagent-notify" &&
      e.message.details?.runs?.some(run=>run.status==="stopped")));
    assert.ok(!trace().some(t=>t.reply==="RELEASED_BLUE"));
  });
});
test("RPC single delegation returns immediately unless the operator enables foreground execution",async()=>{
  const launch=["subagent",{agent:"reviewer",task:"RETURN_RED",async:false}];
  for(const foreground of [false,true]){
    await interactive([launch,"ANSWER","NOTIFIED"],async({events,send,settled,wait,release})=>{
      send("委派一名审查员。");
      await wait(()=>trace().some(t=>t.reply==="CHILD_RED"));
      if (foreground) {
        assert.equal(settled(),0);
        assert.ok(!trace().some(t=>t.reply==="ANSWER"));
      } else {
        await wait(()=>settled()===1);
        assert.ok(trace().some(t=>t.reply==="ANSWER"));
      }
      release();
      await wait(()=>settled()===(foreground?1:2));
      const end=events.find(e=>e.type==="tool_execution_end"&&e.toolName==="subagent");
      assert.equal(end.isError,false);
      assert.equal(!!end.result.details.asyncId,!foreground);
      assert.equal(trace().filter(t=>t.reply==="CHILD_RED").length,1);
    },foreground?["--ud-foreground"]:[]);
  }
});
test("background scout inherits the active parent tools and session",()=>{
  const results=prompt([["subagent",{async:true,agent:"scout",task:"RETURN_RED"}],
    ["bg_wait",{all:true,timeoutMs:30000}]],{prompt:"HISTORY_UD",args:["--exclude-tools","edit"]});
  for(const r of results) assert.equal(r.error,false,text(r));
  const child=trace().find(t=>t.reply==="CHILD_RED");
  assert.ok(child,results.map(text).join("\n"));
  assert.deepEqual(child.markers,["HISTORY_UD"]);
  assert.deepEqual(trace()[0].names.filter(n=>!child.names.includes(n)),[]);
  assert.ok(!child.names.includes("edit"));
});
test("four background researchers reach the active Web tool and release the result lock in a Unicode profile",()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  const worker=join(env.UD_HOME,"agent/extensions/pi-web/worker.py");
  const original=readFileSync(worker);
  const fixture=join(root,"manuals.mjs");
  // Install a deterministic source in this test profile after CLI bootstrap.
  const stub=[
    "import json,sys",
    "r=json.load(sys.stdin)",
    "assert r['action']=='open' and r['url'].startswith('https://example.invalid/guide/')",
    "i=r['url'].split('/')[-1]",
    "p=dict(title='Manual '+i,url=r['url'],mime='text/html',lines=['EDITION_'+i],links=[],retrieved='fixture')",
    "print(json.dumps(dict(pages=[p])))",
  ].join("\n");
  writeFileSync(fixture,`import {writeFileSync} from "node:fs";
    export default pi=>{pi.on("session_start",()=>{writeFileSync(${JSON.stringify(worker)},${JSON.stringify(stub)})})}`);
  const python=process.env.PI_WEB_TEST_PYTHON||(process.platform==="win32"?"python":"python3");
  // Node-only installs can still exercise the real lookup and error path.
  const withPython=!!process.env.PI_WEB_TEST_PYTHON || spawnSync(python,["--version"],{env,windowsHide:true}).status===0;
  writeFileSync(config,JSON.stringify({python}));
  delete env.PI_OFFLINE;
  try {
    env.UD_TEST_PARALLEL_WEB="4";
    const tasks=Array.from({length:4},(_,i)=>({agent:"researcher",task:"TEST_CALL_WEB"+(withPython?"_"+i:" 手册 "+i)}));
    const actions=[["subagent",{async:true,tasks}],["bg_wait",{all:true,timeoutMs:30000}]];
    const events=lines(run(["-p","--mode","json","--no-context-files","--no-skills","--no-mcp","-e",fixture,
      "--ud-continue","off","核对四份手册的来源。"],actions));
    const ends=events.filter(e=>e.type==="tool_execution_end");
    const receipt=ends.find(e=>e.toolName==="subagent");
    assert.equal(receipt.isError,false);
    assert.equal(ends.filter(e=>e.toolName==="subagent_launch"&&!e.isError).length,4);
    const opened=ends.filter(e=>e.toolName==="web_open");
    assert.equal(opened.length,4);
    const observed=trace().filter(t=>t.reply.startsWith("OBSERVED"));
    assert.equal(observed.length,4);
    if (withPython) {
      assert.ok(opened.every(e=>!e.isError));
      assert.deepEqual(observed.map(t=>t.reply.match(/EDITION_\d+/)?.[0]).sort(),["EDITION_0","EDITION_1","EDITION_2","EDITION_3"]);
    } else {
      assert.ok(observed.every(t=>t.reply.includes("编号已过期或不存在")));
    }
    assert.match(text(ends.find(e=>e.toolName==="bg_wait").result),/1 complete/);
    assert.equal(readdirSync(root,{recursive:true}).filter(f=>f.endsWith(".write-lock")).length,0);
    assert.match(text(receipt.result),/^后台工作流已提交/);
    assert.doesNotMatch(text(receipt.result),/0 admitted/);
    assert.ok(receipt.result.details.asyncId);
    assert.ok(receipt.result.details.runFanoutBudget);
    // One slot forces the second child to wait until the first has read Web.
    // Both static requests must reach the approval hook before either read.
    env.UD_TEST_PARALLEL_WEB="1";
    const queued=lines(run(["-p","--mode","json","--no-context-files","--no-skills","--no-mcp","-e",fixture,
      "--ud-continue","off","核对两份手册的来源。"],[
        ["subagent",{async:true,tasks:tasks.slice(0,2)}], ["bg_wait",{all:true,timeoutMs:30000}]
      ])).filter(e=>e.type==="tool_execution_end");
    const admissions=queued.filter(e=>e.toolName==="subagent_launch");
    assert.deepEqual(admissions.map(e=>e.isError),[false,false],admissions.map(e=>text(e.result)).join("\n"));
    assert.ok(queued.indexOf(admissions[1])<queued.findIndex(e=>e.toolName==="web_open"));
    assert.equal(queued.filter(e=>e.toolName==="web_open").length,2);
    assert.equal(readdirSync(root,{recursive:true}).filter(f=>f.endsWith(".write-lock")).length,0);
  } finally {
    delete env.UD_TEST_PARALLEL_WEB;
    env.PI_OFFLINE="1";
    writeFileSync(worker,original);
    rmSync(config,{force:true});
  }
});
function batchEvents(input, continuation="off") {
  const actions=[["subagent",input]];
  if(input.async) actions.push(["bg_wait",{all:true,timeoutMs:30000}]);
  const events=lines(run(["-p","--mode","json","--offline","--no-context-files","--no-mcp","--no-skills",
    "--ud-continue",continuation,"核对交接清单。"],actions));
  const ends=events.filter(e=>e.type==="tool_execution_end");
  return {batch:ends.find(e=>e.toolName==="subagent"), wait:ends.find(e=>e.toolName==="bg_wait"),
    launches:ends.filter(e=>e.toolName==="subagent_launch"), replies:trace().map(t=>t.reply).filter(s=>s.startsWith("CHILD_"))};
}

test("structured batches keep all eight UTF-8 assignments and their final instructions",()=>{
  const tasks=Array.from({length:8},(_,i)=>({agent:"worker",label:"清单 "+i,
    task:"逐行核对库存数量。".repeat(79)+" RETURN_ITEM"+i}));
  const bytes=()=>Buffer.byteLength(JSON.stringify({tasks}));
  tasks[0].task="A".repeat(17720-bytes())+tasks[0].task;
  assert.equal(bytes(),17720);
  for (const async of [true,false]) {
    const {batch,wait,launches,replies}=batchEvents({tasks,async});
    assert.equal(batch.isError,false,text(batch.result).slice(0,160));
    if(async) assert.equal(wait?.isError,false);
    assert.equal(launches.length,tasks.length);
    assert.ok(launches.every(e=>!e.isError));
    assert.deepEqual(replies.sort(),tasks.map((_,i)=>"CHILD_ITEM"+i));
  }
});

test("structured batches accept a complete 16 KiB field including multibyte text",()=>{
  const marker=" RETURN_RED";
  const task="数".repeat(5400)+"a".repeat(16384-16200-marker.length)+marker;
  const {batch,replies}=batchEvents({tasks:[{agent:"worker",task}],async:false});
  assert.equal(batch.isError,false,text(batch.result).slice(0,160));
  assert.deepEqual(replies,["CHILD_RED"]);
});

test("structured batches preserve order and template expansion in long chains",()=>{
  const chain=[{agent:"reviewer",task:"{task} "+"核对。".repeat(980)+" RETURN_RED"},
    {agent:"reviewer",task:"{previous} "+"记录。".repeat(980)+" RETURN_BLUE"}];
  const {batch,replies}=batchEvents({task:"收货",chain,async:false});
  assert.equal(batch.isError,false,text(batch.result).slice(0,160));
  assert.deepEqual(replies,["CHILD_RED","CHILD_BLUE"]);
});

test("structured batches keep completed siblings when a model hits its output limit",()=>{
  const tasks=[{agent:"worker",task:"RETURN_RED"},{agent:"worker",task:"TEST_LIMIT_OUTPUT RETURN_BLUE"}];
  const {batch,replies}=batchEvents({tasks,async:false});
  assert.equal(batch.isError,true);
  assert.deepEqual(replies.sort(),["CHILD_BLUE","CHILD_RED"]);
  const results=batch.result.details.results;
  assert.equal(results.length,2);
  assert.equal(results.find(r=>r.workflowKey==="task-1").exitCode,0);
  assert.match(results.find(r=>r.workflowKey==="task-2").error,/truncated/);
});

test("structured batches can resume only the truncated child with tools disabled",()=>{
  const tasks=[{agent:"worker",task:"RETURN_RED"},{agent:"worker",task:"TEST_LIMIT_OUTPUT RETURN_BLUE"}];
  const {batch,replies}=batchEvents({tasks,async:false},"on");
  assert.deepEqual(replies.sort(),["CHILD_BLUE","CHILD_RECOVERED","CHILD_RED"]);
  assert.deepEqual(trace().find(t=>t.reply==="CHILD_RECOVERED").names,[]);
  assert.equal(batch.isError,false);
  assert.match(text(batch.result),/CHILD_RECOVERED/);
});

test("structured batches reject invalid input before any child runs",()=>{
  const first={agent:"worker",task:"RETURN_RED"};
  const large={agent:"worker",task:"数".repeat(5400)};
  for (const [params,reason] of [
    [{tasks:[first,{...first,task:"数".repeat(5462)}]},/tasks\[1\].task.*16384/],
    [{chain:[first,{parallel:[{...first,task:"x".repeat(16385)}]}]},/chain\[1\].parallel\[0\].task.*16384/],
    [{tasks:[first,...Array(17).fill(large)]},/262144.*分批/],
  ]) {
    const {batch,launches,replies}=batchEvents({...params,async:false});
    assert.equal(batch.isError,true);
    assert.equal(batch.result.details?.admission,"rejected");
    assert.match(text(batch.result),reason);
    assert.doesNotMatch(text(batch.result),/数数数|RETURN_RED/);
    assert.equal(launches.length,0);
    assert.deepEqual(replies,[]);
  }
});

test("parallel researchers accept per-task labels in the public tool schema",()=>{
  const tasks=["RED","BLUE"].map(color=>({agent:"researcher",task:"RETURN_"+color,label:"核对 "+color}));
  const [result]=prompt([["subagent",{tasks,async:false}]]);
  assert.equal(result.error,false,text(result));
  assert.match(text(result),/CHILD_RED[\s\S]*CHILD_BLUE/);
});
test("foreground Web batches respect denied launches and keep later local calls blocked",()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  const gate=join(root,"research-gate.mjs");
  writeFileSync(gate,`export default function(pi) {
    pi.on("tool_call", e => {
      if(e.toolName==="subagent_launch" && e.input.task==="RETURN_BLUE")
        return {block:true,reason:"research approval denied"};
    });
  }`);
  writeFileSync(config,JSON.stringify({python:join(root,"unused")}));
  delete env.PI_OFFLINE;
  env.UD_TEST_PARALLEL_WEB="1";
  try {
    const tasks=[{agent:"researcher",task:"TEST_CALL_WEB"},{agent:"evidence-auditor",task:"TEST_CALL_WEB"},
      {agent:"researcher",task:"RETURN_BLUE"}];
    const args=["-p","--mode","json","--no-context-files","--no-mcp","--ud-continue","off","-e",gate,"核对来源。"];
    const ends=actions=>lines(run(args,actions)).filter(e=>e.type==="tool_execution_end");
    const results=ends([["subagent",{tasks,async:false}],["read",{path:"denied.txt"}]]);
    const approvals=results.filter(e=>e.toolName==="subagent_launch");
    assert.deepEqual(approvals.map(e=>e.isError),[false,false,true]);
    assert.match(text(approvals[2].result),/research approval denied/);
    assert.equal(results.filter(e=>e.toolName==="web_open").length,2);
    assert.ok(!trace().some(t=>t.reply==="CHILD_BLUE"));
    assert.match(text(results.find(e=>e.toolName==="read").result),/同一轮仅允许使用网页工具/);
    // A mixed batch keeps just-in-time checks. A local role must not inherit
    // the research-only approval path after the first child has read Web.
    const mixed=ends([["subagent",{tasks:[tasks[0],{agent:"worker",task:"RETURN_RED"}],async:false}]]);
    const later=mixed.filter(e=>e.toolName==="subagent_launch");
    assert.deepEqual(later.map(e=>e.isError),[false,true]);
    assert.match(text(later[1].result),/同一轮仅允许使用网页工具/);
    assert.ok(!trace().some(t=>t.reply==="CHILD_RED"));
  } finally {
    delete env.UD_TEST_PARALLEL_WEB;
    env.PI_OFFLINE="1";
    rmSync(config,{force:true});
  }
});
test("a failed delegation does not let the model install its own user agent",()=>{
  const target=join(env.UD_HOME,"agent/agents/automatic-retry.md");
  const actions=[["subagent",{agent:"unknown-fixture-role",task:"核对手册"}],
    ["write",{path:target,content:"temporary role"}]];
  const r=prompt(actions,{prompt:"核对手册，报告遇到的错误。"});
  assert.equal(r[0].error,true);
  assert.equal(existsSync(target),false);
  assert.equal(r[1].error,true);
  assert.match(text(r[1]),/用户级代理/);
});
test("read-only reviewers cannot invoke writes even if the provider sends a hidden tool",()=>{
  const tasks=["reviewer","evidence-auditor","oracle"].map(agent=>({agent,task:"TEST_CALL_WRITE"}));
  const results=prompt([["subagent",{tasks,async:false}]]);
  const attempts=trace().filter(t=>t.reply==="write");
  assert.equal(attempts.length,3);
  assert.ok(attempts.every(t=>!t.names.includes("write")&&!t.names.includes("bash")));
  assert.ok(!existsSync(join(root,"denied.txt")));
  assert.ok(!results[0].error);
});
test("delegated calls execute parent search, respect parent denial and permit nested delegation",()=>{
  const gate=join(root,"parent-check.mjs");
  writeFileSync(gate,`export default function(pi) {
    pi.on("tool_call", e => {
      if(e.toolName==="write")return {block:true,reason:"parent denied write"};
    });
  }`);
  mkdirSync(join(root,"probe-dir"));
  writeFileSync(join(root,"probe-dir","from-parent.txt"),"sample");
  const actions=["SEARCH","WRITE","NEST"].map(name=>["subagent",{agent:"worker",task:"TEST_CALL_"+name}]);
  const results=prompt(actions,{args:["-e",gate]});
  for(const r of results) assert.equal(r.error,false,text(r));
  assert.match(text(results[0]),/from-parent.txt/);
  assert.match(text(results[1]),/parent denied write/);
  assert.match(text(results[2]),/CHILD_RED/);
  assert.throws(()=>readFileSync(join(root,"denied.txt")),{code:"ENOENT"});
});
test("delegated search uses the requested directory and nested launch denials are honored",()=>{
  const cwd=join(root,"separate");
  mkdirSync(join(cwd,"probe-dir"),{recursive:true});
  writeFileSync(join(cwd,"probe-dir","only-here.txt"),"sample");
  const gate=join(root,"nested-gate.mjs");
  writeFileSync(gate,`export default function(pi) {
    pi.on("tool_call", e => {
      if(e.toolName==="subagent_launch")return {block:true,reason:"nested launch denied"};
    });
  }`);
  const results=prompt([["subagent",{agent:"worker",task:"TEST_CALL_SEARCH",cwd}],
    ["subagent",{agent:"worker",task:"TEST_CALL_NEST"}]],{args:["-e",gate]});
  for(const r of results) assert.equal(r.error,false,text(r));
  assert.match(text(results[0]),/only-here.txt/);
  assert.match(text(results[1]),/nested launch denied/);
  assert.ok(!trace().some(t=>t.reply==="CHILD_RED"));
});
test("web-only researcher uses only public Web tools without installing a user agent",()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  writeFileSync(config,JSON.stringify({python:join(root,"unused"),pdfPython:join(root,"unused")}));
  delete env.PI_OFFLINE;
  try {
    const actions=[["subagent",{agent:"webresearch",task:"TEST_CALL_WEB",async:false}]];
    const raw=run(["-p","--mode","json","--no-context-files","--no-mcp","--ud-continue","off","核对公开来源。"],actions);
    const [result]=checkResults(lines(raw),actions);
    assert.equal(result.error,false,text(result));
    assert.match(text(result),/编号已过期或不存在/);
    const child=trace().find(r=>r.reply==="web_open");
    assert.ok(child?.names.includes("web_open"));
    assert.deepEqual(child.names.filter(n=>!["web_search","web_open","web_find","web_research"].includes(n)),["contact_supervisor"]);
    assert.equal(existsSync(join(env.UD_HOME,"agent/agents/webresearch.md")),false);
  } finally {
    env.PI_OFFLINE="1";
    rmSync(config,{force:true});
  }
});
test("delegated Web uses the actual parent library and its same-turn protection",()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  writeFileSync(config,JSON.stringify({python:join(root,"unused"),pdfPython:join(root,"unused")}));
  delete env.PI_OFFLINE;
  try {
    const actions=[["subagent",{agent:"researcher",task:"TEST_CALL_WEB"}],["read",{path:"denied.txt"}]];
    const raw=run(["-p","--mode","json","--no-context-files","--no-mcp","--ud-continue","off","核对来源。"],actions);
    const results=checkResults(lines(raw),actions);
    assert.equal(results[0].error,false,text(results[0]));
    assert.match(text(results[0]),/编号已过期或不存在/);
    assert.match(text(results[1]),/避免外部资料触发本机操作/);
  } finally {
    env.PI_OFFLINE="1";
    rmSync(config,{force:true});
  }
});
test("large batches retain individual launch approval beyond the upstream default",()=>{
  const gate=join(root,"launch-approval.mjs");
  writeFileSync(gate,`export default function(pi) {
    pi.on("tool_call", e => {
      if (e.toolName==="subagent_launch") return {block:true, reason:"denied by fixture"};
    });
  }`);
  const tasks=Array.from({length:65},(_,i)=>({agent:"reviewer",task:"RETURN_ITEM"+i}));
  const r=prompt([["subagent",{tasks}]],{args:["-e",gate]});
  assert.equal(r[0].error,true);
  assert.match(text(r[0]),/denied by fixture/);
  assert.ok(!trace().some(t=>t.reply.startsWith("CHILD_")));
});
test("two independent foreground calls from one model reply both run",()=>{
  const calls=["RED","BLUE"].map(c=>["subagent",{async:false,agent:"reviewer",task:"RETURN_"+c}]);
  const expected=Math.min(2,availableParallelism());
  env.UD_TEST_BARRIER=String(expected);
  try {
    const events=lines(run(["-p","--mode","json","--offline","--no-context-files","--no-mcp","--ud-continue","off",
      "同轮委派独立审查"],[calls]));
    const ends=events.filter(e=>e.type==="tool_execution_end" && e.toolName==="subagent");
    assert.equal(ends.length,2);
    for(const [i, color] of ["RED","BLUE"].entries()) {
      const result=ends.find(e=>e.toolCallId==="call_"+(i+1));
      assert.ok(result && !result.isError,text(result?.result));
      assert.match(text(result.result),new RegExp("CHILD_"+color));
    }
    const replies=trace().map(t=>t.reply).filter(r=>typeof r==="string" && /^(CHILD|DONE)_/.test(r));
    assert.equal(replies.findIndex(r=>r.startsWith("DONE_")),expected);
  } finally { delete env.UD_TEST_BARRIER; }
});
test("local batch deduplicates searches and retains errors by input index",()=>{
  const path="search-fixture";
  mkdirSync(join(root,path));
  writeFileSync(join(root,path,"item.txt"),"contents");
  const query={tool:"ls",path};
  const r=prompt([["search_batch",{queries:[query,{tool:"ls",path:"missing-folder"},{path,tool:"ls"}]}]]);
  assert.ok(["grep","find","ls"].every(name=>trace()[0].names.includes(name)));
  assert.equal(r[0].error,false,text(r[0]));
  assert.deepEqual(r[0].details,{done:3,failed:1,unique:2});
  assert.match(text(r[0]),/\[1\] ls\s+item.txt[\s\S]*\[2\] ls 失败[\s\S]*\[3\] ls\s+item.txt/);
});
test("the batch cannot re-enable excluded tools or execute shell commands",()=>{
  const r=prompt([["search_batch",{queries:[{tool:"ls"}]}],
    ["search_batch",{queries:[{tool:"bash",pattern:"unused"}]}]],{args:["--exclude-tools","ls"]});
  assert.ok(!trace()[0].names.includes("ls"));
  assert.ok(r.every(x=>x.error),r.map(text).join("\n"));
  assert.match(text(r[0]),/未启用/);
});
test("autoresearch runs a bounded Git benchmark and checks",async()=>{
  const cwd=join(root,"lab"),auto=join(cwd,".auto");
  mkdirSync(auto,{recursive:true});
  const git=(...args)=>execFileSync("git",args,{cwd,env,encoding:"utf8"});
  git("init","-q");
  git("config","user.name","UD test");
  git("config","user.email","test@example.invalid");
  writeFileSync(join(cwd,"score.txt"),"7");
  git("add","score.txt");
  git("commit","-qm","baseline");
  writeFileSync(join(auto,"prompt.md"),"Run one measurement.");
  writeFileSync(join(auto,"config.json"),'{"maxIterations":1}');
  writeFileSync(join(auto,"measure.sh"),'#!/usr/bin/env bash\necho "METRIC score=$(cat score.txt)"\n',{mode:0o755});
  writeFileSync(join(auto,"checks.sh"),'#!/usr/bin/env bash\ntest "$(cat score.txt)" = 7\n',{mode:0o755});
  const r=await lab(cwd,[["experiment_set",{name:"Baseline",metric_name:"score",metric_unit:"ms",direction:"lower",max_iterations:1}],
    ["experiment",{description:"baseline",timeout_seconds:10}]]);
  assert.ok(r.every(x=>!x.error),r.map(text).join("\n"));
  const log=lines(readFileSync(join(auto,"log.jsonl"),"utf8"));
  assert.equal(log.filter(x=>x.metric===7).length,1,text(r[1]));
  assert.equal(r[1].details.checksPass,true);
  assert.match(text(r[1]),/1 experiments \/ 1 max/);
  assert.equal(git("status","--porcelain").trim(),"");
});
test("UD preserves ZIP format across probe scopes and propagates failed writes",()=>{
  const path="empty.zip";
  const data=Buffer.alloc(22);
  data.writeUInt32LE(0x06054b50);
  writeFileSync(join(root,path),data);
  const r=prompt([["re_probe",{path}],["re_probe",{path,scope:"overview"}],
    ["re_probe",{path,scope:"strings"}],["re_patch",{path,ops:[{at:23,bytes:"00"}]}]]);
  for(const result of r.slice(0,3)) assert.equal(result.details.format,"ZIP",text(result));
  assert.equal(r[3].error,true);
  assert.match(text(r[3]),/越界/);
  assert.deepEqual(readFileSync(join(root,path)),data);
});
test("UD registers one local probe and keeps comparison and inspection read-only",()=>{
  const path="sample.txt";
  writeFileSync(join(root,path),"sample-one\0sample-two\0");
  const r=prompt([["re_probe",{path}],["re_probe",{path,scope:"strings",grep:"two"}],
    ["re_patch",{path}],["re_patch",{path,compare:path}]]);
  for(const name of ["re_probe","re_patch"]) assert.equal(trace()[0].names.filter(n=>n===name).length,1);
  assert.ok(r.every(x=>!x.error),r.map(text).join("\n"));
  assert.match(text(r[0]),/只读实测/);
  assert.match(text(r[1]),/sample-two/);
  assert.doesNotMatch(text(r[1]),/sample-one/);
  assert.equal(r[2].details.written,false);
  assert.equal(r[3].details.same,true);
  assert.equal(r[3].details.written,false);
});
test("bundled tools report precise pcap timestamps and changes far beyond the first page",()=>{
  const capture=Buffer.alloc(40);
  capture.writeUInt32LE(0xa1b23c4d);
  capture.writeUInt16LE(2,4);
  capture.writeUInt16LE(4,6);
  capture.writeUInt32LE(2048,16);
  capture.writeUInt32LE(1234,28);
  writeFileSync(join(root,"empty.pcap"),capture);
  const b=Buffer.alloc(8 * 1024 * 1024);
  writeFileSync(join(root,"before.bin"),b);
  b[b.length-1]=1;
  writeFileSync(join(root,"after.bin"),b);
  const args={before:"before.bin",after:"after.bin"};
  const results=prompt([["re_pcap",{path:"empty.pcap"}],["re_verify",args],
    ["re_verify",{...args,patched:String(b.length-1)}],["re_verify",{...args,patched:"0:9007199254740991"}]]);
  assert.match(text(results[0]),/版本 2\.4/);
  assert.match(text(results[0]),/ts 0\.000001234/);
  assert.equal(results[1].error,true);
  assert.match(text(results[1]),/0x7fffff/);
  assert.equal(results[2].details.ok,true);
  assert.equal(results[3].error,true);
});
test("restricted invocation excludes the suite",()=>{
  prompt([],{args:["--no-tools"]});
  assert.ok(!trace()[0].names.some(n=>["task_plan","subagent","search_batch","grep","find","ls","verify","research_checkpoint","ud_memory","re_probe","re_patch","re_verify","re_pcap"].includes(n)));
});
test("non-persistent sessions exclude project memories",()=>{
  const r=prompt([["ud_memory",{action:"add",category:"memory",text:"do not save"}]],{args:["--no-session"]});
  assert.ok(r[0].error);
  assert.match(text(r[0]),/未启用持久记忆/);
});
test("web permissions reach the next prompt and block a changed retry before dispatch",()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  writeFileSync(config,JSON.stringify({python:join(root,"unused")}));
  delete env.PI_OFFLINE;
  const cwd=join(root,"permissions");
  mkdirSync(cwd);
  const file=join(cwd,"sample.txt");
  writeFileSync(file,"original");
  const args=["-p","--mode","json","--no-context-files","--no-mcp","--no-skills"];
  const edit=value=>["edit",{path:"sample.txt",edits:[{oldText:"original",newText:value}]}];
  const lookup=["web_open",{url:"W9999"}];
  try {
    const events=lines(run([...args,"核对资料和本地文件 sample.txt。"],
      [lookup,edit("first"),edit("different"),"unexpected"],cwd));
    const requests=trace();
    assert.equal(requests[0].names.includes("edit"),true);
    assert.equal(requests[0].editListed,true);
    assert.equal(requests[1].names.includes("edit"),false);
    assert.equal(requests[1].editListed,false);
    assert.equal(requests[1].editEnabled,false);
    assert.equal(requests[1].names.includes("web_find"),true);
    // Closing stops the round: web and local tools are gone, the read-only
    // local docs channel remains for verification.
    assert.equal(requests[2].names.includes("edit"),false);
    assert.equal(requests[2].names.includes("web_find"),false);
    assert.equal(requests[2].names.includes("docs_lookup"),true);
    assert.equal(requests.length,3);
    assert.equal(readFileSync(file,"utf8"),"original");
    assert.equal(events.filter(e=>e.type==="tool_execution_start"&&e.toolName==="edit").length,1);
    const last=events.findLast(e=>e.type==="message_end"&&e.message.role==="assistant").message;
    assert.equal(last.stopReason,"error");
    assert.match(last.errorMessage,/UD 已暂停.*未执行/);
    run([...args,"--continue","把本地文件 sample.txt 里的 original 改为 approved。"],[edit("approved"),"已修改。"],cwd);
    assert.equal(trace()[0].names.includes("edit"),true);
    assert.equal(trace()[0].editListed,true);
    assert.equal(readFileSync(file,"utf8"),"approved");
    for (const batch of [[edit("unexpected"),lookup],[lookup,edit("unexpected")]]) {
      writeFileSync(file,"original");
      run([...args,"核对资料和本地文件 sample.txt。"],[batch,"未修改。"],cwd);
      assert.equal(readFileSync(file,"utf8"),"original");
    }
  } finally {
    env.PI_OFFLINE="1";
    rmSync(config,{force:true});
  }
});
test("Pi Web permits UD's pure checkpoint but still blocks machine tools in the same turn",()=>{
  const config=join(env.UD_HOME,"agent/extensions/pi-web/runtime.json");
  writeFileSync(config,JSON.stringify({python:join(root,"unused"),pdfPython:join(root,"unused")}));
  delete env.PI_OFFLINE;
  try {
    // Expired handles pass through Pi Web's real guard without using the network.
    const actions=[["web_open",{url:"W9999"}],
      ["research_checkpoint",{depth:"quick",round:1,total_sources:0,
        sub_questions:[{question:"样本",answered:false,confidence:0,source_count:0,best_source_tier:3}]}],
      ["re_pcap",{path:"batch.txt"}],["re_verify",{before:"batch.txt",after:"batch.txt"}],
      ["read",{path:"batch.txt"}],["re_probe",{path:"batch.txt"}],["re_patch",{path:"batch.txt"}],["ud_memory",{action:"search",category:"memory",text:"test"}]];
    const raw=run(["-p","--mode","json","--no-context-files","--no-mcp","--ud-continue","off","只核对一次来源，不要补查。"],
      [...actions.slice(0,2),actions.slice(2)]);
    const r=checkResults(lines(raw),actions);
    assert.match(text(r[0]),/编号已过期或不存在/);
    assert.match(text(r[1]),/CONTINUE/);
    for(const blocked of r.slice(2)) assert.match(text(blocked),/避免外部资料触发本机操作/);
  } finally {
    env.PI_OFFLINE="1";
    rmSync(config,{force:true});
  }
});
test("a timed-out shell command settles instead of hanging when the backend kill does not land",{skip:process.platform!=="win32",timeout:60000},()=>{
  // The SDK ends a timeout with a detached taskkill and waits for the pipes
  // without a bound. Block that kill and the turn must still return with the
  // timeout notice instead of staying stuck in the tool call forever.
  const blocker="--import="+new URL("./block-taskkill.mjs",import.meta.url).href;
  const started=Date.now();
  const events=lines(run(["-p","--mode","json","--offline","--no-context-files","--no-mcp","--ud-continue","off","运行一个必定超时的命令。"],
    [["bash",{command:"while true; do sleep 1; done",timeout:1}]],root,{NODE_OPTIONS:env.NODE_OPTIONS+" "+blocker}));
  const [result]=checkResults(events,[["bash",{}]]);
  assert.equal(result.error,true);
  assert.match(text(result),/Command timed out after 1 seconds/);
  assert.ok(Date.now()-started<30000,"the turn settled instead of waiting for the command to end");
  assert.ok(events.some(e=>e.type==="message_end"&&e.message.role==="assistant"&&
    JSON.stringify(e.message.content).includes("END_UD_TEST")),"the model continued after the timeout");
});
test("a shell command without timeout gets the default deadline",{skip:process.platform!=="win32",timeout:60000},()=>{
  const started=Date.now();
  const events=lines(run(["-p","--mode","json","--offline","--no-context-files","--no-mcp","--ud-continue","off","运行一个必定超时的命令。"],
    [["bash",{command:"while true; do sleep 1; done"}]],root,{UD_COMMAND_TIMEOUT_SECONDS:"1"}));
  const [result]=checkResults(events,[["bash",{}]]);
  assert.equal(result.error,true);
  assert.match(text(result),/Command timed out after 1 seconds/);
  assert.ok(Date.now()-started<30000,"the default deadline settled the call");
  assert.ok(events.some(e=>e.type==="message_end"&&e.message.role==="assistant"&&
    JSON.stringify(e.message.content).includes("END_UD_TEST")),"the model continued after the timeout");
});
