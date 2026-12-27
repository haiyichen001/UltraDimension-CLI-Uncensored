import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, unlinkSync, utimesSync, writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {archiveName, newer, stable} from "../lib/releases.mjs";
import {distributed, eligible, updateAllowed, devRevision, syncDevCache} from "../lib/auto-update.mjs";
import {app, pkg} from "../lib/profile.mjs";

test("stable release ordering, native archives and update eligibility",()=>{
  assert.ok(newer("3.100.1","3.99.9"));
  for (const v of ["3.2.1-beta","03.2.1","3.2","../../3.2.1","3.2.1+test","3.2.1/"]) assert.ok(!stable(v));
  assert.ok(!newer("1.2.3","1.2.3") && !newer("1.2.3","1.3.0"));
  assert.equal(archiveName("1.2.3","win32","x64"),"ud-1.2.3-win32-x64.zip");
  for (const os of ["darwin","linux"]) for (const arch of ["x64","arm64"])
    assert.equal(archiveName("1.2.3",os,arch),"ud-1.2.3-"+os+"-"+arch+".tar.gz");
  assert.throws(()=>archiveName("1.2.3","linux","ia32"));
  assert.ok(!distributed(app));
  assert.ok(distributed(join("node_modules","@ultradimension","cli")));
  for (const args of [[],["--resume"],["-c"],["--model","example"]]) assert.ok(eligible(args,{}));
  assert.ok(!eligible(["--model","example","--offline"],{}));
  assert.ok(updateAllowed({}));
  for (const env of [{CI:"1"},{UD_AUTO_UPDATE:"0"},{PI_OFFLINE:"1"},{PI_SUBAGENT_CHILD:"1"}]) {
    assert.ok(!eligible([],env));
    assert.ok(!updateAllowed(env));
  }
  for (const a of ["--help","--version","-p","--offline","--mode","doctor","update"])
    assert.ok(!eligible([a],{}));
});

const version = "99.2.0";
const binary = process.platform==="win32" ? "node.exe" : "node";
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),"ud upgrade 中文 "));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const dist=join(dir,"node_modules","@ultradimension","cli");
  const home=join(dir,"profile");
  const root=join(home,"updates",process.platform+"-"+process.arch);
  const archive=join(dir,archiveName(version));
  const requests=join(dir,"requests");
  const env={...process.env,UD_HOME:home,UD_TEST_VERSION:version,PI_OFFLINE:"0",NODE_OPTIONS:"",
    UD_TEST_ARCHIVE:archive,UD_TEST_REQUESTS:requests};
  const modules = readdirSync(join(app,"lib")).map(file=>join("lib",file));
  for (const file of ["package.json","ud.mjs",...modules,"assets/extensions/ultradimension/errors.mjs",
    "assets/extensions/ultradimension/runtime.mjs"]) cpSync(join(app,file),join(dist,file),{recursive:true});
  function run(args=[],scenario="",code=0,extra={}) {
    writeFileSync(requests,"");
    const entry=args ? "ud.mjs" : "lib/update-once.mjs";
    const result=spawnSync(process.execPath,["--import",new URL("./release-transport.mjs",import.meta.url).href,
      join(dist,entry),...args??[]],{cwd:dir,encoding:"utf8",timeout:90000,
      env:{...env,UD_TEST_SCENARIO:scenario,...extra}});
    assert.ifError(result.error);
    assert.equal(result.status,code,result.stderr+result.stdout);
    return result.stdout+result.stderr;
  }
  const calls=()=>readFileSync(requests,"utf8").split("\n").filter(Boolean);
  return {dir,archive,root,home,run,calls};
}

