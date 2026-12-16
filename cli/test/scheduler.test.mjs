import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { stripVTControlCharacters as plain } from "node:util";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { team } from "../lib/team.mjs";
import { delegation } from "../suite/delegation.ts";
import { capacity, LaunchQueue, dispatch, sessionFor } from "../suite/scheduler.mjs";
import { researchApprovals } from "../suite/research-approvals.mjs";
import { inheritSession, withParent } from "../suite/parent-session.mjs";

test("interactive delegation backgrounds only managed launches and scopes waits to the submitting turn", () => {
  const hooks = {};
  const sourceInfo = {path:join(getAgentDir(),"extensions","ud-team","index.ts")};
  const tools = [
    {name:"subagent",sourceInfo,parameters:{}},
    {name:"renamed_wait",sourceInfo,parameters:{properties:{id:{},all:{},nonBlocking:{}}}},
  ];
  let foreground = false;
  delegation({
    registerFlag:name=>assert.equal(name,"ud-foreground"),
    getFlag:()=>foreground,
    getActiveTools:()=>["subagent"],
    getAllTools:()=>tools,
    on:(name,handler)=>{hooks[name]=handler;},
  });
  const ctx = {mode:"tui"};
  const start = (customType)=>hooks.before_agent_start({
    systemPromptOptions:{selectedTools:["subagent"],sections:{}},
    messageType:customType?"custom":"user",message:{customType},
  },ctx);
  const call = input=>hooks.tool_call({toolName:"subagent",input},ctx);
  const launch = (args,overrides={})=>{
    const call = {type:"toolCall",name:"subagent",arguments:args,...overrides};
    const message = {role:"assistant",stopReason:"toolUse",content:[call]};
    return hooks.message_end({message},ctx)?.message.content[0].arguments;
  };
  const wait = input=>hooks.tool_call({toolName:"renamed_wait",input},ctx);
  const single = {agent:"reviewer",task:"check"};
  start();
  assert.deepEqual(launch(single),{...single,async:true});
  assert.equal(wait({all:true}).block,true);
  assert.equal(wait({id:"one",nonBlocking:true}),undefined);
  assert.equal(hooks.tool_call({toolName:"bg_wait",input:{all:true}},ctx),undefined);
  hooks.agent_settled();
  assert.equal(wait({all:true}),undefined);
  start();
  const chain = {chain:[single,{...single,task:"verify"}],async:false};
  assert.deepEqual(launch(chain),{...chain,async:true});
  assert.equal(chain.async,false);
  assert.equal(single.async,undefined);
  hooks.turn_end({toolResults:[{toolName:"subagent",isError:true,details:{}}]});
  assert.equal(call(single),undefined);
  hooks.turn_end({toolResults:[{toolName:"subagent",details:{mode:"management",asyncId:"one"}}]});
  assert.equal(call(single),undefined);
  hooks.turn_end({toolResults:[{toolName:"subagent",details:{mode:"workflow",asyncId:"one"}}]});
  assert.equal(call({...single,task:"another"}).terminate,true);
  assert.equal(call({action:"status"}).terminate,true);
  assert.equal(call({action:"stop",id:"one"}),undefined);
  start("subagent-notify");
  assert.equal(call(single).terminate,true);
  hooks.message_end({message:{role:"user"}},ctx);
  assert.equal(call(single),undefined);
  assert.equal(call({action:"status"}),undefined);
  assert.equal(call({action:"status",id:"one"}).terminate,true);
  start();
  for (const action of ["stop","status","list","resume"])
    assert.equal(launch({action,id:"one",...single}),undefined);
  assert.equal(launch({...single,async:"invalid"}),undefined);
  assert.equal(launch(single,{argumentsError:"invalid"}),undefined);
  assert.equal(launch(single,{namespace:"external"}),undefined);
  for (const mode of ["print","json","sdk"]) {
    ctx.mode=mode;
    start();
    assert.equal(launch(single),undefined);
  }
  ctx.mode="tui";
  foreground=true;
  start();
  assert.equal(launch({...single,async:false}),undefined);
  foreground=false;
  tools[0].sourceInfo={path:join(getAgentDir(),"extensions","other","index.ts")};
  start();
  assert.equal(launch(single),undefined);
  assert.equal(wait({all:true}),undefined);
});

