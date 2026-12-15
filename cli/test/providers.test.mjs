import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
const entry=resolve(process.env.UD_TEST_ENTRY||join(import.meta.dirname,"../ud.mjs"));
const node=process.env.UD_TEST_NODE||process.execPath;
function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),"ud-models-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const trace=join(dir,"trace.jsonl");
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SYSTEMROOT|COMSPEC|TEMP|TMP|WINDIR|PATHEXT)$/i.test(key)));
  Object.assign(env,{UD_HOME:dir,HOME:dir,USERPROFILE:dir,PI_OFFLINE:"1",UD_TRACE:trace,
    NODE_OPTIONS:"--import="+new URL("./provider-transport.mjs",import.meta.url).href});
  function run(args,input="",extra={},code=0) {
    writeFileSync(trace,"");
    const r=spawnSync(node,[entry,...args],{cwd:dir,env:{...env,...extra},input,encoding:"utf8",timeout:30000});
    assert.ifError(r.error);
    assert.equal(r.status,code,args.join(" ")+"\n"+r.stderr+"\n"+r.stdout.slice(-500));
    assert.doesNotMatch(r.stderr+r.stdout,/secret-test-/);
    return r.stdout;
  }
  const read=file=>JSON.parse(readFileSync(join(dir,"agent",file),"utf8"));
  const logs=()=>readFileSync(trace,"utf8").split("\n").filter(Boolean).map(s=>JSON.parse(s));
  const rpc=(...args)=>{
    const result=run(["--offline","--mode","rpc","--no-session","--no-mcp","--no-skills","--no-context-files",...args],
      '{"type":"get_state"}\n{"type":"prompt","message":"/ud status"}\n');
    const events=result.trim().split(/\r?\n/).map(s=>JSON.parse(s));
    assert.ok(events.some(e=>e.method==="notify" && e.message.includes("当前模式")),result.slice(-400));
    return events.find(e=>e.command==="get_state").data;
  };
  return {run,read,logs,rpc};
}
const flags=["--offline","--no-session","--no-context-files","--no-skills","--no-mcp","--ud-continue","off","--ud-review","off","-p","说明示例数据"];
const rows=[{id:"vendor/alpha",context_length:131072,max_output_tokens:4096,input_modalities:["text","image"],
  supports_tools:false,reasoning:true,reasoning_efforts:["low","medium","high"]},{id:"plain",supports_tools:true}];
test("discover multiple models, preserve accounts, switch, refresh, logout",t=>{
  const {run,read,logs,rpc}=setup(t);
  const options={UD_ROWS:JSON.stringify(rows)};
  run(["login","--provider","lab","--base-url","https://lab.invalid/v1","--key-stdin"],"secret-test-lab",options);
  assert.equal(read("settings.json").defaultModel,"vendor/alpha");
  assert.equal(read("models.json").providers["lab"].models.length,2);
  const state=rpc();
  assert.deepEqual(state.model.input,["text","image"]);
  assert.equal(state.thinkingLevel,"high");
  assert.equal(state.model.contextWindow,131072);
  run(["login","--provider","desk","--base-url","http://127.0.0.1:8000/v1","--manual","--no-key",
    "--model","offline","--context-window","8192","--max-output","1024","--vision","off","--tools","off"]);
  assert.equal(logs().length,0);
  assert.equal(rpc().thinkingLevel,"off");
  assert.equal(rpc("--model","lab/plain").model.provider,"lab");
  assert.equal(read("settings.json").defaultProvider,"desk");
  run(["use","lab/plain"]);
  assert.equal(rpc().model.id,"plain");
  assert.match(run(["models","--refresh"],"",{UD_ROWS:JSON.stringify([...rows,{id:"next"}])}),/lab\/next/);
  assert.equal(logs()[0].token,"secret-test-lab");
  assert.equal(logs()[0].redirect,"error");
  run(["logout","--provider","desk"]);
  assert.equal(read("auth.json").desk,undefined);
  assert.equal(read("settings.json").defaultModel,"plain");
  assert.equal(read("auth.json").lab.key,"secret-test-lab");
  run(["logout"]);
  assert.equal(read("auth.json").lab,undefined);
  assert.equal(read("settings.json").defaultProvider,undefined);
});
test("reject redirects, pin changes, invalid IDs and failed logins without overwriting",t=>{
  const {run,read,logs}=setup(t);
  const login=["login","--provider","lab","--key-stdin","--base-url"];
  const url="https://lab.invalid/v1",key="secret-test-lab",env={UD_ROWS:JSON.stringify(rows)};
  run([...login,url],key,env);
  const old=read("models.json");
  for(const bad of ["http://remote.invalid/v1","https://other.invalid/v1","https://lab.invalid/v1?token=x"]){
    run([...login,bad],key,env,1);assert.equal(logs().length,0);
  }
  run([...login,url],key,{UD_CATALOG_ERROR:"1"},1);
  run([...login,url],key,{UD_ROWS:'[{"id":"__proto__"}]'},1);
  run(["login","--provider","../lab","--base-url",url,"--key-stdin"],key,env,1);
  assert.deepEqual(read("models.json"),old);
});
for(const [api,host,path,model] of [
  ["chat","chat","/proxy/v1/chat/completions","vendor/alpha"],
  ["responses","resp","/v1/responses","plain"],
  ["anthropic","claude","/v1/messages","claude-one"],
  ["gemini","gem","/v1beta/models/g-one:streamGenerateContent","g-one"],
])test(api+" SDK discovery, authentication and streamed completion",t=>{
  const {run,logs,read}=setup(t);
  const key="secret-test-"+host;
  const args=["login","--provider","lab","--base-url","https://"+host+".invalid"+(api==="chat"?"/proxy/v1":""),
    "--api",api,"--key-stdin","--model",model];
  if(api==="gemini")args.push("--tools","off");
  run(args,key,{UD_ROWS:JSON.stringify(rows)});
  assert.equal(read("models.json").providers.lab.models.length,2);
  assert.equal(logs().length,["gemini","anthropic"].includes(api)?2:1);
  assert.ok(logs().every(r=>r.token===key));
  const answer=run(flags);
  assert.match(answer,/SAMPLE_OK/);
  const [call]=logs();
  assert.equal(call.path,path);assert.equal(call.token,key);
  assert.equal(call.identity,true);
  assert.equal(call.specialties,true);
  assert.equal(call.plainLanguage,true);
  if (api==="chat" || api==="gemini") {
    assert.equal(call.tools,undefined);assert.equal(call.toolConfig,false);
  } else assert.ok(call.tools>0);
  if (api==="chat") assert.equal(call.effort,"high");
});
