// The pinned Pi shell backend enforces a tool timeout by asking the OS to kill
// once — a detached taskkill.exe on Windows whose errors are swallowed — and
// then waits for the stdio pipes with no upper bound. When that kill does not
// land (taskkill fails, the shell pid is already gone while a descendant still
// writes to the inherited pipes, or the kill is merely blocked), the tool call
// never settles and the turn stays in "running a tool" until the user aborts.
// UD owns the child it spawned, so it ends the wait itself.

// Time for the backend's own kill to finish before UD steps in. taskkill can
// take seconds, so this is short enough to stay responsive and long enough
// not to pre-empt a working kill.
export const GRACE_MS = 2000;
// Time to observe the pipes close after UD's own kill before settling anyway.
export const SETTLE_MS = 1000;
// Same idea for an abort signal whose backend kill does not land.
export const ABORT_GRACE_MS = 2000;
// A model tool call that omits timeout used to wait with no bound at all.
// The shell applies this default deadline instead: the call returns the
// normal timeout result and the model can retry with a larger timeout.
export const DEFAULT_TIMEOUT_SECONDS = 300;
export function defaultTimeout(env = process.env) {
  const text = env.UD_COMMAND_TIMEOUT_SECONDS;
  if (text === undefined || text === "") return DEFAULT_TIMEOUT_SECONDS;
  const seconds = Number(text);
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw Error("UD_COMMAND_TIMEOUT_SECONDS 须为正数（秒）");
  return seconds;
}
const MAX_TIMER = 2_147_483_647;

function kill(child) {
  if (!child || typeof child.kill !== "function") return;
  try {
    // On POSIX the backend spawns the shell detached as its own group leader.
    if (process.platform !== "win32" && child.pid > 0) {
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
    }
    // On Windows this is TerminateProcess on the job owner; its job closes
    // with kill-on-close, so the whole command tree goes with it.
    child.kill("SIGKILL");
  } catch {}
}

// Settle `work` with its own value or error, or forcefully with
// `timeout:<seconds>` / `aborted` when the backend never settles. `child` may
// be the process or a getter, because the spawn happens after the call starts.
export function bounded(work, {timeout, signal, child, graceMs = GRACE_MS, settleMs = SETTLE_MS, abortGraceMs = ABORT_GRACE_MS} = {}) {
  const seconds = typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0 ? timeout : undefined;
  const target = typeof child === "function" ? child : () => child;
  return new Promise((resolve, reject) => {
    let done = false;
    const timers = new Set();
    const later = (ms, fn) => {
      const timer = setTimeout(() => { timers.delete(timer); fn(); }, Math.min(Math.max(0, ms), MAX_TIMER));
      timers.add(timer);
    };
    const finish = (value, failed) => {
      if (done) return;
      done = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      signal?.removeEventListener?.("abort", onAbort);
      if (failed) reject(value); else resolve(value);
    };
    const force = message => {
      kill(target());
      later(settleMs, () => finish(new Error(message), true));
    };
    function onAbort() {
      later(abortGraceMs, () => force("aborted"));
    }
    work.then(value => finish(value, false), error => finish(error, true));
    if (seconds !== undefined) later(seconds * 1000 + graceMs, () => force("timeout:" + timeout));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, {once: true});
    }
  });
}
