import { readFileSync, existsSync, mkdirSync, copyFileSync, renameSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { isLoopback, provider } from "./core.ts";
import { directConfig } from "./direct.ts";
import { checkCatalog } from "./endpoint.ts";

const args = process.argv.slice(2);
if (args.some(arg => arg.startsWith("--") && !["--extension-only","--ssh-direct","--config-only"].includes(arg)))
  throw Error("请指定 --extension-only、--ssh-direct 或本机回环地址和模型 ID");
const direct = args.length === 1 && args[0] === "--ssh-direct";
if (args.includes("--ssh-direct") && !direct) throw Error("--ssh-direct 需单独使用");
const extensionOnly = direct || (args.length === 1 && args[0] === "--extension-only");
if (args.includes("--extension-only") && !extensionOnly) throw Error("--extension-only 需单独使用");
async function checkModel() {
  const [baseUrl, model] = args.filter((a) => !a.startsWith("--"));
  if (!baseUrl || !model) throw Error("node pi-ud/install.mjs <回环地址/v1> <模型 ID> [--config-only]");
  const url = new URL(baseUrl);
  if (
    url.protocol !== "http:" ||
    !isLoopback(url) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/v1\/?$/.test(url.pathname)
  )
    throw Error("只接受本机回环地址的 /v1 接口。");
  async function check(path) {
    const response = await fetch(url.origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(response.status + " " + (await response.text()));
    return response.json();
  }
  await checkCatalog(provider, url.origin + "/v1", model);
  const contextWindow = (await check("/props")).default_generation_settings?.n_ctx;
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 4096) throw Error("无法确认上下文窗口");
  return { url, model, contextWindow };
}
const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const project = dirname(import.meta.dirname);
const backups = join(project, "benchmarks", "local", "backups", new Date().toISOString().replace(/:/g, "-"));
function config(file) {
  const path = join(root, file);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) : {};
}
function save(file, content) {
  const path = join(root, file);
  const before = existsSync(path) && readFileSync(path, "utf8");
  if (before === content) return;
  if (before !== false) {
    mkdirSync(dirname(join(backups, file)), { recursive: true });
    copyFileSync(path, join(backups, file));
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
  console.log("更新", file);
}
const selected = extensionOnly ? undefined : await checkModel();
const transport = direct
  ? directConfig(
      JSON.parse(
        readFileSync(join(project, "work", "dolphin_chat.local.json"), "utf8").replace(/^\uFEFF/, ""),
      ),
      config("models.json").providers?.[provider],
    )
  : undefined;
if (!args.includes("--config-only")) {
  const files = [
    "browser.ts",
    "browser.py",
    "brain-index.py",
    "re-triage.py",
    "re-sample.py",
    "binary.py",
    "net.py",
    "probe.ts",
    "probe-window.ts",
    "reprobe.ts",
    "reprobe-tool.ts",
    "arsenal-bin.ts",
    "re.ts",
    "re-pe.ts",
    "re-elf.ts",
    "patch.ts",
    "patch-tool.ts",
    "patch-io.ts",
    "patch-core.ts",
    "patch-format.ts",
    "direct.ts",
    "endpoint.ts",
    "work.ts",
    "tool-loop.ts",
    "test-runs.ts",
    "core.ts",
    "index.ts",
    "bench.mts",
    "cases.json",
    "package.json",
    "pi-run.mts",
    "score.ts",
    "verify.mts",
  ];
  const contents = files.map((f) => readFileSync(join(import.meta.dirname, f), "utf8"));
  for (const [n, file] of files.entries()) save(join("extensions", "ultradimension", file), contents[n]);
  save(join("ud", "project.json"), JSON.stringify({ project }, null, 2) + "\n");
  if (transport) save(join("ud", "direct.json"), JSON.stringify(transport, null, 2) + "\n");
}
if (selected) {
  const { url, model, contextWindow } = selected;
  const cfg = config("models.json"),
    settings = config("settings.json");
  cfg.providers ??= {};
  cfg.providers[provider] = {
    name: "UltraDimension Local",
    api: "openai-completions",
    apiKey: "local",
    baseUrl: url.origin + "/v1",
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      maxTokensField: "max_tokens",
      supportsUsageInStreaming: true,
    },
    models: [
      {
        id: model,
        name: model,
        reasoning: false,
        input: ["text"],
        contextWindow,
        maxTokens: Math.min(16384, Math.floor(contextWindow / 2)),
      },
    ],
  };
  settings.defaultProvider = provider;
  settings.defaultModel = model;
  save("models.json", JSON.stringify(cfg, null, 2) + "\n");
  save("settings.json", JSON.stringify(settings, null, 2) + "\n");
  console.log(provider + "/" + model, contextWindow);
}
if (existsSync(backups)) console.log("旧配置备份", backups);
