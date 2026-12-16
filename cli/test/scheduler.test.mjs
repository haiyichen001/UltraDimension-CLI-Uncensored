import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { team } from "../lib/team.mjs";
import { capacity, LaunchQueue, dispatch, sessionFor } from "../suite/scheduler.mjs";
import { researchApprovals } from "../suite/research-approvals.mjs";
import { inheritSession, withParent } from "../suite/parent-session.mjs";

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
