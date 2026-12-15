"""Offline tests. No desktop access required."""
import os
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import tab
import worker
from network import WebError

URL = "https://example.org/story"


class Item:
    def __init__(self, kind="TextControl", name="", children=(), **props):
        self.ControlTypeName = kind
        self.name = name
        self.IsOffscreen = self.IsPassword = self.IsKeyboardFocusable = False
        self.AriaRole = ""
        self.GetChildren = Mock(return_value=children)
        self.GetValuePattern = Mock(return_value=SimpleNamespace(Value=URL))
        self.GetRuntimeId = Mock(return_value=[1, 2])
        vars(self).update(props)

    @property
    def Name(self):
        if self.name == "NEVER READ":
            raise AssertionError("attempted to read a protected control")
        return self.name


def doc(*children, title="已加载的文章"):
    return Item("DocumentControl", title, children)


class ReadTab(unittest.TestCase):
    def test_text_only(self):
        secret = Item(name="NEVER READ")
        blocked = [Item(kind, "NEVER READ", [secret]) for kind in
                   ["EditControl", "DocumentControl", "ComboBoxControl", "ButtonControl"]]
        blocked.extend([Item(name="NEVER READ", IsPassword=True),
                        Item("GroupControl", children=[secret], IsKeyboardFocusable=True),
                        Item("GroupControl", children=[secret], AriaRole="form")])
        result = tab.snapshot(doc(*blocked, Item(name="这段文字可读")), URL, float("inf"))
        self.assertEqual(result["lines"], ["这段文字可读"])
        self.assertTrue(result["browserTab"] and result["scoped"])
        for item in blocked:
            item.GetChildren.assert_not_called()

    def test_origin_and_path_before_and_after_read(self):
        node = doc(Item(name="data"))
        for other in [URL + "2", "https://example.org.other.org/story", URL + "?id=2"]:
            with self.assertRaises(WebError):
                tab.snapshot(node, other, float("inf"))
        node.GetChildren.assert_not_called()
        node.GetValuePattern.side_effect = [SimpleNamespace(Value=URL), SimpleNamespace(Value=URL + "2")]
        with self.assertRaises(WebError):
            tab.snapshot(node, URL, float("inf"))

    def test_no_frames_or_challenges(self):
        parent = doc(doc(Item(name="child")))
        self.assertIs(tab.selected_document(Item("WindowControl", children=[parent])), parent)
        with self.assertRaises(WebError):
            tab.snapshot(parent, URL, float("inf"))
        for title, body in [("Just a moment...", "wait"), ("登录", "账号"), ("页面", "Verify you are human"),
                            ("页面", "验证您是真人"), ("404", "missing")]:
            with self.assertRaises(WebError):
                tab.snapshot(doc(Item(name=body), title=title), URL, float("inf"))

    def test_scope_and_evaluation(self):
        for value in ["file:///tmp", "http://example.org", "https://localhost", "https://a.local",
                      "https://127.0.0.1/", "https://example.org/login", URL + "#private", URL + "?token=one"]:
            with self.assertRaises(ValueError):
                tab.target(value)
        self.assertEqual(tab.target(URL + "?id=15"), URL + "?id=15")
        with patch.dict(os.environ, {"PI_WEB_BENCH": "v2"}), patch.object(tab, "read_tab") as read:
            with self.assertRaises(ValueError):
                worker.run({"action": "tab", "url": URL})
            read.assert_not_called()
