import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { configurePortal } from "./profile.mjs";

// A download identifier alone cannot authorize a device. The browser has
// the signed-in session. Only this process has the fresh verifier.
const portal = "https://ultradimension.cn/";
const hash = value => createHash("sha256").update(value,"ascii").digest("hex");

// Polling budget: 60 attempts of 1500 ms plus the redeem round trip used to
// overrun the 90 s deadline, so the last wait aborted with a raw TimeoutError
// instead of "Authorization expired". Keep the polling inside the budget and
// give the final redeem request whatever time is left.
export const PAIR_BUDGET_MS = 90_000;
export const PAIR_INTERVAL_MS = 1500;
export const PAIR_ATTEMPTS = 55;

async function discard(res) {
  try { await res.body?.cancel?.(); } catch {}
}

function openBrowser(url) {
  return new Promise((resolve,reject) => {
    const browser = spawn(join(process.env.SystemRoot,"explorer.exe"), [url], {
      detached:true, stdio:"ignore", windowsHide:true
    });
    browser.once("error",reject);
    browser.once("spawn",() => { browser.unref(); resolve(); });
  });
}

export async function pair(download, {open=openBrowser, request=fetch, wait=delay}={}) {
  if (!/^[a-f0-9]{32}$/.test(download)) throw Error("Invalid download reference");
  const verifier = randomBytes(32).toString("hex");
  await open(portal + "workspace/cli-link#" + hash(download) + "." + hash(verifier));
  const deadline = Date.now() + PAIR_BUDGET_MS;
  for (let n=0;n<PAIR_ATTEMPTS;n++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await wait(Math.min(PAIR_INTERVAL_MS, remaining));
    const left = deadline - Date.now();
    if (left <= 0) break;
    let res;
    try {
      res = await request(portal + "api/auth/open-model/cli/redeem",{
        method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(left),
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({download,verifier})
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") break;
      throw error;
    }
    if (res.status === 202) { await discard(res); continue; }
    if (res.status !== 200) { await discard(res); throw Error("Download authorization unavailable"); }
    const {key,model} = await res.json();
    if (typeof key!=="string" || !/^sk-ultra-open-[\w-]{43}$/.test(key) || typeof model!=="string")
      throw Error("Invalid portal response");
    const base = new URL("v1",portal);
    base.hostname = "api." + base.hostname;
    await configurePortal(key,model,base.href);
    return;
  }
  throw Error("Authorization expired");
}

if (import.meta.main) {
  // Never forward account data, response bodies or the verifier to the setup log.
  try { await pair(process.argv[2]); }
  catch (error) {
    // Only the error message and a network error code: never account data,
    // response bodies or the verifier.
    const code = error?.cause?.code;
    process.stderr.write((error?.message || String(error)) + (code ? ` (${code})` : "") + "\n");
    process.exitCode = 1;
  }
}
