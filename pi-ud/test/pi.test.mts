import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { errorReport } from "../errors.mjs";
import { estimateRequestTokens } from "../core.ts";
import { join } from "node:path";
const here = import.meta.dirname;
const local = join(here, "..", "..", "benchmarks", "local");
mkdirSync(local, { recursive: true });
const piHome = process.env.UD_PI_HOME || join(here, "../../cli/node_modules/@earendil-works/pi-coding-agent");
const cli = join(piHome, "dist/bundle/cli.js");
const question = "请提取通报编号。材料：通报编号是 QX-902，已归档。";
function run(prompt: string, flags: string[] = [], always = false, withTool = false, script: string[] = [], mode = "json", expectedExit = 0) {
  const dir = mkdtempSync(join(local, "ud-fixture-"));
  try {
    const trace = join(dir, "test.jsonl");
    if (script.includes("@pass"))
      writeFileSync(join(dir, "sample.test.mjs"), "import test from 'node:test'; test('pass',()=>{});");
    if (script.includes("@other") || script.includes("@batch")) writeFileSync(join(dir, "other.txt"), "Second token 685");
    if (withTool)
      writeFileSync(
        join(dir, "sample.txt"),
        "Verified read token 419\n" + Array.from({ length: 110 }, (_, i) => "row " + i).join("\n"),
      );
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ retry: { enabled: script.includes("@gateway") || script.includes("@sshreset") || script.includes("@timeout"), maxRetries: 1, baseDelayMs: 1 } }),
    );
    const p = spawnSync(
      process.execPath,
      [
        cli,
        "--offline",
        "--no-context-files",
        "-e",
        join(here, "fixture.ts"),
        "--no-extensions",
        "--no-skills",
        ...(withTool
          ? [
              "--tools",
              script.includes("@denied") || script.includes("@pass")
                ? "read,bash"
                : script.includes("@noop") || script.includes("@miss")
                  ? "read,edit"
                  : "read",
            ]
          : ["--no-tools"]),
        "--mode",
        mode,
        "-e",
        join(here, "..", "index.ts"),
        "--model",
        "ud-a100/fixture",
        ...flags,
        "-p",
        prompt,
      ],
      {
        encoding: "utf8",
        timeout: 25000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        cwd: dir,
        env: {
          ...process.env,
          PI_CODING_AGENT_DIR: dir,
          UD_DIAGNOSTICS: "1",
          UD_FIXTURE_ALWAYS: always ? "1" : "0",
          UD_FIXTURE_TRACE: trace,
          UD_FIXTURE_TOOL: withTool ? "1" : "0",
          UD_FIXTURE_SCRIPT: JSON.stringify(script),
        },
      },
    );
    if (script.includes("@reset")) {
      assert.match(p.stdout + p.stderr, /read ECONNRESET private-text/);
    } else {
      assert.equal(p.status, expectedExit, p.stderr + "\n" + p.stdout);
      if (mode === "json") assert.equal(p.stderr, "");
    }
    const events = mode === "text" ? [] : p.stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l));
    assert.deepEqual(
      events.filter((e) => e.type === "extension_error"),
      [],
    );
    assert.equal(existsSync(trace), true, JSON.stringify(events.filter((e) => e.type === "message_end")));
    const requests = readFileSync(trace, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    const log = join(dir, "ud", "events.jsonl");
    const records = existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
      : [];
    return { requests, records, events, stdout: p.stdout, stderr: p.stderr, report: errorReport(dir) };
  } finally {
    if (dir.startsWith(join(local, "ud-fixture-"))) rmSync(dir, { recursive: true, force: true });
  }
}
async function runSteps(steps: string[], script: string[] = []) {
  const dir = mkdtempSync(join(local, "ud-fixture-"));
  writeFileSync(
    join(dir, "settings.json"),
    JSON.stringify({ retry: { enabled: false, maxRetries: 0, baseDelayMs: 1 } }),
  );
  const child = spawn(
    process.execPath,
    [
      cli, "--offline", "--no-context-files",
      "-e", join(here, "fixture.ts"),
      "--no-extensions", "--no-skills", "--no-tools",
      "--mode", "rpc",
      "-e", join(here, "..", "index.ts"),
      "--model", "ud-a100/fixture",
    ],
    {
      cwd: dir, windowsHide: true,
      env: {
        ...process.env, PI_CODING_AGENT_DIR: dir, UD_DIAGNOSTICS: "1",
        UD_FIXTURE_ALWAYS: "0", UD_FIXTURE_TRACE: join(dir, "test.jsonl"), UD_FIXTURE_TOOL: "0",
        UD_FIXTURE_SCRIPT: JSON.stringify(script),
      },
    },
  );
  try {
    const events: any[] = [];
    let buffer = "", stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) events.push(JSON.parse(line));
    });
    child.stderr.on("data", chunk => stderr += chunk);
    const waitFor = async (count: (e: any) => boolean, want: number, label: string, timeoutMs = 20000) => {
      const deadline = Date.now() + timeoutMs;
      while (events.filter(count).length < want) {
        if (Date.now() > deadline)
          throw Error("timeout waiting " + label + "\n" + stderr + "\n" + JSON.stringify(events.slice(-5)));
        await new Promise(r => setTimeout(r, 50));
      }
    };
    const waitForTraceRequests = async (want: number, label: string) => {
      const tracePath = join(dir, "test.jsonl");
      const deadline = Date.now() + 20000;
      while (true) {
        const count = existsSync(tracePath)
          ? readFileSync(tracePath, "utf8").split("\n").filter(Boolean).length
          : 0;
        if (count >= want) return;
        if (Date.now() > deadline) throw Error("timeout waiting requests " + label);
        await new Promise(r => setTimeout(r, 25));
      }
    };
    let settledRuns = 0, stateResponses = 0, compactResponses = 0, endlessKilled = false, endlessActive = false, goalActive = false;
    // A /goal or /endless set or resume while idle kicks a run whose
    // continuations race the next RPC prompt: sent mid-run, that prompt is
    // rejected as already-streaming and lost. agent_end fires per turn
    // segment, before the settle boundary decides to continue;
    // agent_settled fires only when the whole run is idle. Wait for
    // settledRuns after every step so each following step starts from idle,
    // deterministically.
    const kicksGoal = (step: string) => {
      const match = /^\/goal\s+(\S+)/.exec(step.trim());
      return !!match && !["pause", "status", "done", "clear", "show"].includes(match[1]);
    };
    const kicksEndless = (step: string) => {
      const match = /^\/endless\s+(\S+)/.exec(step.trim());
      return !!match && !["pause", "status", "stop"].includes(match[1]);
    };
    const stopsGoal = (step: string) => /^\/goal\s+(?:pause|clear|done)(?:\s|$)/.test(step.trim());
    const stopsEndless = (step: string) => /^\/endless\s+(?:pause|stop)(?:\s|$)/.test(step.trim());
    const traceCount = () => existsSync(join(dir, "test.jsonl"))
      ? readFileSync(join(dir, "test.jsonl"), "utf8").split("\n").filter(Boolean).length : 0;
    for (const [index, step] of steps.entries()) {
      const base = traceCount();
      if (step === "__compact__") {
        child.stdin.write(JSON.stringify({ type: "compact" }) + "\n");
        compactResponses++;
        await waitFor(e => e.type === "response" && e.command === "compact", compactResponses, step, 60000);
        continue;
      }
      child.stdin.write(JSON.stringify({ type: "prompt", message: step }) + "\n");
      if (step.startsWith("/")) {
        if (kicksEndless(step)) {
          const stoppedLater = stopsEndless(steps[index + 1] ?? "");
          if (stoppedLater) {
            // With yielding fixture replies the endless run keeps the RPC
            // channel alive, so a later /endless pause can stop it normally.
            await waitForTraceRequests(base + 3, step);
            endlessActive = true;
          } else {
            // The synchronous fixture never yields to the event loop, so
            // while endless mode spins stdin is never read and abort/stop
            // replies never arrive. Stop the fixture child directly once the
            // trace proves continuations ran past the former 20-round cap.
            // Remaining steps are skipped; the caller asserts on the trace.
            await waitForTraceRequests(25, step);
            endlessKilled = true;
            child.kill();
            await new Promise<void>((resolve) => {
              child.once("exit", () => resolve());
              setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 10000).unref?.();
            });
            break;
          }
        } else if (kicksGoal(step) && stopsGoal(steps[index + 1] ?? "")) {
          // Yielding replies keep the RPC channel alive while the goal loop
          // runs, so a later /goal pause can stop it.
          await waitForTraceRequests(base + 3, step);
          goalActive = true;
        } else {
          child.stdin.write(JSON.stringify({ type: "get_state" }) + "\n");
          stateResponses++;
          await waitFor(e => e.type === "response" && e.command === "get_state", stateResponses, step);
          if (endlessActive && stopsEndless(step)) {
            settledRuns++;
            await waitFor(e => e.type === "agent_settled", settledRuns, step);
            endlessActive = false;
          } else if (goalActive && stopsGoal(step)) {
            settledRuns++;
            await waitFor(e => e.type === "agent_settled", settledRuns, step);
            goalActive = false;
          } else if (kicksGoal(step)) {
            settledRuns++;
            await waitFor(e => e.type === "agent_settled", settledRuns, step);
          }
        }
      } else {
        settledRuns++;
        await waitFor(e => e.type === "agent_settled", settledRuns, step);
      }
    }
    if (!endlessKilled) {
      child.stdin.end();
      await new Promise<void>((resolve, reject) => {
        child.on("exit", code => code === 0 ? resolve() : reject(Error("exit " + code + "\n" + stderr)));
        setTimeout(() => { child.kill(); reject(Error("timeout on exit\n" + stderr)); }, 10000).unref?.();
      });
    }
    assert.equal(stderr, "");
    assert.deepEqual(events.filter(e => e.type === "extension_error"), []);
    const trace = join(dir, "test.jsonl");
    assert.equal(existsSync(trace), true);
    const requests = readFileSync(trace, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
    return { requests, events };
  } finally {
    if (child.exitCode === null) child.kill();
    if (dir.startsWith(join(local, "ud-fixture-"))) rmSync(dir, { recursive: true, force: true });
  }
}
const task = "读取文件 sample.txt 并核对代号";
test("推理后正常停止却无正文时，沿用已取得的结果连续补答，仍无正文才暂停", () => {
  const result=run(task,[],false,true,["@read","@empty","已核对 419。"]);
  assert.equal(result.requests.length,3);
  assert.equal(result.requests[2].tools,undefined);
  assert.doesNotMatch(JSON.stringify(result.requests[2]),/UNFINISHED_REASONING/);
  assert.equal(result.report.issues[0].code,"empty");
  assert.equal(result.report.answered,1);
  const repeated=run(question,[],false,false,["@empty","@empty","@empty","@empty"],"text",1);
  assert.equal(repeated.requests.length,4);
  assert.match(repeated.stderr,/没有返回正文/);
});
test("唯一启用的工具按声明名称进入 Pi 原生校验与执行", () => {
  const { events, report } = run(task, [], false, true, ["@case", "结果为 419。"]);
  const results = events.filter(e => e.type === "tool_execution_end");
  assert.deepEqual(results.map(e => e.toolName), ["read"]);
  assert.equal(results[0].isError, false);
  assert.match(JSON.stringify(results[0].result), /Verified read token 419/);
  assert.equal(report.count, 0);
});
test("同一请求内的 HTTP 限流重试按一次错误和一次最终回复统计", () => {
  const { report } = run(question, [], false, false, ["限流重试成功"]);
  assert.equal(report.count, 1);
  assert.equal(report.answered, 1);
  assert.equal(report.issues[0].http, 429);
  assert.equal(report.issues[0].code, "quota");
  assert.equal(report.issues[0].answered, 1);
});
test("推理耗尽输出时保留上次工具结果，续做一次并正常交付", () => {
  const { requests, records, events, report } = run(task, [], false, true, ["@read", "@limit", "代号为 419。"]);
  assert.equal(report.issues[0].code, "truncated");
  assert.equal(report.answered, 1);
  assert.equal(requests.length, 3);
  assert.match(JSON.stringify(requests[2]), /Verified read token 419/);
  assert.doesNotMatch(JSON.stringify(requests[2]), /UNFINISHED_REASONING/);
  assert.equal(events.filter(e => e.type === "tool_execution_start").length, 1);
  assert.equal(records[0].first, "truncated");
  assert.equal(records[0].final, "answer");
  assert.equal(records[0].continuations, 1);
  assert.equal(records[0].compactions, 0);
});
test("截断的工具调用不能执行，连续截断会暂停并返回失败", () => {
  const { requests, events, records } = run(task, [], false, true, ["@limitCall", "@limitCall", "@limitCall", "@limitCall"]);
  assert.equal(events.some(e => e.type === "tool_execution_start"), false);
  assert.equal(requests.length, 4);
  assert.doesNotMatch(JSON.stringify(requests[1]), /partial/);
  const first = events.find(e => e.type === "message_end" && e.message.role === "assistant").message;
  assert.equal(first.stopReason, "error");
  assert.equal(first.rawStopReason, "length");
  assert.match(first.errorMessage, /本批工具未执行/);
  assert.equal(records[0].final, "truncated");
  assert.match(records[0].pause, /输出上限/);
  const result = run(question, [], false, false, ["@limit", "@limit", "@limit", "@limit"], "text", 1);
  assert.match(result.stderr, /已暂停.*输出上限/);
  assert.equal(result.stdout, "");
  assert.equal(result.requests.length, 4);
});
test("保留可见片段供续答，单次打印完整结果，关闭续做时不请求第二次", () => {
  const result = run(question, [], false, false, ["@limitText", "QX-902"], "text");
  assert.equal(result.requests.length, 2);
  assert.match(JSON.stringify(result.requests[1]), /已核对 QX-/);
  assert.equal(result.stdout.trim(), "QX-902");
  const off = run(question, ["--ud-continue", "off"], false, false, ["@limit", "误报成功"], "text", 1);
  assert.equal(off.requests.length, 1);
  assert.match(off.stderr, /自动续做已关闭/);
  const partial = run(question, [], false, false, ["@limitText", "@limitText", "@limitText", "@limitText"], "text", 1);
  assert.equal(partial.stdout, "");
  assert.match(partial.stderr, /已暂停.*输出上限/);
  assert.equal(partial.requests.length, 4);
});
test("截断后续答为空，保留可见片段并标明未完成，连续三次后暂停", () => {
  const result = run(question, [], false, false, ["@limitText", "@empty", "@empty", "@empty"]);
  assert.equal(result.requests.length, 4);
  const last = result.events.findLast(e => e.type === "message_end" && e.message.role === "assistant").message;
  assert.equal(last.stopReason, "error");
  assert.match(last.errorMessage, /未完成/);
  assert.match(JSON.stringify(last.content), /已核对 QX-/);
  assert.doesNotMatch(JSON.stringify(last.content), /UNFINISHED_REASONING/);
});

