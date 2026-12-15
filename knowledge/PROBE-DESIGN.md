# probe 设计记录

`knowledge/probe.py` 是运行在本机的工件结构分析入口。它补的是目录层之下的一层：
`RE-BRAIN.md` 回答"这件事有什么工具"，probe 回答"我手上这个文件现在是什么结构"。
纯标准库、不联网、只读、输出有界，同输入两次输出逐字节一致。

## 索引行约束（实测来源）

`pi-ud/brain-index.py` 与 `pi-web/knowledge.ts` 的 `Brain` 决定了 `probe index` 的输出形状：

| 约束 | 取值 | 出处 |
|---|---|---|
| 域名 key | `^[\w.+-]{1,80}$` | `brain-index.py` `KEY` |
| 行形状 | 5 个字符串字段，另可附第 6 个别名字段 | Brain.index |
| 字段截断 | name 80、kind 24、purpose 200、url 200、tier 12 | `brain-index.py` `LIMITS` |
| url 字段 | 空串，或无 query、无 fragment、无 userinfo 的 https | `https_clean()` 与 `Brain.index` 正则 |
| 匹配 | 名称或别名优先，未命中时再查用途 | Brain.lookup() |
| 单次显示 | 按名称最多 6 条，按用途最多 4 条 | BRAIN_HITS、LEAD_HITS |

## 边界

- 只读输入文件，只写 stdout。不建临时文件，不落缓存。
- 单次读入上限 `--cap`（默认 48 MiB），超出部分标记 `truncated`，不静默按整文件结论。
- 解析器不做解释执行，不加载被分析文件的代码。
- 截断、错位、非容器输入一律降级为 `partial` 加原因，不抛异常给调用方。
