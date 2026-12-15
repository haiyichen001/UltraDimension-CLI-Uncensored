/** Join clues on a shared name. All extracted names stay local. */
import { contains, normalize, termsFor, type publicPages } from "./recall.ts";

type Source = { id: string; line: number; text: string };
type Cell = { hit?: Source; caution?: Source };
type Candidate = { name: string; cells: Cell[] };

export function investigation(queries: string[], candidates: string[] = []) {
  const clues = queries.map(q => q.trim().replace(/\s+/gu, " "));
  if (clues.length < 2 || clues.length > 5 || clues.some(q => !q || q.length > 180))
    throw Error("反向调查需要 2 到 5 条不同的公开线索，每条最多 180 字，用 | 分隔");
  const specs = clues.map(q => termsFor(q).sort());
  if (new Set(specs.map(t => JSON.stringify(t))).size !== clues.length)
    throw Error("请提供不同的线索，词序变化不算新条件");
  if (candidates.length > 12 || candidates.some(s => !s.trim() || s.length > 80))
    throw Error("最多指定 12 个候选，每个名称 1 到 80 字");
  const names = new Map(candidates.map(s => [normalize(s), s.trim()]));
  return { clues, specs, names };
}
type Plan = ReturnType<typeof investigation>;

// Restrict discovery to marked titles, repository slugs and distinctive
// identifiers. Do not promote arbitrary frequent words into shared identities.
const marked = /《([^《》\n]{2,80})》|「([^「」\n]{2,80})」|“([^“”\n]{2,80})”|"([^"\n]{2,80})"/gu;
function discover(sentence: string, specs: string[][]) {
  const names = new Map<string, string>();
  const add = (s: string) => {
    const key = normalize(s);
    if (key.length < 2 || /^\d+$/u.test(key) || specs.some(words => words.includes(key))) return;
    names.set(key, s.trim());
  };
  const rest = sentence.replace(marked, (_whole, a, b, c, d) => {
    add(a || b || c || d);
    return " ";
  });
  for (const m of rest.matchAll(/(?<![\w./-])(?:https?:\/\/github\.com\/)?([\w-]{1,40}\/[a-zA-Z0-9_][\w.-]{0,60})(?=$|[^\w.-])|(?<![\w/-])([A-Za-z][\w-]{2,47})(?![\w/-])/gu)) {
    if (m[1] && /[a-z]/iu.test(m[1])) add(m[1]);
    else if (m[2] && (/[a-z][A-Z]|\d|[A-Z]{2}[a-z]/u.test(m[2])) && !/^github$/iu.test(m[2])) add(m[2]);
  }
  return names;
}

function named(text: string, key: string) {
  if (!text.includes(key)) return false;
  text = text.replace(marked, (all, a, b, c, d) =>
    key === (a || b || c || d).trim() || all === key ? all : " ");
  for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) {
    if (/^[a-z0-9]/u.test(key) && /[\w-]/u.test(text[i - 1] || "")) continue;
    if (/[a-z0-9]$/u.test(key) && /[\w-]/u.test(text[i + key.length] || "")) continue;
    return true;
  }
  return false;
}

