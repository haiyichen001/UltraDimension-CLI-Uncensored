import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync,renameSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import { observedWindow, reportedWindow, rememberWindow } from "../../pi-ud/runtime.mjs";
const entry=resolve(process.env.UD_TEST_ENTRY||join(import.meta.dirname,"../ud.mjs"));
const node=process.env.UD_TEST_NODE||process.execPath;
function setup(t, launcher=entry) {
  const dir=mkdtempSync(join(tmpdir(),"ud-models-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const trace=join(dir,"trace.jsonl");
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SYSTEMROOT|COMSPEC|TEMP|TMP|WINDIR|PATHEXT)$/i.test(key)));
  Object.assign(env,{UD_HOME:dir,HOME:dir,USERPROFILE:dir,PI_OFFLINE:"1",UD_TRACE:trace,
    NODE_OPTIONS:"--import="+new URL("./provider-transport.mjs",import.meta.url).href});
  function run(args,input="",extra={},code=0) {
    writeFileSync(trace,"");
    const r=spawnSync(node,[launcher,...args],{cwd:dir,env:{...env,...extra},input,encoding:"utf8",timeout:90000});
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
  return {run,read,logs,rpc,agent:join(dir,"agent")};
}
test("doctor reports memory policy once in both local Pi and packaged launchers",t=>{
  for (const launcher of [entry,join(import.meta.dirname,"../../pi-ud/refresh.mjs")]) {
    const {run,agent}=setup(t,launcher);
    const output=run(["doctor"],"",{UD_COMMAND_MEMORY:"off",PI_CODING_AGENT_DIR:agent});
    assert.equal(output.match(/命令内存限制已手动关闭/g)?.length,1,launcher);
  }
});
const flags=["--offline","--no-session","--no-context-files","--no-skills","--no-mcp","--ud-continue","off","--ud-review","off","-p","说明示例数据"];
const manual=["login","--provider","lab","--base-url","https://lab.invalid/v1","--model","sample","--manual","--tools","off","--key-stdin"];
test("print returns only the answer while JSON retains the provider transcript",t=>{
  const {run}=setup(t);
  run(manual,"fixture");
  const extra={UD_TEST_REPLY:"<think>TAGGED_MARKER</think>\n\n正文中的 `<think>` 是示例。"};
  assert.equal(run(flags,"",extra).trim(),"正文中的 `<think>` 是示例。");
  const events=run(["--mode","json",...flags],"",extra).trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const answer=events.findLast(e=>e.type==="message_end" && e.message.role==="assistant").message;
  assert.equal(answer.content.find(c=>c.type==="text").text,extra.UD_TEST_REPLY);
});
test("legacy state migrates once, preserving disabled tools, budgets and logout",t=>{
  const {run,read,logs,agent}=setup(t);
  run(manual,"fixture");
  const state=read("ud/providers/lab.json");
  state.context=state.contexts.sample;
  delete state.contexts;
  writeFileSync(join(agent,"ud/providers/lab.json"),JSON.stringify(state));
  renameSync(join(agent,"ud/providers/lab.json"),join(agent,"ud/cloud.json"));
  assert.match(run(["doctor"]),/默认服务 已配置/);
  assert.match(run(["models"]),/工具 关/);
  assert.equal(read("ud/providers/lab.json").contexts.sample.key,"lab/sample");
  assert.equal(readdirSync(join(agent,"ud")).filter(x=>x.startsWith("cloud.json.")).length,1);
  run(flags);
  assert.equal(logs()[0].tools,undefined);
  run(["models","--refresh"],"",{UD_ROWS:JSON.stringify([{id:"sample"}])});
  run(manual,"fixture");
  run(["logout","--provider","lab"]);
  assert.equal(read("auth.json").lab,undefined);
  assert.doesNotMatch(run(["models"]),/lab\/sample/);
});
test("legacy profile conflicts do not overwrite either account or send requests",t=>{
  const {run,read,logs,agent}=setup(t);
  run(manual,"fixture");
  const previous=read("ud/providers/lab.json");
  const old={...previous,baseUrl:"https://other.invalid/v1"};
  writeFileSync(join(agent,"ud/cloud.json"),JSON.stringify(old));
  run(["models","--refresh"],"",{},1);
  assert.deepEqual(logs(),[]);
  assert.deepEqual(read("ud/providers/lab.json"),previous);
  assert.deepEqual(read("ud/cloud.json"),old);
});
test("explicit limits equal to current server values remain pinned after refresh",t=>{
  const {run,read}=setup(t);
  const limits=n=>({UD_ROWS:JSON.stringify([{id:"sample",context_window:n,max_output_tokens:n/8}])});
  const login=manual.filter(a=>a!=="--manual");
  run(login,"fixture",limits(32768));
  run([...login,"--context-window","32768","--max-output","4096"],"fixture",limits(32768));
  for(const n of [65536,65536,16384,65536]){
    run(["models","--refresh"],"",limits(n));
    const m=read("models.json").providers.lab.models[0];
    assert.equal(m.contextWindow,Math.min(n,32768));
    assert.equal(m.maxTokens,Math.min(n/8,4096));
  }
});
test("runtime context limits follow the deployment, model, user settings and fresh server metadata", t=>{
  const {run, read, agent}=setup(t);
  const login=manual.filter(a=>a!=="--manual");
  const catalog=n=>({UD_ROWS:JSON.stringify([{id:"sample", context_window:n, max_output_tokens:9000}])});
  run([...login,"--context-window","72000"],"fixture",catalog(85000));
  const model=()=>read("models.json").providers.lab.models[0];
  const config=read("models.json").providers.lab;
  const identity={...model(),provider:"lab",api:config.api,baseUrl:config.baseUrl};
  assert.equal(reportedWindow("input contains 8192 tokens"),undefined);
  assert.equal(reportedWindow("maximum context length is 31,000 tokens"),31000);
  assert.equal(rememberWindow(agent,identity,"maximum context length is 75000 tokens"),undefined);
  assert.equal(rememberWindow(agent,identity,"maximum context length is 31000 tokens"),31000);
  for(const other of [{provider:"another"},{api:"another"},{id:"changed"},{baseUrl:"changed"},{contextWindow:50000}])
    assert.equal(observedWindow(agent,{...identity,...other}),undefined);
  assert.equal(observedWindow(agent,identity,0,Date.now()+86400000),undefined);
  const launch=()=>run(["--offline","--no-session","--no-tools","--mode","rpc"],'{"type":"get_state"}\n');
  launch();
  assert.equal(model().contextWindow,31000);
  assert.equal(model().maxTokens,7750);
  assert.equal(read("ud/providers/lab.json").contexts.sample.customWindow,72000);
  assert.equal(rememberWindow(agent,{...identity,...model()},"maximum context length is 21000 tokens"),21000);
  assert.match(run(["doctor"]),/上下文 21000 tokens/);
  assert.equal(model().maxTokens,5250);
  const file=join(agent,"ud/limits",readdirSync(join(agent,"ud/limits"))[0]);
  const record=JSON.parse(readFileSync(file,"utf8"));
  assert.deepEqual(Object.keys(record).sort(),["configured","observedAt","tokens"]);
  writeFileSync(file,JSON.stringify({...record,observedAt:Date.now()-86400000}));
  assert.match(run(["doctor"]),/上下文 72000 tokens/);
  assert.equal(model().maxTokens,9000);
  rememberWindow(agent,identity,"maximum context length is 41000 tokens");
  assert.match(run(["doctor"]),/上下文 41000 tokens/);
  run(["models","--refresh"],"",catalog(67000));
  launch();
  assert.equal(model().contextWindow,67000);
  assert.equal(model().maxTokens,9000);
});
test("only explicit capacity failures from persistent model sessions adjust future launches",t=>{
  const {run,read}=setup(t);
  run([...manual,"--context-window","57000"],"fixture");
  const overflow={UD_TEST_OVERFLOW:"This model's maximum context length is 27000 tokens."};
  const persistent=flags.filter(a=>a!=="--no-session");
  run(flags,"",overflow,1);
  run(persistent,"",{...overflow,UD_DIAGNOSTICS:"0"},1);
  assert.match(run(["doctor"]),/上下文 57000 tokens/);
  run(persistent,"",overflow,1);
  assert.match(run(["doctor"]),/上下文 27000 tokens/);
  assert.equal(read("ud/providers/lab.json").contexts.sample.customWindow,57000);
});
test("an unknown window returns to Pi defaults when the observation expires, even after switching providers",t=>{
  const {run,read,rpc,agent}=setup(t);
  run(manual,"fixture");
  const {model}=rpc();
  assert.equal(read("models.json").providers.lab.models[0].contextWindow,undefined);
  const capacity=Math.floor(model.contextWindow/2);
  assert.equal(rememberWindow(agent,model,"maximum context length is "+capacity+" tokens"),capacity);
  run(manual.map(arg=>arg==="lab"?"alternate":arg),"fixture");
  assert.equal(rpc("--model","lab/sample").model.contextWindow,capacity);
  assert.equal(read("models.json").providers.alternate.models[0].contextWindow,undefined);
  const file=join(agent,"ud/limits",readdirSync(join(agent,"ud/limits"))[0]);
  const before=JSON.parse(readFileSync(file,"utf8"));
  writeFileSync(file,JSON.stringify({...before,observedAt:Date.now()-86400000}));
  assert.equal(rpc("--model","lab/sample").model.contextWindow,model.contextWindow);
  assert.equal(read("models.json").providers.lab.models[0].contextWindow,undefined);
  assert.equal(read("settings.json").compaction.modelOverrides["lab/sample"],undefined);
});
test("disabled tools never trigger a request to execute a local step",t=>{
  const {run,logs}=setup(t);
  run(manual,"fixture");
  run(["--offline","--no-session","--no-context-files","--no-skills","--no-mcp","-p","请读取 sample.txt"],
    "",{UD_TEST_REPLY:"我会读取 sample.txt。"});
  assert.equal(logs().length,1);
  assert.equal(logs()[0].tools,undefined);
});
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
