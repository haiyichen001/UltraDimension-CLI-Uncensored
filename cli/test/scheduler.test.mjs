import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { team } from "../lib/team.mjs";
import { AgentTasks } from "../suite/agent-tasks.mjs";
import { delegation } from "../suite/delegation.ts";
import { isIdleNotice, noticeRenderer } from "../suite/notices.mjs";
import { capacity, LaunchQueue, dispatch, sessionFor } from "../suite/scheduler.mjs";
import { researchApprovals } from "../suite/research-approvals.mjs";
import { inheritSession, withParent } from "../suite/parent-session.mjs";

test("review scopes survive neither new user instructions nor replay, refusal, stale ids or role changes",()=>{
  const tasks=new AgentTasks();
  const issued={role:"assistant",content:[{type:"toolCall",name:"subagent",id:"req",arguments:{tasks:[{}]}}]};
  const submitted={role:"toolResult",toolName:"subagent",toolCallId:"req",details:{mode:"workflow",asyncId:"group"}};
  const childRuns=[
    {workflowKey:"task-1",agent:"reviewer",status:"failed",runId:"eligible"},
    {workflowKey:"task-2",agent:"reviewer",status:"completed",runId:"done"},
    {workflowKey:"task-3",agent:"worker",status:"failed",runId:"different"},
    {workflowKey:"task-4",agent:"reviewer",status:"failed",runId:"unavailable"},
    {workflowKey:"task-5",agent:"reviewer",status:"failed",runId:"not-approved"},
  ];
  const receipt={customType:"subagent-notify",content:"task-1=untrusted",details:{runs:[{workflowRunId:"group",status:"failed",childRuns}]}};
  const begin=()=>{
    tasks.restore([]);
    tasks.observe(issued);
    tasks.observe(submitted);
    for(const c of childRuns.slice(0,4)) tasks.reviewLaunched({workflow:"group",key:c.workflowKey,agent:"reviewer"});
  };
  begin();
  assert.deepEqual([...tasks.takeReviews(receipt)],[["eligible","task-1"]]);
  assert.equal(tasks.takeReviews(receipt).size,0);
  begin();
  tasks.observe({role:"user"});
  assert.equal(tasks.takeReviews(receipt).size,0);
  begin();
  tasks.restore([{message:issued},{message:submitted},receipt]);
  assert.equal(tasks.takeReviews(receipt).size,0);
  assert.doesNotMatch(tasks.followUps(),/unavailable|untrusted|task-2=/);
});

test("session replay keeps the latest follow-up over delayed reports and does not reopen finished tasks",()=>{
  const tasks=new AgentTasks();
  const notice=run=>({type:"custom_message",customType:"subagent-notify",details:{runs:[run]}});
  const receipt=notice({workflowRunId:"wf",status:"failed",childRuns:[
    {workflowKey:"task-1",status:"completed",runId:"done"},{workflowKey:"task-2",status:"failed",runId:"old"}]});
  const resume={role:"assistant",content:[{type:"toolCall",id:"c",name:"subagent",arguments:{action:"resume",id:"old"}}]};
  const accepted={role:"toolResult",toolName:"subagent",toolCallId:"c",details:{mode:"single",asyncId:"new"}};
  const log=[receipt,{message:resume},{message:accepted},receipt];
  tasks.restore(log);
  assert.equal(tasks.followUps(),undefined);
  const returned=notice({runId:"new",status:"completed"});
  tasks.observe(returned);
  assert.match(tasks.summary(),/已补齐，待验收，已返回 2 项/);
  tasks.restore([...log,returned,receipt]);
  assert.equal(tasks.followUps(),undefined);
  assert.equal(tasks.summary(),undefined);
  tasks.restore([receipt,{message:resume},{message:{...accepted,isError:true}}]);
  assert.match(tasks.followUps(),/task-2=old/);
});

test("an automatic notice authorizes only the exact reviewer, once, without overrides",()=>{
  const hooks={},bus={};
  let enabled=true;
  const host=join(getAgentDir(),"extensions","ud-team","index.ts");
  delegation({
    registerFlag(){},getFlag:()=>false,getActiveTools:()=>["subagent"],
    getAllTools:()=>[{name:"subagent",parameters:{},sourceInfo:{path:host}}],
    on:(key,cb)=>{hooks[key]=cb;},
    events:{on:(key,cb)=>{bus[key]=cb;},emit:(key,cb)=>{if(key==="ud:child-policy")cb({mayContinue:enabled});}},
  });
  const ctx={mode:"rpc"};
  const start=(id)=>{
    hooks.before_agent_start({messageType:"user",systemPromptOptions:{selectedTools:["subagent"],sections:{}}},ctx);
    for(const message of [{role:"user"},{role:"assistant",content:[
        {type:"toolCall",id:"call",name:"subagent",arguments:{tasks:[{}]}}]},
        {role:"toolResult",toolName:"subagent",toolCallId:"call",details:{mode:"workflow",asyncId:id}}])
      hooks.message_end({message},ctx);
    bus["ud:review-launched"]({workflow:id,key:"task-1",agent:"reviewer"});
    hooks.before_agent_start({messageType:"custom",message:{customType:"subagent-notify",details:{runs:[
      {workflowRunId:id,status:"failed",childRuns:[{workflowKey:"task-1",status:"failed",agent:"reviewer",runId:"child"}]}]}},
      systemPromptOptions:{selectedTools:["subagent"],sections:{}}},ctx);
  };
  const call=(args={})=>hooks.tool_call({toolName:"subagent",input:{action:"resume",id:"child",message:"check",...args}},ctx);
  start("one");
  for (const invalid of [{action:"steer"},{id:"other"},{cwd:"elsewhere"},{model:"different"},{message:""}])
    assert.equal(call(invalid).block,true);
  assert.equal(call(),undefined);
  assert.equal(call().block,true);
  enabled=false;
  start("two");
  assert.equal(call().block,true);
});