const caution = /并非|没有|不是|不支持|不属于|未获|未曾|未能|否认|不含|不具备|尚未|待证|传闻|未确认|不符合|未入选|[?？]|\b(?:not|never|without|unconfirmed|no|denied|isn't|doesn't|unsupported)\b/iu;
function repository(page: ReturnType<typeof publicPages>[number]["page"]) {
  const m = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)(?:\/blob\/([^/?#]+)\/[^?#]+|\/?)$/iu.exec(page.url);
  if (!m || !!m[2] !== !!page.sourceFile || page.scoped) return;
  if (/^(?:topics|orgs|collections|marketplace|features|users|settings|sponsors|search)\//iu.test(m[1])) return;
  return { name: m[1], ref: m[2] };
}

export function intersect(plan: Plan, pages: ReturnType<typeof publicPages>) {
  const rows = new Map<string, Candidate>();
  const { specs, names } = plan;
  const samples: (Source | undefined)[] = Array(specs.length).fill(undefined);
  const row = (key: string, name: string) => {
    if (!rows.has(key)) rows.set(key, { name, cells: specs.map(() => ({})) });
    return rows.get(key)!;
  };
  // Keep separate file revisions distinct even when their repository name
  // matches. An unpinned home page cannot bridge two different commits.
  const versions = new Map<string, Set<string>>();
  const sources = pages.map(doc => ({ ...doc, repo: repository(doc.page) }));
  for (const { repo } of sources) {
    if (!repo?.ref) continue;
    const key = normalize(repo.name);
    if (!versions.has(key)) versions.set(key, new Set());
    versions.get(key)!.add(repo.ref);
  }
  const split = (key: string) => (versions.get(key)?.size ?? 0) > 1;
  for (const [key, name] of names) if (!split(key)) row(key, name);
  let limited = false;
  for (const { id, page, repo } of sources) {
    const key = repo && normalize(repo.name);
    const suffix = key && split(key) ? "@" + (repo!.ref || "首页") : "";
    const group = repo && key && (!names.size || names.has(key)) ?
      [key + suffix, repo.name + suffix] as const : undefined;
    const nav = new Set(page.sourceFile ? [] : page.links.map(l => normalize(l.text)));
    for (const [i, raw] of page.lines.entries()) {
      const line = normalize(raw);
      if (!line || nav.has(line) || !specs.some(words => words.every(w => contains(line, w)))) continue;
      for (const sentence of raw.normalize("NFKC").split(/[。；;！!\n]|(?<=\.)\s+/u)) {
        const text = normalize(sentence);
        if (!text || text.length > 420) continue;
        const ids = specs.flatMap((words, j) => words.every(w => contains(text, w)) ? [j] : []);
        if (!ids.length) continue;
        const source = { id, line: i + 1, text: sentence.trim() };
        for (const j of ids) samples[j] ??= source;
        const discovered = group ? new Map<string, string>() : discover(sentence, specs);
        // On repository pages, a file occurrence belongs to that repository.
        // Never attribute a claim in an issue or pull request to its repository.
        const found = group ? [group] :
          names.size ? [...names].filter(([key]) => named(text, key)) : [...discovered];
        // A shared sentence about two subjects cannot establish which one qualifies.
        const ambiguous = found.length > 1 || discovered.size > 1 || caution.test(text) ||
          new Set(text.match(/(?<!\d)(?:19|20)\d\d(?!\d)/gu)).size > 1;
        for (const [key, name] of found) {
          if (!rows.has(key) && rows.size >= 256) { limited = true; continue; }
          const candidate = row(key, name);
          for (const j of ids) {
            const cell = candidate.cells[j];
            if (ambiguous) cell.caution ??= source;
            else cell.hit ??= source;
          }
        }
      }
    }
  }
  const ranked = [...rows.values()].map(r => ({
    ...r,
    covered: r.cells.filter(c => c.hit && !c.caution).length,
    flagged: r.cells.filter(c => c.caution).length,
  })).sort((a, b) => b.covered - a.covered || a.flagged - b.flagged);
  return { ranked, samples, limited, complete: ranked.filter(r => r.covered === specs.length).length };
}

/** The next search depends on the gap, but its bytes come only from the
 * original public clues. Never interpolate a page, a name or a cached URL. */
export function followUps(plan: Plan, board: ReturnType<typeof intersect>) {
  const { clues } = plan;
  if (board.complete || clues.some(q => /(?:^|\s)\w+:|https?:\/\/|\w\/\w/iu.test(q))) return [];
  const pairs = new Map<string, string>();
  function pair(i: number, j: number) {
    const key = [i, j].sort().join("-");
    if (i !== j && !pairs.has(key)) pairs.set(key, clues[i] + " " + clues[j]);
  }
  for (const r of board.ranked.slice(0, 3)) {
    const anchor = r.cells.findIndex(c => c.hit && !c.caution);
    if (anchor < 0) continue;
    r.cells.forEach((c, j) => { if (!c.hit || c.caution) pair(anchor, j); });
  }
  if (!pairs.size) {
    const first = Math.max(0, board.samples.findIndex(Boolean));
    for (const [i, s] of board.samples.entries()) if (!s) pair(first, i);
    if (!pairs.size) pair(0, 1);
  }
  return [...pairs.values()].slice(0, 2);
}
