import { createHash, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { json, save } from "./runtime.mjs";
import { provider } from "../core.ts";
import { checkEndpoint } from "../endpoint.ts";

export const repo = join(import.meta.dirname, "..", "..");
export const sha = (data) => createHash("sha256").update(data).digest("hex");
const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const extensions = { ultradimension: "pi-ud", "pi-web": "pi-web" };
const tracked = /\.(?:py|ts|mts|json|ps1|mjs)$/u;
export function fingerprint(agent, output) {
  const hashes = {},
    all = {};
  for (const [name, project] of Object.entries(extensions)) {
    const dir = join(agent, "extensions", name);
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((f) => f.isFile() && tracked.test(f.name))
      .map((f) => f.name)
      .sort();
    if (!files.includes("index.ts") || !files.includes("package.json")) throw Error(name + " 扩展不完整");
    const parts = [];
    for (const file of files) {
      const path = join(dir, file),
        data = read(path);
      if (file !== "runtime.json") {
        const source = join(repo, project, file);
        if (!existsSync(source) || data !== read(source))
          throw Error(name + "/" + file + " 与仓库不同，先核对扩展安装版本");
        parts.push([file, sha(data)]);
      }
      all[name + "/" + file] = sha(data);
      if (output) {
        const dest = join(output, "extensions", name, file);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(path, dest);
      }
    }
    hashes[name] = sha(JSON.stringify(parts));
  }
  const ud = /export const revision\s*=\s*"([^"]+)"/u.exec(
    read(join(agent, "extensions", "ultradimension", "core.ts")),
  )?.[1];
  if (!ud) throw Error("无法识别 Pi UD 版本");
  return { ud, web: hashes["pi-web"].slice(0, 12), extensions: sha(JSON.stringify(all)) };
}

