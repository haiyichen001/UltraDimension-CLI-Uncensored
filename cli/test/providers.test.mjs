import test from "node:test";
import {randomBytes} from "node:crypto";
import {cloud,ultra} from "../lib/login.mjs";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,renameSync,readdirSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import { observedWindow, reportedWindow, rememberWindow } from "../../pi-ud/runtime.mjs";
import { probeTools } from "../lib/catalog.mjs";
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
    return extra.UD_TEST_LOGIN ? r.stderr+r.stdout : r.stdout;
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

const ultraKey = () => "sk-ultra-open-" + randomBytes(32).toString("base64url");
const cloudKey = () => "sk-" + randomBytes(24).toString("hex");
const dev = join(import.meta.dirname,"../../pi-ud/refresh.mjs");

function wizard(t,launcher=entry) {
  const {agent,read,run,logs}=setup(t,launcher);
  function start(answers,key="",args=[],extra={},code=0) {
    const output = run(args,answers===null?key+"\n":"",{
      PI_CODING_AGENT_DIR:agent,PI_OFFLINE:"0",UD_AUTO_UPDATE:"0",
      NODE_OPTIONS:"--import="+new URL("./login-transport.mjs",import.meta.url).href,
      UD_TEST_LOGIN:JSON.stringify(answers),UD_TEST_KEY:key,...extra,
    },code);
    if (key) assert.ok(!output.includes(key),"key was echoed");
    return output;
  }
  return {start,agent,read,logs};
}

for (const launcher of [entry,dev]) test("first login from "+(launcher===dev?"Pi":"UD")+" accepts one key and continues",t=>{
  const {start,read,logs,agent}=wizard(t,launcher);
  const key=ultraKey();
  const output=start([key],key);
  assert.match(output,/还没有登录/);
  assert.match(output,/超维方程/);
  assert.match(output,/云梦智联/);
  assert.doesNotMatch(output,/协议 |服务地址|英文名/);
  if (launcher===entry) assert.match(output,/ENTERED_EDITOR/);
  assert.deepEqual(logs(),[{url:new URL("/v1/models",ultra.console).href,redirect:"error",expectedKey:true}]);
  assert.equal(read("settings.json").defaultProvider,ultra.id);
  assert.equal(read("settings.json").defaultModel,"code");
  assert.ok(read("auth.json")[ultra.id].key===key);
  for(const file of ["settings.json","models.json","ud/providers/"+ultra.id+".json"])
    assert.ok(!JSON.stringify(read(file)).includes(key));
  assert.doesNotMatch(start([]),/还没有登录/);
  assert.equal(logs().length,0);
  writeFileSync(join(agent,"auth.json"),"{}");
  assert.match(start([key],key,["--resume"]),/还没有登录/);
  start([],"",["logout"]);
  const next=cloudKey();
  assert.match(start([next],next),/已连接 云梦智联/);
  assert.equal(read("settings.json").defaultProvider,cloud.id);
  assert.deepEqual(logs(),[{url:new URL("/v1/models",cloud.console).href,redirect:"error",expectedKey:true}]);
});

test("login keeps portal credentials and does not probe a second host after failure",t=>{
  const {start,read,logs,agent}=wizard(t);
  const saved=ultraKey();
  start([saved],saved,["login"]);
  const prior=read("auth.json");
  const settings=read("settings.json");
  const state=read("ud/providers/"+ultra.id+".json");
  const models=read("models.json");
  const portal="ud-portal";
  writeFileSync(join(agent,"settings.json"),JSON.stringify({...settings,defaultProvider:portal}));
  writeFileSync(join(agent,"ud/providers/"+portal+".json"),JSON.stringify({...state,portal:true}));
  models.providers[portal]=models.providers[ultra.id];
  writeFileSync(join(agent,"models.json"),JSON.stringify(models));
  writeFileSync(join(agent,"auth.json"),JSON.stringify({...prior,[portal]:prior[ultra.id]}));
  assert.doesNotMatch(start([]),/还没有登录/);
  assert.deepEqual(logs(),[]);
  const key=cloudKey();
  const output=start([key,"\x03"],key,["login"],{UD_TEST_REJECT:"401"},1);
  assert.match(output,/HTTP 401/);
  assert.match(output,/已取消登录/);
  assert.equal(logs().length,1);
  assert.equal(read("settings.json").defaultProvider,portal);
  assert.ok(read("auth.json")[portal].key===saved);
  assert.equal(read("auth.json")[cloud.id],undefined);
  const replacement=cloudKey();
  assert.match(start([key,replacement],replacement,["login"],{UD_TEST_REJECT:"403"}),/已连接 云梦智联/);
  assert.deepEqual(logs().map(row=>row.expectedKey),[false,true]);
  assert.ok(read("auth.json")[portal].key===saved);
});

