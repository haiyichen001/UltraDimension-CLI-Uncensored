/** Optional transport for an unmodified, frozen RPC runner. No listener or background worker. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Readable } from "node:stream";
import { isIPv4 } from "node:net";

const host = process.env.PI_WEB_SSH;
const base = new URL(process.env.PI_WEB_SSH_BASE);
const fallback = globalThis.fetch;
if (
  !host ||
  !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) ||
  base.protocol !== "http:" ||
  !isIPv4(base.hostname) ||
  !base.hostname.startsWith("127.") ||
  !base.port ||
  base.username ||
  base.password ||
  base.pathname !== "/v1" ||
  base.search ||
  base.hash
)
  throw Error("需要 SSH 别名与对应的本机模型 API 地址");

const sshFetch = async (input, init) => {
  const url = new URL(input.url || input);
  if (url.origin !== base.origin) return fallback(input, init);
  const req = new Request(input, init);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(
      (url.pathname === "/v1/models" && req.method === "GET") ||
      (url.pathname === "/v1/chat/completions" && req.method === "POST")
    )
  )
    throw Error("SSH 评测仅开放列举模型和聊天接口");
  const data = req.method === "POST" ? Buffer.from(await req.arrayBuffer()) : undefined;
  req.signal.throwIfAborted();
  // This server accepts local HTTP without a key. Never forward credentials to command arguments.
  const child = spawn(
    "ssh",
    [
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "ServerAliveInterval=10",
      "--",
      host,
      "curl",
      "--disable",
      "--include",
      "--no-buffer",
      "--silent",
      "--show-error",
      "--noproxy",
      "'*'",
      ...(data ? ["-H", "'Content-Type: application/json'", "--data-binary", "@-"] : []),
      "'" + url.href + "'",
    ],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  );
  const done = once(child, "close").catch(() => [-1]);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (s) => {
    stderr += s;
  });
  child.stdin.on("error", () => {});
  child.stdin.end(data);
  const abort = () => {
    if (child.exitCode === null) child.kill();
  };
  req.signal.addEventListener("abort", abort, { once: true });
  done.then(() => req.signal.removeEventListener("abort", abort));
  const iterator = child.stdout[Symbol.asyncIterator]();
  async function check() {
    const [code] = await done;
    if (code !== 0) throw Error("Connection error. SSH " + code + " " + stderr.trim());
  }
  try {
    let bytes = Buffer.alloc(0),
      status,
      headers;
    do {
      while (bytes.indexOf("\r\n\r\n") < 0) {
        const chunk = await iterator.next();
        if (chunk.done) {
          await check();
          throw Error("Connection error. SSH 无 HTTP 头");
        }
        bytes = Buffer.concat([bytes, chunk.value]);
        if (bytes.indexOf("\r\n\r\n") < 0 && bytes.length > 65536)
          throw Error("Connection error. HTTP 头过长");
      }
      const pos = bytes.indexOf("\r\n\r\n");
      const [first, ...parts] = bytes.subarray(0, pos).toString("latin1").split("\r\n");
      bytes = bytes.subarray(pos + 4);
      status = Number(first.split(/\s+/)[1]);
      headers = new Headers();
      for (const line of parts) {
        const j = line.indexOf(":");
        if (j > 0 && !/^(connection|transfer-encoding)$/i.test(line.slice(0, j)))
          headers.append(line.slice(0, j), line.slice(j + 1).trim());
      }
    } while (status === 100);
    async function* stream() {
      try {
        if (bytes.length) yield bytes;
        for (;;) {
          const chunk = await iterator.next();
          if (chunk.done) break;
          yield chunk.value;
        }
        await check();
      } finally {
        abort();
      }
    }
    return new Response(Readable.toWeb(Readable.from(stream(), { objectMode: false })), { status, headers });
  } catch (e) {
    abort();
    throw e;
  }
};
// Pi installs its own Undici globals during synchronous CLI startup.
if (process.argv.includes("rpc"))
  setImmediate(() => {
    globalThis.fetch = sshFetch;
  });
else globalThis.fetch = sshFetch;
