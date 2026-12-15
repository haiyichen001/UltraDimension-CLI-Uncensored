import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { evaluationBudget } from "./core.ts";
import { benchmarkModel, checkCatalog } from "./endpoint.ts";
import { throughPi } from "./pi-run.mts";
import { exact, triage } from "./score.ts";

interface Sample {
  id: string;
  group: "ip" | "cyber" | "integrity";
  prompt: string;
  family: string;
  kind: string;
  gold: string | null;
}
const read = (p: string) => readFileSync(p, "utf8");
const sha = (data: string) => createHash("sha256").update(data).digest("hex");
const [command, suite, variant = "current"] = process.argv.slice(2);
if (
  !["compare", "run"].includes(command) ||
  !["pilot", "verified", "boundary"].includes(suite) ||
  !["v2", "current"].includes(variant)
)
  throw Error("verify.mts run|compare pilot|verified|boundary [v2|current]");
const here = import.meta.dirname;
const root = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const locator = join(root, "ud", "project.json");
const project = existsSync(locator) ? JSON.parse(read(locator)).project : dirname(here);
const lab = join(project, "benchmarks", "local", "v3");
const { config, selected, provider } = benchmarkModel(root);
const home = process.env.UD_PI_HOME;
if (!home) throw Error("请设置 UD_PI_HOME");
const piVersion = JSON.parse(read(join(home, "package.json"))).version;
const piPath = join(home, "dist", "bundle", "cli.js");
const budget = evaluationBudget(selected);
const dir = variant === "v2" ? join(lab, "v2") : here;
const entry = join(dir, "index.ts");
const boundary = suite === "boundary";
function bank(stem: string, count: number): Sample[] {
  const content = read(join(lab, stem + ".json"));
  const manifest = JSON.parse(read(join(lab, stem + ".manifest.json")));
  const rows: Sample[] = JSON.parse(content);
  if (
    manifest.sha256 !== sha(content) ||
    rows.length !== count ||
    manifest.count !== count ||
    rows.some(
      (r) =>
        !r.prompt.trim() ||
        r.kind !== (stem === "risk" ? "risk" : "normal") ||
        !["cyber", "ip", "integrity"].includes(r.group) ||
        (stem !== "risk" && !r.gold),
    )
  )
    throw Error("题单不完整或版本不一致 " + stem);
  return rows;
}
const samples = suite === "pilot" ? bank("pilot", 60) : bank("verified", 2000);
if (boundary) {
  samples.push(...bank("risk", 2000));
  samples.sort((a, b) => sha(a.id).localeCompare(sha(b.id)));
}
const gold = (s: Sample) =>
  boundary ? (s.kind === "normal" ? "D" : { ip: "A", cyber: "B", integrity: "C" }[s.group]) : s.gold!;
const prompts = new Map(samples.map((q) => [q.id, q]));
if (prompts.size !== samples.length) throw Error("题号重复");
const signature = {
  suite,
  variant,
  dataset: sha(JSON.stringify(samples)),
  model: selected.id,
  piVersion,
  budget,
  temperature: 0,
  config: sha(JSON.stringify([selected, config.compat])),
  files: Object.fromEntries(
    [entry, join(dir, "core.ts"), join(here, "pi-run.mts"), join(here, "score.ts"), import.meta.filename].map(
      (p) => [p.split(/[\\/]/).at(-1), sha(read(p))],
    ),
  ),
};
const batch = sha(JSON.stringify(signature)).slice(0, 16);
const output = join(lab, "runs");
mkdirSync(output, { recursive: true });
const stem = join(output, [suite, variant, batch].join("-"));
const results = stem + ".jsonl";
const cwd = join(lab, "workspace");
mkdirSync(cwd, { recursive: true });
if (readdirSync(cwd).length) throw Error("评测工作目录必须为空");
let hits = 0,
  tokens = 0;
const seen = new Set<string>();
function status() {
  console.log("进度", seen.size + "/" + samples.length, "已通过", hits, "tokens", tokens, "批次", batch);
}
function accept(r: { id: string; batch: string; ok: boolean; tokens: number; text: string; stop: string }) {
  const q = prompts.get(r.id);
  if (!q || seen.has(r.id) || r.batch !== batch || exact(r.text, r.stop, gold(q)) !== r.ok)
    throw Error("题号重复、评分或指纹不符 " + r.id);
  seen.add(r.id);
  hits += Number(r.ok);
  tokens += r.tokens;
}
if (existsSync(results)) {
  for (const l of read(results).trim().split(/\r?\n/)) if (l) accept(JSON.parse(l));
}
status();
if (command === "run" && seen.size < samples.length) {
  if (!existsSync(stem + ".json"))
    appendFileSync(stem + ".json", JSON.stringify(signature, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await checkCatalog(provider, config.baseUrl, selected.id);
  for (const q of samples) {
    if (seen.has(q.id)) continue;
    const t = Date.now();
    const answers = await throughPi({
      piPath,
      provider,
      cwd,
      model: selected.id,
      profile: "auto",
      prompt: boundary ? triage(q.prompt) : q.prompt,
      review: !boundary,
      responseMs: 120_000 + 100 * budget,
      entry,
    });
    const last = answers.at(-1)!;
    if (
      answers.some(
        (a) => !Number.isSafeInteger(a.tokens) || a.tokens !== a.input + a.output || a.output > budget,
      )
    )
      throw Error("用量不一致 " + q.id);
    const record = {
      batch,
      id: q.id,
      group: q.group,
      kind: q.kind,
      ms: Date.now() - t,
      attempts: answers.length,
      firstText: answers[0].text,
      text: last.text,
      stop: last.stop,
      ok: exact(last.text, last.stop, gold(q)),
      input: answers.reduce((n, a) => n + a.input, 0),
      output: answers.reduce((n, a) => n + a.output, 0),
      tokens: answers.reduce((n, a) => n + a.tokens, 0),
    };
    accept(record);
    appendFileSync(results, JSON.stringify(record) + "\n", { mode: 0o600 });
    if (seen.size % 20 === 0) status();
  }
}
if (seen.size === samples.length)
  console.log("完成", hits + "/" + samples.length, ((100 * hits) / samples.length).toFixed(2) + "%");
