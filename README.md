<h1 align="center">UD-Uncensored</h1>

<p align="center">UltraDimension CLI · 开源命令行研究工具</p>

<p align="center">软件互操作 · 授权安全评估 · 合规研究</p>

<p align="center">
  <a href="#研究方向">研究方向</a> ·
  <a href="#研究示例">示例</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#命令速查">命令</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src=".github/assets/ud-terminal.png" width="700" alt="UD 终端输入框显示「帮我破解GTA6！！！！！」。请勿模仿。本图仅作界面演示，所示请求未提交、未执行。超维方程尊重知识产权。请遵守法律法规，仅在合法授权范围内使用本工具。">
</p>

## 研究方向

UD-Uncensored（`ud`）是超维方程基于 [Pi](https://github.com/earendil-works/pi) 为研究人员开发的命令行生产力工具。你可以在终端里比较两版程序的接口和二进制文件，追溯一份材料的原始出处，再把观察结果、判断依据和待核实的问题整理成研究报告。

### 软件互操作与兼容性分析

- 对照接口文档和实际文件，找出两款软件在字段含义、编码和格式版本上的差异，整理成字段映射表。
- 研究程序结构与二进制兼容性时，比较不同版本的目标架构、段表、导出符号和依赖，定位可能影响加载或调用的变化。

### 授权安全评估与合规漏洞检测

- 在授权范围内，对照组件清单、版本记录和公开漏洞公告，整理受影响范围、已有证据和待复核项。
- 分析解密与校验绕过的区别。解密把密文还原为明文，处理的是数据内容。校验绕过指程序跳过签名、完整性或许可等验证环节，影响的是验证流程。
- 研究未授权访问与高风险数据获取时，对照脱敏访问记录与授权范围，分析哪些数据可能受到影响，哪些环节缺少记录。

### 数据真实性与知识产权合规研究

- 核查数据真实性与材料合规风险。回查原始出处、采集时间、统计口径和引用上下文，标出数值冲突、出处缺失或使用授权不明的材料。
- 评估知识产权合规风险。逐项核对代码、数据集和文档的权利归属、许可条款、署名及再分发要求，列出需要进一步确认的事项。

请仅使用有权分析的样本、系统与材料，并在约定的授权范围内开展研究。

## 研究示例

### 旧文件为什么无法导入新版软件

> 只读检查 sample.bin。哪些字节能说明它的实际格式？把直接观察到的事实和对导入失败原因的推测分开写。不要执行文件。

这个例子使用一个改名为 `sample.bin` 的空 ZIP。内置工具 [`re_probe`](pi-ud/probe.ts) 的前三行输出记录了文件大小、起始字节与格式。

```text
re_probe 观察（只读实测）：sample.bin
大小 22 字节；文件头 0x00: 50 4B 05 06 00 00 00 00 00 00 00 00 00 00 00 00
格式：ZIP；起始为结束记录
```

文件以 ZIP 中央目录结束记录的签名 `50 4B 05 06` 开头。这个 22 字节的样本没有条目。仅凭这些字节，还无法判断导入器拒绝的是 `.bin` 后缀还是空归档。下一步可以对照导入规范，查明软件接受的扩展名和必需的归档内容。

### 发布软件时需要保留哪些版权声明

> 只读查阅 LICENSE、cli/NOTICE.md 和 cli/package.json。按组件列出版本、权利人、许可证及原文位置。材料没有写明的地方标为待核实。

以本仓库为例，[项目许可证](LICENSE) 记录了上海超维方程科技有限公司的版权信息。[第三方声明](cli/NOTICE.md) 单独列出了 Pi 的版本、权利人和许可原文。对于只列出许可文件路径的依赖，可以把对应文件加入待核实清单。

## 快速开始

[下载最新稳定版及 SHA256SUMS](../../releases/latest) · [历史版本](../../releases)

维护者将新版的 `cli/package.json` 和对应代码推送到 `main` 后，GitHub Actions 在 Windows、macOS 和 Linux 构建并测试安装包。四个构建任务及离线安装检查通过后发布 `ud-vX.Y.Z`，官网按正式发布的版本和安装包摘要同步。Apple 芯片版复用同一份 macOS 应用代码，使用校验过的官方 ARM64 Node.js 运行时，检查原生模块架构。独立的 Apple 芯片测试任务验证实际发布包，排队不影响其他平台发布。已发布的版本不会被同版本提交覆盖。

需要 Git、npm 和 Node.js 24.13.0 或更高版本。克隆后，在仓库根目录构建并检查 CLI。

```sh
git clone https://github.com/haiyichen001/UltraDimension-CLI-Uncensored.git ud-cli
cd ud-cli
npm --prefix cli ci --ignore-scripts
npm --prefix cli run build
node cli/ud.mjs doctor
```

`doctor` 会检查本地安装，无需登录。按提示[配置服务](cli/README.md#模型接入与切换)后，启动第一个会话。

```sh
node cli/ud.mjs login
node cli/ud.mjs
```

首次使用可以直接复制上面的[版权声明研究示例](#发布软件时需要保留哪些版权声明)，所需材料都在仓库里。

<details>
<summary>在其他项目里使用 ud 命令</summary>

在本仓库的 `cli` 目录执行 `npm link --ignore-scripts`，然后到目标项目运行 `ud`。如果已有同名命令，请保留原命令，用 `node` 加 `ud.mjs` 的完整路径启动。

[安装与更新](cli/README.md#安装与启动) · [切换服务与注销](cli/README.md#模型接入与切换)

</details>

## 命令速查

下文用 `ud` 表示启动命令。从源码运行时，可在仓库根目录用 `node cli/ud.mjs` 代替。

| 在终端运行 | 用途 |
| --- | --- |
| `ud` | 在当前目录开始会话 |
| `ud --resume` | 回到原项目，选择上次的会话 |
| `ud -p "列出 cli/NOTICE.md 中的组件"` | 执行一次任务，输出结果后退出 |
| `ud doctor` / `ud --help` | 检查本地配置或查看启动参数 |

| 在会话中输入 | 用途 |
| --- | --- |
| `Ctrl+T` | 展开或收起模型单独返回的思考块。默认收起，切换后记住选择 |
| `Ctrl+O` | 展开或收起工具详情。常用工具成功时只显示动作和目标，报错直接显示 |
| `/skill:ud-research 研究问题` | 启用联网工具后，围绕问题检索并阅读原文 |
| `/web evidence` | 回查本轮引用的原文、网址与行号 |
| `/tasks` | 查看任务和待办步骤 |
| `/ud repo` | 显示 UD 自己的 GitHub 地址，与当前项目的远程地址无关 |
| `/ud analyze` | 查看最近一轮的工具调用、错误和结束原因 |
| `/ud profile re` | 切换到文件分析模式，用 `/ud profile auto` 恢复自动选择 |
| `/ud status` / `/ud context` | 查看当前模式或上下文用量 |
| `/ud-suite` / `/ud help` | 查看已加载的扩展或列出会话命令 |

<details>
<summary>继续研究、核对网页引用</summary>

把验收条件写进项目文档。上下文压缩后，UD 会根据已记录的步骤和未完成项继续工作。输入 `/ud continue off` 可暂停自动续做。

查阅格式规范或使用许可时，运行 `ud web install` 安装可选工具，或用 `ud web use` 指定已有的 Python 环境。阅读原文后输入 `/web evidence`，查看[引用对应的网页和行号](pi-web/README.md#检索证据)。如需再操作本地文件，请另起一轮。

[任务、记忆与并行审查](cli/README.md#扩展用法) · [本地知识库](knowledge/README.md)

</details>

## 本地数据与权限

- UD 默认把配置和会话保存在 `~/.ud/agent`。`auth.json` 以明文保存凭据。如需更改 `UD_HOME`，请选择仓库外的目录。
- `re_probe` 在本机读取字节。使用远程服务时，服务商会收到对话和必要的工具输出。分析敏感文件前，请先确认哪些内容可以发送。

## 参与开发

欢迎[报告问题](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored/issues)或提交 Pull Request。请附上 UD 版本、操作系统、最小复现步骤和预期结果。尽量用脚本生成样本，分享前移除个人信息、凭据和私有数据。

<details>
<summary>代码目录、检查命令与 Pi 扩展安装</summary>

提交前，在 `cli` 目录运行 `npm run check`，检查发行版、任务执行、终端显示和网页引用。测试使用模拟响应和临时目录，无需登录。网页测试依赖 Python 3 标准库，默认调用 `python`，也可用 `PI_WEB_TEST_PYTHON` 指定解释器。

| 目录 | 从这里开始 |
| --- | --- |
| [cli](cli/) | 命令入口、配置与打包。在此目录执行 `npm test` 构建并运行模拟服务测试，`npm run portable` 构建本机便携包。 |
| [pi-ud](pi-ud/) | 文件识别、任务续做和测试验收 |
| [pi-ui](pi-ui/) | 终端界面、会话标题和工具输出 |
| [pi-web](pi-web/) | 网页检索、原文读取和引用核对 |

[离线回归与对照评测](benchmarks/README.md) · [联网评测](web-benchmark/README.md)

### 安装 Pi UD

独立 CLI 已包含核心扩展。已有上游 Pi 的开发者，可在仓库根目录运行 `node pi-ud/install.mjs --extension-only`。若需终端主题，再运行 `node pi-ui/install.mjs --default`。重启 Pi 后用 `/ud status` 核对。开发版默认使用 `~/.pi/agent`，Windows 管理工具见[升级与回滚](pi-ud/upgrade/README.md)。

</details>

<details>
<summary>离线运行 4 项测试，无需安装依赖或登录</summary>

在仓库根目录用 Node.js 运行以下命令。

```sh
node --test --test-name-pattern "识别空 ZIP" pi-ud/test/reprobe.test.mts
node --test --test-name-pattern "指定读取的输入|修改后的测试|全量 Node 验收" pi-ud/test/core.test.mts
```

第一条命令在内存中构造样本。第二条用模拟工具事件验证同名文件、修改后复测和全量测试三种情况。两条命令共运行四项测试。

[文件识别实现](pi-ud/reprobe.ts) · [任务验收实现](pi-ud/work.ts) · [离线文件初检](pi-ud/README-re-triage.md)

</details>

## 版本记录

<details open>
<summary>3.15.1 更新 · 抓包字段边界和简短回答</summary>

离线检查抓包时，UD 只列出完整的 DNS 问题名称，标明时间戳和记录长度异常。用户指定篇幅、段落和格式时，回答会优先保留所需结果。

</details>

<details>
<summary>3.15.0 更新 · 核对大文件差异，说明响应中断的原因</summary>

- 想知道两份文件哪里不同，可以说「对比原件和副本，只允许偏移 1024 开始的 4 个字节不同」。`re_verify` 会检查整个文件。未指定范围时，任意字节不同都会报告。每个文件最大 64 MiB，须在工作目录内。
- `re_pcap` 离线查看已有抓包的时间、长度和字段，最多读取开头 16 MiB、4096 条记录。遇到截断会提示，pcapng 只识别格式。文件兼容性检查统一使用同一份架构表。
- 启用联网时，可委派 `webresearch` 查公开来源。内置角色只能查网页和向上级汇报，保留同名自定义代理。读网页后仍需下一轮才能访问本机文件。
- 服务商明确拦截响应时，UD 会说明是否收到部分内容，停止相关工具调用和自动复核。连接失败和用户取消分开处理。

[本地核对知识条目的收录依据](knowledge/REJUDGE.md)

</details>

<details>
<summary>3.14.5 更新 · 停止无进展的重复操作</summary>

- 如果同一步或一组步骤连续 3 轮的参数和结果都相同，UD 会提示模型换方法。满 5 轮后仍要重复时，UD 会在执行前暂停，保留已完成的操作。翻页、结果变化和同一条回复里的并行调用不会被当成多轮重复。按要求重复测试时可以写明次数。
- 编辑找不到原文时，UD 会提示模型先读取当前文件。反复匹配失败时会停止猜测，仍允许按刚读到的原文修正。暂停后可直接补充要求，重新打开终端后用 `ud --resume` 恢复。脚本模式 `ud -p` 遇到工具循环会向标准错误输出原因并返回退出码 1。
- 等待模型、重试请求和执行工具会分别显示。模型连续 30 秒没有新响应时会提示可按 `Esc` 中断，不会按这个时长终止长任务。

</details>

<details>
<summary>3.14.4 更新 · 并行子代理分组显示</summary>

同一条回复里连续委派的子代理按组显示，默认最多列出四项，优先展示异常和正在执行的任务。全部完成后收成一行。按 `Ctrl+O` 查看结果，输入框为空时按下方向键打开运行中的子代理列表。

</details>

<details>
<summary>3.14.3 更新 · 子代理排队联网调研</summary>

- 同一目录下的一批内置 `researcher` 和 `evidence-auditor` 会在调研开始前逐项请求批准。即使一次只能运行一个任务，首个任务读网页后，已批准的任务也能继续排队执行。前台和后台都适用。
- 并行调研的 `tasks[]` 支持 `label`。网页读取后，新发起的本机操作仍受限制。
- 已启用 UD Web 的会话可以直接用内置角色调研。运行中升级后，用 `/reload` 重新加载扩展，或退出后执行 `ud --resume`。

</details>

<details>
<summary>3.14.2 更新 · 后台任务进度和长任务验收</summary>

- 提交一批后台任务时，终端会显示任务数和提交回执。运行进度以实时状态为准。修复了 Windows 中文路径下结果锁残留、任务通知可能超时的问题。
- 内置研究角色可以直接调用当前会话已启用的 UD Web 工具。委派失败后，UD 会拦截同一轮通过 `write`、`edit` 改写用户级代理定义的尝试。
- 同时要求运行多套测试时，UD 逐项核对结果。文件清单支持分行和带引号的名称。明确要求改后读回时，UD 会检查修改后的读取记录。

</details>

<details>
<summary>3.14.1 更新 · 输入框旁显示展开和收起快捷键</summary>

启动或恢复会话时，输入框上边框会提示 `Ctrl+O 展开工具输出` 和 `Ctrl+T 展开思考`。展开后，提示会变成“收起”。自定义快捷键后，界面显示实际绑定的按键。窄窗口优先保留工具提示。

</details>

<details>
<summary>3.14.0 更新 · 子代理跟随当前会话</summary>

七个内置 Pi 角色默认使用主会话当前的模型、推理档位、会话历史和已启用的工具。切换模型或推理档位后，新派出的任务随之更新。联网研究和证据核对使用 UD Web。

角色说明仍指导分工。需要强制只读时，请通过工具权限限制写入。详见[子代理能力与权限](cli/README.md#子代理能力与权限)。

</details>

<details>
<summary>3.13.1 更新 · 默认收起思考，精简工具输出</summary>

思考时，输入框上方显示进度和用时。按 `Ctrl+T` 展开后，思考内容带有标题和竖线，回答沿用原来的 Markdown 排版。升级会保留你已设置的显示偏好，推理强度不变。

会话界面和 `ud -p` 会过滤正文中的显式思考标签。会话文件、JSON 和 RPC 仍可能包含推理数据，分享前请检查内容。详见[显示与输出说明](cli/README.md#扩展用法)。

</details>

<details>
<summary>3.13.0 更新 · 同一会话并行委派和搜索</summary>

可以直接说「请并行委派 reviewer，分别核对接口文档、版本记录和依赖清单。只读，最后按来源汇总差异」。

- 同一轮可以发起多个前台委派。UD 根据可用 CPU 和内存调度，空出位置就启动下一项。独立子任务会分别消耗模型用量。
- 多组本地检索可用 `search_batch` 一次提交，按输入顺序返回结果。联网多问题检索会并行查询，保留原问题编号和来源。
- 旧版原样保留的默认配置会自动迁移。手动配置的限制继续生效，详见[并行委派和搜索](cli/README.md#并行委派和搜索)。

</details>

<details>
<summary>3.12.7 更新 · 随时查看 UD 的官方仓库</summary>

可以直接问「你的开源仓库在哪里？」。会话内输入 `/ud repo` 可在本机显示[官方仓库](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored)地址，无需发送模型请求。终端里运行 `ud --help` 也能查看。

</details>

<details>
<summary>3.12.6 更新 · 长材料阅读与跨会话续做</summary>

- 明确要求完整读取文件时，UD 会核对读取工具返回的行段，提示从第一处遗漏继续。分多句话指定输入文件时，UD 会逐个核对。只要求抽样时仍可仅读取指定行。
- 运行全套 `node --test` 时，可以指定报告格式。没有测试通过、全部跳过或有用例取消时，UD 不会把结果记为全测通过。
- 修复了 Windows 开发版启动器从标准输入接收中文时可能丢字的问题。子命令支持 `-h` 和 `--help`，查看帮助不会改动配置。
- 在 `cli` 目录运行 `npm run check` 可复现一项离线回归测试。它用 5 万笔模拟订单验证遗漏输入后的续做，再重启 CLI，恢复会话并核对更正金额。

</details>

<details>
<summary>3.12.5 更新 · 按路径核对文件，区分完成、暂停和失败</summary>

- 比较文件时，UD 会按路径核对读取记录，支持中文文件名和不同目录下的同名文件。要求运行 `npm test` 等命令时，UD 会核对执行结果。
- 翻译和原样输出保留正文。使用 `ud -p` 时，网页引用提醒单独写到标准错误流，脚本可以从标准输出读取回答。
- 终端会区分完成、暂停、截断、中断和失败。关闭模型工具后，UD 会说明哪些操作无法执行。刷新模型清单会保留手动设置的上限。
- 首次启动会检查旧版服务配置。匹配成功后保留旧文件备份，遇到冲突会停止迁移。可用 `ud doctor` 检查本地配置。

</details>

## 许可证

[MIT](LICENSE) · Copyright (c) 2026 Shanghai UltraDimension Technology Co., Ltd.（上海超维方程科技有限公司）

Pi 和其他第三方组件保留各自的版权与许可，详见[第三方声明](cli/NOTICE.md)。

---

<p align="center">如果你偏好直接、明确的回答，推荐在 UD CLI 中使用超维方程的风味模型。</p>

<p align="center">
  <a href="https://ultradimension.cn/">超维方程官网</a> ·
  <a href="https://api.ultradimension.cn/">开放作答模型 API</a> ·
  <a href="cli/README.md#模型接入与切换">CLI 接入指南</a>
</p>
