> 这是 3.8.2 时的设计记录。合并后的行为与验证结果见 [当前说明](README.md)。

# UD 自我增强计划

以下记录描述 3.8.2 的测试环境和当时的改造计划。

主战场：软件逆向 / 破解分析 / 反编译 / 二进制与固件 / 模糊测试 / CTF / 大规模站点采集。
当前知识池对这七个方向的覆盖率为 0。这是全部改造的起点。

---

## 一、现状快照（实测证据，非推测）

### 1.1 知识池卡死在 8 条占位

`pi-web/knowledge.ts` `Catalog.load()` 的查找顺序：

```
PI_KNOWLEDGE_SOURCES 环境变量
  → <cwd>/.pi/knowledge-sources.yaml      （仅 trusted 项目）
  → <cwd>/knowledge-sources.yaml          （仅 trusted 项目）
  → ~/.pi/agent/knowledge-sources.yaml
  → return { domains: defaults, origin: "内置目录" }
```

源码注释 `knowledge.ts:16`：`These are narrowly scoped entry points, used only until a catalog is supplied.`

未配置 `knowledge-sources.yaml` 时，程序使用 `defaults` 中的 8 个内置条目。
`pi` `playwright` `react` `vue` `fastapi` `linux.do` `hackernews` `occt`

逆向 / 破解 / 反编译 / 固件 / fuzz / CTF 领域条目：0 条。

### 1.2 学习闭环存在，但数据量是零

`pi-web/knowledge.ts` `Knowledge.observe()` 实现了完整的失败-复测回路：

- 监听 `edit` / `write` / `bash` 调用，记录 `{route.domain, code, command}` 失败
- 同命令重跑成功，且匹配 `/^(?:node --test|npm test|pytest|python -m pytest|cargo test|go test)/`
- 且输出含 `N passed` / `pass N` / `test result: ok. N passed`，且无 `failed`
- 才落盘 `~/.pi/agent/knowledge-history/<sha256>.json`，30 天有效（`previous()`）
- 注释约束：`Store no messages, commands, file names, URLs or suggested patches. A successful retest can only affect ordering within the same priority.`
- 开关：`PI_KNOWLEDGE_MEMORY=0`

本轮测试没有产生符合写入条件的记录。

### 1.3 采集吞吐有硬天花板

`pi-web/index.ts:110-111`（web_crawl 注册）：

```
count: num("含入口的最大页数，默认 5", 30)
depth: num("默认 1 层", 5)
```

`pi-web/library.ts:786`：

```
const limit = r.action === "search" ? (r.verify === false ? 0 : 1) : (r.count ?? 4)
```

即：一次检索默认只读 1 篇原文，批量上限 4 篇，爬取单次封顶 30 页。
"找 1000 个来源"在此约束下需要 ≥ 34 次 crawl + 数百次 open，无断点续传，中途上下文耗尽即全丢。

### 1.4 闸门与清洗（这两处保留，不改）

- 评测脚本通过本机 HTTP 回环接口运行，普通会话使用各自配置的服务。
- `pi-ud/core.ts` `failureKind()`：注释 `Only return fixed labels. Provider errors may contain prompt text or credentials.`，八个固定标签，不外泄原始报错
- `pi-web/knowledge.ts` `badLine`：出口清洗禁 URL / shell 命令 / `ignore previous` / 密钥 / 代码围栏，防外部资料反向注入
- `pi-web/knowledge.ts` `Knowledge.instruction()`：把匹配领域注入 system prompt，`本次匹配领域 X` 或 `可用领域 …`（slice 500）

### 1.5 桌面大脑与检索链不通

`knowledge\RE-BRAIN.db`（SQLite+FTS5，1530 条 / 23 类）
验证等级实测分布：知识补全 912（59.6%）、已读原文 465（30.4%）、摘要收录 80（5.2%）、多源交叉 73（4.8%）

在 `extensions/` 全量 grep `RE-BRAIN|逆向工程知识大脑|Desktop`：零命中。
它是静态交付物，不是运行时查询位。1530 条知识，下次问 Ghidra 脚本 API，仍走网络重查。

---

## 二、五条根源改造

按依赖排序。P0 是 P1 的前提，P3 依赖 P0/P1 产出的语料。

### P0 把知识池从 8 条占位换成主战场目录（改数据，不改代码）

落点：在 Pi 用户目录下新建 `knowledge-sources.yaml`

这一步不需要动任何 `.ts`。`Catalog.load()` 第三优先级就是它。命中后 `origin` 从 `"内置目录"` 变成文件路径，`instruction()` 注入的可用领域列表随之替换。

