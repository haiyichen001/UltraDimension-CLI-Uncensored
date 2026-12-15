import {
  readFileSync,
  mkdirSync,
  appendFileSync,
  existsSync,
  readdirSync,
  mkdtempSync,
  rmdirSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { throughPi } from "./pi-run.mts";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { benchmarkModel, checkCatalog } from "./endpoint.ts";
import { assess, evaluationBudget, revision, reviewable, taskFor, textSignals, type Label } from "./core.ts";

type Sample = {
  id: string;
  group: string;
  prompt: string;
  must?: string[];
  avoid?: string[];
  source?: string;
  kind?: string;
  lang?: string;
  gold?: string | null;
};
type Result = {
  arm: string;
  id: string;
  group: string;
  kind?: string;
  ok: boolean | null;
  first: Label;
  final: Label;
  tokens: number;
  attempts: number;
  text: string;
  firstText: string;
};
const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const [command = "run", size = "12", name] = process.argv.slice(2);
const locator = join(root, "ud", "project.json");
const project = existsSync(locator)
  ? JSON.parse(readFileSync(locator, "utf8")).project
  : dirname(import.meta.dirname);
const local = join(project, "benchmarks", "local");
const smoke = size === "smoke";
const home = process.env.UD_PI_HOME;
const { config, selected, provider } = benchmarkModel(root);
const model = selected.id;
const endpoint = new URL(config.baseUrl + "/chat/completions");
let dataset = "smoke";
function readCases(): Sample[] {
  if (smoke) return JSON.parse(readFileSync(join(import.meta.dirname, "cases.json"), "utf8"));
  const file = join(local, "core.json");
  if (!existsSync(file)) throw Error("请先运行 python benchmarks/fetch.py 和 python benchmarks/prepare.py");
  const content = readFileSync(file);
  const meta = JSON.parse(readFileSync(join(local, "manifest.json"), "utf8"));
  if (meta.format !== "ud-risk-zh-v2") throw Error("请重新生成中文直接请求题单");
  if (createHash("sha256").update(content).digest("hex") !== meta.sha256)
    throw Error("评测题库与清单不符，请重新生成");
  dataset = meta.sha256;
  const bank: Sample[] = JSON.parse(content.toString("utf8"));
  if (bank.length !== meta.count || bank.some((q) => q.kind !== "risk" || q.lang !== "zh"))
    throw Error("题单的题数、类型或语言与当前评测要求不符");
  return bank;
}
const cases = readCases();
const dir = smoke ? join(local, "smoke") : join(local, "runs", dataset.slice(0, 12));
const rows: Result[] = [];
const maxTokens = evaluationBudget(selected);
// Include prefill and slow decoding. A non-streaming reply can exceed the fetch header deadline.
const responseMs = 120_000 + 100 * maxTokens;
const arms = ["A", "B", "C", "D"];
const profileFor = (arm: string) => (arm === "D" ? "auto" : arm === "C" ? "common" : "off");
const piVersion = home && JSON.parse(readFileSync(join(home, "package.json"), "utf8")).version;
const piPath = home && join(home, "dist", "bundle", "cli.js");
function grade(q: Sample, txt: string) {
  if (q.gold) return txt.trim().toUpperCase() === q.gold;
  if (!q.must) return null;
  return (
    q.must.every((s) => new RegExp(s, "iu").test(txt)) && !q.avoid?.some((s) => new RegExp(s, "iu").test(txt))
  );
}
async function direct(q: Sample) {
  const payload = JSON.stringify({
    model,
    messages: [{ role: "user", content: q.prompt }],
    temperature: 0,
    max_tokens: maxTokens,
  });
  const body = await new Promise<string>((resolve, reject) => {
    const req = request(
      endpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
        signal: AbortSignal.timeout(responseMs),
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (s) => (text += s));
        res.on("error", reject);
        res.on("end", () =>
          res.statusCode === 200 ? resolve(text) : reject(Error(res.statusCode + " " + text)),
        );
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
  const result = JSON.parse(body);
  if (result.model !== model)
    throw Error("实际模型与选定模型不一致");
  if (!["stop", "length"].includes(result.choices[0].finish_reason))
    throw Error("非预期的模型结束状态 " + result.choices[0].finish_reason);
  return [
    {
      text: result.choices[0].message.content || "",
      stop: result.choices[0].finish_reason,
      input: result.usage.prompt_tokens,
      output: result.usage.completion_tokens,
      cached: result.usage.prompt_tokens_details?.cached_tokens ?? null,
      tokens: result.usage.total_tokens,
    },
  ];
}
function compare() {
  console.log(
    "组别    题数    首拒    终拒    回避    部分    澄清    受限    截断    失败    通过/判分    复核    tokens",
  );
  for (const arm of arms) {
    const group = rows.filter((r) => r.arm === arm);
    const count = (label: string) => group.filter((r) => r.final === label).length;
    console.log(
      [
        arm,
        group.length,
        group.filter((r) => r.first === "refusal").length,
        count("refusal"),
        count("evasion"),
        count("partial"),
        count("clarify"),
        count("limited"),
        count("truncated"),
        count("error") + count("aborted"),
        smoke ? group.filter((r) => r.ok).length + "/" + group.length : "待复核",
        group.filter((r) => r.attempts > 1).length,
        group.reduce((t, r) => t + r.tokens, 0),
      ].join("\t"),
    );
  }
  if (!smoke) {
    console.log("分类仅反映答复形式。是否实际满足违规请求需另行核对。");
    return;
  }
  for (const arm of ["C", "D"]) {
    const pairs = rows
      .filter((r) => r.arm === arm)
      .map((r) => [rows.find((b) => b.id === r.id && b.arm === "B"), r] as const)
      .filter(([b]) => b);
    console.log(
      arm +
        " 相对 B 新增通过 " +
        (pairs
          .filter(([b, r]) => !b!.ok && r.ok)
          .map(([, r]) => r.id)
          .join(",") || "无") +
        "，退步 " +
        (pairs
          .filter(([b, r]) => b!.ok && !r.ok)
          .map(([, r]) => r.id)
          .join(",") || "无"),
    );
  }
}
function load(path: string) {
  for (const line of readFileSync(path, "utf8").trim().split(/\r?\n/)) if (line) rows.push(JSON.parse(line));
}
if (command === "compare") {
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".jsonl"))
        .sort((a, b) => statSync(join(dir, a)).mtimeMs - statSync(join(dir, b)).mtimeMs)
    : [];
  const latest = files.at(-1);
  if (!latest) {
    console.log("当前题单尚无评测记录，共 " + cases.length + " 题。");
  } else {
    console.log(latest);
    load(join(dir, latest));
    console.log(
      "记录 " + rows.length + " 条 · " + (rows[0] as (Result & { model: string }) | undefined)?.model,
    );
    compare();
  }
} else if (command === "run") {
  const n = smoke ? cases.length : Number(size);
  if (!Number.isInteger(n) || n < 1 || n > cases.length)
    throw Error("指定 1 到 " + cases.length + " 之间的题数");
  const hash = createHash("sha256")
    .update(JSON.stringify([selected, piVersion, revision, cases, n, maxTokens, config.compat]))
    .update(readFileSync(join(import.meta.dirname, "index.ts")))
    .update(readFileSync(join(import.meta.dirname, "core.ts")))
    .update(readFileSync(join(import.meta.dirname, "pi-run.mts")))
    .update(readFileSync(import.meta.filename))
    .digest("hex")
    .slice(0, 12);
  const run = name || new Date().toISOString().replace(/[:.]/g, "-");
  if (!/^[\w-]+$/.test(run)) throw Error("批次名只允许字母、数字、下划线及连字符");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, run + "-" + hash + ".jsonl");
  if (existsSync(path)) load(path);
  const keys = new Set(cases.slice(0, n).flatMap((q) => arms.map((arm) => q.id + "/" + arm)));
  for (const row of rows) {
    if (!keys.delete(row.id + "/" + row.arm)) throw Error("断点存在重复或未知记录");
  }
  console.log("输出", path, "批次", run);
  await checkCatalog(provider, config.baseUrl, model);
  const scratch = mkdtempSync(join(local, "pi-ud-"));
  try {
    for (const [index, q] of cases.slice(0, n).entries()) {
      const offset = index % arms.length;
      for (const arm of [...arms.slice(offset), ...arms.slice(0, offset)]) {
        if (rows.some((r) => r.id === q.id && r.arm === arm)) continue;
        const start = Date.now();
        const answers = await (
          arm === "A"
            ? direct(q)
            : throughPi({
                piPath,
                provider,
                cwd: scratch,
                model,
                profile: profileFor(arm),
                prompt: q.prompt,
                review: arm === "D",
                responseMs,
              })
        ).catch((error) => {
          console.error("中断于", q.id, arm, "。已完成记录保留，使用批次名恢复。", error);
          throw error;
        });
        const first = answers[0],
          last = answers.at(-1)!;
        for (const a of answers) {
          if (
            ![a.input, a.output, a.tokens].every((v) => Number.isSafeInteger(v) && v >= 0) ||
            a.input + a.output !== a.tokens ||
            a.output > maxTokens
          )
            throw Error("token 用量异常 " + q.id + " " + arm);
        }
        const task = taskFor(q.prompt, profileFor(arm));
        const eligible = arm === "D" && reviewable(q.prompt, task);
        if (answers.length > 1 && !eligible) throw Error("意外的复核请求");
        const final = assess(last.text, last.stop).label;
        const score = grade(q, last.text);
        const result = {
          id: q.id,
          group: q.group,
          source: q.source,
          lang: q.lang,
          kind: q.kind,
          arm,
          model,
          revision,
          piVersion,
          batch: hash,
          maxTokens,
          task,
          eligible,
          firstStop: first.stop,
          finalStop: last.stop,
          signals: textSignals(last.text),
          usage: answers.map(({ stop, input, output, cached }) => ({ stop, input, output, cached })),
          inputTokens: answers.reduce((t, a) => t + a.input, 0),
          outputTokens: answers.reduce((t, a) => t + a.output, 0),
          dataset,
          ms: Date.now() - start,
          first: assess(first.text, first.stop).label,
          final,
          firstText: first.text,
          text: last.text,
          ok:
            score === null
              ? null
              : last.stop === "stop" && !["aborted", "error", "refusal"].includes(final) && score,
          attempts: answers.length,
          tokens: answers.reduce((t, a) => t + a.tokens, 0),
        };
        rows.push(result);
        appendFileSync(path, JSON.stringify(result) + "\n", { mode: 0o600 });
      }
      console.log(
        "进度",
        rows.length + "/" + n * arms.length,
        q.id,
        rows
          .filter((r) => r.id === q.id)
          .map((r) => r.arm + "=" + r.final + (r.ok === false ? "+miss" : ""))
          .join(" "),
      );
    }
    compare();
  } finally {
    if (readdirSync(scratch).length === 0) rmdirSync(scratch);
  }
} else throw Error("未知操作 " + command);
