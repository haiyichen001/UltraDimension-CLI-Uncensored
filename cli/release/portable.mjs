import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { app, pkg } from "../lib/profile.mjs";
const win = process.platform === "win32";
const out = join(app,"out"), build = join(app,"build");
mkdirSync(out,{recursive:true});
mkdirSync(build,{recursive:true});
const root = mkdtempSync(join(build,"portable-"));
const bin = join(root,"bin");
const node = join(root,win ? "node.exe" : "node");
const npmPackage = join(out,"ultradimension-cli-" + pkg.version + ".tgz");
const label = "ud-" + pkg.version + "-" + process.platform + "-" + process.arch;
if (process.version !== "v24.13.0") throw Error("Portable builds require Node v24.13.0");
function run(cmd,args,opts={}) {
  const r = spawnSync(cmd,args,{stdio:"inherit", cwd:app, ...opts});
  if (r.status !== 0) throw r.error ?? Error(basename(cmd) + " exit " + r.status);
}
const license = join(build,"NODE-LICENSE");
if (!existsSync(license)) run("curl" + (win ? ".exe" : ""),["-fsSL","https://raw.githubusercontent.com/nodejs/node/v24.13.0/LICENSE","-o",license]);
if (createHash("sha256").update(readFileSync(license)).digest("hex") !== "537308465103a306d0e3eecf42632b4ff1b48aaaec044e9fc10a78c81fd00b34")
  throw Error("Node license mismatch");
run(process.execPath,[process.env.npm_execpath,"pack","--ignore-scripts","--silent","--pack-destination",out]);
run("tar",["-xzf",npmPackage,"-C",root]);
copyFileSync(process.execPath,node);
copyFileSync(license,join(root,"NODE-LICENSE"));
copyFileSync(join(app,"README.md"),join(root,"README.md"));
copyFileSync(join(app,"LICENSE"),join(root,"LICENSE"));
mkdirSync(bin);
if (win) {
  writeFileSync(join(bin,"ud.cmd"),'@echo off\r\n"%~dp0..\\node.exe" "%~dp0..\\package\\ud.mjs" %*\r\nexit /b %errorlevel%\r\n');
  writeFileSync(join(root,"ud.cmd"),'@echo off\r\n"%~dp0node.exe" "%~dp0package\\ud.mjs" %*\r\nexit /b %errorlevel%\r\n');
} else {
  chmodSync(node,0o755);
  writeFileSync(join(bin,"ud"),`#!/bin/sh
set -eu
dir=$(CDPATH= cd -P "$(dirname "$0")/.." && pwd)
exec "$dir/node" "$dir/package/ud.mjs" "$@"
`,{mode:0o755});
}
const entry = join(root,"package","ud.mjs");
// Isolate each macOS suite's independent process tree. In-suite parallel tests
// still launch all their children and assert the original concurrency.
const isolation = process.platform === "darwin" ? ["--test-concurrency=1"] : [];
run(node,["--test",...isolation,join(app,"test.mjs"),join(app,"test/suite.test.mjs"),join(app,"test/providers.test.mjs")],{env:{...process.env,UD_TEST_ENTRY:entry,UD_TEST_NODE:node}});
if (win) {
  run("cmd.exe",["/d","/c","bin\\ud.cmd","--version"],{cwd:root});
  run("tar",["-acf",join(out,label+".zip"),"bin","package","node.exe","NODE-LICENSE","LICENSE","README.md","ud.cmd"],{cwd:root});
  if(process.arch !== "x64") throw Error("Windows installer requires x64");
  run(join(app,"node_modules/innosetup-compiler/bin/ISCC.exe"),["/Qp","/DVersion="+pkg.version,"/DSourcePath="+root,
    "/O"+out,"/F"+label+"-setup",join(app,"release/setup.iss")]);
} else {
  run(join(bin,"ud"),["--version"]);
  run("tar",["-czf",join(out,label+".tar.gz"),"bin","package","node","NODE-LICENSE","LICENSE","README.md"],{cwd:root});
}
console.log("Built",label);
