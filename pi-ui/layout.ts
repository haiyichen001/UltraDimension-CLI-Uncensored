import { stripVTControlCharacters } from "node:util";
import { AssistantMessageComponent, CompactionSummaryMessageComponent, ModelSelectorComponent, SettingsSelectorComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, getKeybindings, Spacer, Text, truncateToWidth, visibleWidth, type AutocompleteProvider, type Component } from "@earendil-works/pi-tui";

// UltraDimension logo sampled on a 48 × 52 dot grid, four rows of dots per cell.
const PIXEL_LOGO = [
  "     ⣀⣤⣶⣶⣿⠿⠿⢿⣿⣶⣦⣄⡀",
  "   ⣠⣾⡿⠋⣉⣠⣤⣶⣶⣦⣤⣈⠉⠻⣿⣦⡀",
  "  ⣼⣿⠋⣠⣾⣿⠉⣀⣀⣀ ⠈⠙⢿⣆⠈⢿⣷",
  " ⢰⣿⠇⢀⡉ ⠙⣿⡟⠉⠉⠰⣷⣄⢀⣛⣀⣨⣿⡇",
  " ⢸⣿ ⣿⡇⢠⣷⠈⠻⣶⣄⣀⣤⡿⠟⠋⠉⠉⣿⣷",
  " ⢸⣿⡄⠻⢁⣼⠿⠷⣦⡀⠉⣿⡋⢀⣶⠟⠛⠛⢿⣷⡀",
  " ⠈⢿⣧ ⢸⡇⢸⡷⠘⢷⡄⠙⠻⠿⣷⢲⡆ ⠈⢻⣷⡀",
  "  ⠈⢿⣷⡈⠻⢶⣶⣶⣾⣇⠘⢃ ⢸⡿⠁ ⣶⣾⠿⠇",
  "    ⢻⣷ ⣶⡀⢿⡆⢻⣇⠉⠐⠛⠁⠰⠿⣿⡟",
  "    ⢸⣿⡇⢸⣇⠈⣿⣄⠙⠷⣟⣻⣦⣤⣴⣿⡏",
  "    ⢸⣿⠃⡾⢻⡄⣿⡿⢿⣶⣬⣭⣤⣠⣼⣿⠃",
  "   ⢀⣿⡟ ⣻⡟⠁⣿⡇ ⣽⣿⠋⠉⠉⠉⠁",
  "   ⢸⣿⣷⣶⣿⣷⣶⣿⣷⣶⣿⠇",
];

export function clean(text: string): string {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
}

function documentFor(roots: Component[], header: Component) {
  return roots.find((root): root is Container => root instanceof Container &&
    root.children[0] instanceof Container && root.children[0].children.includes(header));
}

const styled = new WeakSet<Component>();

// Pi prepends a summary on resume and appends it on live compaction, possibly
// followed by a cost notice. Only inspect those slots, even in very long chats.
export function styleSummary(roots: Component[], header: Component, theme: Pick<Theme, "fg">) {
  const chat = documentFor(roots, header)?.children[2];
  if (!(chat instanceof Container)) return;
  const children = chat.children;
  for (const item of [children[1], ...children.slice(-6)]) {
    if (!(item instanceof CompactionSummaryMessageComponent) || styled.has(item)) continue;
    // Leave the native expanded view and unknown versions untouched.
    if (typeof Reflect.get(item, "expanded") !== "boolean") continue;
    const render = item.render.bind(item), mouse = item.handleMouse.bind(item);
    const collapsed = () => Reflect.get(item, "expanded") === false;
    item.render = width => {
      if (!collapsed()) return render(width);
      const key = getKeybindings().getKeys("app.tools.expand")[0];
      const hint = key ? "  " + keyLabel(key) + " 查看摘要" : "";
      const line = " 已整理较早的对话";
      return [theme.fg("dim", clip(line + (visibleWidth(line + hint) <= width ? hint : ""), width))];
    };
    item.handleMouse = event => {
      if (!collapsed()) return mouse(event);
      if (event.type === "click" && event.button === "left") {
        item.setExpanded(true);
        return {handled:true, target:{component:item, originX:event.screenX-event.x,
          originY:event.screenY-event.y, width:event.width, height:1}};
      }
    };
    styled.add(item);
    const tail = children.at(-1);
    if (tail instanceof Text && children.at(-2) instanceof Spacer) {
      const status = clean(tail.render(100)[0] ?? "");
      if (/^Session compacted \d+ times?$/.test(status)) removeToggleStatus(roots, header, status);
    }
  }
}

