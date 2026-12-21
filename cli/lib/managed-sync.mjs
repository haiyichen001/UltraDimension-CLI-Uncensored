// Managed asset synchronization shared by the packaged launcher, the dev
// launcher and the update cache. One contract everywhere: directories mirror
// the release exactly, replaced or stale files are backed up first, writes
// are atomic, and source permission bits survive the copy.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join, relative } from "node:path";

// The complete set of directories a release owns inside an agent profile.
export const MANAGED_DIRS = [
  "extensions/ultradimension",
  "extensions/ud-suite",
  "extensions/pi-web",
  "extensions/pi-ui",
  "themes",
  "ud",
];
// The "ud" directory also holds user state (provider configs, limits,
// sessions), so it is synchronized forward but never pruned.
export const PRUNED_DIRS = MANAGED_DIRS.filter((name) => name !== "ud");
// Runtime-generated state inside an otherwise managed directory. These
// files are written by the product itself (web interpreter selection) and
// must survive every mirror; deleting one would silently disable its
// extension, which treats the file as its enable switch.
export const PRESERVED_FILES = {
  "extensions/pi-web": new Set(["runtime.json"]),
};

const STABLE_VERSION = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;

export function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(file, out);
    else out.push(file);
  }
  return out;
}

// Atomic write that keeps an existing file's permission bits (executable
// scripts stay executable) while guaranteeing owner read/write.
export function atomicWrite(file, data, mode = 0o600) {
  const effective = existsSync(file)
    ? (statSync(file).mode & 0o777) | 0o600
    : mode | 0o600;
  const tmp = file + "." + randomUUID();
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, data, { flag: "wx", mode: effective });
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

function backupFile(backupRoot, name, rel, source) {
  const backup = join(backupRoot, ...name.split("/"), rel);
  mkdirSync(dirname(backup), { recursive: true });
  writeFileSync(backup, readFileSync(source));
}

// Mirror each managed directory from sourceRoot into agentDir. Returns true
// when anything was written or pruned.
export function syncManaged({ sourceRoot, agentDir, backupRoot, dirs = MANAGED_DIRS, pruneDirs = PRUNED_DIRS, preserved = PRESERVED_FILES }) {
  let changed = false;
  for (const name of dirs) {
    const source = join(sourceRoot, ...name.split("/"));
    if (!existsSync(source)) continue;
    const destRoot = join(agentDir, ...name.split("/"));
    const sourceFiles = walkFiles(source);
    const expected = new Set(sourceFiles.map((file) => relative(source, file)));
    if (pruneDirs.includes(name)) {
      for (const stale of walkFiles(destRoot)) {
        const rel = relative(destRoot, stale);
        if (expected.has(rel) || preserved[name]?.has(rel)) continue;
        if (backupRoot) backupFile(backupRoot, name, rel, stale);
        unlinkSync(stale);
        changed = true;
      }
    }
    for (const file of sourceFiles) {
      const rel = relative(source, file);
      const dest = join(destRoot, rel);
      const data = readFileSync(file);
      if (existsSync(dest) && readFileSync(dest).equals(data)) continue;
      if (existsSync(dest) && backupRoot) backupFile(backupRoot, name, rel, dest);
      atomicWrite(dest, data, statSync(file).mode & 0o777);
      changed = true;
    }
  }
  return changed;
}

// The version of the distribution currently installed in an agent profile.
// The distribution stamp written by prepare() is authoritative; a package
// manifest above the extension and the legacy literal in older cores are
// fallbacks for profiles installed before the stamp existed.
export function installedVersion(agentDir) {
  try {
    const stamp = JSON.parse(readFileSync(join(agentDir, "ud", "distribution.json"), "utf8"));
    if (typeof stamp?.version === "string" && STABLE_VERSION.test(stamp.version)) return stamp.version;
  } catch { /* No stamp yet. */ }
  try {
    let dir = join(agentDir, "extensions", "ultradimension");
    for (let depth = 0; depth < 8; depth++) {
      for (const candidate of [join(dir, "package.json"), join(dir, "cli", "package.json")]) {
        try {
          const version = JSON.parse(readFileSync(candidate, "utf8"))?.version;
          if (typeof version === "string" && STABLE_VERSION.test(version)) return version;
        } catch { /* Keep searching upward. */ }
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch { /* Fall through to the legacy literal. */ }
  try {
    const core = join(agentDir, "extensions", "ultradimension", "core.ts");
    if (lstatSync(core).isFile())
      return readFileSync(core, "utf8").match(/export const revision = "([^"]+)"/)?.[1];
  } catch { /* Not installed. */ }
  return undefined;
}
