import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { assetDest, sources } from "../release/sources.mjs";

// The repo keeps two copies of every extension file: the source tree and the
// bundled assets that `npm run build` stages. Editing only one side used to go
// unnoticed; this pins them byte for byte.
const cli = resolve(import.meta.dirname, "..");
const assets = join(cli, "assets");
const slash = path => path.replaceAll("\\", "/");

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

test("bundled assets mirror the shipped extension sources byte for byte", () => {
  const drift = [];
  const expected = new Set();
  for (const [dir, names] of Object.entries(sources)) {
    for (const name of names) {
      const src = join(cli, "..", dir, name);
      const dest = assetDest(assets, dir, name);
      const key = slash(relative(assets, dest));
      expected.add(key);
      if (!existsSync(src)) drift.push("missing source " + dir + "/" + name);
      else if (!existsSync(dest)) drift.push("missing asset " + key);
      else if (!readFileSync(src).equals(readFileSync(dest))) drift.push("differs asset " + key + " <- " + dir + "/" + name);
    }
  }
  for (const dir of ["ultradimension", "pi-ui", "pi-web"]) {
    for (const file of walk(join(assets, "extensions", dir))) {
      const key = slash(relative(assets, file));
      if (!expected.has(key)) drift.push("stale asset " + key);
    }
  }
  assert.deepEqual(drift, [], drift.join("\n") + "\nrun `npm run build` in cli/");
});
