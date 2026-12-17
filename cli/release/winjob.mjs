import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {jobPath} from "../lib/command-memory.mjs";

export function buildWindowsJob(root, output) {
  const cwd = join(root, "native", "winjob");
  const run = (...args) => execFileSync("go", args, {cwd, encoding:"utf8", windowsHide:true,
    env:{...process.env,GOOS:"windows", GOARCH:"amd64", CGO_ENABLED:"0", GOWORK:"off"}});
  const file = jobPath(output);
  mkdirSync(dirname(file), {recursive:true});
  run("build", "-mod=readonly", "-buildvcs=false", "-trimpath", "-ldflags=-s -w -buildid=", "-o", file, ".");
  for (const [module, name] of [["github.com/kolesnikovae/go-winjob","go-winjob"], ["golang.org/x/sys","go-x-sys"], ["","go"]]) {
    const dir = (module ? run("list", "-m", "-f", "{{.Dir}}", module) : run("env","GOROOT")).trim();
    copyFileSync(join(dir,"LICENSE"), join(output,"ud/licenses",name+".txt"));
  }
}
