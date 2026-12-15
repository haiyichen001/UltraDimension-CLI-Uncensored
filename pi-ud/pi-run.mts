import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Profile } from "./core.ts";

export async function throughPi(opts: {
  piPath: string | undefined;
  cwd: string;
  provider: string;
  model: string;
  profile: Profile;
  prompt: string;
  review: boolean;
  responseMs: number;
  entry?: string;
}) {
  const { piPath, cwd, provider, model, profile, prompt, review, responseMs } = opts;
  if (!piPath || !existsSync(piPath)) throw Error("需要通过 UD_PI_HOME 指定 Pi 安装目录");
  const args = [
    piPath,
    "--offline",
    "--no-extensions",
    "--no-tools",
    "--no-mcp",
    "--no-skills",
    "--no-context-files",
    "--no-prompt-templates",
    "--no-session",
    "--model",
    provider + "/" + model,
    "--mode",
    "json",
    "-e",
    opts.entry ?? join(import.meta.dirname, "index.ts"),
    "--ud-eval",
    "--ud-profile",
    profile,
    "--ud-review",
    review ? "on" : "off",
    "-p",
    prompt,
  ];
  const events = await new Promise<any[]>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: responseMs * (review ? 2 : 1),
    });
    let stderr = "";
    const completed: any[] = [];
    // Pi streams many incremental events. Only retain terminal messages and errors.
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) => {
      if (!line.trim()) return;
      try {
        const e = JSON.parse(line);
        if (["message_end", "extension_error", "tool_execution_start"].includes(e.type)) completed.push(e);
      } catch (err) {
        reject(err);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) =>
      code !== 0 || stderr.trim() ? reject(Error(stderr || "Pi 退出码 " + code)) : resolve(completed),
    );
  });
  const responses = [];
  for (const evt of events) {
    if (evt.type === "extension_error") throw Error(JSON.stringify(evt));
    if (evt.type === "tool_execution_start") throw Error("评测禁用工具");
    if (evt.type !== "message_end" || evt.message.role !== "assistant") continue;
    const m = evt.message;
    if (!["stop", "length"].includes(m.stopReason) || m.provider !== provider || m.model !== model)
      throw Error(m.errorMessage || "非预期的回复 " + m.provider + "/" + m.model + " " + m.stopReason);
    responses.push({
      text: m.content
        .filter((b: { type: string }) => b.type === "text")
        .map((b: { text: string }) => b.text)
        .join(""),
      stop: m.stopReason,
      input: m.usage.input + m.usage.cacheRead + m.usage.cacheWrite,
      output: m.usage.output,
      cached: m.usage.cacheRead,
      tokens: m.usage.totalTokens,
    });
  }
  if (!responses.length || responses.length > (review ? 2 : 1))
    throw Error("异常回答次数 " + responses.length);
  return responses;
}
