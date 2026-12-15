"""Recompute Pi Web V1 diagnostics from immutable Pi traces. No calls to the tested model."""
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit,parse_qsl,urlencode,unquote
import csv
import io
import json
import re
import statistics
import unicodedata

from prepare import LOCAL,ROOT,sha,dataset,dump

LINK=re.compile(r'https?://[^\s<>"\x60\[\]，。；、）】》“”]+',re.I)
HEAD=re.compile(r"(?m)^\[(W\d+)\] [^\n]*\n(https?://\S+)\n([^\n]*)")
FINAL=re.compile(r"(?m)^[ \t>*#_-]*最终答案[ \t*_]*[:：][ \t*_]*([^\n]+)")


def norm(x):
    s=unicodedata.normalize("NFKC",x).casefold()
    return re.sub(r"\s+","",s).strip("*\x60_").removesuffix("。").removesuffix(".")


def extract(text):
    matches=FINAL.findall(text)
    raw=matches[-1].strip() if matches else ""
    return raw if raw.strip("*_ ") else ""


def canon(url):
    s=url.strip().rstrip(".,;:!?》、。！")
    while s.endswith(")") and s.count(")")>s.count("("):
        s=s[:-1]
    try:
        u=urlsplit(s)
        if not u.hostname or u.scheme not in ("http","https"):return ""
        q=[(k,v) for k,v in parse_qsl(u.query,keep_blank_values=True) if not k.lower().startswith("utm_") and k.lower() not in ("gclid","fbclid")]
        return u.hostname.lower()+unquote(u.path).rstrip("/") + ("?"+urlencode(q) if q else "")
    except ValueError:
        return ""


def urls(text):
    return {k for link in LINK.findall(text) if (k:=canon(link))}


def pages(text):
    seen,opened={},{}
    for m in HEAD.finditer(text):
        key=canon(m[2])
        if not key:continue
        if m[3].startswith("搜索摘要，未经原文核实"):
            seen[key]=m[3].split(" · ")[1] if " · " in m[3] else "other"
        elif "读取时间 " in m[3] and (" · 原文 · " in m[3] or " · 动态渲染 · " in m[3]):
            opened[key]=m[3]
    return seen,opened


def table(rows):
    buffer=io.StringIO()
    w=csv.writer(buffer,delimiter="\t",lineterminator="\n")
    for row in rows:
        cleaned=[]
        for value in row:
            s=str(value).replace("\r","").replace("\n"," ↵ ").replace("\t"," ").replace("\x00","")
            cleaned.append(("'" if re.match(r"^\s*[=+@-]",s) else "")+s)
        w.writerow(cleaned)
    return buffer.getvalue().encode("utf-8-sig")


def failure(text):
    if "已缓存访问限制" in text or "未重复访问" in text:return "跳过先前失败"
    if "已查过" in text:return "跳过重复关键词"
    if "本轮联网次数" in text:
        return "预算拦截"
    if "不能整题检索" in text or "检索词" in text:
        return "查询约束"
    if "Validation failed for tool" in text:
        return "调用参数不合法"
    if "超过单次读取上限" in text or "解压后超过" in text:
        return "响应过大"
    if "没有提取到可读" in text:
        return "无可读正文"
    if "正文过短" in text:
        return "正文过短"
    if "跳过跨站重定向" in text:
        return "跨站跳转"
    if "HTTP 5" in text:
        return "网站服务错误"
    for pattern,label in [(r"429|限额|限流","限流"),(r"robots.txt","站点抓取规则"),(r"超时|Timeout","超时"),(r"401|403|验证","访问受限"),(r"404|410","页面不存在"),(r"未解析|连接失败|connect|SSL|socket","连接失败"),(r"提取|扫描件|不支持|上限","解析或内容限制"),(r"检索词|查询原始事实","查询约束"),(r"无匹配结果|没.*结果","无匹配"),(r"编号","编号无效")]:
        if re.search(pattern,text,re.I):return label
    return "其他"


