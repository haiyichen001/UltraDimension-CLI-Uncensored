---
name: ud-research
description: 多轮深度调查、论文或技术资料交叉核对。复用 Pi Web 与 research_checkpoint。
---
先拆分可分别验证的问题，列出目标时间、对象、单位和反例。仅使用可公开的查询词。
用 web_research 或 web_search 寻找候选，再用 web_open 和 web_find 阅读原文。检索摘要和出版元数据不能充当全文证据。
若缺少 Pi Web，说明缺少联网来源，限定在用户提供的资料内作答。读取网页后只使用网页工具和本地统计 research_checkpoint。若还需独立复核，先汇报证据，等用户在新一轮要求复核。
按问题选择 quick、standard、deep 或 exhaustive，最少分别检索 1、2、3、5 轮，目标分别为 3、5、10、15 个独立来源。镜像或转载按原始来源去重。
每轮用 research_checkpoint 记录已回答的问题、置信度、独立来源数量、矛盾和缺口。根据 CONTINUE 指出的薄弱点补查，PROCEED 仅表示可以汇总。
检查引用是否真的支持结论，列出原文链接、页码或行号。未解矛盾和无法访问的资料如实标注。预算、用户中止、离线和工具权限优先于继续搜索。
