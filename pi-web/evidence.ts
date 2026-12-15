/** Offline checks only. A match locates text, it does not establish entailment. */
export type Source = { url: string; lines?: string[]; metadataOnly?: boolean };
export type Evidence = {
  ids: string[];
  claim: string;
  locations: string[];
  issues: string[];
};

// W markers are separate from the line locator. Parentheses in real URLs are common.
const citation = /\[([^\]\n]{1,260})\]\((https?:\/\/(?:[^\s()]|\([^()\s]*\))+)\)(?:[ \t]*L(\d+)(?:[ \t]*[-–—至][ \t]*L?(\d+))?)?/giu;
const units = /^(?:个百分点|万亿元|亿元|万元|万人|亿人|千米|公里|公斤|千克|美元|元|人|个|吨|年|月|日|%|km\b|kg\b)/i;
function quantities(text: string) {
  const s = text.normalize("NFKC").replace(/−/g, "-").replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, "");
  const values: { value: string; unit: string }[] = [];
  for (const match of s.matchAll(/(?<![a-zA-Z\d.])-?\d+(?:\.\d+)?(?![a-zA-Z\d]|\.\d)/g)) {
    const value = match[0].replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    const unit = s.slice(match.index + match[0].length).trimStart().match(units)?.[0].toLowerCase() ?? "";
    values.push({ value, unit });
  }
  return values;
}

export function inspect(text: string, get: (id: string) => Source | undefined, byUrl: Map<string, string>): Evidence[] {
  const result: Evidence[] = [];
  const memo = new Map<string, Map<string, { line: number; unit: string }[]>>();
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:\x60{3,}|~{3,})/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || /^\s*>/.test(line)) continue;
    // Consecutive references can jointly support the same clause.
    const refs = [...line.matchAll(citation)];
    let start = 0;
    for (let i = 0; i < refs.length; i++) {
      const group = [refs[i]];
      let end = refs[i].index + refs[i][0].length;
      while (i + 1 < refs.length && /^[\s、,，;；]*$/.test(line.slice(end, refs[i + 1].index))) {
        group.push(refs[++i]);
        end = refs[i].index + refs[i][0].length;
      }
      const claim = line.slice(start, group[0].index).replace(/^\s*\d+[.)、](?!\d)\s*/, "")
        .replace(/https?:\/\/\S+|\b[WL]\d+\b|第\s*\d+\s*页/gi, "").trim();
      start = end;
      const ids: string[] = [], issues: string[] = [];
      const locations = new Set<string>();
      const targets = quantities(claim);
      const found = new Set<number>();
      const years = targets.filter((t) => t.unit === "年" && /^(19|20)\d\d$/.test(t.value));
      const conflicts = new Set<number>(), possible = new Set<number>();
      const quotes = [...claim.matchAll(/(?:原文(?:为|是|写道|写着|提到)?|原句为|原话是|原话为|逐字引用)\s*[：:]?\s*[“"]([^”"\n]{4,180})[”"]/gu)]
        .map((m) => m[1].normalize("NFKC").replace(/\s+/gu, ""));
      const quoted = new Set<string>();
      let checkable = true;
      for (const [, raw, url, from, to] of group) {
        const id = /^W\d+$/i.test(raw) ? raw.toUpperCase() : byUrl.get(url);
        if (!id) {
          checkable = false;
          continue;
        }
        ids.push(id);
        const page = get(id);
        if (!page || (page.url !== url && page.url.replaceAll("(", "%28").replaceAll(")", "%29") !== url)) {
          issues.push(id + " 编号与链接不匹配");
          checkable = false;
          continue;
        }
        if (!page.lines || page.metadataOnly) {
          checkable = false;
          continue;
        }
        const lo = from ? Number(from) : 1;
        const hi = to ? Number(to) : from ? lo : page.lines.length;
        if (lo < 1 || hi < lo || hi > page.lines.length) {
          issues.push(id + " 引用行号越界");
          checkable = false;
          continue;
        }
        if (from) locations.add(id + " L" + from + (to ? "–L" + to : ""));
        if (quotes.length) {
          const passage = page.lines.slice(lo - 1, hi).join("").normalize("NFKC").replace(/\s+/gu, "");
          for (const quote of quotes) if (passage.includes(quote)) quoted.add(quote);
        }
        if (!targets.length) continue;
        if (!memo.has(id)) {
          const index = new Map<string, { line: number; unit: string }[]>();
          page.lines.forEach((s, j) => {
            for (const { value, unit } of quantities(s)) {
              if (!index.has(value)) index.set(value, []);
              index.get(value)!.push({ line: j + 1, unit });
            }
          });
          memo.set(id, index);
        }
        targets.forEach(({ value, unit }, k) => {
          const hits = memo.get(id)!.get(value)?.filter((v) =>
            v.line >= lo && v.line <= hi && (!unit || !v.unit || unit === v.unit));
          if (hits?.length) {
            found.add(k);
            let hit = hits[0];
            // A year and a measure in different table rows may be individually correct but paired incorrectly.
            if (years.length === 1 && unit && !/^(年|月|日)$/.test(unit)) {
              const compatible = hits.find((v) => {
                const row = page.lines![v.line - 1].normalize("NFKC");
                const dates = [...row.matchAll(/(?<!\d)((?:19|20)\d\d)\s*年/gu)];
                return !dates.length || dates.some((m) => m[1] === years[0].value);
              });
              if (compatible) {
                possible.add(k);
                hit = compatible;
              } else conflicts.add(k);
            }
            if (!from) locations.add(id + " L" + hit.line);
          }
        });
      }
      const missing = targets.filter((_, k) => !found.has(k)).map((x) => x.value + x.unit);
      if (checkable && quotes.some((q) => !quoted.has(q)))
        issues.push(ids.join("/") + " 引用范围未找到所称原句，请核查逐字引文");
      if (checkable && !missing.length && !/计算|推算|换算|估算|未核实|无法确认/.test(claim)) {
        for (const k of conflicts) if (!possible.has(k))
          issues.push(ids.join("/") + " " + targets[k].value + targets[k].unit + " 只匹配到其他年份的行，请核对 " + years[0].value + " 年");
      }
      if (checkable && missing.length && !/计算|换算|推算|估算|四舍五入|[=≈]|无法确认|未核实|derived|calculated/i.test(claim))
        issues.push(ids.join("/") + " 引用范围未匹配数值或单位 " + [...new Set(missing)].slice(0, 6).join("、"));
      if (ids.length) result.push({ ids, claim: claim.slice(-200), locations: [...locations], issues });
    }
  }
  return result;
}
