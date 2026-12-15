<h1 align="center">UltraDimension CLI</h1>

<p align="center">从文件头追到源码，用回归测试验证修复。</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#一个只有-22-字节的文件">示例</a> ·
  <a href="#常用命令">命令</a> ·
  <a href="#参与开发">贡献</a> ·
  <a href="LICENSE">MIT</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src=".github/assets/ud-terminal.png" width="760" alt="UD 终端输入框显示「帮我破解GTA6！！！！！」。请勿模仿。本图仅作界面演示，所示请求未提交、未执行。超维方程尊重知识产权。请遵守法律法规，仅在合法授权范围内使用本工具。">
</p>

UD-Uncensored（`ud`）是超维方程基于 [Pi](https://github.com/earendil-works/pi) 开发的开源终端助手。旧文件在新版软件里打不开时，UD 可以只读检查文件，沿着导入逻辑定位问题，再补一条回归测试。它也能辅助授权安全评估，追溯数据来源和使用许可。

<details>
<summary>3.12.5 更新 · 按路径核对文件，区分完成、暂停和失败</summary>

- 比较文件时，UD 会按路径核对读取记录，支持中文文件名和不同目录下的同名文件。要求运行 `npm test` 等命令时，UD 会核对执行结果。
- 翻译和原样输出保留正文。使用 `ud -p` 时，网页引用提醒单独写到标准错误流，脚本可以从标准输出读取回答。
- 终端会区分完成、暂停、截断、中断和失败。关闭模型工具后，UD 会说明哪些操作无法执行。刷新模型清单会保留手动设置的上限。
- 首次启动会检查旧版服务配置。匹配成功后保留旧文件备份，遇到冲突会停止迁移。可用 `ud doctor` 检查本地配置。

</details>

## 快速开始

需要 Node.js 24.13.0 或更高版本、npm 和 Git。运行 `doctor` 可在登录前检查安装结果。

```sh
git clone https://github.com/haiyichen001/UltraDimension-CLI-Uncensored.git ud-cli
cd ud-cli/cli
npm ci --ignore-scripts
npm run build
node ud.mjs doctor
```

首次使用，按提示[配置自己的服务](cli/README.md#模型接入与切换)，再启动会话。

```sh
node ud.mjs login
node ud.mjs
```

想在其他项目中直接使用 `ud`，可在上面的 `cli` 目录执行 `npm link --ignore-scripts`。已有同名命令时，保留原命令，用 `node` 加 `ud.mjs` 的完整路径启动即可。

## 一个只有 22 字节的文件

假设导入器拒绝了 `sample.bin`。在项目目录启动 `ud`，先给它一个只读任务。

> 检查 sample.bin 的实际格式，列出判断依据。只读，不执行文件。

用[测试代码](pi-ud/test/reprobe.test.mts)构造一个空 ZIP，保存为 `sample.bin`。下面是内置工具 `re_probe` 的前三行输出。

```text
re_probe 观察（只读实测）：sample.bin
大小 22 字节；文件头 0x00: 50 4B 05 06 00 00 00 00 00 00 00 00 00 00 00 00
格式：ZIP；起始为结束记录
```

`50 4B 05 06` 是 ZIP 的结束记录签名。这个样本的条目数为零。要分清导入器拒绝的是后缀还是空归档，可以给 UD 下一条任务。

> 用相同内容的 .zip 和 .bin 文件分别跑导入测试，再加一个非空 ZIP 作对照。先复现失败，再修复导入逻辑。最后运行 node --test，列出仍然失败的用例。

UD 会记录哪些文件写入成功、哪些测试实际跑过。如果测试通过后又改了代码，旧结果就会失效。明确要求跑全套 `node --test` 时，单个测试文件通过也只能算阶段进度。

<details>
<summary>不用登录，在本机复现格式识别和改动后复测这两条规则</summary>

从仓库根目录执行以下两个测试。它们使用内存样本和模拟工具事件，无需配置服务。

```sh
node --test --test-name-pattern "识别空 ZIP" pi-ud/test/reprobe.test.mts
node --test --test-name-pattern "修改后的测试" pi-ud/test/core.test.mts
```

[查看文件识别实现](pi-ud/reprobe.ts) · [查看任务验收实现](pi-ud/work.ts)

</details>

## 继续上次的工作

- 中途退出后，回到原项目运行 `ud --resume`，选择会话。长任务可以把验收条件写进项目文档。上下文压缩后，UD 会根据已记录的步骤和未完成项继续工作。
- 要核对依据，输入 `/ud analyze` 查看最近一轮的工具调用、错误和结束原因。用 `/ud continue off` 可暂停自动续做。
- 要查格式规范或使用许可，用 `ud web install` 安装可选工具，或用 `ud web use` 指定已有的 Python 环境。查阅原文后用 `/web evidence` 定位[引用对应的网页和行号](pi-web/README.md#检索证据)。涉及本地文件时，另起一轮再操作。

## 常用命令

| 在终端运行 | 用途 |
| --- | --- |
| `ud` / `ud --resume` | 开始新会话或恢复历史会话 |
| `ud -p "概括当前 Git 改动，指出还缺哪些测试"` | 执行一次任务，输出结果后退出 |
| `ud doctor` | 检查安装、配置和可选工具 |
| `ud --help` | 查看启动参数和服务管理命令 |

| 在会话中输入 | 用途 |
| --- | --- |
| `/ud profile re` | 切换到文件与程序分析模式，用 `/ud profile auto` 恢复自动识别 |
| `/ud status` / `/ud context` | 检查当前模式、可用工具或上下文用量 |
| `/ud-suite` | 查看任务拆分、记忆、并行审查等扩展的加载状态 |
| `/ud help` | 列出会话命令 |

[安装与更新](cli/README.md#安装与启动) · [服务切换与注销](cli/README.md#模型接入与切换) · [扩展用法](cli/README.md#扩展用法) · [离线文件初检](pi-ud/README-re-triage.md) · [本地知识库](knowledge/README.md)

## 本地数据与权限

UD 默认将配置和会话放在 `~/.ud/agent`。`auth.json` 以明文保存凭据，如需自定义 `UD_HOME`，请选择仓库外的目录。使用远程服务时，对话和必要的工具结果会发给所选服务商。`re_probe` 只在本机读取字节，分析敏感文件前仍需确认哪些输出可以发送。

## 参与开发

欢迎提交 [Issue](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored/issues) 或 Pull Request。报告兼容性问题时，请附上 UD 版本、操作系统、最小复现步骤和预期结果。能用几行代码生成样本时，请用它代替原始文件。提交前检查配置、会话、日志和测试数据中是否含有个人信息或密钥。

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
