// Local diagnostics. Project untrusted inputs into a closed vocabulary *before*
// writing. Never serialize an exception, request, tool arguments or response.
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";

const scopes = {
  cli: "启动与配置", runtime: "运行时", models: "模型清单", model: "模型请求",
  compact: "上下文压缩", tool: "工具", web: "联网", agent: "任务", ui: "终端界面",
};
const tools = new Set(("read edit write bash powershell grep find ls browser_local re_probe re_pcap re_patch " +
  "web_search web_open web_find web_research web_save knowledge_lookup docs_lookup subagent ud_memory experiment " +
  "task_plan task_next task_focus task_resume task_checkpoint task_granularity_check task_decompose task_list " +
  "task_update task_evidence task_decision task_complete task_monitor other").split(" "));
const protocols = new Set(["openai-completions","openai-responses","anthropic-messages","google-generative-ai",
  "ud-ssh-completions","other"]);
const reasons = {
  architecture: "平台或架构不兼容", dependency: "缺少依赖或运行时", permission: "权限不足",
  file: "找不到文件或命令", disk: "磁盘空间不足", memory: "内存不足", locked: "文件被占用",
  config: "配置异常", certificate: "证书异常", dns: "域名解析失败", refused: "连接被拒绝",
  reset: "连接中断", timeout: "超时", network: "网络异常", auth: "认证或访问受限",
  quota: "限流或额度不足", server: "服务异常", context: "上下文超限", unavailable: "模型不可用",
  tools: "工具调用不兼容", vision: "图片输入不兼容", reasoning: "推理参数不兼容",
  protocol: "协议或参数不兼容", http: "请求失败", invalid: "参数校验失败", edit: "编辑匹配失败",
  command: "命令执行失败", syntax: "语法错误", type: "类型错误", reference: "引用错误", btw: "随口问未返回回答",
  encoding: "字符编码错误", policy: "工具权限限制", stale: "网页编号失效", agent: "委派角色不存在",
  evidence: "任务验收未通过", retention: "记忆保留校验", cancelled: "命令中止", range: "读取范围越界",
  loop: "工具重复调用", truncated: "输出截断", empty: "缺少有效回复", service: "审核服务异常",
  exit: "异常退出", other: "其他错误",
};
const patterns = [
  ["policy", /读取网页后的同一轮|这次补充核实只允许|联网已关闭|本轮未开放|只接受公开 HTTPS|拒绝访问本机|已被主会话停用/],
  ["stale", /编号已过期或不存在/],
  ["agent", /Unknown agent\b/i],
  ["retention", /refusing replace/i],
  ["evidence", /semantic (?:check|validation|gate)|quality gate/i],
  ["encoding", /Unicode(?:En|De)codeError|ERR_ENCODING_INVALID_ENCODED_DATA/i],
  ["range", /\boffset \d+ is beyond end of file/i],
  ["cancelled", /^Command aborted/i],
  ["architecture", /ERR_DLOPEN_FAILED|bad cpu type|wrong elf class|not a valid win32|unsupported (?:arch|platform)|不支持.{0,8}(?:架构|平台)|架构不匹配/i],
  ["dependency", /MODULE_NOT_FOUND|Cannot find (?:package|module)|ModuleNotFoundError|缺少 UD 运行时|未安装|缺少依赖/i],
  ["permission", /EACCES|EPERM|permission denied|access is denied|拒绝访问|权限不足/i],
  ["disk", /ENOSPC|no space left|磁盘空间不足/i],
  ["memory", /ENOMEM|out of memory|内存不足/i],
  ["locked", /EBUSY|resource busy|文件被占用/i],
  ["file", /ENOENT|no such file|command not found|not recognized as|找不到文件|无法将.{1,128}识别为/i],
  ["certificate", /certificate|CERT_HAS_EXPIRED|SELF_SIGNED_CERT|证书/i],
  ["dns", /ENOTFOUND|EAI_AGAIN|name resolution/i],
  ["refused", /ECONNREFUSED|connection refused/i],
  ["reset", /ECONNRESET|EPIPE|UND_ERR_SOCKET|connection (?:reset|closed)|(?:stream|missing).{0,64}finish_reason|断流/i],
  ["timeout", /ETIMEDOUT|TIMEOUT|timed out|超时/i],
  ["network", /fetch failed|connection error|network error|ENETUNREACH|网络异常/i],
  ["context", /context[_ ](?:length|window)|too many tokens|上下文超限/i],
  ["unavailable", /model[_ ]not[_ ]found|model .{0,64}(?:not exist|unavailable)|未找到模型|没有所选模型|没有可用对话模型/i],
  ["tools", /^tool .{1,80} not found|(?:tools?|function[ _-]?call).{0,50}(?:not support|unsupported|invalid)|(?:not support|unsupported|unknown).{0,50}(?:tools?|function[ _-]?call)|不支持工具/i],
  ["vision", /(?:image|vision|multimodal).{0,50}(?:not support|unsupported)|(?:not support|unsupported).{0,50}(?:image|vision)|不支持图片/i],
  ["reasoning", /reasoning[_ ](?:effort|level)|thinking[_ ](?:level|budget)|不支持推理/i],
  ["protocol", /unsupported[_ ]parameter|invalid_request_error|unexpected (?:field|parameter)|无法解析模型清单|模型清单不是有效|协议与登录记录不符/i],
  ["invalid", /validation failed|invalid (?:argument|input)|参数校验/i],
  ["edit", /could not find the exact text|oldText|no changes made|找不到原文/i],
  ["command", /command exited|exit (?:code|status)|退出码/i],
  ["config", /配置|凭据|UD_HOME/],
  ["syntax", /SyntaxError/],
  ["type", /TypeError/],
  ["reference", /ReferenceError/],
];
const statusCode = n => Number.isInteger(n) && n >= 400 && n <= 599 ? n : undefined;
const systemCodes = new Set(("ERR_DLOPEN_FAILED ERR_MODULE_NOT_FOUND MODULE_NOT_FOUND EACCES EPERM ENOENT " +
  "ENOSPC ENOMEM EBUSY ENOTFOUND EAI_AGAIN ECONNREFUSED ECONNRESET EPIPE ETIMEDOUT ENETUNREACH " +
  "UND_ERR_SOCKET UND_ERR_CONNECT_TIMEOUT UND_ERR_HEADERS_TIMEOUT UND_ERR_BODY_TIMEOUT CERT_HAS_EXPIRED").split(" "));
