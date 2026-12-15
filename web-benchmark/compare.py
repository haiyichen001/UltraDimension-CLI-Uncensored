"""Audit the two fixed web runs. No network calls, no model grading or replacement answers."""

from collections import Counter
import json
import statistics
import sys
import re
from prepare import LOCAL, dump
from grade import load, stats, table, HEAD, canon
from report import audited

V2 = LOCAL.parent / "web-v2"


def read(path):
    return json.loads(path.read_bytes())


def summarize(rows):
    total = stats(rows)
    total["traced"] = sum(r["traced"] for r in rows)
    total["raw_cite_only_summary"] = sum(bool(r["snippet_cites"]) and not r["has_tracked"] for r in rows)
    return total


def telemetry(rows):
    states = Counter()
    requests = Counter()
    filtered = Counter()
    skipped = Counter()
    stale_pages = {}
    sys.path.insert(0, str(LOCAL.parents[2] / "pi-web"))
    from extract import missing_page

    for row in rows:
        data = read(V2 / "records" / f"{row['id']}.json")
        for event in data["events"]:
            text = event.get("output", "")
            for match in HEAD.finditer(text):
                title = match[0].split("\n", 1)[0].split("] ", 1)[-1]
                if "读取时间 " in match[3] and missing_page(title):
                    stale_pages.setdefault(row["id"], set()).add(canon(match[2]))
            for t in event.get("trace", []):
                name = t["engine"]
                states[name + "/" + t["state"]] += 1
                if t["requested"]:
                    requests[name] += 1
                filtered[name] += t["filtered"]
            if "未重复访问" in text:
                skipped["已阻止重复访问"] += 1
            if "已查过" in text:
                skipped["重复关键词"] += 1
            if "按顺序执行" in text:
                skipped["压缩或分组查询"] += 1
            if "不能整题检索" in text:
                skipped["评测约束"] += 1
            skipped["已缓存访问限制"] += text.count("已缓存访问限制，未重复请求")
    return dict(
        states=dict(states),
        requests=dict(requests),
        filtered=dict(filtered),
        skipped=dict(skipped),
        stale_ids=sorted(stale_pages),
        read_after_stale_filter=sum(bool(set(r["opened"]) - stale_pages.get(r["id"], set())) for r in rows),
        cited_after_stale_filter=sum(
            bool(set(r["linked"]) - stale_pages.get(r["id"], set())) for r in rows
        ),
    )


def coverage(query, titles):
    def pairs(text):
        return {w[i : i + 2] for w in re.findall(r"[\u4e00-\u9fff]{2,}", text) for i in range(len(w) - 1)}

    q = pairs(query)
    return len(q & pairs(" ".join(titles[:3]))) / max(1, len(q))


def paired():
    rows = []
    for f in sorted((LOCAL / "paired").glob("*.json")):
        original = read(f)
        item = read(V2 / "paired" / f.name)
        if any(item[key] != v for key, v in original.items()):
            raise ValueError("检索对照与原记录不一致")
        rows.append(item)
    if not rows:
        return {}
    return {
        k: round(statistics.mean(coverage(x["query"], x[k]) for x in rows) * 100, 2)
        for k in ("exa", "bing", "so")
    }


