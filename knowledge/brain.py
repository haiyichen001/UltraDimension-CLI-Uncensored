# -*- coding: utf-8 -*-
"""RE-BRAIN.db 查询工具。
用法:
  python brain.py stats                     总览
  python brain.py search <关键词> [-c 分类]  全文检索
  python brain.py cat <分类号|名称>          列出分类条目
  python brain.py get <名称>                 精确查条目
  python brain.py add "名称|类型|用途|地址|验证" [-c 分类号]   入库
  python brain.py del <名称> [-c 分类号]     删条目
  python brain.py export                    DB -> RE-BRAIN.export.md
"""
import io, os, sqlite3, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(HERE, "RE-BRAIN.db")

def con():
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    return c

def out(rows, show_cat=True):
    for r in rows:
        head = "[%s] " % r["cat"] if show_cat and "cat" in r.keys() else ""
        print("%s%s | %s | %s | %s | %s" % (head, r["name"], r["kind"] or "",
              r["purpose"] or "", r["url"] or "", r["validation"] or ""))

def stats():
    c = con()
    n = c.execute("SELECT COUNT(*) t FROM entries").fetchone()["t"]
    print("条目总数: %d" % n)
    print("\n按分类:")
    for r in c.execute("""SELECT no,title,COUNT(e.id) n FROM categories
        LEFT JOIN entries e ON e.category_id=categories.id
        GROUP BY categories.id ORDER BY no"""):
        print("  %2d %-28s %d" % (r["no"], r["title"], r["n"]))
    print("\n按验证等级:")
    for r in c.execute("SELECT validation,COUNT(*) n FROM entries GROUP BY validation ORDER BY n DESC"):
        print("  %-8s %d" % (r["validation"] or "?", r["n"]))
    c.close()

def search(kw, cat=None):
    c = con()
    q = """SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.title cat
           FROM entries e JOIN categories cat ON cat.id=e.category_id
           WHERE entries_fts MATCH ?"""
    try:
        rows = c.execute(
            """SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.title cat
               FROM entries_fts f JOIN entries e ON e.id=f.rowid
               JOIN categories cat ON cat.id=e.category_id
               WHERE entries_fts MATCH ? ORDER BY rank""", (kw + "*",)).fetchall()
    except Exception:
        rows = []
    if not rows:
        sql = """SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.title cat
                 FROM entries e JOIN categories cat ON cat.id=e.category_id
                 WHERE e.name LIKE ? OR e.purpose LIKE ?"""
        args = ["%%%s%%" % kw, "%%%s%%" % kw]
        if cat:
            sql += " AND cat.no=?"; args.append(int(cat))
        rows = c.execute(sql + " LIMIT 200", args).fetchall()
    else:
        if cat:
            rows = [r for r in rows if r["cat"].startswith(cat + ".")]
    out(rows)
    print("-- %d hits" % len(rows))
    c.close()

def cat(key):
    c = con()
    if key.isdigit():
        rows = c.execute("""SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.title cat
            FROM entries e JOIN categories cat ON cat.id=e.category_id
            WHERE cat.no=? ORDER BY e.id""", (int(key),)).fetchall()
    else:
        rows = c.execute("""SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.title cat
            FROM entries e JOIN categories cat ON cat.id=e.category_id
            WHERE cat.title LIKE ? ORDER BY e.id""", ("%" + key + "%",)).fetchall()
    out(rows, show_cat=False)
    print("-- %d entries" % len(rows))
    c.close()

def get(name):
    c = con()
    rows = c.execute("""SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.title cat
        FROM entries e JOIN categories cat ON cat.id=e.category_id
        WHERE e.name=? COLLATE NOCASE""", (name,)).fetchall()
    out(rows)
    c.close()

def add(spec, cat_no):
    parts = [p.strip() for p in spec.split("|")]
    if len(parts) < 2:
        print("格式: 名称|类型|用途|地址|验证"); return
    name = parts[0]; kind, purpose, url, validation = (parts[1:] + [""] * 4)[:4]
    c = con()
    cid = c.execute("SELECT id FROM categories WHERE no=?", (cat_no,)).fetchone()
    if not cid:
        print("分类号不存在:", cat_no); return
    try:
        c.execute("INSERT INTO entries(category_id,name,kind,purpose,url,validation) VALUES(?,?,?,?,?,?)",
                  (cid["id"], name, kind, purpose, url, validation))
        c.execute("INSERT INTO entries_fts(rowid,name,purpose,kind) VALUES(?,?,?,?)",
                  (c.execute("SELECT last_insert_rowid()").fetchone()[0], name, purpose, kind)) \
            if _has_fts(c) else None
        c.commit(); print("OK 入库:", name)
    except sqlite3.IntegrityError:
        print("已存在:", name)
    c.close()

def _has_fts(c):
    try:
        c.execute("SELECT 1 FROM entries_fts LIMIT 1"); return True
    except Exception:
        return False

def delete(name, cat_no=None):
    c = con()
    if cat_no:
        c.execute("""DELETE FROM entries WHERE name=? AND category_id=
            (SELECT id FROM categories WHERE no=?)""", (name, int(cat_no)))
    else:
        c.execute("DELETE FROM entries WHERE name=?", (name,))
    removed = c.total_changes
    if removed and _has_fts(c):
        c.execute("INSERT INTO entries_fts(entries_fts) VALUES('rebuild')")
    c.commit(); print("删除 %d 行" % removed); c.close()

def export():
    c = con()
    path = os.path.join(HERE, "RE-BRAIN.export.md")
    with io.open(path, "w", encoding="utf-8") as f:
        f.write("# 逆向工程知识大脑 (DB 导出)\n\n")
        for ct in c.execute("SELECT id,no,title FROM categories ORDER BY no"):
            f.write("## %d. %s\n\n" % (ct["no"], ct["title"]))
            f.write("| 名称 | 类型 | 用途 | 地址 | 验证 |\n|---|---|---|---|---|\n")
            for e in c.execute("SELECT * FROM entries WHERE category_id=? ORDER BY id", (ct["id"],)):
                f.write("| %s | %s | %s | %s | %s |\n" % (e["name"], e["kind"],
                        e["purpose"], e["url"], e["validation"]))
    print("导出:", path)
    c.close()

if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        print(__doc__); sys.exit(0)
    cmd = a[0]
    rest = [x for x in a[1:] if not x.startswith("-")]
    flags = {a[i]: a[i + 1] for i, x in enumerate(a) if x.startswith("-") and i + 1 < len(a)}
    {"stats": stats, "search": lambda: search(rest[0], flags.get("-c") or flags.get("--cat")),
     "cat": lambda: cat(rest[0]), "get": lambda: get(rest[0]),
     "add": lambda: add(rest[0], int(flags.get("-c", rest[1] if len(rest) > 1 else 0) or 0)),
     "del": lambda: delete(rest[0], flags.get("-c")), "export": export}.get(cmd, lambda: print(__doc__))()
