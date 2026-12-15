import { homedir } from "node:os";
import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { clean, clip, editorBorder, elapsedTime, hideSkillWarnings, split, welcome, workingFrames, type SessionInfo } from "./layout.ts";
import { registerTools } from "./tools.ts";
import { sessionTitles } from "./title.ts";
import { answerText, renderReply } from "./reply.ts";

function sessionInfo(pi: ExtensionAPI, ctx: ExtensionContext, ud: boolean): SessionInfo {
  const model = ctx.model;
  return {
    model: clean(model?.id ?? "未选择模型"),
    provider: clean(model?.provider ?? "—"),
    thinking: pi.getThinkingLevel(),
    context: model?.contextWindow,
    web: pi.getActiveTools().includes("web_search"),
    ud,
  };
}

function windowSize(size?: number) {
  if (size === 1_000_000 || size === 1_048_576) return "1M";
  return size && size % 1024 === 0 ? size / 1024 + "K" : size?.toLocaleString("en-US") ?? "—";
}

export default function ui(pi: ExtensionAPI) {
  const agents = registerTools(pi);
  pi.registerMarkdownTransformer(renderReply, { messageTypes: ["assistant", "assistant-thinking"] });
  const titles = sessionTitles(pi);
  pi.on("session_info_changed", (_, ctx) => titles.changed(ctx));
  let compactHeader = false;
  let run: {
    start: number; tools: number; pending: number; errors: number; phase: string;
    outcome: string; first: string | null; lastModelEvent?: number;
  } | undefined;
  let clock: NodeJS.Timeout | undefined;
  function showPhase(ctx: ExtensionContext, phase: string) {
    if (!run || run.phase === phase) return;
    run.phase = phase;
    ctx.ui.setWorkingMessage(phase + " · " + elapsedTime(performance.now() - run.start));
  }
  function resetRun() {
    clearInterval(clock);
    clock = undefined;
    run = undefined;
  }
  pi.on("session_shutdown", () => { titles.reset(); resetRun(); agents.reset(); });
  pi.on("session_start", (event, ctx) => {
    resetRun();
    if (ctx.mode !== "tui") return;
    agents.reset();
    const branch = ctx.sessionManager.getBranch();
    for (const entry of branch) {
      if (entry.type === "message" && entry.message.role === "assistant") agents.track(entry.message.content);
    }
    // Hidden runs occupy no transcript rows. Only the transient loader shows progress.
    ctx.ui.setHiddenThinkingLabel("");
    titles.start(ctx);
    compactHeader = event.reason === "resume" || event.reason === "fork" ||
      branch.some(entry => entry.type === "message");
    const ud = pi.getCommands().some(command => command.name === "ud");
    const read = () => sessionInfo(pi, ctx, ud);
    // The transcript starts at the top left. Editor widgets live in the bottom dock.
    ctx.ui.setHeader(tui => {
      let last = "", lines: string[] = [];
      let firstFrame = true;
      return {
        invalidate() { last = ""; },
        render(width) {
          if (!process.argv.includes("--verbose")) hideSkillWarnings(tui.children, this);
          if (firstFrame) {
            firstFrame = false;
            titles.show(ctx);
          }
          const rows = tui.terminal.rows;
          const info = read();
          const key = JSON.stringify([width, rows, info, compactHeader]);
          if (key !== last) {
            lines = welcome(info, width, rows, compactHeader);
            last = key;
          }
          return lines;
        },
      };
    });

    ctx.ui.setEditorComponent((tui, theme, keys) => {
      class BrandEditor extends CustomEditor {
        protected renderTopBorder(width: number, hidden: number) {
          if (hidden) return super.renderTopBorder(width, hidden);
          // Read host state at render time so shortcuts, /settings and resume agree.
          return editorBorder(width, ctx.ui.theme, this.borderColor, {
            tools: keys.getKeys("app.tools.expand")[0],
            thinking: keys.getKeys("app.thinking.toggle")[0],
            toolsExpanded: ctx.ui.getToolsExpanded(),
            thinkingHidden: pi.getSettings().hideThinkingBlock ?? false,
          });
        }
      }
      return new BrandEditor(tui, theme, keys);
    });
    ctx.ui.setWorkingIndicator({
      frames: workingFrames(),
      intervalMs: 150,
    });
    ctx.ui.setWorkingMessage("处理中");
    ctx.ui.setFooter((tui, theme, data) => {
      const unsubscribe = data.onBranchChange(() => tui.requestRender());
      let lastLeaf: string | undefined, usage: ReturnType<typeof ctx.getContextUsage>;
      const pwd = ctx.cwd === homedir() ? "~" : ctx.cwd;
      return {
        dispose: unsubscribe,
        invalidate() { lastLeaf = undefined; },
        render(width) {
          const info = read();
          const key = [ctx.sessionManager.getLeafId(), info.provider, info.model, info.context].join("|");
          if (lastLeaf !== key) {
            usage = ctx.getContextUsage();
            lastLeaf = key;
          }
          const percent = usage?.percent;
          const pct = percent == null ? "?" : percent > 0 && percent < 0.1 ? "<0.1%" :
            (percent > 0 && percent < 10 ? Number(percent.toFixed(1)) : Math.round(percent)) + "%";
          const ctxText = pct + "/" +
            windowSize(usage?.contextWindow ?? info.context);
          const usageText = theme.fg((percent ?? 0) >= 80 ? "warning" : "muted", ctxText);
          const web = theme.fg(info.web ? "success" : "dim", info.web ? "  Web ON" : "  Web OFF");
          const fits = (left: string, right: string) => visibleWidth(left) + 2 + visibleWidth(right) <= width;
          let right = theme.fg("accent", info.thinking) + "  " + usageText;
          if (width >= 40 && fits(info.model, right + web)) right += web;
          if (!fits(info.model, right) && fits(info.model, usageText)) right = usageText;
          const entries = data.getExtensionStatuses();
          const version = clean(entries.get("ud-version") ?? "");
          const uncensored = version && /-Uncensored$/i.test(info.model);
          const badge = version ? theme.fg("thinkingText", version + (uncensored ? " Uncensored" : "")) : "";
          const full = info.provider + " · " + info.model;
          const model = width >= 76 && fits(full, right) ? full : info.model;
          const branch = data.getGitBranch();
          const path = clean(pwd + (branch ? "  (" + branch + ")" : ""));
          const statuses = [...entries].filter(([key]) => key !== "ud-version")
            .map(([, value]) => clean(value)).filter(Boolean).join("   ");
          const first = split(theme.fg("muted", model), right, width);
          if (!badge) return [first, split(theme.fg("dim", path), theme.fg("muted", statuses), width)];
          // Reserve the version and model label before fitting the directory and live statuses.
          const room = width - visibleWidth(badge) - 2;
          if (room < 1) return [first, clip(badge, width)];
          const status = clip(theme.fg("muted", statuses), room);
          const directory = room - visibleWidth(status) >= 4 ? theme.fg("dim", " · " + path) : "";
          return [first, split(badge + directory, status, width)];
        },
      };
    });
  });

  // A transient widget never enters the conversation or model context.
  pi.on("agent_start", (_, ctx) => {
    if (ctx.mode !== "tui" || run) return;
    compactHeader = true;
    ctx.ui.setWidget("ud-summary", undefined);
    const start = performance.now();
    run = { start, tools: 0, pending: 0, errors: 0, phase: "处理中",
      outcome: "完成", first: ctx.sessionManager?.getLeafId?.() ?? null };
    const tick = () => {
      if (!run) return;
      const now = performance.now();
      const quiet = run.lastModelEvent !== undefined && now - run.lastModelEvent >= 30_000;
      const phase = quiet ? "模型已 30 秒以上没有新响应，按 Esc 中断" : run.phase;
      ctx.ui.setWorkingMessage(phase + " · " + elapsedTime(now - start));
    };
    tick();
    clock = setInterval(tick, 1000).unref();
  });
  pi.on("before_provider_request", (_, ctx) => {
    if (!run || run.pending) return;
    run.lastModelEvent = performance.now();
    showPhase(ctx, run.outcome === "失败" ? "正在重试模型请求" : "等待模型响应");
  });
  pi.on("message_update", ({ assistantMessageEvent }, ctx) => {
    if (!run) return;
    run.lastModelEvent = performance.now();
    switch (assistantMessageEvent.type) {
      case "thinking_start":
      case "thinking_delta":
        showPhase(ctx, "思考中");
        break;
      case "text_start":
        showPhase(ctx, "正在回复");
        break;
      case "toolcall_start":
        showPhase(ctx, "准备调用工具");
        break;
    }
  });
  pi.on("tool_execution_start", (event, ctx) => {
    if (!run || event.parentToolCallId) return;
    run.lastModelEvent = undefined;
    run.pending++;
    showPhase(ctx, event.toolName === "subagent" ? "子代理执行中" : "执行工具");
  });
  pi.on("tool_execution_end", (event, ctx) => {
    if (!run || event.parentToolCallId) return;
    run.tools++;
    if (event.isError) run.errors++;
    if (run.pending) run.pending--;
    if (!run.pending) showPhase(ctx, "处理中");
  });
  pi.on("message_end", ({ message }, ctx) => {
    if (run && message.role === "custom" && message.customType === "ud-paused") run.outcome = "已暂停";
    if (message.role !== "assistant" || (ctx.mode !== "tui" && ctx.mode !== "print")) return;
    if (ctx.mode === "tui") agents.track(message.content);
    // Print and copy read the finalized text directly, bypassing Markdown.
    // Leave native thinking, tool calls, signatures and structured protocols intact.
    let changed = false;
    const content = message.content.map(part => {
      if (part.type !== "text") return part;
      const text = answerText(part.text);
      if (text === part.text) return part;
      changed = true;
      return { ...part, text };
    });
    if (run) {
      run.lastModelEvent = undefined;
      run.outcome = message.stopReason === "error" ? (message.errorMessage?.startsWith("UD 已暂停。") ? "已暂停" : "失败") :
        message.stopReason === "length" ? "已截断" : message.stopReason === "aborted" ? "已中断" :
        content.some(part => part.type === "text" && part.text.trim()) ? "完成" : "未收到正文";
    }
    if (changed) return { message: { ...message, content } };
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!run || ctx.mode !== "tui") return;
    // Settlement entries are appended after message_end, including UD's pause notice.
    let entry = ctx.sessionManager?.getLeafEntry?.();
    // The UI extension can load before the extension finalizing message_end.
    if (entry?.type === "message" && entry.message.role === "assistant" &&
        entry.message.stopReason === "error" && entry.message.errorMessage?.startsWith("UD 已暂停。"))
      run.outcome = "已暂停";
    while (entry && entry.id !== run.first && entry.type !== "message") {
      if (entry.type === "custom_message" && entry.customType === "ud-paused") {
        run.outcome = "已暂停";
        break;
      }
      entry = entry.parentId ? ctx.sessionManager.getEntry(entry.parentId) : undefined;
    }
    const label = event.aborted ? "已中断" : run.outcome;
    titles.settled(ctx, label === "完成");
    const duration = performance.now() - run.start;
    const stats = [label, "用时 " + (duration < 1000 ? "<1s" : elapsedTime(duration)),
      run.tools && "工具 " + run.tools, run.errors && "工具错误 " + run.errors].filter(Boolean).join(" · ");
    const color = label === "失败" ? "error" : label !== "完成" || run.errors ? "warning" : "dim";
    resetRun();
    ctx.ui.setWorkingMessage("处理中");
    ctx.ui.setWidget("ud-summary", (_, theme) => ({
      render: width => [clip(theme.fg(color, " " + stats), width)],
      invalidate() {},
    }));
  });
}
