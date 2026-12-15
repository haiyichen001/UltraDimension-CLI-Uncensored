import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The upstream bundle resolves its worker and built-in agents relative to its
// own file. Keep the package intact, outside the auto-discovered extensions.
export function team(root,agent,write) {
  const entry=join(root,"node_modules/pi-subagents/bundle/index.js");
  if (!existsSync(entry)) throw Error("Missing pi-subagents");
  const wrapper=`// UltraDimension Pi managed team entry
export default async function team(pi) {
  if (process.env.UD_SUITE==="0" || process.env.PI_SUBAGENT_CHILD==="1" ||
      process.argv.some(x=>/^--(ud-eval|no-tools|tools)(=|$)/.test(x))) return;
  const mod=await import(${JSON.stringify(pathToFileURL(entry).href)});
  await mod.default(pi);
}
`;
  const target="extensions/ud-team/index.ts";
  const path=join(agent,target);
  if(existsSync(path) && !readFileSync(path,"utf8").startsWith("// UltraDimension Pi managed team entry"))
    throw Error("已有非 UD 管理的扩展 "+path);
  write(target,wrapper);
  const config="extensions/subagent/config.json";
  if(!existsSync(join(agent,config))) write(config, JSON.stringify({
    asyncByDefault:false,globalConcurrencyLimit:3,maxSubagentSpawnsPerRun:6,
    toolActivation:"eager",toolDescriptionMode:"compact",scheduledRuns:{enabled:false},
    disabledFeatures:["watchdog","panes","external-machines","workflow-scripts","session-sharing"]
  },null,2)+"\n");
}
