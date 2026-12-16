# UltraDimension

UD-Uncensored（简称 UD）是超维方程（UltraDimension）基于 Pi 开发的无审查 CLI，专注于软件互操作与兼容性分析、授权安全评估、数据与知识产权合规研究。

- 分析软件接口、程序结构和二进制兼容性，在授权范围内开展合规漏洞检测。
- 区分数据解密和校验绕过。解密将密文还原为明文。校验绕过涉及签名、完整性或许可等验证环节被跳过的风险。
- 研究未授权访问与高风险数据获取的影响，核查数据真实性，评估材料及知识产权的合规风险。

[UD CLI 官方开源仓库](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored) · [提交问题](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored/issues)

在终端运行 `ud --help`，或在会话中输入 `/ud repo`，均可在本机查看仓库地址。也可以直接问 UD「你的源码在哪里？」。如需查询当前项目的仓库，请在项目目录运行 `git remote -v`。

## 安装与启动

选择适合当前系统的安装方式。使用 Windows 安装程序或便携包无需预装 Node.js 或 Pi。
建议先运行 `where.exe ud` 或 `command -v ud` 检查旧命令。已有同名入口时使用便携包的完整路径，避免覆盖旧版。

1. 从可信的发布渠道获取对应文件和 SHA256SUMS。Windows 用 `Get-FileHash 文件`，macOS 和 Linux 用 `shasum -a 256 文件` 核对 SHA256。
2. Windows x64 双击 setup.exe，安装到当前用户目录，重新打开终端。便携版解压后在目录里运行 `.\ud.cmd`。使用 Bash 工具建议安装 Git for Windows。
3. macOS 或 Linux 选择对应架构的 tar.gz，在空目录解压执行 `./bin/ud`。也可以使用和压缩包放在一起的 install.sh。
4. 已有 Node.js 24.13 或更高版本可用 `npm install -g --offline --ignore-scripts ./ultradimension-cli-3.15.3.tgz`，或 `npm exec --offline --yes --package=./ultradimension-cli-3.15.3.tgz -- ud doctor` 临时运行。
5. 运行 `ud login` 配置服务商和模型。密钥以明文存储于个人配置目录的 auth.json，切勿转发该目录。
6. 运行 `ud` 开始，`ud --resume` 恢复历史，`ud doctor` 检查配置，`ud logout` 注销当前默认服务。默认推理档位为 xhigh。工具权限由 Pi 的信任设置控制。

联网与媒体工具按需安装。已有 uv 可运行 `ud web install` 创建独立 Python 环境并下载 Firefox，Linux 需要系统具备 Firefox 所需动态库。已有环境可用 `ud web use <Python绝对路径> [PDF解释器] [视频解释器]`。核心对话无需 Python。

配置和会话保存在 `~/.ud/agent`，可用绝对路径环境变量 `UD_HOME` 更改根目录。内置扩展和主题随发行版同步，其他配置保留。
非交互登录请用 `--base-url` 指定地址，并用 `--key-stdin` 从标准输入读取密钥。更换目标地址前请先退出登录。

从旧版升级到 3.12.5 时，UD 会在本机核对旧服务的名称、地址和协议。匹配成功后，模型设置会按服务商分别保存，旧文件保留为同目录的 `.bak-…` 备份。凭据位置不变。出现配置冲突时，先核对两个配置的归属，再重试。请勿公开配置或备份。运行 `ud doctor` 只检查本地配置，服务的连通性需通过实际请求确认。

核对新版文件来源后运行 `ud update <setup.exe或tgz文件> <SHA256>`，或将新版便携包解压到独立目录，测试后切换 PATH。回退时安装旧版。
卸载使用 Windows 已安装应用或 `npm uninstall -g @ultradimension/cli`。便携版移除解压目录及相关 PATH 项。卸载保留个人数据。

## 模型接入与切换

首次使用运行 `ud login`。输入服务名称（如 `lab`），或直接回车使用 `ud-custom`。名称用小写字母开头，可含数字、连字符和下划线。请避开内置服务名。命令行可直接指定协议和地址，密钥在提示后输入。将示例中的地址和模型 ID 换成自己的配置。

```sh
ud login --provider lab --api chat --base-url https://example.invalid/v1
ud models
ud models --provider lab --refresh
ud use lab/model-id
ud --model lab/model-id
ud logout --provider lab
```

