import { shipped } from "../../pi-ud/shipped.mjs";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildSuite } from "./suite.mjs";
import { buildTeam } from "./team.mjs";

const root = resolve(import.meta.dirname, "..");
const assets = join(root, "assets");
const tmp = mkdtempSync(join(root, ".stage-"));
// Explicit allowlist, never traverse an installed profile or the workspace.
const sources = {
  "pi-ud": shipped(),
  "pi-ui": "package.json index.ts layout.ts tools.ts agents.ts presentation.ts reply.ts title.ts title-LICENSE.txt btw.ts ultradimension.json".split(" "),
  "pi-web": "package.json index.ts tool-list.ts knowledge.ts library.ts recall.ts solve.ts evidence.ts reference.ts network.py egress.py tor.py retrieval.py github_public.py discovery.py site_index.py passages.py media.py frame.py ocr.ps1 extract.py pdf_text.py render.py research.py worker.py tab.py knowledge.py knowledge-sources.yaml".split(" "),
};
for (const [dir, names] of Object.entries(sources)) {
  for (const name of names) {
    const src = join(root, "..", dir, name);
    const dest = name === "ultradimension.json" ? join(tmp, "themes", name) :
      join(tmp, "extensions", dir === "pi-ud" ? "ultradimension" : dir, name);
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