def compare():
    a, old = audited(LOCAL)
    b, new = audited(V2)
    for key in (
        "questions",
        "n",
        "model",
        "pi",
        "tools",
        "temperature",
        "tokensPerTurn",
        "secondsPerQuestion",
        "toolLimit",
        "attempts",
    ):
        if a[key] != b[key]:
            raise ValueError(f"{key} 不可直接对照")
    for k, v in a["files"].items():
        if k.startswith("pi-ud/") and b["files"][k] != v:
            raise ValueError("Pi UD 基线改变")
    if [x["id"] for x in old] != [x["id"] for x in new]:
        raise ValueError("题号不同")
    s1, s2 = summarize(old), summarize(new)
    diag = telemetry(new)
    cov = paired()
    up = [y["id"] for x, y in zip(old, new) if x["score"] < y["score"]]
    down = [y["id"] for x, y in zip(old, new) if x["score"] > y["score"]]
    common = sum(x["score"] and y["score"] for x, y in zip(old, new))
    comparison = dict(
        v1=s1, v2=s2, improved=up, regressed=down, both_correct=common, telemetry=diag, query_coverage=cov
    )

    def save(name, data):
        (V2 / name).write_bytes(data if isinstance(data, bytes) else data.encode("utf8"))

    save("comparison.json", dump(comparison))
    save("scored.json", dump(new))
    save("summary.json", dump(s2))
    export = [
        [
            "题号",
            "V1 复核",
            "V2 复核",
            "V2 严格",
            "变化",
            "题目",
            "参考值",
            "V1 结论",
            "V2 结论",
            "V2 复核说明",
            "已读页数",
            "引用已读页",
            "结束状态",
            "工具次数",
            "耗时秒",
            "V2 原始回复",
        ]
    ]
    sources = [
        [
            "题号",
            "已读网页",
            "回复引用",
            "命中已读网址",
            "仅摘要引用",
            "失配或未读网址",
            "工具异常",
            "原始轨迹摘要",
        ]
    ]
    for x, y in zip(old, new):
        export.append(
            [
                y["id"],
                x["score"],
                y["score"],
                y["strict"],
                y["score"] - x["score"],
                y["prompt"],
                y["gold"],
                x["answer"],
                y["answer"],
                y["why"],
                y["reads"],
                y["has_tracked"],
                y["status"],
                y["calls"],
                y["seconds"],
                y["reply"],
            ]
        )
        sources.append(
            [
                y["id"],
                *[" | ".join(y[k]) for k in ("opened", "cited", "linked", "snippet_cites", "untracked")],
                str(y["errors"]),
                y["record_sha256"],
            ]
        )
    save("results.zh.tsv", table(export))
    save("sources.zh.tsv", table(sources))
    metrics = [
        ("严格匹配", "strict"),
        ("逐题复核答对", "score"),
        ("得到搜索结果或检索原文", "search_ok"),
        ("读取过原文", "has_pages"),
        ("答复含 URL", "has_url"),
        ("至少引用一篇已读原文", "has_tracked"),
        ("答对且引用已读原文", "traced"),
        ("使用至少 8 次工具", "limit"),
        ("查询列表超过三条导致的参数拒绝次数", "excess_queries"),
        ("同一编号或网址连续失败次数", "repeat_failure"),
        ("每题耗时中位数（秒）", "median"),
    ]
    grid = "\n".join(f"| {name} | {s1[key]} | {s2[key]} |" for name, key in metrics)
    save(
        "README.md",
        f"""# Pi Web 联网评测 V2

两次均使用同一批 xbench DeepSearch-2510 中文原题和 {b["model"]}，每题独立会话，8 次工具调用，240 秒，温度为零。失败和超限计入 100 题。由 Codex 对照发布方答案逐题复核，未使用受测模型自评。结果仅供本地对比。

| 指标 | V1 | V2 |
| --- | ---: | ---: |
{grid}

逐题对照有 {len(up)} 题由错转对，{len(down)} 题由对转错，{common} 题两次都对。V2 有 {s2["statuses"].get("stop",0)} 题正常结束、{s2["statuses"].get("length",0)} 题输出截断、{s2["statuses"].get("timeout",0)} 题超时。两轮的网页、搜索服务余量及提示词不同。工具次数相同也可能产生不同数量的实际网络请求，结果不能单独归因于某一处代码改动。

本轮保留每题首个完成或达到预算的会话。第 28、29 题连接中断，失败轨迹保留在 interrupted 文件，恢复后继续运行。第 29 题起改用逐次 SSH 请求，服务、模型、题目和已冻结的程序不变。摘要和自动补链不计为模型引用已读页。链接命中只说明拿到过该页，无法证明该页支持整段结论。复核依据、原始答案与引用详见[逐题对比](results.zh.tsv)和[来源](sources.zh.tsv)。

## 搜索诊断

V1 前 54 题中有 Exa 摘要，答对 {sum(r["score"] for r in old[:54])} 题。V2 首段相同题目答对 {sum(r["score"] for r in new[:54])} 题。后 46 题两版分别答对 {sum(r["score"] for r in old[54:])} 和 {sum(r["score"] for r in new[54:])} 题。V2 全程处于 Exa 退避期，360 在第 65 题起也受访问限制。没有同一服务条件下的随机对照，无法据此计算某个改动的独立影响。

| 检索服务 | 发起请求 | 有匹配结果 | 冷却期跳过 |
| --- | ---: | ---: | ---: |
| Exa | {diag["requests"].get("exa",0)} | {diag["states"].get("exa/ok",0)} | {diag["states"].get("exa/cooldown",0)} |
| 360 | {diag["requests"].get("so",0)} | {diag["states"].get("so/ok",0)} | {diag["states"].get("so/cooldown",0)} |
| 必应 | {diag["requests"].get("bing",0)} | {diag["states"].get("bing/ok",0)} | {diag["states"].get("bing/cooldown",0)} |

同一工具可发出多次检索请求。冷却期内不联网，不能把跳过次数当成新的 HTTP 429。V2 保留了 360 的限流信号，当时的实现没有区分验证页与真实 429。检索工具还跳过了 {diag["skipped"].get("重复关键词",0)} 次重复关键词和 {diag["skipped"].get("已缓存访问限制",0)} 条缓存的访问限制。

运行后用新增的失效页标题规则回查。涉及题号为 {diag["stale_ids"]}。排除命中的网址，仍有 {diag["read_after_stale_filter"]} 题读到网页，{diag["cited_after_stale_filter"]} 题引用已读页。这是额外诊断，既不重新作答也不修改正式成绩。

额外的同词诊断复用 V1 的 20 条历史查询。前三条标题的相邻汉字对覆盖率（%）为 Exa {cov.get("exa")}、必应 {cov.get("bing")}、360 {cov.get("so")}，空结果计零。这项指标反映词面重合，不能推导回答正确率。数据保留在 paired 目录。

## 批次之外的修正

100 题运行时使用 runtime 中的版本。之后加入失效页识别、文档跳转重新检查、媒体 OCR 与 MP4 定点取帧、超长回答的一次精简续答、授权 Exa 接口选项，并修改检索词长度规则。新版规则回放保留了 100 道整题拦截，放行原先受限的 12 次关键词组合。功能测试和题库外验证单独执行，未将其计入上表。

[V1 / V2 汇总](comparison.json) · [本次设置](run.json) · [原始轨迹](records/) · [复核记录](review.json)
""",
    )
    print("V1 / V2", [(name, s1[k], s2[k]) for name, k in metrics])
    print("改善", len(up), "回退", len(down), "都对", common)
    print(diag)


if __name__ == "__main__":
    if "--progress" in sys.argv:
        _, rows = load(V2)
        print(stats(rows))
        print(telemetry(rows))
    else:
        compare()