// Rechecking keeps the original message in the session for the model and
// evidence checks. Only retire the last assistant bubble in our own view.
export function retireDraft(roots: Component[], header: Component) {
  const chat = documentFor(roots, header)?.children[2];
  if (!(chat instanceof Container)) return;
  const draft = chat.children.at(-1);
  if (draft instanceof AssistantMessageComponent) chat.removeChild(draft);
}

// Pi mounts these two built-in selectors in place of the editor. They draw
// their own cursor independently of the editor's autocomplete theme.
export function nativeSelectorOpen(roots: Component[]) {
  for (const slot of roots) {
    if (!(slot instanceof Container) || slot.children.length !== 1) continue;
    const selector = slot.children[0];
    if (!(selector instanceof ModelSelectorComponent || selector instanceof SettingsSelectorComponent)) continue;
    if (!styled.has(selector)) {
      const render = selector.render.bind(selector);
      selector.render = width => render(width).map(line => line.replace(/^((?:\x1b\[[\d;]*m)*)→ /u, "$1● "));
      styled.add(selector);
    }
    return true;
  }
  return false;
}

// Pi 1.10 adds a status pair synchronously after a toggle. The editor already
// shows that state. Only remove a matching status at the end of our own chat.
export function removeToggleStatus(roots: Component[], header: Component, expected: string) {
  const chat = documentFor(roots, header)?.children[2];
  if (!(chat instanceof Container)) return;
  const [gap, message] = chat.children.slice(-2);
  if (!(gap instanceof Spacer) || !(message instanceof Text)) return;
  const lines = message.render(100);
  if (lines.length !== 1 || clean(lines[0]) !== expected) return;
  chat.removeChild(message);
  chat.removeChild(gap);
}

// Pi 1.10 shows diagnostics even in quiet mode. Only touch the resource block
// beside our own header. If Pi changes that layout, leave diagnostics intact.
export function hideSkillWarnings(roots: Component[], header: Component) {
  const resources = documentFor(roots, header)?.children[1];
  if (!(resources instanceof Container)) return;
  const block = resources.children.find(item =>
    item instanceof Text && clean(item.render(100)[0] ?? "") === "[Skill warnings]");
  if (!block) return;
  const gap = resources.children[resources.children.indexOf(block) + 1];
  resources.removeChild(block);
  if (gap instanceof Spacer) resources.removeChild(gap);
}

const descriptions = new Map([
  ["settings", "偏好设置"], ["model", "切换模型"], ["tree", "查看会话分支"],
  ["thinking", "设置推理强度"], ["scoped-models", "选择可快速切换的模型"],
  ["new", "新建会话"], ["resume", "恢复会话"], ["fork", "从历史消息创建分支"],
  ["compact", "压缩上下文"], ["copy", "复制上一条回答"], ["hotkeys", "查看快捷键"],
  ["session", "查看会话信息"], ["name", "重命名会话"], ["quit", "退出"],
]);

export function commandMenu(provider: AutocompleteProvider): AutocompleteProvider {
  return {
    triggerCharacters: provider.triggerCharacters,
    shouldTriggerFileCompletion: provider.shouldTriggerFileCompletion?.bind(provider),
    applyCompletion: provider.applyCompletion.bind(provider),
    async getSuggestions(...args) {
      const result = await provider.getSuggestions(...args);
      if (!result || !/^\/[^\s/]*$/.test(result.prefix)) return result;
      return {
        ...result,
        items: result.items.map(item => item.label !== item.value ? item : {
          ...item, label: "/" + item.value, description: descriptions.get(item.value) ?? item.description,
        }),
      };
    },
  };
}

export function clip(text: string, width: number): string {
  return width > 0 ? truncateToWidth(text, width, "…") : "";
}

export function split(left: string, right: string, width: number): string {
  const room = width - visibleWidth(right);
  if (room <= 2) return clip(right, width);
  const first = clip(left, room - 2);
  return first + " ".repeat(Math.max(0, room - visibleWidth(first))) + right;
}

interface EditorHints {
  tools?: string;
  thinking?: string;
  toolsExpanded: boolean;
  thinkingHidden: boolean;
}

export function keyLabel(key: string) {
  if (key === "escape") return "Esc";
  return key.split("+").map(part => {
    if (part === "alt" && process.platform === "darwin") return "Option";
    return part.charAt(0).toUpperCase() + part.slice(1);
  }).join("+");
}

export function actionBorder(width: number, theme: Theme, border: (s: string) => string,
  actions: [string | undefined, string][]) {
  let help = "";
  for (const [key, action] of actions) {
    if (!key) continue;
    const next = theme.fg("accent", keyLabel(key)) + theme.fg("muted", " " + action);
    if (visibleWidth(help) + visibleWidth(next) + 4 <= width) help += (help ? "  " : "") + next;
  }
  if (help) help = " " + help + " ";
  return border("─".repeat(width - visibleWidth(help))) + help;
}

export function editorBorder(width: number, theme: Theme, border: (s: string) => string, state: EditorHints) {
  const hint = (key: string | undefined, action: string) =>
    key ? theme.fg("accent", keyLabel(key)) + theme.fg("muted", " " + action) : "";
  const tools = hint(state.tools, state.toolsExpanded ? "收起工具" : "展开工具");
  const thinking = hint(state.thinking, state.thinkingHidden ? "展开思考" : "收起思考");
  // Keep key and action together. Give up the long brand before dropping a shortcut.
  const brand = (name: string) => theme.fg("accent", " ● ") + theme.bold(name) + " ";
  const title = brand("UltraDimension");
  const pair = [tools, thinking].filter(Boolean).join("  ");
  const minRule = 2;
  const fits = (left: string, right: string) => visibleWidth(left) + minRule + visibleWidth(right) <= width;
  const chosen = [pair, tools, thinking].find(text => text && fits("", " " + text + " "));
  let right = chosen ? " " + chosen + " " : "";
  if (tools && chosen === pair) {
    const full = " " + tools + theme.fg("muted", "输出") + (thinking ? "  " + thinking : "") + " ";
    if (fits(title, full)) right = full;
  }
  const left = [title, brand("UD")].find(name => fits(name, right)) ?? "";
  return left + border("─".repeat(width - visibleWidth(left) - visibleWidth(right))) + right;
}

type RGB = [number, number, number];
const blue: RGB = [0, 117, 255], cyan: RGB = [0, 209, 255], violet: RGB = [129, 62, 255];
const tint = (text: string, from: RGB, to: RGB, ratio: number) => {
  if (process.env.NO_COLOR) return text;
  const channels = from.map((v, i) => Math.round(v + (to[i] - v) * ratio));
  return "\x1b[38;2;" + channels.join(";") + "m" + text + "\x1b[39m";
};
function gradient(text: string, from: RGB, to: RGB) {
  return Array.from(text, (ch, i) => tint(ch, from, to, i / Math.max(1, text.length - 1))).join("");
}

const aqua: RGB = [77, 224, 255], lilac: RGB = [184, 143, 255], pink: RGB = [255, 154, 211];

export function workingFrames(): string[] {
  return [0, 1, 2, 3, 4, 3, 2, 1].map(i => gradient("▱".repeat(i) + "▰" + "▱".repeat(4 - i), aqua, lilac));
}

export function elapsedTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(n => String(n).padStart(2, "0")).join(":");
}