function classify(detail, status) {
  const error = typeof detail === "string" ? detail :
    [detail?.code, detail?.cause?.code, detail?.message, detail?.name].filter(v => typeof v === "string").join(" ");
  const text = error.slice(0, 4096);
  const systemCode = text.match(/\b[A-Z_]{4,32}\b/g)?.find(word => systemCodes.has(word));
  const http = statusCode(status) ?? statusCode(Number(/(?:^|HTTP(?: status)?\s+)([45]\d\d)\b/i.exec(text)?.[1]));
  let code;
  const pattern = patterns.find(([, re]) => re.test(text))?.[0];
  if (http === 429) code = "quota";
  else if (http === 401 || http === 403) code = "auth";
  else if (http === 408 || http === 504) code = "timeout";
  // A provider can report context overflow as a bare 500. The explicit
  // overflow wording is more specific than the status class, so it wins
  // over the generic server bucket; other 5xx errors stay "server".
  else if (pattern === "context") code = "context";
  else if (http >= 500) code = "server";
  else code = pattern ?? (http ? "http" : "other");
  return { code, http, systemCode };
}

const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 10);
export function modelTag(model) {
  if (!model?.id) return;
  const family = /(?:^|[\/_-])(gpt|qwen|claude|deepseek|gemini|llama|mistral|glm|kimi|grok)/i.exec(model.id)?.[1];
  return (family?.toLowerCase() ?? "model") + "-" + hash(JSON.stringify([model.provider, model.id]));
}

