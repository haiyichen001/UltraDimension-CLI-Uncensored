"""Summarize retrieval and source diagnostics without modifying V1 answers or verdicts."""
from collections import Counter
import json
from pathlib import Path
from prepare import LOCAL,sha,dump,dataset
from report import audited,write,pct
from grade import score_row,stats,table,extract


def phase(rows):
    return dict(n=len(rows),correct=sum(r["score"] for r in rows),strict=sum(r["strict"] for r in rows),
                exa=sum("Exa" in r["engines"] for r in rows),
                bing=sum("Bing" in r["engines"] for r in rows),
                limited=sum("exa/限流" in r["engineIssues"] for r in rows),
                pages=sum(r["has_pages"] for r in rows),traced=sum(r["has_tracked"] for r in rows),
                seconds=round(sum(r["seconds"] for r in rows)))


def analyze():
    meta,rows=audited()
    s=stats(rows)
    pairs=json.loads((LOCAL/'paired.json').read_bytes())
    if pairs["paired"]!=20:raise ValueError("对照不完整")
    a,b=phase(rows[:54]),phase(rows[54:])
    spans={"第 1 至 54 题":a,"第 55 至 100 题":b}
    failures=[r for r in rows if not r["score"]]
    omitted=[r for r in failures if "无法确认" in r["reply"][-180:]]
    over=[r for r in rows if r["excess_queries"]]
    query_ids=[r['id'] for r in rows if not r['search_ok'] and not r['has_pages']]
    pages_only=[r for r in failures if not r['has_pages'] and r["search_ok"]]
    flags=[r["id"] for r in rows if r["flags"]]
    by_tool=Counter()
    for r in rows:
        by_tool.update(r["tools"].keys())
    findings=dict(phase=spans,paired=pairs,misses_without_pages=len(pages_only),no_retrieval=query_ids,
                  failed_uncertain=len(omitted),excess_query_questions=len(over),
                  flagged=flags,questions_by_tool=by_tool)
    lines=[
        "# 联网 V1 失分分析",
        "",
        f"100 题复核答对 {s['score']} 题。{len(failures)} 道失分题中，{len(pages_only)} 题拿到检索结果却没读到原文，{sum(r['has_pages'] for r in failures)} 题读过原文仍未答对，{len(query_ids)} 题没有取得任何检索结果或原文。页面能打开只说明内容被取回，不能说明读到了题目所需的证据。",
        "",
        "## 1. 优先改善检索质量，并暴露服务降级",
        "",
        "按第 55 题附近开始的持续限流拆分本次运行。这是事后分段，各段题目不同，不是随机对照。一次问题中可能同时有两种服务返回的检索结果，因此 Exa 与必应两列可能相交。只看到多源工具直接给出的原文时，搜索服务名称可能未显示。",
        "",
        "| 区间 | 答对 | Exa 有摘要 | 必应有摘要 | 见 Exa 限流提示 | 已读原文 | URL 引用已读页 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for name,values in spans.items():
        lines.append(f"| {name} | {pct(values['correct'],values['n'])} | {values['exa']} | {values['bing']} | {values['limited']} | {values['pages']} | {values['traced']} |")
    lines.extend([
        "",
        f"[同词回放](paired.zh.tsv)复用了前 54 题中 20 条已得到 Exa 结果的中文查询。取每题首条含至少两组连续汉字、无域名限制且有三条 Exa 标题的查询，按题号 SHA-256 顺序取前 20 个。事后把相同查询交给必应 RSS。各自取前三条标题，计算查询中不同的相邻汉字对被标题覆盖的比例，再求 20 组的均值。Exa 为 {pairs['exa']:.2%}，必应 RSS 为 {pairs['bing']:.2%}。Exa 在 {pairs['exa_higher']} 组较高，必应在 {pairs['bing_higher']} 组较高。",
        "",
        "标题重合度只用于识别偏题，不能替代语义相关性或答题正确率。样本以 Exa 能返回结果为条件，且两个服务的访问时间不同。抽查一条重定向链，完整查询到达必应，但结果主要覆盖地名，未覆盖其余限定词。建议优先记录每条请求的实际服务与状态，对连续限流按服务要求退避。备用源返回候选后核对主体、年份、地区等线索，偏题时换词或切换其他已授权检索源。不能直接把 HTTP 成功视为取证成功。",
        "",
        "## 2. 从搜索摘要回到可核验的原文",
        "",
        f"{s['has_pages']} 题打开过原文，{s['has_tracked']} 题至少有一个引用网址与已读页面相符。若把会话编号映射回网址，可额外恢复 {s['id_recovered']} 题的已读来源。建议自动生成可点击的来源列表，区分原文、仅有摘要与无匹配链接。只有当工具返回的具体段落支持结论时才标记为已核实。",
        "",
        f"按题统计，web_search 涉及 {by_tool['web_search']} 题，web_open 涉及 {by_tool['web_open']} 题，web_find 涉及 {by_tool['web_find']} 题，web_research 涉及 {by_tool['web_research']} 题，web_crawl 涉及 {by_tool['web_crawl']} 题。当前题库考查公开检索和问答，不覆盖所有表格采集、动态页面交互及导出场景。",
        "",
        "第 178 题没有调用任何工具就直接给出了错误答案。建议对明确要求联网的任务记录是否实际发起检索。若工具未运行或未返回可用证据，应说明没有完成核实。第 185、186、197 题涉及视觉细节，当前文字读取难以核实，后续可在公开可访问的页面上增加图片和视频关键帧读取。",
        "",
        "## 3. 避免把预算耗在失败重试和长输出上",
        "",
        f"- 发现 {s['excess_queries']} 次多源检索的查询列表超过三条，涉及 {len(over)} 题。建议按每组三条拆分，按实际请求扣减剩余额度。",
        f"- 相同网址或编号在失败后又失败 {s['repeat_failure']} 次。第 102 题连续五次请求同一份超限 PDF，最后虽然答案正确，却未读到引用的原文。建议识别不可重试错误，优先寻找公开 HTML、摘要页或可按页读取的文件。",
        f"- {s['statuses'].get('length',0)} 题触发生成长度上限。第 103 题已取回目录，却把输出用在逐行列举候选。下一版可先筛选再计算，留出明确的结论空间，优先输出答案与证据。",
        f"- 站点抓取规则相关异常共 {s['errors'].get('站点抓取规则',0)} 次，含多源请求中的子页面。建议缓存已知限制，转向同内容的公开授权来源。",
        "",
        "## 4. 评测本身的局限",
        "",
        f"正式批次中，未取得任何结果的题号为 {query_ids}。第 157 题需要查阅评测项目官网，V1 对项目名称的拦截过宽，致使请求没有发出。此题在固定 100 题分母内计 0 分，另列诊断，不能据此认定模型缺乏相关知识。",
        "",
        f"检测到提及题库标记的题号为 {flags}。检索服务可能收录其他评测日志。标记表示潜在污染，不等于模型读取了答案。应在展示搜索结果前排除评测日志和答案仓库，同时保留与题目事实有关的官网资料。",
        "",
        "严格匹配容易漏掉量词、书名号、同义名称和另起一行的答案。复核分优先匹配发布方标注，没有按现时网页重制参考值。额外地点等争议答案可在逐题说明中复查。没有运行相同模型的离线对照组，不估计联网对准确率的因果增益。",
    ])
    fp=LOCAL/"diagnostic-157"/"trace.json"
    if fp.exists():
        d=json.loads(fp.read_bytes())
        if d["id"]!=157 or d["batch"]!=meta["batch"] or not d["diagnostic"]:raise ValueError("补测批次错误")
        case=score_row(dataset()[56],d)
        findings["supplement"]={k:case[k] for k in ["status","id","calls","search_ok","has_pages","strict","answer","gold","engines"]}
        lines.extend(["","### 第 157 题独立诊断","",
            "补测缩小了题库名称拦截范围，仍禁止搜整题、题库和答案。使用同一模型、工具、预算与原问题，采用一次性 JSON 调用，时间与检索环境不同。原始分数不变。",
            "",f"补测有 {case['calls']} 次工具事件，读到 {case['reads']} 个原文网址。最终答案{'与发布方答案完全匹配' if case['strict'] else '未严格匹配'}。正式成绩仍为 {s['score']}/100。详见[补测轨迹](diagnostic-157/trace.json)。"])
    write("diagnostics.json",dump(findings))
    write("analysis.md","\n".join(lines)+"\n")
    print(dump(findings))

if __name__=="__main__":analyze()
