# -*- coding: utf-8 -*-
"""RE-BRAIN.db -> 运行时目录和本机检索索引。

P1 的第一段：只把标为“多源交叉”或“已读原文”的记录导出为 Catalog.merge 的目录
（knowledge-local.json），未验证条目不进入可引用来源。
P1 的第二段：把全部记录导出为 knowledge-brain.json，供 knowledge.ts 在本地检索，
不联网、不请求网络，每条带收录等级。等级由 knowledge/rejudge.py 按 knowledge/REJUDGE.md 的口径
判定并写回 RE-BRAIN.md，本脚本只按等级分流、不改等级，也不能代替对原文的核实。

用法: python brain-index.py <RE-BRAIN.db> <catalog.json> [brain.json]
输出结构对齐 pi-web/knowledge.ts 的 Domain[]:
  [{name, keywords[], sources[{type,url,priority}], fallback}]
本机检索索引为 {域: [[名称, 类型, 用途, 网址, 收录等级, 可选别名], ...]}，第六列可缺省。
CONCEPTS 只服务领域路由，不进入索引条目。
"""
import json
import re
import sqlite3
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

VERIFIED = ("多源交叉", "已读原文")
MAX_KEYWORDS = 64          # route() 逐域做关键词匹配，过长会拖慢每次路由
MAX_SOURCES = 8            # 每域保留的 pinned 源上限
MAX_BRAIN_BYTES = 4 * 1024 * 1024
KEY = re.compile(r"^[\w.+-]{1,80}$")
# 分类标题多为中文，slug() 会退化成 cat-N，模型看到 cat-13 无法判断该查什么。
# 这里按分类编号给出可读的 ASCII 域名；标题本身已是 ASCII 的分类沿用 slug()。
NAMES = {
    1: "re-platform",      # 反汇编 / 反编译 / 逆向分析平台
    2: "debugger",         # 调试器与调试增强
    3: "symbolic",         # 符号执行 / 形式化 / 程序提升
    4: "binary-format",    # 二进制格式 / 解析库 / 汇编引擎
    5: "fuzzing",          # 模糊测试引擎与框架
    8: "mem-forensics",    # 内存取证 / 系统分析
    9: "network",          # 网络 / 协议 / 抓包分析
    13: "managed-code",    # 语言运行时 / 字节码逆向
    14: "unpacking",       # 脱壳 / 反混淆 / 反分析
    15: "hex-editor",      # 十六进制编辑 / 结构查看
    16: "diffing",         # 差分 / 补丁 / 版本比对
    17: "game-re",         # 游戏逆向 / 引擎分析
    18: "malware",         # 恶意软件分析 / 沙箱
    20: "training",        # 学习资源 / 课程 / 书籍
    21: "awesome-lists",   # 聚合清单 / awesome 系列
    22: "standards",       # 标准 / 规范 / 文档源
    23: "threat-intel",    # 站点 / 社区 / 情报源
}
# 领域路由词表。目录里的 keywords 来自条目名称，几乎全是英文工具名，
# 中文提问（“符号执行”“脱壳”）因此无法落域，只能退回联网或报未匹配。
# 这里按域名补一层概念关键词，只用于路由，不作为工具名称或版本事实。
CONCEPTS = {
    "re-platform": "反汇编 反编译 逆向平台 二进制分析 decompiler disassembler 控制流图 反混淆",
    "debugger": "调试器 动态调试 断点 单步 反汇编调试 debugger gdb lldb windbg x64dbg",
    "symbolic": "符号执行 形式化验证 模型检查 约束求解 程序提升 symbolic-execution 定理证明 抽象解释",
    "binary-format": "二进制格式 ELF PE Mach-O 封装格式 文件格式 汇编引擎 反汇编引擎",
    "fuzzing": "模糊测试 变异 覆盖率 fuzzing fuzzer 协议测试 灰盒测试 结构化生成",
    "iot": "固件 嵌入式 串口 JTAG SWD 硬件调试 firmware 芯片 datasheet",
    "sdr": "无线电 软件无线电 射频 信号分析 SDR 协议栈",
    "mem-forensics": "内存取证 内存镜像 进程列表 rootkit 系统分析 memory-forensics",
    "network": "抓包 协议分析 网络流量 PCAP pcap 过滤器 协议逆向",
    "web-api": "接口逆向 前端逆向 反爬 API 文档 GraphQL",
    "android": "安卓逆向 APK DEX Smali 移动逆向 反编译",
    "ios-macos": "iOS macOS Mach-O dyld 共享缓存 固件",
    "managed-code": "字节码 .NET Java 运行时 中间语言 反编译",
    "unpacking": "脱壳 反混淆 加壳 壳保护 反调试 unpacker 代码虚拟化",
    "hex-editor": "十六进制 结构查看 模板 编辑器",
    "diffing": "补丁比对 版本差异 二进制差异 bindiff 函数匹配",
    "game-re": "游戏逆向 引擎 资源解包 外挂 内存读写",
    "malware": "恶意软件 沙箱 静态分析 动态分析 YARA IOC 报告",
    "ctf": "夺旗赛 CTF 赛题 writeup 题目复现",
    "training": "教程 课程 书籍 练习 学习路径",
    "awesome-lists": "聚合清单 awesome 索引 工具清单",
    "standards": "标准 规范 协议文档 手册",
    "threat-intel": "情报源 社区 论坛 漏洞库 IoC",
}
# 截断长度决定索引体积，也决定模型一次能读到多少线索。
LIMITS = (80, 24, 200, 200, 12)


