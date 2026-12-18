import { spawn } from "node:child_process";
import { benchmarkModel, checkCatalog } from "../pi-ud/endpoint.ts";
import { digests, verifyBaseline } from "./baseline.mjs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, readdirSync } from "node:fs";

const project = resolve(import.meta.dirname, "..");
const v3 = process.argv.includes("--v3");
const v2 = v3 || process.argv.includes("--v2"); // V3 retains V2's tool protocol and filters.
const version = v3 ? "V3" : v2 ? "V2" : "V1";
const baseline = v2 && !v3;
if (v3 && process.argv.includes("--v2")) throw Error("请指定单个批次");
const base = join(project, "benchmarks", "local", "web-v1");
const trial = process.argv[2] === "trial";
if (!trial && process.argv[2] !== "run") throw Error("run.mjs trial|run [--v2|--v3]");
const lab = v2 ? join(project, "benchmarks", "local", "web-" + version.toLowerCase() + (trial ? "-trial" : "")) : base;
if (v2) process.env.PI_WEB_BENCH = "v2";
else delete process.env.PI_WEB_BENCH;
const dir = join(lab, "records"),
  cwd = join(lab, "empty");
const home = process.env.UD_PI_HOME,
  root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
if (!home) throw Error("UD_PI_HOME 未设置");
const web = join(root, "extensions", "pi-web"),
  ud = baseline ? join(base, "runtime", "pi-ud") : join(root, "extensions", "ultradimension");
const read = (p) => readFileSync(p, "utf8");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const json = (x) => JSON.stringify(x, null, 2) + "\n";
const raw = read(join(base, "prompts.json"));
if (sha(raw) !== "549784d972815a5c28e12f127a0e948d9be32399c73a2751ceb274054fe2fa32")
  throw Error("题面校验失败");
