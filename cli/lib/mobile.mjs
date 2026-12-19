import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { app, pkg } from "./profile.mjs";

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
  constructor({ entry, piArgs = [], env = process.env, cwd = process.cwd(), captureStderr = false, onEvent = () => {} }) {
    this.entry = entry;
    this.piArgs = piArgs;
    this.env = env;
    this.cwd = cwd;
    this.captureStderr = captureStderr;
    this.onEvent = onEvent;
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
    return done;
  }

  async pump() {
    if (this.current || !this.queue.length) return;
    const turn = this.queue.shift();
    let finish;
    const settled = new Promise((resolve) => { finish = resolve; });
    this.current = { id: turn.id, error: undefined, finish };
    this.onEvent({ type: "user", id: turn.id, text: turn.text });
    try {
      const child = this.ensure();
      child.stdin.write(JSON.stringify({ type: "prompt", message: turn.text }) + "\n");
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
    return child;
  }

  handleLine(line) {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === "extension_ui_request") {
      // No interactive dialogs on mobile: cancel anything that would block
      // the turn waiting for an answer the phone cannot give.
      if (UI_METHODS.has(event.method) && this.child)
        this.child.stdin.write(JSON.stringify({ type: "extension_ui_response", id: event.id, cancelled: true }) + "\n");
      return;
    }
    const id = this.current?.id;
    if (event.type === "tool_execution_start")
      this.onEvent({ type: "tool", id, toolName: event.toolName, status: "running" });
    else if (event.type === "tool_execution_end")
      this.onEvent({ type: "tool", id, toolName: event.toolName, status: event.isError ? "error" : "done" });
    else if (event.type === "message_end" && event.message?.role === "assistant") {
      const text = (event.message.content || [])
        .filter((b) => b.type === "text").map((b) => b.text).join("");
      if (text.trim()) this.onEvent({ type: "assistant", id, text });
      if (event.message.stopReason === "error" && this.current)
        this.current.error = event.message.errorMessage || "模型请求失败";
    } else if (event.type === "agent_end" && this.current) {
      this.current.finish();
    }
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
  captureStderr = false,
} = {}) {
  const clients = new Set();
  const broadcast = (event) => {
    const line = "data: " + JSON.stringify(event) + "\n\n";
    for (const res of clients) { try { res.write(line); } catch { /* dropped below */ } }
  };
  const bridge = new PiBridge({ entry, piArgs, env, cwd, captureStderr, onEvent: broadcast });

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
        if (!message || message.length > 20000) return sendJson(400, { error: "message required" });
        bridge.prompt(message);
        sendJson(202, { ok: true });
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
    const [name, inline] = arg.startsWith("--") ? arg.split(/=(.*)/s).filter(Boolean) : [arg];
    const value = () => inline ?? args[++i];
    if (name === "--port") options.port = Number(value());
    else if (name === "--host") options.host = value();
    else if (name === "--token") options.token = value();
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
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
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
