/** Only use the two frozen, digest-checked extension files. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const digests = {
  "core.ts": "8a93c3dca9cd543367d17160ce597ecdbb2cb88d817d1796289220b1734dec27",
  "index.ts": "320c075c98e6b70865c1f30a2c6fed658732dc9641b029226f057b4f858c1c3b",
};
export function verifyBaseline(dest) {
  for (const [file, hash] of Object.entries(digests)) {
    const path = join(dest, file);
    if (!existsSync(path)) throw Error("请先将 UD-benchmark-baselines.zip 解压到项目根目录，缺少 " + file);
    if (createHash("sha256").update(readFileSync(path)).digest("hex") !== hash)
      throw Error("Pi UD 基线校验失败，未覆盖 " + file);
  }
}
