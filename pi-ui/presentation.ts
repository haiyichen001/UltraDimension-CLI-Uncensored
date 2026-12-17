import { stripVTControlCharacters } from "node:util";

// Pure display policy shared with the bundled team extension. Never use a
// tool's first line as its summary. Even a short line can be a whole payload.
const validation = /^(?:Validation failed for tool|Invalid arguments for tool)\b/i;

export function diagnostic(value: string) {
  const text = stripVTControlCharacters(value);
  // Pi appends a second copy of the complete call (including source code)
  // to validation errors. Retain field diagnostics, even in expanded mode.
  return redact(text.split(/^[ \t]*Received arguments:/im, 1)[0].trimEnd());
}

export function redact(text: string) {
  return text
    .replace(/-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/g, "[已隐藏私钥]")
    .replace(/(\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:\s*)[^\r\n]*/gi, "$1[已隐藏]")
    .replace(/(\bbearer\s+)[\w.+/=-]+/gi, "$1[已隐藏]")
    .replace(/(--(?:api[-_]?key|password|passwd|secret|token)\s+)(?:"[^"\n]*"|'[^'\n]*'|\S+)/gi, "$1[已隐藏]")
    .replace(/((?:^|[^\w])(?:api[-_]?key|password|passwd|secret|(?:access[-_]?|auth[-_]?|refresh[-_]?)?token)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;&}]+)/gi, "$1[已隐藏]")
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{10,}/g, "[已隐藏]")
    .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[已隐藏]@")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "");
}

export function failureInfo(output: string) {
  const text = stripVTControlCharacters(output.slice(0, 8192)).trimStart();
  if (validation.test(text)) return { rejected: true, reason: "参数格式错误" };
  if (text.startsWith("Plan validation failed")) {
    const steps = new Set([...text.matchAll(/Plan step (\d+) failed [^\n]*multiple independent/g)].map(m => m[1]));
    return { reason: steps.size ? "第 " + [...steps].join("、") + " 步需要拆分" : "计划未通过检查" };
  }
  const rules: [RegExp, string][] = [
    [/^ValueError: (?:max|min)\(\) (?:iterable argument is empty|arg is an empty sequence)/m, "没有可计算的数据"],
    [/^Subagent produced no output\b/i, "没有返回结果"],
    [/^(?:Subagent |Command )?timed out\b|\bETIMEDOUT\b/im, "执行超时"],
    [/\b(?:EACCES|EPERM|PermissionError|Permission denied)\b|权限不足/i, "权限不足"],
    [/\b(?:ENOENT|FileNotFoundError|No such file or directory)\b|文件不存在/i, "文件不存在"],
    [/^(?:角色不存在|Unknown agent\b)/i, "角色不存在"],
    [/^SyntaxError:/m, "脚本语法错误"],
    [/^(?:AssertionError|.*ERR_ASSERTION)\b/m, "断言未通过"],
    [/^Could not find the exact text\b/i, "未找到匹配的内容"],
    [/^(?:Aborted|Cancelled|Canceled)\b/i, "已取消"],
  ];
  for (const [pattern, reason] of rules) if (pattern.test(text)) return { reason };
  const code = /^Command exited with code (\d+)/m.exec(output.slice(-512))?.[1];
  return { reason: code ? "退出码 " + code : "" };
}

export function detailHint(key?: string) {
  const first = key?.split("/")[0];
  return first ? "  " + first.split("+").map(k => k.charAt(0).toUpperCase() + k.slice(1)).join("+") + " 详情" : "";
}
