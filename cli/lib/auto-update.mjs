// An update is a complete, immutable portable distribution. Never overwrite a
// running executable, run a downloaded installer or write the user's profile.
import {spawn, spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {basename, dirname, join} from "node:path";
import {copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, statSync, unlinkSync, writeFileSync} from "node:fs";
import {rm} from "node:fs/promises";
import {agent, app, home, pkg, prepareTeam} from "./profile.mjs";
import {archiveName, download, latest, newer, stable} from "./releases.mjs";
import {atomicWrite, installedVersion, syncManaged} from "./managed-sync.mjs";

const windows = process.platform==="win32";
const binary = windows ? "node.exe" : "node";
const root = join(home,"updates",process.platform+"-"+process.arch);
const pointer = join(root,"current.json");
const stamp = join(root,"last-check");
const lock = join(root,"update.lock");
const hour = 3600000;
const json = file=>JSON.parse(readFileSync(file,"utf8"));
const regular = file=>lstatSync(file).isFile();

export function distributed(dir=app) {
  const parent = dirname(dir);
  return (basename(dir)==="package" && existsSync(join(parent,binary))) ||
    (basename(dir)==="cli" && basename(parent)==="@ultradimension" && basename(dirname(parent))==="node_modules");
}

function inspect(dir, version) {
  const node = join(dir,binary), entry = join(dir,"package","ud.mjs");
  const meta = json(join(dir,"package","package.json"));
  if (meta.name!==pkg.name || meta.version!==version || !regular(node) || !regular(entry))
    throw Error("发行包不完整或版本不一致");
  return {dir,version,node,entry};
}

// Only resolve our own immutable directory names. Pointers never contain paths.
function cachedRelease({version,id}) {
  try {
    if (!stable(version) || typeof id!=="string" || !/^[0-9a-f-]{36}$/.test(id)) return;
    const dir = join(root,version+"-"+id);
    if (lstatSync(dir).isDirectory()) return {...inspect(dir,version),id};
  } catch { /* The original installation remains bootable. */ }
}

function active() {
  try {
    const current = json(pointer);
    return cachedRelease(current) ?? cachedRelease(current.previous ?? {});
  } catch { return undefined; }
}

// Installed revision comes from the distribution stamp (or its documented
// fallbacks) in managed-sync.mjs; core.ts no longer carries a literal.
export function devRevision(agentDir=agent) {
  return installedVersion(agentDir);
}
// The dev launcher runs the installed extension copy, not this source tree.
// Syncing a verified cached release into that copy keeps the entry current
// without rewriting the checkout or hijacking the launch to the package.
// Uses the same managed-directory mirror as the packaged launcher, so pi-ui
// and themes move together with the core extension.
export function syncDevCache(cachedDir, agentDir=agent,
    backupRoot=join(root,"backups",new Date().toISOString().replace(/[:.]/g,"-"))) {
  return syncManaged({sourceRoot: join(cachedDir,"package","assets"), agentDir, backupRoot});
}
export function applyDevCache(agentDir=agent) {
  const cached = active();
  const current = devRevision(agentDir);
  // An unknown installed revision is not an empty profile: only a cache
  // newer than the running launcher may fill it, never an older one.
  if (!cached || (current ? !newer(cached.version,current) : !newer(cached.version,pkg.version))) return undefined;
  const changed = syncDevCache(cached.dir,agentDir);
  // The synced tree carries no distribution stamp of its own; write it so
  // the next launch reads the new revision instead of re-syncing forever.
  // A tree that already matches byte-for-byte still needs the stamp when an
  // earlier launch synced the files but stopped before writing it.
  let stamped = false;
  try {
    stamped = JSON.parse(readFileSync(join(agentDir,"ud","distribution.json"),"utf8"))?.version === cached.version;
  } catch {}
  if (!changed && stamped) return undefined;
  // The team wrapper embeds the version, so regenerate it with the sync.
  atomicWrite(join(agentDir,"ud","distribution.json"),
    JSON.stringify({version:cached.version},null,2)+"\n");
  prepareTeam(current, agentDir);
  return cached.version;
}

function atomic(file, contents) {
  atomicWrite(file, contents);
}

// A cached release that fails even to spawn is demoted immediately: the
// pointer falls back to the previous verified release (or to the bundled
// installation when there is none) instead of failing every launch.
function demote(release) {
  try {
    const current = json(pointer);
    if (current.id !== release.id) return;
    const previous = current.previous;
    if (previous && cachedRelease(previous))
      atomic(pointer, JSON.stringify({version: previous.version, id: previous.id, previous: previous.previous}));
    else unlinkSync(pointer);
  } catch { /* The bundled installation remains bootable. */ }
}

function due() {
  try {
    const age = Date.now()-statSync(stamp).mtimeMs;
    return age<0 || age>=(readFileSync(stamp,"utf8")==="ok" ? hour : 5*60000);
  } catch { return true; }
}

function running(pid) {
  try { process.kill(pid,0); return true; }
  catch (error) { return error.code!=="ESRCH"; }
}

// Only the short-lived installer takes this lock. Sessions never wait for it.
function acquire() {
  try {
    writeFileSync(lock,String(process.pid),{flag:"wx",mode:0o600});
    return true;
  } catch (error) {
    if (error.code!=="EEXIST") throw error;
    try {
      const pid = Number(readFileSync(lock,"utf8"));
      if (Number.isSafeInteger(pid) && pid>0) {
        if (running(pid)) return false;
      } else if (Date.now()-statSync(lock).mtimeMs<hour) return false;
      renameSync(lock,lock+".stale");
      unlinkSync(lock+".stale");
      writeFileSync(lock,String(process.pid),{flag:"wx",mode:0o600});
      return true;
    } catch { return false; }
  }
}

// Node 24.13 on Windows crashes inside cpSync on non-ASCII paths; the copy
// walks the tree with plain directory and file calls instead.
function copyTree(from, to) {
  const entry = lstatSync(from);
  if (entry.isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name));
  } else if (entry.isFile()) {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
}

