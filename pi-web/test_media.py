"""Local fixtures for explicit OCR, public media discovery and provider authorization."""

import io
import os
import unittest
from unittest.mock import patch
from PIL import Image, ImageDraw, ImageFont
from test_web import response
from network import WebError, request
import extract, media, research, worker


def png():
    buf = io.BytesIO()
    image = Image.new("RGB", (800, 180), "white")
    if os.name == "nt":
        ImageDraw.Draw(image).text(
            (10, 20), "中文识别 2026", font=ImageFont.truetype("msyh.ttc", 60), fill="black"
        )
    image.save(buf, format="PNG")
    return buf.getvalue()


class Media(unittest.TestCase):
    def test_links_only(self):
        doc = extract.document(response("""<main><img data-src="/a.png" alt="海报">
          <video><source src="clip.mp4"></video><a href="next">下一页</a>
          <img src="data:image/png;base64,x"><img src="/private?token=t"></main>"""))
        self.assertEqual([x["url"].split("/")[-1] for x in doc["links"]], ["next", "a.png", "clip.mp4"])
        self.assertIn("海报", doc["links"][1]["text"])

    def test_image_preview_only_when_supported(self):
        with patch.object(media, "request", return_value=response(png(), ctype="image/png")), patch.object(
            media, "ocr", return_value=("测试", "")
        ):
            r = worker.run(dict(action="open", url="https://example.org/", media=True))
            self.assertNotIn("preview", r["pages"][0])
            self.assertIn("不能凭此", r["pages"][0]["warning"])
            shown = media.inspect_media("https://example.org/", preview=True)
            self.assertTrue(shown["preview"].startswith("/9j/"))
            self.assertEqual(shown["lines"], ["测试"])

    def test_invalid_media(self):
        for bad in [-1, 90000, True, "5", float("nan")]:
            with self.assertRaises(ValueError):
                worker.run(dict(action="open", url="https://example.org/", second=bad))
        with patch.object(media, "request", return_value=response("网页")), self.assertRaises(WebError):
            media.inspect_media("https://example.org/")
        with patch.object(
            media, "request", return_value=response(png(), ctype="image/png")
        ), self.assertRaises(WebError):
            media.inspect_media("https://example.org/", second=2)

    @unittest.skipUnless(
        os.name == "nt" and os.environ.get("PI_WEB_TEST_OCR") == "1", "optional Windows OCR"
    )
    def test_windows_ocr(self):
        text, error = media.ocr(png())
        self.assertFalse(error)
        self.assertIn("中文识别", text)
        self.assertIn("2026", text)

    def test_opt_in_api(self):
        with patch.object(research, "EXA_KEY", "fixture-only"), patch.object(
            research,
            "request",
            return_value=response(
                '{"results":[{"url":"https://example.org/test","title":"Title","highlights":["Text"]}]}'
            ),
        ) as fetch:
            self.assertEqual(list(research.exa("test", 4))[0]["snippet"], "Text")
            self.assertEqual(fetch.call_args.args[0], "https://api.exa.ai/search")
        with self.assertRaises(WebError):
            request("https://example.org", exa={}, exa_key="fixture-only")