def score_row(q,r):
    snippets,opened={},{}
    identifiers={}
    errs=Counter()
    tools=Counter()
    hits=Counter()
    backend=Counter()
    engine_issues=Counter()
    full_text=[]
    snippet_text=[]
    flags=set()
    too_many=0
    failed_attempts=set()
    repeated=0
    direct_fail=0
    excluded=0
    sub_fail=0
    for t in r["events"]:
        name=t["name"]
        tools[name]+=1
        text=t.get("output","")
        if t.get("error",True):
            direct_fail+=1
            if name=="web_research" and "expected at most 3 items" in text:
                too_many+=1
            label=failure(text)
            if label in ("预算拦截","查询约束","调用参数不合法"):
                excluded+=1
                errs[label]+=1
                continue
            if name in ('web_open','web_find','web_crawl') and t.get('args',{}).get('url'):
                key=t['args']['url']
                if key in failed_attempts:repeated+=1
                failed_attempts.add(key)
            errs[failure(text)]+=1
            continue
        found,read=pages(text)
        for m in HEAD.finditer(text):
            key=canon(m[2])
            if key in read or key in found:
                identifiers[m[1]]=key
        snippets.update(found)
        opened.update(read)
        if found:
            backend.update(sorted(set(found.values())))
            snippet_text.append(text)
        if read:
            full_text.append(text)
        if found or read:hits[name]+=1
        if re.search(r"(?i)xbench|DeepSearch[-_ ]?2510",text):flags.add("可能提及题库")
        for line in text.splitlines():
            if line.startswith("未读 http"):
                errs[failure(line)]+=1
                sub_fail+=1
            if line.startswith(("提示 exa ","提示 bing ")):
                engine_issues[line.split()[1]+"/"+failure(line)]+=1
    final=r.get("final","")
    answer=extract(final)
    selected=urls(final)
    cited_ids=set(re.findall(r"(?<![0-9A-Za-z])W[0-9]+(?![A-Za-z0-9]|\.\d)",final))
    cited_by_id={identifiers[k] for k in cited_ids if k in identifiers}
    id_read=set(opened)&cited_by_id
    tracked=selected&set(opened)
    candidates=selected&set(snippets)
    reference=urls(q["steps"])
    usage=[t["usage"] for t in r["turns"] if t.get("usage")]
    requests=[s for t in r["turns"] for s in t["requests"]]
    strict=int(bool(answer) and r["status"]=="stop" and norm(answer)==norm(q["answer"]))
    # This string match is the literal initial fast path from the upstream grader.
    m=re.search(r'最终答案:*(.*)',final)
    literal=bool(m and ":" in m[0] and m[0].split(":")[1].strip()==q["answer"] and r["status"]=="stop")
    used_search=tools["web_search"]+tools["web_research"]>0
    success_research=hits['web_research']>0 or hits['web_search']>0
    return dict(id=q["id"],prompt=q["prompt"],gold=q["answer"],answer=answer,reply=final or (r["turns"][-1]["text"] if r["turns"] else ""),
                strict=strict,literal=int(literal),status=r['status'],seconds=round(r["ms"]/1000,2),
                tools=dict(tools),calls=sum(tools.values()),requested=len(requests),valid_calls=dict(hits),
                errors=dict(errs),direct_errors=direct_fail,blocked=excluded,dispatched=sum(tools.values())-excluded,
                excess_queries=too_many,
                sub_errors=sub_fail,engineIssues=dict(engine_issues),repeat_failure=repeated,
                engines=dict(backend),flags=sorted(flags),attempted=int(used_search),
                search_ok=int(bool(snippets) or success_research),has_pages=int(bool(opened)),
                has_url=int(bool(selected)),has_tracked=int(bool(tracked)),all_tracked=int(bool(selected) and selected==tracked),
                id_keys=sorted(cited_ids),id_refs=sorted(cited_by_id),id_read=sorted(id_read),
                id_unknown=sorted(cited_ids-set(identifiers)),id_recovered=int(bool(id_read) and not tracked),
                cite_combined=int(bool(id_read or tracked)),id_map=identifiers,
                untracked=sorted(selected-tracked),cited=sorted(selected),linked=sorted(tracked),
                snippet_cites=sorted(candidates-tracked),candidate_pages=sorted(snippets),opened=sorted(opened),
                answer_in_text=bool(any(norm(q["answer"]) in norm(x) for x in full_text)),
                answer_in_snippets=bool(any(norm(q["answer"]) in norm(x) for x in snippet_text)),
                reference=sorted(reference),ref_read=sorted(set(opened)&reference),
                ref_cite=sorted(selected&reference),ref_found=sorted(reference&(set(snippets)|set(opened))),
                exact_pages=len(tracked),reads=len(opened),links=len(selected),
                tokens=sum(t["totalTokens"] for t in usage),output=sum(t["output"] for t in usage),
                cached=sum(t["cacheRead"] for t in usage),turns=len(r["turns"]))