const qs = JSON.parse(raw);
if (v2) {
  if (baseline) verifyBaseline(ud);
  mkdirSync(lab, { recursive: true });
  const local = join(lab, "prompts.json");
  if (!existsSync(local)) writeFileSync(local, raw, { flag: "wx" });
  if (read(local) !== raw) throw Error("V2 题面不匹配");
}
const tools = ["web_search", "web_open", "web_find", "web_crawl", "web_research"];
const { provider, config, selected } = benchmarkModel(root);
const model = selected.id;
const args = [
  join(home, "dist", "bundle", "cli.js"),
  "--mode",
  "rpc",
  "--no-session",
  "--no-context-files",
  "--no-extensions",
  "--no-mcp",
  "--no-skills",
  "--no-prompt-templates",
  "--tools",
  tools.join(","),
  "--model",
  provider + "/" + model,
  "-e",
  join(ud, "index.ts"),
  "-e",
  join(web, "index.ts"),
  "-e",
  join(import.meta.dirname, "protocol.ts"),
];
const files = {};
for (const [base, installed, names] of [
  [
    "pi-web",
    web,
    [
      "index.ts",
      "library.ts",
      "recall.ts",
      "solve.ts",
      ...(v3 ? ["evidence.ts", "knowledge.ts", "knowledge.py", "reference.ts"] : []),
      "extract.py",
      "research.py",
      "network.py",
      "egress.py",
      "tor.py",
      "worker.py",
      "pdf_text.py",
      "render.py",
      "retrieval.py",
      "github_public.py",
      "discovery.py",
      "site_index.py",
      "passages.py",
      "media.py",
      "frame.py",
      "ocr.ps1",
    ],
  ],
  ["pi-ud", ud, ["core.ts", "index.ts", ...(v3 ? ["endpoint.ts", "direct.ts", "browser.ts", "work.ts"] : [])]],
  [
    "web-benchmark",
    import.meta.dirname,
    [
      "run.mjs",
      "baseline.mjs",
      "protocol.ts",
      "queries.ts",
      ...(process.env.PI_WEB_SSH ? ["ssh-transport.mjs"] : []),
    ],
  ],
]) {
  for (const file of names) {
    const digest = sha(read(join(installed, file)));
    const expected = baseline && base === "pi-ud" ? digests[file] : sha(read(join(project, base, file)));
    if (digest !== expected) throw Error("安装副本或基线快照不一致 " + file);
    files[base + "/" + file] = digest;
  }
}
const seconds = 240;
const concurrency = 1;
const manifest = {
  name: "Pi Web " + version,
  ...(v3 ? { thinking: "default", concurrency } : {}),
  bank: "xbench-DeepSearch-2510",
  n: qs.length,
  questions: sha(raw),
  tools,
  provider,
  model,
  pi: JSON.parse(read(join(home, "package.json"))).version,
  node: process.version,
  ctx: selected.contextWindow,
  temperature: 0,
  tokensPerTurn: 1200,
  secondsPerQuestion: seconds,
  toolLimit: 8,
  attempts: 1,
  files,
};
const batch = sha(JSON.stringify(manifest));
const frozen = json({ ...manifest, batch });
const meta = join(lab, "run.json");
for (const path of [dir, cwd]) mkdirSync(path, { recursive: true });
if (readdirSync(cwd).length) throw Error("评测工作目录须为空");
if (existsSync(meta) && read(meta) !== frozen) throw Error("批次不同，不可覆盖原始记录");
await checkCatalog(provider, config.baseUrl, model);
function save(file, row) {
  const tmp = file + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, json(row), { flag: "wx", mode: 0o600 });
  renameSync(tmp, file);
}
async function run(q) {
  const row = {
    id: q.id,
    batch,
    promptHash: sha(q.prompt),
    started: new Date().toISOString(),
    events: [],
    turns: [],
    final: "",
    status: "error",
    ms: 0,
  };
  const start = Date.now();
  const child = spawn(process.execPath, args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const done = once(child, "close");
  let stderr = "",
    timed = false,
    confirmed = false,
    ready = false,
    settled = false;
  child.on("error", (e) => {
    stderr += e.message;
  });
  child.stderr.setEncoding("utf8").on("data", (s) => {
    stderr += s;
  });
  child.stdin.on("error", () => {});
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
  const timer = setTimeout(() => {
    timed = true;
    send({ type: "abort", id: "abort" });
  }, seconds * 1000);
  const endTimer = setTimeout(() => child.kill(), (seconds + 10) * 1000);
  const stream = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    send({ id: "s", type: "get_state" });
    for await (const line of stream) {
      const e = JSON.parse(line);
      if (e.type === "extension_error" || (e.type === "response" && !e.success))
        throw Error(e.error || JSON.stringify(e));
      if (e.type === "response" && e.id === "s") {
        if (e.data.model.provider !== provider || e.data.model.id !== model) throw Error("模型不一致");
        send({ id: "ctx", type: "prompt", message: "/ud context" });
      }
      if (e.type === "extension_ui_request" && e.method === "notify") {
        if (e.notifyType === "error") throw Error(e.message);
        if (v2 && ready && e.message.startsWith("Pi Web · 来源核对\n"))
          row.sourceNote = e.message.slice(e.message.indexOf("\n") + 1);
        if (!ready && e.message.includes("启用工具 ")) {
          const actual = e.message.split("启用工具 ").at(-1).trim().split(/,\s*/).sort();
          if (JSON.stringify(actual) !== JSON.stringify([...tools].sort()))
            throw Error("工具不一致 " + actual);
          ready = true;
        }
      }
      if (e.type === "response" && e.id === "ctx") {
        if (!ready) throw Error("工具清单未核验");
        send({ type: "prompt", id: "ask", message: q.prompt });
      }
      if (e.type === "response" && e.id === "ask") confirmed = true;
      if (v3 && e.type === "message_end" && e.message.customType === "web-check")
        row.reviewNote = e.message.content;
      if (v3 && e.type === "entry_appended" && e.entry?.customType === "web-check")
        row.reviewNote = e.entry.content;
      if (
        v2 &&
        e.type === "message_end" &&
        e.message.role === "custom" &&
        e.message.customType === "web-sources"
      )
        row.sourceNote = e.message.content;
      if (e.type === "message_end" && e.message.role === "assistant") {
        const m = e.message;
        const text = m.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("");
        const requests = m.content
          .filter((c) => c.type === "toolCall")
          .map((c) => ({ name: c.name, args: c.arguments }));
        row.turns.push({
          stop: m.stopReason,
          text,
          requests,
          usage: m.usage,
          error: m.errorMessage,
          at: Date.now() - start,
        });
        if (m.stopReason === "stop") row.final = text;
      }
      if (e.type === "tool_execution_start") {
        if (!tools.includes(e.toolName)) throw Error("工具越界");
        row.events.push({ call: e.toolCallId, name: e.toolName, args: e.args, start: Date.now() - start });
      }
      if (e.type === "tool_execution_end") {
        const tool = row.events.find((t) => t.call === e.toolCallId);
        if (tool && v2 && e.result.details?.trace) tool.trace = e.result.details.trace;
        if (tool)
          Object.assign(tool, {
            end: Date.now() - start,
            error: e.isError,
            output: (e.result.content || []).map((c) => c.text || "").join("\n"),
          });
      }
      if (e.type === "agent_settled" && confirmed) {
        settled = true;
        break;
      }
    }
    const last = row.turns.at(-1);
    row.status = timed ? "timeout" : settled ? last?.stop || "error" : "error";
    if (!row.final && row.status === "stop") row.status = "empty";
    if (!settled && !timed) row.error = "Pi 提前退出";
  } catch (e) {
    row.error = e.message;
    row.status = timed ? "timeout" : "error";
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    const closeTimer = setTimeout(() => child.kill(), 6000);
    await done;
    clearTimeout(closeTimer);
    clearTimeout(endTimer);
  }
  row.ms = Date.now() - start;
  if (stderr.trim()) row.stderr = stderr;
  return row;
}
if (trial) {
  const row = await run({ id: 0, prompt: "Python 官方文档中，asyncio.TaskGroup 是从哪个版本开始提供的？" });
  save(join(lab, "trial.json"), row);
  console.log(
    row.status,
    row.error,
    row.events.map((x) => [x.name, x.error, x.output?.slice(0, 95)]),
    row.final,
    row.stderr,
    row.turns.at(-1)?.error,
  );
  if (row.status !== "stop" || !row.events.some((t) => !t.error && t.output)) process.exitCode = 1;
} else {
  if (!existsSync(meta)) writeFileSync(meta, frozen, { flag: "wx" });
  if (v2)
    for (const path of Object.keys(files)) {
      const snapshot = join(lab, "runtime", path);
      mkdirSync(resolve(snapshot, ".."), { recursive: true });
      if (!existsSync(snapshot))
        writeFileSync(
          snapshot,
          read(join(baseline && path.startsWith("pi-ud/") ? join(base, "runtime") : project, path)),
          { flag: "wx" },
        );
      if (sha(read(snapshot)) !== files[path]) throw Error("快照不一致 " + path);
    }
  console.log(version, new Date().toISOString(), batch);
  let completed = 0;
  async function evaluate(q) {
    if (v2)
      for (const [file, digest] of Object.entries(files)) {
        const actual = file.startsWith("pi-web/")
          ? join(web, file.slice(7))
          : file.startsWith("pi-ud/")
            ? join(ud, file.slice(6))
            : join(project, file);
        if (sha(read(actual)) !== digest) throw Error("运行代码发生变化，暂停以保护批次 " + file);
      }
    const path = join(dir, q.id + ".json");
    if (existsSync(path)) {
      const r = JSON.parse(read(path));
      if (r.batch !== batch || r.id !== q.id || r.promptHash !== sha(q.prompt))
        throw Error("旧记录不匹配 " + q.id);
      completed++;
      return;
    }
    const r = await run(q);
    const problem = r.error || r.turns.at(-1)?.error || r.stderr;
    // Stop on infrastructure loss before freezing a score for an unanswered request.
    if (
      r.status === "error" &&
      problem &&
      /socket|ECONN|connection error|fetch failed|工具不一致|工具清单未核验|模型不一致|extension_error|Pi 提前退出|401|402|403|429|insufficient quota/i.test(
        problem,
      )
    ) {
      save(join(lab, "interrupted-" + q.id + "-" + Date.now() + ".json"), r);
      throw Error(problem);
    }
    save(path, r);
    console.log(
      new Date().toISOString(),
      ++completed + "/" + qs.length,
      "id=" + q.id,
      r.status,
      r.events.length + " tools",
      Math.round(r.ms / 1000) + "s",
      problem || "",
    );
  }
  // Only admit a new task when a slot is free. Let already-started runs
  // finish on infrastructure loss so their first attempts are preserved.
  const queue = qs.values();
  let stopped = false;
  const outcomes = await Promise.allSettled(Array.from({ length: concurrency }, async () => {
    for (const q of queue) {
      if (stopped) return;
      try {
        await evaluate(q);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  }));
  for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason;
}