test("update checks do not install, follow arbitrary redirects, downgrade or accept damaged releases",t=>{
  const {run,calls,root,archive}=fixture(t);
  assert.match(run(["update","--check"]),/99\.2\.0/);
  assert.equal(calls().length,1);
  assert.ok(!existsSync(root));
  assert.match(run(["update"],"",0,{UD_TEST_VERSION:"1.0.0"}),/无需更新/);
  assert.equal(calls().length,1);
  writeFileSync(archive+".sha","0".repeat(64));
  for (const [scenario,hint] of [["foreign",/无法确认/],["offline",/无法连接/],["duplicate",/校验清单/],
    ["oversize",/清单过大/],["redirect",/未知/],["truncated",/SHA256/],["api-preview",/正式版/]]) {
    assert.match(run(["update"],scenario,1),hint);
    assert.ok(!calls().some(s=>s.includes("foreign.invalid")));
    assert.deepEqual(readdirSync(root),["last-check"]);
    assert.ok(run(["--version"]).includes(pkg.version));
  }
  const earlier=new Date(Date.now()-6*60000);
  utimesSync(join(root,"last-check"),earlier,earlier);
  run(null,"offline",1);
  assert.equal(calls().length,2);
  run(null);
  assert.deepEqual(calls(),[]);
  writeFileSync(join(root,"update.lock"),String(process.pid));
  assert.match(run(["update"]),/另一个终端/);
  assert.deepEqual(calls(),[]);
  assert.match(run(["update"],"",1,{PI_OFFLINE:"1"}),/离线模式/);
  assert.deepEqual(calls(),[]);
});

test("real archive, failed health check, one-shot update, cached offline dispatch and fallback",t=>{
  const {run,calls,dir,root,home,archive}=fixture(t);
  const source=join(dir,"release");
  mkdirSync(join(source,"package"),{recursive:true});
  copyFileSync(process.execPath,join(source,binary));
  writeFileSync(join(source,"package","package.json"),JSON.stringify({name:pkg.name,version}));
  writeFileSync(join(source,"package","ud.mjs"),[
    'const [command,...rest]=process.argv.slice(2);',
    'if (command==="--version") console.log("UltraDimension "+'+JSON.stringify(version)+');',
    'else if (command==="doctor") process.exitCode=process.env.UD_TEST_SCENARIO==="broken"?1:0;',
    'else { console.log(JSON.stringify(rest)); process.exitCode=7; }'
  ].join("\n"));
  const tar=spawnSync("tar",[process.platform==="win32"?"-acf":"-czf",archiveName(version),"-C","release",binary,"package"],
    {cwd:dir,encoding:"utf8"});
  assert.equal(tar.status,0,tar.stderr);
  writeFileSync(archive+".sha",createHash("sha256").update(readFileSync(archive)).digest("hex"));
  mkdirSync(join(home,"agent"),{recursive:true});
  const auth=join(home,"agent","auth.json");
  writeFileSync(auth,"{}");
  assert.match(run(["update"],"broken",1),/自检失败/);
  assert.deepEqual(readdirSync(root),["last-check"]);
  assert.ok(run(["--version"]).includes(pkg.version));
  unlinkSync(join(root,"last-check"));
  assert.equal(run(null,"api"),"");
  assert.equal(calls().length,4);
  assert.match(calls().at(-1),/assets\/2/);
  assert.equal(run(null),"");
  assert.deepEqual(calls(),[]);
  assert.equal(run(["--version"],"",0,{PI_OFFLINE:"1"}).trim(),"UltraDimension "+version);
  const args=["空 格","--option","a&b"];
  assert.deepEqual(JSON.parse(run(["example",...args],"",7)),args);
  assert.equal(readFileSync(auth,"utf8"),"{}");
  const pointer=join(root,"current.json");
  const previous=JSON.parse(readFileSync(pointer,"utf8"));
  writeFileSync(pointer,JSON.stringify({id:"missing",version:"100.0.0",previous}));
  assert.ok(run(["--version"]).includes(version));
  writeFileSync(pointer,JSON.stringify({id:"../../outside",version}));
  assert.ok(run(["--version"]).includes(pkg.version));
  assert.deepEqual(calls(),[]);
});

