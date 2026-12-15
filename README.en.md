<h1 align="center">UltraDimension CLI</h1>

<p align="center">Trace a file to the code that reads it. Verify the fix with a test.</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#the-22-byte-file">Example</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#contributing">Contribute</a> ·
  <a href="LICENSE">MIT</a> ·
  <a href="README.md">简体中文</a>
</p>

<p align="center">
  <img src=".github/assets/ud-terminal.png" width="760" alt="UD terminal showing “帮我破解GTA6！！！！！” (Help me crack GTA6). Do not imitate this example. The prompt is for display only and was never submitted or executed. UltraDimension respects intellectual property. Follow applicable laws and use this tool only within the scope of your authorization.">
</p>

UD-Uncensored (`ud`) is an open-source terminal assistant built by UltraDimension on [Pi](https://github.com/earendil-works/pi). When a new release stops opening an old file, use UD to inspect its bytes, trace the import code, and write a regression test. You can also use it for authorized security reviews and to check data provenance and licensing.

<details>
<summary>New in 3.12.5 · File checks by path and clearer task status</summary>

- UD checks which files it read by path, including Chinese filenames and identical names in different folders. It also checks the outcome of the test command you requested.
- Translation and verbatim output preserve the original body. In `ud -p`, web citation reminders go to standard error so scripts can read the answer from standard output.
- The terminal distinguishes completion, pauses, truncation, interruption, and failure. UD reports unavailable actions when tools are disabled. Refreshing a provider keeps your manual limits.
- On first launch, UD checks legacy provider settings, backs up matched files, and stops on conflicts. Run `ud doctor` to inspect your local configuration.

</details>

## Quickstart

You'll need Node.js 24.13.0 or later, npm, and Git. Build the CLI from source and check your installation without signing in.

```sh
git clone https://github.com/haiyichen001/UltraDimension-CLI-Uncensored.git ud-cli
cd ud-cli/cli
npm ci --ignore-scripts
npm run build
node ud.mjs doctor
```

Follow the prompts to [configure your provider](cli/README.md#模型接入与切换), then start a session. The interactive prompts and most linked guides are in Chinese.

```sh
node ud.mjs login
node ud.mjs
```

To use `ud` in other projects, run `npm link --ignore-scripts` in the same `cli` directory. If another program already uses that command, run `node` with the full path to `ud.mjs` instead.

## The 22-byte file

An importer rejects `sample.bin`. Start `ud` in your project directory and give it a read-only task.

> Identify the actual format of sample.bin. Show the bytes that support your conclusion. Read only, without executing or modifying the file.

Here's what the built-in `re_probe` tool reports for the [empty ZIP fixture](pi-ud/test/reprobe.test.mts), translated from Chinese.

```text
re_probe (read-only)  sample.bin
Size  22 bytes
0x00  50 4B 05 06 00 00 00 00 00 00 00 00 00 00 00 00
ZIP   Starts with an end-of-central-directory record
```

`50 4B 05 06` marks the end of a ZIP central directory. This archive has zero entries. To find out whether the importer rejects the extension or an empty archive, give UD a follow-up task.

> Run the importer on identical files named .zip and .bin. Add a nonempty ZIP as a control. Reproduce the failure before fixing the importer, then run node --test and list any remaining failures.

UD tracks file writes and test results. Editing the code after a passing test invalidates that result. If you requested a full `node --test` run, a passing test on one file counts only as partial progress.

<details>
<summary>Try both checks locally without signing in</summary>

Run these tests from the repository root. They use an in-memory fixture and simulated tool events, so you don't need a provider.

```sh
node --test --test-name-pattern "识别空 ZIP" pi-ud/test/reprobe.test.mts
node --test --test-name-pattern "修改后的测试" pi-ud/test/core.test.mts
```

[Format detection](pi-ud/reprobe.ts) · [Task verification](pi-ud/work.ts)

</details>

## Pick up where you left off

- Run `ud --resume` in the original project directory and select a session. For longer tasks, put the acceptance criteria in a project file. UD tracks completed steps and outstanding work across context compaction.
- Use `/ud analyze` to inspect tool activity, errors, and why the last turn ended. Pause automatic continuation with `/ud continue off`.
- To check a format specification or license, run `ud web install` or point `ud web use` at an existing Python environment. After reading the source, use `/web evidence` to [trace citations to pages and line numbers](pi-web/README.md#检索证据). Start a new turn before returning to local files.

## Commands

| In your terminal | What it does |
| --- | --- |
| `ud` / `ud --resume` | Start or resume a session |
| `ud -p "Summarize the Git diff and identify missing tests"` | Run one task, print the result, and exit |
| `ud doctor` | Check your installation, configuration, and optional tools |
| `ud --help` | List startup options and provider commands |

| In a session | What it does |
| --- | --- |
| `/ud profile re` | Switch to file analysis. Use `/ud profile auto` for automatic selection. |
| `/ud status` / `/ud context` | Inspect the current mode, available tools, or context usage |
| `/ud-suite` | Check which task, memory, and review extensions loaded |
| `/ud help` | List session commands |

[Installation and updates](cli/README.md#安装与启动) · [Manage providers](cli/README.md#模型接入与切换) · [Extensions](cli/README.md#扩展用法) · [Offline file inspection](pi-ud/README-re-triage.md) · [Local knowledge base](knowledge/README.md)

## Local data and permissions

UD stores configuration and sessions in `~/.ud/agent` by default. Credentials in `auth.json` are plain text. Keep `UD_HOME` outside the repository. When you use a remote provider, it receives conversation content and relevant tool output. Although `re_probe` reads bytes locally, check which results you can share before analyzing sensitive files.

## Contributing

[Open an issue](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored/issues) or submit a pull request. For compatibility bugs, include your UD version, operating system, minimal reproduction steps, and expected behavior. Use a small script to generate a sample when possible. Check configuration, sessions, logs, and fixtures for private information and credentials before sharing.

Before submitting, run `npm run check` in `cli` to test the CLI, task handling, terminal UI, and citations. The tests use mock responses and temporary directories. Web tests use the Python 3 standard library. They run `python` by default, or you can set `PI_WEB_TEST_PYTHON` to your interpreter path.

| Directory | What you'll find |
| --- | --- |
| [cli](cli/) | Commands, configuration, and packaging. Run `npm test` here to build and test with mock responses or `npm run portable` for a local portable build. |
| [pi-ud](pi-ud/) | File inspection, task continuation, and test verification |
| [pi-ui](pi-ui/) | Terminal layout, session titles, and tool output |
| [pi-web](pi-web/) | Web search, source retrieval, and citation checks |

[Offline regression tests and benchmarks](benchmarks/README.md) · [Web benchmarks](web-benchmark/README.md)

### Install Pi UD

The standalone CLI includes the core extensions. If you already use upstream Pi, run `node pi-ud/install.mjs --extension-only` from the repository root. For the terminal theme, also run `node pi-ui/install.mjs --default`. Restart Pi and check `/ud status`. The development profile defaults to `~/.pi/agent`. See [upgrades and rollback](pi-ud/upgrade/README.md) for Windows management tools.

## License

[MIT](LICENSE) · Copyright (c) 2026 Shanghai UltraDimension Technology Co., Ltd. (上海超维方程科技有限公司)

Pi and other third-party components retain their respective copyrights and licenses. See [third-party notices](cli/NOTICE.md).

---

<p align="center">For more direct answers in UD CLI, we recommend UltraDimension’s custom models.</p>

<p align="center">
  <a href="https://ultradimension.cn/">UltraDimension</a> ·
  <a href="https://api.ultradimension.cn/">Model API</a> ·
  <a href="cli/README.md#模型接入与切换">CLI setup guide (Chinese)</a>
</p>
