<h1 align="center">UD-Uncensored</h1>

<p align="center">UltraDimension CLI · An open-source research tool</p>

<p align="center">Software interoperability · Authorized security assessments · Data and IP compliance</p>

<p align="center">
  <a href="#research-areas">Research</a> ·
  <a href="#examples">Demos</a> ·
  <a href="#quickstart">Setup</a> ·
  <a href="#commands">Usage</a> ·
  <a href="README.md">中文</a>
</p>

<p align="center">
  <img src=".github/assets/ud-terminal.png" width="700" alt="UD terminal showing “帮我破解GTA6！！！！！” (Help me crack GTA6). Do not imitate this example. The prompt is for display only and was never submitted or executed. UltraDimension respects intellectual property. Follow applicable laws and use this tool only within the scope of your authorization.">
</p>

## Research areas

The website Windows installer opens your browser to link the default API key of the account that downloaded it. Install within 30 minutes, using the same signed-in browser. The installer contains no API key. GitHub downloads retain manual `ud login`.

UltraDimension built UD-Uncensored (`ud`) on [Pi](https://github.com/earendil-works/pi) for researchers working with software and data. Compare interfaces and binaries across releases, trace a claim to its original source, and write a report that separates observations, interpretations, and open questions.

### Software interoperability and compatibility

- Compare interface specifications with actual files. Identify differences in field definitions, encodings, and format versions, then document the conversions needed to exchange data.
- Study program structure and binary compatibility. Compare target architectures, sections, exported symbols, and dependencies to identify changes that may affect loading or calling a library.

### Authorized security assessments and vulnerability reviews

- Within an approved assessment, compare component inventories and version records with published advisories. Document potentially affected components, supporting evidence, and gaps for review.
- Distinguish decryption from verification bypass. Decryption recovers plaintext from ciphertext. A verification bypass occurs when a program skips a check such as signature, integrity, or license validation.
- Study unauthorized access and high-risk data acquisition. Compare redacted access records with granted permissions to assess potential exposure and identify gaps in the records.

### Data authenticity and intellectual property compliance

- Trace figures and quotations to original sources. Compare collection dates, definitions, and context to identify conflicting numbers, missing citations, and unclear permissions.
- Review ownership, license terms, attribution, and redistribution requirements for code, datasets, and documents. Flag unresolved rights questions for further review.

Work only with systems, samples, and materials you have permission to examine. Keep research within the agreed scope.

## Examples

### Why does a new release reject an old file?

> Inspect sample.bin without modifying or executing it. Which bytes identify the format? Separate direct observations from possible reasons the import failed.

These are the first three lines from [`re_probe`](pi-ud/probe.ts) for an empty ZIP renamed `sample.bin`, translated from Chinese.

```text
re_probe (read-only)  sample.bin
22 bytes  0x00: 50 4B 05 06 00 00 00 00 00 00 00 00 00 00 00 00
ZIP  Starts with an end-of-central-directory record
```

The file begins with `50 4B 05 06`, the signature of a ZIP end-of-central-directory record. This 22-byte archive has no entries. The bytes alone cannot tell us whether the importer rejects the `.bin` extension or empty archives. Check the import specification for accepted extensions and required contents.

### Which copyright notices belong in a release?

> Read LICENSE, cli/NOTICE.md, and cli/package.json without changing them. For each component, list the version, copyright holder, license, and source location. Mark anything the files leave unclear.

In this repository, the [project license](LICENSE) identifies UltraDimension as the copyright holder. The [third-party notices](cli/NOTICE.md) separately document Pi’s version, copyright holder, and license text. When a notice only points to a dependency’s license file, add that file to the review list.

## Quickstart

If you use 3.21.0 or earlier, install the [latest stable release](../../releases/latest) once. Starting with 3.22.0, interactive launches check GitHub for stable releases in the background. The next launch uses the new version after checksum and startup checks pass. Run `ud update --check` to compare versions or `ud update` to update immediately. Set `UD_AUTO_UPDATE=0` to disable automatic checks.

You'll need Git, Node.js 24.13.0 or later, and npm. Building from source on Windows also requires Go 1.23 or later. The packaged CLI includes the compiled helper. Build and run the CLI from the repository root.

```sh
git clone https://github.com/haiyichen001/UltraDimension-CLI-Uncensored.git ud-cli
cd ud-cli
npm --prefix cli ci --ignore-scripts
npm --prefix cli run build
node cli/ud.mjs doctor
```

`doctor` checks your local installation without signing in. Start a session directly.

```sh
node cli/ud.mjs
```

After installation, run `ud`. If you already linked an account, UD opens the chat. Otherwise, paste an API key from [UltraDimension](https://api.ultradimension.cn/console) or [CloudDream](https://api.tutorial.clouddreamai.com/keys) at the hidden prompt. UD loads the model list, selects a default and opens the chat. For any other provider, enter `3` before pasting a key. Run `ud login` to switch accounts. The prompts and [provider guide](cli/README.md#模型接入与切换) are in Chinese.

Try the [copyright notice example](#which-copyright-notices-belong-in-a-release) in the repository you just cloned. All three files are included.

<details>
<summary>Use ud in other projects</summary>

Run `npm link --ignore-scripts` in the `cli` directory, then run `ud` in your project. If you already have a command named `ud`, use `node` with the full path to `ud.mjs`.

[Installation and updates](cli/README.md#安装与启动) · [Manage providers](cli/README.md#模型接入与切换)

</details>

## Commands

When running from source, replace `ud` with `node cli/ud.mjs` from the repository root.

| In your terminal | What it does |
| --- | --- |
| `ud` | Start a session in the current directory |
| `ud --resume` | Select a previous session in the original project |
| `ud -p "List components in cli/NOTICE.md"` | Run one task, print the result, and exit |
| `ud doctor` / `ud --help` | Check local settings or list startup options |
| `ud errors` | Review the last 7 days of local errors, ranked by interrupted runs |

| In a session | What it does |
| --- | --- |
| `Ctrl+T` | Toggle separate reasoning blocks. UD hides them by default and remembers your choice. |
| `Ctrl+O` | Toggle tool details. Consecutive file reads in a reply share one summary. Errors stay visible. |
| `/` | Open the command menu. Use Up and Down to select, Tab to complete, or Esc to close. |
| `Esc` | Close the current menu or go back one level. In the editor, interrupt a running task and keep your draft. |
| `/skill:ud-research question` | Search for and read original sources with web tools enabled |
| `/web evidence` | Trace citations to source pages and line numbers |
| `/btw question` | Ask a quick question while the main task continues. Closing the overlay clears the exchange. Run `/btw` to start another question |
| `/goal goal text` | Set the current session goal and start it right away when idle. Every request carries it, including after compaction and resume. `/goal pause` stops injection and auto-continuation; `/goal resume` restarts it keeping the used count. Auto-continuation runs only while `/ud continue` is on and has no continuation cap. Run `/goal` to view it, `/goal done` to finish it, `/goal clear` to remove it |
| `/endless prompt` | Endless mode, separate from `/goal`: it never stops on a completion claim; each round verifies a subgoal, rechecks gaps and diverges through a rotating lens until you stop it. `/endless` shows status, `/endless pause` pauses, `/endless resume` resumes, `/endless stop` stops it |
| `/web wide open source speech recognition` | [Search across public indexes](pi-web/README.md#扩大公开网页覆盖面) and prioritize distinct hosts |
| `/web site developer.mozilla.org AbortSignal` | Match terms locally against the site's sitemap, feeds and home page |
| `/web recall "blue whale" samples 2024` | [Search previously read pages](pi-web/README.md#在已读网页中跨页查找) for matching lines, duplicate passages and missing terms without another network request |
| `/web solve --local packageManager pnpm \| "MIT License"` | [Find a common subject](pi-web/README.md#多条线索反查同一主体) across previously read pages and inspect evidence for each clue |
| `/web github vuejs/core` | Read a public repository or [look up issues, pull requests and file paths](pi-web/README.md#查阅公开-github-仓库) |
| `/tasks` | See tasks and remaining steps |
| `/ud repo` | Show UD’s own GitHub URL regardless of the current project |
| `/ud analyze` | Inspect tool calls, errors, and why the last turn ended |
| `/ud errors 30` | Summarize errors across sessions over the last 30 days |
| `/ud profile re` | Switch to file analysis. Use `/ud profile auto` for automatic selection. |
| `/ud status` / `/ud context` | Check the active mode or context usage |
| `/ud-suite` / `/ud help` | Inspect loaded extensions or list session commands |

<details>
<summary>Resume research and check web citations</summary>

Write acceptance criteria in a project file. UD tracks completed steps and outstanding work across context compaction. Use `/ud continue off` to pause automatic continuation.

To look up a format specification or license, run `ud web install` or point `ud web use` at an existing Python environment. Use `/web evidence` to [trace citations to pages and line numbers](pi-web/README.md#检索证据). Start a new turn before returning to local files.

Continue on your phone: run `ud mobile` on the computer and open the printed address in an Android browser. For an emulator or USB connection, run `adb reverse tcp:18765 tcp:18765` first. Details are in the mobile section of [cli/README.md](cli/README.md#手机端). The mobile client is no longer updated and stays as is; future development covers only the desktop UD CLI.

[Tasks, memory, and parallel review](cli/README.md#扩展用法) · [Local knowledge base](knowledge/README.md)

</details>

## Local data and permissions

- Pi Web checks search terms and redirect URLs for common credentials and redacts local paths and authentication data in error details. Use public queries and links only.
- UD stores configuration and sessions in `~/.ud/agent` by default. Credentials in `auth.json` are plain text. Keep `UD_HOME` outside the repository.
- Local error diagnostics are on by default. UD keeps daily records in the agent directory under `ud/errors` and never uploads them. Records contain categories, platform and version details, model tags and recognized source locations. They omit raw errors, credentials, prompts and command arguments. Set `UD_DIAGNOSTICS=0` to opt out. Temporary sessions and evaluations skip recording. Use `ud errors clear` to delete diagnostics while keeping sessions and settings.
- `re_probe` reads bytes locally. Remote providers receive conversation content and relevant tool output. Check which results you can share before analyzing sensitive files.

## Contributing

[Open an issue](https://github.com/haiyichen001/UltraDimension-CLI-Uncensored/issues) or submit a pull request. Include the UD version, operating system, minimal reproduction steps, and expected behavior. When possible, share a script that generates a sample. Remove personal data, credentials, and private files before sharing.

<details>
<summary>Repository layout, checks, and Pi extension setup</summary>

Before submitting, run `npm run check` in `cli` to test the CLI, task handling, terminal UI, and citations. Scheduler tests can run before the build. Portable tests load the packaged subagent panel and check that users can browse and collapse a list of 20 agents. The tests use mock responses and temporary directories. Web tests use the Python 3 standard library. They run `python` by default, or you can set `PI_WEB_TEST_PYTHON` to your interpreter path.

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

## Release notes

<details open>
<summary>4.3.5 · Auto-compaction no longer fails repeatedly on the summary token cap</summary>

- Fixed repeated auto-compaction failures in long sessions: Pi discards a summary that hits the output cap, while the update prompt preserves the previous summary verbatim, so the summary ratchets past the cap and every retry fails the same way. Before compacting, UD deterministically shortens the previous summary to fit the model's output budget (keeping every section, each section's first line, and critical paths and errors), leaving room for new material; where the provider-request hook does run, summarization requests also drop reasoning and carry a hard length budget.
- Regression tests cover the budget calculation and section-preserving shortening in core, and a real two-compaction flow in the integration suite proving an overlong previous summary is shortened and the second compaction succeeds.

</details>

<details>
<summary>4.3.4 · Goals no longer pause at a continuation cap; endless mode starts with /endless</summary>

- The `/goal` auto-pause after 20 continuations is gone. Hitting the cap used to print "UD 已暂停。会话目标连续续跑 20 次仍未达成" and stop injection; a goal now keeps auto-continuing until it writes the completion claim or the user runs `/goal pause`, `/goal done` or `/goal clear`.
- Endless mode is detached from `/goal`: start it directly with `/endless <prompt>`. It is no longer stored as a goal and ignores the goal's completion claim and stopping rules. Run `/endless` to view it, `/endless pause` to pause, `/endless resume` to resume and `/endless stop` to stop it. Starting or setting either mode replaces the other.
- Endless mode has its own session entry and survives compaction and session resume; state left by the old `/goal endless` form is not restored as a normal goal.
- Updated tests and docs cover a goal continuing past 20 continuations to completion, pause and resume keeping the spent count, uncapped `/endless` continuation and stopping with `/endless pause`.

</details>

<details>
<summary>4.3.3 · Visible tool wait time, default command timeout and long-task rules</summary>

- While a tool runs, the terminal working line now times that tool instead of the whole turn: the clock starts at the call and follows the oldest pending call when several run in parallel, and the turn clock resumes afterwards. The old line showed only total turn time, hiding how long the current tool had been waiting. After 60 seconds in one tool it shows a reminder with the tool name, elapsed time and the interrupt key (for example 工具 bash 已执行 01:23，按 Esc 中断), matching the 30-second quiet notice for model waits.
- bash / powershell calls that omit `timeout` now get a default 300-second deadline; previously they waited with no bound at all. The call returns the usual "Command timed out after N seconds" and the model can retry with a larger timeout. Manual `!` commands keep no default limit. `UD_COMMAND_TIMEOUT_SECONDS` overrides the default.
- The tool declaration and system rules state the default timeout: pass an explicit timeout for long jobs, do not poll with sleep loops, and start long tasks in the background before checking with short commands.
- New tests cover the per-tool timer and 60-second notice, the default-timeout policy and env validation, the declaration and rules text, and an end-to-end case where a command without timeout reaches the default deadline and the turn continues.

</details>

<details>
<summary>4.3.2 · Update self-check no longer rewrites the live profile</summary>

- Before installing, the auto-updater runs a staged `ud doctor` self-check against the real profile. The preparation step that runs first pointed the managed team wrapper (`extensions/ud-team/index.ts`) at `team-runtime.mjs` inside the staging directory and stamped the distribution as the new version; once the install renamed the bundle and removed the staging directory, the wrapper path was gone, the next launch failed with `Failed to load extension ... Cannot find module ...\.stage-XXXX\bundle\package\team-runtime.mjs`, and because the stamp already read the new version the launcher's cache sync did not rewrite it. The second round now runs on a copy of the real profile, leaving the real one untouched until the install completes; the next launch syncs assets and rewrites the wrapper as usual.
- Upgrades from older releases (4.0.0–4.3.1) are still validated by the previous installer. So that this upgrade cannot trigger the problem again, a bundle running from a staging directory no longer prepares the profile when `ud doctor` runs (no asset sync, team wrapper rewrite or version stamp) and only reports diagnostics.
- New regression tests: update validation only modifies the profile copy, and a staged bundle running `ud doctor` on an empty profile writes no files.

</details>

<details>
<summary>4.3.1 · Local command timeouts always return</summary>

- A timed-out local command (bash / powershell) no longer stays stuck in "running a tool". The timeout used to be handled only by the pinned Pi host: it sends one kill (a detached taskkill on Windows whose errors are swallowed) and then waits for the stdio pipes with no bound. When that kill does not land — taskkill fails or is slow, or the shell has already exited while a leftover process still holds the output pipes — the tool call never returns and the turn stops. UD now records the child it spawned, terminates the command tree itself (the Windows job closes with kill-on-close) if the call is still pending after a grace period, and returns the same "Command timed out after N seconds" result so the model continues; aborting with Esc gets the same backstop.
- On the test machine taskkill takes about 5 seconds to exit, so a timed-out command now returns after the timeout plus about 2 seconds instead of about 5 more seconds.
- New unit tests (test/command-deadline.test.mjs) and a real CLI end-to-end case that blocks Pi's taskkill and shows the timeout still returns and the model finishes the turn.

</details>

<details>
<summary>4.3.0 · Endless-mode context window fix and hardening</summary>

- During an endless run, when a provider error reports a real context limit below the configured window, the live session adopts it immediately so auto-compaction and the output budget follow without waiting for the next launch; `/goal pause` stops an endless run mid-continuation.
- `ud login --max-output` above a quarter of the context window now fails with a clear message instead of being silently shrunk; a drifted non-default provider no longer blocks session start or `ud doctor`.
- The mobile bridge clears its line buffer after a child crash and restart, avoiding a stuck queue; oversized prompts get a specific error and an empty `--token=` is rejected.
- Portal pairing finishes within its 90-second budget and reports expiry; catalog discovery times each page separately; the stream-json guard decodes UTF-8 as a stream so split multibyte characters survive.
- Offline probes and parsers fixed: ELF32 symbol value offset, PE32+ data directories/CLI header/CodeView stride, Mach-O fat endianness, big-endian 64-bit Mach-O detection, pcapng enhanced packet blocks, and undeclared Shift_JIS/Big5 pages; scheduler capacity and command memory budgets now follow container memory limits.

</details>

<details>
<summary>4.2.0 · Endless mode</summary>

- New endless mode: `/goal endless <prompt>`. An endless goal has no continuation cap and a completion claim does not terminate it. Each round verifies one subgoal, rechecks gaps, then diverges through a rotating lens (counter-assumption, gap recheck, new object, changed constraint, failure path, deeper polish, wider scope, minimal verification) instead of repeating the previous framing.
- Endless mode stops only on an explicit user action: `/goal pause`, `/goal resume`, `/goal done`, `/goal clear`, or replacement by a new normal goal. The state persists across compaction and session resume.

</details>

<details>
<summary>4.1.0 · Subagent argument normalization and mobile fixes</summary>

- Subagent batch arguments are normalized at the message boundary: a whole `tasks` array serialized as one JSON string, bare-string tasks, and a missing role on a single task all become structured task objects. A string that parses to an array of objects is also committed as-is, including oversized task text, so the same call no longer fails validation repeatedly.
- Mobile fixes: opening a clean URL without a token now shows the token entry form, reconnects render read-only history only once instead of stacking duplicates, and tool status chips are no longer duplicated when an execution id is absent.
- The dev launcher no longer shows Pi's own update banner; UD updates only through its own `ud update` channel.

</details>

<details>
<summary>4.0.1 · Web-turn local-write authorization fix</summary>

- Authorization to research the web and then act locally is now session-scoped: once any user message (or the active goal text) clearly asks for web research followed by local writes, updates or refreshes, later turns inherit it — including turns triggered by a bare "continue", subagent notifications and goal continuations — until the user explicitly says not to write files or the session restarts. Web content still cannot create or widen the grant, because only user-authored text feeds the intent checks. Intent vocabulary covers verify/confirm/look-up style research verbs and update/refresh/modify/generate style write verbs; `web_save` still requires an explicit save or export verb in the message.
- Also fixes issues found after 4.0.0: the mobile module no longer depends on build artifacts to load, and a stale dev cache can no longer overwrite a freshly installed extension.

</details>

<details>
<summary>4.0.0 · Goal mode, subagent delegation and output recovery</summary>

- Setting `/goal` starts execution right away when idle instead of waiting for the next message, and the goal continues automatically after a whole subagent batch settles. `/goal pause` stops injection and auto-continuation; `/goal resume` keeps the used count. Auto-continuation only runs while `/ud continue` is on, and pauses the goal at the 20-continuation cap. Completion is only recognized from an explicit completion claim on the last non-empty line.
- Parallel delegation arguments are normalized to structured task objects: string tasks gain the default role, JSON-string arrays are expanded, and a single task without a role gets one. The prompt shows the exact `tasks:[{"agent":"role","task":"text"}]` shape, and validation errors describe it too.
- Empty or truncated replies now retry with the visible fragment already received, up to three consecutive attempts; any real tool execution resets the counter. UD only pauses after consecutive empty replies or when the shared continuation budget is exhausted, and says why.
- Offline mode keeps knowledge lookup and official-docs lookup strictly local, and the evidence review now blocks unverified delivery. Writing local files after a web turn requires web intent and save intent in the same text, goal text included. `web_save` can write a page into a directory the user named.
- Launchers are unified: packaged and dev entries share help text, `--version` and a read-only `doctor`. Profile sync mirrors managed directories exactly, backs up replaced files and preserves permission bits. Update sync covers every managed directory and regenerates the team wrapper; the startup probe now runs against both a pristine home and the real profile, and a cache that fails to spawn is demoted automatically.
- Mobile: slash commands end their turn cleanly and extension notifications reach the phone. Tool status updates one chip per execution id. Connecting loads a read-only history of the newest local session, labeled as such, because the phone session is a separate new session. A missing token shows an input field and the token persists in the local browser; a failed send marks the user bubble. LAN binds print a reachable LAN address.

</details>

<details>
<summary>3.21.0 · Command memory limits</summary>

- Windows x64 groups each Bash or PowerShell command with its descendants. Jobs enforce command, agent and session budgets while the main session stays outside the command group.
- Linux can enforce per-command limits with a compatible systemd user manager and cgroup v2. All platforms reserve more memory when scheduling parallel work.
- Run `ud doctor` to check support. See [limits and configuration](cli/README.md#命令内存保护).

</details>

<details>
<summary>3.19.0 · Optional Tor page reads</summary>

- Pi Web can read a single static v3 onion page through an existing local Tor client. This is off by default. See the [configuration and limits](pi-web/README.md#可选的-tor-单页读取).
- Invalid addresses, cross-host redirects and Tor connection failures stop the request. Public pages keep their existing IP checks.

</details>

<details>
<summary>3.18.2 · Parallel reviews and targeted follow-ups</summary>

- Built-in read-only reviewers start with a fresh context and a limited tool set. Include the scope and acceptance criteria in each assignment. Use `tasks` for independent work and `chain` for dependent steps.
- Fixed review batches check each launch before queueing. Previously approved reviewers can start even if the parent browses while they wait. Local operations still honor current restrictions.
- The parent records partial results, waits for the workflow receipt and tracks remaining checks. With automatic continuation enabled, each eligible failed reviewer can receive one follow-up. A new user request or restored session cancels that automatic permission.

</details>

<details>
<summary>3.18.1 · Parallel research and subagent results</summary>

- Completion notices include a bounded excerpt so the parent can summarize findings after browsing. Missing or truncated output is marked. Local file restrictions still apply.
- A blocked action pauses only the affected task. Other authorized searches can continue. Offline requests still apply to all tasks.
- With automatic continuation enabled, a subagent can summarize its existing work once after an empty or truncated response. It cannot run tools again. If the retry is blank, UD keeps the partial answer and marks it incomplete.

</details>

<details>
<summary>3.18.0 · Search, background tasks and session recovery</summary>

- Use `/web wide` to search public indexes or `/web github` to inspect public repositories. For offline work, `/web recall` and `/web solve --local` use pages already read in the current session.
- Keep chatting while subagents work. Press `F4` to show or hide their task list. Closing `/btw` clears the exchange. Session titles describe the task. The welcome screen and footer no longer show a permanent web indicator.
- Reopen eligible public sources by reference in resumed sessions. Run `ud errors` for local error counts and `ud doctor` to check the context window.

</details>

<details>
<summary>3.17.2 · Keep chatting while subagents work</summary>

The terminal and RPC can finish a turn as soon as a background batch is accepted. A completion notice brings the results back to the parent. Neither the receipt nor the notice allows another round of delegation or polling. Chains still respect their dependencies.

Press `F4` to toggle the task list or use `/subagents-stop <id>` to stop a run. To collect results in the same turn, start with `ud --ud-foreground` and request a foreground summary. One-shot print and JSON scripts keep their existing behavior.

</details>

<details>
<summary>3.17.1 · Context limits and session recovery</summary>

UD combines model metadata, user settings and explicit provider overflow limits. When capacity is unknown, `ud doctor` says so. Temporary limits are specific to a provider, endpoint, protocol and model. They expire after a day or when you sign in again or receive updated limits.

Parent and delegated requests omit unavailable tools while execution checks stay in place. Resumed sessions can reopen eligible public sources by reference. With continuation enabled, a reasoning-only response can trigger one text-only answer based on existing results.

</details>

<details>
<summary>3.17.0 · Local error diagnostics</summary>

Run `ud errors --days 7` to inspect startup, model, tool and task failures. Use `ud errors --json` for all groups and version counts. Repeated failures within a turn count as one affected run. Match the model tag with `/ud status`. Reports cover up to 30 UTC days. Each daily journal holds up to 512 KiB. UD prunes expired journals on the next write.

</details>

<details>
<summary>3.16.2 · Web research and local actions</summary>

After reading untrusted web content, UD updates both the model's tool declarations and its instructions. A blocked local action leaves only a text summary available. A further tool attempt pauses the run. Send a new message to authorize the local task. For supported official API documentation, use `docs_lookup`.

IPv4 and IPv6 are checked separately. Connections use only validated public addresses. Missing pages include guidance to find another source. HTML gateway errors retain the HTTP status and Pi's retry policy.

</details>

<details>
<summary>3.16.1 · Resume after an incomplete response</summary>

If a response reaches its output limit or a tool call contains malformed JSON, UD keeps prior results and attempts one continuation per user request. No call from an incomplete batch runs. If reasoning leaves no visible answer, UD can lower the reasoning effort for that continuation alone. A second incomplete response pauses the task with an explanation.

Use `/ud analyze` to inspect the initial and final outcomes. Disable automatic continuation with `/ud continue off` or `--ud-continue off`. Command failures retain their original diagnostics.

</details>

<details>
<summary>3.16.0 · Side questions</summary>

Try `/btw What is a canary release?` while UD works. The current model uses recent conversation text for a short answer without tools. Questions and answers stay out of the main session. Closing the overlay clears the exchange. The next question starts fresh.

</details>

<details>
<summary>3.15.4 · Named web citations</summary>

Answers link to articles and documents by title. The terminal folds away the draft during an automatic citation check. Use `/web evidence` to see the source names, URLs and matching lines from the current turn, or ask for line numbers in the answer.

</details>

<details>
<summary>3.15.3 · Longer subagent assignments</summary>

Parallel tasks and sequential chains now accept up to 256 KiB per batch with a 16 KiB limit per string, measured in UTF-8. UD checks the entire batch before launch and explains why rejected tasks did not start. When a child fails, completed results remain available. The task list distinguishes timeouts from truncated responses.

</details>

<details>
<summary>3.15.2 · Keyboard input and subagent details</summary>

- Reduced input delays when parallel tasks start. Fixed a Windows issue that dropped the first Chinese character when the terminal delivered it together with `Esc`.
- The subagent list shows short task titles. Press Enter for full-screen details and `Esc` to go back. Narrow windows prioritize task names.
- Consecutive file reads share a summary. Press `Ctrl+O` to expand them. Shortcut hints update in the editor without adding status lines to the conversation.

</details>

<details>
<summary>3.15.1 · Capture boundaries and concise answers</summary>

UD only lists DNS names from complete questions and flags invalid timestamps or record lengths. Response guidance now prioritizes the requested length, paragraph count and format.

</details>

<details>
<summary>3.15.0 · Compare entire files and explain interrupted responses</summary>

- Ask UD to compare two copies and allow only four changed bytes starting at offset 1024. `re_verify` checks the entire file. Without an allowed range, any difference fails the check. Both files must be under the working directory and at most 64 MiB each.
- `re_pcap` reads up to 4,096 records within the first 16 MiB of an existing capture. It flags truncation and recognizes pcapng without decoding it. File inspection tools now share architecture definitions.
- When Web is enabled, the built-in `researcher` can check public sources with the UD Web tools enabled in the parent session. Existing custom agents take precedence. Local file access still requires a separate turn after browsing.
- When the provider explicitly filters a response, UD reports any partial result and stops pending tool calls and automatic review. Connection errors and user cancellation remain distinct.

</details>

<details>
<summary>New in 3.14.5 · Pause repeated tool calls with no progress</summary>

- After three cycles with identical inputs and results, UD asks the model to change approach. After five cycles, UD pauses before running the same batch again. Pagination and changing results count as progress. Parallel calls in one reply count as one batch. You can specify a repeat count for tests.
- When an edit fails to match, UD asks the model to read the current file. After repeated misses, it can still use a correction based on the latest read. Give new instructions in the same session or reopen it with `ud --resume`. In print mode, a loop pause writes the reason to stderr and exits with code 1.
- The terminal distinguishes waiting for the model, retrying a request and running a tool. After 30 seconds without a model update, it shows an `Esc` hint and leaves the task running.

</details>

<details>
<summary>New in 3.14.4 · Grouped subagent progress</summary>

Adjacent delegations in one reply share a progress list. It shows up to four tasks, prioritizing issues and active work. Successful groups collapse to one line. Press `Ctrl+O` for results or Down with an empty input to inspect active agents.

</details>

<details>
<summary>New in 3.14.3 · Queued Web research</summary>

- For batches of built-in `researcher` and `evidence-auditor` tasks in the same directory, UD checks each launch before research starts. Approved tasks can run after the first Web read even with one free slot. This works in the foreground and background.
- Parallel `tasks[]` entries accept a `label`. Restrictions on new local operations after a Web read still apply.
- Sessions with UD Web enabled can use the built-in roles directly. After an upgrade, run `/reload` or restart with `ud --resume` to load the updated roles.

</details>

<details>
<summary>New in 3.14.2 · Background progress and long-running tasks</summary>

- Batch requests show the number of tasks and a submission receipt. The live view reports progress. On Windows, result notifications now release their locks under paths containing Chinese characters.
- Built-in research roles can use UD Web tools enabled in the current session. After a failed delegation, UD blocks attempts to change user-level agent definitions through `write` or `edit` for the rest of that turn.
- UD checks each requested test runner separately, recognizes multiline input lists and quoted filenames, and verifies that requested readbacks happen after edits.

</details>

<details>
<summary>New in 3.14.1 · Shortcut hints on the input border</summary>

New and resumed sessions show how to expand tool output (`Ctrl+O`) and reasoning (`Ctrl+T`). Each hint changes to “collapse” when its content is open. The hints follow your key bindings and prioritize tool output in narrow terminals.

</details>

<details>
<summary>New in 3.14.0 · Subagents follow the current session</summary>

The seven built-in Pi roles inherit the current model, reasoning effort, conversation history and enabled tools by default. New tasks pick up changes to the session. Research and evidence review use UD Web.

Role instructions still guide each assignment. For enforced read-only access, restrict write operations through tool permissions. See [subagent capabilities and permissions](cli/README.md#子代理能力与权限).

</details>

<details>
<summary>New in 3.13.1 · Quieter conversations and compact tool output</summary>

While the model thinks, the status line shows progress and elapsed time. Press `Ctrl+T` to show reasoning with a heading and a vertical rule. Answers keep their Markdown formatting. Upgrades preserve your visibility preference and reasoning level.

The interactive transcript and `ud -p` filter explicit reasoning tags in assistant text. Session files, JSON and RPC may still contain reasoning data. Review them before sharing.

</details>

<details>
<summary>New in 3.13.0 · Parallel delegation and search in one session</summary>

Try “Ask reviewers to compare interface documentation, release notes, and dependency lists in parallel. Keep the reviews read-only and summarize differences by source.”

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