test("first login protects keys on network failure, unsafe arguments and changed model destinations",t=>{
  const {start,read,logs,agent}=wizard(t);
  const key=ultraKey();
  assert.match(start([],key,["login",key],{},1),/不要把密钥写进命令/);
  assert.deepEqual(logs(),[]);
  assert.match(start([key],key,[],{UD_TEST_REJECT:"timeout"},1),/连接超维方程超时/);
  assert.equal(logs().length,1);
  assert.match(start([key],key),/还没有登录/);
  const models=read("models.json");
  models.providers[ultra.id].models[0].baseUrl="https://custom.invalid/v1";
  writeFileSync(join(agent,"models.json"),JSON.stringify(models));
  const next=ultraKey();
  assert.match(start([next],next,["login"],{},1),/尚未发送/);
  assert.deepEqual(logs(),[]);
  assert.ok(read("auth.json")[ultra.id].key===key);
});

test("ambiguous keys need an explicit destination and stdin is never sent on a guess",t=>{
  const {start,logs}=wizard(t);
  const key=randomBytes(30).toString("hex");
  assert.match(start([key,"2"],key,["login"]),/尚未发送/);
  assert.deepEqual(logs(),[{url:new URL("/v1/models",cloud.console).href,redirect:"error",expectedKey:true}]);
  assert.match(start(null,cloudKey(),["login","--key-stdin"],{},1),/--provider ud-clouddream/);
  assert.equal(logs().length,0);
  start(null,key,["login","--key-stdin","--provider",cloud.id]);
  assert.ok(logs()[0].expectedKey);
  start(null,ultraKey(),["login","--key-stdin"]);
  assert.equal(logs()[0].url,new URL("/v1/models",ultra.console).href);
  start(null,ultraKey(),["login","--key-stdin","--base-url","https://custom.invalid/v1"],{},1);
  assert.equal(logs().length,0);
});

test("other providers use built-in endpoints or custom settings",t=>{
  const {start,read,logs}=wizard(t);
  const key=randomBytes(24).toString("base64url");
  for (const [n,id] of ["openai","anthropic","google","deepseek"].entries()) {
    start(["3",String(n+1),key],key,["login"]);
    assert.equal(read("settings.json").defaultProvider,"ud-"+id);
    assert.equal(logs().length,1);
    assert.ok(logs()[0].expectedKey);
  }
  start(["3","5","lab","","https://custom.invalid/v1",key],key,["login"]);
  assert.equal(read("settings.json").defaultProvider,"lab");
  assert.equal(logs()[0].url,"https://custom.invalid/v1/models");
});