// Keep model-written titles, next actions and verification details in /tasks.
// A task can lose its active ID when it moves to review or becomes blocked.
interface Plan {
  status: string;
  planSteps?: { status: string }[];
  blockers?: { resolvedAt?: string }[];
}

export function taskNotice(event: unknown, previousId?: string) {
  const data = event as { version?: number; reason?: string;
    state?: { activeTaskId?: string; tasks?: Record<string, Plan> } } | undefined;
  if (data?.version !== 1) return;
  const id = data.state?.activeTaskId ?? (data.reason === "task_mutation" ? previousId : undefined);
  const plan = id && data.state?.tasks?.[id];
  if (!id || !plan || !["active", "blocked", "review"].includes(plan.status)) return;
  if (plan.status === "blocked" || plan.blockers?.some(b => !b.resolvedAt)) return { id, text: "任务受阻" };
  if (plan.status === "review") return { id, text: "计划待验收" };
  if (!plan.planSteps?.length) return { id, text: "任务进行中" };
  const open = plan.planSteps.filter(step => step.status === "pending" || step.status === "active");
  return { id, text: open.length ? `计划还剩 ${open.length} 步` : "计划待验收" };
}

export function withTaskNotice(line: string, notice: string | undefined, width: number, theme: Pick<Theme, "fg">) {
  const tail = notice && " · " + notice;
  if (!tail || visibleWidth(line) + visibleWidth(tail) > width) return line;
  return line + theme.fg("dim", tail);
}

