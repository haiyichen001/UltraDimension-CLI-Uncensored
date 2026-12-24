import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { agent, app, pkg } from "./profile.mjs";

// Visible prose excludes drafting scaffolding a model may leak into text
// blocks. Kept local instead of importing the built ultradimension
// runtime so this module also loads from an unbuilt source checkout.
function visibleText(raw) {
  return String(raw ?? "")
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
    .replace(/<analysis>[\s\S]*?<\/analysis>/gi, "")
    .replace(/<\/?(?:think|thinking|analysis)>/gi, "")
    .trim();
}

// UD 手机端: a loopback-first web client for the Pi RPC session running on
// this machine. The phone browser only renders messages and tool activity;
// every prompt executes through the local `ud --mode rpc` child with the
// user's own profile, models and tools. Android devices reach the same
// loopback server through `adb reverse` (emulator or USB), so nothing has
// to listen on the LAN unless the user explicitly picks --host 0.0.0.0.
const staticDir = join(app, "mobile");
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
};
const UI_METHODS = new Set(["select", "confirm", "input", "editor"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function tokenOk(provided, expected) {
  if (typeof provided !== "string" || !provided) return false;
  const a = Buffer.from(provided), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// One persistent Pi RPC child, prompts serialized through a queue. Events
// are normalized for the mobile client: user echo, assistant text per
// message_end, tool chips, errors, and a done marker per turn.
export class PiBridge {
  constructor({ entry, piArgs = [], env = process.env, cwd = process.cwd(), captureStderr = false, onEvent = () => {}, agentDir }) {
    this.entry = entry;
    this.piArgs = piArgs;
    this.env = env;
    this.cwd = cwd;
    this.captureStderr = captureStderr;
    this.onEvent = onEvent;
    // Session files for read-only history: explicit option, then the child's
    // own agent dir, then this profile's agent dir.
    this.agentDir = agentDir || env.PI_CODING_AGENT_DIR || agent;
    this.child = null;
    this.buffer = "";
    this.stderrTail = "";
    this.queue = [];
    this.current = null;
    this.seq = 0;
  }

  get busy() { return this.current !== null || this.queue.length > 0; }

  prompt(text) {
    const id = ++this.seq;
    const done = new Promise((resolve) => this.queue.push({ id, text, resolve }));
    this.pump();
    return { id, done };
  }

  async pump() {
    if (this.current || !this.queue.length) return;
    const turn = this.queue.shift();
    let finish;
    const settled = new Promise((resolve) => { finish = resolve; });
    // The RPC prompt id lets the bridge distinguish this turn's response
    // from other traffic and recognize commands that never start an agent.
    const promptId = "ud-mobile-" + turn.id;
    this.current = { id: turn.id, promptId, error: undefined, finish };
    this.onEvent({ type: "user", id: turn.id, text: turn.text });
    try {
      const child = this.ensure();
      child.stdin.write(JSON.stringify({ type: "prompt", id: promptId, message: turn.text }) + "\n");
      await settled;
    } catch (error) {
      this.onEvent({ type: "error", id: turn.id, message: String(error?.message || error) });
    }
    if (this.current?.error)
      this.onEvent({ type: "error", id: turn.id, message: this.current.error });
    this.current = null;
    turn.resolve();
    this.onEvent({ type: "done", id: turn.id });
    this.pump();
  }

  ensure() {
    if (this.child) return this.child;
    // A crashed child can leave a partial line in the buffer. The next
    // child's first line must start clean or both lines are unparseable and
    // the turn waiting on it never settles.
    this.buffer = "";
    const child = spawn(process.execPath, [this.entry, "--mode", "rpc", ...this.piArgs], {
      cwd: this.cwd, env: this.env, windowsHide: true,
      stdio: ["pipe", "pipe", this.captureStderr ? "pipe" : "inherit"],
    });
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      for (;;) {
        const newline = this.buffer.indexOf("\n");
        if (newline === -1) break;
        const line = this.buffer.slice(0, newline);
        this.buffer = this.buffer.slice(newline + 1);
        if (line.trim()) this.handleLine(line);
      }
    });
    if (this.captureStderr)
      child.stderr.on("data", (chunk) => { this.stderrTail = (this.stderrTail + chunk).slice(-4096); });
    const fail = (message) => {
      if (this.child === child) this.child = null;
      if (this.current) { this.current.error = message; this.current.finish(); }
    };
    child.on("error", (error) => fail("UD 进程启动失败：" + (error?.message || error)));
    child.on("exit", (code) => fail("UD 进程已退出（代码 " + code + "）"));
    // A write to a child that already exited fails with EPIPE; report it on
    // the current turn instead of letting the stream error go unhandled.
    child.stdin.on("error", (error) => fail("UD 进程输入失败：" + (error?.message || error)));
    return child;
  }

  handleLine(line) {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === "extension_ui_request") {
      // Interactive dialogs cannot be answered on the phone: cancel them so
      // the turn never blocks. Notifications are fire-and-forget on the RPC
      // side, so forward them to the client instead of dropping them.
      if (event.method === "notify") {
        this.onEvent({ type: "notify", id: this.current?.id, message: String(event.message ?? ""), notifyType: event.notifyType });
      } else if (UI_METHODS.has(event.method) && this.child) {
        this.child.stdin.write(JSON.stringify({ type: "extension_ui_response", id: event.id, cancelled: true }) + "\n");
      }
      return;
    }
    // The prompt response arrives at preflight. Disposition "handled" means
    // a slash/extension command ran without an agent turn, so no agent_end
    // will ever follow; "started"/"queued" turns end with agent_end below.
    if (event.type === "response" && this.current && event.id === this.current.promptId) {
      if (!event.success) {
        this.current.error = event.error || "提示发送失败";
        this.current.finish();
      } else if (event.command === "prompt" && event.data?.disposition === "handled") {
        this.current.finish();
      }
      return;
    }
    const id = this.current?.id;
    if (event.type === "tool_execution_start")
      this.onEvent({ type: "tool", id, toolId: event.toolCallId, toolName: event.toolName, status: "running" });
    else if (event.type === "tool_execution_end")
      this.onEvent({ type: "tool", id, toolId: event.toolCallId, toolName: event.toolName, status: event.isError ? "error" : "done" });
    else if (event.type === "message_end" && event.message?.role === "assistant") {
      const text = visibleText((event.message.content || [])
        .filter((b) => b.type === "text").map((b) => b.text).join(""));
      if (text) this.onEvent({ type: "assistant", id, text });
      if (event.message.stopReason === "error" && this.current)
        this.current.error = event.message.errorMessage || "模型请求失败";
    } else if (event.type === "agent_end" && this.current) {
      this.current.finish();
    }
  }

  // Read-only view of the newest local session file. The phone session is a
  // fresh RPC session, never a resume of this file, so concurrent writers
  // cannot corrupt it; the client labels the history as read-only.
  latestHistory(limit = 40) {
    try {
      const sessionsDir = join(this.agentDir, "sessions");
      let newest = null, newestTime = 0;
      for (const sub of readdirSync(sessionsDir, { withFileTypes: true })) {
        const dir = sub.isDirectory() ? join(sessionsDir, sub.name) : sessionsDir;
        const names = sub.isDirectory() ? readdirSync(dir) : [sub.name];
        for (const name of names) {
          if (!name.endsWith(".jsonl")) continue;
          const file = join(dir, name);
          const time = statSync(file).mtimeMs;
          if (time > newestTime) { newestTime = time; newest = file; }
        }
      }
      if (!newest) return [];
      const items = [];
      for (const line of readFileSync(newest, "utf8").split("\n")) {
        if (!line.trim()) continue;
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        const message = entry?.message;
        if (entry?.type !== "message" || (message?.role !== "user" && message?.role !== "assistant")) continue;
        const raw = typeof message.content === "string" ? message.content
          : (message.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
        const text = visibleText(raw);
        if (text) items.push({ role: message.role, text: text.slice(0, 4000) });
      }
      return items.slice(-limit);
    } catch { return []; }
  }

  close() {
    this.queue.length = 0;
    if (this.child) {
      try { this.child.stdin.end(); } catch { /* already gone */ }
      this.child.kill();
      this.child = null;
    }
    this.current = null;
  }
}

export function createMobileServer({
  port = 18765, host = "127.0.0.1", token = randomBytes(16).toString("hex"),
  entry = join(app, "ud.mjs"), piArgs = [], env = process.env, cwd = process.cwd(),
  captureStderr = false, agentDir,
} = {}) {
  const clients = new Set();
  const broadcast = (event) => {
    const line = "data: " + JSON.stringify(event) + "\n\n";
    for (const res of clients) { try { res.write(line); } catch { /* dropped below */ } }
  };
  const bridge = new PiBridge({ entry, piArgs, env, cwd, captureStderr, agentDir, onEvent: broadcast });

  const authorized = (req, url) =>
    tokenOk(req.headers["x-ud-token"] || url.searchParams.get("t") || "", token);

  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const sendJson = (status, body) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && STATIC[url.pathname]) {
      const [name, type] = STATIC[url.pathname];
      const file = join(staticDir, name);
      if (!existsSync(file)) return sendJson(404, { error: "not found" });
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      return res.end(readFileSync(file));
    }
    if (url.pathname === "/api/status" && req.method === "GET") {
      if (!authorized(req, url)) return sendJson(401, { error: "unauthorized" });
      return sendJson(200, { version: pkg.version, busy: bridge.busy, queued: bridge.queue.length });
    }
    if (url.pathname === "/api/prompt" && req.method === "POST") {
      if (!authorized(req, url)) return sendJson(401, { error: "unauthorized" });
      const chunks = [];
      let size = 0;
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > 1_000_000) req.destroy();
        else chunks.push(chunk);
      });
      req.on("end", () => {
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { return sendJson(400, { error: "invalid json" }); }
        const message = typeof body?.message === "string" ? body.message.trim() : "";
        if (!message) return sendJson(400, { error: "message required" });
        if (message.length > 20000) return sendJson(400, { error: "message too long (max 20000 characters)" });
        const turn = bridge.prompt(message);
        sendJson(202, { ok: true, id: turn.id });
      });
      return;
    }
    if (url.pathname === "/api/events" && req.method === "GET") {
      if (!authorized(req, url)) return sendJson(401, { error: "unauthorized" });
      res.writeHead(200, {
        "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive",
      });
      clients.add(res);
      res.write("data: " + JSON.stringify({ type: "ready", version: pkg.version }) + "\n\n");
      const history = bridge.latestHistory();
      if (history.length)
        res.write("data: " + JSON.stringify({
          type: "history", items: history,
          label: "本机最近会话（只读）· 手机端为独立新会话",
        }) + "\n\n");
      const heartbeat = setInterval(() => { try { res.write(": ping\n\n"); } catch { /* closed */ } }, 15000);
      req.on("close", () => { clearInterval(heartbeat); clients.delete(res); });
      return;
    }
    sendJson(404, { error: "not found" });
  });

  return {
    server, bridge, token, host,
    get port() { return server.address()?.port ?? port; },
    listen() {
      return new Promise((resolvePromise, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => resolvePromise({ port: server.address().port }));
      });
    },
    async close() {
      for (const res of clients) { try { res.end(); } catch { /* already gone */ } }
      clients.clear();
      bridge.close();
      await new Promise((resolvePromise) => server.close(() => resolvePromise()));
    },
  };
}

function parseMobileArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // Keep an empty inline value ("--token=") visible so it is rejected
    // below instead of silently consuming the next argument or a random token.
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const inline = eq === -1 ? undefined : arg.slice(eq + 1);
    const value = () => inline ?? args[++i];
    if (name === "--port") options.port = Number(value());
    else if (name === "--host") options.host = value();
    else if (name === "--token") {
      const token = value() ?? "";
      if (!token) throw Error("--token 不能为空");
      options.token = token;
    }
    else throw Error("未知参数 " + arg + "。用法：ud mobile [--port 18765] [--host 127.0.0.1] [--token <令牌>]");
  }
  if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535))
    throw Error("--port 需要 0 到 65535 的整数");
  return options;
}

export async function mobile(args = [], options = {}) {
  const { port = 18765, host = "127.0.0.1", token } = { ...parseMobileArgs(args), ...options };
  const instance = createMobileServer({ ...options, port, host, token: token || randomBytes(16).toString("hex") });
  const { port: actual } = await instance.listen();
  // For a LAN bind, print a reachable address instead of loopback.
  const lanHost = Object.values(networkInterfaces()).flat()
    .find((a) => a && !a.internal && a.family === "IPv4")?.address;
  const displayHost = (host === "0.0.0.0" || host === "::") && lanHost ? lanHost : host === "0.0.0.0" ? "127.0.0.1" : host;
  const url = "http://" + displayHost + ":" + actual + "/?t=" + instance.token;
  console.log("UD 手机端 " + url);
  console.log("在手机浏览器打开上方地址。安卓模拟器或 USB 连接：adb reverse tcp:" + actual +
    " tcp:" + actual + " 后打开同一地址。按 Ctrl+C 停止。");
  if (!LOOPBACK_HOSTS.has(host))
    console.log("警告：监听地址不是本机回环，令牌会随链接发送，请只在可信网络使用。");
  await new Promise((resolvePromise) => {
    const shutdown = () => { instance.close().then(resolvePromise, resolvePromise); };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}