// The staged doctor prepares the home it is given: it syncs the staged assets,
// rewrites the managed team wrapper and the distribution stamp. The real-profile
// round therefore runs on a copy of the configuration: preparing the real home
// pointed the team wrapper at the staging directory, which is removed once the
// install renames the bundle.
function profileCopy(probe) {
  const copy = join(dirname(probe), "profile");
  const target = join(copy, "agent");
  mkdirSync(target, { recursive: true });
  for (const name of ["settings.json","models.json","auth.json","models-store.json"])
    if (existsSync(join(agent,name))) copyFileSync(join(agent,name), join(target,name));
  for (const name of ["ud","extensions/pi-web/runtime.json"]) {
    const source = join(agent, ...name.split("/"));
    if (!existsSync(source)) continue;
    copyTree(source, join(target, ...name.split("/")));
  }
  return copy;
}

function validate(dir,version,probe) {
  const {node,entry} = inspect(dir,version);
  const base = {cwd:dir,windowsHide:true,encoding:"utf8",timeout:60000,
    env:{...process.env,UD_AUTO_UPDATE:"0",PI_OFFLINE:"1",NODE_OPTIONS:""}};
  // Two rounds: a pristine probe home proves the bundle stands alone, then a
  // copy of the real profile proves existing configuration survives the
  // upgrade. The staged doctor prepares the home it is given, so the second
  // round reads the copy and cannot rewrite the real profile.
  for (const probeHome of [probe, profileCopy(probe)]) {
    const options = {...base, env:{...base.env,UD_HOME:probeHome}};
    const check = spawnSync(node,[entry,"--version"],options);
    if (check.status!==0 || check.stdout.trim()!=="UltraDimension "+version ||
        spawnSync(node,[entry,"doctor"],options).status!==0)
      throw Error("新版启动自检失败，保留当前版本");
  }
}

// Keep the last working version. Only retire obsolete managed downloads that
// have no live sessions and have not been touched for at least one week.
async function retire(keep) {
  for (const name of readdirSync(root)) {
    const match = /^(\d+\.\d+\.\d+)-([a-f0-9-]{36})$/.exec(name);
    if (!match || keep.includes(match[2])) continue;
    const old = cachedRelease({version:match[1],id:match[2]});
    if (!old || Date.now()-statSync(old.dir).mtimeMs<168*hour ||
        !existsSync(join(old.dir,".ud-install-"+old.id))) continue;
    if (readdirSync(old.dir).some(f=>/^\.session-\d+$/.test(f) && running(Number(f.slice(9))))) continue;
    await rm(old.dir,{recursive:true,force:true,maxRetries:2});
  }
}

async function install(release,prior) {
  const {version} = release;
  const name = archiveName(version);
  const work = mkdtempSync(join(root,".stage-"));
  const dir = join(work,"bundle");
  const file = join(work,name);
  const id = randomUUID();
  const dest = join(root,version+"-"+id);
  try {
    await download(release,file);
    mkdirSync(dir);
    // Use the OS archiver, never a tar executable in the user's project.
    const tar = windows ? join(process.env.SystemRoot,"System32","tar.exe") : "/usr/bin/tar";
    // Some Windows tar builds convert argv through the system code page.
    // Pass the Unicode parent only through the native working directory.
    const extracted = spawnSync(tar,["-xf",name,"-C","bundle"],{cwd:work,windowsHide:true,stdio:"ignore"});
    if (extracted.status!==0) throw Error("无法解压已校验的 UD 发行包，请检查系统 tar 和可用空间");
    validate(dir,version,join(work,"probe"));
    writeFileSync(join(dir,".ud-install-"+id),"",{flag:"wx",mode:0o600});
    renameSync(dir,dest);
    const previous = prior && {version:prior.version,id:prior.id};
    try { atomic(pointer,JSON.stringify({version,id,previous})); }
    catch (e) { await rm(dest,{recursive:true,force:true}); throw e; }
    await retire([id,previous?.id]).catch(()=>{});
  } finally {
    // Node 24.13 on Windows can silently skip rmSync on non-ASCII paths.
    await rm(work,{recursive:true,force:true,maxRetries:3});
  }
}

