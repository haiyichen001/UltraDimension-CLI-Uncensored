<h1 align="center">UltraDimension CLI</h1>

<p align="center">Inspect files, trace bugs, and verify fixes.</p>

<p align="center">
  <code>UD-Uncensored</code>
  <code>Node.js ≥ 24.13.0</code>
  <code>MIT</code>
</p>

<p align="center">
  <a href="#quickstart">Setup</a> ·
  <a href="#from-file-header-to-regression-test">Demo</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#contributing">Contribute</a> ·
  <a href="README.md">中文</a>
</p>

<p align="center">
  <img src=".github/assets/ud-terminal.png" width="700" alt="UD terminal showing “帮我破解GTA6！！！！！” (Help me crack GTA6). Do not imitate this example. The prompt is for display only and was never submitted or executed. UltraDimension respects intellectual property. Follow applicable laws and use this tool only within the scope of your authorization.">
</p>

## How UD checks its work

UD-Uncensored (`ud`) is an open-source AI coding assistant built by UltraDimension on [Pi](https://github.com/earendil-works/pi). If the code changes after a passing test run, UD calls for a fresh run.

| Task | What you can verify |
| --- | --- |
| Identify a file | `re_probe` reports header bytes, offsets, and format without executing the file. |
| Compare files | UD checks that it read both `old/a.txt` and `new/a.txt`, even though their names match. |
| Run the full suite | When you ask for `node --test`, a passing run on a single file counts as partial progress. |
| Look up a specification | With web tools enabled, [`/web evidence`](pi-web/README.md#检索证据) shows the source page and line numbers for citations. |

## Quickstart

You'll need Git, Node.js 24.13.0 or later, and npm. Build and run the CLI from the repository root.

```sh
git clone https://github.com/haiyichen001/UltraDimension-CLI-Uncensored.git ud-cli
cd ud-cli
npm --prefix cli ci --ignore-scripts
npm --prefix cli run build
node cli/ud.mjs doctor
```

`doctor` checks your local installation without signing in. [Configure a provider](cli/README.md#模型接入与切换) and start a session. The interactive prompts and most linked guides are in Chinese.

```sh
node cli/ud.mjs login
node cli/ud.mjs
```

Try this read-only task in the repository you just cloned.

> Compare the installation instructions in README.md and cli/README.md. Which methods require Node.js to be installed first? Cite the file paths and line numbers. Leave both files unchanged.

<details>
<summary>Use ud in other projects</summary>

Run `npm link --ignore-scripts` in the `cli` directory, then run `ud` in your project. If you already have a command named `ud`, use `node` with the full path to `ud.mjs`.

[Installation and updates](cli/README.md#安装与启动) · [Manage providers](cli/README.md#模型接入与切换)

</details>

<details>
<summary>New in 3.13.0 · Parallel delegation and search in one session</summary>

Try “Ask reviewers to check argument parsing, configuration migration, and test coverage in parallel. Keep the reviews read-only and summarize findings by file.”

- Multiple foreground calls can run in one turn. UD schedules work using available CPU and memory. Each child uses model capacity and may incur charges.
- `search_batch` returns independent local searches in input order. Web research overlaps independent queries and preserves question numbers and sources.
- UD migrates unchanged legacy defaults and preserves custom limits. See [configuration](cli/README.md#并行委派和搜索).

</details>

<details>
<summary>New in 3.12.7 · Find the official UD repository</summary>

Ask “Where is your source code?” or type `/ud repo` in a session to display the [official repository](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored) without a model request. You can also find the link in `ud --help`.

</details>

<details>
<summary>New in 3.12.6 · Reading long files and resuming work</summary>

- When you ask UD to read a whole file, it checks the line ranges returned by the read tool and points to the first gap. It tracks files named in separate instructions and still lets you sample specific lines.
- A full `node --test` run can use a custom reporter. UD checks the summary for zero passes, skipped suites and cancelled tests.
- The Windows development launcher preserves Chinese text from standard input. Subcommands accept `-h` and `--help` without changing your configuration.
- Run `npm run check` in `cli` to exercise the offline regression test. It processes 50,000 synthetic orders, recovers a missed input, then resumes the session in a new process and verifies a correction.

</details>

<details>
<summary>New in 3.12.5 · File checks by path and clearer task status</summary>

- UD checks which files it read by path, including Chinese filenames and identical names in different folders. It also checks the outcome of the test command you requested.
- Translation and verbatim output preserve the original body. In `ud -p`, web citation reminders go to standard error so scripts can read the answer from standard output.
- The terminal distinguishes completion, pauses, truncation, interruption, and failure. UD reports unavailable actions when tools are disabled. Refreshing a provider keeps your manual limits.
- On first launch, UD checks legacy provider settings, backs up matched files, and stops on conflicts. Run `ud doctor` to inspect your local configuration.

</details>

## From file header to regression test

An importer rejects `sample.bin`. Start by asking UD to inspect the bytes.

> Identify the format of sample.bin. Show which bytes support your conclusion. Read the file without executing or modifying it.

Here are the first three lines from [`re_probe`](pi-ud/probe.ts) on the [22-byte empty ZIP fixture](pi-ud/test/reprobe.test.mts), translated from Chinese.

```text
re_probe (read-only)  sample.bin
22 bytes  0x00: 50 4B 05 06 00 00 00 00 00 00 00 00 00 00 00 00
ZIP  Starts with an end-of-central-directory record
```

`50 4B 05 06` marks the end of a ZIP central directory. This archive has zero entries. Does the importer reject the `.bin` extension or the empty archive? Ask UD to isolate the cause.

> Save the same empty ZIP as sample.zip and sample.bin. Use a nonempty ZIP as a control. Reproduce the failure, fix the importer, and add a regression test. Run node --test and list any remaining failures.

<details>
<summary>Run four offline tests without installing dependencies or signing in</summary>

Run these commands from the repository root with Node.js.

```sh
node --test --test-name-pattern "识别空 ZIP" pi-ud/test/reprobe.test.mts
node --test --test-name-pattern "指定读取的输入|修改后的测试|全量 Node 验收" pi-ud/test/core.test.mts
```

The first command builds the fixture in memory. The second uses simulated tool events to check path matching, retesting after edits, and full-suite coverage. Together they run four tests.

[File detection](pi-ud/reprobe.ts) · [Task verification](pi-ud/work.ts) · [Offline file inspection](pi-ud/README-re-triage.md)

</details>

## Commands

When running from source, replace `ud` with `node cli/ud.mjs` from the repository root.

| In your terminal | What it does |
| --- | --- |
| `ud` | Start a session in the current directory |
| `ud --resume` | Select a previous session in the original project |
| `ud -p "Summarize the Git diff"` | Run one task, print the result, and exit |
| `ud doctor` / `ud --help` | Check local settings or list startup options |

| In a session | What it does |
| --- | --- |
| `/tasks` | See tasks and remaining steps |
| `/ud repo` | Show UD’s own GitHub URL regardless of the current project |
| `/ud analyze` | Inspect tool calls, errors, and why the last turn ended |
| `/ud profile re` | Switch to file analysis. Use `/ud profile auto` for automatic selection. |
| `/ud status` / `/ud context` | Check the active mode or context usage |
| `/ud-suite` / `/ud help` | Inspect loaded extensions or list session commands |

<details>
<summary>Resume long tasks and check web citations</summary>

Write acceptance criteria in a project file. UD tracks completed steps and outstanding work across context compaction. Use `/ud continue off` to pause automatic continuation.

To look up a format specification or license, run `ud web install` or point `ud web use` at an existing Python environment. Use `/web evidence` to [trace citations to pages and line numbers](pi-web/README.md#检索证据). Start a new turn before returning to local files.

[Tasks, memory, and parallel review](cli/README.md#扩展用法) · [Local knowledge base](knowledge/README.md)

</details>

## Local data and permissions

- UD stores configuration and sessions in `~/.ud/agent` by default. Credentials in `auth.json` are plain text. Keep `UD_HOME` outside the repository.
- `re_probe` reads bytes locally. Remote providers receive conversation content and relevant tool output. Check which results you can share before analyzing sensitive files.

## Contributing

[Open an issue](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored/issues) or submit a pull request. Include the UD version, operating system, minimal reproduction steps, and expected behavior. When possible, share a script that generates a sample. Remove personal data, credentials, and private files before sharing.

<details>
<summary>Repository layout, checks, and Pi extension setup</summary>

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

</details>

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
