import { homedir } from "node:os";
import { CustomEditor, getMarkdownTheme, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Markdown, visibleWidth, type AutocompleteProvider, type Component } from "@earendil-works/pi-tui";
import {
  actionBorder, clean, clip, commandMenu, editorBorder, elapsedTime, hideSkillWarnings,
  nativeSelectorOpen, removeToggleStatus, retireDraft, split, styleSummary, taskNotice, welcome, withTaskNotice, workingFrames, type SessionInfo,
} from "./layout.ts";
import { registerTools } from "./tools.ts";
import { sessionTitles } from "./title.ts";
import { answerText, renderReply } from "./reply.ts";
import { registerBtw } from "./btw.ts";

// A tool call running this long gets an interrupt reminder on the working
// line, like the model's 30-second quiet notice.
const TOOL_WAIT_NOTICE_MS = 60_000;

function sessionInfo(pi: ExtensionAPI, ctx: ExtensionContext, ud: boolean): SessionInfo {
  const model = ctx.model;
  return {
    model: clean(model?.id ?? "未选择模型"),
    provider: clean(model?.provider ?? "—"),
    thinking: pi.getThinkingLevel(),
    context: model?.contextWindow,
    ud,
  };
}

function windowSize(size?: number) {
  if (size === 1_000_000 || size === 1_048_576) return "1M";
  return size && size % 1024 === 0 ? size / 1024 + "K" : size?.toLocaleString("en-US") ?? "—";
}