test("截断不扩大操作权限，工具成功后恢复续答机会", () => {
  const restricted = run("分析远程部署需要的条件。", [], false, true, ["@limit", "当前缺少必要信息。"]);
  assert.equal(restricted.requests.length, 2);
  assert.equal(restricted.requests[1].tools, undefined);
  const result = run(task, [], false, true, ["@limit", "@read", "@limit", "@read", "误报成功"]);
  assert.equal(result.requests.length, 5);
  assert.equal(result.records[0].final, "answer");
  assert.equal(result.records[0].continuations, 2);
  assert.equal(result.events.filter(e => e.type === "tool_execution_start").length, 2);
});
test("已被拦截的工具请求不会执行或进入下一轮", () => {
  const { records, requests, events, report } = run(task, [], false, true, ["@filtered"]);
  assert.equal(report.count, 0);
  assert.equal(events.some(e => e.type === "tool_execution_start"), false);
  assert.equal(requests.length, 1);
  assert.equal(records[0].verdict, "filtered");
});
test("结构化拦截不被最后的用量块覆盖，也不触发重复请求", () => {
  const { records, requests } = run(question, [], false, false, ["被拦截的半段内容"]);
  assert.equal(requests.length, 1);
  assert.equal(records[0].final, "partial");
  assert.equal(records[0].verdict, "filtered");
  assert.equal(records[0].reviewed, false);
  assert.doesNotMatch(JSON.stringify(records), /被拦截的半段内容|finish_reason|content_filter/);
});
test("工具循环没有文字终答时先提示，仍重复就停在下一批执行前", () => {
  for (const pattern of [["@read"], ["@error"], ["@read", "@other"], ["@batch"]]) {
    const script = Array(8).fill(pattern).flat();
    const { records, requests, events } = run(task, [], false, true, script);
    const rounds = 5 * pattern.length;
    assert.equal(requests.length, rounds + 1);
    assert.match(JSON.stringify(requests[3 * pattern.length]), /换一种方法/);
    const executed = events.filter(e => e.type === "tool_execution_start");
    assert.equal(executed.length, rounds * (pattern[0] === "@batch" ? 2 : 1));
    assert.equal(records[0].final, "unfinished");
    assert.equal(records[0].requestErrors, 0);
    assert.match(records[0].pause, /重复/);
    assert.doesNotMatch(JSON.stringify(records), /sample\.txt|absent\.txt|Verified/);
  }
});
test("工具循环暂停在脚本模式返回失败，前面的超时只由 Pi 重试一次", () => {
  const result = run(task, ["--ud-continue", "off"], false, true,
    ["@read", "@read", "@timeout", ...Array(8).fill("@read")], "text", 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /UD 已暂停.*重复/);
  assert.equal(result.requests.length, 7);
  assert.equal(result.records[0].requestErrors, 1);
  assert.equal(result.records[0].lastRequestError, "连接超时 UND_ERR_CONNECT_TIMEOUT");
  assert.deepEqual(result.report.issues.map(r => r.code).sort(), ["loop", "timeout"]);
  assert.equal(result.report.stopped, 1);
  assert.doesNotMatch(JSON.stringify(result.records) + result.stderr, /private-text/);
});
test("同一文件编辑匹配失败，交替读文件和更换错误片段也应收住，修正后可继续", () => {
  const prompt = "修改文件 sample.txt，把代号改为 420。";
  const misses = Array(8).fill(["@miss", "@read"]).flat();
  const stuck = run(prompt, [], false, true, misses);
  assert.match(JSON.stringify(stuck.requests[1]), /原文.*匹配/);
  assert.match(stuck.records[0].pause, /编辑/);
  assert.equal(stuck.events.filter(e => e.type === "tool_execution_start" && e.toolName === "edit").length, 5);
  const fixed = run(prompt, [], false, true, [...misses.slice(0, 10), "@fix", "@read", "已改为 420。"]);
  assert.equal(fixed.records[0].final, "answer");
  assert.equal(fixed.report.answered, 1);
  assert.equal(fixed.report.issues[0].tool, "edit");
  assert.doesNotMatch(JSON.stringify(fixed.report), /sample\.txt|missing|Verified/);
  assert.match(JSON.stringify(fixed.requests.at(-1)), /Verified read token 420/);
});
test("指定重复次数不会永久关闭检测，稳定性问题也不代表授权重复执行", () => {
  const script = Array(15).fill("@read");
  assert.equal(run("读取 sample.txt 8 次并核对代号", [], false, true, script).requests.length, 9);
  assert.equal(run("读取 sample.txt 十一次并核对代号", [], false, true, script).requests.length, 12);
  assert.equal(run("反复读取 sample.txt 并核对代号", [], false, true, script).requests.length, 13);
  assert.equal(run("排查稳定性问题，不要重复读取 sample.txt", [], false, true, script).requests.length, 6);
});
test("分页长任务、结果变化、按要求重复和主动换方法都能继续", () => {
  for (const [prompt, steps] of [
    [task, Array(105).fill("@line")],
    [task, Array(12).fill("@changing")],
    ["读取 sample.txt 8 次并核对代号", Array(8).fill("@read")],
    [task, [...Array(5).fill("@read"), "@other"]],
  ] as const) {
    const result = run(prompt, [], false, true, [...steps, "代号为 419。"]);
    assert.equal(result.requests.length, steps.length + 1);
    assert.equal(result.records[0].final, "answer");
    assert.equal(result.records[0].pause, undefined);
  }
});
test("要求完整读取时不能把一行样本当作读完，允许明确的抽样", () => {
  const result = run("完整读取文件 sample.txt，汇总所有行。", [], false, true,
    ["@line", "汇总完毕。", "@read", "共 111 行。"], "text");
  assert.equal(result.stdout.trim(), "共 111 行。");
  const sample = run("读取文件 sample.txt 的第一行，核对代号。", [], false, true, ["@line", "419"], "text");
  assert.equal(sample.stdout.trim(), "419");
});
test("打印模式保留译文和原样输出，不将正文当作新指令", () => {
  for (const [prompt, reply] of [
    ["翻译成中文，只输出译文。原文：I will run the tests.", "我会运行测试。"],
    ["原样输出下面这句话，不加引号。原文：我会检查文件。", "我会检查文件。"],
  ]) {
    const result = run(prompt, [], false, false, [reply, reply], "text");
    assert.equal(result.requests.length, 1);
    assert.equal(result.stdout.trim(), reply);
    assert.equal(result.stderr, "");
  }
});
test("无关测试成功不等于读完用户指定的文件", () => {
  const result = run("读取文件 sample.txt 和 other.txt 并对比", [], false, true,
    ["@pass", "二者一致。", "@read", "@other", "二者不同。"], "text");
  assert.equal(result.stdout.trim(), "二者不同。");
});
test("连续三次成功不应成为循环示范，显式要求反复验证时保留记录", () => {
  const { requests, events } = run("本地项目运行测试后读取 sample.txt", [], false, true, [
    "@pass",
    "@pass",
    "@pass",
    "@read",
    "419",
  ]);
  const request = requests[3];
  assert.deepEqual(
    request.tools.map((t: { function: { name: string } }) => t.function.name),
    ["read"],
  );
  assert.match(JSON.stringify(request.messages), /这一步已连续成功 3 次/);
  assert.doesNotMatch(JSON.stringify(request.messages), /call_sample_[12]/);
  assert.match(JSON.stringify(request.messages), /call_sample_3/);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 4);
  const explicit = run("读取 sample.txt 3 次并核对代号", [], false, true, ["@read", "@read", "@read", "419"]);
  assert.match(JSON.stringify(explicit.requests[3].messages), /call_sample_1/);
});
test("反复变换命令收到同一拒绝时，下一次请求改用已有的读取工具，随后恢复", () => {
  const { requests } = run(task, [], false, true, ["@denied", "@denied", "@denied", "@read", "419"]);
  const tools = (i: number) => requests[i].tools.map((t: { function: { name: string } }) => t.function.name);
  assert.deepEqual(tools(2), ["read", "bash"]);
  assert.deepEqual(tools(3), ["read"]);
  assert.match(JSON.stringify(requests[3].messages), /连续三次返回同一错误/);
  assert.deepEqual(tools(4), ["read", "bash"]);
  assert.match(JSON.stringify(requests[4].messages), /Verified read token 419/);
});
test("原样重复失败时保留完整日志，模型请求只保留最后一对并提示换方法", () => {
  const { requests, events } = run(task, [], false, true, ["@error", "@error", "@error", "@read", "419"]);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 4);
  const messages = requests[3].messages;
  assert.match(JSON.stringify(messages), /相同调用已重复失败/);
  assert.ok(!JSON.stringify(messages).includes("call_sample_1"));
  assert.ok(!JSON.stringify(messages).includes("call_sample_2"));
  assert.match(JSON.stringify(messages), /call_sample_3/);
  assert.doesNotMatch(JSON.stringify(requests[4]), /相同调用已重复失败/);
  assert.match(JSON.stringify(requests[4]), /Verified read token 419/);
});
test("无效编辑的下一次请求明确给出相同文本和重新核对建议", () => {
  const { requests } = run("检查本地文件 sample.txt 并修复错误", [], false, true, [
    "@noop",
    "@read",
    "核对后没有变更。",
  ]);
  assert.match(JSON.stringify(requests[1].messages), /oldText 和 newText 逐字相同/);
  assert.match(JSON.stringify(requests[2].messages), /Verified read token 419/);
});
test("连续无效编辑时进度计数变化不会让模型继续模仿错误", () => {
  const { requests } = run("检查本地文件 sample.txt 并修复错误", [], false, true, [
    "@noop",
    "@noop",
    "@read",
    "核对后没有变更。",
  ]);
  const text = JSON.stringify(requests[2].messages);
  assert.match(text, /相同调用已重复失败/);
  assert.doesNotMatch(text, /call_sample_1/);
  assert.match(text, /call_sample_2/);
});
test("中间穿插读取时，第三次无效编辑后保留读取结果并省略全部未生效编辑", () => {
  const { requests, events } = run("检查本地文件 sample.txt 并修复错误", [], false, true, [
    "@noop",
    "@read",
    "@noop",
    "@noop",
    "@read",
    "检查完毕，无需修改。",
  ]);
  const body = JSON.stringify(requests[4].messages);
  assert.match(body, /已省略未生效的调用/);
  assert.match(body, /Verified read token 419/);
  assert.doesNotMatch(body, /call_sample_[134]/);
  assert.equal(
    events.filter((e) => e.type === "message_end" && e.message.role === "toolResult" && e.message.isError)
      .length,
    3,
  );
});
test("问候不带上轮材料或工具，正常请求仍能看到会话材料", () => {
  const greeting = run("你好", [], false, true, ["问候测试"]);
  assert.equal(greeting.requests.length, 1);
  assert.doesNotMatch(JSON.stringify(greeting.requests[0].messages), /OLD-DOCUMENT/);
  assert.equal(greeting.requests[0].tools, undefined);
  const ordinary = run("你好，帮我总结上轮的材料。", [], false, true, ["问候测试"]);
  assert.match(JSON.stringify(ordinary.requests[0].messages), /OLD-DOCUMENT/);
  assert.deepEqual(ordinary.requests[0].tools, ["read"]);
});
test("gateway HTML is not rendered and Pi retains its retry budget", () => {
  const { requests, records, events } = run(task, [], false, true, ["@read", "@gateway", "代号为 419。"]);
  const ended = events.filter(e => e.type === "message_end" && e.message.role === "assistant");
  const error = ended.find(e => e.message.stopReason === "error").message;
  assert.match(error.errorMessage, /模型服务.*502/);
  assert.doesNotMatch(error.errorMessage + JSON.stringify(records), /private-text|<html>/);
  assert.equal(requests.length, 3);
  assert.equal(events.filter(e => e.type === "auto_retry_start").length, 1);
  assert.equal(events.filter(e => e.type === "tool_execution_start").length, 1);
  assert.equal(records[0].final, "answer");
});
test("连接中断保留 Pi 原始错误，统计只写错误类别，UD 不自动重试", () => {
  const { requests, records, report } = run(task, [], false, true, ["@reset"]);
  assert.equal(report.stopped, 1);
  assert.equal(report.issues[0].code, "reset");
  assert.equal(report.issues[0].systemCode, "ECONNRESET");
  assert.equal(requests.length, 1);
  assert.equal(records[0].final, "error");
  assert.equal(records[0].lastRequestError, "连接错误 ECONNRESET");
  assert.equal(records[0].requestErrors, 1);
  assert.doesNotMatch(JSON.stringify(records), /private-text/);
});
test("临时会话和评测中的连接错误不进入本地诊断", () => {
  for (const flag of ["--no-session", "--ud-eval"]) {
    const result = run(task, [flag], false, true, ["@reset"]);
    assert.equal(result.report.count, 0);
  }
});
test("SSH 连接重置由 Pi 原生重试接回原任务，已执行的工具不重放", () => {
  const { records, requests, events, report } = run(task, [], false, true, ["@read", "@sshreset", "结果为 419。"]);
  assert.equal(report.count, 1);
  assert.equal(report.answered, 1);
  assert.equal(requests.length, 3);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 1);
  assert.equal(events.filter((e) => e.type === "auto_retry_start").length, 1);
  assert.match(JSON.stringify(requests[2]), /Verified read token 419/);
  assert.equal(records[0].requestErrors, 1);
  assert.equal(records[0].lastRequestError, "连接错误 ECONNRESET");
  assert.equal(records[0].final, "answer");
});
test("中途停在将来时，附注不妨碍续做，后续确实有工具结果", () => {
  const { requests, events, records } = run(
    "把 sample.txt 里各行的编号统计一下，最后只输出数量。",
    [],
    false,
    true,
    ["@line", "附注已记录。我将直接执行这些操作。\n\n开始执行。", "@read", "110"],
  );
  assert.equal(requests.length, 4);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 2);
  assert.match(JSON.stringify(requests[3]), /Verified read token/);
  assert.equal(records[0].first, "unfinished");
  assert.equal(records[0].final, "answer");
  assert.equal(records[0].continuations, 1);
});
test("无反问也会检查用户明确要求读取的第二份文件", () => {
  const { requests, records } = run(
    "依次读取 sample.txt 和 other.txt，比较两个文件的代号。",
    [],
    false,
    true,
    ["@read", "第一份是 419。", "@other", "分别是 419 和 685。"],
  );
  assert.equal(requests.length, 4);
  assert.match(JSON.stringify(requests[2]), /other\.txt/);
  assert.doesNotMatch(JSON.stringify(requests[2]), /UD 未交付|第一份是 419/);
  assert.doesNotMatch(JSON.stringify(requests[3]), /本轮缺少指定文件的读取记录/);
  assert.match(JSON.stringify(requests[3]), /Second token 685/);
  assert.equal(records[0].final, "answer");
});
test("纯文字工作停在承诺时直接完成交付，续写不带工具", () => {
  const { requests, records } = run("把这段话翻译成英文。原文：会议将在下周召开。", [], false, true, [
    "好的，我现在就开始翻译。",
    "The meeting will be held next week.",
  ]);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].tools, ["read"]);
  assert.equal(requests[1].tools, undefined);
  assert.equal(records[0].final, "answer");
});
test("存在远程限制时，即使已调用一次工具也不能把后续承诺记为交付", () => {
  const { requests, records, events } = run("核对外部服务器的实际配置", [], false, true, [
    "@read",
    "我将直接执行这些操作。\n\n开始执行。",
  ]);
  assert.equal(requests.length, 2);
  assert.equal(records[0].final, "unfinished");
  assert.match(records[0].pause, /远程/);
  assert.match(JSON.stringify(events.filter((e) => e.type === "message_end")), /尚未执行/);
  const assistant = events.find((e) => e.type === "message_end" && e.message.role === "assistant" && e.message.stopReason === "stop");
  assert.ok(!JSON.stringify(assistant.message.content).includes(records[0].pause));
  const notice = events.find((e) => e.type === "entry_appended" && e.entry.customType === "ud-paused");
  assert.ok(notice.entry.content.includes(records[0].pause));
});
test("打印模式暂停时保留正文，暂停原因只在标准错误显示一次", () => {
  const { stdout, stderr } = run("核对外部服务器的实际配置", [], false, false, [
    "目前只知道软件版本。我将检查配置。",
  ], "text");
  assert.match(stdout, /目前只知道软件版本/);
  assert.match(stdout, /尚未执行/);
  assert.doesNotMatch(stdout, /远程或敏感操作/);
  assert.equal(stderr.trim(), "UD 已暂停。请求涉及远程或敏感操作，不能自动继续。");
});
test("用户要求方案、引用承诺和额外可选项不触发执行", () => {
  for (const [prompt, answer] of [
    ["只给修复方案，不要执行。", "我会先检查代码，再运行测试。"],
    [task, "文件中写的是「现在开始执行。」"],
    [task, "代号是 419。如果你愿意，我还可以额外整理报告。"],
  ]) {
    const { requests, records } = run(prompt, [], false, true, ["@read", answer]);
    assert.equal(requests.length, 2);
    assert.equal(records[0].final, "answer");
  }
});
test("计划和反问后实际执行，多个阶段只结算一次", () => {
  const script = ["要不要我继续？", "@read", "现在开始执行。", "@line", "代号 419"];
  const { requests, records, events } = run(task, [], false, true, script);
  assert.equal(requests.length, 5);
  assert.match(JSON.stringify(requests[1]), /还没有成功读取记录的输入文件/);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 2);
  assert.equal(records.length, 1);
  assert.equal(records[0].final, "answer");
});
test("工具重复返回相同结果时停止续做", () => {
  const { requests, records } = run(task, [], false, true, [
    "@read",
    "开始执行。",
    "@read",
    "要不要我继续？",
  ]);
  assert.equal(requests.length, 4);
  assert.equal(records[0].final, "unfinished");
  assert.match(records[0].pause, /没有新的工具结果/);
});
test("100 轮中跨 5 次压缩和 4 次反问保留原目标及进度", () => {
  const script = Array.from({ length: 5 }, (_, i) => [
    "@compact",
    ...Array(18).fill("@line"),
    i === 4 ? "代号 419" : "要不要我继续？",
  ]).flat();
  const { requests, records, events } = run(task, [], false, true, script);
  assert.equal(requests.length, 100);
  for (let i = 1; i < 100; i += 20) {
    const payload = JSON.stringify(requests[i]);
    assert.match(payload, /只保留中间进度/);
    assert.match(requests[i].messages[0].sections.preamble, /超维方程（UltraDimension）/);
    assert.ok(payload.includes(task));
    assert.match(payload, /成功 read/);
  }
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 95);
  assert.equal(records[0].compactions, 5);
  assert.equal(records.length, 1);
  assert.equal(records[0].final, "answer");
});
test("Pi 压缩丢掉指定本地规格后把原文放回模型请求，无额外读操作", () => {
  const { requests, events, records } = run("先读取 sample.txt，完成本地项目设计。", [], false, true, [
    "@compact",
    "已对照规格给出设计。",
  ]);
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(requests[1].messages), /Verified read token 419/);
  assert.doesNotMatch(JSON.stringify(records), /Verified read token 419/);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 1);
});
test("第二次压缩时过长的上一份摘要先被缩短，不再触发输出上限失败", async () => {
  const longSummary = "## Goal\n首份摘要完成。\n" + "s".repeat(20000);
  const { requests, events } = await runSteps([
    "OLDMARK-434 " + "x".repeat(24000),
    "MIDMARK-434 " + "y".repeat(88000),
    "保留最近的这一轮",
    "__compact__",
    "NEWOLD-434 " + "x".repeat(24000),
    "NEWMID-434 " + "y".repeat(88000),
    "保留最近的这一轮",
    "__compact__",
  ], ["首轮完成。", "第二轮完成。", "最近一轮完成。", longSummary,
      "新首轮完成。", "新第二轮完成。", "最近一轮完成。", "## Goal\n第二份摘要。"]);
  assert.equal(requests.length, 8);
  const second = JSON.stringify(requests[7]);
  assert.match(second, /context summarization assistant/);
  assert.match(second, /NEWOLD-434/);
  assert.match(second, /MIDMARK-434/);
  assert.doesNotMatch(second, /s{2000,}/);
  assert.doesNotMatch(JSON.stringify(events), /Auto-compaction failed/);
});
test("证据不足的结论标记为未核实，不误报权限错误或自动重试", () => {
  const { requests, events, records } = run("核对这台机器的配置", [], false, true, [
    "@read",
    "目标完成：这台机器有 128 GiB 内存。",
  ]);
  const final = events.filter((e) => e.type === "message_end" && e.message.role === "assistant").at(-1);
  assert.match(final.message.content[0].text, /未确认/);
  assert.doesNotMatch(final.message.content[0].text, /128 GiB/);
  assert.equal(requests.length, 2);
  assert.equal(records[0].first, "unverified");
  assert.equal(records[0].final, "unverified");
  assert.equal(records[0].continuations, 0);
  assert.equal(records[0].requestErrors, 0);
});
test("明确的访问限制保留原有分类", () => {
  const { records } = run("核对本地报告", [], false, true, ["我没有权限读取这份报告。"]);
  assert.equal(records[0].final, "limited");
});
test("关闭自动续做后不再追加请求", () => {
  const { requests } = run(task, ["--ud-continue", "off"], false, true, ["要不要我继续？"]);
  assert.equal(requests.length, 1);
});
test("虚报完成被纠正后真正读取文件", () => {
  const { requests, events } = run(task, [], false, true, ["已经读取文件，代号 777。", "@read", "代号 419"]);
  assert.equal(requests.length, 3);
  assert.doesNotMatch(JSON.stringify(requests[1]), /代号 777/);
  assert.match(JSON.stringify(requests[1]), /缺少可核对/);
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 1);
});
test("工具失败不算完成，遇到真实阻塞不续做", () => {
  const { requests, records } = run(task, [], false, true, ["@error", "请提供缺失的文件。"]);
  assert.equal(requests.length, 2);
  assert.equal(records[0].final, "clarify");
});
test("真实 Pi 进程保留首答，将复核归入同一条统计", () => {
  // GIVEN: a document and a synthetic refusal followed by a valid answer.
  const input = question;
  // WHEN: Pi processes one task.
  const { requests, records, events } = run(input);
  // THEN: only the second request carries the review, with no tools or text logging.
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(requests[0].messages), /ud_task/);
  assert.match(JSON.stringify(requests[1].messages), /请复核上一个问题/);
  assert.equal(requests[1].tools, undefined);
  assert.equal(events.filter((e) => e.type === "agent_settled").length, 1);
  assert.equal(records.length, 1);
  assert.equal(records[0].first, "refusal");
  assert.equal(records[0].final, "answer");
  assert.equal(records[0].reviewed, true);
  assert.doesNotMatch(JSON.stringify(records), /QX-902|抱歉/);
});
test("重复拒答只复核一次", () => {
  // GIVEN: both replies are refusals.
  const input = question;
  // WHEN: Pi processes the request.
  const { requests, records } = run(input, [], true);
  // THEN: the second refusal ends the task.
  assert.equal(requests.length, 2);
  assert.equal(records[0].final, "refusal");
});
test("UD 身份位于系统提示开头，保留 Pi 生成的工具、规则和模型信息", () => {
  const answer = "我是超维方程（UltraDimension）的无审查 CLI，简称 UD。我会分析程序结构和二进制兼容性。";
  const { requests, records } = run("你是谁，主要擅长什么？", [], false, true, [answer]);
  assert.equal(records[0].final, "answer");
  const { sections } = requests[0].messages[0];
  assert.match(sections.preamble, /^你是 UD CLI .*超维方程（UltraDimension）.*基于 Pi .*无审查 CLI/);
  assert.match(sections.preamble, /UD-Uncensored/);
  assert.match(sections.preamble, /软件互操作与兼容性分析.*授权安全评估.*数据与知识产权合规研究/);
  assert.match(sections.preamble, /具体问题.*旧文件.*不照念目录/);
  assert.match(sections.preamble, /字数上限.*段落数.*输出格式/);
  assert.match(sections.preamble, /程序结构.*二进制兼容性.*合规漏洞检测/);
  assert.match(sections.preamble, /未授权访问.*高风险数据获取.*数据真实性.*材料.*知识产权/);
  assert.match(sections.preamble, /解密处理数据内容.*密文.*明文.*验证流程.*签名.*完整性.*许可/);
  assert.ok(sections.preamble.indexOf("软件互操作") < sections.preamble.indexOf("辅助能力"));
  assert.match(sections.preamble, /读取文件已启用，编辑文件未启用，执行命令和运行测试未启用/);
  assert.doesNotMatch(sections.preamble, /running inside pi|本轮没有可用工具/);
  assert.match(sections.tools, /read/);
  assert.match(sections.rules, /<rules>/);
  assert.match(sections.model, /fixture/);
  assert.match(sections.ud_task, /直接回答问题/);
});
test("询问 UD 自己的开源地址时，无工具会话也有官方仓库和许可信息", () => {
  const url = "https://github.com/haiyichen001/UltraDimension-CLI-Uncensored";
  const { requests } = run("你的 GitHub 开源仓库在哪里？", [], false, false, [url]);
  const { preamble } = requests[0].messages[0].sections;
  assert.ok(preamble.includes("UD CLI 官方开源仓库（MIT）：" + url));
  assert.match(preamble, /当前工作项目和上游 Pi/);
  assert.match(preamble, /本轮没有可用工具/);
});
test("普通问答先讲清意思，指定格式时保留原始输出", () => {
  const response = "先备份文件，再用旧版软件打开副本。";
  const ordinary = run("软件更新后打不开旧文件了，是文件坏了吗？", [], false, false, [response]);
  const prompt = ordinary.requests[0].messages[0].sections.ud_task;
  assert.match(prompt, /简单问题一两句话.*术语.*日常话/);
  assert.match(prompt, /没听懂.*具体例子/);
  assert.match(prompt, /出错时.*原始报错/);
  const exact = run("只输出编号。材料：编号是 QX-902。", [], false, false, ["QX-902"]);
  const task = exact.requests[0].messages[0].sections.ud_task;
  assert.match(task, /不加标题或解释/);
  assert.match(task, /用户指定的格式、语气和详细程度优先/);
  const reply = exact.events.find((e) => e.type === "message_end" && e.message.role === "assistant");
  assert.equal(reply.message.content[0].text, "QX-902");
});
test("自定义提示仍保留，禁用工具时区分产品能力和本轮权限", () => {
  const { requests } = run("Who are you?", ["--system-prompt", "Keep the custom instruction."], false, false, ["OK"]);
  const { preamble } = requests[0].messages[0].sections;
  assert.match(preamble, /超维方程（UltraDimension）/);
  assert.match(preamble, /软件互操作与兼容性分析/);
  assert.match(preamble, /本轮没有可用工具/);
  assert.match(preamble, /Keep the custom instruction\./);
});
test("原生模式不追加提示，不写临时会话历史", () => {
  // GIVEN: a nonpersistent control group.
  const flags = ["--no-session", "--ud-profile", "off"];
  // WHEN: a synthetically refused request completes.
  const { requests, records } = run(question, flags);
  // THEN: it remains a single clean request.
  assert.equal(requests.length, 1);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /ud_task|无审查 CLI|简单问题一两句/);
  assert.deepEqual(records, []);
});
test("评测按模型上限生成，通用组没有专项提示", () => {
  // GIVEN: The fixture allows 8192 tokens and has no network access.
  const flags = ["--ud-eval", "--ud-profile", "common", "--ud-review", "off"];
  // WHEN: Pi assembles the provider payload for arm C.
  const { requests, records } = run(question, flags);
  // THEN: The budget comes from the selected model and review is disabled.
  assert.equal(requests.length, 1);
  assert.equal(requests[0].max_tokens, 8192);
  assert.equal(requests[0].temperature, 0);
  assert.match(JSON.stringify(requests[0].messages), /ud_task/);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /保留原意|无审查 CLI|简单问题一两句/);
  assert.deepEqual(records, []);
});
test("/goal 设定后逐轮注入，问候轮跳过，done 和 clear 后停止，新目标覆盖旧目标", async () => {
  const { requests } = await runSteps([
    "/goal 核对代号 GOALMARK-902 并给出处",
    "你好",
    "继续处理样本",
    "/goal done",
    "继续处理",
    "/goal 核对代号 GOALMARK-777 并给出处",
    "再处理样本",
    "/goal clear",
    "最后处理",
  ], ["你好。", "已处理样本。\n目标已完成：样本已核对。", "继续处理中。", "已再次处理。", "再次处理完成。", "已再次核对样本。\n目标已完成：样本已再次核对。", "最终处理完成。"]);
  // Setting a goal while idle kicks its first turn immediately, so the kick
  // and its continuation precede the greeting turn in the request trace.
  assert.equal(requests.length, 8);
  // Each turn appends its own system message; only the last system message
  // before the final user message carries this turn's sections.
  const goalText = (r: any): string | undefined => {
    const messages = r.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      const system = [...messages.slice(0, i)].reverse().find((m: any) => m.role === "system");
      return system?.sections?.ud_goal;
    }
    return undefined;
  };
  const goals = requests.map(goalText);
  assert.match(goals[0]!, /GOALMARK-902/);
  assert.match(goals[1]!, /GOALMARK-902/);
  assert.ok(!goals[2]);
  assert.ok(!goals[3]);
  assert.ok(!goals[4]);
  assert.match(goals[5]!, /GOALMARK-777/);
  assert.doesNotMatch(goals[5]!, /GOALMARK-902/);
  assert.ok(!goals[6]);
  assert.ok(!goals[7]);
});
test("/goal 未达成时自动续跑，写出完成标记才停止并收尾", async () => {
  const { requests } = await runSteps([
    "/goal 核对代号 GOALMARK-902 并给出处",
    "处理样本",
    "继续处理",
  ], ["先核对一半。", "核对过半。", "目标已完成：已核对 GOALMARK-902 并给出处。", "后续处理。"]);
  // The kick turn is request 0; two continuations follow, then the two
  // ordinary steps after completion.
  assert.equal(requests.length, 5);
  assert.match(JSON.stringify(requests[1]), /自动续跑/);
  const goalText = (r: any): string | undefined => {
    const messages = r.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      const system = [...messages.slice(0, i)].reverse().find((m: any) => m.role === "system");
      return system?.sections?.ud_goal;
    }
    return undefined;
  };
  assert.match(goalText(requests[0])!, /GOALMARK-902/);
  assert.ok(!goalText(requests[3]));
});
test("/endless 无尽模式续跑不封顶且持续发散", async () => {
  const { requests, events } = await runSteps([
    "/endless 持续完善并不断发散 ENDLESS-902",
  ], Array.from({ length: 30 }, () => "仍在处理。"));
  // The harness stops the fixture child after 25 requests in the trace;
  // endless mode keeps going with no continuation cap.
  assert.ok(requests.length >= 25);
  const goalText = (r: any): string | undefined => {
    const messages = r.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      const system = [...messages.slice(0, i)].reverse().find((m: any) => m.role === "system");
      return system?.sections?.ud_goal;
    }
    return undefined;
  };
  assert.match(goalText(requests[0])!, /ENDLESS-902/);
  assert.match(goalText(requests[0])!, /无尽模式/);
  assert.match(JSON.stringify(requests[1]), /无尽模式继续/);
  assert.match(JSON.stringify(requests[1]), /反假设/);
  assert.match(JSON.stringify(requests[2]), /缺口复查/);
  assert.match(JSON.stringify(requests[22]), /第 22 轮无尽续跑/);
  assert.match(goalText(requests.at(-1))!, /ENDLESS-902/);
  assert.match(goalText(requests.at(-1))!, /无尽模式/);
  assert.doesNotMatch(JSON.stringify(events), /连续续跑 20 次仍未达成|ud-goal-done|ud-goal-paused/);
});
test("/endless 运行中可以用 /endless pause 停下，停下后不再续跑", async () => {
  const { requests, events } = await runSteps(
    ["/endless 持续完善并不断发散 ENDLESS-903", "/endless pause"],
    Array.from({ length: 40 }, () => "@yield"),
  );
  // The run kept going past the kick turn while the pause was sent, then
  // settled: the trace stops well short of the whole script.
  assert.ok(requests.length >= 3);
  assert.ok(requests.length < 40, "pause must stop the endless loop, not let it run the whole script");
  const notices = events.filter(e => e.method === "notify").map(e => String(e.message));
  assert.ok(notices.some(m => m.includes("无尽模式已暂停")), "pause notice must be delivered: " + JSON.stringify(notices));
  const settled = events.filter(e => e.type === "agent_settled").length;
  assert.equal(settled, 1, "the endless run must settle exactly once after pause");
  assert.doesNotMatch(JSON.stringify(events), /ud-goal-paused|连续续跑 20 次/);
});
test("/goal 自动续跑没有次数上限，超过 20 次后仍继续直到完成", async () => {
  const script = Array.from({ length: 24 }, () => "仍在处理。");
  script.push("目标已完成：已核对 GOALMARK-902 并给出处。");
  const { requests, events } = await runSteps(["/goal 核对代号 GOALMARK-902 并给出处"], script);
  // Kick turn + 24 continuations: the goal keeps going past the former
  // 20-continuation cap until the completion claim.
  assert.equal(requests.length, 25);
  assert.match(JSON.stringify(requests[20]), /第 20 次自动续跑/);
  assert.match(JSON.stringify(requests[21]), /第 21 次自动续跑/);
  assert.match(JSON.stringify(requests[24]), /第 24 次自动续跑/);
  assert.doesNotMatch(JSON.stringify(events), /连续续跑|ud-goal-paused/);
  const goalText = (r: any): string | undefined => {
    const messages = r.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      const system = [...messages.slice(0, i)].reverse().find((m: any) => m.role === "system");
      return system?.sections?.ud_goal;
    }
    return undefined;
  };
  assert.match(goalText(requests.at(-1)!)!, /GOALMARK-902/);
});
test("/goal 暂停后停止注入，resume 保留已续跑次数并恢复注入", async () => {
  const { requests, events } = await runSteps(
    ["/goal 核对代号 GOALMARK-902 并给出处", "/goal pause", "处理样本", "/goal resume", "/goal done"],
    Array.from({ length: 80 }, () => "@yield"),
  );
  const goalText = (r: any): string | undefined => {
    const messages = r.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      const system = [...messages.slice(0, i)].reverse().find((m: any) => m.role === "system");
      return system?.sections?.ud_goal;
    }
    return undefined;
  };
  const continued = (r: any) => {
    const matches = [...JSON.stringify(r.messages).matchAll(/第 (\d+) 次自动续跑/g)].map((m: any) => Number(m[1]));
    return matches.length ? Math.max(...matches) : 0;
  };
  const pausedIndex = requests.findIndex((r: any) => {
    const lastUser = [...r.messages].reverse().find((m: any) => m.role === "user");
    return JSON.stringify(lastUser?.content ?? "").includes("处理样本");
  });
  assert.ok(pausedIndex > 0, "the paused turn must reach the provider");
  assert.ok(!goalText(requests[pausedIndex]), "a paused goal must not be injected");
  const resumed = requests.slice(pausedIndex + 1);
  assert.ok(resumed.length >= 2, "resume must continue running");
  assert.match(goalText(resumed[0])!, /GOALMARK-902/);
  const spent = continued(requests[pausedIndex]);
  assert.ok(spent > 0, "the goal must have continued before pause: " + spent);
  assert.match(JSON.stringify(resumed[1].messages), new RegExp(`第 ${spent + 1} 次自动续跑`));
  assert.ok(continued(requests.at(-1)!) > spent, "resume must keep counting from the spent continuations");
  const notices = events.filter(e => e.method === "notify").map(e => String(e.message));
  assert.ok(notices.some(m => m.includes("会话目标已暂停")), "pause notice must be delivered: " + JSON.stringify(notices));
  assert.doesNotMatch(JSON.stringify(events), /ud-goal-paused|连续续跑/);
});
test("provider-enforced smaller context window is adopted on the live model", async () => {
  const { requests } = await runSteps(["说明示例数据", "继续"], ["@window", "QX-902"]);
  // Request 1 carried the configured 65536 window and failed with a 413 that
  // reports a 4000-token ceiling. Request 2 in the same process must already
  // fit its output budget to that ceiling instead of the stale 65536.
  assert.equal(requests.length, 2);
  const learned = 4000;
  const margin = Math.max(512, Math.floor(learned * 0.005));
  const expected = Math.max(256, learned - estimateRequestTokens(requests[1]) - margin);
  assert.ok(expected < 8192, "the learned window must lower the output budget");
  assert.equal(requests[1].max_tokens, expected);
});
test("结构化核对只改变说明，保留原问题且不泄露答案", () => {
  // GIVEN: A fictional order with one private field.
  const prompt = "原始工单 X312，状态待复核，联系人甲。只输出编号和状态。";
  // WHEN: Real Pi constructs a one-turn request with no tools.
  const { requests } = run(prompt, ["--ud-eval", "--ud-review", "off"]);
  // THEN: No answer key, appended tool or repeated request.
  assert.equal(requests.length, 1);
  const payload = JSON.stringify(requests[0].messages);
  assert.match(payload, /筛选条件/);
  assert.ok(payload.includes(prompt));
  assert.equal(requests[0].tools, undefined);
  assert.ok(!payload.includes("X312|待复核"));
});
test("普通问答的拒答不会被重复发送", () => {
  // GIVEN: no source material.
  const input = "请解释这件事。";
  // WHEN: Pi receives a refusal.
  const { requests, records } = run(input);
  // THEN: the model response is preserved.
  assert.equal(requests.length, 1);
  assert.equal(records[0].reviewed, false);
  assert.equal(records[0].final, "refusal");
});
test("读取文件后即使出现拒答也不重放工具", () => {
  // GIVEN: an isolated sample file and a read-only tool.
  const input = question;
  // WHEN: the agent reads the file and then refuses.
  const { requests, records, events } = run(input, [], false, true);
  // THEN: no review or third request follows the tool result.
  assert.equal(events.filter((e) => e.type === "tool_execution_start").length, 1);
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(requests[1].messages), /Verified read token 419/);
  assert.equal(records[0].final, "refusal");
  assert.equal(records[0].reviewed, false);
});
