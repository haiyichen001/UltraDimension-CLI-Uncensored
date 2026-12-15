/** One isolated diagnostic for an official-site query rejected by the original generic name filter.
 * No write access to the frozen run or records. This result cannot replace the original score.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { once } from "node:events";

const root=resolve(import.meta.dirname,".."),lab=join(root,"benchmarks","local","web-v1");
const dir=join(lab,"diagnostic-157");
const path=join(dir,"trace.json");
const read=p=>readFileSync(p,"utf8");
const sha=x=>createHash("sha256").update(x).digest("hex");
const meta=JSON.parse(read(join(lab,"run.json")));
const prompts=read(join(lab,"prompts.json"));
const q=JSON.parse(prompts).find(x=>x.id===157);
const original=read(join(lab,"runtime","web-benchmark","protocol.ts"));
if(!q||sha(prompts)!==meta.questions||sha(original)!==meta.files['web-benchmark/protocol.ts'])
  throw Error("题库或评测脚本指纹不一致");
if(existsSync(path))throw Error("补测结果已经存在");
if(!existsSync(join(lab,"records","200.json")))throw Error("请先完成正式批次");
const variant=original.replace("/xbench|deepsearch",String.raw`/xbench[-_ ]?evals|deepsearch`);
if(variant===original)throw Error("规则未匹配");
mkdirSync(dir,{recursive:true});
const ext=join(dir,"protocol.ts");
writeFileSync(ext,variant);
const apiHome=process.env.UD_PI_HOME;
const extRoot=join(process.env.PI_CODING_AGENT_DIR||join(homedir(),".pi","agent"),"extensions");
const child=spawn(process.execPath,[
  join(apiHome,"dist","bundle","cli.js"),"--mode","json","--no-session","--no-context-files","--no-extensions",
  "--no-skills","--no-prompt-templates","--no-mcp","--tools",meta.tools.join(","),
  "--model",meta.provider+"/"+meta.model,"-e",join(extRoot,"ultradimension","index.ts"),
  "-e",join(extRoot,"pi-web","index.ts"),"-e",ext,"-p",q.prompt,
],{cwd:join(lab,"empty"),windowsHide:true,stdio:["ignore","pipe","pipe"],timeout:meta.secondsPerQuestion*1000});
const exit=once(child,"close");
let stderr="";
child.stderr.setEncoding("utf8").on("data",s=>stderr+=s);
const events=[],turns=[];
const start=Date.now();
for await(const line of createInterface({input:child.stdout,crlfDelay:Infinity})){
 const e=JSON.parse(line);
 if(e.type==="extension_error")throw Error(JSON.stringify(e));
 if(e.type==="tool_execution_start")events.push({call:e.toolCallId,name:e.toolName,args:e.args});
 if(e.type==="tool_execution_end"){
  const t=events.find(t=>t.call===e.toolCallId);
  if(t)Object.assign(t,{output:e.result.content.map(c=>c.text||"").join("\n"),error:e.isError});
 }
 if(e.type==="message_end"&&e.message.role==="assistant"){
   const m=e.message;
   turns.push({stop:m.stopReason,usage:m.usage,text:m.content.filter(c=>c.type==="text").map(c=>c.text).join(""),requests:m.content.filter(c=>c.type==="toolCall").map(c=>({name:c.name,args:c.arguments})),error:m.errorMessage});
 }
}
const [code,signal]=await exit;
const r={id:q.id,diagnostic:true,batch:meta.batch,protocol:sha(variant),ms:Date.now()-start,
  code,signal,stderr,events,turns,status:turns.at(-1)?.stop,final:turns.at(-1)?.text||""};
writeFileSync(path,JSON.stringify(r,null,2),{flag:"wx",mode:0o600});
console.log(r.status,events.map(e=>[e.name,e.error]),r.final.slice(-180),stderr);