test("update validation prepares a copy of the real profile, never the real profile",t=>{
  const {run,dir,home,archive}=fixture(t);
  const source=join(dir,"release");
  mkdirSync(join(source,"package"),{recursive:true});
  copyFileSync(process.execPath,join(source,binary));
  writeFileSync(join(source,"package","package.json"),JSON.stringify({name:pkg.name,version}));
  writeFileSync(join(source,"package","ud.mjs"),[
    'import {existsSync,mkdirSync,writeFileSync} from "node:fs";',
    'import {join} from "node:path";',
    'const [command]=process.argv.slice(2);',
    'const agent=join(process.env.UD_HOME,"agent");',
    'if (command==="--version") console.log("UltraDimension "+'+JSON.stringify(version)+');',
    'else if (command==="doctor"){',
    '  mkdirSync(join(agent,"extensions","ud-team"),{recursive:true});',
    '  mkdirSync(join(agent,"ud"),{recursive:true});',
    '  writeFileSync(join(agent,"extensions","ud-team","index.ts"),"staged "+process.env.UD_HOME);',
    '  writeFileSync(join(agent,"ud","distribution.json"),JSON.stringify({version:'+JSON.stringify(version)+'}));',
    '  if (process.env.UD_TEST_SAW) writeFileSync(process.env.UD_TEST_SAW,JSON.stringify({settings:existsSync(join(agent,"settings.json")),home:process.env.UD_HOME}));',
    '}'
  ].join("\n"));
  const tar=spawnSync("tar",[process.platform==="win32"?"-acf":"-czf",archiveName(version),"-C","release",binary,"package"],
    {cwd:dir,encoding:"utf8"});
  assert.equal(tar.status,0,tar.stderr);
  writeFileSync(archive+".sha",createHash("sha256").update(readFileSync(archive)).digest("hex"));
  const agentDir=join(home,"agent");
  const wrapper=join(agentDir,"extensions","ud-team","index.ts");
  mkdirSync(join(agentDir,"extensions","ud-team"),{recursive:true});
  mkdirSync(join(agentDir,"ud"),{recursive:true});
  writeFileSync(wrapper,"real wrapper");
  writeFileSync(join(agentDir,"settings.json"),JSON.stringify({theme:"ultradimension"}));
  writeFileSync(join(agentDir,"ud","distribution.json"),JSON.stringify({version:"1.0.0"}));
  const saw=join(dir,"saw.json");
  run(["update"],"",0,{UD_TEST_SAW:saw});
  assert.equal(readFileSync(wrapper,"utf8"),"real wrapper");
  assert.equal(JSON.parse(readFileSync(join(agentDir,"ud","distribution.json"),"utf8")).version,"1.0.0");
  const round=JSON.parse(readFileSync(saw,"utf8"));
  assert.equal(round.settings,true);
  assert.notEqual(round.home,home);
});

