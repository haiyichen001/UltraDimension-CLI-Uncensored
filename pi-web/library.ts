import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { citationTargets, inspect, readableCitations, sourceName, type Evidence } from "./evidence.ts";
import { publicPages, recall } from "./recall.ts";
import { followUps, intersect, investigation } from "./solve.ts";

export type Config = { python: string; pdfPython: string; videoPython?: string; exportRoot: string };
type Link = { text: string; url: string };
type Hit = { title: string; url: string; engine: string; snippet: string; published?: string };
type Page = {
  title: string;
  url: string;
  requestedUrl?: string;
  queryIds?: number[];
  gaps?: Record<number, string[]>;
  via?: string;
  providers?: string[];
  preview?: string;
  metadataOnly?: boolean;
  userCopy?: boolean;
  browserTab?: boolean;
  mime: string;
  lines: string[];
  links: Link[];
  published?: string;
  retrieved: string;
  rendered: boolean;
  sourceFile?: boolean;
  truncated: boolean;
  warning?: string;
  pages?: number;
  pageStart?: number;
  pageEnd?: number;
  depth?: number;
  rows?: Record<string, string>[];
  rowLimit?: boolean;
  scoped?: boolean;
};
type Entry = { id: string; url: string; title: string; hit?: Hit; page?: Page };
type SearchTrace = { engine: string; state: string; requested: boolean; returned: number; filtered: number };
type Payload = {
  trace?: SearchTrace[];
  reuse?: string[];
  queryMatches?: Record<string, number[]>;
  results?: Hit[];
  pages?: Page[];
  error?: string;
  warnings?: string[];
  errors?: { url: string; error: string }[];
  remaining?: number;
  resumed?: number;
};
export type Request = {
  action: string;
  source?: { type: string; url: string };
  terms?: string;
  focus?: string;
  url?: string;
  query?: string;
  verify?: boolean;
  deep?: boolean;
  media?: boolean;
  second?: number;
  preview?: boolean;
  skip?: string[];
  cacheGaps?: Record<string, number[]>;
  guides?: Record<string, string>;
  queries?: string[];
  solve?: boolean;
  candidates?: string[];
  localOnly?: boolean;
  domain?: string;
  count?: number;
  depth?: number;
  include?: string;
  selector?: string;
  render?: boolean;
  page?: number;
  line?: number;
  length?: number;
  links?: number;
  refresh?: boolean;
  engine?: string;
  pattern?: string;
  row?: string;
  fields?: string;
};
type Progress = (s: string) => void;
type FetchData = (r: Request, signal?: AbortSignal, progress?: Progress) => Promise<Payload>;
const tidy = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, "");
const number = (n: number | undefined, fallback: number, max: number) =>
  Math.max(1, Math.min(max, Math.floor(Number(n) || fallback)));

export function worker(directory: string, config: Config): FetchData {
  return (request, signal, progress) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(Error("已取消"));
      const env: NodeJS.ProcessEnv = {
        PI_WEB_PDF_PYTHON: config.pdfPython,
        PI_WEB_STATE: join(directory, "access.sqlite3"),
        PI_WEB_CRAWL_SCOPE: process.cwd(),
      };
      if (process.env.PI_WEB_BENCH === "v2") env.PI_WEB_BENCH = "v2";
      if (process.env.PI_WEB_DOH === "0") env.PI_WEB_DOH = "0";
      if (request.action === "open" && !request.render && !request.media && request.second === undefined &&
          !process.env.PI_WEB_BENCH && process.env.PI_OFFLINE !== "1" && process.env.PI_WEB_TOR_PORT)
        env.PI_WEB_TOR_PORT = process.env.PI_WEB_TOR_PORT;
      if (request.action === "open" && request.refresh) env.PI_WEB_REFRESH = "1";
      if (config.videoPython) env.PI_WEB_VIDEO_PYTHON = config.videoPython;
      if (["search", "research"].includes(request.action) && process.env.PI_WEB_EXA_KEY)
        env.PI_WEB_EXA_KEY = process.env.PI_WEB_EXA_KEY;
      for (const [name, value] of Object.entries(process.env)) {
        if (
          /^(PATH|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|TEMP|TMP|SYSTEMROOT|WINDIR|PROGRAMFILES(\(X86\))?|COMSPEC|HOME|LANG|PLAYWRIGHT_BROWSERS_PATH|SYSTEMDRIVE|PROGRAMDATA)$/i.test(
            name,
          )
        )
          env[name] = value;
      }
      const child = spawn(config.python, ["-I", "-B", "-X", "utf8", join(directory, "worker.py")], {
        cwd: directory,
        env,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let data = "",
        diagnostic = "",
        partial = "",
        failure = "";
      const cancel = () => {
        failure = "已取消网页请求";
        child.kill();
      };
      const timer = request.action === "tab" ? setTimeout(() => {
        failure = "浏览器未及时返回文字，已结束本次读取，浏览器仍保持原状";
        child.kill();
      }, 22000) : undefined;
      signal?.addEventListener("abort", cancel, { once: true });
      child.stdin.on("error", () => {});
      child.on("error", reject);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        data += chunk;
        if (data.length > 24_000_000) {
          failure = "返回数据过大，请减少页数";
          child.kill();
        }
      });
      child.stderr.on("data", (chunk: string) => {
        const pieces = (partial + chunk).split("\n");
        partial = pieces.pop() || "";
        for (const line of pieces) {
          try {
            const p = JSON.parse(line);
            if (p.progress) progress?.(tidy(p.progress));
          } catch {
            diagnostic += line + "\n";
          }
        }
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        try {
          if (failure) throw Error(failure);
          if (code !== 0) throw Error((diagnostic + partial).trim() || "网页读取进程退出 " + code);
          const v = JSON.parse(data) as Payload;
          if (v.error) throw Error(v.error);
          resolve(v);
        } catch (e) {
          reject(e);
        }
      });
      child.stdin.end(JSON.stringify(request));
    });
}

