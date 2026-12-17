import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Keep Pi's own SDK and typebox singletons. Compile selected upstream modules
// outside node_modules, where Node's native TS loader would refuse them.
export async function buildSuite(root, output) {
  const dep = (...parts) => join(root, "node_modules", ...parts);
  const put = (source, target) => {
    const dest = join(output,target);
    mkdirSync(dirname(dest), {recursive:true});
    copyFileSync(source,dest);
  };
  const names = ["pi-hermes-memory","pi-braid","pi-autoresearch","pi-tasks","pi-deep-research","pi-subagents"];
  const versions = {};
  for (const name of names) {
    const manifest = JSON.parse(readFileSync(dep(name,"package.json"),"utf8"));
    versions[name] = manifest.version;
    put(dep(name,"LICENSE"),"ud/licenses/"+name+".txt");
  }
  writeFileSync(join(output,"ud/components.json"),JSON.stringify(versions,null,2)+"\n");
  for (const path of ["autoresearch-create/SKILL.md","autoresearch-finalize/SKILL.md","autoresearch-finalize/finalize.sh"])
    put(dep("pi-autoresearch","skills",path),"ud/lab-skills/"+path);
  put(join(root,"suite/research.md"),"ud/research/SKILL.md");
  put(join(root,"suite/re.md"),"ud/file-compatibility/SKILL.md");

  // Use only upstream's checkpoint. Its search and plugin loader would register
  // duplicate tools and read a different user's default Pi directory.
  const source = readFileSync(dep("pi-deep-research","extension.ts"),"utf8");
  const marker = "const DEPTH_THRESHOLDS:";
  const start = source.indexOf(marker);
  if (start < 0 || source.lastIndexOf(marker)!==start || !source.slice(start).includes('name: "research_checkpoint"'))
    throw Error("Unexpected pi-deep-research layout");
  await build({
    absWorkingDir: root, platform:"node", target:"node24", format:"esm", bundle:true,
    entryPoints:["suite/index.ts"], outfile:join(output,"extensions/ud-suite/index.js"),
    external:["@earendil-works/*","typebox","typebox/*"],
    plugins:[{name:"ud",setup(b){
      b.onResolve({filter:/^ud-checkpoint$/},()=>({path:"checkpoint",namespace:"ud"}));
      b.onLoad({filter:/.*/,namespace:"ud"},()=>({loader:"ts",contents:
        'import { Type } from "typebox"; export default function checkpoint(pi) {\n'+source.slice(start)}));
      // UD renders the task state alongside the timer. Keep the upstream event
      // and skip both native displays, including during session replay.
      b.onLoad({filter:/[\\/]pi-tasks[\\/]dist[\\/]src[\\/]widget\.js$/},()=>({
        loader:"js", contents:`
          import { emitTaskState } from "./state-events.js";
          export function updateTaskUi(pi, _ctx, state, reason) {
            emitTaskState(pi, state, reason);
          }`,
      }));
      // Bash expects forward slashes on Windows. Never fall through to wsl.exe.
      b.onLoad({filter:/pi-autoresearch[\\/](index|hooks)\.ts$/},({path})=>{
        const contents = readFileSync(path,"utf8")
          .replace("path.relative(workDir, autoresearchShPath)",'path.relative(workDir, autoresearchShPath).split(path.sep).join("/")')
          .replaceAll('spawn("bash",','spawn(udBash(),').replaceAll('pi.exec("bash",','pi.exec(udBash(),');
        return {loader:"ts",contents:'import {udBash} from "ud-bash";\n'+contents};
      });
      b.onResolve({filter:/^ud-bash$/},()=>({path:join(root,"suite/bash.ts")}));
    }}],
  });
}
