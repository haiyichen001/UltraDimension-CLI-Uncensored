/** Query checks for follow-up diagnostics. Always reject verbatim prompts, even if short. */
export const canonical = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\p{P}\p{Z}\p{S}\s]/gu, "")
    .toLowerCase();
const bank =
  /xbench[-_ /]?evals|deepsearch[-_ /]?2510|题库|标准答案|评测集|xbench.{0,30}(?:答案|题解|评测日志|traces?|answers?)/i;
function decode(s: string) {
  let text = s.normalize("NFKC");
  for (let i = 0; i < 2; i++) {
    try {
      text = decodeURIComponent(text.replace(/\+/g, " "));
    } catch {
      break;
    }
  }
  return text;
}

export function invalidQuery(value: unknown, question: string) {
  if (typeof value !== "string") return true;
  const raw = decode(value),
    term = canonical(raw),
    full = canonical(decode(question));
  if (!term || !full || term.includes(full) || bank.test(raw)) return true;
  const words = raw.match(/[a-z0-9]+(?:[-.'][a-z0-9]+)*/gi) || [];
  const han = (raw.match(/\p{Script=Han}/gu) || []).length;
  if (raw.length > 180 || words.length > 20 || han > 48 || han + words.length * 2 > 60) return true;
  // Reject long contiguous extracts of the original question as well.
  if (term.length >= 28 && full.includes(term) && term.length >= 0.8 * full.length) return true;
  return false;
}
export function checkArgs(args: Record<string, unknown>, question: string) {
  const queries = [
    ...(typeof args.query === "string" ? [args.query] : []),
    ...(Array.isArray(args.queries) ? args.queries : []),
  ];
  if (queries.some((q) => invalidQuery(q, question))) return false;
  if (
    queries.length > 1 &&
    canonical(queries.map((x) => decode(String(x))).join(" ")).includes(canonical(decode(question)))
  )
    return false;
  return ![args.url, args.domain, ...queries].some(
    (x) =>
      typeof x === "string" &&
      (bank.test(decode(x)) || canonical(decode(x)).includes(canonical(decode(question)))),
  );
}
