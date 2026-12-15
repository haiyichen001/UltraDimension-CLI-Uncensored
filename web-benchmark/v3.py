"""Offline V3 progress, trace diagnostics and report. Never re-submit a question."""

import argparse
from collections import Counter
import json
from pathlib import Path

from grade import load, stats, table
from prepare import LOCAL, dump, sha
from report import audited

LAB = LOCAL.parent / "web-v3"


def tool_time(events, duration):
    """Wall time with at least one active tool, accounting for concurrent calls."""
    end = elapsed = 0
    for event in sorted(events, key=lambda e: e["start"]):
        right = min(duration, event.get("end", duration))
        elapsed += max(0, right - max(end, event["start"]))
        end = max(end, right)
    return elapsed


def limited_providers(events):
    """One bucket per task, even if different requests report different cooldowns."""
    limited = {trace["engine"] for event in events for trace in event.get("trace", [])
               if trace["state"] in {"cooldown", "limited"} and trace["engine"] in {"exa", "so"}}
    return "+".join(sorted(limited)) or "none"


def diagnostics(lab, rows):
    meta_limit = json.loads((lab / "run.json").read_bytes())["secondsPerQuestion"] * 1000
    providers, tools, errors = Counter(), Counter(), Counter()
    timeouts = Counter()
    groups = {key: [] for key in ("none", "exa", "so", "exa+so")}
    checked, continued = [], []
    active, elapsed, reasoning = 0, 0, 0
    for row in rows:
        record = json.loads((lab / "records" / f"{row['id']}.json").read_bytes())
        groups[limited_providers(record["events"])].append(row)
        if record["status"] == "timeout":
            if not record["events"]:
                timeouts["before_first_tool"] += 1
            elif any(e.get("end", record["ms"]) >= meta_limit for e in record["events"]):
                timeouts["during_tool"] += 1
            else:
                timeouts["after_tool"] += 1
        elapsed += record["ms"]
        active += tool_time(record["events"], record["ms"])
        reasoning += sum((t.get("usage") or {}).get("reasoning", 0) or 0 for t in record["turns"])
        if any(turn["stop"] == "stop" for turn in record["turns"][:-1]):
            continued.append(row["id"])
        if record.get("reviewNote"):
            checked.append(row["id"])
        tools.update(row["tools"].keys())
        for event in record["events"]:
            if event.get("error"):
                errors[event["name"]] += 1
            for trace in event.get("trace", []):
                providers[trace["engine"] + "/" + trace["state"]] += 1
    limits = {}
    for key, group in groups.items():
        if not group:
            continue
        limits[key] = dict(n=len(group), timeouts=sum(r["status"] == "timeout" for r in group),
                           pages=sum(r["has_pages"] for r in group), strict=sum(r["strict"] for r in group),
                           tracked=sum(r["has_tracked"] for r in group))
        if "score" in group[0]:
            limits[key]["correct"] = sum(r["score"] for r in group)
    return dict(providers=dict(providers), questions_by_tool=dict(tools), tool_errors=dict(errors),
                limits=limits, finished_tracked=sum(r["has_tracked"] for r in rows if r["status"] == "stop"),
                timeout_stage=dict(timeouts),
                recorded_review_notes=checked, continued_after_stop=continued, reasoning_tokens=reasoning,
                active_tool_seconds=round(active/1000, 2), other_seconds=round((elapsed-active)/1000, 2),
                mixed=sum(bool(r["has_tracked"] and r["snippet_cites"]) for r in rows),
                strict_traced=sum(r["strict"] * r["has_tracked"] for r in rows))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--progress", action="store_true", help="只输出当前汇总，不写盘")
    parser.add_argument("--reviewed", action="store_true", help="逐条检查本地人工复核文件与原始记录指纹")
    args = parser.parse_args()
    meta, rows = audited(LAB) if args.reviewed else load(LAB)
    if meta["name"] != "Pi Web V3" or meta["n"] != 100:
        raise ValueError("V3 题库或批次不匹配")
    summary = {**stats(rows), **diagnostics(LAB, rows)}
    if args.reviewed:
        summary["traced"] = sum(r["traced"] for r in rows)
        summary["review_sha256"] = sha((LAB / "review.json").read_bytes())
    print(dump(summary))
    if args.progress:
        return
    if len(rows) != meta["n"]:
        raise ValueError("未跑完全部题目，请使用 --progress")
    if not args.reviewed and (LAB / "review.json").exists():
        raise ValueError("已有逐题复核文件，请加 --reviewed")
    summary["run"] = meta
    summary["grading"] = {name: sha(Path(__file__).with_name(name).read_bytes())
                          for name in ["grade.py", "v3.py", "report.py", "SCORING.md"]}
    (LAB / "summary.json").write_text(dump(summary), encoding="utf8")
    (LAB / "scored.json").write_text(dump(rows), encoding="utf8")
    columns = ["id", "gold", "answer", "strict", "score", "traced", "why", "reads", "has_tracked", "all_tracked",
               "status", "calls", "seconds", "record_sha256"]
    headers = ["题号", "参考答案", "提取答案", "严格", "复核", "答对且回引", "复核理由", "阅读页数", "回引已读网址",
               "引用均命中", "停止状态", "调用次数", "用时秒", "记录指纹"]
    (LAB / "answers.zh.tsv").write_bytes(table([headers] + [[r.get(k, "") for k in columns] for r in rows]))
    sources = [["题号", "已读网址", "回引已读网址", "回引摘要网址", "其他未匹配网址"]]
    for r in rows:
        others = sorted(set(r["untracked"]) - set(r["snippet_cites"]))
        sources.append([r["id"], *[" | ".join(urls) for urls in (r["opened"], r["linked"], r["snippet_cites"], others)]])
    (LAB / "sources.zh.tsv").write_bytes(table(sources))
    results = [
        "# Pi Web V3 联网评测", "",
        f"{meta['bank']} 全部 {len(rows)} 题。{meta['provider']} / {meta['model']}，推理档位 {meta['thinking']}。",
        f"单题 {meta['secondsPerQuestion']} 秒、{meta['toolLimit']} 次工具调用，最多同时运行 {meta['concurrency']} 题。",
        "", "| 指标 | 题数 |", "| --- | ---: |",
        f"| 严格匹配 | {summary['strict']} |", f"| 搜到结果 | {summary['search_ok']} |",
        f"| 读到原文 | {summary['has_pages']} |", f"| 回引已读网址 | {summary['has_tracked']} |",
        f"| 其中正常结束且回引已读网址 | {summary['finished_tracked']} |",
        f"| 超时 | {summary['statuses'].get('timeout', 0)} |",
        f"| 严格匹配且回引已读网址 | {summary['strict_traced']} |",
        f"| 混用已读页和摘要网址 | {summary['mixed']} |",
    ]
    if args.reviewed:
        results.extend([f"| 逐题复核答对 | {summary['score']} |", f"| 复核答对且回引已读网址 | {summary['traced']} |"])
    results.extend(["", "## 搜索服务限流与退避", "",
                    "| 题内出现限流或退避的服务 | 题数 | 读到原文 | 回引已读网址 | 超时 | 严格匹配 | 复核答对 |",
                    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"])
    names = {"none": "两者均未记录", "exa": "Exa", "so": "360", "exa+so": "Exa 及 360"}
    for key, g in summary["limits"].items():
        results.append(f"| {names[key]} | {g['n']} | {g['pages']} | {g['tracked']} | {g['timeouts']} | "
                       f"{g['strict']} | {g.get('correct', '未复核')} |")
    results.extend(["", "同一题中只要各出现过一次限流或退避即归入对应组。未记录限流的组也可能包含未调用搜索的题。"
                    "题目不同，不能从分组差异推断限流的因果影响。超时题即使保留中途回复也按零分计。"])
    results.extend(["", "引用命中只验证网址可追溯，未评估结论与原文的语义一致性。不同模型和检索环境下的结果仅供参考。",
                    "", "[逐题对照](answers.zh.tsv) · [网址核对](sources.zh.tsv) · [汇总与指纹](summary.json) · [原始轨迹](records/)"])
    (LAB / "README.md").write_text("\n".join(results) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
