import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assetDest, sources } from "./sources.mjs";
import { buildSuite } from "./suite.mjs";
import { buildTeam } from "./team.mjs";

const root = resolve(import.meta.dirname, "..");
const assets = join(root, "assets");
const tmp = mkdtempSync(join(root, ".stage-"));
for (const [dir, names] of Object.entries(sources)) {
  for (const name of names) {
    const src = join(root, "..", dir, name);
    const dest = assetDest(tmp, dir, name);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
}
const core = readFileSync(join(tmp, "extensions", "ultradimension", "core.ts"), "utf8");
const { pkg } = await import("../lib/profile.mjs");
// revision is derived from the nearest package.json at runtime. Guard the
// contract instead of a literal: the derived export must be present and the
// bundled fallback must equal cli/package.json, the single version source.
const fallback = core.match(/return "(\d+\.\d+\.\d+)";\s*\}\s*export const revision = installedRevision\(\);/)?.[1];
if (!core.includes("export const revision = installedRevision();") || fallback !== pkg.version)
  throw Error("UD metadata drift: revision");
await buildSuite(root, tmp);
await buildTeam(root);
rmSync(assets, { recursive: true, force: true });
renameSync(tmp, assets);
