"""Paired retrieval diagnostic. Reuse Exa's logged titles, query only the existing Bing adapter."""
import random
import re
import sys
import json
import time
import statistics
from pathlib import Path
from prepare import LOCAL,ROOT,sha,dump,dataset
from grade import HEAD,table,pages,norm
sys.path.insert(0,str(ROOT/'pi-web'))
from research import search

def tokens(text):
    bigrams=set()
    for word in re.findall(r"[\u4e00-\u9fff]{2,}",text):
        bigrams.update(word[i:i+2] for i in range(len(word)-1))
    return bigrams

def coverage(query,titles):
    words=tokens(query)
    return len(words & tokens(" ".join(titles[:3])))/max(len(words),1)

def sample():
    pool={}
    qs={q["id"]:q for q in dataset()}
    for i in range(101,155):
        r=json.loads((LOCAL/'records'/f'{i}.json').read_bytes())
        for e in r["events"]:
            if e["name"]!="web_search" or e["error"] or e["args"].get("domain"):continue
            if "Exa" not in pages(e["output"])[0].values():continue
            q=e["args"].get("query","")
            if len(re.findall(r"[\u4e00-\u9fff]{2,}",q))<2:continue
            titles=[m[0].split("\n")[0].split("] ",1)[1] for m in HEAD.finditer(e["output"]) if " · Exa" in m[3]]
            if len(titles)<3 or norm(qs[i]["prompt"]) in norm(q):continue
            pool[i]=dict(id=i,query=q,exa=titles[:3])
            break
    return [pool[k] for k in sorted(pool,key=lambda i:sha(str(i).encode()))[:20]]

def run():
    out=LOCAL/"paired"
    out.mkdir(exist_ok=True)
    samples=sample()
    print("选取的题号",[item["id"] for item in samples],flush=True)
    for item in samples:
        dest=out/f"{item['id']}.json"
        if not dest.exists():
            try:
                hits,notes=search(item["query"],count=6,engine="bing")
                result=dict(item,bing=[r["title"] for r in hits[:3]],notes=notes)
            except Exception as e:
                result=dict(item,bing=[],notes=[str(e)])
            dest.write_bytes(dump(result).encode())
            time.sleep(1)
    rows=[json.loads((out/f"{item['id']}.json").read_bytes()) for item in samples]
    for base,row in zip(samples,rows):
        if any(row[key]!=val for key,val in base.items()):raise ValueError("检索样本变更")
    valid=[x for x in rows if len(x["bing"])==3]
    t=[["题号","当时的搜索词","Exa 前三条标题","必应复查前三条标题","Exa 字对覆盖","必应字对覆盖","备注"]]
    for x in rows:
        t.append([x["id"],x["query"]," | ".join(x["exa"])," | ".join(x["bing"]),
            round(coverage(x["query"],x["exa"]),4),round(coverage(x["query"],x["bing"]),4)," | ".join(x["notes"])])
    (LOCAL/"paired.zh.tsv").write_bytes(table(t))
    s={"selected":len(samples),"paired":len(valid)}
    if valid:
        for engine in ["exa","bing"]:
            s[engine]=round(statistics.mean(coverage(row["query"],row[engine]) for row in valid),4)
        s["exa_higher"]=sum(coverage(r['query'],r['exa'])>coverage(r['query'],r['bing']) for r in valid)
        s["bing_higher"]=sum(coverage(r['query'],r['bing'])>coverage(r['query'],r['exa']) for r in valid)
    (LOCAL/"paired.json").write_bytes(dump(s).encode())
    print(s)
if __name__=="__main__":run()
