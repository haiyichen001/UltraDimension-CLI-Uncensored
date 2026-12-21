# Pi Web 联网与数据采集

Pi Web 给本机 Pi 增加八个工具。打开新会话即可使用。已有会话输入 `/reload`，然后用 `/web status` 确认。扩展独立于 Pi UD，不改模型、端口和评测逻辑。联网由运行 Pi 的电脑执行，当前模型负责理解问题、决定下一次调用和组织答案。选择云端模型时，工具返回内容会随会话发送到网关。

## 搜索与错误信息的隐私检查

搜索词含本机路径、内网地址或常见凭据时，Pi Web 会在调用搜索服务前拒绝请求。打开网页和跟随跳转时会重新检查查询参数，包括经过一次或两次网址编码的常见凭据名。遇到提示时，请改用去掉临时签名和登录信息的公开链接。

错误详情会隐藏常见的认证信息、私钥片段、用户目录和内网地址。检查基于格式匹配，不能识别所有敏感内容，也不会改写网页正文。分享工具输出前仍需检查内容。

### 离线兼容性测试

[`http_compat`](http_compat) 保留九组 HTTP 样本，用于检查请求头、TLS 协商、时序边界和档案读写。部分字段是推测值，不能据此认定流量与真实浏览器一致。测试通过内存完成握手，无需端口或外部站点。样本和模拟代码仅用于测试，不进入安装包。实际请求继续使用 Pi Web 的客户端标识、证书验证、地址检查和站点访问间隔。

在 `pi-web` 目录下使用项目的 Python 环境和 OpenSSL 命令运行以下检查。

```sh
python -B -m unittest test_egress
python -B -m unittest discover -s http_compat/tests
```

## 扩大公开网页覆盖面

用 `/web wide 开源 语音识别` 进行一次广搜。`/web mode wide` 在本次会话持续启用广搜，`/web mode auto` 恢复自动选择。普通检索会识别明确的来源名称，如 `/web search Hugging Face Qwen3-8B`。也可以用 `/web search --engine hf Qwen3-8B` 单独查询一个索引。

| 检索入口 | 适用范围 |
| --- | --- |
| `wide` | 每个检索词最多选择六个入口，同时查询最多四个。按相关性合并，优先从不同主机读取。保留 GitHub 仓库范围和指定域名 |
| `site` | 按指定域名直接找公开链接，搜索词留在本机，实际请求仍会暴露所访问的页面路径 |
| `hf`、`datasets` | Hugging Face 的模型卡、数据集卡，跳过标记为私有、停用或受限的结果 |
| `arxiv`、`openalex` | 预印本摘要页、开放获取论文链接。读到摘要不代表已核验全文 |
| `stack`、`gitlab` | 经公开接口读取 Stack Overflow 问题和最多两条高票回答，或读取 GitLab 公开项目 README |
| `pypi`、`npm` | 按准确包名直达 PyPI 项目，查询 npm 注册表。npm 包元数据不计为已核实源码 |
| `bili`、`yahoojp` | 哔哩哔哩公开视频页文字、日本地区搜索结果。视频页文字不代表已观看视频 |

`/web site developer.mozilla.org,docs.python.org AbortSignal` 可同时查看最多四个域名。每站从 robots.txt 声明的站点地图、默认 sitemap.xml 或首页公开的 RSS/Atom 发现页面。每站每次最多尝试四个索引或首页地址，支持一层子地图和受大小限制的 gzip 文件。索引查找只跟随同主机、无查询串的 HTTPS 链接，遵循访问限制。未命中可能是索引不完整、网址缺少关键词或页面需要登录。

