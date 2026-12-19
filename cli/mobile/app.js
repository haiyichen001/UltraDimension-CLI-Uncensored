"use strict";
const $ = (id) => document.getElementById(id);
const messagesEl = $("messages"), inputEl = $("input"), sendBtn = $("send"),
  dotEl = $("dot"), statusText = $("statusText"), errorBar = $("errorBar"), form = $("composer");

const params = new URLSearchParams(location.search);
let token = params.get("t") || sessionStorage.getItem("ud-mobile-token") || "";
if (params.get("t")) {
  sessionStorage.setItem("ud-mobile-token", token);
  history.replaceState(null, "", location.pathname);
}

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
}
function addTool(name, status) {
  const chip = document.createElement("div");
  chip.className = "tool-chip" + (status === "error" ? " error" : "");
  chip.textContent = name + (status === "running" ? " 执行中" : status === "error" ? " 失败" : " 完成");
  messagesEl.appendChild(chip);
  scrollDown();
}
function addHint(text) {
  const hint = document.createElement("div");
  hint.className = "hint empty-hint";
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
  showError("链接缺少访问令牌。请在电脑上运行 ud mobile，打开终端打印的完整地址。");
  inputEl.disabled = true;
  sendBtn.disabled = true;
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
    else if (d.type === "assistant") addBubble("assistant", d.text);
    else if (d.type === "tool") addTool(d.toolName, d.status);
    else if (d.type === "error") {
      showError(d.message || "执行失败");
      addBubble("assistant", d.message || "执行失败");
    } else if (d.type === "done") {
      setBusy(false);
      inputEl.focus();
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = inputEl.value.trim();
    if (!text || sendBtn.disabled) return;
    addBubble("user", text);
    inputEl.value = "";
    autoResize();
    showError("");
    setBusy(true);
    fetch("/api/prompt", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ud-token": token },
      body: JSON.stringify({ message: text }),
    }).then((r) => {
      if (!r.ok) throw Error("send failed");
    }).catch(() => {
      showError("发送失败，请检查连接后重试。");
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
