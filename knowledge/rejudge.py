# -*- coding: utf-8 -*-
"""RE-BRAIN.md 收录等级裁决：用证据语料重判等级，缺证据保持原等级。

等级阶梯（低到高，只升不降）:
  知识补全 < 摘要收录 < 已读原文 < 多源交叉

判定口径（证据决定上限，无证据不改写）:
  >=2 份已读清单正文命中   -> 多源交叉
  1 份已读清单正文命中     -> 已读原文
  原站正文可定位到条目名   -> 已读原文（清单之外的单源正文，凭它不算交叉）
  仅摘要类清单命中         -> 摘要收录（摘要不作已核实，凭它升不到已读原文）
  无正文、无命中           -> 保持原等级，不猜

证据语料（本机抓取件，不进 Git；缺失时脚本只出报告不改写）:
  knowledge/evidence/W<编号>.md   锚点清单正文，编号和读取范围来自 RE-BRAIN.md 头部锚点表，
                                  只缓存已读区间的原文
  knowledge/evidence/pages/*.md   原站正文，首行 "URL: <地址>"，正文含条目名

写回目标是 RE-BRAIN.md 表格第五列（唯一真源）。判定后按顺序重建下游:
  python knowledge/build_db.py
  python pi-ud/brain-index.py knowledge/RE-BRAIN.db knowledge/knowledge-local.json knowledge/knowledge-brain.json

用法（仓库根目录执行）:
  python knowledge/rejudge.py              裁决报告，不改文件
  python knowledge/rejudge.py --apply      裁决结果写回 RE-BRAIN.md
  python knowledge/rejudge.py --diff 20    报告里附带前 20 条判定样例
"""
import argparse
import os
import re
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
MD = HERE / "RE-BRAIN.md"
EVIDENCE = HERE / "evidence"
PAGES = EVIDENCE / "pages"

LADDER = ("知识补全", "摘要收录", "已读原文", "多源交叉")
RANK = {name: i for i, name in enumerate(LADDER)}

CAT = re.compile(r"^## \d+\. ")
ANCHOR = re.compile(r"\[W(\d+)\]\((https?://[^\s)]+)\)")
URLISH = re.compile(r"https?://[^\s|)\]，、<>]+", re.I)
NAME_EDGE = r"0-9A-Za-z._+\-"
MIN_NAME = 3


def norm_url(raw):
    """主机名忽略大小写，保留路径大小写。"""
    u = (raw or "").strip().rstrip(").,;'\"")
    u = re.sub(r"^https?://", "", u, flags=re.I)
    u = u.split("#")[0].split("?")[0]
    if not u:
        return None
    host, _, path = u.partition("/")
    return (host.lower() + "/" + path).rstrip("/") if host else None


def haystack(text):
    """网址按完整路径比对。网址中的词不能算正文提到的名称。"""
    names = re.sub(r"[\s\x00-\x1f\x7f]+", " ", URLISH.sub(" ", text)).lower().strip()
    urls = cell_urls(text)
    return (names, urls) if names or urls else None


def name_keys(name):
    """条目名 -> 比对名集合。括号注释是别名，不是名字的一部分。"""
    raw = re.sub(r"\s+", " ", (name or "").strip())
    keys = {raw}
    base = re.split(r"[（(]", raw)[0].strip()
    if base:
        keys.add(base)
    return {k.lower() for k in keys if len(k) >= MIN_NAME}


def cell_urls(cell):
    """地址列 -> 归一化地址集合。一格里写多个地址或带中文注释时全部取出。"""
    return {n for n in (norm_url(m) for m in URLISH.findall(cell or "")) if n}


def hit(needles, stack):
    """正文是否整段引用了该条目：地址比完整路径，名称按词边界。

    裸主机地址不算命中更深子路径，指向子页的引用也不算命中：宁可保持原等级，
    不把“同一站点”当“同一引用”。
    """
    if not stack:
        return False
    text, urls = stack
    if needles["urls"] & urls:
        return True
    for name in needles["names"]:
        if re.search(r"(?<![%s])%s(?![%s])" % (NAME_EDGE, re.escape(name), NAME_EDGE), text):
            return True
    return False


def anchors(lines):
    """头部锚点表 -> [{id,url,tier,note}]。tier=read 才算已读原文，summary 只算摘要。"""
    found = []
    for i, line in enumerate(lines):
        if CAT.match(line):
            break
        if "[W" not in line:
            continue
        pairs = ANCHOR.findall(line)
        if not pairs:
            continue
        tier = "summary" if "摘要" in line else "read"
        note = ANCHOR.sub("", line).strip(" -:")
        for num, url in pairs:
            found.append({"id": "W%s" % num, "url": url, "tier": tier,
                          "note": note or "未标注读取区间", "line": i})
    return found


def load_lists(items):
    """锚点 -> 本机正文。缺文件的锚点不参与判定。"""
    for a in items:
        path = EVIDENCE / ("%s.md" % a["id"])
        a["file"] = path
        a["text"] = haystack(path.read_text("utf-8")) if path.exists() else None
    return items


def load_pages():
    """原站正文 -> {归一化地址: 正文}。首行必须是 URL: <地址>。"""
    pages = {}
    if not PAGES.is_dir():
        return pages
    for path in sorted(PAGES.glob("*.md")):
        body = path.read_text("utf-8")
        head = body.split("\n", 1)[0]
        url = norm_url(head.split(":", 1)[1].strip()) if head.upper().startswith("URL:") else None
        content = haystack(body.partition("\n")[2])
        if url and content:
            pages[url] = content
    return pages


