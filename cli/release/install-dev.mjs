// Local Pi profile. Keep the distribution's private UD_HOME separate.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { team } from "../lib/team.mjs";
import { atomicWrite, installedVersion, syncManaged } from "../lib/managed-sync.mjs";

const root = resolve(import.meta.dirname, "..");
const agent = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"));
const assets = join(root, "assets");
const backups = join(root, "../benchmarks/local/backups", "suite-" + randomUUID());
const updates = new Map();
const queue = (name, data) => updates.set(name, Buffer.from(data));
team(root, agent, queue, installedVersion(agent));
// A profile with no UD components file was not installed by UD: refuse to
// overwrite differing managed files instead of clobbering foreign config.
if (!existsSync(join(agent, "ud/components.json"))) {
  for (const [name, data] of updates) {
    const file = join(agent, name);
    if (existsSync(file) && !readFileSync(file).equals(data))
      throw Error("已有同名扩展，请先核对 " + file);
  }
}
for (const [name, data] of updates) {
  const file = join(agent, name);
  if (!existsSync(file) || readFileSync(file).equals(data)) continue;
  mkdirSync(dirname(join(backups, name)), { recursive: true });
  copyFileSync(file, join(backups, name));
}
// The core extension installs from the source tree; every other managed
// directory mirrors the staged assets through the shared sync contract.
execFileSync(process.execPath, [join(root, "../pi-ud/install.mjs"), "--extension-only"],
  { stdio: "inherit", env: { ...process.env, PI_CODING_AGENT_DIR: agent } });
for (const [name, data] of updates) atomicWrite(join(agent, name), data);
syncManaged({
  sourceRoot: assets, agentDir: agent, backupRoot: backups,
  dirs: ["extensions/ud-suite", "extensions/pi-web", "extensions/pi-ui", "themes", "ud"],
});
// Stamp the synced version: installedVersion reads it first, and without
// it applyDevCache cannot tell a fresh install from an empty profile.
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
atomicWrite(join(agent, "ud", "distribution.json"), JSON.stringify({ version }, null, 2) + "\n");
if (existsSync(backups)) console.log("扩展备份", backups);
console.log("UD 扩展已更新", agent);