test("the shipped fleet widget shows 20 agents, folds independently of focus and follows selection", async t => {
  // Inspect the actual adapted class without exposing a test API in the CLI.
  const runtime = new URL("../team-runtime.mjs", import.meta.url).href;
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
  const visible = [], focus = [];
  const fleet = new SubagentFleetStatus(state, id => { inspected = id; },
    {onDock:value => visible.push(value), onFocus:value => focus.push(value)});
  t.after(() => fleet.dispose());
  fleet.setContext({hasUI:true, ui});
  const render = () => widget.render(110).map(plain);
  const down = "\x1b[B", f4 = "\x1bOS";
  assert.equal(render().length,21);
  assert.match(render()[0],/下方向键.*F4 收起/);
  assert.match(render()[20],/20\. 检查任务19.*↓ 34\.4k window · 205\.5k spent$/);
  assert.deepEqual(visible,[true]);
  assert.deepEqual(focus,[]);
  draft = "中文草稿";
  assert.equal(key(down),undefined);
  assert.doesNotMatch(render()[0],/方向键/);
  assert.deepEqual(key(f4),{consume:true});
  assert.equal(render().length,1);
  assert.match(render()[0],/20.*F4 展开/);
  assert.equal(draft,"中文草稿");
  draft = "";
  tui.terminal.rows = 18;
  key(down);
  for (let i=0;i<20;i++) key(down);
  assert.match(render()[0],/13–20\/20.*Esc 返回/);
  assert.match(render().at(-1),/● .*20\. 检查任务19/);
  key("\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inspected,"foreground-active:batch:19");
  assert.deepEqual(key("\x1b中"),{data:"中"});
  assert.deepEqual(focus,[true,false]);
  key(f4);
  activeChildren.clear();
  fleet.refresh();
  assert.equal(widget,undefined);
  assert.equal(key(f4),undefined);
  activeChildren.set(0,{agent:"reviewer",index:0,startedAt:start});
  fleet.refresh();
  assert.equal(render().length,2);
  assert.equal(visible.at(-1),true);
});

test("webresearch respects parent permissions and existing user roles", () => {
  const base={name:"researcher",source:"builtin",systemPrompt:"Research"};
  const user={name:"webresearch",source:"user",tools:["read"]};
  const roles=(active, agents=[base])=>{
    const pi={
      getAllTools:()=>["read","web_open","web_search","bash"].map(name=>({name})),
      getActiveTools:()=>active, getThinkingLevel:()=>"medium",
    };
    const ctx={sessionManager:{getSessionFile:()=>"fixture"}};
    return withParent({pi,config:{}},ctx,{},()=>inheritSession(agents));
  };
  assert.equal(roles(["read"]).length,1);
  const online=roles(["web_open","read","bash"]);
  assert.deepEqual(online[1].tools,["web_open"]);
  assert.equal(online[1].inheritGlobalContext,false);
  assert.equal(online[1].inheritProjectContext,false);
  const custom=roles(["web_open"],[base,user]);
  assert.equal(custom.length,2);
  assert.equal(custom[1],user);
  assert.equal(inheritSession([base]).length,1);
});

test("reloading the managed team in one process picks up upgraded roles",async t=>{
  const root=mkdtempSync(join(tmpdir(),"ud-team-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const loaded=[];
  for (const version of ["1.0.0","1.0.1"]) {
    writeFileSync(join(root,"package.json"),JSON.stringify({version}));
    writeFileSync(join(root,"team-runtime.mjs"),`export default pi=>pi.push("${version}")`);
    let wrapper;
    team(root,root,(file,source)=>{if (file.endsWith("index.ts")) wrapper=source;});
    const entry=await import("data:text/javascript;base64,"+Buffer.from(wrapper).toString("base64"));
    await entry.default(loaded);
  }
  assert.deepEqual(loaded,["1.0.0","1.0.1"]);
});

test("capacity honors real CPU limits and re-samples constrained memory", async t => {
  const { availableParallelism } = await import("node:os");
  const sample = t.mock.method(process,"availableMemory",()=>1);
  assert.equal(capacity(),1);
  sample.mock.mockImplementation(()=>Number.MAX_SAFE_INTEGER);
  assert.equal(capacity(),availableParallelism());
  sample.mock.mockImplementation(()=>0);
  assert.equal(capacity(),1);
});

test("research approvals are single use and bound to the exact launch",async()=>{
  const {signal}=new AbortController();
  const agents=["researcher","evidence-auditor"].map(name=>({name,source:"builtin"}));
  const calls=agents.map(({name},i)=>({key:"task-"+(i+1),params:{agent:name,task:"check "+i}}));
  const observed=[];
  const create=()=>researchApprovals({
    agents,cwd:"project",eligible:true,
    prepare:(_,params)=>params,
    describe:(key,params)=>({key,cwd:"project",...params}),
    approve:async describe=>{
      const p=describe();
      observed.push(p.task);
      if (p.key==="task-2") return {refusal:"blocked"};
      p.task="revised";
      return {task:p.task};
    },
  });
  const batch=create();
  await batch.admit(calls,signal);
  const first=calls[0],second=calls[1];
  assert.deepEqual(await batch.launch(first.key,first.params,"researcher",signal),{task:"revised"});
  assert.deepEqual(await batch.launch(second.key,second.params,"evidence-auditor",signal),{refusal:"blocked"});
  assert.deepEqual(observed,["check 0","check 1"]);
  await batch.launch(first.key,first.params,"researcher",signal);
  assert.equal(observed.length,3);
  const next=create();
  await next.admit(calls,signal);
  await next.launch(first.key,{...first.params,task:"different"},"researcher",signal);
  assert.equal(observed.at(-1),"different");
  const mixed=create();
  await mixed.admit([first,{key:"task-2",params:{agent:"worker",task:"write"}}],signal);
  assert.equal(observed.length,6);
  await assert.rejects(create().admit(calls,AbortSignal.abort()),{name:"AbortError"});
});

test("a running queue grows and shrinks without dropping or preempting work", async () => {
  let slots=1;
  const queue=new LaunchQueue(()=>slots);
  const started=[];
  const take=i=>queue.acquire().then(()=>started.push(i));
  await take(0);
  const one=take(1);
  slots=3;
  await Promise.all([one,take(2)]);
  assert.deepEqual(started,[0,1,2]);
  const next=take(3);
  slots=1;
  queue.release();
  queue.release();
  await Promise.resolve();
  assert.deepEqual(started,[0,1,2]);
  queue.release();
  await next;
  queue.release();
  assert.deepEqual(started,[0,1,2,3]);
  slots=100;
  await Promise.all(Array.from({length:slots},(_,i)=>take(i+4)));
  assert.equal(started.length,104);
  for(let i=0;i<slots;i++) queue.release();
});

test("single calls share slots with workflow children and abort without leaking a slot", async () => {
  const deps={state:{},config:{globalConcurrencyLimit:1}};
  const {queue}=sessionFor(deps);
  const record=[];
  await queue.acquire();
  const call=(id,signal,work=()=>record.push(id))=>dispatch(deps,id,{},signal,work,()=>"duplicate");
  const cancel=new AbortController();
  const aborted=call("a",cancel.signal);
  const pending=call("b",undefined,()=>{ throw Error("child failed"); });
  assert.equal(await call("b"),"duplicate");
  const next=call("c");
  assert.equal(await dispatch(deps,"coordinator",{workflowScript:"plan"},undefined,()=>"ok"),"ok");
  cancel.abort();
  await assert.rejects(aborted,{name:"AbortError"});
  assert.equal(deps.state.subagentInProgress,true);
  assert.deepEqual(record,[]);
  queue.release();
  await assert.rejects(pending,/child failed/);
  await next;
  assert.deepEqual(record,["c"]);
  assert.equal(deps.state.subagentInProgress,false);
  assert.notEqual(sessionFor({state:{},config:{}}).queue,queue);
});