export interface SessionInfo {
  model: string;
  provider: string;
  thinking: string;
  context: number | undefined;
  ud: boolean;
}
export function welcome(info: SessionInfo, width: number, rows: number, resumed: boolean): string[] {
  const color = (text: string, rgb: RGB) => tint(text, rgb, rgb, 0);
  const accent = (text: string) => color(text, [77, 209, 255]);
  const soft = (text: string) => color(text, [156, 177, 207]);
  const bright = (text: string) => color(text, [232, 240, 255]);
  const edge = (text: string) => color(text, [70, 90, 132]);
  const brand = gradient("超维方程", [66, 224, 255], [132, 157, 255]);
  const title = brand + soft("  /  ") + gradient("UltraDimension", aqua, pink);
  const subtitle = color("UD-Uncensored · 开源终端助手", [192, 164, 255]);
  if (resumed || width < 42 || rows < 20) {
    const full = title + soft("   ·   ") + (resumed ? info.model : subtitle);
    return [visibleWidth(full) <= width ? full : clip(title, width)];
  }

  const wide = width >= 76 && rows >= 24;
  const inner = Math.min(width - 2, wide ? 74 : 50);
  const frame = (s: string) => edge("│") + truncateToWidth(s, inner, "…", true) + edge("│");
  const top = edge("╭── ") + title + edge(" " + "─".repeat(inner - visibleWidth(title) - 4) + "╮");
  const capacity = info.context ? info.context.toLocaleString("en-US") + " tokens" : "—";
  const field = (key: string, value: string) => soft(key) + " ".repeat(12 - visibleWidth(key)) + value;
  const commands = [
    ["/model", "切换模型"], ["/settings", "偏好设置"],
    ...(info.ud ? [["/ud", "任务模式"]] : []), ["/btw", "随口问"],
  ];
  const shortcut = ([key, text]: string[], size: number) => accent(key.padEnd(size)) + "  " + soft(text);
  const commandRows: string[] = [];
  for (let i = 0; i < commands.length; i += 2) {
    const first = shortcut(commands[i], 6);
    commandRows.push(first + (commands[i + 1] ? "     " + shortcut(commands[i + 1], 9) : ""));
  }
  const fields = [
    field("模型服务", bright(info.provider)),
    field("推理强度", accent(info.thinking)),
    field("上下文", bright(capacity)),
  ];
  const content: string[] = [];
  if (wide) {
    const room = inner - 33;
    const rule = edge("─".repeat(room));
    const right = [
      subtitle, "", bright(info.model), "", rule, ...fields, rule, "", ...commandRows,
    ];
    for (const [i, line] of PIXEL_LOGO.entries()) {
      const logo = tint(line, [25, 146, 255], [133, 98, 255], i / (PIXEL_LOGO.length - 1));
      content.push("  " + logo + " ".repeat(28 - visibleWidth(line)) + clip(right[i] ?? "", room));
    }
  } else {
    content.push(subtitle, bright(info.model), "", ...fields, "",
      ...(inner >= 45 ? commandRows : [accent(commands.map(([key]) => key).join("  "))]));
    for (const [i, s] of content.entries()) content[i] = "  " + clip(s, inner - 4);
  }
  return [top, frame(""), ...content.map(frame), frame(""), edge("╰" + "─".repeat(inner) + "╯")];
}
