"""Controlled V3 passage replay, not a model benchmark. No network, question or answer inputs."""

from hashlib import sha256
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import unicodedata
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "benchmarks/local/web-v3"
sys.path.insert(0, str(ROOT / "pi-web"))
import research


def baseline():
    file = DATA / "runtime/pi-web/research.py"
    if sha256(file.read_bytes()).hexdigest() != "d9b3a12305cade09d95befda532de91a06ac3c8af23fce7253387de187f50328":
        raise ValueError("V3 检索逻辑快照指纹不匹配")
    spec = importlib.util.spec_from_file_location("frozen_research", file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def samples():
    seen = set()
    for number in range(101, 201):
        data = json.loads((DATA / "records" / f"{number}.json").read_text(encoding="utf8"))
        for line in (s for e in data["events"] if not e["error"] for s in e["output"].splitlines()):
            if not re.match(r"^L\d+ ", line):
                continue
            body = unicodedata.normalize("NFKC", line.partition(" ")[2])
            year = re.search(r"(?<!\d)(?:19|20)\d{2}(?!\d)", body)
            phrase = re.search(r"[\u3400-\u9fff]{3,7}|[a-zA-Z]{5,16}", body)
            if len(body) < 70 or not year or not phrase or body in seen:
                continue
            seen.add(body)
            yield body, year[0], phrase[0]
            break


def measure(module, cases):
    results = {}
    for scenario in ("correct_first", "wrong_year", "wrong_phrase", "directory"):
        hits = reads = 0
        for text, year, phrase in cases:
            good, decoy = "https://example.org/report", "https://example.org/other"
            q = f'"{phrase}" {year}'
            order = [good, decoy] if scenario == "correct_first" else [decoy, good]
            if scenario == "directory":
                order = [decoy]
            leads = [dict(url=url, title=q, snippet=q, engine="fixture") for url in order]

            def read(url, **kwargs):
                lines, links = [text], []
                if url == decoy:
                    if scenario == "directory":
                        lines = ["资料索引 " * 25, q]
                        links = [dict(text=q, url=good)]
                    elif scenario == "wrong_phrase":
                        changed = re.sub(re.escape(phrase), "…", text, flags=re.I)
                        assert phrase.casefold() not in changed.casefold()
                        lines = [changed + " " + "—" * 70]
                    else:
                        lines = [text.replace(year, "1901" if year != "1901" else "1902")]
                return dict(url=url, title=q, lines=lines, links=links)

            with patch.object(module, "search", return_value=(leads, [])), patch.object(module, "report"), \
                    patch.object(module, "CrawlPolicy"), patch.object(module, "read", side_effect=read) as fetch:
                data = module.research([q], 2, search_only=True)
                hits += int(bool(data["pages"]) and data["pages"][0]["url"] == good)
                reads += fetch.call_count
        results[scenario] = dict(top1=hits, reads=reads)
    return results


if __name__ == "__main__":
    os.environ.pop("PI_WEB_STATE", None)
    cases = list(samples())
    if not cases:
        raise ValueError("没有可复用的正文")
    before, after = measure(baseline(), cases), measure(research, cases)
    print(json.dumps(dict(samples=len(cases), frozenV3=before, current=after), indent=2))
    assert after["correct_first"] == dict(top1=len(cases), reads=len(cases))
    for name in ("wrong_year", "wrong_phrase", "directory"):
        assert after[name]["top1"] > before[name]["top1"]
        assert after[name]["reads"] <= 2 * len(cases)