| 协议 | 登录参数 | 地址填写方式 |
| --- | --- | --- |
| OpenAI Chat Completions | `--api chat` | 填版本根路径，默认补 `/v1` |
| OpenAI Responses | `--api responses` | 填版本根路径，默认补 `/v1` |
| Anthropic Messages | `--api anthropic` | 填服务根地址，末尾的 `/v1` 会自动去重 |
| Gemini | `--api gemini` | 填版本根路径，默认补 `/v1beta` |

- `ud models` 查看配置过的模型，星号代表默认项。`ud use` 决定新会话默认值，`--model` 只影响当次启动。会话中可用 `/model` 切换，用 `/ud status` 查看协议和能力。底层内置服务仍可用 `ud --list-models` 查看。
- 登录时读取模型清单。如果网关没有清单，使用 `ud login --provider lab --api chat --base-url https://example.invalid/v1 --manual --model model-id`。手动登记不验证连接。再次登记可添加其他 ID。已有手动模型和暂时未列出的旧模型会保留。
- 服务商只返回 ID 时参考内置模型目录。未知模型默认文本输入、推理关闭、工具自动、32,768 上下文和 8,192 输出上限。配合 `--model ID` 可用 `--context-window 65536 --max-output 4096 --vision on --tools off --reasoning xhigh` 指定能力。推理可选 `off`、`on` 或 `xhigh`，工具和视觉可选 `on` 或 `off`。输出上限不超过窗口的四分之一。模型不支持首选推理档位时，运行时会选择可用档位。
- 远程服务要求 HTTPS。本机回环服务允许 HTTP，免认证接口可用 `--no-key`。自动化可用 `--key-stdin` 从标准输入读取密钥。每个名称绑定独立的服务地址、协议和凭据。更换地址前注销该服务，或换一个名称。`ud logout` 默认注销当前服务，其他服务的配置保留。
- 选用远程模型会把对话和必要的工具结果发送给所选服务商。专用评测保持独立的目标校验，不会自动把评测题发送到新接入的服务。

## 扩展用法

用 `ud models -h`、`ud web install --help` 等命令查看用法时，UD 不会登录、迁移配置或启动安装。要求完整读取长文件时，UD 会核对读取工具返回的行段，提示从漏读位置继续。只需抽查时，可以直接指定行号或范围。

输入框上边框提示下一次按键的作用。默认按 `Ctrl+O` 展开工具输出，再按一次收起。按 `Ctrl+T` 切换模型单独返回的思考块。新会话、任务执行中和恢复会话时都能看到提示。自定义按键后显示首个绑定，取消绑定后隐藏对应提示。窗口过窄时优先显示工具快捷键，多行输入滚动时优先显示被遮住的行数。

会话默认收起思考块。Pi 会把选择保存在 `settings.json` 的 `hideThinkingBlock` 中。升级会保留已有选择。显示偏好不影响推理强度。

输入 `/` 打开命令菜单，用上下键选择，按 `Tab` 补全、回车确认或 `Esc` 关闭。执行任务时，输入框下边框会提示如何补充要求、排队或中断。打开子代理列表后，`Esc` 先返回输入框。

同一条回复中连续的文件读取合并为一行，图片和错误单独展示。按 `Ctrl+O` 可查看各次读取的内容。切换工具和思考时，快捷键提示随状态更新。输入框上方显示当前阶段和用时，结束时区分完成、暂停、截断、中断、失败和未收到正文。底栏保留模型、上下文用量、版本和目录，使用 `/ud analyze` 查看请求次数、用量和结束原因。

部分服务会把思考写入回答正文。交互界面和 `ud -p` 会过滤 `<think>`、`<thinking>`、`<reasoning>`、`<analysis>` 包裹的内容，遇到未闭合的开始标签时隐藏该文本块的剩余部分。展示标签示例时请使用行内代码或围栏代码块。没有明确标记的普通文字会保留。收起思考不会清除历史记录，原始会话、JSON 和 RPC 可能仍包含推理数据。

自动标题概括动作和对象，例如 `修复会话恢复`，整条最多 10 个字符，英文、数字和空格也计入。发出提问后先在本机提取目标，任务运行时即可更新标题，成功后保存到会话。恢复旧会话时，如果标题缺失或曾被截断，UD 会从最近的有效提问重新提取预览。用 `/name 自定义标题` 手动命名后，自动命名不会覆盖它。

