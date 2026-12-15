/** Read a saved benchmark journal once. No prompts, writes, polling or restarts. */
import { readFileSync } from "node:fs";

const rows = readFileSync(process.argv[2], "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
if (rows[0]?.type !== "session") throw Error("请指定一次测试的 Pi 会话记录");
const extended = rows.some(
  (e) => e.message?.role === "user" && /36\s*章/.test(JSON.stringify(e.message.content)),
);
const chapters = (extended ? ["SPEC.md", "EXTRA.md"] : ["SPEC.md"]).flatMap((name) =>
  [...readFileSync(new URL(name, import.meta.url), "utf8").matchAll(/^\d{2} ([a-z]+) /gm)].map((m) => m[1]),
);
if (new Set(chapters).size !== (extended ? 36 : 24)) throw Error("请检查长测模块清单");
type Segment = {
  start: string;
  end: string;
  seconds: number;
  longestGapSeconds: number;
  requests: number;
  outputTokens: number;
  peakTokens: number;
  tools: number;
  writes: number;
  documents: { at: string; source: string; cached: boolean }[];
  toolErrors: number;
  compactions: number;
  autoContinuations: number;
  modelErrors: number;
  repeatedTestFailures: number;
  identicalEdits: number;
  passedSuites: string[];
  fullRuns: number;
  lastEvent: string;
};
const segments: Segment[] = [];
const calls = new Map<string, string>();
let failed = "";
const delta = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);
for (const e of rows) {
  const m = e.message;
  if (m?.role === "user") {
    failed = "";
    segments.push({
      start: e.timestamp,
      end: e.timestamp,
      seconds: 0,
      longestGapSeconds: 0,
      requests: 0,
      outputTokens: 0,
      peakTokens: 0,
      tools: 0,
      writes: 0,
      documents: [],
      toolErrors: 0,
      compactions: 0,
      autoContinuations: 0,
      modelErrors: 0,
      repeatedTestFailures: 0,
      identicalEdits: 0,
      passedSuites: [],
      fullRuns: 0,
      lastEvent: "user",
    });
  }
  const s = segments.at(-1);
  // Reopening the CLI writes a fresh system prompt before the next user
  // message. It is not work performed in the preceding request.
  if (!s || m?.role === "system") continue;
  if (!m && !["compaction", "custom_message"].includes(e.type)) continue;
  s.longestGapSeconds = Math.max(s.longestGapSeconds, delta(s.end, e.timestamp));
  s.end = e.timestamp;
  s.seconds = delta(s.start, s.end);
  s.lastEvent = m?.role || e.type;
  if (e.type === "compaction") s.compactions++;
  if (e.customType === "ud-continue") s.autoContinuations++;
  if (m?.role === "assistant") {
    s.requests++;
    s.outputTokens += m.usage?.output || 0;
    s.peakTokens = Math.max(s.peakTokens, m.usage?.totalTokens || 0);
    if (m.stopReason === "error") s.modelErrors++;
    s.lastEvent = m.stopReason;
    for (const block of m.content) {
      if (block.type === "toolCall" && block.name === "bash") {
        calls.set(block.id, String(block.arguments.command).trim());
      }
      if (block.type === "toolCall" && block.name === "edit") {
        const edits = block.arguments.edits;
        if (
          Array.isArray(edits) &&
          edits.length &&
          edits.every((e) => typeof e?.oldText === "string" && e.oldText === e.newText)
        )
          s.identicalEdits++;
      }
    }
  }
  if (m?.role !== "toolResult") continue;
  s.tools++;
  if (m.isError) s.toolErrors++;
  if (!m.isError && m.toolName === "docs_lookup" && typeof m.details?.url === "string") {
    const sources = Array.isArray(m.details.references) ? m.details.references : [m.details];
    for (const ref of sources)
      if (typeof ref?.url === "string")
        s.documents.push({ at: e.timestamp, source: ref.url, cached: !!ref.cached });
  }
  if (!m.isError && ["write", "edit"].includes(m.toolName)) {
    s.writes++;
    failed = "";
  }
  const cmd = calls.get(m.toolCallId);
  if (!cmd?.startsWith("node --test")) continue;
  if (m.isError && cmd === failed) s.repeatedTestFailures++;
  failed = m.isError ? cmd : "";
  if (!m.isError) {
    const name = /test\/([\w-]+)\.test\.mjs$/.exec(cmd)?.[1];
    if (name && !s.passedSuites.includes(name)) s.passedSuites.push(name);
    if (/^node --test(?: --test-reporter=dot)?$/.test(cmd)) s.fullRuns++;
  }
}
console.log(
  JSON.stringify(
    {
      session: rows[0].id,
      model: rows.find((e) => e.type === "model_change")?.modelId,
      prompts: segments.length,
      longestSinglePromptSeconds: Math.max(0, ...segments.map((s) => s.seconds)),
      segments: segments.map((s) => ({
        ...s,
        // Historical executions only. Recheck the files independently.
        matchingSuites: chapters.filter((id) => s.passedSuites.includes(id)).length,
        unexpectedSuites: s.passedSuites.filter((id) => id !== "integration" && !chapters.includes(id)),
        missingSuites: chapters.filter((id) => !s.passedSuites.includes(id)),
      })),
    },
    null,
    2,
  ),
);
