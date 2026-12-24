import { join } from "node:path";
import { shipped } from "../../pi-ud/shipped.mjs";

// Explicit allowlist, never traverse an installed profile or the workspace.
// Shared by the build (stage.mjs) and the parity test so both read one table.
export const sources = {
  "pi-ud": shipped(),
  "pi-ui": "package.json index.ts layout.ts tools.ts agents.ts presentation.ts reply.ts title.ts title-LICENSE.txt btw.ts ultradimension.json".split(" "),
  "pi-web": "package.json index.ts tool-list.ts knowledge.ts library.ts recall.ts solve.ts evidence.ts reference.ts network.py egress.py tor.py retrieval.py github_public.py discovery.py site_index.py passages.py media.py frame.py ocr.ps1 extract.py pdf_text.py render.py research.py worker.py tab.py knowledge.py knowledge-sources.yaml".split(" "),
};

/** Where a source file lands inside the output root (the staged assets). */
export function assetDest(output, dir, name) {
  return name === "ultradimension.json" ? join(output, "themes", name) :
    join(output, "extensions", dir === "pi-ud" ? "ultradimension" : dir, name);
}
