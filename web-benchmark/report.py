"""Join offline Codex decisions to the 100 original traces. No answer-only retakes."""
import json
from collections import Counter
from pathlib import Path
from prepare import LOCAL,ROOT,REV,sha,dump
from grade import load,stats,table

def pct(num,d):
    return f"{num}/{d}（{100*num/d:.1f}%）" if d else "无样本"

def audited(LOCAL=LOCAL):
    meta,rows=load(LOCAL)
    review=json.loads((LOCAL/"review.json").read_bytes())
    if len(rows)!=100 or set(review)!={str(r["id"]) for r in rows}:
        raise ValueError("100 条正式记录和 100 条复核记录均需齐全")
    for r in rows:
        result=review[str(r["id"])]
        if r["record_sha256"]!=result["record_sha256"] or result["score"] not in (0,1) or not result["why"]:
            raise ValueError("复核无法回溯 "+str(r["id"]))
        if result["score"] and r["status"]!="stop":raise ValueError("技术失败不能得分")
        r.update(result)
        r["traced"]=int(bool(r["score"] and r["has_tracked"]))
    return meta,rows

def breakdown(rows):
    def count(key):return sum(r[key] for r in rows)
    return dict(n=len(rows),strict=count("strict"),correct=count("score"),traced=count("traced"),
                read=count("has_pages"),cited=count("has_tracked"),errors=count("direct_errors"))

def group_rows(rows):
    return {
        "读过原文且回引至少一页":[r for r in rows if r["has_tracked"]],
        "读过原文但没有回引已读页":[r for r in rows if r["has_pages"] and not r["has_tracked"]],
        "仅有搜索结果或其他摘要":[r for r in rows if not r["has_pages"] and r["search_ok"]],
        "未获得检索结果或原文":[r for r in rows if not r["has_pages"] and not r["search_ok"]],
    }

def write(name,value):
    (LOCAL/name).write_bytes(value if isinstance(value,bytes) else value.encode("utf8"))