test("child notifications and final receipts share one summary per workflow, including replay", () => {
  const hooks = {};
  let covered;
  const renderer = noticeRenderer({on:(name,handler)=>{hooks[name]=handler;}}, id=>id===covered);
  const show = (message,expanded=false) => renderer(message,{expanded,keyText:()=>"ctrl+o"},{fg:(_,s)=>s});
  const child = (id,error) => ({customType:"subagent-incremental-child-notify",
    content:"Workflow child failed: **"+id+"**\nWorkflow run: batch\nError: "+error+"\nStatus: workflow still running"});
  const first = child("task-1","Subagent timed out after 300 seconds");
  const second = child("task-2","Subagent produced no output");
  const a = show(first);
  assert.match(a.render(80)[0],/1 项超时/);
  const b = show(second);
  assert.deepEqual(a.render(80),[]);
  assert.match(b.render(80)[0],/1 项超时 · 1 项失败.*Ctrl\+O/);
  const final = {customType:"subagent-notify",details:{runs:[{status:"failed",workflowRunId:"batch",
    childRuns:Array.from({length:10},(_,i)=>({workflowKey:"task-"+(i+1),status:i<2?"failed":"complete"}))}]}};
  const c = show(final);
  assert.deepEqual(b.render(80),[]);
  assert.match(show(first,true).render(80).join(" "),/Subagent timed out/);
  assert.deepEqual(show(first).render(80),[]);
  assert.equal(c.render(80)[0]," 子代理  1 项超时 · 1 项失败 · 8 项已完成  Ctrl+O 详情");
  hooks.session_tree();
  assert.equal(show(first).render(80)[0]," 子代理  1 项超时  Ctrl+O 详情");
  hooks.session_start();
  covered = "batch";
  const running = show(second);
  assert.deepEqual(running.render(80),[]);
  assert.match(show(second,true).render(80).join(" "),/produced no output/);
  covered = undefined;
  assert.match(running.render(80)[0],/1 项失败/);
});

test("only idle observations are quiet, decisions and unknown notices keep a safe one-line summary", () => {
  const render = noticeRenderer({on() {}});
  const present = (customType,details) => render({customType,details,content:"PRIVATE PAYLOAD\n\nParent action: hidden"},
    {expanded:false,keyText:()=>"ctrl+o"},{fg:(_,s)=>s});
  const idle = {source:"async",event:{type:"needs_attention",reason:"idle",agent:"reviewer"}};
  assert.equal(isIdleNotice(idle),true);
  assert.equal(isIdleNotice({...idle,source:"goal"}),false);
  assert.deepEqual(present("subagent_control_notice",idle).render(80),[]);
  for (const reason of ["supervisor_request","tool_open_threshold","failed_tools","future"]) {
    const data = {...idle,event:{...idle.event,reason}};
    assert.equal(isIdleNotice(data),false);
    const lines = present("subagent_control_notice",data).render(80);
    assert.equal(lines.length,1);
    assert.match(lines[0],/子代理.*Ctrl\+O/);
    assert.doesNotMatch(lines[0],/PRIVATE|needs attention/);
  }
  const question = present("subagent_supervisor_request",{reason:"need_decision"});
  assert.match(question.render(80)[0],/需要答复/);
  question.handleMouse({type:"click",button:"left"});
  assert.match(question.render(80).join(""),/PRIVATE PAYLOAD/);
  assert.doesNotMatch(question.render(80).join(""),/Parent action/);
  assert.match(present("new-event",{}).render(80)[0],/待查看的通知/);
  const warning = render({customType:"subagent_watchdog_warning",
    data:{severity:"blocker",summary:"缺少输入",recommendedAction:"补充样例"}}, {}, {fg:(_,s)=>s});
  assert.match(warning.render(80)[0],/任务受阻/);
  warning.handleMouse({type:"click",button:"left"});
  assert.match(warning.render(80).join(""),/缺少输入.*补充样例/);
});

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
  const system = {role:"system",sections:{existing:"keep"}};
  const messages = [system,{role:"compactionSummary"},{role:"custom"}];
  for (let i=0; i<100; i++) hooks.context_with_system({messages},ctx);
  assert.deepEqual(Object.keys(system.sections),["existing","ud_reporting"]);
  assert.match(system.sections.ud_reporting,/还有子代理在运行时不要宣布全部完成/);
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

test("capacity re-samples parent RSS and never turns a missing memory source into NaN", async t => {
  const { availableParallelism } = await import("node:os");
  const sample = t.mock.method(process,"availableMemory",()=>Number.MAX_SAFE_INTEGER);
  const huge = t.mock.method(process.memoryUsage,"rss",()=>Number.MAX_SAFE_INTEGER);
  assert.equal(capacity(),1);
  huge.mock.mockImplementation(()=>1);
  assert.equal(capacity(),availableParallelism());
  huge.mock.restore();
  // NaN/undefined readings used to compare false against #active and let the
  // whole queue through.
  sample.mock.mockImplementation(()=>NaN);
  assert.equal(capacity(),1);
  sample.mock.mockImplementation(()=>undefined);
  assert.equal(capacity(),1);
  sample.mock.restore();
  t.mock.property(process,"availableMemory",undefined);
  assert.equal(typeof (await import("node:os")).freemem(),"number");
  assert.ok(Number.isInteger(capacity()) && capacity()>=1);
});

test("research approvals are single use and bound to the exact launch",async()=>{
  const {signal}=new AbortController();
  const agents=[{name:"researcher",source:"builtin"},{name:"evidence-auditor",source:"builtin",acceptanceRole:"read-only"}];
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
