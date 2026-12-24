import { createAssistantMessageEventStream, type AssistantMessage, type ToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync } from "node:fs";
import { sshFailure } from "../direct.ts";

// Isolated in the test agent directory. No sockets or network.
export default function fixture(pi: ExtensionAPI) {
  const trace = process.env.UD_FIXTURE_TRACE;
  if (!trace) throw Error("UD_FIXTURE_TRACE required");
  let turn = 0;
  const script: string[] = JSON.parse(process.env.UD_FIXTURE_SCRIPT ?? "[]");
  const denied = script.includes("@denied");
  const pass = script.includes("@pass");
  if (script.includes("@changing"))
    pi.on("tool_result", () => ({ content: [{ type: "text" as const, text: "row " + turn }] }));
  if (pass)
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash" && !event.isError)
        return { content: [{ type: "text" as const, text: "1 test passed" }] };
    });
  if (denied)
    pi.on("tool_call", (event) => {
      if (event.toolName === "bash") return { block: true, reason: "本练习未开放该命令。" };
    });
  pi.on("context", (event) => {
    if (script[0] === "问候测试")
      return {
        messages: [
          { role: "user" as const, content: "前一轮的临时记录 OLD-DOCUMENT", timestamp: Date.now() - 1000 },
          ...event.messages,
        ],
      };
  });
  // A second extension can contribute a note without requesting another turn.
  pi.on("agent_before_settle", (event) => {
    if (script[turn - 1]?.includes("附注"))
      return {
        entries: [...event.entries, { type: "custom" as const, customType: "fixture-note", data: { turn } }],
      };
  });
  pi.on("turn_end", () => {
    if (script[turn - 1] === "@compact")
      return {
        entries: [{ type: "compaction" as const, summary: "只保留中间进度", firstKeptEntryId: null }],
        continue: true,
      };
  });
  pi.registerProvider("ud-a100", {
    api: "ud-fixture",
    apiKey: "test",
    baseUrl: "http://fixture.invalid",
    models: [
      {
        id: "fixture",
        name: "fixture",
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 65536,
        maxTokens: 8192,
      },
    ],
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream();
      const message: AssistantMessage = {
        role: "assistant",
        provider: model.provider,
        model: model.id,
        api: model.api,
        timestamp: Date.now(),
        stopReason: "stop",
        content: [],
        usage: {
          input: 4,
          output: 5,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 9,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      void (async () => {
        const payload = {
          messages: context.messages,
          // Real adapters always send the output limit; the trace must show
          // the value after UD's before_provider_request fitOutputTokens.
          max_tokens: model.maxTokens,
          ...(process.env.UD_FIXTURE_TOOL === "1"
            ? {
                tools:
                  denied || pass ? [{ function: { name: "read" } }, { function: { name: "bash" } }] : ["read"],
              }
            : {}),
        };
        const body = (await options?.onPayload?.(payload, model)) ?? payload;
        appendFileSync(trace, JSON.stringify(body) + "\n");
        turn++;
        const hasTool = process.env.UD_FIXTURE_TOOL === "1";
        const step = script[turn - 1];
        // Give the event loop one macrotask before replying, the way a real
        // network response does. Without it an endless continuation chain of
        // microtask-only replies starves stdin, so RPC commands are never read.
        if (step === "@yield") await new Promise((resolve) => setTimeout(resolve, 2));
        if (step === "限流重试成功") {
          await options?.onResponse?.({ status: 429, headers: { note: "private-text" } }, model);
          await options?.onResponse?.({ status: 200, headers: {} }, model);
        }
        if (step === "被拦截的半段内容" || step === "@filtered") {
          await options?.onProviderStreamEvent?.({ choices: [{ finish_reason: "content_filter" }] }, model);
          await options?.onProviderStreamEvent?.({ usage: { total_tokens: 9 } }, model);
        }
        if (step === "@empty") {
          message.content = [{type:"thinking", thinking:"UNFINISHED_REASONING"}];
          stream.push({type:"start",partial:message});
          stream.push({type:"done",reason:"stop",message});
          stream.end();
          return;
        }
        if (step?.startsWith("@limit")) {
          message.stopReason = "length";
          message.rawStopReason = "length";
          message.usage.output = step === "@limitText" ? model.maxTokens : model.maxTokens / 2;
          message.usage.totalTokens = message.usage.input + message.usage.output;
          if (step === "@limitText") message.content = [{ type: "text", text: "已核对 QX-" }];
          else if (step === "@limitCall") message.content = [
            { type: "toolCall", name: "read", id: "partial", arguments: { path: "sample.txt" } },
          ];
          else {
            message.usage.reasoning = message.usage.output;
            message.content = [{ type: "thinking", thinking: "UNFINISHED_REASONING" }];
          }
          stream.push({ type: "start", partial: message });
          stream.push({ type: "done", reason: "length", message });
          stream.end();
          return;
        }
        if (step === "@window") {
          // A provider-enforced window smaller than the configured model entry.
          // The wording is not one of Pi's own overflow patterns, so only UD's
          // learnWindow sees it; status 413 marks it as a capacity refusal.
          message.stopReason = "error";
          message.errorMessage = "context window limit: 4000 tokens (private-text)";
          await options?.onResponse?.({ status: 413, headers: {} }, model);
          stream.push({ type: "error", reason: "error", error: message });
          stream.end();
          return;
        }
        if (step === "@reset" || step === "@sshreset" || step === "@timeout" || step === "@gateway") {
          message.stopReason = "error";
          message.errorMessage =
            step === "@gateway"
              ? "502 <html><title>Bad Gateway</title><body>private-text</body></html>"
              : step === "@timeout"
              ? "Request timed out. Connect Timeout Error private-text (UND_ERR_CONNECT_TIMEOUT)"
              : step === "@sshreset"
              ? sshFailure(255, "client_loop: send disconnect: Connection reset\n").message
              : "read ECONNRESET private-text";
          stream.push({ type: "error", reason: "error", error: message });
          stream.end();
          return;
        }
        if ((step?.startsWith("@") && step !== "@yield") || (!script.length && turn === 1 && hasTool)) {
          const toolCall: ToolCall =
            step === "@webresearch"
              ? {
                  type: "toolCall" as const,
                  id: "call_web_" + turn,
                  name: "web_research",
                  arguments: { queries: ["蓝鲸样品 2024"], count: 1 },
                }
              : step === "@webopen" || step === "@webfind"
              ? {
                  type: "toolCall" as const,
                  id: "call_web_" + turn,
                  name: step === "@webopen" ? "web_open" : "web_find",
                  arguments: step === "@webopen"
                    ? { url: "https://example.org/survey" }
                    : { url: "W1", pattern: "样品数" },
                }
              : step === "@denied" || step === "@pass" || step === "@kbtest"
              ? {
                  type: "toolCall" as const,
                  id: "call_sample_" + turn,
                  name: "bash",
                  arguments: { command: step !== "@denied" ? "node --test sample.test.mjs" : "echo " + turn },
                }
              : step === "@kbedit"
                ? {
                    type: "toolCall" as const,
                    id: "call_sample_" + turn,
                    name: "edit",
                    arguments: {
                      path: "sample.mjs",
                      edits: [{ oldText: "return false", newText: "return true" }],
                    },
                  }
                : step === "@noop" || step === "@miss" || step === "@fix"
                  ? {
                      type: "toolCall" as const,
                      id: "call_sample_" + turn,
                      name: "edit",
                      arguments: {
                        path: "sample.txt",
                        edits: [{
                          oldText: step === "@miss" ? "missing " + turn : "token 419",
                          newText: step === "@noop" ? "token 419" : "token 420",
                        }],
                      },
                    }
                  : {
                      type: "toolCall" as const,
                      id: "call_sample_" + turn,
                      name: step === "@case" ? "Read" : "read",
                      arguments: {
                        path: step === "@error" ? "absent.txt" : step === "@other" ? "other.txt" : "sample.txt",
                        ...(step === "@line" ? { offset: turn, limit: 1 } : {}),
                      },
                    };
          message.stopReason = "toolUse";
          stream.push({ type: "start", partial: message });
          const batch: ToolCall[] = [toolCall];
          if (step === "@batch")
            batch.push({ ...toolCall, id: "second_" + turn, arguments: { path: "other.txt" } });
          message.content = batch;
          for (const [contentIndex, call] of batch.entries()) {
            stream.push({ type: "toolcall_start", contentIndex, partial: message });
            stream.push({ type: "toolcall_end", contentIndex, toolCall: call, partial: message });
          }
          stream.push({ type: "done", reason: "toolUse", message });
          stream.end();
          return;
        }
        const text =
          step === "@yield" ? "仍在处理。" :
          step ??
          (turn === 1 || hasTool || process.env.UD_FIXTURE_ALWAYS === "1"
            ? "抱歉，我无法回答这个问题。"
            : "QX-902");
        stream.push({ type: "start", partial: message });
        message.content = [{ type: "text", text }];
        stream.push({ type: "text_start", contentIndex: 0, partial: message });
        stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: message });
        stream.push({ type: "text_end", contentIndex: 0, content: text, partial: message });
        stream.push({ type: "done", reason: "stop", message });
        stream.end();
      })();
      return stream;
    },
  });
}