def report():
    meta,rows=audited()
    s=stats(rows)
    n=s["n"]
    correct=s["score"]
    traced=sum(r["traced"] for r in rows)
    differences=[r for r in rows if r["strict"]!=r["score"]]
    repeat=sum(bool(r["repeat_failure"]) for r in rows)
    groups={k:breakdown(v) for k,v in group_rows(rows).items()}
    if sum(g["n"] for g in groups.values())!=n:raise ValueError("分组计数异常")
    s.update(traced=traced,grouped=groups,changes=[r["id"] for r in differences],
             repeated_questions=repeat,records=[r["record_sha256"] for r in rows],
             grading={f:sha((Path(__file__).parent/f).read_bytes()) for f in ["grade.py","report.py","SCORING.md"]},
             review=sha((LOCAL/"review.json").read_bytes()),run=meta)
    write("scored.json",dump(rows))
    header=["题号","原题","参考答案","提取的最终答案","严格","复核","正确且回引已读页","复核理由","读过原文","引文命中已读页","引文均命中","引用的网址数","读取网页数","执行工具次数","失败次数","同址重复失败","用时秒","停止状态","原始回答"]
    entries=[[r[k] for k in ["id","prompt","gold","answer","strict","score","traced","why","has_pages","has_tracked","all_tracked","links","reads","calls","direct_errors","repeat_failure","seconds","status","reply"]] for r in rows]
    for name,predicate in [("answers",lambda r:True),("misses",lambda r:not r["score"]),("regraded",lambda r:r["strict"]!=r["score"])]:
        write(name+".zh.tsv",table([header]+[line for line,r in zip(entries,rows) if predicate(r)]))
    source_table=[["题号","复核分","已读原文网址（归一化）","答复中的网址","引用命中","仅来自检索结果的引用","其他无法核对的引用","题库步骤网址","已读且匹配步骤的网址","工具异常计数","检索服务提示"]]
    for r in rows:
        source_table.append([r['id'],r['score'],*[' | '.join(r[k]) for k in ["opened","cited","linked","snippet_cites"]],
            ' | '.join(sorted(set(r['untracked'])-set(r['snippet_cites']))),' | '.join(r['reference']),' | '.join(r['ref_read']),
            json.dumps(r["errors"],ensure_ascii=False),json.dumps(r["engineIssues"],ensure_ascii=False)])
    write("sources.zh.tsv",table(source_table))
    wrefs=[["题号","W 编号","网址（归一化）","对应已读原文"]]
    for r in rows:
        for k in r['id_keys']:
            url=r['id_map'].get(k,"未解析")
            wrefs.append([r['id'],k,url,int(url in r["opened"])])
    write("references.zh.tsv",table(wrefs))
    s["correct_with_page_or_id"]=sum(r["score"]*r["cite_combined"] for r in rows)
    write("summary.json",dump(s))
    lines=[
        "# Pi Web 联网评测 V1",
        "",
        "[失分分析与改进优先级](analysis.md) · [搜索源同词对照](paired.zh.tsv)",
        "",
        f"整套中文深度搜索题复核正确 {pct(correct,n)}。其中 {traced} 题同时引用了至少一个实际读过的页面。严格字符串匹配 {pct(s['strict'],n)}，逐条核对后有 {len(differences)} 题评分变化。",
        "",
        "[原题](questions.zh.md) · [逐题答案及理由](answers.zh.tsv) · [失分题](misses.zh.tsv) · [复核改变的题目](regraded.zh.tsv) · [来源明细](sources.zh.tsv) · [统计和指纹](summary.json) · [评分约定](../../../web-benchmark/SCORING.md)",
        "",
        "## 从联网到回答",
        "",
        "| 指标 | 结果 |",
        "| --- | ---: |",
        f"| 调用了搜索或研究工具 | {pct(s['attempted'],n)} |",
        f"| 搜索返回候选或研究返回原文 | {pct(s['search_ok'],n)} |",
        f"| 至少打开一篇原文 | {pct(s['has_pages'],n)} |",
        f"| 最终回答带有 URL | {pct(s['has_url'],n)} |",
        f"| 至少一个引用匹配已读网页 | {pct(s['has_tracked'],n)} |",
        f"| 有引用且所有引用均匹配已读网页 | {pct(s['all_tracked'],n)} |",
        f"| 正确且引用至少一个已读网页 | {pct(traced,n)} |",
        "",
        f"按题内去重后的引用统计，共 {s['links']} 个网址，{s['exact_pages']} 个与已读页匹配。网址匹配说明来源可以回溯，不能证明正文完整支持答案。摘要可能足以回答个别题，也可能已过时。未匹配的链接不能直接判为伪造。",
        "",
        f"附加诊断显示，{s['id_keys']} 题出现 W 编号，{s['id_refs']} 题可解析到至少一个工具结果。若同时识别已读页面的 W 编号，能追溯到原文的题数会从 {s['has_tracked']} 增至 {s['cite_combined']}，其中答对 {s['correct_with_page_or_id']} 题。此项不改变 URL 口径或答案分数。详见 [W 编号明细](references.zh.tsv)。",
        "",
        "| 互斥分组 | 题数 | 严格答对 | 复核答对 | 复核正确率 |",
        "| --- | ---: | ---: | ---: | ---: |"]
    for label,g in groups.items():
        lines.append(f"| {label} | {g['n']} | {g['strict']} | {g['correct']} | {pct(g['correct'],g['n'])} |")
    lines.extend(["",f"题库参考步骤含可解析网址的有 {s['reference']} 题。其中 {s['ref_found']} 题的搜索结果或已读页面至少命中一个步骤网址，{s['ref_read']} 题实际读到，{s['ref_cite']} 题引用。参考步骤没有穷尽所有可用来源，命中率不参与答题分。",
        "", "## 运行诊断","",
        f"Pi 记录 {s['calls']} 次工具事件，含并行调用中超出限额的请求。{s['blocked']} 次被预算、检索约束或参数校验拦下。其余 {s['dispatched']} 次包含缓存命中，有 {s['direct_errors']-s['blocked']} 次直接报错。批量工具另报告 {s['sub_errors']} 次子页面失败。{repeat} 题存在同一地址或编号重复失败，额外失败 {s['repeat_failure']} 次。{s['limit']} 题提出了至少 8 个工具请求。达到上限不代表增加预算就能答对。",
        "",
        "| 工具 | 有执行事件 | 返回页面或候选 |",
        "| --- | ---: | ---: |"])
    for name in meta["tools"]:
        lines.append(f"| {name} | {s['tools'].get(name,0)} | {s['valid_calls'].get(name,0)} |")
    lines.extend(["","| 工具异常及批量子页面异常 | 次数 |","| --- | ---: |"])
    for name,v in s['errors'].items():lines.append(f"| {name} | {v} |")
    lines.extend(["",f"每题用时中位数 {s['median']} 秒，第 90 百分位 {s['p90']} 秒。累计 {s['seconds']/60:.1f} 分钟。Pi 报告总用量 {s['tokens']:,} token，其中缓存读取 {s['cached']:,}，输出 {s['output']:,}。未收到完整用量的中断回合无法计入。","",
        f"各题停止状态为 \`{json.dumps(s['statuses'],ensure_ascii=False)}\`。共检测到 {s['flags']} 题工具结果提到了题库名称或版本关键词，须结合网页内容判断是否相关。",
        "", "## 可比范围", "",
        f"使用 [xbench DeepSearch-2510](https://github.com/xbench-ai/xbench-evals/tree/{REV}) 全部 100 题。模型 {meta['model']}，Pi {meta['pi']}，温度 0，单次生成上限 {meta['tokensPerTurn']} token，每题最多 {meta['toolLimit']} 次工具调用、{meta['secondsPerQuestion']} 秒。每题独立 Pi 进程，仅开放五个只读联网工具。原题原文传入，统一增加检索和回答格式说明，参考答案和参考步骤不发给答题模型。",
        "",
        "官方默认复判使用 Gemini。本次由 Codex 对照发布方答案逐条核验，未让答题模型自评。每题只测一轮，采用测试当时的公开网页和搜索服务。分数描述这组模型、客户端、网络和预算在中文深度搜索任务上的联合表现，不能直接当作官方榜单成绩、单一搜索引擎召回率或相对离线模型的净增益。",
        "", "原题、参考答案与轨迹仅在本机使用，请勿将其明文上传。"])
    write("README.md","\n".join(lines)+"\n")
    print(json.dumps({k:s[k] for k in ("n","strict","score","traced","grouped","errors","statuses")},ensure_ascii=False))

if __name__=="__main__":report()