export default function ui(pi: ExtensionAPI) {
  const btw = registerBtw(pi);
  let listFocused = false;
  let dockVisible = false;
  let background = "";
  let agentNotice = false;
  let redraw: (() => void) | undefined;
  pi.events?.on("ud:agent-progress", value => {
    background = typeof value === "string" ? clean(value) : "";
    if (run) {
      if (background) run.delegated = true;
      run.tick();
    }
    else redraw?.();
  });
  let onReview: ((id: unknown) => void) | undefined;
  pi.events?.on("ud:web-review", id => onReview?.(id));
  pi.events?.on("ud:agent-list", active => { listFocused = active === true; });
  pi.events?.on("ud:agent-dock", visible => { dockVisible = visible === true; });
  const tools = registerTools(pi, () => dockVisible || listFocused);
  pi.registerMarkdownTransformer(renderReply, { messageTypes: ["assistant", "assistant-thinking"] });
  pi.registerMessageRenderer?.("web-sources", (message, options) => {
    if (typeof message.content !== "string") return;
    return new Markdown("来源核对 · " + message.content, options.outputPad, 0, getMarkdownTheme());
  });
  // Old sessions persisted the model's retry instructions as visible messages.
  for (const name of ["web-check", "web-question", "docs-question", "web-request", "web-condense"])
    pi.registerMessageRenderer?.(name, () => ({ render: () => [], invalidate() {} }));
  const titles = sessionTitles(pi);
  pi.on("session_info_changed", (_, ctx) => titles.changed(ctx));
  let compactHeader = false;
  let task: ReturnType<typeof taskNotice>;
  let columns = Infinity;
  const frames = workingFrames();
  // Pi's loader pads both edges and separates the spinner with one space.
  const loaderWidth = visibleWidth(frames[0]) + 3;
  let run: {
    start: number; tools: number; errors: number; phase: string;
    outcome: string; first: string | null; lastModelEvent?: number; tick: () => void; delegated: boolean;
    pending: { id?: string; name?: string; start: number }[];
  } | undefined;
  pi.events?.on("pi-tasks:state", event => {
    task = taskNotice(event, task?.id);
    run?.tick();
  });
  let clock: NodeJS.Timeout | undefined;
  // The interrupt key label follows the user's keybindings, never a
  // hardcoded Esc: captured when the editor component is created and read
  // by the agent tick below, so it must live in this shared scope.
  let interruptKey = "Esc";
  function showPhase(phase: string) {
    if (!run || run.phase === phase) return;
    run.phase = phase;
    run.tick();
  }
  function resetRun() {
    clearInterval(clock);
    clock = undefined;
    run = undefined;
  }
  pi.on("session_shutdown", () => {
    btw.reset(); onReview = undefined; titles.reset(); resetRun(); tools.reset();
    task = undefined;
    background = "";
    agentNotice = false;
    redraw = undefined;
    columns = Infinity;
  });
  pi.on("session_start", (event, ctx) => {
    btw.reset();
    resetRun();
    listFocused = false;
    dockVisible = false;
    if (ctx.mode !== "tui") return;
    tools.reset();
    const branch = ctx.sessionManager.getBranch();
    for (const entry of branch) {
      if (entry.type === "message" && entry.message.role === "assistant") tools.track(entry.message.content);
      else if (entry.type === "custom_message" || entry.type === "compaction" ||
          (entry.type === "message" && entry.message.role === "user")) tools.boundary();
    }
    // Hidden runs occupy no transcript rows. Only the transient loader shows progress.
    ctx.ui.setHiddenThinkingLabel("");
    titles.start(ctx);
    compactHeader = event.reason === "resume" || event.reason === "fork" ||
      branch.some(entry => entry.type === "message");
    const ud = pi.getCommands().some(command => command.name === "ud");
    const read = () => sessionInfo(pi, ctx, ud);
    let header: Component | undefined, editor: CustomEditor | undefined;
    // The transcript starts at the top left. Editor widgets live in the bottom dock.
    ctx.ui.setHeader(tui => {
      redraw = () => tui.requestRender();
      onReview = id => {
        if (!header || !id || ctx.sessionManager.getLeafId() !== id) return;
        retireDraft(tui.children, header);
        showPhase("正在核对原文");
        tui.requestRender();
      };
      let last = "", lines: string[] = [];
      let firstFrame = true;
      return header = {
        invalidate() { last = ""; },
        render(width) {
          if (columns !== width) {
            columns = width;
            run?.tick();
          }
          if (!process.argv.includes("--verbose")) hideSkillWarnings(tui.children, this);
          styleSummary(tui.children, this, ctx.ui.theme);
          if (firstFrame) {
            firstFrame = false;
            titles.show(ctx);
          }
          const menu = editor?.isShowingAutocomplete() ? editor.getAutocompleteMaxVisible() + 1 : 0;
          const rows = nativeSelectorOpen(tui.children) ? 0 : tui.terminal.rows - menu;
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
      interruptKey = keys.getKeys("app.interrupt")[0] ?? interruptKey;
      class BrandEditor extends CustomEditor {
        addToHistory(text: string) {
          if (!/^\/btw(?:\s|$)/.test(text.trimStart())) super.addToHistory(text);
        }
        setAutocompleteProvider(provider: AutocompleteProvider) {
          super.setAutocompleteProvider(commandMenu(provider));
        }
        handleInput(data: string) {
          // A busy Windows console can deliver Escape and the next IME commit
          // together. Pi parses the first ideograph as an unbound Meta key.
          if (/^\x1b[\p{Script=Han}，。！？]$/u.test(data)) {
            this.handleInput("\x1b");
            super.handleInput(data.slice(1));
            return;
          }
          if (this.isShowingAutocomplete() && this.getText() === "/" && keys.matches(data, "tui.select.cancel")) {
            super.handleInput(data);
            if (!this.isShowingAutocomplete() && this.getText() === "/") this.setText("");
            return;
          }
          const toolsKey = keys.matches(data, "app.tools.expand");
          if (!header || (!toolsKey && !keys.matches(data, "app.thinking.toggle"))) return super.handleInput(data);
          const state = () => toolsKey ? ctx.ui.getToolsExpanded() : pi.getSettings().hideThinkingBlock;
          const previous = state();
          super.handleInput(data);
          const current = state();
          if (previous !== current) removeToggleStatus(tui.children, header, toolsKey
            ? "Tool output: " + (current ? "expanded" : "collapsed")
            : "Thinking blocks: " + (current ? "hidden" : "visible"));
        }
        render(width: number) {
          // The overlay owns the keyboard. In particular, Escape here must
          // never be advertised as cancelling the main task.
          if (btw.isOpen()) {
            const border = this.borderColor("─".repeat(width));
            return [border, run ? ctx.ui.theme.fg("dim", clip(" 主任务继续运行", width)) : "", border];
          }
          const lines = super.render(width);
          if (listFocused || this.getText() || this.isShowingAutocomplete() || lines.length !== 3) return lines;
          const hint = run ? " 输入补充要求，或用 /btw 随口问" : " 输入消息，按 / 查看命令";
          // Leave the terminal cursor marker and the editable buffer intact.
          lines[1] = lines[1].replace(/ +$/, spaces => {
            const text = spaces.length >= visibleWidth(hint) ? hint : run ? " /btw 随口问" : " 输入消息";
            if (!text || spaces.length < visibleWidth(text)) return spaces;
            return ctx.ui.theme.fg("dim", text) + spaces.slice(visibleWidth(text));
          });
          return lines;
        }
        protected renderBottomBorder(width: number, hidden: number) {
          if (hidden || listFocused) return super.renderBottomBorder(width, hidden);
          if (this.isShowingAutocomplete()) {
            const up = keys.getKeys("tui.select.up")[0], down = keys.getKeys("tui.select.down")[0];
            const cancelLabel = this.getText() === "/" ? "关闭并清空" : "关闭";
            return actionBorder(width, ctx.ui.theme, this.borderColor, [
              [up === "up" && down === "down" ? "上下键" : undefined, "选择"],
              [keys.getKeys("tui.select.cancel")[0], cancelLabel],
              [keys.getKeys("tui.select.confirm")[0], "确认"],
              [keys.getKeys("tui.input.tab")[0], "补全"],
            ]);
          }
          if (!run) return super.renderBottomBorder(width, hidden);
          return actionBorder(width, ctx.ui.theme, this.borderColor, [
            [keys.getKeys("app.interrupt")[0], "中断"],
            [keys.getKeys("tui.input.submit")[0], "补充"],
            [keys.getKeys("app.message.followUp")[0], "排队"],
          ]);
        }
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
      return editor = new BrandEditor(tui, {
        ...theme,
        selectList: {
          ...theme.selectList,
          selectedText: text => ctx.ui.theme.fg("accent", text.replace(/^→ /u, "● ")),
        },
      }, keys);
    });
    ctx.ui.setWorkingIndicator({
      frames,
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
          const fits = (left: string, right: string) => visibleWidth(left) + 2 + visibleWidth(right) <= width;
          let right = theme.fg("accent", info.thinking) + "  " + usageText;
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
  pi.on("before_agent_start", event => {
    agentNotice = event.messageType === "custom" && event.message.customType.startsWith("subagent");
  });
  pi.on("agent_start", (_, ctx) => {
    if (ctx.mode !== "tui" || run) return;
    tools.boundary();
    compactHeader = true;
    ctx.ui.setWidget("ud-summary", undefined);
    const start = performance.now();
    const tick = () => {
      if (!run) return;
      const now = performance.now();
      const width = columns - loaderWidth;
      const tool = run.pending[0];
      let line: string;
      if (tool) {
        // While a tool runs, its own wait is what the user is watching: the
        // clock starts at this call and stays on the oldest pending call, so
        // parallel calls cannot reset it. The turn clock resumes afterwards.
        const waited = now - tool.start;
        const subject = tool.name ? "工具 " + tool.name : "工具";
        line = waited >= TOOL_WAIT_NOTICE_MS
          ? subject + (tool.name ? " " : "") + "已执行 " + elapsedTime(waited) + "，按 " + interruptKey + " 中断"
          : (tool.name === "subagent" ? (background ? "并行处理" : "子代理执行中") : "执行工具" + (tool.name ? " " + tool.name : "")) + " · " + elapsedTime(waited);
      } else {
        const quiet = run.lastModelEvent !== undefined && now - run.lastModelEvent >= 30_000;
        const phase = quiet ? "模型已 30 秒以上没有新响应，按 " + interruptKey + " 中断" : run.phase;
        line = (background && phase === "子代理执行中" ? "并行处理" : phase) + " · " + elapsedTime(now - start);
      }
      ctx.ui.setWorkingMessage(withTaskNotice(visibleWidth(line) > width ? clip(line, width) : line,
        background ? "子代理 " + background : task?.text, width, ctx.ui.theme));
    };
    run = { start, tools: 0, pending: [], errors: 0, phase: "处理中",
      outcome: "完成", first: ctx.sessionManager?.getLeafId?.() ?? null, tick, delegated: agentNotice || !!background };
    agentNotice = false;
    tick();
    clock = setInterval(tick, 1000).unref();
  });
  pi.on("before_provider_request", () => {
    if (!run || run.pending.length) return;
    run.lastModelEvent = performance.now();
    showPhase(run.outcome === "失败" ? "正在重试模型请求" : "等待模型响应");
  });
  pi.on("message_update", ({ assistantMessageEvent }) => {
    if (!run) return;
    run.lastModelEvent = performance.now();
    switch (assistantMessageEvent.type) {
      case "thinking_start":
      case "thinking_delta":
        showPhase("思考中");
        break;
      case "text_start":
        showPhase("正在回复");
        break;
      case "toolcall_start":
        showPhase("准备调用工具");
        break;
    }
  });
  pi.on("tool_execution_start", event => {
    if (!run || event.parentToolCallId) return;
    run.lastModelEvent = undefined;
    run.pending.push({ id: event.toolCallId, name: event.toolName, start: performance.now() });
    if (event.toolName === "subagent") run.delegated = true;
    showPhase(event.toolName === "subagent" ? "子代理执行中" : "执行工具");
  });
  pi.on("tool_execution_end", event => {
    if (!run || event.parentToolCallId) return;
    run.tools++;
    if (event.isError) run.errors++;
    const index = event.toolCallId ? run.pending.findIndex(tool => tool.id === event.toolCallId) : 0;
    if (index >= 0) run.pending.splice(index, 1);
    else if (run.pending.length) run.pending.shift();
    if (!run.pending.length) showPhase("处理中");
  });
  pi.on("message_end", ({ message }, ctx) => {
    if (message.role === "user" || message.role === "custom") tools.boundary();
    if (run && message.role === "custom" && message.customType === "ud-paused") run.outcome = "已暂停";
    if (message.role !== "assistant" || (ctx.mode !== "tui" && ctx.mode !== "print")) return;
    if (ctx.mode === "tui") tools.track(message.content);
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
    const { tools: calls, errors } = run;
    const time = "用时 " + (duration < 1000 ? "<1s" : elapsedTime(duration));
    const color = label === "失败" ? "error" : label !== "完成" || errors ? "warning" : "dim";
    let delegated = run.delegated;
    resetRun();
    ctx.ui.setWorkingMessage("处理中");
    ctx.ui.setWidget("ud-summary", (_, theme) => ({
      render(width) {
        // Parent replies often settle minutes before their background work.
        // Re-read the fleet when it changes, even while the dock is folded.
        const live = background;
        if (live) {
          delegated = true;
          const phase = label === "完成" ? "" : label + " · ";
          const tone = label !== "完成" ? color : live.includes("失败") ? "warning" : "dim";
          return [clip(theme.fg(tone, " " + phase + "子代理 " + live), width)];
        }
        const result = label === "完成" && (task || errors || delegated) ? "本轮结束" : label;
        const stats = [result, time, !task && !errors && calls && "工具 " + calls,
          errors && errors + " 次操作未成功"].filter(Boolean).join(" · ");
        return [withTaskNotice(clip(theme.fg(color, " " + stats), width), task?.text, width, theme)];
      },
      invalidate() {},
    }));
  });
}
