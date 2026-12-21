// Local Pi profile. Keep the distribution's private UD_HOME separate.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { team } from "../lib/team.mjs";

const root = resolve(import.meta.dirname,"..");
const agent = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(),".pi/agent"));
const assets = join(root,"assets");
const backups = join(root,"../benchmarks/local/backups","suite-"+randomUUID());
const updates = new Map();
const queue = (name,data)=>updates.set(name,Buffer.from(data));
const prior = join(agent,"extensions/ultradimension/core.ts");
const version = existsSync(prior) && readFileSync(prior,"utf8").match(/export const revision = "([^"]+)"/)?.[1];
team(root,agent,queue,version);
for (const folder of ["ud","extensions/ud-suite","extensions/pi-web"]) {
  const source = join(assets,folder);
  for (const item of readdirSync(source,{recursive:true,withFileTypes:true})) {
    if (!item.isFile()) continue;
    const file=join(item.parentPath,item.name);
    queue(file.slice(assets.length+1),readFileSync(file));
  }
}
for (const [name,data] of updates) {
  const file=join(agent,name);
  if (existsSync(file)) {
    if (readFileSync(file).equals(data)) continue;
    if (!existsSync(join(agent,"ud/components.json")) && name.startsWith("extensions"))
      throw Error("已有同名扩展，请先核对 "+file);
    mkdirSync(dirname(join(backups,name)),{recursive:true});
    copyFileSync(file,join(backups,name));
  }
}
if (existsSync(backups)) console.log("扩展备份",backups);
execFileSync(process.execPath,[join(root,"../pi-ud/install.mjs"),"--extension-only"],
  {stdio:"inherit",env:{...process.env,PI_CODING_AGENT_DIR:agent}});
for (const [name,data] of updates) {
  const file=join(agent,name);
  if (existsSync(file) && readFileSync(file).equals(data)) continue;
  mkdirSync(dirname(file),{recursive:true});
  const tmp=file+"."+randomUUID();
  writeFileSync(tmp,data,{flag:"wx",mode:0o600});
  renameSync(tmp,file);
}
console.log("UD 扩展已更新", agent);
