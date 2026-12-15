// Only loaded by this benchmark. No model events, prompts, retries or timers.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";

export default function fixture(pi: ExtensionAPI) {
  const spec = readFileSync("SPEC.md", "utf8");
  const chapters = new Set([...spec.matchAll(/^\d{2} ([a-z]+) /gm)].map((m) => m[1]));
  const perChapter = Number(/每章至少 (\d+) 个独立测试/u.exec(spec)?.[1] ?? 11);
  const countChapters = chapters.size;
  if (countChapters !== 24 && countChapters !== 36) throw Error("练习规格应有 24 或 36 章");
  pi.on("tool_call", (e) => {
    // Only the online variant explicitly enables the catalogue lookup tool.
    if (e.toolName === "docs_lookup") return;
    if (e.toolName === "ls") {
      const scope = String(e.input.path ?? ".").replaceAll("\\", "/");
      if (/^(?:\.\/?|(?:\.\/)?(?:src|test|docs)\/?)$/u.test(scope)) return;
      return { block: true, reason: "只允许查看当前项目根目录、src、test 或 docs 的文件清单。" };
    }
    if (e.toolName === "bash") {
      const command = String(e.input.command).trim();
      const match = /^node --test(?: --test-reporter=dot)?(?: (?:\.\/)?(test\/[\w-]+\.test\.mjs))?$/.exec(
        command,
      );
      if (!match) return { block: true, reason: "命令仅可执行 node --test 或 node --test test/模块名.test.mjs。查看目录请用 ls 工具，已知文件请直接用 read。" };
      // With isolation=none, spec hides the import error and its suggested
      // path when a test file fails to load. TAP keeps that diagnostic.
      const reporter = match[1] ? "tap" : "spec";
      e.input.command =
        "node --permission --allow-fs-read=. --test --test-isolation=none --test-reporter=" +
        reporter +
        " --test-timeout=15000" +
        (match[1] ? " " + match[1] : "");
      e.input.timeout = 40;
      return;
    }
    if (!("path" in e.input)) return { block: true, reason: "此练习只开放文件工具和本地测试。" };
    const path = String(e.input.path).replaceAll("\\", "/").replace(/^\.\//, "");
    if (e.toolName === "read" && path === "SPEC.md") return;
    if (
      ["read", "edit", "write"].includes(e.toolName) &&
      /^(?:(?:src|test)\/[\w-]+(?:\.test)?\.mjs|docs\/[\w-]+\.md|README\.md|PROGRESS\.md)$/.test(path)
    ) {
      e.input.path = path;
      return;
    }
    return { block: true, reason: "限当前练习项目，请使用 SPEC.md 中规定的相对路径。" };
  });
  // Give the same minimum-count feedback as a project's test script. The
  // external functional tests and performance checks remain invisible to Pi.
  pi.on("tool_result", (event) => {
    if (event.toolName !== "bash" || event.isError) return;
    const output = event.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    const count = Number(/(?:^|\s)pass (\d+)\s/u.exec(output)?.[1]);
    const name = /test\/([\w-]+)\.test\.mjs$/u.exec(String(event.input.command))?.[1];
    const minimum = !name
      ? countChapters * perChapter + 3
      : name === "integration"
        ? 3
        : chapters.has(name)
          ? perChapter
          : 1;
    if (!Number.isFinite(count)) return;
    const failed = count < minimum || /\b(?:skipped|todo) [1-9]\d*/u.test(output);
    return {
      isError: failed,
      content: [
        {
          type: "text" as const,
          text:
            (name || "全测") +
            " 实际通过 " +
            count +
            " 项，最低 " +
            minimum +
            " 项。" +
            (failed ? "未达到规格的独立用例数或存在跳过项。每个 test() 算一项。" : "数量达标。"),
        },
      ],
    };
  });
}
