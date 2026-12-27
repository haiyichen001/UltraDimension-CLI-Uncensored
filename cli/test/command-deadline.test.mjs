import test from "node:test";
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {bounded, DEFAULT_TIMEOUT_SECONDS, defaultTimeout} from "../suite/command-deadline.mjs";
import {commandTimeout, shellDefinition, TIMEOUT_GUIDANCE} from "../suite/command-shell.mjs";

const never = () => new Promise(() => {});
function fakeChild(kill) {
  const child = {pid: 2 ** 30, killed: 0, kill() { child.killed++; return kill ? kill() : true; }};
  return child;
}

test("a shell result or error before the deadline passes through untouched", async () => {
  const child = fakeChild();
  assert.deepEqual(await bounded(delay(5).then(() => ({exitCode: 0})), {timeout: 1, child, graceMs: 500}), {exitCode: 0});
  const error = new Error("timeout:5");
  await assert.rejects(bounded(Promise.reject(error), {timeout: 1, child, graceMs: 500}), (e) => e === error);
  assert.equal(child.killed, 0);
});

test("the deadline forces a timeout when the backend kill never lands", async () => {
  const child = fakeChild();
  const started = Date.now();
  await assert.rejects(bounded(never(), {timeout: 0.05, child, graceMs: 20, settleMs: 30}),
    (e) => e instanceof Error && e.message === "timeout:0.05");
  assert.equal(child.killed, 1);
  assert.ok(Date.now() - started >= 60, "waited for the timeout, the grace and the settle window");
});

test("the backend's own timeout error wins when the forced kill lets it settle", async () => {
  let rejectWork;
  const work = new Promise((_, reject) => { rejectWork = reject; });
  const backendError = new Error("timeout:0.05");
  const child = fakeChild(() => { setTimeout(() => rejectWork(backendError), 5); return true; });
  await assert.rejects(bounded(work, {timeout: 0.05, child, graceMs: 10, settleMs: 200}), (e) => e === backendError);
  assert.equal(child.killed, 1);
});

test("an abort whose kill never lands still settles the call", async () => {
  const controller = new AbortController();
  const child = fakeChild();
  const pending = bounded(never(), {signal: controller.signal, child, abortGraceMs: 20, settleMs: 30});
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, (e) => e instanceof Error && e.message === "aborted");
  assert.equal(child.killed, 1);
});

test("an already aborted signal settles without waiting for the backend", async () => {
  const controller = new AbortController();
  controller.abort();
  const child = fakeChild();
  await assert.rejects(bounded(never(), {signal: controller.signal, child, abortGraceMs: 5, settleMs: 5}),
    (e) => e.message === "aborted");
  assert.equal(child.killed, 1);
});

test("no deadline is armed without a positive finite timeout", async () => {
  for (const timeout of [undefined, 0, -1, NaN, Infinity, "5"]) {
    const child = fakeChild();
    let finish;
    const result = bounded(new Promise((resolve) => { finish = resolve; }), {timeout, child, graceMs: 5, settleMs: 5});
    await delay(30);
    assert.equal(child.killed, 0, "timeout " + String(timeout) + " must not kill");
    finish("ok");
    assert.equal(await result, "ok");
  }
});

test("a child spawned after the call started is still reachable", async () => {
  const child = fakeChild();
  let spawned;
  const pending = bounded(never(), {timeout: 0.02, child: () => spawned, graceMs: 10, settleMs: 10});
  await delay(5);
  spawned = child;
  await assert.rejects(pending, (e) => e.message === "timeout:0.02");
  assert.equal(child.killed, 1);
});

test("model shell calls without timeout get the default deadline, manual bash keeps none", () => {
  assert.equal(DEFAULT_TIMEOUT_SECONDS, 300);
  assert.equal(commandTimeout(undefined, false), 300);
  assert.equal(commandTimeout(undefined, true), undefined);
  assert.equal(commandTimeout(5, false), 5);
  assert.equal(commandTimeout(0, false), 0);
  assert.equal(defaultTimeout({UD_COMMAND_TIMEOUT_SECONDS: "45"}), 45);
  assert.equal(defaultTimeout({}), 300);
  for (const bad of ["0", "-1", "abc", "Infinity"])
    assert.throws(() => defaultTimeout({UD_COMMAND_TIMEOUT_SECONDS: bad}), /UD_COMMAND_TIMEOUT_SECONDS/);
});

test("the shell tool declaration and rules state the default timeout", async () => {
  const {createBashToolDefinition} = await import("@earendil-works/pi-coding-agent");
  const operations = {exec: async () => ({exitCode: 0})};
  const definition = shellDefinition(createBashToolDefinition, operations);
  assert.match(definition.parameters.properties.timeout.description, /default 300/);
  assert.equal(definition.promptGuidelines.at(-1), TIMEOUT_GUIDANCE);
  assert.equal(definition.promptGuidelines.length, 2);
  assert.match(TIMEOUT_GUIDANCE, /300/);
  assert.match(TIMEOUT_GUIDANCE, /sleep/);
  // The host's shared schema must stay as shipped.
  const builtin = createBashToolDefinition(process.cwd(), {operations});
  assert.match(builtin.parameters.properties.timeout.description, /no default timeout/);
});
