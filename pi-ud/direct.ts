import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { provider } from "./core.ts";

// pi-ai ships as an ESM-only package, so require.resolve refuses it. Locate
// the OpenAI-compatible adapter file with the same node_modules lookup Node
// itself would run from the Pi package: nested under the Pi package (global
// install) or hoisted beside it (workspace layout) both resolve.
export function piAiAdapterPath(packageDir: string): string | undefined {
  const tail = ["@earendil-works", "pi-ai", "dist", "api", "openai-completions.js"];
  for (let dir = packageDir; ; ) {
    const candidates = [
      join(dir, "node_modules", ...tail),
      join(dir, ...tail),
    ];
    for (const candidate of candidates) if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export const directApi = "ud-ssh-completions";
type Direct = { ssh_host: string; chat_url: string; model: string };

// Only the single, local, unauthenticated UD profile installed by this project
// may use this transport. Pin it to the user's existing SSH alias and endpoint.
export function directConfig(
  input: Direct,
  profile: { baseUrl: string; api: string; apiKey: string; models: { id: string }[] },
): Direct {
  const { ssh_host, chat_url, model } = input;
  if (typeof ssh_host !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(ssh_host))
    throw Error("SSH 直连需要有效的本机 OpenSSH 别名");
  const url = new URL(chat_url);
  if (
    url.protocol !== "http:" ||
    !isIPv4(url.hostname) ||
    !url.hostname.startsWith("127.") ||
    !url.port ||
    url.username ||
    url.password ||
    url.href !== url.origin + "/v1/chat/completions" ||
    url.href !== chat_url ||
    profile?.baseUrl + "/chat/completions" !== chat_url ||
    profile.api !== "openai-completions" ||
    profile.apiKey !== "local" ||
    !model ||
    profile.models?.length !== 1 ||
    profile.models[0].id !== model
  )
    throw Error("SSH 直连配置与已有 Pi UD 回环地址或模型不一致");
  return { ssh_host, chat_url, model };
}

// OpenSSH for Windows can end a dropped stream with just "Connection
// reset". Pi recognizes ECONNRESET and "reset by peer", but not this form.
// Normalize the transport error and leave budget, backoff and abort to Pi.
export function sshFailure(code: number | null, detail: string) {
  const original = "SSH 模型请求失败（退出码 " + code + "）" + detail;
  if (
    code !== 255 ||
    /permission denied|host key verification failed|bad configuration|authentication failed|remote host identification has changed/iu.test(
      detail,
    )
  )
    return new Error(original);
  const kind = /\bconnection reset(?: by peer)?\s*$/imu.test(detail)
    ? "ECONNRESET"
    : /\bbroken pipe\s*$/imu.test(detail)
      ? "EPIPE"
      : "";
  return kind ? Object.assign(new Error(kind + " " + original), { code: kind }) : new Error(original);
}

export function directFetch(config: Direct): typeof fetch {
  return async (input, init) => {
    const req = new Request(input, init);
    if (req.method !== "POST" || req.url !== config.chat_url) throw Error("SSH 直连只接受当前模型的聊天请求");
    const body = await req.text();
    if (JSON.parse(body).model !== config.model) throw Error("SSH 直连请求的模型不匹配");
    req.signal.throwIfAborted();
    // One foreground request, no listener, no forwarding, no API credentials
    // or prompt text on the command line. Stream the response as SSE.
    const child = spawn(
      "ssh",
      [
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ClearAllForwardings=yes",
        "--",
        config.ssh_host,
        "curl",
        "--disable",
        "--silent",
        "--show-error",
        "--no-buffer",
        "--fail-with-body",
        "--noproxy",
        "'*'",
        "-H",
        "'Content-Type: application/json'",
        "--data-binary",
        "@-",
        config.chat_url,
      ],
      { signal: req.signal, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let errors = "";
    const done = once(child, "close").then(
      ([code]) => code,
      (err) => {
        errors += String(err);
        return -1;
      },
    );
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      errors += chunk;
    });
    child.stdin.on("error", (err) => {
      errors += String(err);
    });
    child.stdin.end(body);
    async function* stream() {
      try {
        for await (const chunk of child.stdout) yield chunk;
        const code = await done;
        req.signal.throwIfAborted();
        if (code !== 0) throw sshFailure(code, errors);
      } finally {
        if (child.exitCode === null && !child.killed) child.kill();
      }
    }
    return new Response(Readable.toWeb(Readable.from(stream(), { objectMode: false })) as ReadableStream, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
}

export async function registerDirect(pi: ExtensionAPI, agentDir: string, packageDir: string) {
  const file = join(agentDir, "ud", "direct.json");
  if (!existsSync(file)) return;
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  const profile = read(join(agentDir, "models.json")).providers[provider];
  const config = directConfig(read(file), profile);
  const request = directFetch(config);
  // Use Pi's own OpenAI adapter so request hooks, tools and cancellation stay intact.
  const adapter = piAiAdapterPath(packageDir);
  if (!adapter) throw Error("SSH 直连需要 pi-ai 的 openai-completions 适配器，但当前安装中找不到它");
  const { streamSimple } = await import(pathToFileURL(adapter).href);
  pi.registerProvider(provider, {
    api: directApi,
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    models: [
      {
        ...profile.models[0],
        api: directApi,
        compat: profile.compat,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    streamSimple(model, ctx, opts) {
      return streamSimple({ ...model, api: "openai-completions" }, ctx, { ...opts, fetch: request });
    },
  });
}
