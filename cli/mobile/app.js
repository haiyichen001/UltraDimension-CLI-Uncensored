"use strict";
const $ = (id) => document.getElementById(id);
const messagesEl = $("messages"), inputEl = $("input"), sendBtn = $("send"),
  dotEl = $("dot"), statusText = $("statusText"), errorBar = $("errorBar"), form = $("composer"),
  tokenForm = $("tokenForm"), tokenInput = $("tokenInput");

const params = new URLSearchParams(location.search);
let token = params.get("t") || localStorage.getItem("ud-mobile-token") ||
  sessionStorage.getItem("ud-mobile-token") || "";
if (params.get("t")) {
  localStorage.setItem("ud-mobile-token", token);
  sessionStorage.setItem("ud-mobile-token", token);
  history.replaceState(null, "", location.pathname);
}
// The bridge echoes every accepted prompt as a "user" event before the POST
// response returns its id, so the local echo is matched by text once, then
// by id for later events of the same turn.
let localTurnId = null, localTurnText = null, lastUserRow = null;
const toolChips = new Map();
let historyRendered = false;

function setStatus(text, state) {
  statusText.textContent = text;
  dotEl.className = "dot" + (state === true ? " on" : state === false ? " off" : "");
}
function showError(message) {
  errorBar.textContent = message || "";
  errorBar.hidden = !message;
}
function scrollDown() { messagesEl.scrollTop = messagesEl.scrollHeight; }
function addBubble(kind, text) {
  if (kind === "user") document.querySelector(".empty-hint")?.remove();
  const row = document.createElement("div");
  row.className = "row " + kind;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  row.appendChild(bubble);
  messagesEl.appendChild(row);
  scrollDown();
  return row;
}
function markFailed(row) {
  if (!row || row.classList.contains("failed")) return;
  row.classList.add("failed");
  const tag = document.createElement("span");
  tag.className = "failed-tag";
  tag.textContent = "发送失败";
  row.querySelector(".bubble")?.appendChild(tag);
}
function addTool(name, status, toolId) {
  const key = toolId || ("latest:" + name);
  let chip = toolChips.get(key);
  if (!chip) {
    chip = document.createElement("div");
    toolChips.set(key, chip);
    messagesEl.appendChild(chip);
  }
  chip.className = "tool-chip" + (status === "error" ? " error" : "");
  chip.textContent = name + (status === "running" ? " 执行中" : status === "error" ? " 失败" : " 完成");
  if (!toolId && status !== "running") toolChips.delete(key);
  scrollDown();
}
function addHint(text, className = "hint empty-hint") {
  const hint = document.createElement("div");
  hint.className = className;
  hint.textContent = text;
  messagesEl.appendChild(hint);
}
function setBusy(busy) {
  sendBtn.disabled = busy;
  sendBtn.textContent = busy ? "处理中" : "发送";
}
function autoResize() {
  inputEl.style.height = "auto";
  inputEl.style.height = Math.min(Math.max(inputEl.scrollHeight, 46), 120) + "px";
}

if (!token) {
  setStatus("缺少令牌", false);
  showError("还没有访问令牌。在下方粘贴电脑终端 ud mobile 打印的令牌即可连接。");
  tokenForm.hidden = false;
  inputEl.disabled = true;
  sendBtn.disabled = true;
  tokenForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = tokenInput.value.trim();
    if (!value) return;
    localStorage.setItem("ud-mobile-token", value);
    sessionStorage.setItem("ud-mobile-token", value);
    location.search = "?t=" + encodeURIComponent(value);
  });
} else {
  addHint("已连接到本机 UD。发送消息后，回复和工具执行会显示在这里。");
  fetch("/api/status", { headers: { "x-ud-token": token } })
    .then((r) => { if (!r.ok) throw Error("bad status"); return r.json(); })
    .then((d) => { setStatus("已连接 · v" + d.version, true); if (d.busy) setBusy(true); })
    .catch(() => {
      setStatus("连接失败", false);
      showError("无法连接本机服务，请确认 ud mobile 正在运行且令牌正确。");
    });

  const events = new EventSource("/api/events?t=" + encodeURIComponent(token));
  events.onerror = () => setStatus("连接断开，重连中", false);
  events.onmessage = (ev) => {
    let d;
    try { d = JSON.parse(ev.data); } catch { return; }
    if (d.type === "ready") setStatus("已连接 · v" + d.version, true);
    else if (d.type === "history") {
      // EventSource reconnects redeliver history; render it once per page load.
      if (!d.items?.length || historyRendered) return;
      historyRendered = true;
      document.querySelector(".empty-hint")?.remove();
      addHint(d.label || "本机最近会话（只读）· 手机端为独立新会话", "hint");
      for (const item of d.items) addBubble(item.role === "user" ? "user" : "assistant", item.text);
    }
    else if (d.type === "user") {
      // Own echo already rendered at submit time; other clients' prompts show.
      if (d.id === localTurnId || (localTurnText !== null && d.text === localTurnText)) {
        localTurnText = null;
        return;
      }
      addBubble("user", d.text);
    }
    else if (d.type === "assistant") addBubble("assistant", d.text);
    else if (d.type === "tool") addTool(d.toolName, d.status, d.toolId);
    else if (d.type === "notify") {
      if (d.notifyType === "error") showError(d.message || "");
      else if (d.message) addHint(d.message, "hint");
    }
    else if (d.type === "error") {
      showError(d.message || "执行失败");
      addBubble("assistant", d.message || "执行失败");
      if (d.id && d.id === localTurnId) markFailed(lastUserRow);
    } else if (d.type === "done") {
      setBusy(false);
      inputEl.focus();
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = inputEl.value.trim();
    if (!text || sendBtn.disabled) return;
    lastUserRow = addBubble("user", text);
    localTurnText = text;
    localTurnId = null;
    inputEl.value = "";
    autoResize();
    showError("");
    setBusy(true);
    fetch("/api/prompt", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ud-token": token },
      body: JSON.stringify({ message: text }),
    }).then(async (r) => {
      if (!r.ok) throw Error("send failed");
      const body = await r.json().catch(() => null);
      if (typeof body?.id === "number") localTurnId = body.id;
    }).catch(() => {
      showError("发送失败，请检查连接后重试。");
      markFailed(lastUserRow);
      setBusy(false);
    });
  });

  inputEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  inputEl.addEventListener("input", autoResize);
}
