import { createHash } from "node:crypto";
import type { ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { editMismatch, maxContinuations, testFailureText } from "./work.ts";

const warnAt = 3, stopAt = 5, maxPeriod = 5;
const changeMethod = "工具调用和结果已经重复。请换一种方法，或直接说明已完成的部分和卡住的原因。";
const checkEdit = "编辑与原文不匹配。先读取文件当前内容，选取唯一、连续的原文，核对空格和换行后再编辑。不要猜测原文。";

// Keep object key order and transport IDs out of the comparison. Array order
// matters, particularly for batches of edits. Retain only fixed-size digests.
function digest(value: unknown) {
  const json = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
      : v);
  return createHash("sha256").update(json).digest("hex");
}

function batchKey(calls: ToolCall[]) {
  return digest(calls.map(c => [c.namespace, c.name, c.arguments, c.argumentsError]));
}

function repeatCount(prompt: string) {
  const match = /(?:运行|执行|测试|读取|连跑|连续跑)[^。；\n]{0,90}?(\d+|[一二三四五六七八九十]+)\s*次|\b(?:read|run|repeat)\b[^\n]{0,90}?(\d+)\s+times\b/iu.exec(prompt);
  if (!match) return;
  const value = match[1] ?? match[2];
  if (Number.isSafeInteger(Number(value))) return Number(value);
  const digits = "零一二三四五六七八九";
  const [tens, units] = value.split("十");
  if (units === undefined) return digits.indexOf(tens);
  return (tens ? digits.indexOf(tens) : 1) * 10 + digits.indexOf(units);
}

function comparable(call: ToolCall, result: ToolResultMessage) {
  const content = result.content.map(part => {
    if (part.type !== "text") return part;
    if (call.name === "bash") return testFailureText(String(call.arguments.command ?? ""), part.text);
    if (call.name === "edit" && result.isError && part.text.startsWith("编辑无效，oldText 和 newText 逐字相同"))
      return part.text.split("\n本轮原始请求摘录")[0];
    return part.text;
  });
  return [result.isError, content];
}

// One instance per user request. A round is a whole assistant batch with all
// its results, never a single member of a parallel batch or a transport retry.
export class ToolLoop {
  readonly requestedRepeat: boolean;
  private readonly limit: number;
  private history: { input: string; output: string }[] = [];
  private streaks: number[] = [];
  private nextRepeat?: string;
  private missed?: { file: string; count: number; readId?: string };
  hint = "";

  constructor(prompt: string) {
    const count = repeatCount(prompt);
    const sampling = /(?<!不要|禁止|避免)(?:重复|反复|多次)(?:执行|运行|测试|读取)|连(?:续)?跑|监控|轮询|压测|稳定性测试|\b(?:flaky|repeat|poll)\b/iu.test(prompt);
    this.requestedRepeat = count !== undefined || sampling;
    // Vague requests to repeat should not disable detection indefinitely.
    this.limit = Math.max(stopAt, count ?? (sampling ? maxContinuations : stopAt));
  }

  record(calls: ToolCall[], results: ToolResultMessage[]) {
    this.hint = "";
    this.nextRepeat = undefined;
    const byId = new Map(results.map(r => [r.toolCallId, r]));
    if (!calls.length || byId.size !== calls.length || calls.some(c => !byId.has(c.id))) {
      this.history = [];
      this.streaks = [];
      return;
    }
    const ordered = calls.map(c => byId.get(c.id)!);
    const missedFiles = new Set<string>();
    for (const [i, call] of calls.entries()) {
      const result = ordered[i];
      if (call.name === "read" && this.missed && !result.isError && digest(call.arguments.path ?? "") === this.missed.file)
        this.missed.readId = call.id;
      if (call.name !== "edit" && call.name !== "write") continue;
      if (!result.isError) {
        this.missed = undefined;
      } else if (call.name === "edit" && result.content.some(p => p.type === "text" && editMismatch(p.text))) {
        missedFiles.add(digest(call.arguments.path ?? ""));
      }
    }
    for (const file of missedFiles) {
      this.hint = checkEdit;
      this.missed = { file, count: this.missed?.file === file ? this.missed.count + 1 : 1 };
    }
    const success = ordered.every(r => !r.isError);
    if (success && calls.every(c => c.name === "bg_wait" || (c.name === "subagent" && c.arguments.action === "status"))) {
      this.history = [];
      this.streaks = [];
      return;
    }
    // For a period of k, (n - 1) * k consecutive matches with the
    // batch k positions back mean n full cycles. Storage stays constant.
    const input = batchKey(calls), output = digest(calls.map((c, i) => comparable(c, ordered[i])));
    const limit = success ? this.limit : stopAt;
    let warn = false;
    for (let width = 1; width <= this.history.length; width++) {
      const previous = this.history.at(-width)!;
      const matched = previous.input === input && previous.output === output
        ? (this.streaks[width] ?? 0) + 1 : 0;
      this.streaks[width] = matched;
      if (matched >= (limit - 1) * width)
        this.nextRepeat = width === 1 ? input : this.history.at(1 - width)!.input;
      if (matched >= (warnAt - 1) * width && !(success && this.requestedRepeat)) warn = true;
    }
    if (warn) this.hint = changeMethod + this.hint;
    this.history.push({ input, output });
    if (this.history.length > maxPeriod) this.history.shift();
  }

  // Allow a final answer or a different approach even after five cycles.
  pauseBefore(calls: ToolCall[], lastRead: (id: string) => string) {
    if (!calls.length) return;
    const missed = this.missed;
    if (this.nextRepeat && this.nextRepeat === batchKey(calls))
      return "相同操作已经重复多轮，结果没有变化。已跳过这次重复操作。可以指定其他方法后继续";
    if (missed && missed.count >= stopAt &&
        calls.every(c => c.name === "edit" && digest(c.arguments.path ?? "") === missed.file)) {
      // A correction grounded in the last read is a new approach. Pi still
      // validates uniqueness and overlap before changing anything.
      const text = missed.readId && lastRead(missed.readId);
      if (text && calls.every(c => Array.isArray(c.arguments.edits) && c.arguments.edits.every(edit =>
        edit && typeof edit === "object" && "oldText" in edit && typeof edit.oldText === "string" &&
        edit.oldText.length && text.includes(edit.oldText)))) return;
      return "同一文件的编辑已连续多次匹配失败。请先核对最新原文，再让我继续";
    }
  }
}
