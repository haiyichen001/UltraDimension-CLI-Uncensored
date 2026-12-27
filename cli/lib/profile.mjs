import { isDeepStrictEqual, parseArgs } from "node:util";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { chooseLogin, question, readKey, checkDestination, pickDefault } from "./login.mjs";
import { team } from "./team.mjs";
import { describeMemory } from "./command-memory.mjs";
import { applyModelContext, clearManagedBudget } from "./context.mjs";
import { installStreamJsonGuardForArgs } from "./stdout-guard.mjs";
import { atomicWrite, syncManaged } from "./managed-sync.mjs";

export const app = resolve(import.meta.dirname, "..");
export const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
if (process.env.UD_HOME && !isAbsolute(process.env.UD_HOME)) throw Error("UD_HOME 须为绝对路径");
export const home = resolve(process.env.UD_HOME || join(homedir(), ".ud"));
export const agent = join(home, "agent");
const defaultProvider = "ud-custom";
export const runtime = "extensions/pi-web/runtime.json";
export function read(name) {
  const file = join(agent, name);
  if (!existsSync(file)) return {};
  try {
    const data = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw Error("配置无法读取，未覆盖 " + file);
}
function write(name, data, base = agent) {
  const file = join(base, name);
  if (existsSync(file) && readFileSync(file).equals(Buffer.from(data))) return;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  atomicWrite(file, Buffer.from(data));
}
export const save = (name, data) => write(name, JSON.stringify(data, null, 2) + "\n");
// Regenerate the managed subagent team wrapper. Split from prepare() so a
// dev-cache sync can refresh the wrapper without restamping the profile
// with the launcher's own version.
export function prepareTeam(previousVersion, agentDir = agent) {
  team(app, agentDir, (name, data) => write(name, data, agentDir), previousVersion);
}
// A staged update bundle (updates/<platform>-<arch>/.stage-*) is only being
// checked: the previous version's installer still points UD_HOME at the live
// profile, and the staging directory is removed once the bundle is renamed
// into place. Preparing from there would write the team wrapper with that
// vanishing path and stamp the profile as already upgraded. Only an installed
// bundle prepares the profile.
const staged = /(^|[\\/])\.stage-/.test(app);
export function prepare() {
  if (staged) return;
  const assets = join(app, "assets");
  const settings = read("settings.json");
  const stamp = "ud/distribution.json";
  const previous = read(stamp);
  // A profile with no distribution stamp was not installed by UD: refuse to
  // overwrite differing same-name files instead of clobbering foreign config.
  for (const entry of readdirSync(assets, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const name = file.slice(assets.length + 1);
    if (!previous.version && existsSync(join(agent, name)) &&
        !readFileSync(join(agent, name)).equals(readFileSync(file)))
      throw Error("检测到已有同名文件，请选择独立的 UD_HOME 目录。");
  }
  const backupRoot = join(dirname(agent), "updates", process.platform + "-" + process.arch,
    "backups", new Date().toISOString().replace(/[:.]/g, "-"));
  syncManaged({ sourceRoot: assets, agentDir: agent, backupRoot });
  prepareTeam(previous.version);
  save("settings.json", {
    theme: "ultradimension", quietStartup: true, defaultThinkingLevel: "xhigh", hideThinkingBlock: true,
    ...settings,
  });
  save(stamp, { version: pkg.version });
}
const stateFile = id => "ud/providers/" + id + ".json";

// Older installations kept one provider's settings in a shared file. Resolve
// it locally before any network request, including launches with --model.
export function migrateProviderState() {
  const source = "ud/cloud.json";
  const legacy = read(source);
  if (!legacy.baseUrl) return;
  const providers = read("models.json").providers ?? {};
  const contexts = {...legacy.contexts};
  if (legacy.context) {
    const c = legacy.context;
    const model = c.key?.slice(c.key.indexOf("/") + 1);
    if (!model || (contexts[model] && !isDeepStrictEqual(contexts[model],c)))
      throw Error("旧版模型配置冲突，未迁移");
    // The previous distribution supplied deployment-specific defaults. Retain
    // these until explicit server limits or a user override are available.
    contexts[model] = {...c,customWindow:c.customWindow ?? (c.serverWindow ? undefined : c.window),
      customOutput:c.customOutput ?? (c.serverOutput ? undefined : c.output)};
  }
  const candidates = Object.entries(providers).filter(([id, config]) =>
    /^[a-z][a-z0-9_-]{0,63}$/.test(id) && config.baseUrl === legacy.baseUrl &&
    (config.api ?? "openai-completions") === (legacy.api ?? "openai-completions") &&
    Object.entries(contexts).every(([model,c])=>!c.key || c.key === id + "/" + model));
  if (candidates.length !== 1)
    throw Error("无法唯一匹配旧版服务配置，请核对服务名称、地址和协议。原配置已保留。");
  const [id,config] = candidates[0];
  const target = stateFile(id);
  const state = {...legacy,api:config.api,contexts};
  delete state.context;
  const serialized = JSON.stringify(state,null,2) + "\n";
  if (existsSync(join(agent,target))) {
    if (!isDeepStrictEqual(read(target),JSON.parse(serialized)))
      throw Error("新旧服务配置冲突，未覆盖 " + id);
  } else {
    write(target,serialized);
  }
  // The new file is durable first. A retry after an interrupted migration
  // can finish archiving an identical source without restoring logged-out users.
  const original = join(agent,source);
  renameSync(original,original + ".bak-" + randomUUID());
}

function profile(id) {
  const state = read(stateFile(id)), settings = read("settings.json"), models = read("models.json");
  const auth = read("auth.json");
  const config = models.providers?.[id];
  return {id, state, settings, models, auth, config, key:auth[id]?.key};
}
function assertPin(p) {
  if (!p.config || !p.state.baseUrl || p.config.baseUrl !== p.state.baseUrl ||
      (p.state.api && p.config.api !== p.state.api))
    throw Error("服务地址或协议与登录记录不符，请检查配置或重新登录 " + p.id);
}
function saveProfile(p) {
  save(stateFile(p.id), p.state);
  save("models.json",p.models);
  save("settings.json",p.settings);
}
const usage = 'ud login [--provider 名称] [--base-url 地址] [--api chat|responses|anthropic|gemini] [--model ID] [--manual] [--probe-tools] [--key-stdin]';
const providerFlag = {provider:{type:"string"}};
function loginOptions(args) {
  const {values:v,positionals} = parseArgs({args, allowPositionals:true, options:{...providerFlag,
    "base-url":{type:"string"},api:{type:"string"},model:{type:"string"},
    "key-stdin":{type:"boolean"},manual:{type:"boolean"},"no-key":{type:"boolean"},"probe-tools":{type:"boolean"},
    tools:{type:"string"},vision:{type:"string"},reasoning:{type:"string"},
    "context-window":{type:"string"},"max-output":{type:"string"},
  }});
  if (positionals.length) throw Error("请在登录提示中粘贴密钥，或通过 --key-stdin 输入。不要把密钥写进命令。");
  const overrides = {};
  for (const field of ["vision","tools","reasoning"]) if (v[field] !== undefined) {
    const value = v[field];
    if (!["on","off"].includes(value) && !(field==="reasoning" && value==="xhigh"))
      throw Error("--"+field+" 需要 on/off，reasoning 也可用 xhigh");
    overrides[field] = value !== "off";
    if (field==="reasoning") overrides.xhigh = value==="xhigh";
  }
  for (const field of ["context-window","max-output"]) if (v[field] !== undefined) {
    const n = Number(v[field]);
    if (!Number.isSafeInteger(n) || n < (field==="context-window"? 1024 : 1)) throw Error("无效的 --"+field);
    overrides[field==="context-window"?"contextWindow":"maxTokens"] = n;
  }
  // The output budget may not exceed a quarter of a known window. Reject an
  // explicit combination up front instead of silently shrinking it later.
  if (overrides.contextWindow !== undefined && overrides.maxTokens !== undefined) {
    const ceiling = Math.max(1, Math.floor(overrides.contextWindow / 4));
    if (overrides.maxTokens > ceiling)
      throw Error("--max-output 不能超过 --context-window 的四分之一（最多 " + ceiling + "）");
  }
  if ((v.manual || Object.keys(overrides).length) && !v.model) throw Error("手动配置需要 --model ID");
  return {v,overrides};
}

async function mergeCatalog(p, rows, requested) {
  const {describe} = await import("./catalog.mjs");
  const {id,state,config,settings} = p;
  const existing = new Map(config.models.map(m=>[m.id,m]));
  const contexts = state.contexts ??= {};
  const tools = state.tools ??= {};
  for (const row of rows) {
    const previous = existing.get(row.id);
    const overrides = state.overrides?.[row.id] ?? {};
    const info = describe(row,config.api,previous,overrides);
    const target = info.model;
    // A definitive probe (or an explicit --tools choice) outranks catalog
    // metadata, which relays often claim without implementing tool calls.
    const probed = state.probes?.[row.id];
    if (info.tools !== undefined &&
        (state.overrides?.[row.id]?.tools !== undefined || !probed || probed.ok === null))
      tools[row.id] = info.tools;
    if (config.api === "openai-completions" && target.reasoning)
      target.compat = {supportsReasoningEffort:true,...target.compat};
    const holder = {context:contexts[row.id]};
    applyModelContext(id,target,settings,holder,row.discovered === false ? undefined : row,info.defaults,overrides);
    contexts[row.id] = holder.context;
    existing.set(row.id,target);
  }
  config.models = [...existing.values()];
  if (requested && !existing.has(requested)) throw Error("清单中没有所选模型，指定已知 ID 可加 --manual");
}

// Record one forced tool-call probe. Only a definitive result rewrites the
// tools flag, and an explicit --tools on|off choice always wins. The record
// keeps time, protocol, outcome and HTTP status only, never the key.
async function runProbe(p, baseUrl, api, key, model) {
  const {probeTools} = await import("./catalog.mjs");
  const result = await probeTools(baseUrl, api, key, model)
    .catch(() => ({ ok: null, reason: "network-error" }));
  const probes = p.state.probes ??= {};
  probes[model] = { at: Date.now(), api, ok: result.ok, reason: result.reason,
    ...(result.status ? { status: result.status } : {}) };
  if (result.ok !== null && p.state.overrides?.[model]?.tools === undefined) {
    const tools = p.state.tools ??= {};
    tools[model] = result.ok;
  }
  return result;
}
const probeText = result => result.ok === true ? "工具探针 通过" :
  result.ok === false ? "工具探针 未通过（工具标记为关）" : "工具探针 未确认（保留模型原标记）";

// The installer can update only its own pinned provider. Rebuild its catalog
// rather than inheriting user-supplied endpoint or header overrides.
export async function configurePortal(key, model, baseUrl) {
  const {checkId} = await import("./catalog.mjs");
  checkId(model);
  const id = "ud-portal", p = profile(id);
  if ((p.config || p.auth[id]) && (!p.state.portal || p.state.baseUrl !== baseUrl))
    throw Error("ud-portal 名称已占用，请先检查本机配置");
  const api = "openai-completions";
  p.state = {portal:true,baseUrl,api,loginAt:Date.now()};
  p.config = {name:"UltraDimension",api,baseUrl,models:[]};
  (p.models.providers ??= {})[id] = p.config;
  await mergeCatalog(p,[{id:model,discovered:false}],model);
  p.settings.defaultProvider = id;
  p.settings.defaultModel = model;
  p.auth[id] = {type:"api_key",key};
  saveProfile(p);
  save("auth.json",p.auth);
}

export async function login(args) {
  const {v,overrides} = loginOptions(args);
  for (;;) {
    const service = await chooseLogin(v);
    try { return await connect(v,overrides,service); }
    catch (error) {
      if (error.name==="TimeoutError" || error.message==="fetch failed")
        throw Error("连接" + (service.name ?? "模型服务") + (error.name==="TimeoutError" ? "超时" : "失败") +
          "，请检查网络和服务地址后重试。已有账号未更改。");
      if (args.length || !process.stdin.isTTY || ![401,403].includes(error.status)) throw error;
      process.stderr.write(error.message + " 未更改已有账号，请重新选择或按 Ctrl+C 退出。\n");
    }
  }
}

async function connect(v,overrides,service) {
  const {checkProvider,checkId,protocol,endpoint,discover} = await import("./catalog.mjs");
  const id = checkProvider(service.provider ?? v.provider ?? defaultProvider);
  const p = profile(id);
  const snapshot = JSON.stringify(p);
  if (v.model !== undefined) checkId(v.model);
  if (!p.state.baseUrl && (p.config || p.auth[id])) throw Error("此名称已有独立配置，请使用其他 --provider 名称");
  const api = protocol(service.api ?? v.api ?? p.state.api ?? "chat");
  const raw = service.base || v["base-url"] || p.state.baseUrl || await question("服务地址（Base URL）  ");
  const baseUrl = endpoint(raw,api);
  if (p.state.baseUrl && (baseUrl !== p.state.baseUrl || api !== (p.state.api ?? "openai-completions")))
    throw Error("服务地址和协议已固定，换用新名称或先注销该服务");
  if (service.name && p.config) {
    assertPin(p);
    if (p.config.models?.some(model=>model.baseUrl && model.baseUrl!==baseUrl))
      throw Error("已有模型指向其他服务地址。请先检查模型配置，尚未发送密钥。");
  }
  let key = "";
  if (v["no-key"]) {
    if (v["key-stdin"] || !["localhost","127.0.0.1","[::1]"].includes(new URL(baseUrl).hostname))
      throw Error("--no-key 仅供本机无密钥服务使用");
    key = "local";
  } else key = service.key ?? await readKey(v["key-stdin"]);
  checkDestination(key,api,baseUrl);
  if (service.name && process.stdin.isTTY) process.stderr.write("正在连接 " + service.name + "，读取可用模型…\n");
  const rows = v.manual ? [{id:v.model,discovered:false}] : await discover(baseUrl,api,key);
  const current = p.settings.defaultProvider === id ? p.settings.defaultModel : undefined;
  const pick = v.model ?? pickDefault(rows,current,service);
  if (!rows.some(row=>row.id===pick)) throw Error("清单中没有所选模型，指定已知 ID 可加 --manual");
  Object.assign(p.state,{baseUrl,api,manual:v.manual===true && (!p.config || !!p.state.manual)});
  if (Object.keys(overrides).length) {
    const custom = p.state.overrides ??= {};
    custom[pick] = {...custom[pick],...overrides};
  }
  p.config = {...p.config,name:service.name ?? p.config?.name ?? id,api,baseUrl,models:p.config?.models??[]};
  (p.models.providers ??= {})[id] = p.config;
  await mergeCatalog(p,rows,pick);
  // An explicit --max-output must also fit the quarter-window rule against
  // the catalog's window; refuse instead of persisting a silently clamped value.
  const explicitOutput = overrides.maxTokens;
  const chosen = p.config.models.find(model=>model.id===pick);
  if (explicitOutput !== undefined && chosen?.contextWindow) {
    const ceiling = Math.max(1, Math.floor(chosen.contextWindow / 4));
    if (explicitOutput > ceiling)
      throw Error("--max-output 不能超过上下文窗口的四分之一（当前窗口 " + chosen.contextWindow + "，最多 " + ceiling + "）");
  }
  // Custom gateways are the case metadata cannot be trusted: probe the
  // selected model once. Preset/official services keep catalog capability
  // unless --probe-tools is given; --manual stays unverified unless forced.
  // An explicit --tools on|off already decided, so probing would only cost.
  let probe;
  if ((v["probe-tools"] || !service.name) && (!v.manual || v["probe-tools"]) &&
      !v["no-key"] && overrides.tools === undefined)
    probe = await runProbe(p, baseUrl, api, key, pick);
  // A new login may target a different deployment behind the same endpoint.
  p.state.loginAt = Date.now();
  p.settings.defaultModel = pick;
  p.settings.defaultProvider = id;
  p.auth[id] = {type:"api_key",key};
  if (snapshot !== JSON.stringify(profile(id))) throw Error("登录期间配置已变化，请重试");
  saveProfile(p);
  save("auth.json",p.auth);
  console.log((v.manual?"已手动配置，未验证连接":"已连接") + " " + (service.name ?? id) + " · " + rows.length + " 个模型 · 默认 " + pick +
    (probe ? " · " + probeText(probe) : ""));
}

export function mayRefresh(args) {
  return process.env.PI_OFFLINE !== "1" &&
    !args.some(a => /^(?:--offline|--ud-eval|--list-models|--agent-dir|--help|-h|--version|-v|--pi-help|--provider|--model)(?:=|$)/.test(a));
}

// Pi can also be configured outside UD. Keep its native logins and
// environment-based providers usable without taking ownership of them.
const nonempty = value => typeof value==="string" && !!value.trim();
async function hasNativeLogin() {
  const current = read("settings.json").defaultProvider;
  const auth = read("auth.json");
  const providers = read("models.json").providers ?? {};
  if (current && /^[a-z][a-z0-9_-]{0,63}$/.test(current) && read(stateFile(current)).baseUrl)
    return false;
  const ids = current ? [current] : Object.keys({...auth,...providers});
  if (ids.some(id=>nonempty(auth[id]?.key) || nonempty(auth[id]?.refresh) || nonempty(auth[id]?.access) ||
    nonempty(providers[id]?.apiKey))) return true;
  const {nativeLogin} = await import("./catalog.mjs");
  return nativeLogin(current);
}

export async function startSession(args,options={}) {
  installStreamJsonGuardForArgs(args);
  const managed = signedIn();
  const interactive = args.length===0 ||
    (args.length===1 && ["--resume","-r","--continue","-c"].includes(args[0]));
  if (interactive && process.stdin.isTTY && process.stdout.isTTY && process.env.PI_OFFLINE!=="1" &&
      !managed && !await hasNativeLogin()) {
    process.stderr.write("还没有登录。连上模型后会自动进入对话。\n");
    await login([]);
  }
  await syncLaunch(options.offline ? ["--offline"] : args,options);
}

// Load all managed models before Pi builds its registry, including models
// selected with flags, on resume, or switched to during a session. Only the
// default provider participates in the usual online discovery.
export async function syncLaunch(args, options) {
  const current = read("settings.json").defaultProvider;
  await syncContext(mayRefresh(args), current, false, options);
  if (!existsSync(join(agent, "ud", "limits"))) return;
  for (const id of Object.keys(read("models.json").providers ?? {})) {
    if (id === current) continue;
    try {
      await syncContext(false, id, false, options);
    } catch {
      // A different provider whose pin drifted must not block this session;
      // selecting it later surfaces the mismatch through the normal checks.
    }
  }
}

export async function syncContext(online, id=read("settings.json").defaultProvider, force=false, {log, observedWindow, probeTools: probeToolsFlag = false, persist = true} = {}) {
  if (!id || !/^[a-z][a-z0-9_-]{0,63}$/.test(id)) return;
  const p = profile(id);
  if (!p.state.baseUrl) {
    if (force) throw Error("该服务未由 ud login 配置");
    return;
  }
  assertPin(p);
  // Snapshot the profile as read; p itself is mutated by mergeCatalog and
  // applyModelContext below, so the concurrent-write check compares the disk
  // against this snapshot rather than against p.
  const snapshot = JSON.stringify(p);
  const {state,settings,config,key} = p;
  const name = settings.defaultProvider===id ? settings.defaultModel : config.models[0]?.id;
  const last = state.contexts?.[name];
  const age = Date.now() - (last?.checkedAt ?? 0);
  const retry = Date.now() - (last?.failedAt ?? state.failedAt ?? 0);
  if (force && !key) throw Error("该服务缺少凭据");
  const refresh = persist && (force || (online && key && !state.manual &&
    (age < 0 || age >= 86_400_000) && (retry < 0 || retry >= 900_000)));
  if (refresh) {
    const {discover,endpoint,protocol} = await import("./catalog.mjs");
    const api = protocol(config.api);
    const base = endpoint(state.baseUrl,api);
    let rows;
    try { rows = await discover(base,api,key,force?15000:2500); }
    catch (e) {
      if (force) throw e;
      log?.record("models", e, { model: { provider: id, api, id: name }, outcome: "unknown" });
    }
    if (JSON.stringify(profile(id)) !== snapshot) {
      if (force) throw Error("配置已变化，请重试");
      return;
    }
    if (rows) {
      await mergeCatalog(p,rows);
      delete state.failedAt;
      if (probeToolsFlag && key && !state.manual && rows.some(row=>row.id===name))
        await runProbe(p, endpoint(state.baseUrl, protocol(config.api)), protocol(config.api), key, name);
    }
    if (!rows?.some(row=>row.id===name)) {
      state.failedAt = Date.now();
      if (last) last.failedAt = state.failedAt;
    }
  }
  if (observedWindow) {
    for (const model of config.models) {
      const contexts = state.contexts ??= {};
      const holder = { context: contexts[model.id] };
      const prior = holder.context;
      const defaults = prior?.observedBase ?? { contextWindow: model.contextWindow, maxTokens: model.maxTokens };
      const contextWindow = prior?.window === model.contextWindow ? defaults.contextWindow : model.contextWindow;
      const limit = observedWindow(agent, { ...model, contextWindow, provider: id,
        baseUrl: model.baseUrl ?? config.baseUrl, api: model.api ?? config.api },
        Math.max(state.loginAt ?? 0, prior?.windowUpdatedAt ?? 0));
      if (!prior?.observedBase && !limit) continue;
      applyModelContext(id, model, settings, holder, undefined, defaults, state.overrides?.[model.id], limit);
      contexts[model.id] = holder.context;
    }
  }
  if (persist) {
    // Final guard right before the write: any concurrent change during
    // mergeCatalog/runProbe must not be overwritten by this stale copy.
    if (JSON.stringify(profile(id)) !== snapshot) {
      if (force) throw Error("配置已变化，请重试");
      return;
    }
    saveProfile(p);
  }
  return config.models.find(m=>m.id===name);
}

export function logout(args=[]) {
  const {values} = parseArgs({args,options:providerFlag});
  const id = values.provider ?? read("settings.json").defaultProvider;
  if (!id) throw Error("没有默认服务，请用 --provider 指定要注销的服务");
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) throw Error("无效的服务商名称");
  const p = profile(id);
  if (!p.state.baseUrl) throw Error("该服务未由 ud login 配置");
  for (const context of Object.values(p.state.contexts ?? {})) clearManagedBudget(p.settings,{context});
  delete p.auth[id];
  delete p.models.providers?.[id];
  if (p.settings.defaultProvider === id) {
    delete p.settings.defaultProvider;
    delete p.settings.defaultModel;
  }
  p.state = {};
  save("auth.json",p.auth);
  saveProfile(p);
  console.log("已清除 " + id + " 的本地登录，保留历史会话和其他账号。");
}
export function signedIn() {
  const {defaultProvider: current} = read("settings.json");
  if (!current || !/^[a-z][a-z0-9_-]{0,63}$/.test(current)) return false;
  const config = read("models.json").providers?.[current];
  const state = read(stateFile(current));
  if (!config || !state.baseUrl) return false;
  // Only the provider this session will start with must pass the pin check;
  // a drifted entry for some other provider is that provider's problem.
  assertPin({id: current, config, state});
  return nonempty(read("auth.json")[current]?.key);
}

export async function diagnostics(options = {}) {
  // Doctor is read-only: it reports the effective limits without writing
  // refreshed context back into the profile.
  let auth = false, configError = false;
  try { auth = signedIn(); } catch { configError = true; }
  const limits = await syncContext(false, undefined, false, { ...options, persist: false });
  const config = read(runtime);
  const settings = read("settings.json");
  return [
    describeMemory(agent),
    "Thinking " + (settings.defaultThinkingLevel ?? "自动"),
    ...(settings.defaultModel ? ["默认模型 " + settings.defaultProvider + "/" + settings.defaultModel] : []),
    ...(limits ? ["上下文 " + (limits.contextWindow ? limits.contextWindow + " tokens" : "未知（使用 Pi 默认值）") +
      " · 单次输出上限 " + limits.maxTokens] : []),
    ...Object.entries(read("ud/components.json")).map(([name,version])=>name.replace(/^pi-/, "")+" "+version),
    configError ? "默认服务 配置不一致，请重新登录" : "默认服务 " + (auth ? "已配置" : "未配置，运行 ud login"),
    "UD Web " + (config.python ? existsSync(config.python) ? "已配置" : "缺少解释器" : "可选，运行 ud web install")
  ];
}

// One doctor layout for both launchers: title, runtime, home, then checks.
export async function doctorText(options = {}) {
  return [
    "UltraDimension " + pkg.version,
    "Node " + process.version + " / " + process.platform + "-" + process.arch,
    "运行时 " + pkg.dependencies["@earendil-works/pi-coding-agent"],
    "UD_HOME " + home,
    ...await diagnostics(options),
  ];
}

// Shared launcher help. Packaged and dev entries differ only in the lines
// they pass as `extra`, so --version/--help can never drift apart again.
export function launcherHelp(extra = "") {
  return [
    "ud                      开始会话",
    "ud --resume             恢复会话",
    "ud --continue           继续最近的会话",
    "ud --ud-foreground      允许交互会话前台等待子代理",
    extra,
    "ud --model 服务商/模型ID  本次运行选择模型",
    "ud --thinking <level>   选择推理档位",
    "ud doctor               检查本地配置",
    "ud errors               查看本机最近 7 天的错误",
    "ud update               更新到 GitHub 最新正式版",
    "ud update --check       只检查版本",
    "ud --version            显示版本",
    "ud --help               显示此帮助",
  ].filter(Boolean).join("\n");
}

export async function modelsCommand(args) {
  const {values:v} = parseArgs({args,options:{...providerFlag,refresh:{type:"boolean"},"probe-tools":{type:"boolean"}}});
  const settings = read("settings.json");
  if (v.refresh) {
    const id = v.provider ?? settings.defaultProvider;
    if (!id || !/^[a-z][a-z0-9_-]{0,63}$/.test(id)) throw Error("请用 --provider 指定服务");
    await syncContext(true,id,true,{probeTools:v["probe-tools"]});
  }
  const lines = [];
  for (const [id,config] of Object.entries(read("models.json").providers ?? {})) {
    if (v.provider && id !== v.provider) continue;
    const state = /^[a-z][a-z0-9_-]{0,63}$/.test(id) ? read(stateFile(id)) : {};
    const tools = state.tools, probes = state.probes;
    for (const item of config.models ?? []) {
      const active = id===settings.defaultProvider && item.id===settings.defaultModel;
      const support = tools?.[item.id];
      const probe = probes?.[item.id];
      lines.push((active?"* ":"  ") + id + "/" + item.id + "  " + (item.api ?? config.api) +
        "  上下文 " + (item.contextWindow??"?") + "  视觉 " + (item.input?.includes("image")?"开":"关") +
        "  工具 " + (support===undefined?"自动":support?"开":"关") +
        (probe ? "  探针 " + (probe.ok===true?"通过":probe.ok===false?"未通过":"未确认") : "") +
        "  推理 " + (item.reasoning?(item.thinkingLevelMap?.xhigh?"xhigh":"开"):"关"));
    }
  }
  console.log(lines.join("\n") || "没有匹配的自定义模型，运行 ud login 添加，或 ud --list-models 查看内置模型");
}
export function useModel(args) {
  const [ref] = args;
  const i=ref?.indexOf("/")??-1;
  if (args.length!==1 || i<1) throw Error("用法 ud use 服务商/模型ID");
  const id=ref.slice(0,i), name=ref.slice(i+1);
  const models=read("models.json");
  if (!models.providers?.[id]?.models?.some(m=>m.id===name)) throw Error("未找到模型，运行 ud models 查看");
  const settings=read("settings.json");
  save("settings.json",{...settings,defaultProvider:id,defaultModel:name});
  console.log("新会话默认模型 " + ref);
}
const modelUsage = {
  login: usage,
  models: "ud models [--provider 名称] [--refresh] [--probe-tools]    查看或刷新模型；--refresh 时 --probe-tools 对该服务默认模型做工具探针",
  use: "ud use 服务商/模型ID    切换默认模型",
  logout: "ud logout [--provider 名称]    注销指定服务，省略名称时注销当前默认服务",
};
const loginFlags = [
  "直接运行 ud login，粘贴超维方程或云梦智联的 API Key。其他厂商先输入 3。",
  "通过管道登录请指定 --provider ud-ultradimension 或 --provider ud-clouddream 并加 --key-stdin。",
  "登录时可用 --model ID 配合 --vision on|off、--tools on|off、--reasoning on|off|xhigh、--context-window N、--max-output N",
  "--manual 跳过模型清单，--no-key 仅限无认证的本机接口",
  "自定义网关登录后自动对默认模型做一次强制工具调用探针；内置官方服务可用 --probe-tools 强制探针，手动模型同样。--tools on|off 优先于探针且跳过探针",
];
export const modelHelp = [...Object.values(modelUsage), ...loginFlags].join("\n");
// Help must run before any profile migration, network request or installer.
export function commandHelp([command,...args]) {
  const stop = args.indexOf("--");
  if (!args.slice(0,stop < 0 ? args.length : stop).some(arg => arg === "--help" || arg === "-h")) return;
  switch (command) {
    case "login": return [usage, ...loginFlags].join("\n");
    case "logout": case "models": case "use": return modelUsage[command];
    case "doctor": return "ud doctor    检查本地配置，不测试服务连通性";
    case "web": {
      const install = "ud web install    用 uv 安装联网、PDF 和视频工具";
      const use = "ud web use <Python 绝对路径> [PDF Python] [视频 Python]    使用已有环境";
      return args[0] === "use" ? use : args[0] === "install" ? install : install + "\n" + use;
    }
    case "update": return "ud update    下载并切换到 GitHub 最新正式版，下次启动生效\nud update --check    只查看版本\nud update <安装程序.exe 或 npm 包.tgz> <SHA256>    核对文件后安装\n设置 UD_AUTO_UPDATE=0 可关闭启动时的自动更新。";
  }
}
export async function modelCommand([command,...args]) {
  switch(command) {
    case "login": return login(args);
    case "logout": return logout(args);
    case "models": return modelsCommand(args);
    case "use": return useModel(args);
  }
}