export function changes(markdown, from, to) {
  const sections = markdown.split(/^## (?=\[?\d+\.)/mu).slice(1);
  const start = sections.findIndex((s) => s.startsWith("[" + to + "]") || s.startsWith(to + " "));
  const end =
    from === to
      ? start + 1
      : sections.findIndex((s) => s.startsWith("[" + from + "]") || s.startsWith(from + " "));
  const result = [];
  if (start < 0) return ["未找到该版本的更新日志标题，需人工核对"];
  const list = sections.slice(start, end > start ? end : start + 1);
  if (from !== to && end < 0) result.push("日志未覆盖原版本，以下只分析目标版本");
  for (const section of list) {
    let breaking = false;
    const [heading, ...lines] = section.split("\n");
    for (const line of lines) {
      if (/^### /u.test(line)) breaking = /breaking|removed|migration/iu.test(line);
      if (!/^[-*] /u.test(line)) continue;
      const category = breaking
        ? "破坏性变更"
        : /compac|context window/iu.test(line)
          ? "上下文"
          : /extensions?|agent_|turn_end|tool_call|tool_result|before_agent_start|session_|registerTool/iu.test(
                line,
              )
            ? "扩展事件"
            : /\brpc\b|tool call|tool use|provider/iu.test(line)
              ? "工具与模型"
              : "";
      if (category)
        result.push(
          heading.split(" ")[0] + " " + category + " " + line.slice(2).replace(/[\x00-\x1f\x7f]/gu, ""),
        );
    }
  }
  return result;
}

// Check only the APIs referenced by these extensions. The real CLI and
// model probes below also check runtime behavior beyond the declarations.
export function interfacesUsed(home, agent) {
  const declaration = read(join(home, "dist", "core", "extensions", "types.d.ts"));
  const code = Object.keys(extensions)
    .map((n) => read(join(agent, "extensions", n, "index.ts")))
    .join("\n");
  const hooks = [...new Set(Array.from(code.matchAll(/\bpi\.on\("(\w+)"/gu), (m) => m[1]))];
  if (!hooks.length) throw Error("未识别到扩展事件，检查 pi.on 注册方式");
  const missing = hooks.filter((h) => !declaration.includes('"' + h + '"'));
  for (const method of [
    "registerProvider",
    "registerCommand",
    "registerTool",
    "getActiveTools",
    "setActiveTools",
    "isProjectTrusted",
    "systemPromptOptions",
  ])
    if (!declaration.includes(method)) missing.push(method);
  if (missing.length) throw Error("新版扩展 API 缺少 " + missing.join(", ") + "，请适配事件或工具注册接口");
  return hooks;
}

export function exec(file, args, options = {}) {
  const result = spawnSync(file, args, {
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(
      [file + " 退出 " + (result.signal ?? result.status), result.stderr, result.stdout]
        .filter(Boolean)
        .join("\n"),
    );
  return result.stdout?.trim() ?? "";
}

export function isolatedEnv(testHome, home) {
  const env = {};
  for (const [k, v] of Object.entries(process.env))
    if (
      /^(?:path|pathext|appdata|localappdata|systemroot|windir|comspec|home|userprofile|homedrive|homepath|programdata|programfiles(?:\(x86\))?|systemdrive|tmp|temp|lang|playwright_browsers_path|ssh_auth_sock|term)$/iu.test(
        k,
      )
    )
      env[k] = v;
  return {
    ...env,
    PI_CODING_AGENT_DIR: testHome,
    UD_PI_HOME: home,
    PI_SKIP_VERSION_CHECK: "1",
    NO_COLOR: "1",
  };
}

export function prepareProfile(agent, testHome) {
  const { defaultProvider: id, defaultModel: model } = json(join(agent, "settings.json"));
  if (id !== provider) throw Error("升级验证需要专用的本机评测配置");
  const providers = json(join(agent, "models.json")).providers;
  const selected = providers[id];
  if (!selected?.models?.some((m) => m.id === model)) throw Error("找不到已配置的默认模型");
  checkEndpoint(id, selected.baseUrl);
  const { name, baseUrl, models, api, compat } = selected;
  const active = { [id]: { name, baseUrl, models, api, compat, apiKey: "local" } };
  save(join(testHome, "settings.json"), {
    defaultProvider: id,
    defaultModel: model,
    retry: { enabled: false },
  });
  save(join(testHome, "models.json"), { providers: active });
  const direct = join(agent, "ud", "direct.json");
  if (existsSync(direct)) {
    mkdirSync(join(testHome, "ud"), { recursive: true });
    copyFileSync(direct, join(testHome, "ud", "direct.json"));
  }
  return { id, model };
}
export function regression(env, cwd) {
  const opts = { cwd, env: { ...env, PI_WEB_TEST_OCR: "1" }, timeout: 240000 };
  const out = exec(
    process.execPath,
    [
      "--test",
      "--test-concurrency=1",
      "--test-reporter=spec",
      ...[
        "pi-ud/upgrade/update.test.mjs",
        "pi-ud/test/core.test.mts",
        "pi-ud/test/pi.test.mts",
        "pi-web/library.test.mts",
        "pi-web/extension.test.mts",
        "pi-web/knowledge.test.mts",
        "pi-web/knowledge.e2e.mts",
      ].map((s) => join(repo, s)),
    ],
    opts,
  );
  const count = Number(out.match(/\bpass (\d+)\s*$/mu)?.[1]);
  if (!count || !/\bskipped 0\s*$/mu.test(out)) throw Error("Node 测试未完整执行\n" + out);
  const python = json(join(env.PI_CODING_AGENT_DIR, "extensions", "pi-web", "runtime.json")).python;
  const py = exec(
    python,
    [
      "-B",
      "-X",
      "utf8",
      "-c",
      "import sys,unittest,yaml;sys.path.insert(0,sys.argv[1]);s=unittest.defaultTestLoader.discover(sys.argv[1],pattern='test_*.py');r=unittest.TextTestRunner(stream=sys.stdout).run(s);sys.exit(not (r.wasSuccessful() and r.testsRun and not r.skipped))",
      join(repo, "pi-web"),
    ],
    opts,
  );
  const pythonTests = Number(py.match(/Ran (\d+) tests/u)?.[1]);
  if (!pythonTests) throw Error("Python 测试未完整执行\n" + py);
  exec(process.execPath, [join(repo, "pi-ud", "test", "browser.mts")], opts);
  return { node: count, python: pythonTests, browser: "Firefox" };
}

export async function probe(cli, env, cwd, profile) {
  const token = randomUUID().slice(0, 12);
  writeFileSync(join(cwd, "sample.txt"), "校验代号 " + token, { flag: "wx" });
  // Keep all tools registered to test compatibility but allow only the
  // generated sample to be read during the real provider request.
  const scope = join(env.PI_CODING_AGENT_DIR, "sample-only.ts");
  writeFileSync(
    scope,
    `export default function testScope(pi) {
    pi.on("tool_call", e => {
      if (e.toolName !== "read" || e.input.path !== "sample.txt")
        return {block:true,terminate:true,reason:"验证只允许读取 sample.txt"};
    });
  }`,
    { flag: "wx" },
  );
  const child = spawn(
    process.execPath,
    [
      cli,
      "--mode",
      "rpc",
      "--no-session",
      "--no-context-files",
      "--no-mcp",
      "--no-skills",
      "--no-prompt-templates",
      "-e",
      scope,
      "--tools",
      "read,web_*,docs_lookup,knowledge_lookup,browser_local",
    ],
    {
      cwd,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 150000,
    },
  );
  const ended = once(child, "close");
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (s) => (errors += s));
  child.stdin.on("error", () => {});
  async function send(type, message) {
    const id = randomUUID();
    child.stdin.write(JSON.stringify({ type, id, message }) + "\n");
    let reply,
      settled = false,
      summary = "",
      answer = "",
      readOK = false;
    for (;;) {
      const line = await lines.next();
      if (line.done) throw Error("Pi RPC 提前退出 " + errors);
      const e = JSON.parse(line.value);
      if (e.type === "extension_error") throw Error("扩展加载失败 " + (e.error || line.value));
      if (e.type === "extension_ui_request" && e.method === "notify") {
        if (e.notifyType === "error") throw Error(e.message);
        summary += e.message;
      }
      if (e.type === "response" && e.id === id) {
        if (!e.success) throw Error(e.error);
        reply = e;
      }
      if (e.type === "tool_execution_start" && (e.toolName !== "read" || e.args.path !== "sample.txt"))
        throw Error("模型调用了非预期工具或路径 " + e.toolName);
      if (
        e.type === "tool_execution_end" &&
        e.toolName === "read" &&
        !e.isError &&
        JSON.stringify(e.result).includes(token)
      )
        readOK = true;
      if (e.type === "message_end" && e.message.role === "assistant") {
        if (e.message.stopReason === "error") throw Error(e.message.errorMessage);
        answer = e.message.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("");
      }
      if (e.type === "agent_settled") settled = true;
      if (reply && (reply.data?.disposition !== "started" || settled))
        return { data: reply.data, summary, answer, readOK };
    }
  }
  try {
    const model = (await send("get_state")).data.model;
    if (model?.provider !== profile.id || model?.id !== profile.model)
      throw Error("隔离会话没有选中期望模型");
    const commands = (await send("get_commands")).data.commands.map((c) => c.name);
    if (!commands.includes("ud") || !commands.includes("web")) throw Error("Pi UD / Pi Web 命令未全部注册");
    const ud = (await send("prompt", "/ud status")).summary;
    const web = (await send("prompt", "/web status")).summary;
    if (
      !ud.includes("UltraDimension") ||
      !ud.includes("browser_local") ||
      !["web_search", "web_open", "docs_lookup", "knowledge_lookup"].every((t) => web.includes(t))
    )
      throw Error("扩展或工具未激活\n" + ud + "\n" + web);
    const reply = await send("prompt", "仅调用 read 工具，读取当前目录 sample.txt。只回复其中的校验代号。");
    if (!reply.readOK || !reply.answer.includes(token))
      throw Error("实际模型未读到并返回临时文件中的随机代号");
  } finally {
    child.stdin.end();
    if (child.exitCode === null && !child.killed) {
      const timer = setTimeout(() => child.kill(), 4000);
      try {
        await ended;
      } finally {
        clearTimeout(timer);
      }
    }
    lines.return?.();
  }
}