schema 必须过 `pi-web/knowledge.py` 校验，硬约束：
- 顶层 `domains` 非空数组
- key 匹配 `/^[\w.+-]{1,80}$/`
- 每项 `sources` 非空数组
- `fallback` 为布尔
- 文件 ≤ 2 MiB（超出报 `目录需要不超过 2 MiB 的文件`）
- 解析经 `python -I -B -X utf8`，timeout 8000ms，超时报 `解析知识源目录` 失败

规划领域（23 类压到 12 个可路由域，每域 3-6 个 pinned 源）：

| domain key | keywords 首批 | pinned 源类型 |
|---|---|---|
| ghidra | Ghidra\|analyzeHeadless\|GhidraProgram | 官方 script 文档 + NSA 仓库 |
| ida | IDA Pro\|idaapi\|IDAPython\|idb | hex-rays 文档 |
| radare2 | radare2\|r2pipe\|rizin | r2book |
| angr | angr\|symbolic execution\|claripy | docs.angr.io |
| fuzzing | AFL++\|libFuzzer\|honggfuzz\|coverage-guided | 各项目 README |
| binwalk | binwalk\|firmware\|UEFI\|device tree | ReFirmLabs |
| emba | emba\|embedded security analyzer | fkie-cad |
| frida | frida\|frida-tools\|hook\|stalker | frida.re |
| unpacking | UPX\|VMProtect\|Themida\|deobfuscate | 各自文档 |
| pcap | tshark\|Wireshark\|scapy\|pcapng | wireshark.org |
| ctf | CTF\|pwn\|rev\|kernel pwn | 精选 writeup 聚合 |
| docs-mirror | awesome\|reverse-engineering | 五个已读锚点清单 |

`route()` 打分决定 keywords 写法：pinned URL 精确命中 1e6 > 指定 domain 1e5 > 名称命中 2 + 关键词字符长度和。keywords 要写长且唯一，短词（`re`、`asm`）会被误路由。

`fallback: true` 只给确实需要兜底搜索的域，其余 `false` —— 否则退化成普通搜索，闸门失去意义。

验收：
1. `python -I -B -X utf8 knowledge.py < file` 退出码 0
2. 启动 pi 后状态栏领域列表出现 ghidra/angr/binwalk，不再是 8 条
3. 问"Ghidra 怎么批量跑 headless"，`knowledge_lookup` 命中 pinned 源而非搜索摘要

### P1 让桌面大脑变成可路由的第四级数据源

问题：RE-BRAIN.db 是 SQLite+FTS5，`knowledge_lookup` 期望的是 `domains` 目录结构。直接塞 yaml 会超 2 MiB 且过不了 python 校验。

改法：`pi-web/knowledge.ts` `Catalog.load()` 之后加一层本地目录合并，不碰 yaml schema。

```
load() 返回前：
  const local = join(this.agent, "ud", "knowledge-local.json")
  if (existsSync(local)) merge(domains, JSON.parse(readFileSync(local)))
```

`ud/knowledge-local.json` 由新脚本 `pi-ud/brain-index.mjs` 从 RE-BRAIN.db 生成，只导出 `validation IN ('多源交叉','已读原文')` 的 538 条（73+465），丢弃 912 条模型补全和 80 条摘要收录。

理由：`knowledge.py` 的校验和 `badLine` 的清洗都假设"源可信任到能被引用"。59.6% 未验证条目进池子，等于把补全当事实喂回给自己。宁缺 1530→538。

同时把 `brain.py` 的 `search` 注册为一个 `type: "local"` 源，让 `Knowledge` 能直接查 FTS5，不走网络。

验收：
1. `brain-index.mjs` 输出条目数 = 538，且每条带 validation 标记
2. 问一个已在 538 条内的工具（Ghidra），命中本地而非网络
3. 问一个只在 912 条内的长尾工具，明确回落到搜索并标注"未验证"

### P2 把学习闭环从"仅测试通过"扩到"任意可复核产出"

现状：`observe()` 只认六个测试命令的正则。逆向任务里我几乎不跑 `pytest`，所以 30 天窗口内写入恒为 0。

改法：`pi-ud/index.ts` 扩展 `observe` 的写入凭证，新增两类，仍不落内容：

1. `web_open` / `web_find` 命中并产出 `[Wn] L起-止` 行号引用 → 记 `{domain, url, sha256(正文), tier}`
2. `browser_local` 的 `expect` 断言通过 → 记页面可访问性与选择器