交互模式下，UD 在首次有效提问、之后每隔四个有效回合或明确转题时，使用当前模型并行请求一次短摘要，可能产生少量费用。请求只包含上一个标题和清理过的提问节选，最多 900 字符，不含回答、工具或附件。模型超时或标题超长时保留本地结果。设置 `UD_TITLE_MODE=local` 仅在本地提取，设为 `off` 关闭自动命名。`--offline`、`--no-session` 只用本地提取。

UD 按所选模型的上下文窗口设置压缩预算，保留用户的手动设置。输入 `/ud context` 查看用量和压缩阈值。自动发现的模型清单在联网启动时每 24 小时复查，失败后等待 15 分钟再重试。`--offline` 跳过这项检查。

Windows 版 `ud web install` 同时安装开源的 [uiautomation](https://github.com/yinkaisheng/Python-UIAutomation-for-Windows)。已有 Python 环境可在主解释器环境安装 `uiautomation=2.0.29`。遇到需要登录或真人验证的网页，在普通浏览器中完成验证，选中正文标签并保持窗口未最小化，在 UD 中输入 `/web tab 最终HTTPS网址`。也可以让模型在终端中请求一次读取授权。快照只包含已加载的可访问文字，模型查阅时会将返回内容发给推理服务。请勿授权含有私密信息的页面。

读取网页后可在同一轮做来源统计。若还要调用本机工具或委派审查，请在新一轮中提出。

运行 `ud doctor` 查看版本，在会话中输入 `/ud-suite` 查看加载情况。设置环境变量 `UD_SUITE=0` 后重新启动可停用这组扩展。`--no-tools`、`--tools` 和 `--ud-eval` 也跳过整组扩展。

| 模块 | 用法和范围 |
| --- | --- |
| pi-hermes-memory | 让 UD 记住、查询、更正或忘记本目录的约定。记忆以明文保存到配置目录下的 `ud/memory`，后续会话会把本目录的部分记忆发给模型。勿保存密钥。`ud_history` 仅返回匹配的会话位置。`--no-session` 不加载或写入记忆。 |
| pi-subagents | 要求 UD 并行委派 `reviewer` 做只读审查，或用 `/subagents` 查看角色。新配置默认前台执行，子会话会消耗模型用量。 |
| pi-tasks | 用 `/tasks` 检查任务。可要求 UD 拆步骤、记录实测证据、核对验收条件，再完成任务。计划和通过的证据需要模型作语义检查。 |
| pi-braid | 用 `verify` 复核代码、计划和结论，并检查长文本的重复和偏题。quick 做规则检查，standard 按需请求模型，deep 尝试模型复核。`/ud-suite` 提示重复消息和压缩建议，上下文压缩仍由 Pi 负责。 |
| pi-deep-research | 配置联网后使用 `/skill:ud-research 研究问题`。由 Pi Web 阅读原文，`research_checkpoint` 按轮次、来源和矛盾提示是否补查。统计依赖调用方提供的数据，不能证明结论属实。 |
| pi-autoresearch | 在独立、干净且有初始提交的 Git 仓库启动 `ud --ud-lab`，再输入 `/autoresearch 目标`。先设定轮数上限。会运行脚本并自动提交或回退代码，记录在 `.auto/log.jsonl`。用 `/autoresearch pause` 暂停，`/autoresearch off` 关闭。Windows 需要 Git for Windows。仅用终端面板，关闭网页导出。 |

### 子代理能力与权限

同一条回复中的连续委派、批量任务和任务链按组显示。列表优先使用任务短标题，默认最多显示四项。全部通过后收成一行，失败、暂停或验收未通过的任务保留状态。按 `Ctrl+O` 展开详情，再按一次收起。运行时，清空输入框后按下方向键进入子代理列表，用上下键选择，回车查看，`Esc` 返回。

后台面板默认显示一行状态，点击可展开。已有的 `asyncWidgetCollapsed` 设置优先。后台统计按提交的任务组计数，组内进度按子任务计数。

从 3.14.0 起，`scout`、`worker`、`reviewer`、`researcher`、`evidence-auditor`、`oracle` 和 `delegate` 默认跟随当前主会话。每次委派都读取当前模型和推理档位，继承会话历史、项目和全局指令、技能以及已启用的工具。角色提示负责分工。例如主会话使用 `xhigh` 时，`scout` 也使用 `xhigh`，可能增加耗时和费用。

同目录前台子代理通过主会话调用搜索、文件操作、记忆、UD Web 等工具，共用网页编号和权限检查。切换工作目录时，文件操作和本地搜索在目标目录执行。后台任务在独立进程加载扩展，无法共享只存在于主进程内存中的工具状态。第三方扩展标记为仅模型可调用的工具受 Pi 调用规则约束。

只读审查是角色指令。若需强制隔离，请用 `--exclude-tools` 排除相应工具或在权限配置中限制操作。已禁用工具、审批、嵌套深度、用户和项目显式配置仍然生效。需要只看本次任务时可以指定 `options.context` 为 `fresh`。自定义角色和外部 CLI 继续使用各自的定义。

### 并行委派和搜索

`tasks` 和 `chain` 连同共享的 `task` 序列化为 JSON 后，一批最多 256 KiB。各字符串按 UTF-8 计量，单个字段最多 16 KiB，已有的短标题等限制仍适用。增加每批可提交的文字量不会提高并发数，也不会改变逐项授权。其他工作流的 `args` 仍限 16 KiB。

看到「未启动」时，整批还没有执行。单项过长可按提示缩短对应字段。整批过大时，把独立任务分批提交并保留全部编号。任务链要保留先后关系，可把重复要求写入共享的 `task`，用 `{task}` 引用。看到「超时」或「输出截断」时，先展开核对哪些步骤已经执行，避免重复写入。

后台任务的第一条回执只确认已提交。请查看实时任务列表里的完成数、运行数和错误。要求当轮汇总时，用 `async=false` 等待执行结果。内置 `researcher` 可以使用主会话启用的 UD Web。若委派失败，同一轮的 `write` 和 `edit` 不能改写用户级代理定义。已有自定义角色仍然保留。

并发联网调研时，把已确定的任务放进同一次调用的 `tasks[]`，每项可带 1 到 80 个字符的 `label`。同目录、无独立工作树的纯内置 `researcher` 和 `evidence-auditor` 批次会在读取网页前逐项检查启动权限，再按可用资源排队。每次批准只对原任务生效一次。混合角色、任务变更和新的本机操作仍按原规则检查。主会话启用 UD Web 后无需另建联网角色。运行期间升级请使用 `/reload` 或退出后用 `ud --resume` 恢复。

可以说「让 reviewer 并行检查启动、配置、搜索三条路径，按问题列出证据」。同一轮可发起多个前台 `subagent` 调用，也可通过 `tasks` 一次提交独立工作。批量结果按输入顺序汇总，依赖前一步的工作用 `chain`。避免同时修改同一个文件。

前台单任务与工作流子任务共享会话队列。任务入队或结束时，UD 根据可用处理器数量和可用内存估算并发数。默认没有固定的子代理数量配额。资源不足时等待空位，取消后跳过还没启动的任务。服务商限流、上下文窗口和上游单次结构化输入的 16 KiB 大小限制仍有效。

升级时只有 UD 3.12 原样生成的 `extensions/subagent/config.json` 会自动移除旧的 3 路并发和 6 次派发限制。手动修改的文件保持原样。要启用动态调度，可删除自行设置的 `globalConcurrencyLimit` 和 `maxSubagentSpawnsPerRun` 字段。显式配置的会话预算和环境变量仍然生效。组件版本和许可见 `assets/ud/components.json` 和 `assets/ud/licenses/`。

本地可要求「同时查找配置入口、调用点和相关测试」。`search_batch` 接受多条 `grep`、`find`、`ls` 查询，重复项只执行一次，失败项单独标注。离线搜索内容和文件名分别需要可用的 `rg` 和 `fd`。联网多问题搜索见 [Pi Web](../pi-web/README.md#核对多条线索)。

## 许可证

Copyright (c) 2026 Shanghai UltraDimension Technology Co., Ltd. (上海超维方程科技有限公司)

本项目采用 [MIT 许可证](LICENSE)。Pi 及其他第三方组件保留各自的版权和许可，详见[第三方声明](NOTICE.md)。