// Only retain the first recognized UD source location. Omit absolute paths,
// exception text, function names and all third-party stack frames.
const frame = /(?:^|\/)(?:(?:pi-ud|ultradimension|pi-ui|pi-web)\/(?:index|core|work|direct|tools|layout|btw)\.ts|lib\/(?:profile|catalog|team|web|context|update)\.mjs|ud\.mjs):\d{1,6}:\d{1,5}$/;
function location(error) {
  if (!(error instanceof Error)) return;
  for (const line of String(error.stack).split("\n").slice(1, 12)) {
    const match = line.trim().replaceAll("\\", "/").replace(/\)$/, "").match(frame);
    if (match) return match[0].replace(/^\//, "");
  }
}

const limit = 512 * 1024;
const retention = 30;
const day = (now, daysAgo = 0) => new Date(now - daysAgo * 86400000).toISOString().slice(0, 10);
const directory = agent => join(agent, "ud", "errors");
const journal = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const version = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-(?:alpha|beta|rc|local)\.\d{1,4})?$/;
const outcomes = new Set(["answered", "stopped", "cancelled", "unknown"]);
const osVersion = release().match(/^\d{1,5}(?:\.\d{1,6}){0,3}/)?.[0] ?? "unknown";
const system = process.platform + "-" + process.arch + " " + osVersion + " Node " + process.versions.node;

function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}
function files(dir) {
  const info = stat(dir);
  if (!info) return [];
  if (!info.isDirectory()) throw Error("本地错误目录无效");
  return readdirSync(dir).filter(name => journal.test(name)).sort();
}
function regular(path) {
  const info = stat(path);
  if (info && (!info.isFile() || info.nlink !== 1)) throw Error("本地错误记录文件无效");
  return info;
}
function prune(dir, now) {
  const before = day(now, retention - 1);
  for (const file of files(dir)) {
    if (file.slice(0, 10) >= before) continue;
    const path = join(dir, file);
    if (regular(path)) unlinkSync(path);
  }
}

export function loggingEnabled(args = process.argv.slice(2)) {
  return process.env.UD_DIAGNOSTICS !== "0" && !args.some(a => /^--(?:no-session|ud-eval)(?:=|$)/.test(a));
}

// One synchronous, bounded append per failure, including during a fatal exit.
// A missing outcome after a crash stays unknown. Never change CLI I/O or exit status.
export function diagnostics(agent, revision) {
  const dir = directory(agent);
  const enabled = loggingEnabled();
  let cleaned;
  function append(row) {
    const now = Date.now(), date = day(now);
    if (cleaned !== date) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      prune(dir, now);
      cleaned = date;
    }
    const path = join(dir, date + ".jsonl");
    const line = JSON.stringify({ time: new Date(now).toISOString(), ...row }) + "\n";
    if ((regular(path)?.size ?? 0) + Buffer.byteLength(line) > limit) return false;
    appendFileSync(path, line, { mode: 0o600 });
    return true;
  }
  /**
   * @param {string} scope
   * @param {unknown} detail
   * @param {{model?: {id: string, provider: string, api: string}, tool?: string,
   *   status?: number, reason?: string, turn?: string, outcome?: string}} [fields]
   */
  function record(scope, detail, { model, tool, status, reason, turn, outcome = "stopped" } = {}) {
    if (!enabled || typeof revision !== "string" || !version.test(revision) || typeof scope !== "string" || !Object.hasOwn(scopes, scope) ||
        (turn !== undefined && (typeof turn !== "string" || !uuid.test(turn)))) return false;
    try {
      const { code, http, systemCode } = classify(detail, status);
      const tag = modelTag(model);
      const saved = append({
        scope, code: typeof reason === "string" && Object.hasOwn(reasons, reason) ? reason : code, http, systemCode,
        tool: tool ? (tools.has(tool) ? tool : "other") : undefined,
        api: tag ? (protocols.has(model.api) ? model.api : "other") : undefined,
        model: tag, frame: location(detail), system, revision,
        id: turn ?? randomUUID(), outcome: turn || !outcomes.has(outcome) ? undefined : outcome,
      });
      if (saved && process[observer]) process[observer].reported = true;
      return saved;
    } catch { return false; }
  }
  function settle(id, outcome) {
    if (!enabled || typeof id !== "string" || !uuid.test(id) || !outcomes.has(outcome)) return;
    try { append({ id, outcome }); } catch { /* disk or profile unavailable */ }
  }
  return { record, settle };
}

