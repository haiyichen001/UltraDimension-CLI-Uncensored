import test from "node:test";
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {join} from "node:path";
import {totalmem} from "node:os";
import {backend,budget,jobPath} from "../lib/command-memory.mjs";

const GiB = 1024 ** 3;
test("budgets adjust to RAM and reject inverted or malformed limits",()=>{
  assert.deepEqual(budget({},32*GiB),{command:4096,agent:6144,session:12288});
  assert.deepEqual(budget({},4*GiB),{command:1638,agent:1638,session:1638});
  assert.deepEqual(budget({UD_SESSION_MEMORY_MIB:"512"},16*GiB),{command:512,agent:512,session:512});
  for (const value of ["0","-1","32MB"," 48","Infinity","500000000"])
    assert.throws(()=>budget({UD_COMMAND_MEMORY_MIB:value}),/MiB/);
  assert.throws(()=>budget({UD_COMMAND_MEMORY_MIB:"5000",UD_AGENT_MEMORY_MIB:"4000"}),/单条命令/);
  assert.throws(()=>budget({UD_AGENT_MEMORY_MIB:"700",UD_SESSION_MEMORY_MIB:"512"}),/单个代理/);
});

test("default budget follows the container memory limit before host RAM",(t)=>{
  const limited = t.mock.method(process,"constrainedMemory",()=>4*GiB);
  assert.deepEqual(budget({}),budget({},4*GiB));
  limited.mock.mockImplementation(()=>undefined);
  assert.deepEqual(budget({}),budget({},totalmem()));
  limited.mock.mockImplementation(()=>0);
  assert.deepEqual(budget({}),budget({},totalmem()));
});

test("reports capability without promising enforcement on unsupported hosts",()=>{
  assert.equal(backend("win32",{}),"job");
  assert.equal(backend("win32",{UD_COMMAND_MEMORY:"off"}),"off");
  assert.equal(backend("darwin",{}),"unsupported");
  const linux=(available,controllers,help)=>backend("linux",{XDG_RUNTIME_DIR:"runtime"},
    ()=>available,()=>controllers,()=>({status:0,stdout:help}));
  assert.equal(linux(false,"memory","--expand-environment"),"unsupported");
  assert.equal(linux(true,"cpu io","--expand-environment"),"unsupported");
  assert.equal(linux(true,"memory","legacy"),"unsupported");
  assert.equal(linux(true,"cpu memory io","--expand-environment"),"scope");
});

const win={skip:process.platform!=="win32",timeout:25000};
const exe=jobPath(join(import.meta.dirname,"../assets"));
const group=randomUUID(), owner=randomUUID();
const opts={windowsHide:true,timeout:12000,encoding:"utf8"};
test("wrapper preserves exit codes and does not run invalid budgets",win,()=>{
  const argv=[group,owner,process.execPath,"-e","console.log('ok');process.exitCode=7"];
  const denied=spawnSync(exe,["0","0","0",...argv],opts);
  assert.ifError(denied.error);
  assert.equal(denied.status,0x5D000002);
  assert.equal(denied.stdout,"");
  const result=spawnSync(exe,["512","384","256",...argv],opts);
  assert.equal(result.status,7,result.stderr);
  assert.equal(result.stdout.trim(),"ok");
});

test("cancelling the owner releases its whole command tree",win,async t=>{
  // Both fixtures also exit on their own, even if containment is broken.
  const nested = "console.log(process.pid);setTimeout(()=>{},8000)";
  const parent = "require('node:child_process').spawn(process.execPath,"+
    JSON.stringify(["-e",nested])+",{stdio:'inherit',windowsHide:true})";
  const signal = new AbortController();
  const wrapper = spawn(exe,["512","384","256",group,owner,process.execPath,"-e",parent],
    {...opts,signal:signal.signal});
  wrapper.on("error",error=>assert.equal(error.name,"AbortError"));
  t.after(()=>signal.abort());
  const ready = await Promise.race([
    once(wrapper.stdout,"data").then(([chunk])=>Number(chunk.toString().trim())),
    once(wrapper,"exit").then(()=>0)
  ]);
  assert.ok(Number.isInteger(ready) && ready>0);
  assert.ok(process.kill(ready,0));
  signal.abort();
  for(let i=0;i<60;i++) {
    try {process.kill(ready,0);} catch(e) {
      if(e.code==="ESRCH") return;
      throw e;
    }
    await delay(25);
  }
  assert.fail("grandchild survived cancellation");
});

test("aggregate caps reject excess allocations while a sibling stays responsive",win,async t=>{
  const python=process.env.PI_WEB_TEST_PYTHON||"python";
  if (spawnSync(python,["-I","-B","-V"],opts).status!==0) return t.skip("Python not installed");
  // All allocations have a small, finite upper bound even if the adapter regresses.
  const args=(who,n,hold=false)=>["144","110","98",group,who,python,"-I","-B","-u","-c",
    "x=bytearray("+n+"*1024**2);print('ready')"+(hold?";input()":"")];
  const holder=spawn(exe,args(owner,62,true),opts);
  const exit=once(holder,"exit");
  t.after(()=>{if(holder.exitCode===null) holder.kill();});
  const ready=await Promise.race([once(holder.stdout,"data").then(([chunk])=>chunk.toString().trim()),exit]);
  assert.equal(ready,"ready");
  const other=randomUUID();
  for(const [who,n,fits] of [[owner,58,false],[other,42,true],[other,80,false],[other,5,true]]) {
    const r=spawnSync(exe,args(who,n),opts);
    assert.ifError(r.error);
    if(fits) assert.equal(r.status,0,r.stderr);
    else {
      assert.notEqual(r.status,0);
      assert.ok(r.status===0x5D000001||/MemoryError/.test(r.stderr),r.stderr);
    }
  }
  holder.stdin.end("done\n");
  assert.deepEqual(await exit,[0,null]);
});