test("cancellation stops launch and native auth, automation and offline commands skip the wizard",t=>{
  const {start,logs}=wizard(t);
  for(const exit of [null,"\x03"]) {
    const output=start([exit],"",[],{},1);
    assert.match(output,/取消登录/);
    assert.doesNotMatch(output,/ENTERED_EDITOR/);
    assert.deepEqual(logs(),[]);
  }
  for(const args of [["--offline"],["--mode","rpc"],["-p","fixture"],["--list-models"],["--help"],["doctor"]])
    assert.doesNotMatch(start([],"",args),/还没有登录/);
  assert.doesNotMatch(start([],"",[],{OPENAI_API_KEY:"fixture"}),/还没有登录/);
  assert.doesNotMatch(start(null),/还没有登录/);
});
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
test("catalog discovery gives every page its own timeout signal",async()=>{
  const { discover, protocol } = await import("../lib/catalog.mjs");
  const original = globalThis.fetch;
  const signals = [];
  const pages = [
    {data:[{id:"a"}], has_more:true, last_id:"a"},
    {data:[{id:"b"}], has_more:false},
  ];
  globalThis.fetch = async (url, options) => {
    signals.push({url:String(url), signal:options.signal});
    return new Response(JSON.stringify(pages[signals.length-1]), {status:200, headers:{"content-type":"application/json"}});
  };
  try {
    const rows = await discover("https://example.invalid", protocol("anthropic"), "sk-test", 5000);
    assert.deepEqual(rows.map(r=>r.id), ["a","b"]);
  } finally { globalThis.fetch = original; }
  assert.equal(signals.length, 2);
  assert.match(signals[1].url, /after_id=a/);
  assert.ok(signals.every(s => s.signal instanceof AbortSignal));
  assert.notEqual(signals[0].signal, signals[1].signal, "each page request needs a fresh timeout");
});
test("explicit output budgets above a quarter of the window are rejected instead of clamped",t=>{
  const {run,read,logs,agent}=setup(t);
  const limits=(n,out=n/8)=>({UD_ROWS:JSON.stringify([{id:"sample",context_window:n,max_output_tokens:out}])});
  const login=manual.filter(a=>a!=="--manual");
  const text=(args,extra)=>run(args,"fixture",{...extra,UD_TEST_LOGIN:1},1);
  const rejected=text([...login,"--context-window","100000","--max-output","40000"],limits(100000));
  assert.match(rejected,/--max-output 不能超过 --context-window 的四分之一（最多 25000）/);
  assert.deepEqual(logs(),[],"rejected before contacting the server");
  const catalog=text([...login,"--max-output","40000"],limits(100000));
  assert.match(catalog,/--max-output 不能超过上下文窗口的四分之一（当前窗口 100000，最多 25000）/);
  assert.equal(existsSync(join(agent,"settings.json")),false);
  assert.equal(existsSync(join(agent,"auth.json")),false);
  // Within the quarter: kept as given (the server allows more than the quarter).
  run([...login,"--context-window","100000","--max-output","25000"],"fixture",limits(100000,50000));
  const m=read("models.json").providers.lab.models[0];
  assert.equal(m.maxTokens,25000);
  assert.equal(read("ud/providers/lab.json").contexts.sample.customOutput,25000);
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
  // Doctor is read-only: it reports the observed window without writing
  // limits back. The next launch applies them to the profile.
  assert.equal(model().maxTokens,7750);
  launch();
  assert.equal(model().maxTokens,5250);
  const file=join(agent,"ud/limits",readdirSync(join(agent,"ud/limits"))[0]);
  const record=JSON.parse(readFileSync(file,"utf8"));
  assert.deepEqual(Object.keys(record).sort(),["configured","observedAt","tokens"]);
  writeFileSync(file,JSON.stringify({...record,observedAt:Date.now()-86400000}));
  assert.match(run(["doctor"]),/上下文 72000 tokens/);
  assert.equal(model().maxTokens,5250);
  launch();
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
test("a drifted non-default provider does not block the session or the signed-in check",t=>{
  const {run,read,agent}=setup(t);
  run(manual,"fixture");
  run(manual.map(a=>a==="lab"?"other":a),"fixture");
  assert.equal(read("settings.json").defaultProvider,"other");
  // Drift the non-default provider's endpoint so its pin no longer matches.
  const state=read("ud/providers/lab.json");
  writeFileSync(join(agent,"ud/providers/lab.json"),JSON.stringify({...state,baseUrl:"https://drifted.invalid/v1"}));
  // The limits directory makes syncLaunch walk every provider, as it does
  // once a window has been learned.
  mkdirSync(join(agent,"ud","limits"),{recursive:true});
  assert.match(run(flags),/SAMPLE_OK/);
  assert.match(run(["doctor"]),/默认服务 已配置/);
  // Selecting the drifted provider still surfaces the mismatch.
  assert.match(run(["use","lab/sample"]),/新会话默认模型 lab\/sample/);
  assert.match(run(flags,"",{UD_TEST_LOGIN:1},1),/服务地址或协议与登录记录不符/);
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
  assert.equal(logs().length,(["gemini","anthropic"].includes(api)?2:1)+(api==="gemini"?0:1));
  assert.ok(logs().every(r=>r.token===key));
  const answer=run(flags);
  assert.match(answer,/SAMPLE_OK/);
  const [call]=logs();
  assert.equal(call.path,path);assert.equal(call.token,key);
  assert.equal(call.identity,true);
  assert.equal(call.specialties,true);
  assert.equal(call.plainLanguage,true);
  if (api==="gemini") {
    assert.equal(call.tools,undefined);assert.equal(call.toolConfig,false);
  } else assert.ok(call.tools>0);
  // chat 模型清单标记 supports_tools:false, but the login probe returned a
  // real ping call, so the probe result overrides the metadata and the
  // answer request carries tools. Gemini passes --tools off, which skips
  // the probe and keeps tools absent.
  if (api==="chat") assert.equal(call.effort,"high");
});

test("probeTools requires a structured ping call on all four protocols", async t=>{
  const original=globalThis.fetch;
  t.after(()=>globalThis.fetch=original);
  const seen=[];
  globalThis.fetch=async(url,init)=>{
    seen.push({url:String(url),init});
    const path=new URL(url).pathname;
    if (path.endsWith("/chat/completions"))
      return Response.json({choices:[{message:{tool_calls:[{type:"function",function:{name:"ping",arguments:"{}"}}]},finish_reason:"tool_calls"}]});
    if (path.endsWith("/responses"))
      return Response.json({output:[{type:"function_call",name:"ping",arguments:"{}"}]});
    if (path.endsWith("/messages"))
      return Response.json({content:[{type:"tool_use",name:"ping",input:{}}],stop_reason:"tool_use"});
    return Response.json({candidates:[{content:{parts:[{functionCall:{name:"ping",args:{}}}]}}]});
  };
  for (const [base,api] of [["https://p.invalid/v1","openai-completions"],["https://p.invalid/v1","openai-responses"],
      ["https://p.invalid","anthropic-messages"],["https://p.invalid/v1beta","google-generative-ai"]]) {
    const result=await probeTools(base,api,"probe-key","some-model");
    assert.equal(result.ok,true,api);
    assert.equal(result.reason,"tool-call",api);
  }
  const anthropicSeen=seen.find(s=>s.url.endsWith("/v1/messages"));
  assert.equal(new Headers(anthropicSeen.init.headers).get("x-api-key"),"probe-key");
  const geminiSeen=seen.find(s=>s.url.includes(":generateContent"));
  assert.equal(new Headers(geminiSeen.init.headers).get("x-goog-api-key"),"probe-key");
  assert.match(geminiSeen.url,/\/models\/some-model:generateContent$/);
  globalThis.fetch=async()=>Response.json({choices:[{message:{content:"tool call ping with "},finish_reason:"stop"}]});
  const mimic=await probeTools("https://p.invalid/v1","openai-completions","k","m");
  assert.equal(mimic.ok,false); assert.equal(mimic.reason,"no-tool-call");
  globalThis.fetch=async()=>Response.json(
    {error:{message:"Current group default has no available channels for model m"}},{status:503});
  const noChannel=await probeTools("https://p.invalid/v1","openai-completions","k","m");
  assert.equal(noChannel.ok,false); assert.equal(noChannel.status,503);
  globalThis.fetch=async()=>new Response(null,{status:500});
  const inconclusive=await probeTools("https://p.invalid/v1","openai-completions","k","m");
  assert.equal(inconclusive.ok,null); assert.equal(inconclusive.status,500);
  globalThis.fetch=async()=>{ throw new DOMException("timeout","TimeoutError"); };
  assert.equal((await probeTools("https://p.invalid/v1","openai-completions","k","m")).ok,null);
});

for (const [outcome,wantTools,wantProbe,reason] of [
  ["pass",true,"通过","tool-call"],
  ["text",false,"未通过","no-tool-call"],
  ["no-channel",false,"未通过","http-error"],
  ["http500",true,"未确认","inconclusive"],
]) test("custom gateway login probe outcome "+outcome,t=>{
  const {run,read}=setup(t);
  const env={UD_ROWS:JSON.stringify([{id:"grok-x",supports_tools:true}]),UD_PROBE_RESULT:outcome};
  const out=run(["login","--provider","lab","--base-url","https://lab.invalid/v1","--key-stdin","--model","grok-x"],"fixture",env);
  assert.match(out,/工具探针/);
  const state=read("ud/providers/lab.json");
  assert.equal(state.tools["grok-x"],wantTools);
  assert.equal(state.probes["grok-x"].ok,outcome==="pass"?true:outcome==="http500"?null:false);
  assert.equal(state.probes["grok-x"].reason,reason);
  assert.ok(!JSON.stringify(state).includes("fixture"));
  const listing=run(["models"]);
  assert.match(listing,new RegExp("工具 "+(wantTools?"开":"关")));
  assert.match(listing,new RegExp("探针 "+wantProbe));
});

test("models refresh --probe-tools re-probes the default model",t=>{
  const {run,read}=setup(t);
  const rows=JSON.stringify([{id:"grok-x",supports_tools:true}]);
  run(["login","--provider","lab","--base-url","https://lab.invalid/v1","--key-stdin","--model","grok-x"],"fixture",
    {UD_ROWS:rows,UD_PROBE_RESULT:"text"});
  assert.equal(read("ud/providers/lab.json").tools["grok-x"],false);
  run(["models","--refresh","--probe-tools"],"",{UD_ROWS:rows,UD_PROBE_RESULT:"pass"});
  assert.equal(read("ud/providers/lab.json").tools["grok-x"],true);
  assert.match(run(["models"]),/工具 开.*探针 通过/);
});

test("explicit --tools on skips the login probe and wins over its outcome",t=>{
  const {run,read,logs}=setup(t);
  run(["login","--provider","lab","--base-url","https://lab.invalid/v1","--key-stdin","--model","grok-x","--tools","on"],"fixture",
    {UD_ROWS:JSON.stringify([{id:"grok-x",supports_tools:true}]),UD_PROBE_RESULT:"text"});
  assert.equal(logs().length,1);
  const state=read("ud/providers/lab.json");
  assert.equal(state.tools["grok-x"],true);
  assert.equal(state.probes,undefined);
});