const observer = Symbol.for("ud.diagnostics.fatal");
export function observeFatalErrors(log, launcher = false) {
  if (!loggingEnabled() || process[observer]) return;
  // Unlike uncaughtException, this hook preserves Node's default fatal behavior.
  const handler = error => log.record("runtime", error);
  const state = { reported: false };
  process[observer] = state;
  process.on("uncaughtExceptionMonitor", handler);
  // Pi explicitly exits with code 1 for some startup failures (e.g. no
  // configured model). Do not count an already reported failure twice.
  const onExit = code => {
    if (code === 1 && !state.reported) log.record("runtime", undefined, { reason: "exit" });
  };
  if (launcher) process.once("exit", onExit);
  return () => {
    process.off("uncaughtExceptionMonitor", handler);
    if (launcher) process.off("exit", onExit);
    delete process[observer];
  };
}

// Treat even local records as untrusted. Reconstruct summaries from validated
// fields so a damaged or replaced journal cannot inject terminal control codes.
const tagPattern = /^(?:gpt|qwen|claude|deepseek|gemini|llama|mistral|glm|kimi|grok|model)-[a-f0-9]{10}$/;
const environment = /^[a-z0-9]{2,12}-[a-z0-9]{2,10} (?:unknown|\d{1,5}(?:\.\d{1,6}){0,3}) Node \d+\.\d+\.\d+$/;
function valid(row, date) {
  if (typeof row?.id !== "string" || !uuid.test(row.id) || typeof row.time !== "string" ||
      !row.time.startsWith(date) || new Date(row.time).toISOString() !== row.time) return false;
  if (row.outcome !== undefined && !outcomes.has(row.outcome)) return false;
  if (row.scope === undefined) return !!row.outcome;
  return typeof row.scope === "string" && Object.hasOwn(scopes, row.scope) &&
    typeof row.code === "string" && Object.hasOwn(reasons, row.code) &&
    typeof row.revision === "string" && version.test(row.revision) &&
    typeof row.system === "string" && environment.test(row.system) &&
    (row.tool === undefined || tools.has(row.tool)) && (row.api === undefined || protocols.has(row.api)) &&
    (row.http === undefined || statusCode(row.http)) &&
    (row.systemCode === undefined || systemCodes.has(row.systemCode)) &&
    (row.model === undefined || (typeof row.model === "string" && tagPattern.test(row.model))) &&
    (row.frame === undefined || (typeof row.frame === "string" && row.frame.match(frame)?.[0] === row.frame));
}

