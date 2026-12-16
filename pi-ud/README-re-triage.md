# re-triage · 离线二进制 / 固件样本取证分析器

`pi-ud/re-triage.py` 是随扩展一起安装的第一方分析引擎，把逆向方法论里
“先用魔数、文件头、段表和熵值确定容器格式与体系结构”这一步做成确定性、
可回归、离线的命令。它只读输入、不联网、不写盘、只用标准库。

从 3.15.0 起，Python 和 TypeScript 从同一份 [kernel.json](kernel.json) 读取文件格式和架构定义。单独使用脚本时，请将这两个文件放在同一目录。

## 何时用

拿到一个未知样本（可执行、固件分片、抓包、归档、加壳产物）需要先看
“是什么格式、什么架构、有没有压缩/加壳痕迹、哪些区段是高熵”时，先跑它，
再决定上反汇编器 / 脱壳 / 抓包工具。它给的是对字节的直接观察，不是行为结论。

## 用法

```sh
python re-triage.py <file> [--json] [--max N] [--window N]
                       [--min-strlen N] [--strings N] [--no-strings]
```

- `--json` 机器可读，供后续脚本消费；默认输出人读摘要。
- `--max` 单次最多分析字节（默认 64 MiB，超出标 `truncated`，哈希注明是窗口哈希）。
- `--window` 熵分块窗口（默认 4 KiB）；高熵块按 ≥7.5 bit/byte 计。
- `--min-strlen` / `--strings` / `--no-strings` 控制字符串提取。

安装后路径为扩展目录下 `ultradimension/re-triage.py`（开发版
`~/.pi/agent/extensions/`，发行版 `~/.ud/agent/extensions/`）。

## 识别范围

- 容器：ELF32/64（class、endian、arch、type、entry、段计数）、PE（arch、
  PE32/PE32+、节数、时间戳、DllCharacteristics）、Mach-O/Fat（32/64、端序、
  cputype、filetype、ncmds）、ZIP/APK（条目数、APK 痕迹）、DEX（版本）。
- 签名：UPX / MPRESS / ASPack / PECompact / Enigma / VMProtect / Themida /
  Petite 等加壳痕迹；zlib / gzip / zstd 压缩痕迹。
- 熵：整体、分块均值/峰/谷、高熵块占比，用于区分代码、文本与压缩/加密段。
- 字符串：可打印 ASCII（含制表/换行）带偏移，按最短长度过滤。

架构映射只收录常见值，未知值如实写成 `unknown(0x..)`，不猜。畸形或截断
头部降级为“已识别但字段未取全”，写进 `warnings`，不抛异常中断任务。

## 边界

观察不等于判定。加壳签名命中不代表已脱壳成功；高熵块不代表一定加密；
架构名来自头部字段，需与反汇编交叉验证。引用为依据前仍需读取原文或本地实测。

## 回归

```sh
python test_re_triage.py        # 19 项，构造样本 + 真实文件降级路径
```
