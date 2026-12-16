import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Shared allowlist for both installers. Keep local tools and profiles out.
export function shipped(dir = import.meta.dirname) {
  const files = readFileSync(join(dir, "SHIPPED"), "utf8").split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  const seen = new Set();
  for (const file of files) {
    if (!/^(?:[a-z][a-z0-9-]*\.(?:ts|py|json)|(?:errors|runtime)\.mjs)$/.test(file) || seen.has(file) || !lstatSync(join(dir,file)).isFile())
      throw Error("Invalid or duplicate entry in pi-ud/SHIPPED: " + file);
    seen.add(file);
  }
  return files;
}
