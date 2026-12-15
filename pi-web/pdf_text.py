"""Runs in the selected conda interpreter with pypdf. No file writes."""

import json
import sys
from io import BytesIO
from pypdf import PdfReader

doc = PdfReader(BytesIO(sys.stdin.buffer.read()))
if doc.is_encrypted:
    raise ValueError("加密文档需要解密后的公开副本")
start = int(sys.argv[1])
count = len(doc.pages)
if not 1 <= start <= count:
    raise ValueError(f"有效页码为 1 至 {count}")
out = []
end = start - 1
size = 0
for n in range(start, min(count, start + 19) + 1):
    text = doc.pages[n - 1].extract_text() or ""
    end = n
    out.append(f"[PDF 第 {n} 页]\n" + text[:150000])
    size += len(text)
    if size >= 140000:
        break
if not size:
    raise ValueError("这些页面没有文本层，扫描件需要 OCR")
print(
    json.dumps(
        dict(
            title=str((doc.metadata or {}).get("/Title") or ""),
            text="\n".join(out),
            pageStart=start,
            pageEnd=end,
            pages=count,
        ),
        ensure_ascii=False,
    )
)