export function errorReport(agent, days = 7) {
  if (!Number.isInteger(days) || days < 1 || days > retention) throw Error("天数须为 1 到 30 的整数");
  const now = Date.now(), dir = directory(agent);
  const groups = new Map(), turns = new Map(), versions = new Map();
  let count = 0, skipped = 0;
  for (const file of files(dir)) {
    const date = file.slice(0, 10);
    if (date < day(now, days - 1) || date > day(now)) continue;
    const path = join(dir, file);
    const info = regular(path);
    if (!info) continue;
    if (info.size > limit + 2048) { skipped++; continue; }
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line) continue;
      let row;
      try {
        row = JSON.parse(line);
        if (!valid(row, date)) { skipped++; continue; }
      } catch { skipped++; continue; }
      const { id, scope, code, tool, http, systemCode, api, model, frame, system, revision, time } = row;
      if (!scope) {
        if (turns.has(id)) turns.set(id, row.outcome);
        continue;
      }
      if (!turns.has(id)) turns.set(id, row.outcome ?? "unknown");
      const key = JSON.stringify([scope, code, tool, http, systemCode, api, model, frame]);
      if (!groups.has(key)) groups.set(key, {
        fingerprint: hash(key), scope, code, tool, http, systemCode, api, model, frame,
        count: 0, affected: new Set(), lastSeen: time, system, revision,
      });
      const group = groups.get(key);
      group.count++;
      group.affected.add(id);
      if (time >= group.lastSeen) Object.assign(group, { lastSeen: time, system, revision });
      versions.set(revision, (versions.get(revision) ?? 0) + 1);
      count++;
    }
  }
  const totals = { answered: 0, stopped: 0, cancelled: 0, unknown: 0 };
  for (const outcome of turns.values()) totals[outcome]++;
  const issues = Array.from(groups.values(), issue => ({
    ...issue, affected: issue.affected.size,
    stopped: [...issue.affected].filter(id => turns.get(id) === "stopped").length,
    answered: [...issue.affected].filter(id => turns.get(id) === "answered").length,
  })).sort((a, b) => b.stopped - a.stopped || b.count - a.count || b.lastSeen.localeCompare(a.lastSeen));
  return { days, count, affected: turns.size, ...totals, skipped, versions: Object.fromEntries(versions), issues };
}

export function formatReport(report) {
  const { days, count, affected, answered, stopped, cancelled, unknown, skipped, issues } = report;
  return [
    "UD 本地错误 · 最近 " + days + " 天 (UTC) · " + count + " 次 · " + issues.length + " 类",
    "受影响 " + affected + " 次运行 · 最终有回复 " + answered + " · 中断 " + stopped +
      " · 取消 " + cancelled + " · 结果未知 " + unknown,
    ...issues.slice(0, 12).map(item => {
      const title = [scopes[item.scope], reasons[item.code], item.systemCode, item.tool, item.http && "HTTP " + item.http,
        item.api, item.model, item.frame].filter(Boolean).join(" · ");
      return item.count + " 次 / 中断 " + item.stopped + "   " + title + "\n  " + item.fingerprint +
        " · 最近 " + item.lastSeen.slice(0, 16).replace("T", " ") + " · UD " + item.revision + " · " + item.system;
    }),
    ...(issues.length > 12 ? ["仅显示前 12 类，ud errors --json 可查看全部分类"] : []),
    ...(count ? ["按 UD 版本统计错误次数  " + Object.entries(report.versions).map(([v, n]) => v + " × " + n).join("  ")] : []),
    ...(skipped ? ["已跳过异常记录或文件 " + skipped + " 项"] : []),
  ].join("\n");
}

const usage = "ud errors [--days 1-30] [--json]    查看本地错误，默认最近 7 天\nud errors clear    删除全部本地错误记录";
export function errorCommand(agent, args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) return usage;
  if (args.length === 1 && args[0] === "clear") {
    const dir = directory(agent);
    for (const file of files(dir)) {
      const path = join(dir, file);
      if (regular(path)) unlinkSync(path);
    }
    return "已清除本地错误记录";
  }
  let days, json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--json" && !json) json = true;
    else if (args[i] === "--days" && days === undefined && /^\d{1,2}$/.test(args[i + 1])) days = Number(args[++i]);
    else throw Error(usage);
  }
  const report = errorReport(agent, days);
  return json ? JSON.stringify(report, null, 2) : formatReport(report);
}