function requiredText(query: string) {
  return [...query.normalize("NFKC").toLowerCase().matchAll(/["“]([^"”\n]{2,80})["”]|(?<!\d)(?:19|20)\d\d(?!\d)/gu)]
    .map((m) => m[1] || m[0]).slice(0, 8);
}

export function rankLines(page: Page, queries: string[], cap: number) {
  if (page.sourceFile && queries.some((q) => /(?:^|\s)path:/iu.test(q)))
    return page.lines.slice(0, 12).map((line, i) => "L" + (i + 1) + " " + line).join("\n").slice(0, cap);
  // Keep the best matching lines before spending space on adjacent context.
  const words = new Set<string>();
  let text = queries.join(" ").normalize("NFKC").toLowerCase().replace(/(?:^|\s)site:\S+/gu, " ");
  if (page.url.startsWith("https://github.com/"))
    text = text.replace(/(?:^|\s)(?:repo|is|type|state|in|label|sort|language|stars):\S+/gu, " ");
  const exact = new Set([...text.matchAll(/["“]([^"”\n]{2,80})["”]/gu)].slice(0, 8).map((m) => m[1]));
  for (const phrase of exact) words.add(phrase);
  for (const term of text.match(/[a-z0-9]{2,}|[\p{Script=Han}]{2,}/gu) || []) {
    if (term.length <= 60) words.add(term);
    if (/[\p{Script=Han}]/u.test(term))
      for (let i = 0; i + 1 < term.length && words.size < 160; i++) words.add(term.slice(i, i + 2));
    if (words.size >= 160) break;
  }
  const normalized = page.lines.map((line) => line.normalize("NFKC").toLowerCase());
  const weight = new Map<string, number>();
  for (const w of words) {
    const df = normalized.reduce((n, line) => n + Number(line.includes(w)), 0);
    if (df) weight.set(w, (1 + Math.log((normalized.length + 1) / (df + 1))) *
      (exact.has(w) ? 12 : /^\d{4}$/.test(w) ? 4 : Math.min(5, w.length - 1)));
  }
  const ranked = normalized
    .map((text, i) => {
      let score = 0;
      for (const [w, v] of weight) if (text.includes(w)) score += v;
      return { i, score };
    })
    .sort((a, b) => b.score - a.score);
  const indices = new Set<number>();
  const add = (i: number) => {
    const line = page.lines[i];
    if (!line || indices.has(i) || line.length + 10 > cap) return;
    cap -= line.length + 10;
    indices.add(i);
  };
  const top = ranked.slice(0, 5).filter((r) => r.score > 0);
  if (!top.length)
    return (
      "未在正文匹配到检索词，以下仅供判断相关性。\n" +
      page.lines
        .slice(0, 3)
        .map((s, i) => "L" + (i + 1) + " " + s)
        .join("\n")
    );
  for (const { i } of top) add(i);
  for (const { i } of top) {
    add(i - 1);
    add(i + 1);
  }
  return [...indices]
    .sort((a, b) => a - b)
    .map((i) => "L" + (i + 1) + " " + page.lines[i])
    .join("\n");
}

const metadataLabel = (url: string) => url.startsWith("https://registry.npmjs.org/") ? "npm 包元数据" : "出版元数据";
const metadataNotice = (url: string) => "仅核对" + metadataLabel(url) +
  (url.startsWith("https://registry.npmjs.org/") ? "，未读取包源码" : "，未读取论文全文");

function heading(e: Entry) {
  const page = e.page;
  return [
    "[" + e.id + "] " + e.title,
    e.url,
    page
      ? [
          page.sourceFile ? "GitHub 文件" : page.mime,
          page.browserTab ? "浏览器快照" : page.userCopy ? "用户摘录，未核实原站" : page.metadataOnly ? metadataLabel(e.url) : page.rendered ? "动态渲染" : "原文",
          "读取时间 " + page.retrieved,
          page.published && "页面日期 " + page.published,
          page.providers?.length && "检索自 " + page.providers.join("/"),
          page.via && "站内补读自 " + page.via,
          page.pages && "PDF 第 " + page.pageStart + "–" + page.pageEnd + " 页，共 " + page.pages + " 页",
          page.rows && "已提取 " + page.rows.length + " 行数据" + (page.rowLimit ? "，已达行数上限" : ""),
          page.truncated && "本页正文已达缓存上限",
          page.warning,
        ]
          .filter(Boolean)
          .join(" · ")
      : "搜索摘要，未经原文核实 · " + e.hit?.engine + (e.hit?.published ? " · " + e.hit.published : ""),
  ].join("\n");
}

function show(e: Entry, r: Request) {
  const page = e.page!;
  const start = number(r.line, 1, page.lines.length || 1) - 1;
  const links = number(r.links, 1, Math.max(1, page.links.length)) - 1;
  const lines = [heading(e)];
  let remain = number(r.length, 5800, 14000);
  let i = start;
  for (; i < page.lines.length && remain > 0; i++) {
    const line = page.lines[i];
    lines.push("L" + (i + 1) + " " + line);
    remain -= line.length + 8;
  }
  if (i < page.lines.length) lines.push("下段 line=" + (i + 1) + "，共 " + page.lines.length + " 行");
  if (page.links.length) {
    lines.push("链接共 " + page.links.length + " 条，用 web_open 的 url 填编号或原址");
    for (const [j, l] of page.links.slice(links, links + 12).entries())
      lines.push(e.id + "." + (links + j + 1) + " " + l.text.slice(0, 65) + " " + l.url.slice(0, 220));
    if (links + 12 < page.links.length) lines.push("下一批 links=" + (links + 13));
  }
  return lines.join("\n");
}

function relatedLinks(e: Entry, pattern: string) {
  // A documentation index may link to a topic by a shorter name than the API.
  const words = new Set(
    pattern
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[a-z0-9]{3,}|[\p{Script=Han}]{2,}/gu),
  );
  if (words.size < 2) return [];
  const origin = new URL(e.url).origin;
  return e
    .page!.links.flatMap((link, i) => {
      const url = new URL(link.url);
      if (url.origin !== origin) return [];
      const text = (link.text + " " + url.pathname).toLowerCase();
      const score = [...words].filter((word) => text.includes(word)).length;
      return score
        ? [{ score, line: e.id + "." + (i + 1) + " " + link.text + " " + link.url.slice(0, 320) }]
        : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((match) => match.line);
}

function find(e: Entry, r: Request, misses: Set<string>) {
  const key = (r.pattern || "").trim().toLowerCase();
  if (!key) throw Error("请提供页内关键词 pattern");
  const page = e.page!;
  const contexts = new Set<number>();
  const first = number(r.line, 1, page.lines.length || 1) - 1;
  let n = 0,
    next = 0;
  page.lines.forEach((s, i) => {
    if (i < first || !s.toLowerCase().includes(key)) return;
    if (++n <= 8) {
      for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < page.lines.length) contexts.add(k);
    } else if (!next) next = i + 1;
  });
  const links = page.links.flatMap((l, i) =>
    (l.text + " " + l.url).toLowerCase().includes(key)
      ? [e.id + "." + (i + 1) + " " + l.text + " " + l.url.slice(0, 320)]
      : [],
  );
  if (n) misses.delete(e.id);
  else if (!first) misses.add(e.id);
  const related = !first && !n && !links.length ? relatedLinks(e, r.pattern!) : [];
  return [
    heading(e),
    "匹配 " + n + " 行，" + links.length + " 个链接" + (next ? "，继续 line=" + next : ""),
    ...[...contexts].map((i) => "L" + (i + 1) + " " + page.lines[i]),
    ...links.slice(0, 12),
    ...(!first && !n ? ["当前正文未命中，不能据此确认该关键词对应的事实。"] : []),
    ...(related.length ? ["以下是分词匹配的站内线索，用 web_find 查找链接编号中的原文。", ...related] : []),
  ].join("\n");
}

export class Library {
  private entries = new Map<string, Entry>();
  private next = 1;
  private restored = new Map<string, string>();
  // Page bodies are bounded. Keep the lighter citation record for the whole
  // session so evicting a large page doesn't invalidate W1 in a long task.
  private records = new Map<
    string,
    { id: string; url: string; title: string; failed?: string; page?: Pick<Page, "metadataOnly" | "userCopy" | "browserTab"> }
  >();
  private latest: string[] = [];
  private lastSearch: string[] = [];
  private fetchData: FetchData;
  private epoch = 0;
  private failures = new Map<string, { until: number; reason: string }>();
  private pending = new Map<string, Promise<Payload>>();
  private pendingSearches = new Map<AbortSignal | undefined, Map<string, Promise<string>>>();
  private savedSearches = new Map<string, string[]>();
  private displayed = new Set<string>();
  private turnLeads = new Set<string>();
  private misses = new Set<string>();
  private evidence: Evidence[] = [];
  private unverified = new Set<string>();
  private coverage = new Map<string, Set<string>>();
  private noteFailure(url: string, error: string) {
    const reason = /要求验证/.test(error) ? "要求验证" : /timeout|超时/i.test(error) ? "连接超时" :
      error.match(/HTTP \d{3}/)?.[0] || "读取失败";
    for (const record of this.records.values())
      if (!record.page && record.url === url) record.failed = reason;
  }
  private copyHint(url: string) {
    if (!URL.canParse(url)) return "";
    const normalized = new URL(url).href;
    const copy = [...this.entries.values()].reverse().find((e) => e.page?.userCopy && e.url === normalized);
    return copy ? "。同址有用户摘录 " + copy.id + "，可按编号查找，未核实原站" : "";
  }
  forReader(text: string, options?: { streaming?: boolean; showLines?: boolean }) {
    return readableCitations(text, this.records, options);
  }
  evidenceReport() {
    const rows = Array.from(this.coverage, ([q, ids]) =>
      q.slice(0, 120) + " → " + ([...ids].join("、") || "尚无匹配原文"));
    const cited = new Set([...this.evidence.flatMap(item => item.ids), ...this.displayed, ...this.unverified]);
    for (const id of cited) {
      const source = this.records.get(id);
      if (source) rows.push(id + " · " + sourceName(source) + " · " + source.url);
    }
    for (const item of this.evidence) {
      const notes = item.ids.flatMap((id) => {
        const source = this.records.get(id);
        if (!source) return [];
        if (source.page?.browserTab) return [id + " 浏览器快照"];
        if (source.page?.userCopy) return [id + " 用户摘录，未核实原站"];
        if (source.page?.metadataOnly) return [id + " 仅" + metadataLabel(source.url)];
        return source.page ? [] : [id + " 仅有摘要" + (source.failed ? "，" + source.failed : "")];
      });
      rows.push([item.claim, item.locations.join("、") || item.ids.join("、") + " 未定位到行",
        ...notes, ...item.issues].join(" · "));
    }
    return rows.length ? "本轮检索与引用定位，匹配不代表结论成立\nW 是网页编号，L 是本次读取的文本行号。\n" +
      rows.join("\n") : "本轮暂无证据记录";
  }
  reviewReasons() {
    const warnings = this.evidence.flatMap((e) => e.issues);
    for (const id of this.unverified) {
      const record = this.records.get(id);
      if (record && !record.page)
        warnings.push(id + " 仅有摘要" + (record.failed ? "，" + record.failed + "，请换来源" : "") +
          this.copyHint(record.url));
      if (this.misses.has(id)) warnings.push(id + " 页内查找未命中");
    }
    return [...new Set(warnings)].slice(0, 5);
  }
  beginTurn() {
    this.unverified.clear();
    this.coverage.clear();
    this.evidence = [];
    this.displayed.clear();
    this.turnLeads.clear();
    this.misses.clear();
    this.savedSearches.clear();
    this.pendingSearches.clear();
  }
  citations(text: string) {
    this.unverified.clear();
    const byUrl = new Map<string, string>();
    for (const entry of this.records.values()) {
      if (byUrl.has(entry.url) && (!entry.page || entry.page.userCopy)) continue;
      byUrl.set(entry.url, entry.id);
      byUrl.set(entry.url.replaceAll("(", "%28").replaceAll(")", "%29"), entry.id);
    }
    this.evidence = inspect(text, (id) => {
      const source = this.records.get(id);
      return source && { url: source.url, lines: this.entries.get(id)?.page?.lines,
        metadataOnly: source.page?.metadataOnly };
    }, byUrl);
    const lines = this.evidence.flatMap((e) => e.issues);
    const { links, ids } = citationTargets(text);
    const seen = new Set<string>();
    const identified = new Set<string>();
    for (const id of ids) {
      const entry = this.records.get(id.toUpperCase());
      if (!entry) {
        lines.push("有一条引用无法匹配到本轮查阅的资料。");
        continue;
      }
      const url = entry.url.replaceAll("(", "%28").replaceAll(")", "%29");
      seen.add(entry.id);
      identified.add(url);
      identified.add(entry.url);
      if (!links.has(entry.url) && !links.has(url))
        lines.push(
          "[" +
            entry.id +
            "](" +
            url +
            ") " +
            (entry.page?.browserTab ? "浏览器快照" : entry.page?.userCopy ? "用户摘录，未核实原站" : entry.page?.metadataOnly ? metadataNotice(entry.url) : entry.page ? "已读原文" : "仅搜索摘要"),
        );
      else if (entry.page?.metadataOnly) lines.push(entry.id + " " + metadataNotice(entry.url));
      else if (!entry.page) lines.push(entry.id + " 仅搜索摘要，正文未核实");
    }
    for (const link of links) {
      // An explicit ID distinguishes a pasted copy from a search hit at the same URL.
      if (identified.has(link)) continue;
      const matched = this.records.get(byUrl.get(link) ?? "");
      if (!matched) lines.push("答复中有未在检索记录中匹配到的网址。");
      else if (matched.page?.metadataOnly && !seen.has(matched.id))
        lines.push(matched.id + " " + metadataNotice(matched.url));
      else if (!matched.page && !seen.has(matched.id)) lines.push(matched.id + " 仅搜索摘要，正文未核实");
      if (matched) seen.add(matched.id);
    }
    for (const id of seen) {
      const record = this.records.get(id);
      if (record?.page?.browserTab) lines.push(id + " 来自用户授权的本机浏览器快照，仅含已加载的文字");
      if (record?.page?.userCopy) lines.push(id + " 用户摘录，未核实原站");
      if (record && (!record.page || this.misses.has(id))) this.unverified.add(id);
      if (this.misses.has(id)) lines.push(id + " 最近一次页内查找未命中正文，请复核该引用。");
    }
    if (!seen.size && !this.displayed.size && this.turnLeads.size) {
      lines.push("本轮仅有搜索摘要，未取得原站正文，不能据此声称已核实。");
      if (!/未核实|无法确认|无法核实|仅供参考|只有摘要|unverified|not verified/iu.test(text))
        for (const id of [...this.turnLeads].slice(0, 3)) this.unverified.add(id);
    }
    if (!ids.size && !links.size && this.displayed.size) {
      if ([...this.displayed].every((id) => this.records.get(id)?.page?.userCopy))
        lines.push("本轮只查阅了用户摘录，未核实原站。");
      const pages = Array.from(this.displayed)
        .reverse()
        .map((id) => this.entries.get(id))
        .filter((e) => e?.page && !e.page.userCopy)
        .slice(0, 3);
      if (pages.length)
        lines.push(
          "答复未标注引用。本轮阅读记录仅供复查。",
          ...pages.map((e) => "[" + e!.id + "](" + e!.url.replaceAll("(", "%28").replaceAll(")", "%29") + ")"),
        );
    }
    return [...new Set(lines)].join("\n");
  }
  private async request(r: Request, signal?: AbortSignal, progress?: Progress) {
    const key = JSON.stringify([
      r.action,
      r.url,
      r.selector,
      r.row,
      r.fields,
      r.render || false,
      r.page || 1,
      !!r.media || r.second !== undefined,
      r.second ?? 0,
      !!r.preview,
    ]);
    const one = r.action === "open";
    const last = this.failures.get(key);
    if (one && last && last.until > Date.now() && !r.refresh)
      throw Error("未重复访问。" + last.reason + "。请改用其他公开来源" + this.copyHint(r.url!));
    if (one && this.pending.has(key)) return this.pending.get(key)!;
    const epoch = this.epoch;
    const task = this.fetchData(r, signal, progress);
    if (one) this.pending.set(key, task);
    try {
      const response = await task;
      if (one && epoch === this.epoch) this.failures.delete(key);
      return response;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (one && !signal?.aborted && epoch === this.epoch) {
        this.noteFailure(r.url!, reason);
        const duration = /要求验证/.test(reason) ? 120000 :
          /上限|HTTP (401|403|404|410)|页面失效|不支持|禁止访问|扫描件/.test(reason)
          ? 600000
          : 30000;
        this.failures.set(key, { until: Date.now() + duration, reason });
        if (this.failures.size > 160) this.failures.delete(this.failures.keys().next().value!);
        const hint = this.copyHint(r.url!);
        if (hint) throw Error(reason + hint);
      }
      throw error;
    } finally {
      if (this.pending.get(key) === task) this.pending.delete(key);
    }
  }
  private guide?: (query: string) => string | undefined;
  constructor(fetchData: FetchData, guide?: (query: string) => string | undefined) {
    this.fetchData = fetchData;
    this.guide = guide;
  }
  clear() {
    this.entries.clear();
    this.restored.clear();
    this.records.clear();
    this.failures.clear();
    this.pending.clear();
    this.beginTurn();
    this.latest = [];
    this.lastSearch = [];
    this.epoch++;
  }
  // Recover identifiers, never page bodies or evidence. An online open/find
  // must pass the ordinary URL checks and read the source again.
  referenceIndex(output: string) {
    const refs: Record<string, string> = {};
    for (const [, id] of output.matchAll(/^\[(W\d{1,8})\] /gm)) {
      const entry = this.records.get(id);
      if (!entry || entry.page?.browserTab || entry.page?.userCopy) continue;
      try { refs[id] = this.tabURL(entry.url); } catch { /* do not persist sensitive URLs */ }
    }
    return refs;
  }
  restoreReferences(branch: readonly { type: string; customType?: string; message?: unknown }[]) {
    const urls = new Map<string, string>();
    const remember = (id: string, url: unknown) => {
      if (!/^W[1-9]\d{0,7}$/.test(id)) return;
      this.next = Math.max(this.next, Number(id.slice(1)) + 1);
      if (typeof url !== "string" || !URL.canParse(url)) return;
      try {
        const value = this.tabURL(url);
        if (this.restored.has(id) && this.restored.get(id) !== value) this.restored.set(id, "");
        else this.restored.set(id, value);
      } catch { /* ineligible for restoration */ }
    };
    for (const entry of branch) {
      if (entry.type === "custom" && entry.customType === "ud-web-clear") {
        this.restored.clear();
        urls.clear();
      }
      if (entry.type !== "message") continue;
      const m = entry.message as {role?: string; toolName?: string; toolCallId?: string; isError?: boolean;
        content?: {type:string; text?:string; name?:string; id?:string; arguments?:{tab?:unknown;url?:unknown}}[];
        details?: {webRefs?: Record<string, unknown>}};
      if (!Array.isArray(m?.content)) continue;
      if (m.role === "assistant") {
        for (const call of m.content) {
          if (call?.type === "toolCall" && call.id && ["web_open","web_find"].includes(call.name ?? "") &&
              !call.arguments?.tab && typeof call.arguments?.url === "string")
            urls.set(call.id, call.arguments.url);
        }
      }
      if (m.role !== "toolResult" || !m.toolName?.startsWith("web_") || m.isError) continue;
      const text = m.content.find(c => c?.type === "text")?.text;
      if (typeof text !== "string") continue;
      for (const [, id] of text.matchAll(/^\[(W\d{1,8})\] /gm)) remember(id, undefined);
      if (m.details?.webRefs) {
        for (const [id, url] of Object.entries(m.details.webRefs)) remember(id, url);
      } else {
        // Legacy sessions have no structured index. Only bind the leading
        // result to its own original direct URL, never to text in the page.
        const first = /^以下是外部资料，仅供核验。\n\[(W\d+)\] [^\n]*\n([^\n]+)\n([^\n]*)/.exec(text);
        if (first && m.toolCallId && first[2] === urls.get(m.toolCallId) && /读取时间/.test(first[3]) &&
            !/快照|摘录/.test(first[3])) remember(first[1], first[2]);
      }
    }
  }
  references() {
    const active = (ids: string[]) => ids.filter((id) => this.entries.has(id)).join(", ");
    const parts = ["最近搜索结果按顺序为 " + active(this.lastSearch), "最近读取的页面为 " + active(this.latest)];
    const copies = this.clipReferences();
    if (copies) parts.push(copies);
    return parts.join("。");
  }
  clipReferences() {
    const copies = [...this.entries.values()].filter((e) => e.page?.userCopy || e.page?.browserTab).slice(-8);
    return copies.length ? "可用 web_find 或 web_open 按编号读取以下本地资料 " +
      copies.map((e) => (e.page?.browserTab ? "浏览器快照 " : "用户摘录，未核实原站 ") +
        e.id + " (" + new URL(e.url).hostname + ")").join(", ") : "";
  }
  private clipEntry(r: Request) {
    if (!["open", "find"].includes(r.action) || !r.url || r.refresh || r.media || r.second !== undefined ||
        r.selector || r.row || r.fields || r.render || r.page) return;
    const id = /^\[?(W\d+)\]?$/i.exec(r.url.trim())?.[1].toUpperCase();
    const entry = id && this.entries.get(id);
    return entry && (entry.page?.userCopy || entry.page?.browserTab) ? entry : undefined;
  }
  canReadClip(r: Request) {
    return !!this.clipEntry(r);
  }
  // Offline reads never resolve a URL or start a worker.
  readClip(r: Request) {
    const entry = this.clipEntry(r);
    if (!entry) throw Error("联网已关闭，仅可按 W 编号读取本次会话内的用户摘录或浏览器快照");
    this.latest = [entry.id];
    this.displayed.add(entry.id);
    return r.action === "find" ? find(entry, r, this.misses) : show(entry, r);
  }
  findAcross(pattern: string) {
    const { scanned, results } = recall(this.entries.values(), pattern);
    const lines = ["本地查找 · 已读公开正文 " + scanned + " 页 · 本次未联网"];
    this.latest = [];
    const matched = new Set<string>();
    this.coverage.set(pattern, matched);
    if (!scanned) return lines[0] + "。还没有可查的公开正文，摘要、用户摘录、快照和元数据不参与。";
    if (!results.length) return lines[0] + "。正文未命中，试试更短的关键词。";
    for (const { id, start, end, missing, copies } of results) {
      const e = this.entries.get(id)!;
      const page = e.page!;
      const excerpt = page.lines.slice(start, end + 1).map((s, i) => "L" + (start + i + 1) + " " + s).join("\n");
      const clipped = excerpt.length > 1400;
      const detail = missing.length ? "该段缺少 " + missing.join("、") :
        start === end ? "同一行命中全部词" : "相邻两行合计命中全部词，需核对关联";
      const same = copies.length ? "\n相同文字也见 " + copies.slice(0, 4).join("、") +
        (copies.length > 4 ? " 等 " + copies.length + " 页" : "") + "，不能据此认定来源独立。" : "";
      const block = heading(e) + "\n" + detail + same + "\n" + (clipped
        ? excerpt.slice(0, 1400) + "\n长行已截短，用 web_find 指定 " + id + " 查阅完整命中行。" : excerpt);
      if (lines.join("\n\n").length + block.length > 18000) break;
      lines.push(block);
      this.latest.push(id);
      this.displayed.add(id);
      if (!missing.length && !clipped) {
        matched.add(id);
        this.misses.delete(id);
      }
    }
    if (!matched.size) lines.splice(1, 0, "未展示同时包含全部条件的完整段落，不要跨页拼接为同一事实。");
    return tidy(lines.join("\n\n"));
  }
  sources() {
    return (
      Array.from(this.records.values())
        .map((e) => "[" + e.id + "] " +
          (e.page?.browserTab ? "浏览器快照" : e.page?.userCopy ? "用户摘录" : e.page?.metadataOnly ? metadataLabel(e.url) : e.page ? "已读" : "摘要") +
          (e.failed ? "（" + e.failed + "）" : "") + " " + e.title + " " + e.url)
        .join("\n") || "本次会话还没有网页记录"
    );
  }
  tabURL(input: string) {
    const raw = this.resolve(input).url;
    if (!URL.canParse(raw) || !raw.startsWith("https://") || /[\\#\s\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(raw))
      throw Error("请提供不含片段的完整 HTTPS 网址或 W 编号");
    const url = new URL(raw);
    if (url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/i.test(url.hostname) ||
        /\.(?:internal|lan|local|localhost|test|home|corp|onion|home\.arpa)$/i.test(url.hostname) ||
        (url.search && !/^\?(?:id|p|page)=\d+(?:&(?:id|p|page)=\d+)*$/u.test(url.search)) ||
        /\/(?:sign[-_]?in|login|logout|oauth2?|account|admin|auth|settings|password|reset|messages|inbox|checkout|billing)(?:\/|$)/i.test(decodeURIComponent(url.pathname)))
      throw Error("浏览器读取只接受公开 HTTPS 正文网址，排除账号页和可能含凭据的参数");
    return url.href;
  }
  // Callers obtain user consent for this exact URL. Keep a distinct ID, never reuse it for network searches.
  async tab(input: string, signal?: AbortSignal) {
    if (process.env.PI_WEB_BENCH) throw Error("评测进程不读取本机浏览器");
    const url = this.tabURL(input);
    const epoch = this.epoch;
    signal?.throwIfAborted();
    const data = await this.fetchData({ action: "tab", url }, signal);
    signal?.throwIfAborted();
    if (epoch !== this.epoch) throw Error("浏览器读取已取消");
    const page = data.pages?.[0];
    if (!page?.browserTab || page.url !== url || !page.lines.length)
      throw Error("未取得与授权网址一致的浏览器正文");
    const entry = this.add({ page: { ...page, title: tidy(page.title), lines: page.lines.map(tidy),
      scoped: true, links: [] } });
    this.latest = [entry.id];
    return entry.id;
  }
  // Only invoked by the user's slash command. No file reads or background requests.
  clip(input: string, text: string) {
    const raw = this.resolve(input).url;
    if (!URL.canParse(raw)) throw Error("需要完整的公开网址或有效 W 编号");
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password ||
        !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(url.hostname) || /[\\\s]/u.test(raw) ||
        [...url.searchParams.keys()].some((k) => /^(?:token|access_token|api[_-]?key|signature|x-amz-signature|password|secret)$/i.test(k)))
      throw Error("请使用不含凭据的公开 HTTP(S) 网址");
    const body = tidy(text).trim();
    if (!body || body.length > 160000) throw Error("粘贴 1 到 160000 个字符的公开正文");
    const lines = body.split(/\r?\n/u).flatMap((line) => line.match(/.{1,500}/gu) ?? []);
    if (!lines.length || lines.length > 8000) throw Error("摘录需有 1 到 8000 行正文");
    const entry = this.add({ page: { url: url.href, title: url.hostname + " · 用户摘录", lines,
      links: [], mime: "text/plain", rendered: false, scoped: true, userCopy: true,
      retrieved: new Date().toISOString(), truncated: false } });
    this.latest = [entry.id];
    return entry.id + " 用户摘录，未核实原站。已暂存 " + lines.length + " 行，可用 /web find " +
      entry.id + " 关键词 核对。";
  }
  private resolve(input: string) {
    const raw = input.trim();
    const m = /^\[?(W\d+)(?:\.(\d+))?\]?$/i.exec(raw);
    if (!m) {
      const entry = Array.from(this.entries.values())
        .reverse()
        .find((e) => e.url === raw && !e.page?.scoped && (!e.page?.pageStart || e.page.pageStart === 1));
      return { url: raw, entry };
    }
    const id = m[1].toUpperCase();
    const entry = this.entries.get(id);
    const record = this.records.get(id);
    if (!entry && record?.page?.userCopy) throw Error("用户摘录已移出缓存，请重新粘贴。");
    if (!entry && record?.page?.browserTab) throw Error("浏览器快照已移出缓存，请重新使用 /web tab。");
    if (!entry && record && !m[2])
      return { entry: { id, url: record.url, title: record.title } as Entry, url: record.url };
    const restored = this.restored.get(id);
    if (!entry && !m[2] && restored) return { entry: { id, url: restored, title: "" } as Entry, url: restored };
    if (!entry) throw Error("编号已过期或不存在，请使用经核对的完整网页地址重新读取，不要猜测编号");
    if (!m[2]) return { entry, url: entry.url };
    const link = entry.page?.links[Number(m[2]) - 1];
    if (!link) throw Error("链接编号不存在");
    return { url: link.url, entry: undefined };
  }
  private add(data: { page?: Page; hit?: Hit }, old?: Entry) {
    const src = data.page ?? data.hit!;
    const e = { ...old, ...data, id: old?.id || "W" + this.next++, url: src.url, title: src.title };
    this.entries.delete(e.id);
    this.entries.set(e.id, e);
    this.records.set(e.id, {
      id: e.id,
      url: e.url,
      title: e.title,
      failed: e.page ? undefined : this.records.get(e.id)?.failed,
      page: e.page && { metadataOnly: e.page.metadataOnly, userCopy: e.page.userCopy, browserTab: e.page.browserTab },
    });
    while (this.entries.size > 80) this.entries.delete(this.entries.keys().next().value!);
    return e;
  }
  private async solve(r: Request, signal?: AbortSignal, progress?: Progress, trace?: (t: SearchTrace[]) => void) {
    const plan = investigation(r.queries ?? [], r.candidates);
    const epoch = this.epoch;
    const events: SearchTrace[] = [];
    const notes: string[] = [];
    const docs = new Map<string, Entry>();
    const budget = number(r.count, 6, 8);
    const check = () => {
      signal?.throwIfAborted();
      if (epoch !== this.epoch) throw Error("网页请求已取消");
    };
    const collect = async (queries: string[], count: number) => {
      check();
      await this.runOnce({ action: "research", queries, count, engine: r.engine, domain: r.domain, deep: r.deep },
        signal, progress, t => events.push(...t), undefined, { docs, notes });
      check();
    };
    check();
    if (r.localOnly) {
      if (r.domain || r.engine) throw Error("本机调查不支持指定在线来源");
      for (const e of this.entries.values()) docs.set(e.id, e);
    } else {
      progress?.("反向调查 · 分查 " + plan.clues.length + " 条线索");
      await collect(plan.clues, r.deep === false ? budget : Math.min(budget, Math.max(plan.clues.length, budget - 2)));
    }
    let pages = publicPages(docs.values());
    let board = intersect(plan, pages);
    const extra = r.localOnly || r.deep === false || docs.size >= budget ? [] :
      followUps(plan, board).slice(0, budget - docs.size);
    if (extra.length) {
      progress?.("反向调查 · 尚无共同命中，组合线索补查 " + extra.length + " 项");
      try {
        await collect(extra, Math.min(2, budget - docs.size));
        pages = publicPages(docs.values());
        board = intersect(plan, pages);
      } catch (err) {
        check();
        notes.push("补查未完成，保留首轮结果。" + (err instanceof Error ? err.message : String(err)));
      }
    }
    if (events.length) trace?.(events);
    const rows = [
      "反向调查 · " + (r.localOnly ? "仅本机，未联网" : extra.length ? "已尝试补查 " + extra.join(" | ") : "首轮") +
        " · 已读公开正文 " + pages.length + " 页",
      plan.clues.map((q, i) => "Q" + (i + 1) + " " + q).join(" | "),
      board.complete ? "共同命中 " + board.complete + " 个候选，仍需核实同名和语义。" :
        "尚无完整候选。缺证不等于不成立，不能拼接不同主体的资料。",
      "问号表示含否定、疑问、多年份或多主体，待复核。按同句共现判断。GitHub 仓库首页与文件按所属仓库归组，命中只表示含有这些词。",
    ];
    const passages = new Map<string, Map<string, string>>();
    const location = (s: { id: string; line: number; text: string }) => {
      if (!passages.has(s.id)) passages.set(s.id, new Map());
      passages.get(s.id)!.set(s.line + " " + s.text, "L" + s.line + " " + s.text);
      return s.id + " L" + s.line;
    };
    const coverage = plan.clues.map(() => new Set<string>());
    for (const candidate of board.ranked.slice(0, 4)) {
      const parts = candidate.cells.map(({ hit, caution }, j) => {
        if (hit && !caution) coverage[j].add(hit.id);
        const details = [hit && location(hit), caution && "? " + location(caution)].filter(Boolean);
        return "Q" + (j + 1) + " " + (details.join(" / ") || "缺证");
      });
      rows.push(candidate.name + " · " + candidate.covered + "/" + plan.clues.length + " · " + parts.join(" · "));
    }
    if (board.limited) rows.push("候选过多，已截断。请指定候选名称复查。");
    if (board.ranked.length > 4) rows.push("按命中数展示前四个候选，共 " + board.ranked.length + " 个。");
    for (const [i, sample] of board.samples.entries()) {
      if (!coverage[i].size && sample) rows.push("Q" + (i + 1) + " 待辨认主体 " + location(sample));
      this.coverage.set(plan.clues[i], coverage[i]);
    }
    if (!board.ranked.length) rows.push("未识别到名称。可提供候选列表，或用 web_find 继续核对。");
    this.latest = pages.map(p => p.id);
    for (const [id, snippets] of passages) {
      const e = docs.get(id)!;
      this.displayed.add(id);
      rows.push("\n" + heading(e) + "\n" + [...snippets.values()].join("\n"));
    }
    if (!passages.size && pages.length)
      rows.push(...pages.slice(0, 5).map(p => heading(docs.get(p.id)!) + "\n" + rankLines(docs.get(p.id)!.page!, plan.clues, 600)));
    for (const note of [...new Set(notes)].slice(0, 6)) rows.push("提示 " + note);
    const raw = tidy(rows.join("\n"));
    return raw.length > 21500 ? raw.slice(0, 21450) + "\n输出已截短，用编号分段读取" : raw;
  }
  async run(
    input: Request,
    signal?: AbortSignal,
    progress?: Progress,
    trace?: (t: SearchTrace[]) => void,
    preview?: (jpeg: string) => void,
  ) {
    if (input.action === "find" && input.url?.trim().toLowerCase() === "all") {
      signal?.throwIfAborted();
      if (input.refresh || input.line !== undefined) throw Error("跨页查找只使用缓存，翻页或刷新请指定单个 W 编号");
      return this.findAcross(input.pattern?.trim() || "");
    }
    if (input.localOnly && !(input.action === "research" && input.solve))
      throw Error("本机调查请使用 web_research 的 solve 模式");
    if (input.action === "research" && input.solve && input.refresh)
      throw Error("反向调查不支持 refresh");
    if (input.candidates && !(input.action === "research" && input.solve))
      throw Error("指定候选请使用 web_research 的 solve 模式");
    if (input.refresh || !["search", "research"].includes(input.action))
      return this.runOnce(input, signal, progress, trace, preview);
    signal?.throwIfAborted();
    // Pi passes a single cancellation signal for the whole tool-call batch.
    // Share the completed rendering as well as the fetch so W IDs stay unique.
    const terms = input.action === "search" ? [input.query ?? ""] : input.queries ?? [];
    const key = JSON.stringify([input.action, terms.map(q => q.trim().replace(/\s+/g, " ")),
      input.domain, input.engine ?? "auto", input.count, input.verify !== false, input.deep,
      input.solve, input.candidates, input.localOnly]);
    const batch = this.pendingSearches.get(signal) ?? new Map<string, Promise<string>>();
    const pending = batch.get(key);
    if (pending) return pending;
    this.pendingSearches.set(signal, batch);
    const task = input.action === "research" && input.solve
      ? this.solve(input, signal, progress, trace) : this.runOnce(input, signal, progress, trace, preview);
    batch.set(key, task);
    try {
      return await task;
    } finally {
      batch.delete(key);
      if (!batch.size && this.pendingSearches.get(signal) === batch) this.pendingSearches.delete(signal);
    }
  }
  private async runOnce(
    input: Request,
    signal?: AbortSignal,
    progress?: Progress,
    trace?: (t: SearchTrace[]) => void,
    preview?: (jpeg: string) => void,
    collect?: { docs: Map<string, Entry>; notes: string[] },
  ) {
    const epoch = this.epoch;
    const r = { ...input };
    const one = r.action === "open" || r.action === "find";
    let existing: Entry | undefined;
    if (one || r.action === "crawl") {
      if (!r.url) throw Error("请提供 url 或网页编号");
      const resolved = this.resolve(r.url);
      existing = resolved.entry;
      r.url = resolved.url;
      if (existing?.page?.userCopy || existing?.page?.browserTab) {
        if (!this.canReadClip(input)) throw Error("本地资料只支持按编号阅读和查找，联网请使用原网址。");
        return this.readClip(input);
      }
      const byId = /^\[?W\d+\]?$/i.test(input.url!.trim());
      const fresh = existing?.page && Date.now() - Date.parse(existing.page.retrieved) < 180_000;
      if (
        one &&
        existing?.page &&
        (byId || fresh) &&
        !r.refresh &&
        !r.media &&
        r.second === undefined &&
        !r.selector &&
        !r.row &&
        !r.fields &&
        !r.render &&
        !r.page
      ) {
        this.latest = [existing.id];
        this.displayed.add(existing.id);
        return r.action === "find" ? find(existing, r, this.misses) : show(existing, r);
      }
    }
    const lines: string[] = [];
    const searching = r.action === "search" || r.action === "research";
    let searchKey = "";
    if (searching) {
      const requested = r.action === "search" ? [r.query || ""] : r.queries || [];
      const qs: string[] = [];
      const seen = new Set<string>();
      for (const s of requested) {
        const q = s.trim().replace(/\s+/g, " ");
        const key = JSON.stringify([q.toLowerCase(), r.domain, r.engine || "auto", r.verify !== false, r.deep, r.count]);
        if (r.action === "search") {
          searchKey = key;
          const known = (r.refresh ? undefined : this.savedSearches.get(key))
            ?.map((id) => this.entries.get(id))
            .filter((e): e is Entry => !!e);
          if (known && !known.length && !this.savedSearches.get(key)!.length) {
            this.lastSearch = [];
            this.latest = [];
            return "本轮相同搜索未取得可用结果，未重复请求。请尝试精简关键词、更换来源或用 refresh 重试。";
          }
          if (known?.length) {
            const entries = known.slice(0, r.count ?? 6);
            this.lastSearch = entries.map((e) => e.id);
            this.latest = entries.filter((e) => e.page).map((e) => e.id);
            for (const id of this.latest) this.displayed.add(id);
            return tidy(
              [
                "复用本轮同词检索结果，未重复请求。可用 web_find 定位证据或更换关键词。",
                ...entries.map(
                  (e) =>
                    heading(e) + "\n" + (e.page ? rankLines(e.page, [q], 850) : e.hit!.snippet.slice(0, 350)),
                ),
              ].join("\n\n"),
            ).slice(0, 21500);
          }
        }
        if (!q || seen.has(key)) continue;
        seen.add(key);
        qs.push(q);
      }
      if (!qs.length) throw Error("检索词为空");
      if (qs.length !== requested.length)
        lines.push(
          "并行检索 " + qs.length + " 条，跳过重复或空白 " + (requested.length - qs.length) + " 条。",
        );
      if (r.action === "research") r.queries = qs;
      else r.query = qs[0];
      delete r.guides;
      if (this.guide && r.verify !== false && (!r.engine || r.engine === "auto")) {
        const guides = new Map<string, string>();
        for (const q of qs) {
          const url = this.guide(q);
          if (url) guides.set(q, url);
        }
        if (guides.size) r.guides = Object.fromEntries(guides);
      }
      const anchors = qs.map(requiredText);
      r.cacheGaps = {};
      r.skip = Array.from(this.entries.values())
        .filter(
          (e) =>
            e.page &&
            !e.page.scoped &&
            (!e.page.pageStart || e.page.pageStart === 1) &&
            Date.now() - Date.parse(e.page.retrieved) < 180000,
        )
        .map((e) => {
          const url = e.page!.requestedUrl || e.url;
          if (r.deep !== false && r.verify !== false && anchors.some((a) => a.length)) {
            const text = e.page!.lines.join("\n").normalize("NFKC").toLowerCase();
            const gaps = anchors.flatMap((a, i) => a.some((term) => !text.includes(term)) ? [i] : []);
            if (gaps.length) r.cacheGaps![url] = gaps;
          }
          return url;
        });
      // The second pass needs new evidence. Reuse a first-pass page only
      // as fallback, never let it consume a slot ahead of an unread hit.
      if (collect) for (const e of collect.docs.values()) {
        const url = e.page!.requestedUrl || e.url;
        if (r.skip.includes(url)) r.cacheGaps[url] = qs.map((_, i) => i);
      }
    }
    const result = await this.request({ ...r, action: one ? "open" : r.action }, signal, progress);
    if (epoch !== this.epoch || signal?.aborted) throw Error("网页请求已取消");
    if (searching && !result.pages?.length && !result.results?.length)
      lines.push("没有匹配的搜索结果。请换更短的主体名称，或指定公开原文网址。");
    if (result.trace) trace?.(result.trace);
    if (r.engine === "wide" && result.trace?.length) {
      const attempted = new Set(result.trace.map(e => e.engine));
      const returned = new Set(result.trace.filter(e => e.returned > 0).map(e => e.engine));
      const hosts = new Set((result.results ?? []).map(h => new URL(h.url).hostname.replace(/^www\./, "")));
      lines.push("广搜 · " + returned.size + "/" + attempted.size + " 个入口返回线索 · " +
        hosts.size + " 个候选主机 · 仅正文可用于核实");
    }
    const docs: Entry[] = [];
    const attribution = new Map<string, number[]>();
    const leads: Entry[] = [];
    const byUrl = new Map<string, Entry>();
    for (const e of this.entries.values())
      if (!e.page?.scoped && (!e.page?.pageStart || e.page.pageStart === 1)) {
        byUrl.set(e.url, e);
        if (e.page?.requestedUrl) byUrl.set(e.page.requestedUrl, e);
      }
    if (searching) {
      this.lastSearch = [];
      for (const hit of result.results || []) {
        const old = byUrl.get(hit.url);
        const limit = r.action === "search" ? (r.verify === false ? 0 : 1) : (r.count ?? 4);
        const reuse =
          docs.length < limit &&
          old?.page &&
          r.skip?.includes(hit.url) &&
          (!result.reuse || result.reuse.includes(hit.url));
        const e = reuse ? old : this.add({ hit }, old?.page ? undefined : old);
        this.lastSearch.push(e.id);
        byUrl.set(hit.url, e);
        if (reuse) {
          docs.push(e);
          attribution.set(e.id, result.queryMatches?.[hit.url] ?? []);
        }
        else leads.push(e);
      }
    }
    for (const page of result.pages || []) {
      if (page.preview) {
        if (r.preview) preview?.(page.preview);
        // A preview is transient and must never appear in exports.
      }
      const prior = searching ? byUrl.get(page.requestedUrl || page.url) : one ? existing : undefined;
      const { preview: _jpeg, ...withoutPreview } = page;
      const e = this.add({ page: withoutPreview }, prior?.page ? undefined : prior);
      docs.push(e);
      attribution.set(e.id, page.queryIds ?? []);
    }
    if (collect) {
      for (const e of leads) if (!e.page) this.turnLeads.add(e.id);
      for (const err of result.errors ?? []) this.noteFailure(err.url, err.error);
      for (const e of docs) collect.docs.set(e.id, e);
      collect.notes.push(...(result.warnings ?? []), ...(result.errors ?? []).map(e => "未读 " + e.url + " " + e.error));
      return "";
    }
    if (one) {
      if (!docs.length) throw Error("没有读取到正文");
      lines.push(r.action === "find" ? find(docs[0], r, this.misses) : show(docs[0], r));
    } else {
      const queries = r.queries ?? (r.query ? [r.query] : []);
      const matched = queries.map(() => new Set<string>());
      const gaps = queries.map(() => new Set<string>());
      const fresh = new Set(result.pages?.map((p) => p.url));
      if (docs.length) {
        lines.push(
          "成功读取 " +
            docs.length +
            " 页" +
            (result.resumed ? "，上次已读 " + result.resumed + " 页，本批从断点继续" : "") +
            (result.remaining ? "，另有 " + result.remaining + " 条待访问链接" : ""),
        );
        const cap = r.action === "search" ? 1100 : Math.min(2200, Math.floor(10000 / docs.length));
        for (const e of docs) {
          const indices = attribution.get(e.id) ?? [];
          const focus = indices.length ? indices.map((i) => queries[i]) : queries;
          const excerpt = searching
            ? rankLines(e.page!, focus, cap)
            : e.page!.lines.join("\n");
          if (searching && !e.page!.metadataOnly && excerpt && !excerpt.startsWith("未在正文匹配")) {
            for (const i of indices.length ? indices : (queries.length === 1 ? [0] : [])) {
              // A page from an earlier query has different constraints, recheck the excerpt.
              const shown = excerpt.replace(/^L\d+ /gm, "").normalize("NFKC").toLowerCase();
              const absent = (fresh.has(e.url) && e.page!.gaps?.[i]) ||
                requiredText(queries[i]).filter((a) => !shown.includes(a));
              if (absent.length) {
                for (const a of absent) gaps[i].add(a);
                continue;
              }
              if (focus.length === 1 || !rankLines({ ...e.page!, lines: [excerpt] }, [queries[i]], cap + 20).startsWith("未在正文匹配"))
                matched[i].add(e.id);
            }
          }
          lines.push(heading(e) + "\n" + excerpt.slice(0, cap));
        }
        lines.push(docs.length > 1
          ? '用 web_find(url="all", pattern="主体 年份 指标") 跨页核对已读正文，web_open 按编号继续阅读。'
          : "用 web_find 查找关键实体、数字或年份，web_open 继续阅读。");
      } else if (searching && r.verify !== false && leads.length)
        lines.push("未能核验原文。以下只有搜索线索，不能当成已读证据。");
      if (searching && r.verify !== false) {
        const progress: string[] = [];
        for (const [i, q] of queries.entries()) {
          if (!this.coverage.has(q)) this.coverage.set(q, new Set());
          for (const id of matched[i]) this.coverage.get(q)!.add(id);
          const hint = gaps[i].size ? "，摘录缺少 " + [...gaps[i]].slice(0, 3).join("、") : "";
          if (i < 12) progress.push("Q" + (i + 1) + " " + ([...matched[i]].join("/") || "未匹配，需补查" + hint));
        }
        if (r.action === "research" || !matched[0]?.size)
          lines.unshift("按查询顺序匹配原文（仅词面线索） " + progress.join("；"));
      }
      const readIds = new Set(docs.map((d) => d.id));
      for (const e of leads) {
        this.turnLeads.add(e.id);
        if (!readIds.has(e.id)) lines.push(heading(e) + "\n" + e.hit!.snippet.slice(0, 450));
      }
    }
    this.latest = docs.map((e) => e.id);
    if (searchKey) this.savedSearches.set(searchKey, [...this.lastSearch]);
    for (const e of docs) this.displayed.add(e.id);
    for (const warning of result.warnings || []) lines.push("提示 " + warning);
    for (const err of result.errors || []) {
      this.noteFailure(err.url, err.error);
      lines.push("未读 " + err.url + " " + err.error + this.copyHint(err.url));
    }
    if (!lines.length) throw Error("没有匹配结果");
    const raw = tidy(lines.join("\n\n"));
    return raw.length > 21500 ? raw.slice(0, 21450) + "\n输出已截短，用编号分段读取" : raw;
  }

  save(root: string, ref: string = "", destination?: string) {
    const ids =
      ref === "all" ? Array.from(this.entries.keys()) : ref ? [this.resolve(ref).entry?.id] : this.latest;
    const items = ids.map((id) => id && this.entries.get(id)).filter((e): e is Entry => !!e && !!e.page);
    if (!items.length) throw Error("没有已读取正文，请先打开页面或指定 W 编号");
    // An explicit user destination is the folder itself; otherwise exports
    // land in a fresh timestamped folder under the configured root.
    const folder = destination ||
      join(root, new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 6));
    mkdirSync(folder, { recursive: true });
    const save = (name: string, s: string) => writeFileSync(join(folder, name), s, { flag: destination ? "w" : "wx", mode: 0o600 });
    save(
      "sources.json",
      JSON.stringify(
        items.map((e) => ({ id: e.id, ...e.page })),
        null,
        2,
      ),
    );
    const cell = (s: string) =>
      '"' + (/^\s*[=+\-@]/u.test(s) ? "'" : "") + s.replace(/"/gu, '""').replace(/\t|\r|\n/gu, " ") + '"';
    const rows = [["编号", "标题", "原始网址", "读取时间", "行号", "内容"]];
    const sections: string[] = [];
    for (const e of items) {
      const p = e.page!;
      sections.push(
        "## " +
          e.id +
          " " +
          p.title +
          "\n\n<" +
          p.url +
          ">\n\n" +
          p.retrieved +
          "\n\n" +
          p.lines.map((text) => "    " + text).join("\n"),
      );
      p.lines.forEach((line, i) => rows.push([e.id, p.title, p.url, p.retrieved, String(i + 1), line]));
    }
    save("pages.md", sections.join("\n\n"));
    save("lines.tsv", "\ufeff" + rows.map((row) => row.map(cell).join("\t")).join("\r\n"));
    const keys = [...new Set(items.flatMap((e) => e.page!.rows?.flatMap((row) => Object.keys(row)) || []))];
    if (keys.length) {
      const table = [["来源编号", "来源网址", ...keys]];
      for (const e of items)
        for (const row of e.page!.rows || [])
          table.push([e.id, e.url, ...keys.map((k) => (Object.hasOwn(row, k) ? row[k] : ""))]);
      save("records.tsv", "\ufeff" + table.map((row) => row.map(cell).join("\t")).join("\r\n"));
    }
    return (
      "已保存 " +
      items.length +
      " 页，包含 pages.md、sources.json、lines.tsv" +
      (keys.length ? "、records.tsv" : "") +
      "\n" +
      folder
    );
  }
}
