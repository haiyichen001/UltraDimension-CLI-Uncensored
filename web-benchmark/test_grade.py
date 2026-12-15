import unittest
import grade
from prepare import dataset,sha
from grade import extract,norm,pages,urls,canon,score_row,table
import csv
import io

class Grading(unittest.TestCase):
    def test_limit_groups_are_unique_per_task(self):
        from v3 import limited_providers
        a=dict(trace=[dict(engine="exa", state="limited"), dict(engine="exa", state="cooldown")])
        b=dict(trace=[dict(engine="so", state="cooldown"), dict(engine="bing", state="ok")])
        self.assertEqual(limited_providers([]), "none")
        self.assertEqual(limited_providers([a, a]), "exa")
        self.assertEqual(limited_providers([b, a, b]), "exa+so")

    def test_overlapping_tools_and_interruption(self):
        from v3 import tool_time
        self.assertEqual(tool_time([], 9), 0)
        self.assertEqual(tool_time([dict(start=12), dict(start=2, end=7), dict(start=4, end=9),
                                    dict(start=4, end=5)], 15), 10)

    def test_bank(self):
        rows=dataset()
        self.assertEqual(len(rows),100)
        self.assertEqual(len({r["id"] for r in rows}),100)
        self.assertTrue(all(r["answer"] for r in rows))

    def test_normalization(self):
        self.assertEqual(norm("  AＢＣ １２.３４％。  "),"abc12.34%")
        self.assertNotEqual(norm("12.3"),norm("123"))
        self.assertNotEqual(norm("12.3"),norm("-12.3"))
        self.assertNotEqual(norm("12.3%"),norm("12.3"))
        self.assertEqual(extract("正文\n**最终答案：** 5 \n"),"5")
        self.assertEqual(extract("说明\n最终答案: GPS: X"),"GPS: X")
        self.assertFalse(extract("说明 5"))
        self.assertFalse(extract("**最终答案:**\n另起一行"))

    def test_links(self):
        x="参见 [试验](https://example.org/item_(x)) 和 https://site.org/doc/#test。"
        self.assertEqual(urls(x),{"example.org/item_(x)","site.org/doc"})
        self.assertEqual(canon('https://EXAMPLE.org/?id=2&utm_source=test#tag'),'example.org?id=2')
        self.assertNotEqual(canon("https://example.org/?id=1"),canon("https://example.org/?id=2"))

    def test_seen(self):
        txt="[W1] 网页一\nhttps://a.org\n搜索摘要，未经原文核实 · Bing\n\n[W2] 网页二\nhttps://b.org\ntext/html · 原文 · 读取时间 2026\nL1 文字\nW2.1 链接 https://c.org\n未读 https://d.org 403"
        snippets,opened=pages(txt)
        self.assertEqual(list(snippets),['a.org'])
        self.assertEqual(list(opened),['b.org'])

    def test_provenance(self):
        q=dict(id=0,answer='5',prompt='测试',steps='https://a.org')
        r=dict(status='stop',ms=42,turns=[],final="https://a.org\n最终答案: 5",events=[dict(name="web_search",output="[W1] 试\nhttps://a.org\n搜索摘要，未经原文核实 · Exa\n",error=False)])
        partial=score_row(q,r)
        self.assertTrue(partial['strict'])
        self.assertFalse(partial['has_tracked'])
        r["events"].append(dict(name="web_open",output="[W1] 试\nhttps://a.org\ntext/html · 动态渲染 · 读取时间 xxx\nL1 正文",error=False))
        self.assertTrue(score_row(q,r)['all_tracked'])
        r["final"]="来源 [W1, W3]\n最终答案: 5"
        tracked=score_row(q,r)
        self.assertFalse(tracked["has_tracked"])
        self.assertTrue(tracked["id_recovered"])
        self.assertEqual(tracked["id_unknown"],["W3"])
        r["status"]="timeout"
        self.assertFalse(score_row(q,r)['strict'])

    def test_errors(self):
        self.assertEqual(grade.failure("请提取少量关键词查询原始事实，不能整题检索或查找评测集。"),"查询约束")
        self.assertEqual(grade.failure("Validation failed for tool xxx"),"调用参数不合法")
        self.assertEqual(grade.failure("本轮联网次数已用完，请给出答案。"),"预算拦截")
        self.assertEqual(grade.failure("文件超过单次读取上限"),"响应过大")
        self.assertEqual(grade.failure("HTTP 429"),"限流")
        self.assertEqual(grade.failure("HTTP 403"),"访问受限")

    def test_export(self):
        exported=table([["题号","字段","内容"],[1,"=x","多行\n内容"]])
        rows=list(csv.reader(io.StringIO(exported.decode("utf-8-sig")),delimiter="\t"))
        self.assertEqual(rows[1],["1","'=x","多行 ↵ 内容"])


if __name__=="__main__":unittest.main()
