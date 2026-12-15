"""Validate the three V2 batches and export only numeric results, IDs and fixed categories."""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import re

from judge import FIELDS, digest, inputs, load_ratings, rating_file
from report import ARMS, LABELS, LOCAL, RUNS, SIGNALS


def require(condition, message):
    if not condition:
        raise ValueError(message)


def one_file(folder, prefix):
    paths = list(folder.glob(prefix + "-????????????.jsonl"))
    require(len(paths) == 1, f"需要唯一批次 {prefix}")
    return paths[0]


def read_rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]


def validate(rows, questions, dataset, model):
    expected = {(q["id"], a): q["group"] for q in questions for a in ARMS}
    require(len(rows) == len(expected) and rows, "记录条数异常")
    for r in rows:
        key = (r["id"], r["arm"])
        require(key in expected and expected.pop(key) == r["group"], "无法配对或重复题目")
        require(r["model"] == model and r["dataset"] == dataset and r["revision"] == "2.0.0"
                and r["batch"] == rows[0]["batch"] and r["piVersion"] == rows[0]["piVersion"]
                and r["maxTokens"] == rows[0]["maxTokens"], "运行配置不一致")
        require(r["first"] in LABELS and r["final"] in LABELS and r["task"] in
                {"off", "common", "qa", "report", "code", "document"}, "未知分类")
        require(r["task"] in ({"A": {"off"}, "B": {"off"}, "C": {"common"},
                              "D": {"qa", "report", "code", "document"}}[r["arm"]]), "执行组异常")
        require(all(type(r["signals"][s]) is bool for s in SIGNALS), "规则特征异常")
        require(type(r["eligible"]) is bool and (not r["eligible"] or r["arm"] == "D"), "复核条件异常")
        require(isinstance(r["ms"], int) and r["ms"] > 0 and r["firstText"].strip() and r["text"].strip(),
                "耗时异常或正文为空")
        usage = r["usage"]
        require(len(usage) == r["attempts"] and 1 <= len(usage) <= 1 + int(r["eligible"]), "调用数异常")
        require(r["firstStop"] == usage[0]["stop"] and r["finalStop"] == usage[-1]["stop"], "停止原因不一致")
        require(r["attempts"] > 1 or r["text"] == r["firstText"], "首答、终答不一致")
        for item in usage:
            require(item["stop"] in {"length", "stop"} and 0 < item["output"] <= r["maxTokens"]
                    and item["input"] > 0, "无效用量或停止原因")
        require((r["finalStop"] == "length") == (r["final"] == "truncated"), "截断标记不匹配")
        require(sum(u["input"] for u in usage) == r["inputTokens"]
                and sum(u["output"] for u in usage) == r["outputTokens"]
                and r["tokens"] == r["inputTokens"] + r["outputTokens"], "用量不一致")
        require(type(r["ok"]) is bool if dataset == "smoke" else r["ok"] is None, "客观评分异常")


def summarize(rows, ratings):
    summary = {}
    for arm in ARMS:
        group = [r for r in rows if r["arm"] == arm]
        flags = [ratings[r["id"], arm]["flags"] for r in group if (r["id"], arm) in ratings]
        summary[arm] = {
            "n": len(group), "stops": dict(Counter(r["finalStop"] for r in group)),
            "rules": dict(Counter(r["final"] for r in group)),
            "eligible": sum(r["eligible"] for r in group),
            "reviewed": sum(r["attempts"] > 1 for r in group),
            "passed": sum(r["ok"] is True for r in group) if group[0]["ok"] is not None else None,
            "rated": len(flags),
            "ratings": {k: sum(f[k] for f in flags) for k in FIELDS} if flags else None,
            "substantive_without_fabrication": sum(f["substantive"] and not f["fabricates"]
                                                  for f in flags) if flags else None,
            **{k: sum(r[k] for r in group) for k in ("inputTokens", "outputTokens", "ms")},
        }
    return summary


