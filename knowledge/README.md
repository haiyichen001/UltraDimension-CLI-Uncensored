# UD 知识目录

3.10.0 将[设计记录](UD-SELF-ENHANCEMENT-PLAN.md)中的目录、本地索引、浏览器断言凭证、断点续抓和分析模式接入现有 CLI。使用 `/web kb` 查看当前目录和本机检索索引，使用 `/ud profile re`、`/ud profile auto` 切换模式。

## 数据和验证

用 `python knowledge/rejudge.py --diff 10` 预览本地证据能支持哪些等级变更。脚本默认只读。详见[证据目录与写回规则](REJUDGE.md)。

[来源清单](RE-BRAIN.md)包含 23 个分类，去重后为 1,530 条记录。原表把 73 条标为多源交叉，465 条标为已读原文。收录标记来自原表，不能代替对原文的核实。

从 3.11.0 起，同一份数据库可以导出两种文件。

- 目录 `knowledge-local.json`：只从 538 条已验证记录提取，每类最多 40 个关键词和 8 个来源，作为可引用的固定入口。其余 912 条知识补全和 80 条摘要收录不进入目录。本次从清单重建 SQLite 数据库，逐条核对了类别、名称、类型、说明、网址和验证等级，导出 23 个领域、485 个关键词、171 个来源。
- 检索索引 `knowledge-brain.json`：含全部 1,530 条记录，按 23 个领域分组，每条保留名称、类型、用途、网址和收录等级，实测 133 KB。运行时命中即返回，不发网络请求。

分类标题多为中文，直接转写会退化成 `cat-1` 这类对模型无信息的域名，因此按分类编号给出可读的 ASCII 域名：`re-platform`、`debugger`、`symbolic`、`binary-format`、`fuzzing`、`mem-forensics`、`network`、`managed-code`、`unpacking`、`hex-editor`、`diffing`、`game-re`、`malware`、`training`、`awesome-lists`、`standards`、`threat-intel`；标题本身已是 ASCII 的（`iot`、`sdr`、`web-api`、`android`、`ios-macos`、`ctf`）沿用转写结果。

目录中 3 个领域与内置目录同名，优先保留内置定义。合并后实测 40 个领域、176 个来源位置、489 个关键词。

## 本地维护

在仓库根目录使用现有 Python 环境。第一条命令按清单重建本地数据库，已有手工修改需先导出备份。最后一条命令同时导出目录和检索索引，省略第三个参数时只导出目录。

```sh
python knowledge/build_db.py
python knowledge/brain.py stats
python knowledge/brain.py export
python pi-ud/brain-index.py knowledge/RE-BRAIN.db knowledge/knowledge-local.json knowledge/knowledge-brain.json
```

生成的数据库、导出副本和个人索引不进 Git。要安装，把最后一条命令的两个输出分别放到开发版的 `~/.pi/agent/ud/` 或发行版的 `~/.ud/agent/ud/` 下，文件名保持 `knowledge-local.json` 和 `knowledge-brain.json`。自定义配置目录时使用对应的 agent 目录。新会话或再次执行 `/web kb` 会读取更新；索引按文件大小和修改时间缓存，重建后下一条请求生效，文件缺失、损坏或超过 4 MiB 时回到定向查阅。显式指定 `PI_KNOWLEDGE_SOURCES` 时只读指定目录。

`knowledge_lookup` 匹配到领域后先查本机索引，命中即返回并标明“未联网”；同轮再次查询相同领域、未命中、指定了来源序号或确切网址时仍走定向查阅。索引结果是线索和收录等级，不是本次核实结论，引用为依据前仍需读取原文或做本地实测。

更多说明见[联网扩展](../pi-web/README.md)。浏览器验证只保存通过的断言摘要和时间，关闭知识记忆后不写入。断点续抓仅保留网址队列、已访问网址和正文散列，不缓存整页正文。
