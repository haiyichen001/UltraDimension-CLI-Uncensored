// Manual virtual-device E2E for the UD mobile web client.
//
// Not part of `npm run check` (CI has no browser): run explicitly with
//   node test/mobile.e2e.mjs
// It logs a scratch profile in through the mock transport, starts the real
// `ud mobile` server, then drives the page in Chromium with Pixel device
// emulation (touch + mobile viewport) and a desktop viewport: token entry,
// a prompt with a tool call, a slash command, an oversized prompt and a
// reload restoring read-only history. Screenshots land in
// <tmp>/ud-mobile-e2e/ for visual inspection.
import { spawn, spawnSync, execSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const here = dirname(resolve(process.argv[1]));
const cliDir = dirname(here);
const entry = resolve(process.env.UD_TEST_ENTRY || join(cliDir, "ud.mjs"));
const node = process.env.UD_TEST_NODE || process.execPath;
const port = Number(process.argv.find((a) => a.startsWith("--port="))?.split("=")[1] || 18765);
const shots = join(tmpdir(), "ud-mobile-e2e");
mkdirSync(shots, { recursive: true });

function loadPlaywright() {
  const req = createRequire(pathToFileURL(join(cliDir, "ud.mjs")).href);
  try { return req("playwright"); } catch { /* fall through to the global install */ }
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  return req(join(globalRoot, "playwright"));
}

const home = mkdtempSync(join(tmpdir(), "ud-mobile-e2e-"));
const transport = pathToFileURL(join(cliDir, "test", "transport.mjs")).href;
const baseEnv = { ...process.env, UD_HOME: join(home, "profile"), PI_OFFLINE: "1" };
delete baseEnv.NODE_OPTIONS;
const traceFile = join(home, "trace.jsonl");
writeFileSync(traceFile, "");

const login = spawnSync(node, [entry, "login", "--base-url", "https://example.invalid/v1", "--key-stdin"], {
  env: { ...baseEnv, NODE_OPTIONS: "--import=" + transport, UD_TEST_ACTIONS: "[]", UD_TEST_TRACE: traceFile },
  cwd: home, encoding: "utf8", timeout: 60000, input: "fake-key\n",
});
if (login.status !== 0) throw Error("login failed: " + (login.stderr || "") + (login.stdout || ""));

const server = spawn(node, [entry, "mobile", "--port", String(port), "--host", "127.0.0.1"], {
  cwd: home, windowsHide: true,
  env: { ...baseEnv, NODE_OPTIONS: "--import=" + transport,
    UD_TEST_ACTIONS: JSON.stringify([["bash", { command: "echo mobile-audit" }], ...Array(30).fill("UD_MOBILE_OK")]), UD_TEST_TRACE: traceFile },
});
let serverLog = "";
server.stdout.on("data", (chunk) => { serverLog += chunk; });
server.stderr.on("data", (chunk) => { serverLog += chunk; });

const url = await new Promise((resolvePromise, rejectPromise) => {
  const deadline = Date.now() + 30000;
  const tick = () => {
    const match = serverLog.match(/http:\/\/\S+/);
    if (match) return resolvePromise(match[0]);
    if (server.exitCode !== null) return rejectPromise(Error("mobile server exited: " + serverLog.slice(-800)));
    if (Date.now() > deadline) return rejectPromise(Error("mobile server start timeout: " + serverLog.slice(-800)));
    setTimeout(tick, 100);
  };
  tick();
});

let browser;
try {
  const { chromium, devices } = loadPlaywright();
  // PLAYWRIGHT_CHROMIUM_PATH lets a machine with an existing browser build
  // (different Playwright revision than the global driver) run this script
  // without downloading another browser first.
  const exeOverride = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  browser = await chromium.launch({ headless: true, ...(exeOverride ? { executablePath: exeOverride } : {}) });

  // Round 1a: virtual Android device (Pixel, touch enabled).
  // Scenario 1: without a token the form shows and input stays disabled;
  // entering the token connects.
  const token = new URL(url).searchParams.get("t");
  const baseUrl = url.split("?")[0];
  const mobileContext = await browser.newContext({ ...devices["Pixel 7"], hasTouch: true });
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await mobilePage.waitForFunction(
    () => document.getElementById("tokenForm")?.hidden === false, null, { timeout: 15000 });
  await mobilePage.waitForFunction(
    () => document.getElementById("input")?.disabled === true, null, { timeout: 15000 });
  await mobilePage.fill("#tokenInput", token);
  await mobilePage.tap("#tokenSave");
  await mobilePage.waitForFunction(
    () => document.getElementById("statusText")?.textContent.includes("已连接"), null, { timeout: 15000 });
  // Scenario 2: a prompt whose reply runs a tool shows the reply and chip.
  await mobilePage.fill("#input", "请回复确认标记");
  await mobilePage.tap("#send");
  await mobilePage.waitForFunction(
    () => document.getElementById("messages")?.textContent.includes("UD_MOBILE_OK"), null, { timeout: 90000 });
  await mobilePage.waitForFunction(
    () => document.querySelector(".tool-chip")?.textContent.includes("bash 完成"), null, { timeout: 15000 });
  const mobileShot = join(shots, "mobile.png");
  await mobilePage.screenshot({ path: mobileShot });
  // Scenario 3: a slash command settles the turn instead of hanging the composer.
  await mobilePage.fill("#input", "/ud");
  await mobilePage.tap("#send");
  await mobilePage.waitForFunction(
    () => !document.getElementById("send")?.disabled, null, { timeout: 20000 });
  // Scenario 4: an oversized prompt is rejected and its bubble marked failed.
  await mobilePage.fill("#input", "x".repeat(20001));
  await mobilePage.tap("#send");
  await mobilePage.waitForFunction(
    () => document.querySelector(".row.user.failed")?.textContent.includes("发送失败"), null, { timeout: 20000 });
  // Scenario 5: reload restores the token and renders read-only history.
  await mobilePage.reload({ waitUntil: "domcontentloaded" });
  await mobilePage.waitForFunction(
    () => document.getElementById("statusText")?.textContent.includes("已连接"), null, { timeout: 15000 });
  await mobilePage.waitForFunction(
    () => document.getElementById("messages")?.textContent.includes("本机最近会话"), null, { timeout: 20000 });
  await mobilePage.waitForFunction(
    () => document.getElementById("messages")?.textContent.includes("UD_MOBILE_OK"), null, { timeout: 20000 });
  await mobileContext.close();

  // Round 1b: desktop viewport for layout comparison.
  const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const desktopPage = await desktopContext.newPage();
  await desktopPage.goto(url, { waitUntil: "domcontentloaded" });
  await desktopPage.waitForFunction(
    () => document.getElementById("statusText")?.textContent.includes("已连接"), null, { timeout: 15000 });
  await desktopPage.fill("#input", "请回复确认标记");
  await desktopPage.click("#send");
  await desktopPage.waitForFunction(
    () => (document.getElementById("messages")?.textContent.match(/UD_MOBILE_OK/g) || []).length >= 2, null, { timeout: 90000 });
  const desktopShot = join(shots, "desktop.png");
  await desktopPage.screenshot({ path: desktopShot });
  await desktopContext.close();

  console.log(JSON.stringify({ ok: true, mobileShot, desktopShot, urlHost: new URL(url).host }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: String(error?.message || error),
    serverLog: serverLog.slice(-1200),
    trace: existsSync(traceFile) ? readFileSync(traceFile, "utf8").slice(-1200) : "" }));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill("SIGTERM");
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => { server.kill("SIGKILL"); resolvePromise(); }, 3000);
    server.once("exit", () => { clearTimeout(timer); resolvePromise(); });
  });
  try { rmSync(home, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp leftovers are harmless */ }
}