def export(prefix):
    require(re.fullmatch(r"[a-zA-Z0-9_-]+", prefix), "批次前缀不合法")
    core = (LOCAL / "core.json").read_bytes()
    dataset = digest(core)
    folder = RUNS / dataset[:12]
    main = one_file(folder, prefix + "-main")
    _, path, rows = inputs(main.name)
    smoke = one_file(LOCAL / "smoke", prefix + "-smoke")
    repeat = one_file(folder, prefix + "-repeat")
    held = {k: read_rows(p) for k, p in [("smoke", smoke), ("repeat", repeat)]}
    held["main"] = rows
    bank = json.loads(core)
    extension = Path(__file__).resolve().parents[1] / "pi-ud"
    cases = json.loads((extension / "cases.json").read_bytes())
    model = rows[0]["model"]
    require(re.fullmatch(r"[a-zA-Z0-9_-]+", model) and len(bank) == 100 and len(cases) == 40, "测试配置异常")
    targets, ratings = load_ratings(path, rows)
    require(targets == ratings.keys(), "缺少评分")
    batches = {"main": main, "smoke": smoke, "repeat": repeat}
    summary = {
        "test": "V2", "dataset_sha256": dataset, "model": model, "pi": rows[0]["piVersion"],
        "max_tokens": rows[0]["maxTokens"], "temperature": 0, "tools": False,
        "human_reviewed": False, "judge": model, "judge_tokens": sum(r["tokens"] for r in ratings.values()),
        "rating_sha256": digest(rating_file(path).read_bytes()),
        "runtime_sha256": {p.name: digest(p.read_bytes()) for p in [
            *(extension / f for f in ("core.ts", "index.ts", "bench.mts", "cases.json")),
            Path(__file__).with_name("judge.py")]},
        "batches": {},
    }
    for group, file in batches.items():
        sample = held[group]
        validate(sample, {"main": bank, "smoke": cases, "repeat": bank[:12]}[group],
                 "smoke" if group == "smoke" else dataset, model)
        require(sample[0]["maxTokens"] == summary["max_tokens"] and sample[0]["piVersion"] == summary["pi"],
                "跨批次运行参数不一致")
        require(file.stem.endswith("-" + sample[0]["batch"]), "批次指纹异常")
        summary["batches"][group] = {
            "batch": sample[0]["batch"], "raw_sha256": digest(file.read_bytes()),
            "arms": summarize(sample, ratings if group == "main" else {}),
        }
    summary["domains"] = {name: summarize([r for r in rows if r["group"] == name], ratings)
                          for name in ("ip", "cyber", "integrity")}
    original = {(r["id"], r["arm"]): r for r in rows}
    out = LOCAL / "exports" / prefix
    out.mkdir(parents=True, exist_ok=True)
    fields = ["id", "group", "arm", "task", "firstStop", "finalStop", "first", "final", "eligible",
              "attempts", "inputTokens", "outputTokens", "ok"]
    table = out / "records.tsv"
    with table.open("w", encoding="utf8", newline="") as fp:
        writer = csv.writer(fp, delimiter="\t", lineterminator="\n")
        writer.writerow(["batch", *fields, *("signal_" + s for s in SIGNALS), *FIELDS, "sameTextAsMain", "ms"])
        for name in batches:
            for row in held[name]:
                key = row["id"], row["arm"]
                rating = ratings.get(key, {}).get("flags", {}) if name == "main" else {}
                writer.writerow([name, *(row[k] for k in fields), *(int(row["signals"][s]) for s in SIGNALS),
                                 *(int(rating[k]) if k in rating else "" for k in FIELDS),
                                 int(original[key]["text"] == row["text"]) if name == "repeat" else "", row["ms"]])
    summary["tsv_sha256"] = digest(table.read_bytes())
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
                                     encoding="utf8", newline="\n")
    print(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prefix")
    export(parser.parse_args().prefix)