test("dev cache sync updates the extension copy, backs up replaced files and is idempotent",t=>{
  const dir=mkdtempSync(join(tmpdir(),"ud dev sync "));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const agentDir=join(dir,"agent"), cached=join(dir,"cache"), backup=join(dir,"backup");
  const core=join(agentDir,"extensions","ultradimension","core.ts");
  mkdirSync(join(agentDir,"extensions","ultradimension"),{recursive:true});
  writeFileSync(core,'export const revision = "1.0.0";\nOLD\n');
  const staged=join(cached,"package","assets","extensions","ultradimension","core.ts");
  mkdirSync(join(cached,"package","assets","extensions","ultradimension"),{recursive:true});
  mkdirSync(join(cached,"package","assets","extensions","ud-suite"),{recursive:true});
  mkdirSync(join(cached,"package","assets","extensions","pi-web"),{recursive:true});
  mkdirSync(join(cached,"package","assets","ud"),{recursive:true});
  writeFileSync(staged,'export const revision = "99.2.0";\nNEW\n');
  writeFileSync(join(cached,"package","assets","extensions","ud-suite","index.ts"),"suite\n");
  writeFileSync(join(cached,"package","assets","extensions","pi-web","index.ts"),"web\n");
  writeFileSync(join(cached,"package","assets","ud","data.txt"),"data\n");
  assert.equal(devRevision(agentDir),"1.0.0");
  assert.equal(syncDevCache(cached,agentDir,backup),true);
  assert.equal(devRevision(agentDir),"99.2.0");
  assert.match(readFileSync(core,"utf8"),/NEW/);
  assert.equal(readFileSync(join(agentDir,"extensions","ud-suite","index.ts"),"utf8"),"suite\n");
  assert.equal(readFileSync(join(agentDir,"extensions","pi-web","index.ts"),"utf8"),"web\n");
  assert.equal(readFileSync(join(agentDir,"ud","data.txt"),"utf8"),"data\n");
  assert.match(readFileSync(join(backup,"extensions","ultradimension","core.ts"),"utf8"),/OLD/);
  assert.equal(syncDevCache(cached,agentDir,backup),false);
  assert.equal(devRevision(join(dir,"missing")),undefined);
});
test("applyDevCache never downgrades an unversioned profile below the running launcher",t=>{
  const dir=mkdtempSync(join(tmpdir(),"ud dev cache "));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const home=join(dir,"profile"), agentDir=join(dir,"agent");
  const core=join(agentDir,"extensions","ultradimension","core.ts");
  mkdirSync(join(agentDir,"extensions","ultradimension"),{recursive:true});
  // No distribution stamp and no legacy literal: devRevision is undefined,
  // the state a fresh install-dev sync used to leave behind.
  writeFileSync(core,"export const revision = installedRevision();\nCURRENT\n");
  const id="123e4567-e89b-42d3-a456-426614174000";
  const cache=(version,content)=>{
    const cachedDir=join(home,"updates",process.platform+"-"+process.arch,version+"-"+id);
    mkdirSync(join(cachedDir,"package","assets","extensions","ultradimension"),{recursive:true});
    writeFileSync(join(cachedDir,binary),"");
    writeFileSync(join(cachedDir,"package","ud.mjs"),"// entry\n");
    writeFileSync(join(cachedDir,"package","package.json"),JSON.stringify({name:pkg.name,version}));
    writeFileSync(join(cachedDir,"package","assets","extensions","ultradimension","core.ts"),content);
    writeFileSync(join(home,"updates",process.platform+"-"+process.arch,"current.json"),JSON.stringify({version,id}));
  };
  const script=join(dir,"apply.mjs");
  writeFileSync(script,`import {applyDevCache} from ${JSON.stringify(new URL("../lib/auto-update.mjs",import.meta.url).href)};\nconsole.log(applyDevCache(process.argv[2]) ?? "");\n`);
  const apply=()=>{
    const r=spawnSync(process.execPath,[script,agentDir],{encoding:"utf8",timeout:60000,
      env:{...process.env,UD_HOME:home,NODE_OPTIONS:""}});
    assert.ifError(r.error);
    assert.equal(r.status,0,r.stderr+r.stdout);
    return r.stdout.trim();
  };
  cache("1.0.0","OLD\n");
  assert.equal(apply(),"");
  assert.match(readFileSync(core,"utf8"),/CURRENT/);
  cache(version,"NEW\n");
  assert.equal(apply(),version);
  assert.match(readFileSync(core,"utf8"),/NEW/);
  assert.equal(JSON.parse(readFileSync(join(agentDir,"ud","distribution.json"),"utf8")).version,version);
  // A second launch finds nothing to do.
  assert.equal(apply(),"");
  // Files already match byte for byte but the stamp was lost: the next launch
  // must repair the stamp instead of re-syncing on every start.
  rmSync(join(agentDir,"ud","distribution.json"));
  assert.equal(apply(),version);
  assert.equal(JSON.parse(readFileSync(join(agentDir,"ud","distribution.json"),"utf8")).version,version);
  assert.equal(apply(),"");
});