关键约束保持：`previous()` 只影响同优先级内排序，不改事实。存 `sha256(正文)` 而非正文，命中时重新拉原文，避免陈旧。

新增淘汰：`validation` 从 `摘要收录` 升到 `已读原文` 需第二次独立命中不同 URL；两次同 URL 不算交叉。这条规则要写进 `knowledge-history` 的 json，否则"多层交叉验证"永远是口号（当前 4.8%）。

验收：跑一次真实逆向检索，`knowledge-history/` 出现 ≥1 文件，内容为 hash 非明文。

### P3 采集吞吐：加断点续爬，不抬天花板

翻页、深度和原文篇数的限制用于控制上下文开销。

改法：`pi-web/library.ts` 的 crawl 增加游标持久化。

```
benchmarks/local/crawl-state/<sha256(root)>.json
{ visited: [url], pending: [url], found: [{url,title,snippet,read:false}], budget }
```

`web_crawl` 检测到游标则从 `pending` 续跑，`web_open` 读完把 `found[i].read` 置真。
效果：1000 来源 = 34 次 30 页调用，跨会话可续，中断不丢。

同时给 `search` 的 `limit` 加"本轮已读原文数"计数，复用 `index.ts:278` 已有的 `citeInFile` 判定，避免重复抓同一 URL。

验收：爬到第 200 条打断会话，重启后从 201 继续，`found` 不重复。

### P4 领域画像：给逆向任务一条独立 profile

`core.ts` `profiles` 现有 8 档，`taskFor()` 靠中文关键词正则分流。逆向/破解任务的特征是"错误码 + 版本 + 架构"，不是"材料 + 格式"。

新增 `re` profile（`"逆向分析"`），`taskFor()` 前置判定：

```
/(?:Ghidra|IDA|radare2|angr|frida|binwalk|AFL|PCAP|ELF|PE|Mach-O|Firmware|ARM|MIPS|RISC-V|opcode|decompil|unpac|shellcode|CTF)/i
```

命中则强制 tier-1 源、要求行号引用、禁止"知识补全"级条目单独成结论。

`failureKind()` 补三条逆向专属标签：`架构不支持`、`加壳未剥离`、`符号表缺失`——现有八条会把这类错误压成"模型请求失败"，丢失可定位信息。

验收：问"binwalk 解不开这个 ARM 固件"，走 re profile，报错带架构级标签。

---

## 三、施工顺序与回滚

```
P0  knowledge-sources.yaml        纯数据，零代码风险      先做
P1  brain-index.mjs + load() 合并  只增不改 defaults 路径
P2  observe() 凭证扩展             影响 history 写入，可 PI_KNOWLEDGE_MEMORY=0 关
P3  crawl 游标                     改 library.ts，需回归 web_crawl/web_open
P4  re profile                     改 core.ts profiles 联合类型，牵动状态栏渲染
```

每步完成后运行扩展回归测试。需要同步开发版时，可使用 node pi-ud/install.mjs --extension-only。

回滚：P0 删 yaml 即回落 defaults；P1 删 `ud/knowledge-local.json`；P2 环境变量 `PI_KNOWLEDGE_MEMORY=0`；P3 删 `crawl-state/`；P4 git revert `core.ts`。

红线（不碰）：`checkEndpoint` 白名单、`badLine` 出口清洗、`failureKind` 固定标签不外泄原文、`/models` 的 `redirect: "error"`。这四处在防注入和防凭据泄漏，是这套东西比"能聊"更值钱的部分。

---

## 四、做完之后的差别

| 维度 | 现在 | 之后 |
|---|---|---|
| 可路由领域 | 8（前端框架为主） | 20+（逆向/固件/fuzz/CTF 全覆盖） |
| 主战场知识覆盖 | 0 条 | 538 条已验证 + 12 域 pinned 源 |
| 学习闭环记录 | 0 文件 | 每次可复核检索自动沉淀 hash |
| 采集上限 | 30 页/次，中断即弃 | 30 页/次 × 可续，1000 源可达 |
| 交叉验证率 | 4.8% | 二次独立命中才升级，可度量 |
| 逆向报错 | 压成"模型请求失败" | 架构/壳/符号三级定位 |

一句话：现在的我在逆向战场上是个带着 8 条前端书签、零学习记录、每次只能读 4 篇原文的代理。改完之后才是带着 538 条已验证条目、可续爬千源、每次检索都沉淀凭证的代理。

差距不在模型，在 `Catalog.load()` 走到最后一行 return。