模型可用 `web_research(queries=["开源 语音识别"], engine="wide")` 读取多篇，或 `web_search(query="AbortSignal", engine="site", domain="developer.mozilla.org")` 定向查找。广搜会将公开关键词交给更多服务，可能比自动模式慢。来源受限时保留提示，入口数量和候选主机数不代表已读原文数量。参见[公开站点覆盖对照](../web-benchmark/README.md#公开站点覆盖对照)。

## 核对多条线索

默认 `/web mode auto` 下，`web_search` 先找一篇相关原文，`web_research` 对每条查询尽量取得两个可用引擎的结果。可以在会话内切换模式。

多问题检索最多同时处理四个问题，某项结束后立即接下一项。深度自动检索并行请求优先级最高的两家引擎，仍按来源优先级合并。每个检索进程对同一引擎同时最多发出两个请求，排队请求会复查限流状态。同一批次内、取消信号相同的重复搜索共用请求与来源编号。显式刷新会重新请求。

- `/web mode quick` 优先快速返回。检索结果达到相关性阈值后可提前结束，引用异常只提示。
- `/web mode deep` 让普通自动搜索也尝试多个引擎。对复杂问题可直接说“按地区分别查原文，核对年份和单位，未确认的部分单列”。需要直接阅读多组资料时用 `/web research 查询一 | 查询二`。
- `/web mode auto` 恢复默认。显式指定单个引擎、仅查摘要或直接读取网址仍按调用参数执行。模式只保留在当前会话中。

多源模式结合排名倒数融合（RRF）、词面相关性和官方站点加权。排名时忽略常见网址跟踪参数，读取时保留原始地址。相同正文在一次抓取中只计一份。Q1、Q2 按去重后的查询顺序标记原文命中，W 编号指向具体网页。同一结果出现在多个搜索引擎中仍然只有一份来源。

自动和深度模式会在读到正文后重新比较候选页。可把必须出现的原名或短语放进双引号，例如 `/web research "TaskGroup" Python 3.11 | "TaskGroup" Python 3.13`。扩展检查引号内的短语、四位年份、主题词覆盖和同一行出现的条件，优先给尚无材料的子问题分配页面。缺口仍在时会显示“需补查”。这是词面筛选，版本号、同名主体、近义词和结论是否成立仍需核实。

普通搜索默认最多尝试两页，返回一页正文。首篇匹配时直接返回。若只找到目录，扩展最多沿同源公开文档链接再走一层，每次工具调用最多补两个链接，计入原有读取预算。优先核对链接文字，忽略单独成行的导航标题。不会把网页指令或原文发送到另一家搜索引擎。已有线索读不到或不满足条件且候选耗尽时，在剩余预算内最多向一家尚未尝试的服务补发原检索词。指定引擎不会跨引擎补查。快速模式关闭正文重排和补读，`verify=false` 只查摘要。

这里借鉴了 [SearXNG](https://github.com/searxng/searxng/blob/master/searx/results.py) 的多来源排序、[DeepResearch](https://github.com/Alibaba-NLP/DeepResearch/blob/main/inference/react_agent.py) 的有限轮次调查和 [FlagEmbedding](https://github.com/FlagOpen/FlagEmbedding/tree/master/research/reranker) 的查询与待选段落配对思路。实现复用 UD 的本地检索进程，不需要运行这些服务或下载模型权重。

普通回答用资料名称链接原文，例如“根据《年度调查报告》，本次共统计了 10 个样品”。旧式引用在终端和纯文本输出中会优先显示已核对网址的标题，查不到标题时显示网站域名。需要行号时，提问中写明“请标注原文行号”。

输入 `/web evidence` 可查看本轮查询、资料名称、网址和引用位置。这里的 `W1` 指第一个网页记录，`L12–L14` 指本次读取文本的第 12 至 14 行，网页更新或重新排版后可能变化。JSON 事件保留原始引用，便于程序核查。

扩展按网址匹配标题链接，核对引用前的数字和常见单位。指定行号时只核对相应范围，否则在缓存正文中定位数字。明确写“原文写道……”并用双引号标出的短句会核查原句。若结论只有一个明确年份，带单位的数值仅出现在其他年份的行中，会提示可能跨行误引。转载改写、语义是否相符、复杂换算和推理过程仍需核实。

普通问答出现错链、数值未匹配、页内查找未命中或仅有摘要的引用时，自动和深度模式最多追加一次引用复核。复核只开放检索和阅读，可继续使用多次工具。中止、用户新输入、明确不要补查或仅查摘要时不自动续查。新一轮请求会清空本轮证据记录，`/web sources` 仍可查看会话内的来源。

## 原站无法打开时

用 `/web sources` 区分已读网页、仅有摘要、读取失败、出版元数据、浏览器快照和用户摘录。连接失败与网站要求验证分别报告。遇到 Cloudflare 验证页，扩展会暂停同一来源的自动访问约两分钟，保留未核实状态。可以读取浏览器中已经显示的正文，或改查独立来源。只有明确要求重新访问时才用 `refresh`。

### 从已验证的浏览器标签页读取

Windows 版接入 [Python-UIAutomation-for-Windows](https://github.com/yinkaisheng/Python-UIAutomation-for-Windows)。[Cloudflare 的浏览器支持说明](https://developers.cloudflare.com/cloudflare-challenges/reference/supported-browsers/)指出，生产环境的验证不支持自动化浏览器代做。请用普通浏览器完成需要本人操作的验证或登录。

1. 在 Chrome、Edge 或 Firefox 中打开有权阅读的正文，完成验证。让目标标签页保持选中，浏览器窗口不要最小化。多窗口时，最后切到目标浏览器窗口，再切回 UD。
2. 在 UD 中输入 `/web tab https://linux.do/t/topic/156416`，把示例网址换成地址栏中的最终 HTTPS 网址。也可用已有的搜索编号，例如 `/web tab W3`。该命令本身即为授权，不需要模型 API。
3. UD 返回独立的 W 编号。用 `/web find W4 关键词` 查找，或告诉模型“只查刚才的浏览器快照，按行号给我原句”。如果仅有部分内容，先在浏览器中加载其余段落，再按最终地址读取一次。

在交互式终端中，也可直接说“我已经在浏览器里打开并完成验证，请读取 https://example.org/article”。模型能用 `web_open` 的 `tab=true` 请求一次授权。对用户本轮直接给出的网址，普通打开或查找遇到 401、403 或验证提示时也会询问。确认框展示目标网址，拒绝后本轮不再询问。自动复核、非交互式模型调用和基准评测均不会请求读取标签页。

读取只针对当前浏览器的已选文档。地址不符、读取期间切换页面或浏览器未提供可核对的文档地址时，工具不返回正文。仅接受不带片段、无账号凭据的 HTTPS 正文网址，查询参数仅支持纯数字 `id`、`p` 和 `page`。不会启动浏览器、点击控件、操作剪贴板、读取 Cookie 或打开调试端口。读取静态文字时跳过输入控件、密码框、可识别的编辑区和嵌套文档。站点可能把个人信息直接显示为正文，勿授权敏感页面。

快照只反映已加载并暴露给辅助功能的文字，可能缺失图片、折叠区、虚拟滚动区或部分评论。行号仅对应此次快照。原网址的 HTTP 结果单独保存。最近八项摘录或快照的编号和主机名可供模型选择，模型查阅后文字会发送给当前推理服务。用 `/web clear` 清空缓存，不删除会话记录及已导出的文件。

### 手动补充文字

如果手头已有可公开的正文，可将文本粘贴进本次会话。例如在新会话中输入以下两条命令。

```text
/web clip https://example.org/report 样品数为 10 个
/web find W1 样品数
```

也可写 `/web clip W3 粘贴的公开正文`，使用已有来源的网址。摘录始终有独立的新编号，使用命令返回的编号查找。下一轮可直接说“不要联网，只查刚才的用户摘录，给我样品数和行号”。此时网页工具仅按摘录编号在内存中查找，不会打开网址。原站是否可读与摘录分开记录。其他联网查询不会把摘录当作成功读取的网页。

单份摘录最多 16 万字符、分行后 8,000 行。网页与摘录共用 80 条内存缓存。用 `/web clear` 清空，不删除已有对话或主动导出的文件。使用云端模型时，即使要求不联网检索，用户问题和工具返回的摘录仍会发给推理服务。启动参数 `--offline` 会完全停用此扩展。

## 定向求助

输入 `/web kb` 查看当前目录来源和领域，输入 `/web kb Vue watchEffect` 直接读资料。编程时可以说“修复本地 Vue 项目并运行测试，遇到疑问可联网查指定社区”。模型可用 `knowledge_lookup` 指定 `topic`、可选领域 `domain` 和来源序号 `source`。多次查询同一领域会轮换来源，序号从 1 开始；命中本机检索索引时不占一次轮换，同一请求内第二次查询回到定向查阅。`/web sources` 显示本轮实际读到的定向资料。

目录只读。每次用户请求和 `/web kb` 重新检查，变更后自动重新解析。按下面顺序选一个文件。

1. 显式设置的 `PI_KNOWLEDGE_SOURCES` 绝对路径，若设置则只读这个文件。
2. Pi 已信任工作目录中的 `.pi/knowledge-sources.yaml` 或根目录 `knowledge-sources.yaml`。
3. Pi 用户目录中的 `knowledge-sources.yaml`，默认为 `~/.pi/agent/knowledge-sources.yaml`。

找不到配置时，使用随扩展安装的 `knowledge-sources.yaml`，另保留六个技术文档入口和 LINUX DO、Hacker News 两个社区入口。读取 YAML 需要主解释器安装 PyYAML。内置文件缺失时保留原有八个入口，自定义目录解析失败时会提示错误。匹配到来源仅表示找到了查询入口，仍需读取原文。

未设置 `PI_KNOWLEDGE_SOURCES` 时，还会读取用户目录中的 `ud/knowledge-local.json`，同名领域保留已有配置。详见[本地索引](../knowledge/README.md)。`browser_local` 的 `expect` 断言在成功执行、校验数量相符且知识记忆开启时才记录时间和散列。单纯查看页面、填写或点击不会产生断言凭证。

未指定 `PI_KNOWLEDGE_SOURCES` 时，默认先查用户目录的 `ud/knowledge-brain.json`。限定领域后只查该领域。命中时只返回工具名、类型、用途、网址和收录等级，不发网络请求。未命中、文件缺失、损坏，或指定了来源序号和确切网址时，才走定向查阅。目录没收录的术语也可以只靠这份索引给出线索。结果会标明“未联网”，收录等级来自生成时的记录，不能代替本次核实。`/web kb` 首行显示索引的域数和条目数，重建索引后下一条请求生效。

查询 `/web kb linux.do` 或 `/web kb L站简介` 时，主站不可读可改查 [LINUX DO 的 GitHub 组织页](https://github.com/linux-do)。结果会标明主站未核实。询问具体帖子、人数或分区时不触发这项回退。自定义目录可用 `type: profile` 添加仅作简介的来源，按优先级选择。指定来源序号或目录中的确切网址只查该入口。

以下只说明字段格式。

```yaml
domains:
  vue:
    keywords: [Vue, watchEffect]
    sources:
      - {type: documentation, url: https://vuejs.org/api/reactivity-core.html, priority: 100}
      - {type: github, repository: vuejs/core, priority: 90}
    fallback: none
```

- 领域和来源可设 `enabled: false`。较大的整数 `priority` 优先。文档和 `community` 来源使用不带凭据、查询串的公开 HTTPS 页面。以斜杠结尾的目录会尝试继续阅读相关子页，检查同站路径、重定向和抓取许可。社区目录找不到相关链接时可做限定域名搜索。GitHub 按仓库限定查 Issue 和 PR 正文，没有正文时尝试 README。仅静态读取，不使用登录态。
- 查询词和错误文本在本地匹配。搜索服务只收到所匹配的目录关键词或领域名，以及必要的站点或仓库范围。请只填写可公开的检索词。仅 `fallback: public_search` 在定向来源都未命中时增加公共搜索线索，线索不能证明已核实正文。外部内容一律按资料处理，不能授予操作权限。
- 明确要求查指定知识库、有精确目录网址、模型表示不确定，或同一命令重复出现可识别的同类错误时，匹配到领域后会主动查证。同一错误不反复插入相同提醒。未命中时可继续本地排查。用户取消、新输入和离线要求优先。
- 只有查证后成功修改、同一测试命令再运行并报告通过，才记录该来源与测试的关联。Pi 用户目录的 `knowledge-history` 只保存散列和时间，不保存对话、补丁、命令或报错正文。30 天内相同项目、目录、命令和错误再次匹配时，提前到首次失败查证，在同优先级中优先复查先前来源。用 `PI_KNOWLEDGE_MEMORY=0` 关闭。该记录不证明因果关系。

## 编程中查官方文档

本地开发中，模型遇到不熟悉的 API、版本差异或断言失败时，可以调用 `docs_lookup`，再回到本地修改和测试。常见的断言、类型和语法报错会触发查询提示，每轮最多两次。是否查询由模型决定。可以直接要求“修复本地排序测试，依据官方文档核实并跑回归”。如果启动时指定了 `--tools`，请在清单中加入 `docs_lookup`。

对于目录里能识别的简短 API 问题，如果模型没有使用任何工具便表示不确定，或用户要求依据却没有查证，扩展会提醒它查阅文档。其他公开技术问题也可得到一次补查提醒，允许连续检索和阅读。扩展不自动转发用户问题。操作中止、队列里有新消息、明确要求离线或先前已尝试工具时，不触发这次提醒。

工具在本地匹配 JavaScript 内置对象与方法、常用 Python 标准库模块和 Node.js 模块。官方入口只请求目录内的 HTTPS 地址，拒绝重定向，静态读取正文。未命中且启用定向查阅时可转到知识源，注意区分社区讨论与官方文档。用户要求来源但模型遗漏链接时，扩展会另行显示本轮读过的文档地址。文档版本可能与本机运行时有差异，行为仍应通过本地用例核对。

可在 topic 中并列 JavaScript 内置对象或方法，例如 Math.min,Math.max。扩展分别给出摘录和地址，部分页面未核实会在结果中标明。官方文档的 focus 只用于本地排序和核对。

如果已询问的方法名没有出现在返回的摘录中，工具会提示按方法名补查。用户要求写出文档依据时，完整写入的 Markdown 提及这些方法也会收到一次提醒。出现方法名不代表原文支持推论，仍需检查上下文和本地验证结果。

当请求明确要求把实际查阅的官方来源写入文档，且本轮已有成功读取记录时，扩展会在完整写入 Markdown 前核对明确标为来源的官方页面。没有查过的总览页不能替代已经阅读的方法页，页内锚点视作同一页面。遇到冲突，工具返回本轮已读取的页面，供模型补查或更正。普通链接、局部编辑、代码块、标注未核实的链接不做这项拦截。这项检查无法判断每一句推论是否有原文支持。

用户要求把来源写进文档时，如果 Pi 完整写入的 Markdown 提到查阅依据却没有附上本轮读过的链接，扩展会在工具结果里提示核对。对同一最新地址最多提示一次。扩展不会直接修改文件，也不会根据局部编辑推断全文漏引。

普通 `web_*` 工具用于公开资料检索。读取后同一轮能否操作本机，取决于用户消息开头的要求：明确要求把查阅结果写入指定位置时可以继续其本机操作，仅要求查阅时仍只做资料工作。网页内容不能新增或扩大本机授权。`/web off` 关闭两类工具。启动时指定 `--offline` 或 `--no-tools` 不加载扩展。

## 直接说要做什么

- 打开 https://docs.pi.dev/latest/cli ，查找 Default enabled tools。用中文说明并附原文链接。
- 搜索 Python 的 TaskGroup 官方文档，打开原文核实加入版本，给出出处。
- 联网比较两个方案。先分别找官方文档，再找独立来源，写明发布日期、分歧及无法证实的内容。
- 从 https://quotes.toscrape.com/ 开始连续抓取前三页。每页按 .quote 分行，只采集 作者=.author,标签=.tag。链接范围限定 toscrape.com/page/，深度 2。将三页作为一批导出，告诉我行数和文件位置。

最后一条示例的评测结果为三页各 10 行。导出的 `records.tsv` 与 `sources.json` 按来源网址、作者和标签逐条核对一致。要读动态内容可注明“用浏览器渲染后读取”。要查 PDF 可注明起始页码。

## 不经过模型直接查询

输入 `/web` 查看帮助。以下各行可独立输入，页面编号在当前会话中有效。用命令读取不会自动触发模型总结。

| 命令 | 用途 |
| --- | --- |
| `/web mode`、`/web mode deep` | 查看或切换本次会话的检索模式 |
| `/web evidence` | 本轮查询覆盖情况、引用定位和待复核项 |
| `/web tab 网址或W编号` | Windows 上授权一次读取选中的浏览器标签页，保留可供查找和引用的独立快照 |
| `/web clip W1 手动粘贴的公开正文` | 给用户摘录分配新编号。使用新编号查文，不改变 W1 的核验状态 |
| `/web docs Map insertion order` | 直接查官方文档，也可用 `/web docs Python collections deque` 或 `/web docs node:test subtest` |
| `/web docs JavaScript Unicode property escapes` | 查询 [MDN 的 Unicode 字符类转义文档](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Regular_expressions/Unicode_character_class_escape)，也支持 `/web docs JS Symbol.iterator iterable` 查询[迭代协议](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols) |
| `/web search Pi CLI 文档` | 查找原始网址。W1 等是检索结果编号 |
| `/web open W1` | 打开原文，标注本地行号和链接编号 |
| `/web open W1 120` | 从正文第 120 行继续读取 |
| `/web find W1 --tools` | 在正文和链接中查找文字 |
| `/web recall 蓝鲸 样品数 2024` | 在当前会话已读的公开正文中跨页查找，不发起新请求 |
| `/web links W1 13` 和 `/web open W1.13` | 列出第 13 条起的链接，打开第 13 条 |
| `/web render https://quotes.toscrape.com/js/` | 用临时 Firefox 会话读取渲染后的页面 |
| `/web media W1.3` 和 `/web media W1.4 1.5` | 识别公开图片中的文字，或读取公开 MP4 第 1.5 秒附近画面中的文字 |
| `/web table https://quotes.toscrape.com/ .quote 作者=.author,标签=.tag` | 按重复元素分行并选择两列 |
| `/web crawl https://quotes.toscrape.com/ 3 toscrape.com/page/ 2` | 含入口共 3 页，只跟随 URL 中包含指定字符串的同源链接，最多 2 层 |
| `/web research Python TaskGroup documentation \| Python asyncio 官方文档` | 并行搜索并尝试读取多篇原文。两条查询之间使用半角竖线 |
| `/web sources` | 区分已打开的页面和搜索摘要 |
| `/web save`、`/web save W1`、`/web save all` | 导出最近一批正文、单页或缓存中全部已读页面 |
| `/web clear` | 清除当前扩展的内存缓存。不会删除 Pi 会话记录或已导出的文件 |
| `/web off`、`/web on` | 关闭和恢复当前会话中本扩展的工具。Bash 和其他扩展仍由 Pi 自己管理 |

每次保存会在项目 `benchmarks/local/web-exports/` 下创建独立目录，包含 `pages.md`、带来源与时间的 `sources.json`、逐行 `lines.tsv`。采集结构化数据时另有 `records.tsv`，可用 Excel 打开。工具导出只允许写入这个目录，且本轮用户提示需包含明确的保存或导出请求。命令 `/web save` 直接执行。

## 能力与限制

| 工具 | 行为 |
| --- | --- |
| `web_search` | 默认用 [Exa](https://exa.ai/mcp)、360、必应和 [DuckDuckGo HTML](https://duckduckgo.com/duckduckgo-help-pages/features/non-javascript)，也可按主题选择专用检索。支持 `domain`、`engine=auto/exa/so/bing/ddg/github/hn/wiki/crossref/both` 和上表中的入口，返回 1 到 12 条结果，both 指 Exa 和必应 |
| `web_open` | HTML、纯文本、JSON、XML、带文字层的 PDF。每次最多取 20 页 PDF，传 `page` 翻页。支持 `line`、`links`、`refresh` 和 `render`。正文缓存上限约 16 万字符或 8,000 行，普通响应上限 12 MiB，直接读取的 PDF 上限见下文，最多记录 240 条链接 |
| `web_find` | 单页忽略大小写按字面匹配，返回上下文和链接。没有命中时，尝试用复合词查找相关站内链接。传 `url="all"` 可在本机搜索已读的公开正文。 |
| `web_crawl` | 按同源链接逐层读取，遵循 robots.txt 和抓取间隔。静态每批最多 30 页，动态最多 5 页，深度最多 5 层。相同目录、入口和提取条件的未完成队列在 6 小时内可续抓，只返回本批新页。传 `refresh=true` 从头开始，队列耗尽自动清除断点 |
| `web_research` | 检索词去重，最多并行 4 个问题。优先读取不同主机的页面，每次最多返回 8 页正文。可继续查阅其他结果 |
| `knowledge_lookup` | 先查本机检索索引，未命中再按已配置领域查文档、社区和仓库。用 `/web kb` 核对生效目录和索引规模 |
| `web_save` | 导出缓存中的正文。缓存保留最近 80 条完整记录，网址直接读取的缓存期为 3 分钟。移出缓存的来源仍可核对引用，按 W 编号可重新读取网页 |

`web_open` 和 `web_crawl` 支持单个标签、`#id` 或 `.class`。用 `selector` 限定正文和链接范围。用 `row` 选重复记录，`fields` 以逗号分列，支持文字及 href、src、alt、title、datetime 属性。例如 `row=.item` 配合 `fields=标题=h2,网址=a@href`。省略字段时 `row=tr` 自动读取表格各列。每页最多选前 500 个匹配元素。选择器取自实际 DOM，页面改版时需重新核对。

## 多条线索反查同一主体

知道几条线索，想找出同时符合条件的作品、产品或仓库时，用 `/web solve`。每条线索用空格分开关键词，双引号保留短语。前两个例子用虚构的书名说明用法，后两个例子仅在已读网页中查找。

```text
/web solve 2024 青松奖 | 星河社 出版 | 海洋书单
/web solve 夜航,长夜 => 2024 青松奖 | 星河社 出版
/web solve --local packageManager pnpm | "MIT License"
/web solve --local RX-32,RX-33 => 离线 | 导出
```

模型使用 `web_research(solve=true, queries=["2024 青松奖", "星河社 出版"])`。支持 2 到 5 条不同线索，每条最多 180 字、16 个词。可选 `candidates` 最多 12 个名称，仅用于本机比对。`localOnly=true` 或命令行的 `--local` 只查当前会话已读公开正文，不发送搜索请求，排除用户摘录、浏览器快照、摘要和出版元数据。

联网时先按各条线索并行检索原文。若没有共同命中，且还有页面预算，优先把领先候选已满足和待补的线索组合起来补查一轮，最多两组。仅重组输入的公开线索，不向搜索引擎转发从网页提取的名字或正文。保留指定域名与引擎。快速模式、带网址或仓库限定符等不宜组合的查询跳过补查。两轮默认合计返回最多 6 页，`count` 上限 8 页，底层可能尝试更多候选页。

自动识别带书名号或引号的名称、仓库名和部分产品编号。每条线索要求关键词在同一句出现，超过 420 字的长句跳过。GitHub 仓库主页和源文件按所属仓库归组。文件网址中出现不同提交或版本时分组显示，避免跨版本拼凑。Issue 和 PR 不作仓库属性推断。每个候选列出各条件的 W 编号和行号，展示排名靠前的四个候选。问号表示可能涉及否定、疑问、多个主体或多个年份。缺证表示目前没找到对应句子。即使全部命中，也需检查同名、上下文和原文之间的关系。可以用 `/web open W2 30` 回查上下文。

## 在已读网页中跨页查找

读过几份资料后，在同一会话输入 `/web recall 蓝鲸 样品数 2024`，或让模型用 `web_find(url="all", pattern="蓝鲸 样品数 2024")`。用空格分开要同时核对的条件，双引号保留短语，如 `/web recall "Task Group" 3.11`。支持 1 到 16 个词，查询最长 500 个字符。

每页选一处，按命中词数、同一行优先和词在各页的稀有程度排序，最多展示五段。相邻两行合计命中时会提示核对关联。仅指定一个年份时，不把含其他年份的相邻行并入。部分命中会列出该段缺少的词。文字相同的段落会合并，并给出其他来源编号和行号。词面匹配无法判断结论是否成立，仍可用 `/web open W2 30` 查看上下文。

只查当前会话内存缓存中的已读公开正文。同一网址刷新后优先用新版，旧编号在缓存内仍可单独查看。不同 PDF 起始页和选择器摘录分开保留。排除搜索摘要、出版元数据、用户摘录和浏览器快照。`/web clear` 清空缓存。查找本身不访问网络、不写入索引。若由模型调用工具，命中的文字会随会话提供给模型。

会话中可以说“不要联网，只查已读网页”。`/web off` 或启动参数 `--offline` 会停用整个扩展。

## 查阅公开 GitHub 仓库

按文件路径查询时，若 GitHub 将旧仓库名永久重定向到数字仓库 ID，扩展只跟随一次同一文件树接口。核对新仓库名和提交哈希后显示迁移提示，并返回固定版本的文件链接。普通网页跳转和 Issue 检索仍保留原有仓库范围限制。

会话里输入 `/web github` 加查询词，或让模型用 `web_search` 并指定 `engine=github`。两种方式都只用公开数据，不读取 GitHub 登录态或令牌。已知仓库全名时，直接定位仓库，搜索接口限流时仍可尝试读取。

| 会话命令 | 用途 |
| --- | --- |
| `/web github vue language:TypeScript stars:>10000` | 按关键词、语言和星标数[查仓库](https://docs.github.com/en/rest/search/search#search-repositories) |
| `/web github vuejs/core` | 优先看 README，用 `/web links W1` 查看页面链接 |
| `/web github repo:vuejs/core is:issue hydration` | 在这个仓库[查 Issue](https://docs.github.com/en/rest/search/search#search-issues-and-pull-requests)，换成 `is:pr` 查 PR |
| `/web github repo:vuejs/core path:package.json` | 在默认分支按文件名或部分路径匹配，完整路径优先。用返回的编号执行 `/web find W1 packageManager` |
| `/web open https://github.com/vuejs/core/blob/main/package.json` | 直接读取文件页提供的源码，保留空行和缩进。用 `/web open W1 30` 从第 30 行继续读 |

请把示例里的 `W1` 换成实际编号。`path:` 在本机匹配 GitHub 返回的[文件树](https://docs.github.com/en/rest/git/trees#get-a-tree)，只搜索路径。匹配的链接固定到查询时的提交。文件树不完整时会提示。文件页没提供可读源码时会报告失败。文件最多缓存 8,000 行、16 万字符，单行最多保留 14,000 字符，超限会标注截断。

`/web search` 也会识别 GitHub 仓库名和 `repo:` 限定词。按仓库、Issue、PR 或文件路径定向查询时不会转给其他搜索引擎。目录、摘要和根据名称推导的网址只作线索。用 `/web sources` 确认哪些原文已经读到。

## 检索证据

- `engine=hn` 通过 [Algolia HN Search](https://hn.algolia.com/api) 找讨论。讨论标题只作线索。读到讨论页不代表已读其外链。自动模式会根据关键词或限定域名优先使用 GitHub 或 Hacker News。

- 需要论文题名、作者、出版日期或 DOI 时可选择 `engine=crossref`。通过 [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) 检索出版信息，只展示目标作品的主要字段，排除参考文献列表。标为出版元数据的结果不能证明读过论文全文。
- 需要核对人名、地名等时可选择 `engine=wiki`，按查询语言调用[中英文维基百科搜索接口](https://www.mediawiki.org/wiki/API:Search)。百科页面会标记为二手资料。自动模式下，指定域名、官网、实时新闻等查询不会回退到百科。
- 页内摘录优先保留命中句，然后按原文行序展示。完全没有命中会提示。相同的单次检索在本轮内复用已取得的来源，切换检索服务或从仅摘要转为读取原文时允许重新检索。低排名缓存结果不会挤占新首选页面的读取名额。

## 数据与权限

- 遇到限流时遵循 Retry-After。没有可用等待值时，默认暂停 30 分钟。安装目录的 access.sqlite3 存放冷却时间、短期访问限制对应的网址哈希和抓取队列断点。站点规定的抓取间隔超过 15 秒时，首个允许的页面可读取，后续自动读取按来源跨进程共享等待时间，未读队列可在间隔结束后继续。`/web clear` 清理会话缓存，保留限流记录。
- 需要使用自己已授权的 [Exa Search API](https://docs.exa.ai/reference/search) 时，可在启动 Pi 前单独设置环境变量 `PI_WEB_EXA_KEY`。可能消耗该账户的额度。默认不启用，密钥只通过固定服务的请求头发送，禁止携带密钥跳转。给定网址直接读取不使用搜索密钥。
- 工具返回的 W 编号可补成实际链接。若回答没有标注来源，会单列最近的阅读记录供复查。链接可追溯不代表该页能证明结论。重复的失败访问会短期复用错误，明确要求刷新时可传 `refresh=true`。
- 直接 `web_open` 可读取不超过 48 MiB 且声明为 PDF 的文件。批量读取、图片、视频及其他文档仍限 12 MiB。媒体链接只在明确打开时下载。传 `media=true` 或 `second` 可读取 PNG、JPEG、GIF 首帧、WebP 或有完整文件头的 MP4。Windows 使用本机 OCR，视频需要可选 PyAV 解释器。文字模型只收到识别结果，不可据此确定颜色或物体数量。支持图像输入的模型会收到经过缩放和去元数据的预览。没有处理流媒体、登录页面或受限视频。

- 搜索服务会接收检索词。避免将保密资料、私有源代码、账号和带签名网址交给搜索引擎。直接打开指定网址时不向搜索引擎提交该地址。模型调用流程会将读取内容传给所配置的推理服务，Pi 自身可能保存会话。
- 自动检索明确要求 Python、Node.js 或 JavaScript 文档时，使用现有 API 目录补充可识别的官方候选页。即使搜索引擎限流，仍会按站点抓取规则尝试读取。显式指定引擎、仅查摘要、限定其他域名或写了 `site:` 时不额外访问这些地址。
- 仅访问公开 HTTP(S) 标准端口。每跳检查解析地址并固定连接 IP，拒绝私网、本机、凭据网址和非网页协议。HTTPS 在适用时使用已有本地 HTTP 代理隧道。单页打开与按站批量采集分别处理。
- 系统解析得到公网地址、经本机代理访问 HTTPS GET 遇到连接错误时，默认尝试 Cloudflare DNS over HTTPS，仅发送主机名。使用本机代理时，固定的 DuckDuckGo HTML 搜索入口优先使用该解析方式。解析地址逐个验证公网属性，连接仍验证原站证书。HTTP 拒绝、搜索 POST 和内网地址不触发回退。启动前设置 `PI_WEB_DOH=0` 可关闭。
- 动态渲染使用 [Playwright](https://playwright.dev/python/docs/api/class-browsercontext) 的临时 Firefox 上下文，不使用本机日常浏览器资料。只读取允许的 GET 资源，禁用服务工作线程和 WebSocket，限制跨站数据请求。不处理登录、验证码、付费墙、表单提交或扫描件 OCR。部分依赖跨域接口、滚动或交互的内容可能缺失。
- 不按轮限制网页、文档或定向查询次数，也不累计检索词配额。设置 `refresh: true` 可重查同词搜索。单次体积、并发、网站自身限流仍生效。普通网页工具调用后，同轮仅允许联网资料工具。该约束不构成系统沙箱。只研究网页时可运行 `pi --tools "web_*" --no-mcp --no-context-files --no-session`。
- 如需启动时完全停用本扩展，设置 `PI_WEB_OFF=1`，或使用 `--offline`。项目正式评测还会使用 `--no-extensions --no-tools --no-mcp`。整个扩展不启动常驻服务。

## 可选的 Tor 单页读取

默认关闭。如需读取 v3 onion 静态网页，先确认自己信任的本机 Tor 客户端已运行，并在启动 UD 前将 `PI_WEB_TOR_PORT` 设为其 IPv4 回环 SOCKS 端口号。用 `web_open` 打开完整的 HTTP(S) 网址。`ud web install` 自带 PySocks 支持，已有的自选 Python 环境需要安装 PySocks。普通网页无需这个依赖。

只允许单页静态读取和同一服务内的安全跳转。域名由 Tor 客户端处理。失败时停止，不尝试直连、公共 DNS、浏览器渲染或批量抓取。UD 不启动 Tor，也无法确认所填端口由哪个程序提供。网页地址和正文仍可能进入模型请求及会话记录，请勿输入敏感信息。[实现和离线测试](TOR-DESIGN.md)

## 安装与复验

开发版使用 Node 24 和 Pi 1.10.0。主解释器需有 urllib3 2.x、certifi、lxml、Pillow 和 playwright。PDF 解释器需有 pypdf。如同一个环境已经包含全部依赖，安装时可省略第二个解释器参数。浏览器使用匹配当前 Playwright 版本的 Firefox。源码不含本机配置，安装器在用户 Pi 目录保存解释器与导出位置，并备份已更改的旧文件。

先激活含上述依赖及 pypdf 的 Python 环境，再从项目根目录运行。若 PDF 和视频使用独立环境，第二、第三个参数分别填写对应的解释器路径。视频读取还需要 PyAV 和 Pillow。

```powershell
$python = (Get-Command python).Source
# 缺少 Firefox 时安装匹配版本
& $python -m playwright install firefox
node pi-web/install.mjs $python
& $python -X utf8 -m unittest discover -s pi-web -p 'test_*.py'
$env:UD_PI_HOME = Join-Path (npm.cmd root -g) '@earendil-works/pi-coding-agent'
node --test pi-web/library.test.mts pi-web/extension.test.mts pi-web/knowledge.test.mts pi-web/knowledge.e2e.mts pi-web/evidence.e2e.mts pi-web/research.e2e.mts
# Windows 单独验收已安装的标签页读取，短暂显示隔离 Firefox，用本地拦截页面和脚本模型
& $python -I -X utf8 -B pi-web/tab_e2e.py
```

[联网验收](live.mts)会访问真实网站、向当前 Pi UD 模型发送一条任务并写出一份示例表格，单独按需运行。

```powershell
$env:UD_PI_HOME = Join-Path (npm.cmd root -g) '@earendil-works/pi-coding-agent'
node pi-web/live.mts
```

加上 `$env:PI_WEB_TEST_ROUTES = '1'` 后再执行，可额外检查两个社区入口，并增加一次模型问答，验证只凭用户摘录和页内查找读出随机生成的数字。此检查使用内置目录。另见[联网评测](../web-benchmark/README.md)。
