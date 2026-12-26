// Test-only preload: the SDK's shell backend kills a timed-out command with a
// detached taskkill. Make that spawn fail so the timeout has to be settled by
// UD's own watchdog. Everything else runs unchanged.
import cp from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";

const spawn = cp.spawn;
cp.spawn = function (file, args, options) {
  if (/taskkill\.exe$/i.test(String(file))) {
    const fake = new EventEmitter();
    fake.pid = undefined;
    fake.kill = () => false;
    process.nextTick(() => fake.emit("error", Object.assign(new Error("spawn taskkill ENOENT"), { code: "ENOENT" })));
    return fake;
  }
  return spawn.call(this, file, args, options);
};
syncBuiltinESMExports();
