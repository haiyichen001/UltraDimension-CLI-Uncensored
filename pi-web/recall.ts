/** Search public text already held by the current session. No worker or storage. */
type Document = {
  id: string;
  page?: {
    url: string;
    lines: string[];
    links: { text: string; url: string }[];
    userCopy?: boolean;
    browserTab?: boolean;
    metadataOnly?: boolean;
    sourceFile?: boolean;
    pageStart?: number;
    scoped?: boolean;
  };
};
type Passage = { id: string; start: number; end: number; mask: number; text: string };
type Match = Pick<Passage, "id" | "start" | "end"> & { missing: string[]; copies: string[] };

export const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

export function termsFor(pattern: string) {
  if (!pattern.trim() || pattern.length > 500) throw Error("请提供 1 到 500 个字符的本地查找词");
  const terms = new Set<string>();
  for (const m of normalize(pattern).matchAll(/["“]([^"”]+)["”]|[^\s"“”]+/gu)) {
    const term = (m[1] || m[0]).trim();
    if (term) terms.add(term);
  }
  if (!terms.size || terms.size > 16) throw Error("跨页查找支持 1 到 16 个词，短语可加双引号");
  return [...terms];
}

export function contains(text: string, term: string) {
  if (!/^v?\d+(?:\.\d+)*$/u.test(term)) return text.includes(term);
  // Avoid matching 3.1 in 3.10, or 2024 in an identifier such as 12024.
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
    const end = i + term.length;
    if (!/\d/u.test(text[i - 1] || "") && !/\d/u.test(text[end] || "") &&
        !(text[i - 1] === "." && /\d/u.test(text[i - 2] || "")) &&
        !(text[end] === "." && /\d/u.test(text[end + 1] || ""))) return true;
  }
  return false;
}

export function publicPages(documents: Iterable<Document>) {
  // Refresh creates a new W ID so old citations can still be checked. Search
  // only the newest full copy of a URL, retaining distinct PDF ranges and selections.
  const current = new Map<string, Document & { page: NonNullable<Document["page"]> }>();
  for (const { id, page } of documents) {
    if (!page || page.userCopy || page.browserTab || page.metadataOnly) continue;
    const key = page.scoped ? id : JSON.stringify([page.url, page.pageStart]);
    current.set(key, { id, page });
  }
  return [...current.values()];
}

export function recall(documents: Iterable<Document>, pattern: string) {
  const terms = termsFor(pattern);
  const full = (1 << terms.length) - 1;
  const maskOf = (text: string) => terms.reduce((bits, term, i) =>
    contains(text, term) ? bits | (1 << i) : bits, 0);
  const count = (bits: number) => bits.toString(2).replaceAll("0", "").length;
  const years = terms.filter(t => /^(?:19|20)\d\d$/u.test(t));
  const otherYear = (text: string) => years.length === 1 &&
    [...text.matchAll(/(?<!\d)(?:19|20)\d\d(?!\d)/gu)].some(m => m[0] !== years[0]);
  const candidates: Passage[] = [];
  const frequency = terms.map(() => 0);
  const current = publicPages(documents);
  // Keep one passage per page. A scan needs no second
  // copy of the cache, and evictions, replacements and /web clear take effect immediately.
  for (const { id, page } of current) {
    const labels = new Set(page.sourceFile ? [] : page.links.map(l => normalize(l.text)));
    let best: Passage | undefined;
    let bestScore = 0, seen = 0, previous = 0, priorText = "";
    for (let i = 0; i < page.lines.length; i++) {
      const text = normalize(page.lines[i]);
      const mask = text && !labels.has(text) ? maskOf(text) : 0;
      seen |= mask;
      if (mask) {
        const pair = mask | previous;
        const adjacent = pair !== mask && pair !== previous && !otherYear(priorText) && !otherYear(text);
        const bits = adjacent ? pair : mask;
        const score = count(bits) * 2 - Number(adjacent);
        if (score > bestScore) {
          best = { id, start: adjacent ? i - 1 : i, end: i, mask: bits,
            text: adjacent ? priorText + " " + text : text };
          bestScore = score;
          if (mask === full) break;
        }
      }
      previous = mask;
      priorText = text;
    }
    if (best) candidates.push(best);
    for (let i = 0; i < terms.length; i++) if (seen & (1 << i)) frequency[i]++;
  }
  // Coverage first, then prefer a single line and terms rare across pages.
  const weight = (p: Passage) => frequency.reduce((s, n, i) => s + ((p.mask & (1 << i)) ? 1 / n : 0), 0);
  candidates.sort((a, b) => count(b.mask) - count(a.mask) || (a.end - a.start) - (b.end - b.start)
    || weight(b) - weight(a));
  const unique = new Map<string, Match>();
  for (const p of candidates) {
    const duplicate = unique.get(p.text);
    if (duplicate) {
      duplicate.copies.push(p.id + " L" + (p.start + 1) + (p.start === p.end ? "" : "–L" + (p.end + 1)));
    } else if (unique.size < 5) {
      unique.set(p.text, { id: p.id, start: p.start, end: p.end, copies: [],
        missing: terms.filter((_, i) => !(p.mask & (1 << i))) });
    }
  }
  return { scanned: current.length, results: [...unique.values()] };
}
