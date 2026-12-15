"""Public, opt-in live reach check. No model, user prompts, credentials or browser."""

import json
import os
from argparse import ArgumentParser
from pathlib import Path
import re
from statistics import median
import sys
import time
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
CASES = [
    # Public query, optional domain scope, expected site, marker in the returned body.
    ("Hugging Face Qwen3-8B", "", "huggingface.co", "Qwen3"),
    ("Hugging Face datasets fineweb", "", "huggingface.co", "fineweb"),
    ("PyPI pydantic", "", "pypi.org", "pydantic"),
    ("npm vite", "", "npmjs.org", "vite"),
    ("GitLab gitlab-runner", "", "gitlab.com", "runner"),
    ("arXiv Attention Is All You Need", "", "arxiv.org", "attention"),
    ("Stack Overflow python yield keyword", "", "stackoverflow.com", "yield"),
    ("B站 离散数学", "", "bilibili.com", "离散数学"),
    ("AbortSignal", "developer.mozilla.org", "developer.mozilla.org", "AbortSignal"),
    ("小米", "www.ithome.com", "ithome.com", "小米"),
    ("京都 観光", "", "kyoto.travel", "京都"),
    ("GitHub vuejs/core", "", "github.com", "vue"),
]


def run(mode, module_dir, without_general):
    dest = ROOT / "benchmarks/local/web-breadth"
    dest.mkdir(exist_ok=True, parents=True)
    os.environ["PI_WEB_STATE"] = str(dest / "delays.sqlite3")
    os.environ.pop("PI_WEB_EXA_KEY", None)
    sys.path.insert(0, str(module_dir))
    import worker
    import research

    if without_general:
        # Simulate unavailable providers in this process only. Never write
        # artificial cooldowns into a live profile or clear a real service delay.
        original = research.ttl
        unavailable = {"exa", "exa-auth", "so", "bing", "ddg"}
        research.ttl = lambda key, *a, **kw: 60 if key in unavailable else original(key, *a, **kw)

    rows, hosts = [], set()
    for query, domain, expected, pattern in CASES:
        started = time.monotonic()
        result = worker.run(dict(action="research", queries=[query], count=3, engine=mode, domain=domain))

        def host(item):
            return urlsplit(item["url"]).hostname.removeprefix("www.")

        def target(item):
            return host(item) == expected or host(item).endswith("." + expected)

        pages = [p for p in result["pages"] if not p.get("metadataOnly") and
                 any(re.search(pattern, line, re.I) for line in p["lines"])]
        hosts.update(map(host, pages))
        row = dict(query=query, lead=any(map(target, result["results"])), body=any(map(target, pages)),
                   hosts=sorted(set(map(host, pages))), seconds=round(time.monotonic() - started, 2),
                   attempts=[t["engine"] + "/" + t["state"] for t in result["trace"]])
        rows.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    summary = dict(engine=mode, without_general=without_general, cases=len(rows), leads=sum(r["lead"] for r in rows),
                   bodies=sum(r["body"] for r in rows), hosts=len(hosts),
                   median_sec=round(median(r["seconds"] for r in rows), 2))
    print(json.dumps(summary), flush=True)
    (dest / (mode + "-" + str(time.time_ns()) + ".json")).write_text(
        json.dumps(dict(summary=summary, rows=rows), ensure_ascii=False, indent=2), encoding="utf8")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("engine", choices=("auto", "wide"))
    parser.add_argument("module_dir", type=Path, nargs="?", default=ROOT / "pi-web")
    parser.add_argument("--without-general", action="store_true")
    args = parser.parse_args()
    run(args.engine, args.module_dir.resolve(), args.without_general)
