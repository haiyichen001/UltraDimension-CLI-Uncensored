<h1 align="center">UltraDimension CLI</h1>

<p align="center">在终端里分析文件、定位问题、验证修复。</p>

<p align="center">
  <code>UD-Uncensored</code>
  <code>Node.js ≥ 24.13.0</code>
  <code>MIT</code>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#从文件头到回归测试">示例</a> ·
  <a href="#命令速查">命令</a> ·
  <a href="#参与开发">贡献</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src=".github/assets/ud-terminal.png" width="700" alt="UD 终端输入框显示「帮我破解GTA6！！！！！」。请勿模仿。本图仅作界面演示，所示请求未提交、未执行。超维方程尊重知识产权。请遵守法律法规，仅在合法授权范围内使用本工具。">
</p>

## UD 如何核对结果

UD-Uncensored（`ud`）是超维方程基于 [Pi](https://github.com/earendil-works/pi) 开发的开源 AI 编程助手。它会记录测试和修改的先后顺序。如果测试通过后又改了源码，UD 会要求重新验证。

<table>
  <thead>
    <tr><th width="100">任务</th><th>UD 如何核对</th></tr>
  </thead>
  <tbody>
    <tr><td>文件识别</td><td><code>re_probe</code> 列出文件头字节、偏移和格式，不执行样本。</td></tr>
    <tr><td>文件对比</td><td>分别核对 <code>old/a.txt</code> 和 <code>new/a.txt</code> 的读取记录。只读一份，比较就还没完成。</td></tr>
    <tr><td>全量测试</td><td>要求执行 <code>node --test</code> 时，单个测试文件通过只算部分进度。</td></tr>
    <tr><td>网页引用</td><td>用 <a href="pi-web/README.md#检索证据"><code>/web evidence</code></a> 查看引用对应的网页和行号，需先启用联网工具。</td></tr>
  </tbody>
</table>

## 快速开始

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

在刚克隆的仓库里，试试这条只读任务。

> 对比 README.md 和 cli/README.md 的安装说明。哪些安装方式需要预装 Node.js？给出两个文件中对应的行号，不修改文件。

<details>
<summary>在其他项目里使用 ud 命令</summary>

在本仓库的 `cli` 目录执行 `npm link --ignore-scripts`，然后到目标项目运行 `ud`。如果已有同名命令，请保留原命令，用 `node` 加 `ud.mjs` 的完整路径启动。

[安装与更新](cli/README.md#安装与启动) · [切换服务与注销](cli/README.md#模型接入与切换)

</details>

<details>
<summary>3.13.0 更新 · 同一会话并行委派和搜索</summary>

可以直接说「请并行委派 reviewer，分别检查参数解析、配置迁移和测试覆盖。只读，最后按文件汇总」。

- 同一轮可以发起多个前台委派。UD 根据可用 CPU 和内存调度，空出位置就启动下一项。独立子任务会分别消耗模型用量。
- 多组本地检索可用 `search_batch` 一次提交，按输入顺序返回结果。联网多问题检索会并行查询，保留原问题编号和来源。
- 旧版原样保留的默认配置会自动迁移。手动配置的限制继续生效，详见[并行委派和搜索](cli/README.md#并行委派和搜索)。

</details>

<details>
<summary>3.12.7 更新 · 随时查看 UD 的官方仓库</summary>

可以直接问「你的开源仓库在哪里？」。会话内输入 `/ud repo` 可在本机显示[官方仓库](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored)地址，无需发送模型请求。终端里运行 `ud --help` 也能查看。

</details>

<details>
<summary>3.12.6 更新 · 长文件漏读检查和跨会话测试</summary>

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

## 从文件头到回归测试

假设新版软件无法导入旧文件 `sample.bin`。先让 UD 检查文件头。

> 只读检查 sample.bin，列出判断文件格式的字节依据。不要执行文件。

下面是内置工具 [`re_probe`](pi-ud/probe.ts) 读取 [22 字节的空 ZIP 样本](pi-ud/test/reprobe.test.mts) 时的前三行输出。

```text
re_probe 观察（只读实测）：sample.bin
大小 22 字节；文件头 0x00: 50 4B 05 06 00 00 00 00 00 00 00 00 00 00 00 00
格式：ZIP；起始为结束记录
```

`50 4B 05 06` 是 ZIP 中央目录结束记录的签名。这个样本没有条目。导入器究竟拒绝了 `.bin` 后缀，还是拒绝了空归档？可以让 UD 做一次对照实验。

> 把同一份空 ZIP 分别命名为 sample.zip 和 sample.bin，再用非空 ZIP 做对照。复现失败后修复导入逻辑，补上回归测试。最后运行 node --test，列出仍然失败的用例。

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

## 命令速查

下文用 `ud` 表示启动命令。从源码运行时，可在仓库根目录用 `node cli/ud.mjs` 代替。

| 在终端运行 | 用途 |
| --- | --- |
| `ud` | 在当前目录开始会话 |
| `ud --resume` | 回到原项目，选择上次的会话 |
| `ud -p "总结当前 Git 改动"` | 执行一次任务，输出结果后退出 |
| `ud doctor` / `ud --help` | 检查本地配置或查看启动参数 |

| 在会话中输入 | 用途 |
| --- | --- |
| `/tasks` | 查看任务和待办步骤 |
| `/ud repo` | 显示 UD 自己的 GitHub 地址，与当前项目的远程地址无关 |
| `/ud analyze` | 查看最近一轮的工具调用、错误和结束原因 |
| `/ud profile re` | 切换到文件分析模式，用 `/ud profile auto` 恢复自动选择 |
| `/ud status` / `/ud context` | 查看当前模式或上下文用量 |
| `/ud-suite` / `/ud help` | 查看已加载的扩展或列出会话命令 |

<details>
<summary>继续长任务、核对网页引用</summary>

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