export async function upgrade({background=false,check=false,dev=false}={}) {
  if (process.env.PI_OFFLINE==="1") throw Error("离线模式已启用，未连接 GitHub");
  const installed = dev ? devRevision(agent) : undefined;
  if (check || (!distributed() && !dev)) {
    const {version} = await latest();
    console.log("当前 "+(installed ?? pkg.version)+" · GitHub 最新正式版 "+version);
    if (!check && !dev) console.log("源码目录不会自动改写，请通过 Git 同步源码或安装正式发行包。");
    return;
  }
  mkdirSync(root,{recursive:true,mode:0o700});
  if (!acquire()) {
    if (!background) console.log("另一个终端正在更新 UD，完成后重新运行 ud 即可。");
    return;
  }
  try {
    if (background && !due()) return;
    atomic(stamp,"");
    const release = await latest();
    const {version} = release;
    const cached = active();
    const current = dev ? installed ?? pkg.version
      : cached && newer(cached.version,pkg.version) ? cached.version : pkg.version;
    if (!newer(version,current)) {
      atomic(stamp,"ok");
      if (!background) console.log("当前 "+current+" · GitHub 最新正式版 "+version+"，无需更新。");
      return;
    }
    if (!background) console.log("正在下载并校验 UD "+version+"…");
    await install(release,cached);
    atomic(stamp,"ok");
    if (!background) console.log("UD 已更新到 "+version+"，下次启动生效。");
  } finally { unlinkSync(lock); }
}

export function updateAllowed(env=process.env) {
  return env.UD_AUTO_UPDATE!=="0" && env.PI_OFFLINE!=="1" && !env.CI &&
    env.PI_SUBAGENT_CHILD!=="1";
}

export function eligible(args, env=process.env) {
  // A terminal is deliberately not required: GUI shortcuts have no TTY on
  // stdin, and the check itself is due-throttled, locked and detached.
  // Scripted invocations are already excluded by the argument rules and
  // the environment guards above.
  if (!updateAllowed(env)) return false;
  if (args.some(arg=>/^(?:--offline|--help|-h|--version|-v|--mode|--print|-p|--ud-eval|--no-session|--list-models)(?:=|$)/.test(arg))) return false;
  return !args.length || /^(?:--resume|-r|--continue|-c|--model|--thinking|--ud-foreground)(?:=|$)/.test(args[0]);
}

function schedule(dev=false) {
  try {
    if (!due()) return;
    // Exactly one bounded job per check. No recurring service, task or timer.
    const child = spawn(process.execPath,[join(import.meta.dirname,"update-once.mjs")],{
      detached:true,stdio:"ignore",windowsHide:true,cwd:app,
      env:{...process.env,NODE_OPTIONS:"",...(dev?{UD_DEV_UPDATE:"1"}:{})},
    });
    child.on("error",()=>{});
    child.unref();
  } catch { /* Missing permissions or resources must not block chat. */ }
}

export function devLaunch(args, agentDir=agent) {
  const synced = applyDevCache(agentDir);
  // Same gate as the packaged entry: scripted, offline, help and version
  // invocations never schedule a background check.
  if (eligible(args)) schedule(true);
  return synced;
}

export async function launchUpdate(args) {
  if (!distributed()) return false;
  const next = active();
  if (next && newer(next.version,pkg.version)) {
    const started = await new Promise(resolve=>{
      const child = spawn(next.node,[next.entry,...args],{stdio:"inherit",shell:false});
      const interrupt = ()=>{}; // Terminal signals also reach the foreground child.
      const forward = ()=>child.kill("SIGTERM");
      let marker;
      child.once("spawn",()=>{
        process.on("SIGINT",interrupt);
        process.on("SIGTERM",forward);
        if (!args.some(arg=>["--version","-v","--help","-h"].includes(arg))) {
          try {
            const file = join(next.dir,".session-"+child.pid);
            writeFileSync(file,"",{flag:"wx",mode:0o600});
            marker = file;
          } catch { /* An already verified read-only cache is still usable. */ }
        }
      });
      child.on("error",()=>{ if (!child.pid) { demote(next); resolve(false); } });
      child.once("exit",(code,signal)=>{
        process.off("SIGINT",interrupt);
        process.off("SIGTERM",forward);
        if (marker) try { unlinkSync(marker); } catch { /* Process already gone. */ }
        process.exitCode = code ?? (signal==="SIGINT"?130:1);
        resolve(true);
      });
    });
    if (started) return true;
  }
  if (eligible(args)) schedule();
  return false;
}
