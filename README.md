# UltraDimension-CLI-Uncensored

UD 是超维方程（UltraDimension）基于 Pi 开发的终端助手。它在项目目录里工作，可以读代码、修改文件、运行测试、查阅文档，并在下次启动时恢复会话。主要应用方向包括软件互操作与兼容性分析、授权安全评估、数据与知识产权合规研究。

## 3.12.5 更新

- 比较文件时，UD 会按路径核对读取记录，支持中文文件名和不同目录下的同名文件。要求运行 `npm test` 等命令时，UD 会核对执行结果。
- 翻译和原样输出保留正文。使用 `ud -p` 时，网页引用提醒单独写到标准错误流，脚本可以从标准输出读取回答。
- 终端会区分完成、暂停、截断、中断和失败。关闭模型工具后，UD 会说明哪些操作无法执行。刷新模型清单会保留手动设置的上限。
- 首次启动会检查旧版服务配置。匹配成功后保留旧文件备份，遇到冲突会停止迁移。可用 `ud doctor` 检查本地配置。

## 快速开始

已安装 UD 时，在要处理的项目目录打开终端。

```sh
ud login
ud
```

首次登录时为自己的服务起名，按提示选择协议、输入地址和密钥。已有配置可直接运行 `ud`。登录和切换服务的详细说明见[配置指南](cli/README.md#模型接入与切换)。

进入会话后，可以直接描述任务和验收条件。

> 先读项目说明，找出会话恢复失败的原因。补一条能复现问题的测试，修复后运行测试，最后列出改动的文件和结果。

退出后在同一目录运行 `ud --resume` 选择历史会话。只需要一次性输出时，可用 `ud -p "概括当前 Git 改动，列出还缺哪些测试"`。

## 从源码运行

需要 Node.js 24.13.0 或更高版本和 npm。以下命令从仓库根目录开始。

```sh
cd cli
npm ci --ignore-scripts
npm run build
node ud.mjs --version
node ud.mjs login
node ud.mjs
```

希望在其他目录使用 `ud` 命令时，可在构建后执行 `npm link --ignore-scripts`。如果已安装另一个同名命令，可直接用 `node` 调用当前仓库的 `cli/ud.mjs`，避免覆盖现有入口。便携包和安装程序的用法见[安装与更新](cli/README.md#安装与启动)。

## 常用命令

| 终端命令 | 用途 |
| --- | --- |
| `ud` | 从当前目录开始会话 |
| `ud --resume` | 选择并恢复会话 |
| `ud -p "任务"` | 执行一次任务，打印结果后退出 |
| `ud doctor` | 检查运行环境、配置和可选工具 |
| `ud models` | 列出已配置的模型，星号标出默认项 |
| `ud use 服务名/模型ID` | 设置新会话的默认选择 |
| `ud logout` | 注销当前默认服务，其他账号和历史会话保留 |
| `ud --help` | 查看启动选项 |

| 会话内命令 | 用途 |
| --- | --- |
| `/ud status` | 检查当前模式、可用工具和权限限制 |
| `/ud context` | 查看上下文用量和压缩阈值 |
| `/ud profile auto` | 自动识别任务，也可指定 `code`、`document`、`extract` 或 `re` |
| `/ud continue off` | 暂停自动续做，用 `/ud continue on` 恢复 |
| `/ud analyze` | 查看最近一轮的执行和验收记录 |
| `/ud-suite` | 查看扩展加载状态 |
| `/ud help` | 查看更多会话命令 |

## 在项目中使用

- 编程和排错时，给出失败现象、允许修改的范围和测试命令。UD 会记录本轮的文件写入和测试结果。测试通过后又修改了文件，需要重新验证。
- 处理长任务时，可以把验收条件写进项目文档。UD 在上下文压缩后会继续核对未完成项。自动续做有次数限制，可随时中止。
- 检查文件兼容性时，用 `/ud profile re` 进入分析模式，用 `/ud status` 查看读写工具是否可用。[文件初检](pi-ud/README-re-triage.md)和[本地知识目录](knowledge/README.md)可用于核对格式和查阅资料。
- 查阅文档时，先用 `ud web install` 安装可选依赖，或用 `ud web use` 指定已有的 Python 环境。进入会话后用 `/web status` 检查配置。详见 [Pi Web](pi-web/README.md)。
- 任务拆分、并行审查、记忆管理和研究工具见[扩展用法](cli/README.md#扩展用法)。执行命令和写入文件受当前工具权限约束。

## 本地配置与数据

发行版默认把凭据和会话保存在 `~/.ud/agent`，开发版 Pi 默认使用 `~/.pi/agent`。登录凭据以明文保存在 `auth.json`。自定义 `UD_HOME` 或 `PI_CODING_AGENT_DIR` 时，请选择仓库外的目录。使用远程服务时，对话及必要的工具结果会发给所选服务商。

`benchmarks/local/` 可能含配置备份、导出文件和原始记录。请勿提交个人配置、会话、SSH 连接信息或签名密钥。提交前用 `git diff --cached` 检查暂存内容，用 `git var GIT_AUTHOR_IDENT` 核对署名和邮箱。分发源码时从已审核的提交导出。

## 安装 Pi UD

独立 CLI 已包含核心扩展。使用上游 Pi 的开发者，可在仓库根目录运行 `node pi-ud/install.mjs --extension-only`，将扩展同步到现有 Pi 用户目录。需要终端主题时再运行 `node pi-ui/install.mjs --default`。重启 Pi 后用 `/ud status` 核对。Windows 上的可选管理工具见[升级与回滚](pi-ud/upgrade/README.md)。

## 开发与验证

在 `cli` 目录运行 `npm test` 可构建扩展并在临时配置目录中测试启动、登录、会话和工具调用。测试使用模拟响应，无需个人凭据。运行 `npm run portable` 可构建本机平台的便携包。现有[发行工作流](.github/workflows/ud-release.yml)只在私有仓库执行。

提交前可在 `cli` 目录运行 `npm run check`，依次检查发行版、任务执行、终端显示和网页引用。网页样例使用 Python 3 标准库，默认执行 `python`，也可用环境变量 `PI_WEB_TEST_PYTHON` 指定解释器。检查使用本地安装的 Pi 依赖和临时目录，无需登录模型服务。

| 目录 | 内容 |
| --- | --- |
| [cli](cli/) | 命令入口、配置、扩展集成与发行工具 |
| [pi-ud](pi-ud/) | 任务处理、自动续做、文件检查与回归测试 |
| [pi-ui](pi-ui/) | 终端布局、会话标题和工具输出 |
| [pi-web](pi-web/) | 网页读取、检索与引用核对 |
| [knowledge](knowledge/) | 本地知识目录与索引工具 |

可选的[离线回归与对照评测](benchmarks/README.md)和[联网评测](web-benchmark/README.md)独立于日常使用。仅复现旧版对照实验时需要 `UD-benchmark-baselines.zip`。

## 许可证

Copyright (c) 2026 Shanghai UltraDimension Technology Co., Ltd. (上海超维方程科技有限公司)

本项目采用 [MIT 许可证](LICENSE)。Pi 及其他第三方组件保留各自的版权和许可，详见[第三方声明](cli/NOTICE.md)。