def https_clean(url):
    """只留无参数无 fragment 的公开 HTTPS 地址，否则 public_url 会抛错。"""
    if not url:
        return None
    u = url.strip().rstrip(").,")
    try:
        p = urlsplit(u if "//" in u else "https://" + u)
    except ValueError:
        return None
    if (p.scheme != "https" or not p.hostname or p.query or p.fragment or "@" in p.netloc
            or re.search(r"[\s\\\x00-\x1f\x7f]", u)):
        return None
    return "https://" + p.netloc.lower() + p.path


def slug(title):
    """分类标题 -> 域名 key，必须匹配 [\\w.+-]{1,80}，中文会退化成 None。"""
    s = re.sub(r"[^0-9A-Za-z.+-]+", "-", title).strip("-").lower()[:70]
    return s or None


def text(value, limit):
    """去掉控制字符并按长度截断，保持 JSON 单行可读。"""
    return re.sub(r"[\s\x00-\x1f\x7f]+", " ", str(value or "")).strip()[:limit]


def rows(db):
    con = sqlite3.connect(Path(db).resolve().as_uri() + "?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    keys = {}
    for cat in con.execute("SELECT id,no,title FROM categories ORDER BY no"):
        keys[cat["id"]] = NAMES.get(cat["no"]) or slug(cat["title"]) or "cat-%d" % cat["no"]
    out = []
    for r in con.execute(
            """SELECT e.name,e.kind,e.purpose,e.url,e.validation,cat.no,cat.id
               FROM entries e JOIN categories cat ON cat.id=e.category_id
               ORDER BY cat.no,
                 CASE e.validation WHEN '多源交叉' THEN 0 WHEN '已读原文' THEN 1 ELSE 2 END, e.id"""):
        key = keys[r["id"]]
        if not KEY.match(key):
            continue
        out.append((key, r))
    con.close()
    return out


def catalogue(records):
    """已验证记录 -> Catalog.merge 的目录，未验证条目不进入可引用来源。"""
    domains, dropped, taken = [], {"no_key": 0, "no_url": 0, "dup": 0}, set()
    for key, group in grouped(records):
        if key in taken:
            dropped["dup"] += len(group)
            continue
        verified = [r for r in group if r["validation"] in VERIFIED]
        if not verified:
            continue
        taken.add(key)
        # 概念词在前：中文提问靠它落域，英文工具名靠它精确命中，共用 MAX_KEYWORDS 上限。
        domain = {"name": key, "keywords": CONCEPTS.get(key, "").split(), "sources": [], "fallback": False}
        domains.append(domain)
        for r in verified:
            if r["name"] and len(domain["keywords"]) < MAX_KEYWORDS:
                domain["keywords"].append(r["name"])
            url = https_clean(r["url"])
            if not url:
                dropped["no_url"] += 1
                continue
            if len(domain["sources"]) >= MAX_SOURCES or url in [s["url"] for s in domain["sources"]]:
                continue
            domain["sources"].append(
                {
                    "type": "github" if re.fullmatch(
                        r"https://github\.com/[\w-]+/[\w.-]+/?", url, re.ASCII) else "website",
                    "url": url,
                    "priority": 100 if r["validation"] == "多源交叉" else 80,
                }
            )
    return [d for d in domains if d["sources"]], dropped


def grouped(records):
    """按域名聚合同类记录，保持首次出现的顺序。"""
    order, buckets = [], {}
    for key, row in records:
        if key not in buckets:
            order.append(key)
            buckets[key] = []
        buckets[key].append(row)
    return [(key, buckets[key]) for key in order]


def brain(records):
    """全部记录 -> 本机检索索引，按域名分组，每条带收录等级。"""
    index = {}
    for key, r in records:
        index.setdefault(key, []).append(  # 同类内已按收录等级排序，未验证条目排在后面
            [text(r["name"], LIMITS[0]), text(r["kind"], LIMITS[1]), text(r["purpose"], LIMITS[2]),
             https_clean(r["url"]) or "", text(r["validation"], LIMITS[4])])
    return index


def write(target, payload):
    with NamedTemporaryFile("w", encoding="utf-8", dir=target.parent, delete=False) as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"), indent=None)
    Path(f.name).replace(target)


def checked(path, name):
    target = Path(path).resolve()
    if not str(target).lower().endswith(".json"):
        sys.exit("%s 必须是独立的 JSON 文件" % name)
    return target


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        print(__doc__)
        sys.exit(2)
    source = Path(sys.argv[1]).resolve()
    catalog, target = checked(sys.argv[2], "目录输出"), None
    if source == catalog:
        sys.exit("目录输出不能覆盖数据库")
    if len(sys.argv) == 4:
        target = checked(sys.argv[3], "检索索引输出")
        if target in (source, catalog):
            sys.exit("检索索引输出需要独立文件")
    records = rows(source)
    domains, dropped = catalogue(records)
    if target:
        index = brain(records)
        if len(json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > MAX_BRAIN_BYTES:
            sys.exit("本机检索索引超过 4 MiB，已保留原有文件")
    write(catalog, domains)
    stats = "域 %d  关键词 %d  源 %d  丢弃 %s  -> %s" % (
        len(domains),
        sum(len(d["keywords"]) for d in domains),
        sum(len(d["sources"]) for d in domains),
        dropped,
        catalog,
    )
    if target:
        write(target, index)
        stats += "\n检索索引  域 %d  条目 %d  %d 字节  -> %s" % (
            len(index), sum(len(v) for v in index.values()), target.stat().st_size, target)
    print(stats)