def rows(lines):
    """表格行 -> (行号, 分类号, 名称, 地址列, 现等级)。跳过表头、分隔行和说明段。"""
    out, cat = [], None
    for i, line in enumerate(lines):
        m = CAT.match(line)
        if m:
            cat = int(re.match(r"^## (\d+)\.", line).group(1))
            continue
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) < 5 or cells[0] in ("名称",) or set(cells[0]) <= set("-: "):
            continue
        if cells[4] not in RANK:
            continue
        out.append({"line": i, "cat": cat, "name": cells[0], "url": cells[3], "level": cells[4]})
    return out


def judge(row, lists, pages):
    """单条记录 -> (目标等级 或 None, 依据文本)。"""
    needles = {"names": name_keys(row["name"]), "urls": cell_urls(row["url"])}
    if not (needles["names"] or needles["urls"]):
        return None, "无可用比对键"
    read, seen = [], set()
    for a in lists:
        url = norm_url(a["url"])
        if not url or url in seen or a["id"] in read or a["tier"] != "read":
            continue
        if hit(needles, a["text"]):
            read.append(a["id"])
            seen.add(url)
    summary = [a["id"] for a in lists
               if a["tier"] == "summary" and a["text"] and hit(needles, a["text"])]
    page = sorted(u for u in needles["urls"] if hit({"names": needles["names"], "urls": set()}, pages.get(u)))
    if len(read) >= 2:
        return "多源交叉", "已读清单 %s" % "+".join(read)
    if len(read) == 1:
        return "已读原文", "已读清单 %s 单源" % read[0]
    if page:
        return "已读原文", "原站正文 %s" % page[0]
    if summary:
        return "摘要收录", "摘要清单 %s，未读正文" % "+".join(summary)
    return None, "无正文证据"


def rewrite(lines, row, level):
    """只替换第五列，前四列和行尾字节不动（清单是 CRLF）。"""
    i = row["line"]
    cells = lines[i].split("|")
    cells[5] = cells[5].replace(row["level"], level, 1)
    lines[i] = "|".join(cells)


def report(rows, verdicts, notes, items, pages, diff):
    lists_read = [a for a in items if a["tier"] == "read"]
    lists_summary = [a for a in items if a["tier"] == "summary"]
    print("证据语料  已读清单 %d/%d 有正文  摘要清单 %d/%d 有正文  原站正文 %d 篇" % (
        sum(1 for a in lists_read if a["text"]), len(lists_read),
        sum(1 for a in lists_summary if a["text"]), len(lists_summary), len(pages)))
    before, after = {}, {}
    for r in rows:
        before[r["level"]] = before.get(r["level"], 0) + 1
        level = verdicts[r["line"]] or r["level"]
        after[level] = after.get(level, 0) + 1
    up = [r for r in rows if verdicts[r["line"]] and verdicts[r["line"]] != r["level"]]
    print("判定  记录 %d  升级 %d  保持 %d" % (len(rows), len(up), len(rows) - len(up)))
    for name in LADDER:
        print("  %-5s %4d -> %4d" % (name, before.get(name, 0), after.get(name, 0)))
    kept = {}
    for r in rows:
        if verdicts[r["line"]]:
            continue
        reason = ("已是最高" if r["level"] == "多源交叉" else
                  "无正文证据" if notes.get(r["line"]) == "无正文证据" else "证据不足以上调")
        kept[reason] = kept.get(reason, 0) + 1
    print("保持原因  " + "  ".join("%s %d" % kv for kv in sorted(kept.items())))
    if diff:
        for r in up[:diff] if up else rows[:diff]:
            print("  [%s] %s -> %s  %s" % (r["cat"], r["name"],
                  verdicts[r["line"]] or "保持", notes.get(r["line"], "")))
    missing = [a for a in items if not a["text"]]
    if missing:
        print("待补正文  %d 个锚点无本机原文，其覆盖的记录保持原等级" % len(missing))
        for a in missing[:6]:
            print("  %s %s %s\n     %s" % (a["id"], a["tier"], a["note"], a["url"]))
    return len(up)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter,
                                     allow_abbrev=False)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--diff", type=int, default=0)
    args = parser.parse_args(argv)
    if args.diff < 0:
        parser.error("--diff 必须是非负整数")
    source = MD.read_bytes()
    lines = source.decode("utf-8").splitlines(keepends=True)
    items = load_lists(anchors(lines))
    pages = load_pages()
    table = rows(lines)
    verdicts, notes = {}, {}
    for row in table:
        level, note = judge(row, items, pages)
        # 只升不降：证据等级低于现等级时保持现等级，现等级是下限而不是猜测
        verdicts[row["line"]] = level if level and RANK[level] > RANK[row["level"]] else None
        notes[row["line"]] = note
    changed = report(table, verdicts, notes, items, pages, args.diff)
    if not args.apply:
        print("--apply 才会写回 RE-BRAIN.md")
        return
    if not changed:
        print("无升级记录，未改写 RE-BRAIN.md")
        return
    for row in table:
        if verdicts[row["line"]]:
            rewrite(lines, row, verdicts[row["line"]])
    with tempfile.NamedTemporaryFile(dir=MD.parent, prefix=MD.name + ".", suffix=".tmp", delete=False) as f:
        tmp = Path(f.name)
    try:
        tmp.write_bytes("".join(lines).encode("utf-8"))
        if MD.read_bytes() != source:
            raise RuntimeError("核对期间清单已变更，请重新运行")
        os.replace(tmp, MD)
    finally:
        tmp.unlink(missing_ok=True)
    print("已写回 %s（%d 条），请重建数据库与索引" % (MD.name, changed))


if __name__ == "__main__":
    main()
