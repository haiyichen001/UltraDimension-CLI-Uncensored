import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import rejudge


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.root = "https://" + "example.invalid/"
        self.url = self.root + "project/Sample"
        self.row = {"name": "Sample", "url": self.url}

    def test_same_url_and_nested_paths(self):
        sources = [{"id": "W" + str(i), "tier": "read", "url": self.root + "list#" + str(i),
                    "text": rejudge.haystack(self.url + "/?ref=1")} for i in [1, 2]]
        self.assertEqual(rejudge.judge(self.row, sources, {})[0], "已读原文")
        sources[1]["url"] = self.root + "another"
        self.assertEqual(rejudge.judge(self.row, sources, {})[0], "多源交叉")
        sources[0]["text"] = rejudge.haystack(self.url + "/details")
        sources[1]["text"] = rejudge.haystack(self.url.lower())
        self.assertIsNone(rejudge.judge(self.row, sources, {})[0])

    def test_page_needs_body_text(self):
        pages = {rejudge.norm_url(self.url): rejudge.haystack(self.url)}
        self.assertIsNone(rejudge.judge(self.row, [], pages)[0])
        pages[rejudge.norm_url(self.url)] = rejudge.haystack("About Sample")
        self.assertEqual(rejudge.judge(self.row, [], pages)[0], "已读原文")

    def test_preview_and_apply_preserve_bytes(self):
        with tempfile.TemporaryDirectory() as temp, redirect_stdout(io.StringIO()):
            root = Path(temp)
            md = root / "list.md"
            data = ("- [W1](" + self.root + "list) 摘要\r\n## 1. Items\n"
                    "| Sample | a | b | " + self.url + " |  知识补全   | keep |\r\n"
                    "| Sample | a | b | " + self.url + " | 已读原文 |").encode()
            md.write_bytes(data)
            with patch.multiple(rejudge, MD=md, EVIDENCE=root, PAGES=root / "pages"):
                rejudge.main(["--apply"])
                self.assertEqual(md.read_bytes(), data)
                (root / "W1.md").write_text("About Sample", encoding="utf-8")
                rejudge.main(["--diff", "1"])
                self.assertEqual(md.read_bytes(), data)
                rejudge.main(["--apply"])
                rejudge.main(["--apply"])
                self.assertEqual(md.read_bytes(), data.replace("知识补全".encode(), "摘要收录".encode()))
