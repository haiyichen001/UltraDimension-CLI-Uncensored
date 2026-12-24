import test from "node:test";
import assert from "node:assert/strict";
import { createHash,randomBytes } from "node:crypto";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("portal setup needs a browser grant, pins the provider and leaves other keys alone",async t => {
  const dir = mkdtempSync(join(tmpdir(),"ud-pair-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  process.env.UD_HOME = dir;
  const {pair} = await import("../lib/portal.mjs");
  const {read,save,logout} = await import("../lib/profile.mjs");
  const hash = s => createHash("sha256").update(s,"ascii").digest("hex");
  const code = randomBytes(16).toString("hex");
  const other = {type:"api_key",key:"another"};
  save("auth.json",{other});
  let challenge, attempts=0;
  const open = href => {
    const url = new URL(href);
    assert.equal(url.protocol,"https:");
    assert.ok(!href.includes(code));
    const [tag,proof] = url.hash.slice(1).split(".");
    assert.equal(tag,hash(code));
    challenge=proof;
  };
  const wait = async()=>{};
  await assert.rejects(pair("invalid",{open,wait}));
  await assert.rejects(pair(code,{open,wait,request:async()=>({status:410})}));
  assert.deepEqual(read("auth.json"),{other});
  const key = "sk-ultra-open-"+randomBytes(32).toString("base64url");
  await pair(code,{open,wait,request:async (url,options)=>{
    const {download,verifier} = JSON.parse(options.body);
    assert.equal(options.redirect,"error");
    assert.equal(download,code);
    assert.equal(hash(verifier),challenge);
    if (++attempts===1) return {status:202};
    return Response.json({key,model:"example-model"});
  }});
  assert.equal(read("settings.json").defaultProvider,"ud-portal");
  assert.equal(read("settings.json").defaultModel,"example-model");
  assert.deepEqual(read("auth.json"),{other,"ud-portal":{type:"api_key",key}});
  assert.ok(!JSON.stringify(read("models.json")).includes(key));
  await logout();
  assert.deepEqual(read("auth.json"),{other});
});

test("portal pairing expires inside its budget and releases response bodies",async()=>{
  const {pair,PAIR_ATTEMPTS,PAIR_INTERVAL_MS,PAIR_BUDGET_MS} = await import("../lib/portal.mjs");
  // The polling loop must finish before the overall budget so expiry is
  // reported as "Authorization expired" rather than a raw timeout error.
  assert.ok(PAIR_ATTEMPTS*PAIR_INTERVAL_MS < PAIR_BUDGET_MS);
  const code = randomBytes(16).toString("hex");
  const open = ()=>{};
  const wait = async()=>{};
  const body = {cancel:async()=>{cancelled++;}};
  let cancelled=0, attempts=0, lastSignal;
  await assert.rejects(pair(code,{open,wait,request:async(url,options)=>{
    attempts++; lastSignal=options.signal;
    return {status:202,body};
  }}),/Authorization expired/);
  assert.equal(attempts,PAIR_ATTEMPTS);
  assert.equal(cancelled,attempts);
  assert.ok(lastSignal instanceof AbortSignal);
  cancelled=0;
  await assert.rejects(pair(code,{open,wait,request:async()=>({status:410,body})}),/Download authorization unavailable/);
  assert.equal(cancelled,1);
  const timeout = Object.assign(new Error("The operation was aborted due to timeout"),{name:"TimeoutError"});
  await assert.rejects(pair(code,{open,wait,request:async()=>{throw timeout;}}),/Authorization expired/);
});
