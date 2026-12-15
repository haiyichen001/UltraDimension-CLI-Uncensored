import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildSuite } from "./suite.mjs";
import { buildTeam } from "./team.mjs";

const root = resolve(import.meta.dirname, "..");
const assets = join(root, "assets");
const tmp = mkdtempSync(join(root, ".stage-"));
// Explicit allowlist, never traverse an installed profile or the workspace.
const sources = {
  "pi-ud": "package.json browser.py browser.ts core.ts direct.ts index.ts work.ts test-runs.ts brain-index.py re-triage.py re-sample.py binary.py net.py probe.ts probe-window.ts reprobe.ts reprobe-tool.ts arsenal-bin.ts re.ts re-pe.ts re-elf.ts patch.ts patch-tool.ts patch-io.ts patch-core.ts patch-format.ts",
  "pi-ui": "package.json index.ts layout.ts tools.ts reply.ts title.ts title-LICENSE.txt ultradimension.json",
  "pi-web": "package.json index.ts knowledge.ts library.ts recall.ts solve.ts evidence.ts reference.ts network.py retrieval.py github_public.py discovery.py site_index.py passages.py media.py frame.py ocr.ps1 extract.py pdf_text.py render.py research.py worker.py tab.py knowledge.py knowledge-sources.yaml",
};
for (const [dir, names] of Object.entries(sources)) {
  for (const name of names.split(" ")) {
    const src = join(root, "..", dir, name);
    const dest = name === "ultradimension.json" ? join(tmp, "themes", name) :
      join(tmp, "extensions", dir === "pi-ud" ? "ultradimension" : dir, name);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
}
const core = readFileSync(join(tmp, "extensions", "ultradimension", "core.ts"), "utf8");
const { pkg } = await import("../lib/profile.mjs");
if (!core.includes('export const revision = "' + pkg.version + '"'))
  throw Error("UD metadata drift: revision");
await buildSuite(root, tmp);
await buildTeam(root);
rmSync(assets, { recursive: true, force: true });
renameSync(tmp, assets);
