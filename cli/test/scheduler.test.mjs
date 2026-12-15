import test from "node:test";
import assert from "node:assert/strict";
import { capacity, LaunchQueue, dispatch, sessionFor } from "../suite/scheduler.mjs";

test("capacity honors real CPU limits and re-samples constrained memory", async t => {
  const { availableParallelism } = await import("node:os");
  const sample = t.mock.method(process,"availableMemory",()=>1);
  assert.equal(capacity(),1);
  sample.mock.mockImplementation(()=>Number.MAX_SAFE_INTEGER);
  assert.equal(capacity(),availableParallelism());
  sample.mock.mockImplementation(()=>0);
  assert.equal(capacity(),1);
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
