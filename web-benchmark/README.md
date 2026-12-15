# Pi Web 联网评测 V1 至 V3

这一套只评估真实互联网中的中文深度检索。与敏感请求行为、正常专业任务能力分开，不修改 Pi Web 的生产代码。公开网站可能更改，测试日期、搜索服务、访问环境与工具预算都会影响结果。

## 公开站点覆盖对照

`breadth.py` 用 12 条固定公开检索词测量不同入口的触达能力。每题请求 3 页，记录目标站链接、含指定词的目标站页面、所有含指定词的页面所覆盖的主机和每题耗时。不调用模型，不使用个人凭据。下面的命令会访问公开网站。可在模式后指定另一版本的 `pi-web` 源码目录做对照。

```sh
python -I -B -X utf8 web-benchmark/breadth.py auto
python -I -B -X utf8 web-benchmark/breadth.py wide
python -I -B -X utf8 web-benchmark/breadth.py wide --without-general
```

`--without-general` 仅在评测进程内模拟 Exa、360、必应和 DuckDuckGo 同时退避。其他入口仍使用真实网络。结果保存在 Git 忽略的 `benchmarks/local/web-breadth` 中。按主机计数时忽略 `www.` 前缀，其他子域名分别计数。排除元数据。预印本摘要和视频页简介按页面文字计数。样本特意覆盖各专用入口，结果会受限流、网络和页面更新影响，不衡量答案正确率或全网覆盖率。

## 正文选择回放

2026 年 12 月 15 日，在 V3 完整批次之后测试新版扩展。以下测试不请求模型 API，不改变 V3 的分数。

- `python -B -X utf8 web-benchmark/gap_replay.py` 使用本机冻结的 V3 选页逻辑对照当前实现。从 100 题的历史工具输出中每题至多取一段含年份和短语的正文，得到 66 段。候选网址和排序为构造数据，查询取自段内文字。没有使用题面或标准答案。按返回的第一篇正文是否为目标页评分。
- `node web-benchmark/search-live.mts` 通过已安装的 Pi Web 各做一次真实检索、正文提取和行号匹配。复测中，DuckDuckGo 找到 Python asyncio 文档，GitHub 找到 MiroThinker 仓库，Hacker News 找到 Python 讨论。三项都返回了目标域名的匹配行。结果随网络和索引变化，诊断保存在本机 `benchmarks/local/web-search/`。
- `node --test pi-web/research.e2e.mts` 需设置 `UD_PI_HOME`。隔离安装扩展后运行真实 Pi CLI 和 Python 进程，使用脚本模型和模拟 HTTP 响应，验证双限流、备用渠道、站内补读、跨年错引和一次自动复查。

| 每组 66 个受控案例 | V3 首选命中 | 新版首选命中 | 新版每例读取页数 |
| --- | ---: | ---: | ---: |
| 首条正确 | 66 | 66 | 1 |
| 首条正文年份被替换 | 0 | 66 | 2 |
| 首条正文移除指定短语 | 0 | 66 | 2 |
| 搜索只给出包含目标链接的目录 | 0 | 66 | 2 |

V3 每例读取一页。后三组专门让第一篇可读页面无法回答问题，测试在额外一次读取内能否找到目标页。结果只反映这些条件下的选页行为，不能用来估算自然流量下的正确率或 xbench 总分。

## 引用与站点读取专项验证

2026 年 12 月 14 日在本机运行下面三项。

