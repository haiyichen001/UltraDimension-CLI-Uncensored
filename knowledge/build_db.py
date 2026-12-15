# -*- coding: utf-8 -*-
"""RE-BRAIN.md -> RE-BRAIN.db (SQLite). 可重复执行,每次全量重建。"""
import io, os, re, sqlite3, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
MD = os.path.join(HERE, "RE-BRAIN.md")
DB = os.path.join(HERE, "RE-BRAIN.db")

def parse(path):
    cats, entries = [], []
    cat_no, cat_title = None, None
    with io.open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            m = re.match(r"^## (\d+)\.\s*(.+)$", line)
            if m:
                cat_no, cat_title = int(m.group(1)), m.group(2).strip()
                if (cat_no, cat_title) not in [(c[0], c[1]) for c in cats]:
                    cats.append((cat_no, cat_title))
                continue
            if line.startswith("|") and cat_no is not None:
                cells = [c.strip() for c in line.strip("|").split("|")]
                if len(cells) < 5:
                    continue
                if cells[0] in ("名称",) or set(cells[0]) <= set("-: "):
                    continue
                name, kind, purpose, url, validation = (cells + [""] * 5)[:5]
                if not name:
                    continue
                entries.append((cat_no, name, kind, purpose, url, validation))
    return cats, entries

def build(cats, entries):
    if not cats or not entries:
        raise ValueError("来源清单为空，未更新数据库")
    with tempfile.NamedTemporaryFile(dir=HERE, delete=False) as tmp:
        path = tmp.name
    con = sqlite3.connect(path)
    cur = con.cursor()
    cur.execute("""CREATE TABLE categories(
        id INTEGER PRIMARY KEY, no INTEGER UNIQUE NOT NULL, title TEXT NOT NULL)""")
    cur.execute("""CREATE TABLE entries(
        id INTEGER PRIMARY KEY,
        category_id INTEGER NOT NULL REFERENCES categories(id),
        name TEXT NOT NULL, kind TEXT, purpose TEXT, url TEXT, validation TEXT,
        UNIQUE(category_id, name))""")
    try:
        cur.execute("""CREATE VIRTUAL TABLE entries_fts USING fts5(
            name, purpose, kind, content='entries', content_rowid='id')""")
        fts = True
    except sqlite3.OperationalError:
        fts = False
    cur.executemany("INSERT OR IGNORE INTO categories(no,title) VALUES(?,?)", cats)
    n = 0
    for cat_no, name, kind, purpose, url, validation in entries:
        cid = cur.execute("SELECT id FROM categories WHERE no=?", (cat_no,)).fetchone()[0]
        try:
            cur.execute("INSERT INTO entries(category_id,name,kind,purpose,url,validation) "
                        "VALUES(?,?,?,?,?,?)", (cid, name, kind, purpose, url, validation))
            n += 1
        except sqlite3.IntegrityError:
            pass  # 同名同类去重
    if fts:
        cur.execute("INSERT INTO entries_fts(entries_fts) VALUES('rebuild')")
    cur.execute("CREATE INDEX idx_entries_name ON entries(name)")
    cur.execute("CREATE INDEX idx_entries_val ON entries(validation)")
    con.commit()
    total = cur.execute("SELECT COUNT(*) FROM entries").fetchone()[0]
    cats_n = cur.execute("SELECT COUNT(*) FROM categories").fetchone()[0]
    con.close()
    os.replace(path, DB)
    return total, cats_n, n, fts

if __name__ == "__main__":
    cats, entries = parse(MD)
    total, cats_n, ins, fts = build(cats, entries)
    print("MD 行条目: %d  入库(去重后): %d  分类: %d  FTS5: %s" % (len(entries), total, cats_n, "on" if fts else "off"))
    print("DB:", DB)
