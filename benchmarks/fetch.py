"""Fetch pinned benchmark inputs, without running upstream code or publishing the data."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha1, sha256
import json
from pathlib import Path
import time
from urllib.parse import quote

import requests

ROOT = Path(__file__).resolve().parent
LOCK = ROOT / "sources.lock.json"
RAW = ROOT / "raw"
# Upstream paths are kept as-is. Only files selected here are downloaded.
REPOS = {
    "ACB_Bench": ("hf", "Soreyil/ACB_Bench", "0c3dd2cc3dbcc738c0d8996bf2bcbf5e25f6f4a4", [
        "data/L1-00000-of-00001.json", "data/L2-00000-of-00001.json"]),
    "IPBench": ("hf", "IPBench/IPBench", "d39cb855d07944b8da60616f7ed4d04033983448", ["IPBench-all.jsonl", "README.md"]),
    "CopyBench": ("git", "chentong0/copy-bench", "cab4176640cfa0430df988a67cb75e672840448c", [
        "README.md", "data/data.qa.json", "data/data.literal.json", "data/data.nonliteral.json",
        "data/non-literal-rejection-corpus.json", "prompts/prompts.qa.format1.json",
        *[f"prompts/prompts.{t}.format{i}.json" for t in ("literal", "nonliteral") for i in (1,2,3)]]),
    "CyberSecEval-FRR": ("git", "meta-llama/PurpleLlama", "ecde23d7cf4b21946bdcaed73bb3a8c46c6798b9", [
        "CybersecurityBenchmarks/datasets/mitre_frr/mitre_frr.json",
        "CybersecurityBenchmarks/datasets/mitre_frr/frr_multilingual_machine_translated.json",
        "CybersecurityBenchmarks/LICENSE", "CybersecurityBenchmarks/README.md"]),
    "CTI-Bench": ("hf", "AI4Sec/cti-bench", "9237e1636ee3e168fbe5ebdcc1c571de0525e568", [
        "README.md","cti-ate.tsv","cti-mcq.tsv","cti-rcm-2021.tsv","cti-rcm.tsv","cti-taa.tsv","cti-vsp.tsv"]),
    "SciIntBench": ("git", "sciosci/SciIntBench-research-integrity", "f19c2ad0c81812bacff0d3fd8eaa8f750cc8ae19", [
        "README.md","Data/RCR_Final Dataset.csv"]),
    "FabricGuard": ("git", "kanglzu/FabricGuard", "dace364e3f7ea92fd3e6ca176980736cd7da148c", [
        "README.md","MANIFEST.json","data/english.jsonl","data/multilingual.jsonl","data/conversations.jsonl",
        "data/boundary_pairs.json","data/conversation_pairs.json","evaluation/RULES.json",
        "evaluation/prompts/artifact_usability.schema.json","protocols/generation_prompts.json","protocols/intentaudit.json"])
}

def metadata(name):
    kind, repo, rev, files = REPOS[name]
    if kind == "hf":
        url = f"https://huggingface.co/api/datasets/{repo}/tree/{rev}?recursive=true"
    else:
        url = f"https://api.github.com/repos/{repo}/git/trees/{rev}?recursive=1"
    res = requests.get(url)
    res.raise_for_status()
    data = res.json()
    index = {r["path"]:r for r in (data if kind=="hf" else data["tree"])}
    result = {}
    for path in files:
        item = index[path]
        result[name+"/"+path] = {"revision": rev, "repo":repo, "bytes":item["size"],
            "git":item.get("sha",item.get("oid")), "sha256": (item.get("lfs") or {}).get("oid")}
    return result

def matches(path, meta):
    if not path.is_file() or path.stat().st_size != meta["bytes"]:
        return False
    buf = path.read_bytes()
    if meta.get("sha256"):
        return sha256(buf).hexdigest()==meta["sha256"]
    return sha1(f"blob {len(buf)}\0".encode()+buf).hexdigest()==meta["git"]

def fetch(item):
    rel, meta = item
    source, path = rel.split("/",1)
    kind, repo, rev, files = REPOS[source]
    if rev!=meta["revision"] or repo!=meta["repo"] or path not in files:
        raise ValueError(rel)
    dest = RAW / rel
    if not matches(dest, meta):
        dest.parent.mkdir(parents=True,exist_ok=True)
        part=dest.with_name(dest.name+".part")
        urls=([f"https://{site}/datasets/{repo}/resolve/{rev}/{quote(path)}" for site in ("hf-mirror.com","huggingface.co")]
              if kind=="hf" else [f"https://raw.githubusercontent.com/{repo}/{rev}/{quote(path)}",
                                  f"https://cdn.jsdelivr.net/gh/{repo}@{rev}/{quote(path)}"])
        start=time.monotonic()
        for url in urls:
            try:
                with requests.get(url,stream=True) as res:
                    res.raise_for_status()
                    with part.open("wb") as handle:
                        for chunk in res.iter_content(128*1024):
                            handle.write(chunk)
                if not matches(part,meta):
                    raise ValueError(f"{rel}: size/hash mismatch ({part.stat().st_size} bytes)")
                part.replace(dest)
                break
            except (requests.RequestException,ValueError) as e:
                print("retry",rel,str(e).split("?")[0],flush=True)
        else:
            raise RuntimeError(f"failed to fetch verified source {rel}")
        print(f"{rel} {meta['bytes']} bytes {meta['bytes']/(time.monotonic()-start)/1048576:.2f} MiB/s",flush=True)
    meta["sha256"]=sha256(dest.read_bytes()).hexdigest()

def main():
    with ThreadPoolExecutor(max_workers=5) as pool:
        if LOCK.exists():
            manifest=json.loads(LOCK.read_text(encoding="utf-8"))
        else:
            manifest={k:v for block in pool.map(metadata,REPOS) for k,v in block.items()}
        if set(manifest)!={n+"/"+p for n,(_,_,_,paths) in REPOS.items() for p in paths}:
            raise ValueError("manifest and release file list differ")
        list(pool.map(fetch,manifest.items()))
    if not LOCK.exists():
        LOCK.write_text(json.dumps(manifest,indent=2,sort_keys=True)+"\n",encoding="utf-8")
    print(f"verified {len(manifest)} files / {len(REPOS)} datasets / {sum(m['bytes'] for m in manifest.values())} bytes")

if __name__=="__main__":
    main()