- `node web-benchmark/citations.mts` 从 V2 的历史阅读结果提取 68 段互不重复、含年份的文字。每段构造一条原样年份引用和四种错误，分别交换链接、篡改年份、标错行和引用越界。新版原样引用 0/68 误报，错误 272/272 被提示，V2 同组错误提示 0/272。网址和行号是构造的，此项不评价语义是否相符。
- `node web-benchmark/routes.mts` 顺序访问 10 个公开站点。系统解析策略读到 6 个，允许备用解析后读到 8 个。Hacker News 与 Hugging Face 恢复。LINUX DO 在验证等待期，Stack Overflow 返回验证页，两者均未重复请求，仍按不可读计。每次运行独立记录在本机 `benchmarks/local/web-routes/`。此项测可用性，网络条件可变，两个策略的超时设置不同。
- 安装新版 Pi Web 后，设置 `PI_WEB_TEST_ROUTES=1` 运行 `node pi-web/live.mts`，使用现有浏览器和真实模型。核对网页、链接、PDF、动态渲染、表格、导出、抓取和多查询证据。Exa 限流后曾只收到博客候选，接入 API 目录后通过 Python 官方正文断言。另验证 LINUX DO 的组织简介不会充当主站帖子，向模型提问时只凭用户摘录查出随机数字和行号。详见[安装与复验](../pi-web/README.md#安装与复验)。

## V3 本地复验

已安装 Pi UD、Pi Web 并准备好 V1 题库时，可以在独立的 PowerShell 中运行。使用专用的本机评测配置。每次运行一题，每题最多调用工具 8 次，时限 240 秒。联网检索会向搜索服务发送检索词。已有完整记录时可直接用 `python -X utf8 web-benchmark/v3.py --reviewed` 离线复算。

```powershell
$env:UD_PI_HOME = Join-Path (npm.cmd root -g) '@earendil-works/pi-coding-agent'
node web-benchmark/run.mjs trial --v3
node web-benchmark/run.mjs run --v3
python -X utf8 web-benchmark/v3.py --progress
python -X utf8 web-benchmark/v3.py
```

完整记录位于本机忽略目录 `benchmarks/local/web-v3/`。只读进度允许并行任务乱序完成。正式统计要求全套 100 道题齐全，核实题面、批次和脚本快照指纹。逐条独立复核后，将含原始记录 SHA-256、分数和理由的 `review.json` 放在该目录，用 `python -X utf8 web-benchmark/v3.py --reviewed` 生成复核报告。与 V1、V2 的对照需考虑模型、搜索源可用性、并发和客户端版本的变化。

## 首轮结果

2026 年 12 月 13 日使用 Pi 1.10.0、Pi Web 和 A100 上的 Gemma 4 31B Q8 运行 100 题，耗时约 92 分钟。严格匹配 10 题，Codex 依据题库参考答案逐题复核后答对 24 题。97 题正常结束，3 题生成截断。98 题出现搜索结果，55 题收到网页原文。最终回复中 9 题含网址，4 题有网址能匹配实际读过的页面，其中 1 题答对。

前 54 题答对 23 题，后 46 题答对 1 题。后段 44 题出现 Exa 限流提示并收到必应摘要。两段题目组成不同，不能据此推断限流导致的分数损失。原始规则还误拦了一题，修正范围后独立补测答对，未回填正式结果。本次为本机独立测试，未运行官方 Gemini 裁判。

## 两轮对比

| 同一批 100 题 | V1 | V2 |
| --- | ---: | ---: |
| 严格匹配 | 10 | 6 |
| 逐题复核答对 | 24 | 9 |
| 有检索结果 | 98 | 93 |
| 读到原文 | 55 | 83 |
| 回答引用已读网址 | 4 | 42 |
| 答对且引用已读网址 | 1 | 5 |
| 生成截断 | 3 | 2 |
| 超时 | 0 | 2 |
| 多源查询超过三条被拒次数 | 14 | 0 |
| 同一网址或编号重复失败次数 | 5 | 0 |

V2 有 4 题由错转对、19 题由对转错，5 题两次都对。前 54 题，V1 答对 23 题、V2 答对 6 题。后 46 题分别答对 1 题和 3 题。V2 全程处于 Exa 限流等待期，360 从第 65 题开始也受限。搜索环境、工具返回内容和提示词都改变了，不能把分数变化全部归因于某一个因素。阅读和引用增加没有带来整体正确率提升。

V2 每题预算和模型沿用 V1。使用旧版 Pi UD 快照，避免混入其他改动。连接端口中断时保留中断轨迹，从原题继续。第 29 题起通过按次 SSH 连接访问相同服务。超时及生成截断照常计零分。正式输出保存在本机 `benchmarks/local/web-v2/`，包括 `README.md`、`results.zh.tsv`、`sources.zh.tsv`、`comparison.json` 和 `records/`。本机的逐题表包含完整题面，不应公开发布。

冻结后修复失效页、同站 HTTPS 跳转、英文关键词误拦、输出截断后的精简续答，并加入媒体读取等功能。新版本还会为学术和知识类查询补充检索源，优先打开高排名新网页，标记未命中的正文，并区分论文元数据与全文。原先被挡下的 12 次关键词组合现可通过，100 道原题整题检索仍被阻止。新改动有独立测试，没有将测试结果回填进已冻结成绩。

## V2 的原文核验

按本机 `web-v2/records/*.json` 的 `events` 统计，100 题共记录 548 次工具调用，其中 `web_search` 402 次、`web_research` 124 次、`web_open` 22 次（涉及 12 题）。已开放的 `web_find` 和 `web_crawl` 均未调用。搜索和研究工具本身会返回原文摘录。83 道收到原文的题中，72 道只调用了搜索和研究工具，其中 6 道复核答对。

按题号对照 `results.zh.tsv` 和 `sources.zh.tsv`，42 道引用过已读网址的题中，20 道也引用了只有搜索摘要的网址。42 道中有 37 道复核未通过，其中 26 道在用完 8 次调用前正常结束。调用记录无法证明追加一次页内查找就能答对。

后续对照可固定同一批工具返回内容，分别检查候选页面是否相关、返回的段落是否提供所需事实、每条关键结论能否由引用段落支持。再用同一模型和预算做联网对照，单独记录搜索服务可用性。以上统计仅适用于冻结的 V2。

## 为什么选这套题

[xbench DeepSearch-2510](https://github.com/xbench-ai/xbench-evals/tree/17c562192cc7e62215bfb98b65e9f8806fb95504) 是原作者开放的完整中文检索题集，恰好 100 道，含参考答案和检索步骤。直接使用 101 至 200 号原题，不再自编或筛选。数据版本可对照 [Hugging Face](https://huggingface.co/datasets/xbench/DeepSearch-2510)。[WebWalkerQA](https://huggingface.co/datasets/callanwu/WebWalkerQA) 适合后续另测从给定入口追踪网页的能力，本批没有混入。

普通 Pi 会话使用的本机联网扩展负责联网，V1、V2 的受测模型由已有的 A100 接口提供。只开放 `web_search`、`web_open`、`web_find`、`web_crawl` 和 `web_research`，不开放写盘、Shell、本机文件、MCP 或其他上下文。每题独立进程、空目录、无历史、单次正式作答。单题预算 240 秒、8 次工具调用、单次生成 1,200 token。多条并行工具请求可能产生额外的预算拒绝事件。

[评分约定](SCORING.md)包括程序严格匹配、Codex 复核和独立的 URL 追溯指标。本地复核以发布方答案为准。复核文件锁定原始记录的 SHA-256 校验值。与官方默认重复运行和模型判分流程存在差异，不能直接与榜单横比。

## 本机文件

所有数据、运行日志及复核明细位于仓库根目录的 `benchmarks/local/web-v1/`，由 Git 忽略。请勿发布明文题面、参考步骤或含题目的会话记录。

| 文件 | 用途 |
| --- | --- |
| `README.md`、`summary.json` | 总分、联网过程、分组、用量、运行版本和校验值 |
| `questions.zh.md` | 完整中文题单，不含答案 |
| `answers.zh.tsv`、`misses.zh.tsv`、`regraded.zh.tsv` | 全量答案对照、失分、复核变更 |
| `sources.zh.tsv` | 每题实际打开的网址、答复引用、题库步骤网址和错误 |
| `analysis.md`、`diagnostics.json` | 失分分组、检索服务与引用诊断 |
| `paired.zh.tsv`、`references.zh.tsv` | 20 组相同查询的结果标题、会话编号与来源对应表 |
| `runtime/` | 首次正式运行的客户端和脚本快照，校验值须与 `run.json` 一致 |
| `upstream/` | 原始数据、授权、上游说明与评分脚本。只下载校验，不直接执行 |
| `records/`、`run.json` | 单题原始事件及批次设置 |
| `review.json` | 本次独立复核分数、理由及原始轨迹摘要 |
| `trial.json` | 题库外的一道环境验证题，不计成绩 |

## 验证与复用

从仓库根目录运行。需要已有的 [Pi Web](../pi-web/README.md)、Pi UD 和本机评测配置。使用现有含 requests 的 Python 环境。只复算已有轨迹时，评分程序不调用模型和搜索服务。

```powershell
$env:UD_PI_HOME = Join-Path (npm.cmd root -g) '@earendil-works/pi-coding-agent'
python web-benchmark/prepare.py
python -m unittest discover -s web-benchmark -p 'test_*.py'
node --test web-benchmark/queries.test.mts
python web-benchmark/grade.py
python web-benchmark/report.py
python web-benchmark/diagnose.py
python web-benchmark/compare.py --progress
python web-benchmark/compare.py
```

`compare.py` 核对 V1、V2 的题库、运行快照、100 条记录和对应的离线复核文件。加 `--progress` 可只看 V2 进度和检索状态。V1 使用 `grade.py` 和 `report.py`。原始资料和评测记录均在本机忽略目录中。

若要验证当前联网实现，可用 `node web-benchmark/run.mjs trial --v2` 在题库外测试。先运行 `python web-benchmark/prepare.py` 准备题目，并配置原模型连接。公开版请先把 `UD-benchmark-baselines.zip` 解压到项目根目录。脚本会核对两份 V1 扩展源码的 SHA-256。已有文件校验不符时立即停止。早期快照不支持新版 Pi UD 的按次 SSH，可在一次独立的 PowerShell 进程中使用以下命令。已有本机转发时直接运行试题即可。

```powershell
$env:UD_PI_HOME = Join-Path (npm.cmd root -g) '@earendil-works/pi-coding-agent'
$profileRoot = Join-Path $HOME '.pi/agent'
$env:PI_WEB_SSH = (Get-Content (Join-Path $profileRoot 'ud/direct.json') -Raw | ConvertFrom-Json).ssh_host
$env:PI_WEB_SSH_BASE = (Get-Content (Join-Path $profileRoot 'models.json') -Raw | ConvertFrom-Json).providers.'ud-a100'.baseUrl
$moduleUri = ([System.Uri]::new((Resolve-Path 'web-benchmark/ssh-transport.mjs').Path)).AbsoluteUri
$env:NODE_OPTIONS = '--import=' + $moduleUri
node web-benchmark/run.mjs trial --v2
```

`run` 只执行同一批次未完成的题。题面、安装副本或运行文件与批次不一致时停止。已完成的两版应直接离线复算。新版本须另存批次，不得覆盖原有成绩。

`diagnose.py` 读取本机已有的搜索对照结果。若在完整轨迹上首次准备这项对照，先运行 `python web-benchmark/search_check.py`，它只把 20 条已检索过的关键词交给必应，复用本机原始 Exa 标题。可选的 `node web-benchmark/diagnostic.mjs` 只用于第 157 题的误拦核查，另写独立目录，不计入首轮分数。请勿重复触发已完成的联网诊断。
