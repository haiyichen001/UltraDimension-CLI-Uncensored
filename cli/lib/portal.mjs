import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { configurePortal } from "./profile.mjs";

// A download identifier alone cannot authorize a device. The browser has
// the signed-in session. Only this process has the fresh verifier.
const portal = "https://ultradimension.cn/";
const hash = value => createHash("sha256").update(value,"ascii").digest("hex");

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
  const signal = AbortSignal.timeout(90000);
  for (let n=0;n<60;n++) {
    await wait(1500,undefined,{signal});
    const res = await request(portal + "api/auth/open-model/cli/redeem",{
      method:"POST",redirect:"error",cache:"no-store",signal,
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({download,verifier})
    });
    if (res.status === 202) continue;
    if (res.status !== 200) throw Error("Download authorization unavailable");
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
  catch { process.exitCode = 1; }
}