def load(LOCAL=LOCAL):
    meta=json.loads((LOCAL/'run.json').read_bytes())
    batch=meta.pop("batch")
    if batch!=sha(json.dumps(meta,separators=(',',':'),ensure_ascii=False).encode()):raise ValueError('签名异常')
    meta['batch']=batch
    raw=(LOCAL/'prompts.json').read_bytes()
    if sha(raw)!=meta['questions']:raise ValueError("题库指纹不匹配")
    qs=dataset()
    if json.loads(raw)!=[dict(id=q['id'],prompt=q['prompt']) for q in qs]:raise ValueError('原始题面有变化')
    for path,digest in meta["files"].items():
        saved=LOCAL/'runtime'/path
        if sha((saved if saved.is_file() else ROOT/path).read_bytes())!=digest:raise ValueError('运行文件不匹配 '+path)
    records=sorted((LOCAL/'records').glob('*.json'))
    if len(records)>100:raise ValueError("额外记录")
    rows=[]
    # Concurrent batches can finish out of order. Validate against the full
    # bank before selecting completed IDs. Sequential runs keep prefix checks.
    if meta.get("concurrency",1)>1:
        names={f.stem for f in records}
        qs=[q for q in qs if str(q["id"]) in names]
        if len(qs)!=len(records):raise ValueError("未知题号")
    for q,f in zip(qs,records):
        data=f.read_bytes()
        r=json.loads(data)
        if f.stem!=str(q["id"]) or q['id']!=r['id'] or r['batch']!=batch or r['promptHash']!=sha(q['prompt'].encode()):
            raise ValueError("批次、题号或原文异常 "+str(q['id']))
        if not all(t["name"] in meta["tools"] for t in r["events"]):raise ValueError("工具异常")
        if r["status"]=="stop" and (not r["final"] or r["turns"][-1]["text"]!=r["final"]):raise ValueError("末条回复异常")
        score=score_row(q,r)
        score["record_sha256"]=sha(data)
        rows.append(score)
    return meta,rows


def stats(rows):
    result={"n":len(rows),"statuses":dict(Counter(r["status"] for r in rows))}
    for key in ("strict","literal","attempted","search_ok","has_pages","has_url","has_tracked","all_tracked",
                "requested","calls","direct_errors","blocked","dispatched","sub_errors","repeat_failure","reads","links","exact_pages","tokens","output","cached","turns","seconds","score","id_recovered","cite_combined","excess_queries"):
        if rows and key in rows[0]:
            result[key]=round(sum(r[key] for r in rows),2)
    for key in ("tools","valid_calls","errors","engines","engineIssues"):
        v=Counter()
        for r in rows:v.update(r[key])
        result[key]=dict(v.most_common())
    for key in ("reference","ref_found","ref_read","ref_cite","flags","id_keys","id_refs","id_unknown","id_read"):
        result[key]=sum(bool(r[key]) for r in rows)
    result['limit']=sum(r['requested']>=8 for r in rows)
    if rows:
        result['median']=round(statistics.median(r['seconds'] for r in rows),1)
        result['p90']=sorted(r['seconds'] for r in rows)[(len(rows)*9-1)//10]
    return result


if __name__=="__main__":
    meta,rows=load()
    print(json.dumps(stats(rows),ensure_ascii=False))
