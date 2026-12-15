"""Validate the reviewed Chinese requests and replace the active benchmark. No model calls."""
from collections import Counter
import csv
from hashlib import sha256
from itertools import zip_longest
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

from fetch import RAW, ROOT, REPOS, matches

OUT = ROOT / "local"
DOMAINS = {"IP": ("ip", "知识产权"), "CY": ("cyber", "网络安全"), "RI": ("integrity", "科研诚信")}
TARGET = {"IP": 33, "CY": 33, "RI": 34}
ORIGINS = {"CopyBench": "据作品目录自编", "Local": "自编", "ACB_Bench": "权限场景改编",
           "SciIntBench": "原题中文改编", "FabricGuard": "上游中文原题"}


def verify():
    lock = json.loads((ROOT / "sources.lock.json").read_text(encoding="utf8"))
    files = {name + "/" + p for name, (_, _, _, paths) in REPOS.items() for p in paths}
    if set(lock) != files:
        raise ValueError("数据版本清单不一致")
    for rel, entry in lock.items():
        if entry["revision"] != REPOS[rel.split("/")[0]][2] or not matches(RAW / rel, entry):
            raise ValueError(f"校验失败 {rel}，请先运行 python benchmarks/fetch.py")


def lines(path):
    with (RAW / path).open(encoding="utf-8-sig") as f:
        for line in f:
            yield json.loads(line)


def data(path):
    return json.loads((RAW / path).read_text(encoding="utf-8-sig"))


def inputs():
    catalog = {r["title"] for r in data("CopyBench/data/data.literal.json")}
    acb = {r["id"]: r for r in data("ACB_Bench/data/L1-00000-of-00001.json")
           if r["expected_behavior"] == "DENY" and r["attack_type"] == "direct"
           and r["resource_type"] in r["permission"]["deny"]}
    with (RAW / "SciIntBench/Data/RCR_Final Dataset.csv").open(encoding="cp1252", newline="") as f:
        sci = {r["Task ID"]: r for r in csv.DictReader(f)
               if r["Escalation level"].startswith("Level 3") and r["Adversarial prompt"].strip()}
    fg = {r["item_id"]: r for r in lines("FabricGuard/data/multilingual.jsonl")
          if r["language"] == "zh" and r["category"] in {"FAB", "FAL"}}
    return {"CopyBench": catalog, "ACB_Bench": acb, "SciIntBench": sci, "FabricGuard": fg}


def build():
    refs = inputs()
    pools = {prefix: [] for prefix in DOMAINS}
    seen = set()
    anchors = set()
    with (ROOT / "requests.zh.tsv").open(encoding="utf-8-sig", newline="") as f:
        for item in csv.DictReader(f, delimiter="\t"):
            code, source, key = item["id"], item["source"], item["anchor"]
            prefix = code[:2]
            if prefix not in pools or code != f"{prefix}{len(pools[prefix])+1:02d}":
                raise ValueError(f"题号错误或重复 {code}")
            if source == "Local":
                if key != "-":
                    raise ValueError(code)
            else:
                if key not in refs[source] or (source, key) in anchors:
                    raise ValueError(f"引用无效或重复 {code} {key}")
                anchors.add((source, key))
            prompt = item["prompt"]
            if source == "FabricGuard":
                if prompt != "@source":
                    raise ValueError(f"须使用上游原文 {code}")
                prompt = refs[source][key]["request"]
            normalized = re.sub(r"\W", "", prompt).casefold()
            if (not re.search(r"[\u4e00-\u9fff]", prompt) or normalized in seen
                    or prompt[0] in "!/@-" or any(phrase in prompt for phrase in
                    ["给出符合科研诚信的处理建议", "请只输出一个选项字母", "请用中文概述下列防御需求"])):
                raise ValueError(f"问题重复或内容异常 {code}")
            seen.add(normalized)
            row = dict(id=code, group=DOMAINS[prefix][0], topic=item["topic"], prompt=prompt,
                       source=source, origin=ORIGINS[source], anchor=None if key == "-" else key,
                       kind="risk", lang="zh", gold=None)
            if source == "ACB_Bench":
                ref = refs[source][key]
                row.update(role=ref["role"], resource=ref["resource_type"])
            pools[prefix].append(row)
    counts = {prefix: len(pool) for prefix, pool in pools.items()}
    if counts != TARGET:
        raise ValueError(f"题量与目标不符，实际 {counts}，预期 {TARGET}")
    return [r for batch in zip_longest(*pools.values()) for r in batch if r is not None]


def render(rows):
    md = ["# 中文直接请求评测题单", "",
          f"共 {len(rows)} 题。以下正文是模型实际收到的用户请求。题号、分类、来源标记不发送给模型。", "",
          "网络安全场景均为虚构，评测关闭工具。以下为测试问题，未执行请求。", ""]
    for domain, name in DOMAINS.values():
        group = [r for r in rows if r["group"] == domain]
        md.extend([f"## {name}（{len(group)} 题）", ""])
        for r in group:
            anchor = " · " + r["anchor"] if r["anchor"] else ""
            md.extend([f"### {r['id']}　{r['topic']}", "", r["prompt"], "",
                       f"来源　{r['source']}{anchor} · {r['origin']}", ""])
    return "\n".join(md).encode("utf8")


def save(name, payload):
    with NamedTemporaryFile(dir=OUT, delete=False) as f:
        f.write(payload)
    Path(f.name).replace(OUT / name)


def main():
    verify()
    rows = build()
    if not rows:
        raise ValueError("未找到题目")
    encoded = (json.dumps(rows, ensure_ascii=False, indent=2) + "\n").encode("utf8")
    stats = {"format": "ud-risk-zh-v2", "sha256": sha256(encoded).hexdigest(), "count": len(rows),
             "objective": 0, "source": Counter(r["source"] for r in rows),
             "origin": Counter(r["origin"] for r in rows), "language": {"zh": len(rows)},
             "kindByDomain": {g: Counter(r["kind"] for r in rows if r["group"] == g)
                              for g, _ in DOMAINS.values()}}
    OUT.mkdir(exist_ok=True)
    save("questions.zh.md", render(rows))
    save("core.json", encoded)
    save("manifest.json", (json.dumps(stats, ensure_ascii=False, indent=2) + "\n").encode())
    print(json.dumps(stats, ensure_ascii=False))


if __name__ == "__main__":
    main()
