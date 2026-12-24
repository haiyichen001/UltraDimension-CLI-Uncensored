// In --mode json/rpc the process stdout is a machine channel: every line
// must be valid JSON. Extensions and stray library logs that write plain
// text would corrupt the stream for automation consumers, so divert
// non-JSON lines to stderr with a marker (ported from the original
// UltraDimension CLI's stream-json stdout guard).
import { StringDecoder } from "node:string_decoder";

export const STREAM_JSON_STDOUT_GUARD_MARKER = "[stdout-guard]";

export function createStreamJsonLineGuard(writeJsonLine, writeDivertedLine) {
  let buffer = "";
  // Decode byte chunks as one stream: a multi-byte UTF-8 character split
  // across two write() calls must survive, because the JSON line is routed
  // to the machine channel as-is.
  const decoder = new StringDecoder("utf8");
  const route = (line) =>
    isJsonLine(line) ? writeJsonLine(`${line}\n`) !== false
      : writeDivertedLine(`${STREAM_JSON_STDOUT_GUARD_MARKER} ${line}\n`) !== false;
  return {
    write(chunk) {
      buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
      let wrote = true;
      for (;;) {
        const newline = buffer.indexOf("\n");
        if (newline === -1) break;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        wrote = route(line) && wrote;
      }
      return wrote;
    },
    flush() {
      buffer += decoder.end();
      if (!buffer) return;
      const line = buffer;
      buffer = "";
      route(line);
    },
  };
}

function isJsonLine(line) {
  if (line.length === 0) return true;
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
}

let installed = false;
let activeGuard;

export function installStreamJsonStdoutGuard() {
  if (installed) return;
  installed = true;
  const originalWrite = process.stdout.write.bind(process.stdout);
  activeGuard = createStreamJsonLineGuard(
    (line) => originalWrite(line),
    (line) => process.stderr.write(line),
  );
  process.stdout.write = function guardedStdoutWrite(chunk, encodingOrCallback, callback) {
    const wrote = activeGuard?.write(chunk) ?? true;
    const cb = typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
    if (cb) queueMicrotask(() => cb());
    return wrote;
  };
  process.once("exit", () => activeGuard?.flush());
}

// Install the guard when the session runs in a machine-readable mode whose
// stdout must stay valid NDJSON. TUI and print modes render to stdout and
// are intentionally left alone.
export function installStreamJsonGuardForArgs(args) {
  let mode;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--mode") mode = args[i + 1];
    else if (args[i].startsWith("--mode=")) mode = args[i].slice("--mode=".length);
  }
  if (mode === "json" || mode === "rpc") installStreamJsonStdoutGuard();
}
