"""Score the fetched text independently of the search snippet. No model or external calls."""

import re
import unicodedata
from urllib.parse import urlsplit, unquote

from network import clean_url, origin
from retrieval import excluded, terms


def normalize(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def constraints(query):
    text = re.sub(r"(?i)(?<!\S)site:\S+", "", normalize(query))
    phrases = re.findall(r'["“]([^"”\n]{2,80})["”]', text)
    years = re.findall(r"(?<!\d)(?:19|20)\d{2}(?!\d)", text)
    anchors = list(dict.fromkeys(phrases + years))[:8]
    text = re.sub(r"官方文档|官方网站|官网|原文|查找|请问|是多少|有哪些|多少|开源项目|开源仓库|"
                  r"\b(?:the|of|and|for|in|on|a|an|is|to|what|how|official|docs?|documentation|github|hacker news)\b",
                  " ", text)
    return terms(text) - set(years), anchors


def assess(spec, lines):
    """Use local co-occurrence for ranking. Presence alone is never a factual verdict."""
    words, anchors = spec
    seen, found = set(), set()
    best = 0
    for line in lines:
        text = normalize(line)
        matches = words & terms(text)
        present = {a for a in anchors if a in text and
                   (not a.isdigit() or re.search(r"(?<!\d)" + a + r"(?!\d)", text))}
        seen.update(matches)
        found.update(present)
        best = max(best, (len(matches) + 2 * len(present)) / max(1, len(words) + 2 * len(anchors)))
    coverage = len(seen) / len(words) if words else 1
    missing = [a for a in anchors if a not in found]
    if words and coverage < 0.35:
        missing.append("主题词不足")
    score = (0.55 * coverage + 0.45 * best) / (1 + len(missing))
    return score, missing


def evaluate(page, specs):
    # Navigation captions can contain the entire query while offering no evidence.
    labels = {link["text"].strip() for link in page["links"]}
    lines = [line for line in page["lines"] if line.strip() not in labels]
    page["gaps"] = {}
    scores = {}
    for i in page["queryIds"]:
        score, gaps = assess(specs[i], lines)
        if page.get("metadataOnly"):
            score, gaps = 0, ["仅出版元数据"]
        if gaps:
            page["gaps"][i] = gaps
        scores[i] = score
    return scores


def next_link(page, spec, known):
    """One navigation step, same origin, direct document links only."""
    if not any(spec):
        return None
    best, link = 0.0, None
    for item in page["links"]:
        try:
            url = clean_url(item["url"])
        except ValueError:
            continue
        parts = urlsplit(url)
        path = unquote(parts.path)
        if (origin(url) != origin(page["url"]) or url in known or url == page["url"] or parts.query
                or excluded(url) or re.search(r"[?\\#%]|\.\.|(?:^|[/_.-])(?:login|logout|sign[-_]?in|sign[-_]?out|"
                    r"signup|auth|delete|remove|cart|checkout|unsubscribe|subscribe|reset|confirm|action|edit|admin|"
                    r"account|download)(?:[/_.-]|$)|\.(?!html?$|pdf$|txt$|aspx?$|php$)[a-z0-9]{1,8}$", path, re.I)):
            continue
        score, missing = assess(spec, [item["text"]])
        if not missing and score >= 0.50 and score > best:
            best, link = score, dict(url=url, title=item["text"][:240], engine="站内链接",
                                     snippet="从已读页面发现的链接，需另读正文。", via=page["url"])
    return link


def select_pages(pages, scores, target, covered):
    """Give each sub-question a chance before spending the remaining slots on duplicates."""
    chosen, pool = [], list(pages)
    while pool and len(chosen) < target:
        def priority(page):
            fresh = set(page["queryIds"]) - page["gaps"].keys() - covered
            return bool(fresh), not bool(page["gaps"]), max(scores[page["url"]].values(), default=0)

        winner = max(pool, key=priority)
        chosen.append(winner)
        pool.remove(winner)
        covered.update(set(winner["queryIds"]) - winner["gaps"].keys())
    return chosen
