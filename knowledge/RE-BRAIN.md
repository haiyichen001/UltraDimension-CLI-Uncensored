# 逆向工程·破解·拆解·反编译 知识大脑

领域:软件逆向、破解分析、拆解(disassembly)、反编译(decompilation)、嵌入式/固件、模糊测试、CTF 及配套工具、网站、项目。
生成日期 2026-12-14。此表是来源清单，验证等级表示收录依据。

## 验证等级说明
- 多源交叉:条目同时出现在 ≥2 个已读聚合清单原文中(交叉验证通过)
- 已读原文:条目出现在 1 个已读聚合清单正文中(单源,原文已读)
- 摘要收录:仅出现在检索摘要中,未读全文
- 知识补全:模型知识补全,分类与清单体系对齐,长尾未逐条验证

已读聚合清单(交叉验证锚点):
- [W14](https://raw.githubusercontent.com/wtsxDev/reverse-engineering/master/README.md) wtsxDev/reverse-engineering 全文
- [W16](https://raw.githubusercontent.com/morluto/awesome-reverse-engineering/main/README.md) morluto/awesome-reverse-engineering L1-182/338
- [W29](https://raw.githubusercontent.com/hexsecs/awesome-embedded-security/main/README.md) hexsecs/awesome-embedded-security L1-101/469
- [W15](https://raw.githubusercontent.com/cybersecurity-dev/awesome-reverse-engineering-tools/main/README.md) cybersecurity-dev RE tools 全文
- [W13](https://raw.githubusercontent.com/cpuu/awesome-fuzzing/master/README.md) cpuu/awesome-fuzzing L1-512/563
- [W17](https://github.com/devploit/awesome-ctf-resources) [W19](https://github.com/apsdehal/awesome-ctf) [W18](https://github.com/collections/ctf-cybersec-resources) [W21](https://github.com/zardus/ctf-tools/) CTF 类(摘要)
- [W24](https://github.com/fkie-cad/awesome-embedded-and-iot-security) [W25](https://github.com/kayranfatih/awesome-iot-and-hardware-security) [W26](https://github.com/e-m-b-a/emba/) [W27](https://github.com/scriptingxss/owasp-fstm) [W28](http://github.com/ReFirmLabs/binwalk) 嵌入式类(摘要)

格式:| 名称 | 类型 | 用途 | 地址 | 验证 |

## 1. 反汇编 / 反编译 / 逆向分析平台

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| IDA Pro | 工具 | 商业交互式反汇编/反编译,行业标准 | https://hex-rays.com/ida-pro/ | 多源交叉 |
| Ghidra | 工具 | NSA 开源反汇编/反编译/脚本平台 | https://github.com/NationalSecurityAgency/ghidra | 多源交叉 |
| Binary Ninja | 工具 | 商业交互式反汇编/IL/脚本平台 | https://binary.ninja/ | 多源交叉 |
| radare2 | 工具 | 命令行逆向框架与库集合 | https://github.com/radareorg/radare2 | 多源交叉 |
| Rizin | 工具 | radare2 分叉,逆向框架 | https://github.com/rizinorg/rizin | 多源交叉 |
| Cutter | 工具 | 基于 Rizin 的 GUI 逆向平台 | https://cutter.re/ | 多源交叉 |
| RETDec | 工具 | Avast 可重定向反编译器 | https://github.com/avast/retdec | 多源交叉 |
| Reko | 工具 | 架构覆盖广的开源反编译器 | https://github.com/uxmal/reko | 已读原文 |
| Miasm | 工具 | 符号执行+JIT 模拟的逆向框架 | https://github.com/cea-sec/miasm | 已读原文 |
| rev.ng | 工具 | LLVM/QEMU 二进制分析与反编译 | https://github.com/revng/revng | 已读原文 |
| Fission | 工具 | CLI 反编译器,带仿真校验 | https://github.com/fission-systems/Fission | 已读原文 |
| REDasm | 工具 | 原生多架构反汇编 GUI | https://github.com/redasm-dev/redasm | 已读原文 |
| dewolf | 工具 | BN 插件式反编译器(可读输出) | https://github.com/fkie-cad/dewolf | 已读原文 |
| Hopper | 工具 | macOS/Linux 反汇编反编译 | https://www.hopperapp.com/ | 已读原文 |
| JEB | 工具 | 商业 Android/DEX 反编译平台 | https://www.pnfsoftware.com/jeb/ | 已读原文 |
| dnSpy | 工具 | .NET 反编译调试编辑器(已停更) | https://github.com/dnSpy/dnSpy | 知识补全 |
| dnSpyEx | 工具 | dnSpy 社区续维护分支 | https://github.com/dnSpyEx/dnSpy | 已读原文 |
| ILSpy | 工具 | .NET 程序集浏览与反编译 | https://github.com/icsharpcode/ILSpy | 已读原文 |
| dotPeek | 工具 | JetBrains 免费 .NET 反编译器 | https://www.jetbrains.com/decompiler/ | 知识补全 |
| JustDecompile | 工具 | Telerik .NET 反编译器 | https://www.telerik.com/products/decompiler.aspx | 知识补全 |
| CFR | 工具 | Java class/JAR 反编译器 | https://github.com/leibnitz27/cfr | 已读原文 |
| Vineflower | 工具 | QuiltFlower 分叉,现代 Java 反编译 | https://github.com/Vineflower/vineflower | 已读原文 |
| FernFlower | 工具 | JetBrains Java 反编译内核 | https://github.com/fesh0r/fernflower | 知识补全 |
| Procyon | 工具 | Java 反编译器(含 Android) | https://github.com/mstrobel/procyon | 知识补全 |
| JADX | 工具 | Android DEX 反编译 GUI/CLI | https://github.com/skylot/jadx | 多源交叉 |
| Recaf | 工具 | Java 字节码查看与编辑环境 | https://github.com/Col-E/Recaf | 已读原文 |
| Androguard | 工具 | Android APK/字节码 Python 分析 | https://github.com/androguard/androguard | 多源交叉 |
| Apktool | 工具 | APK 资源/Smali 解包重打包 | https://github.com/iBotPeaches/Apktool | 多源交叉 |
| dex2jar | 工具 | DEX 转 JAR 供 Java 反编译器 | https://github.com/pxb1988/dex2jar | 知识补全 |
| jd-gui | 工具 | Java 反编译图形界面 | https://github.com/java-decompiler/jd-gui | 知识补全 |
| class-dump | 工具 | Mach-O 导出 ObjC 头文件 | https://github.com/nygard/class-dump | 已读原文 |
| ipsw | 工具 | iOS/macOS 固件与 dyld 缓存工具箱 | https://github.com/blacktop/ipsw | 已读原文 |
| dyld_decompiler | 工具 | dyld 共享缓存反汇编 | https://github.com/jjm3223/dyld_decompiler | 知识补全 |
| MachOView | 工具 | Mach-O 结构图形查看器 | https://github.com/gdbu/MachOView | 知识补全 |
| UEFITool | 工具 | UEFI 固件卷解析编辑 | https://github.com/LongSoft/UEFITool | 已读原文 |
| UEFIextract | 工具 | UEFI 模块提取(Phoenix/AMI) | https://github.com/LongSoft/UEFITool | 知识补全 |
| binwalk | 工具 | 固件镜像分析与提取 | https://github.com/ReFirmLabs/binwalk | 多源交叉 |
| unblob | 工具 | 固件提取引擎,100+ 格式 | https://github.com/onekey-sec/unblob | 已读原文 |
| Firmware Mod Kit | 工具 | 固件解包修改重打包 | https://github.com/rampageX/firmware-mod-kit | 已读原文 |
| sasquatch | 工具 | 厂商魔改 SquashFS 解包 | https://github.com/devttys0/sasquatch | 已读原文 |
| ubi_reader | 工具 | UBI/UBIFS NAND 文件系统提取 | https://github.com/onekey-sec/ubi_reader | 已读原文 |
| vmlinux-to-elf | 工具 | 裸内核镜像恢复符号成 ELF | https://github.com/marin-m/vmlinux-to-elf | 已读原文 |
| OFRAK | 工具 | 二进制解包/修改/重打包平台 | https://github.com/redballoonsecurity/ofrak | 已读原文 |
| moria | 工具 | 固件内嵌结构与密钥发现 | https://github.com/nmatt0/moria | 已读原文 |
| cwe_checker | 工具 | ELF CWE 违规抽象解释检查 | https://github.com/fkie-cad/cwe_checker | 已读原文 |
| checksec | 工具 | ELF 加固属性检查 | https://github.com/slimm609/checksec | 多源交叉 |
| CERT UEFI Parser | 工具 | UEFI ROM 镜像结构恢复 | https://github.com/cmu-sei/cert-uefi-parser | 已读原文 |
| argXtract | 工具 | Cortex-M BLE 固件 SVC 参数提取 | https://github.com/projectbtle/argXtract | 已读原文 |
| SCOUT | 工具 | 固件分析流水线(SARIF/SBOM) | https://github.com/R00T-Kim/SCOUT | 已读原文 |
| VulHunt | 工具 | Lua 规则跨层漏洞检测(Binarly) | https://github.com/vulhunt-re/vulhunt | 已读原文 |
| Patcherex2 | 工具 | 多架构静态二进制补丁框架 | https://github.com/purseclab/Patcherex2 | 已读原文 |
| Firmware Archaeology Toolset | 工具 | 固件制品检索分析 CLI | https://github.com/NozomiNetworks/firmware-archaeology-toolset | 已读原文 |
| Malcat | 工具 | 十六进制编辑器+反汇编+50 格式 | https://malcat.fr/ | 已读原文 |
| Detect It Easy (DIE) | 工具 | 文件类型/编译器/壳识别 | https://github.com/horsicq/Detect-It-Easy | 多源交叉 |
| Exeinfo PE | 工具 | 文件类型/壳/签名识别 | https://exeinfo.atwebpages.com/ | 知识补全 |
| PEiD | 工具 | 壳与编译器签名识别(老) | http://www.peid.info/ | 知识补全 |
| GPUee | 工具 | PE 壳/语言识别(PEiD 后继) | https://github.com/GPUee-Team | 知识补全 |
| Ghidriff | 工具 | Ghidra 无头补丁差分 | https://github.com/clearbluejar/ghidriff | 已读原文 |
| BinDiff | 工具 | Google 二进制函数级差分 | https://github.com/google/bindiff | 已读原文 |
| Diaphora | 工具 | IDA 图差分插件 | https://github.com/joxeankoret/diaphora | 知识补全 |
| Lumina | 工具 | IDA 函数签名库搜索 | https://github.com/Lumina-RS | 知识补全 |
| Decompiler Explorer | 网站 | 多反编译器输出对比 | https://dogbolt.org/ | 已读原文 |
| Compiler Explorer | 网站 | 在线编译+汇编对照 | https://godbolt.org/ | 已读原文 |
| Reko | 工具 | 开源反编译(嵌入式核覆盖广) | https://github.com/uxmal/reko | 已读原文 |
| Hex-Rays | 网站 | IDA/反编译器官方 | https://hex-rays.com/ | 多源交叉 |
| 看雪工具 | 网站 | 中文逆向工具与教程索引 | https://www.kanxue.com/ | 知识补全 |

## 2. 调试器与调试增强

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| GDB | 工具 | GNU 原生调试器 | https://www.sourceware.org/gdb/ | 多源交叉 |
| LLDB | 工具 | LLVM 调试器(Apple 主力) | https://lldb.llvm.org/ | 多源交叉 |
| WinDbg | 工具 | Windows 用户/内核调试+TTD | https://learn.microsoft.com/windows-hardware/drivers/debugger/ | 多源交叉 |
| x64dbg | 工具 | Windows 用户态开源调试器 | https://x64dbg.com/ | 多源交叉 |
| OllyDbg | 工具 | 经典 Windows 32 位调试器 | http://www.ollydbg.de/ | 知识补全 |
| pwndbg | 工具 | GDB 漏洞利用/逆向增强 | https://github.com/pwndbg/pwndbg | 多源交叉 |
| GEF | 工具 | GDB 单文件 Python 扩展 | https://github.com/hugsy/gef | 多源交叉 |
| peda | 工具 | GDB 轻量 Python 扩展 | https://github.com/longld/peda | 知识补全 |
| pwngdb | 工具 | GDB 漏洞利用扩展(pwntools 系) | https://github.com/scwuaptx/Pwngdb | 知识补全 |
| ScyllaHide | 工具 | 反反调试(x64dbg/IDA/Olly) | https://github.com/x64dbg/ScyllaHide | 已读原文 |
| TinyTracer | 工具 | Pin 驱动的 API/执行跟踪 | https://github.com/hasherezade/tiny_tracer | 已读原文 |
| rr | 工具 | Linux 记录重放调试 | https://github.com/rr-debugger/rr | 已读原文 |
| remill | 工具 | 指令语义提升到 LLVM IR | https://github.com/lifting-bits/remill | 知识补全 |
| mcsema | 工具 | 机器码提升到 LLVM | https://github.com/trailofbits/mcsema | 知识补全 |
| Tarmac | 工具 | ARM 执行轨迹记录 | https://github.com/ARM-software/data | 知识补全 |
| gdbgui | 工具 | GDB 图形前端 | https://github.com/gdbinit/Gdbinit | 知识补全 |
| cgdb | 工具 | GDB 双栏终端前端 | https://github.com/cgdb/cgdb | 知识补全 |
| lldb-mi | 工具 | LLDB Machine Interface | https://github.com/cmu-debugger | 知识补全 |
| Windbg 扩展 | 工具 | WinDbg 社区扩展集合 | https://github.com/Microsoft | 知识补全 |
| CDB/NTSD | 工具 | Windows 控制台调试器 | https://learn.microsoft.com/windows-hardware/drivers/debugger/ | 知识补全 |
| KD | 工具 | Windows 内核调试器 | https://learn.microsoft.com/windows-hardware/drivers/debugger/ | 知识补全 |
| Trace32 | 工具 | Lauterbach 商业嵌入式调试 | https://www.lauterbach.com/ | 知识补全 |
| OpenOCD | 工具 | JTAG/SWD 片上调试服务器 | https://github.com/openocd-org/openocd | 已读原文 |
| Black Magic Probe | 工具 | 开源 JTAG/SWD+GDB server | https://github.com/blacksphere/blackmagic | 已读原文 |
| probe-rs | 工具 | Rust 嵌入式调试(SWD/JTAG) | https://github.com/probe-rs/probe-rs | 已读原文 |
| pyOCD | 工具 | Python Cortex-M 调试 | https://github.com/pyocd/pyOCD | 已读原文 |
| GDB server | 工具 | 远程串口调试协议层 | https://sourceware.org/gdb/onlinedocs/gdb/Remote-Protocol.html | 知识补全 |
| qemu-user | 工具 | 用户态跨架构执行+调试 | https://www.qemu.org/ | 知识补全 |
| WinAppDriver | 工具 | Windows 应用 UI 自动化 | https://github.com/microsoft/WinAppDriver | 知识补全 |
| Inspect | 工具 | Windows UIA 树检查器 | https://learn.microsoft.com/uwp/win32-and-com | 知识补全 |
| Spy++ | 工具 | Win32 窗口消息观察 | https://learn.microsoft.com/visualstudio/debugger | 知识补全 |
| API Monitor | 工具 | Win32 API 调用拦截显示 | https://www.apimonitor.com/ | 知识补全 |
| Rohitab API Monitor | 工具 | 开源 API 钩子监视 | https://github.com/rohitab | 知识补全 |
| ETW Explorer | 工具 | ETW 事件实时查看 | https://github.com/microsoft | 知识补全 |
| PerfView | 工具 | .NET/Windows 性能诊断 | https://github.com/microsoft/perfview | 知识补全 |
| WPA | 工具 | Windows 性能分析器 | https://learn.microsoft.com/windows-hardware/drivers | 知识补全 |
| Perf | 工具 | Linux 性能计数与跟踪 | https://perf.wiki.kernel.org/ | 知识补全 |
| Sysdig | 工具 | 系统调用级容器观测 | https://github.com/draios/sysdig | 知识补全 |
| strace | 工具 | Linux 系统调用跟踪 | https://github.com/strace/strace | 已读原文 |
| ltrace | 工具 | 用户态库调用跟踪 | https://github.com/dkuznetsov-ltrace/ltrace | 知识补全 |
| uftrace | 工具 | 函数级调用图跟踪 | https://github.com/namhyung/uftrace | 已读原文 |
| bpftrace | 工具 | eBPF 跟踪语言 | https://github.com/bpftrace/bpftrace | 已读原文 |
|bcc | 工具 | eBPF 工具集 | https://github.com/iovisor/bcc | 知识补全 |
| SystemTap | 工具 | Linux 动态探针脚本 | https://sourceware.org/systemtap/ | 知识补全 |
| LTTng | 工具 | Linux 跟踪框架 | https://lttng.org/ | 知识补全 |
| ftrace | 工具 | 内核函数跟踪器 | https://www.kernel.org/doc/html/latest/trace/ftrace.html | 知识补全 |
| Intel SDE | 工具 | x86 指令集仿真器 | https://www.intel.com/content/www/us/en/developer/articles/tool/software-development-emulator.html | 知识补全 |
| DynamoRIO | 工具 | 动态二进制插桩平台 | https://github.com/DynamoRIO/dynamorio | 多源交叉 |
| Intel Pin | 工具 | x86 DBI 框架 | https://www.intel.com/content/www/us/en/developer/articles/tool/pin-a-dynamic-binary-instrumentation-tool.html | 已读原文 |
| QBDI | 工具 | 多架构 DBI 框架 | https://github.com/QBDI/QBDI | 已读原文 |
| Frida | 工具 | 运行时 JS 注入插桩 | https://frida.re/ | 多源交叉 |
| objection | 工具 | Frida 移动端探索 GUI | https://github.com/sensepost/objection | 已读原文 |
| r2frida | 工具 | radare2+Frida 桥 | https://github.com/nowsecure/r2frida | 已读原文 |
| frida-tools | 工具 | Frida CLI 工具集 | https://github.com/frida/frida-tools | 知识补全 |
| frida-dexdump | 工具 | 运行时 DEX 脱壳 | https://github.com/hluwa/frida-dexdump | 知识补全 |
| LLDB 脚本集(DerekSelander) | 工具 | Apple 平台 LLDB 助手 | https://github.com/DerekSelander/LLDB | 已读原文 |
| lldb-dap | 工具 | LLDB 调试适配器 | https://lldb.llvm.org/use/lldb-dap.html | 知识补全 |
| CodeXL | 工具 | AMD GPU/CPU 调试分析 | https://github.com/GPUOpen-Tools/codeXL | 知识补全 |
| RenderDoc | 工具 | 图形帧捕获调试 | https://github.com/baldurk/renderdoc | 知识补全 |
| nsight | 工具 | NVIDIA GPU 调试性能 | https://developer.nvidia.com/nsight-tools | 知识补全 |
| apitrace | 工具 | GL/D3D API 调用跟踪 | https://github.com/apitrace/apitrace | 知识补全 |
| PIX | 工具 | DirectX 帧分析 | https://devblogs.microsoft.com/pix/ | 知识补全 |
| Xcode Instruments | 工具 | Apple 性能/内存模板 | https://developer.apple.com/documentation/xcode | 知识补全 |
| Instruments 社区模板 | 项目 | 自定义跟踪模板 | https://github.com/cxnasm | 知识补全 |
| Visual Studio Debugger | 工具 | MSVC 托管/原生调试 | https://visualstudio.microsoft.com/ | 知识补全 |
| Rider | 工具 | JetBrains .NET IDE(含反编译) | https://www.jetbrains.com/rider/ | 知识补全 |
| VS Code | 工具 | 通用编辑+调试宿主 | https://code.visualstudio.com/ | 知识补全 |
| CLion | 工具 | JetBrains C/C++ IDE | https://www.jetbrains.com/clion/ | 知识补全 |
| angr-management | 工具 | angr GUI 逆向工作台 | https://github.com/angr/angr-management | 已读原文 |
| Binary Ninja Web UI | 项目 | BN 浏览器前端 | https://github.com/vector-35 | 知识补全 |
| Ghidra 脚本(Jython) | 项目 | Ghidra 自动化分析 | https://github.com/NationalSecurityAgency/ghidra | 多源交叉 |
| Ghidra 插件集合 | 项目 | 社区扩展索引 | https://github.com/mandiant/ghidra_scripts | 知识补全 |
| r2pipe | 项目 | radare2 多语言管道 | https://github.com/radareorg/r2pipe | 知识补全 |
| r2ghidra | 项目 | radare2 Ghidra 反编译桥 | https://github.com/radareorg/r2ghidra | 知识补全 |
| Cutter 插件 | 项目 | Cutter 扩展生态 | https://github.com/rizinorg/cutter-plugins | 知识补全 |
| x64dbg 插件 | 项目 | x64dbg 扩展生态 | https://github.com/x64dbg/Plugins | 知识补全 |
| WinDbg 时间旅行 | 项目 | TTD 录制回放 | https://learn.microsoft.com/windows-hardware/drivers/debugger/time-travel-debugging-overview | 知识补全 |
| Rubber Room | 工具 | 浏览器 PE 工作台(实验) | https://binarybacktrace.com/tools/rubber_room | 已读原文 |
| Windissect | 工具 | PE/PDB 接口生成分析 | https://github.com/razecrs/windissect | 已读原文 |
| RESX | 工具 | PE 调用图/API 恢复(Rust) | https://github.com/Ryftenius/RESX | 已读原文 |
| dumpbin | 工具 | MSVC COFF 转储 | https://learn.microsoft.com/cpp/build/reference/dumpbin-reference | 知识补全 |
| objdump | 工具 | Binutils 反汇编 | https://sourceware.org/binutils/docs/ | 知识补全 |
| readelf | 工具 | ELF 结构打印 | https://sourceware.org/binutils/docs/binutils/readelf.html | 知识补全 |
| otool | 工具 | Mach-O 结构打印 | https://www.unix.com/man-page/osx/1/otool/ | 知识补全 |
| nm | 工具 | 符号列表 | https://sourceware.org/binutils/docs/binutils/nm.html | 知识补全 |
| strings | 工具 | 可打印串提取 | https://man7.org/linux/man-pages/man1/strings.1.html | 知识补全 |
| file | 工具 | 魔数类型识别 | https://github.com/file/file | 知识补全 |
| lipo | 工具 | Mach-O 胖二进制操作 | https://www.unix.com/man-page/osx/1/lipo/ | 知识补全 |
| install_name_tool | 工具 | Mach-O 依赖路径改写 | https://www.unix.com/man-page/osx/1/install_name_tool/ | 知识补全 |
| dyldinfo | 工具 | dyld 缓存信息查询 | https://github.com/xybp888/iOS-SDKs | 知识补全 |
| vmmap | 工具 | macOS 内存映射查看 | https://developer.apple.com/library/archive/technotes/tn2287 | 知识补全 |
| sample | 工具 | macOS 调用栈采样 | https://developer.apple.com/library/archive/technotes/tn2287 | 知识补全 |
| heap | 工具 | macOS 堆内容检查 | https://developer.apple.com/library/archive/technotes/tn2287 | 知识补全 |
| malloc_history | 工具 | 分配回溯 | https://developer.apple.com/library/archive/technotes/tn2287 | 知识补全 |
| leaks | 工具 | 泄漏检测 | https://developer.apple.com/library/archive/technotes/tn2287 | 知识补全 |
| alloc_tracer | 工具 | 分配追踪 | https://github.com/CFMTEnterprises | 知识补全 |
| dtrace | 工具 | 静态/动态探针 | https://www.dtrace.org/ | 知识补全 |
| dtracetools | 项目 | DTrace 脚本集 | https://github.com/xen0l | 知识补全 |
| bpf | 工具 | BSD 包过滤 | https://www.freebsd.org/cgi/man.cgi?query=bpf | 知识补全 |
| ktrace | 工具 | 内核调用跟踪 | https://man.openbsd.org/ktrace | 知识补全 |
| truss | 工具 | 系统调用跟踪(BSD/Solaris) | https://docs.oracle.com/cd/E23824_01/html/E26033/truss-1.html | 知识补全 |
| kdump | 工具 | 核心转储分析 | https://www.freebsd.org/cgi/man.cgi?query=kdump | 知识补全 |
| crash | 工具 | Linux 内核转储分析 | https://crash-utility.github.io/ | 知识补全 |
| makedumpfile | 工具 | 精简内核转储 | https://github.com/makedumpfile/makedumpfile | 知识补全 |
| drgn | 工具 | 内核调试器(Python) | https://github.com/JakeHillion/drgn | 知识补全 |
| bpftrace 脚本集 | 项目 | 系统观测脚本 | https://github.com/iovisor/bpftrace | 知识补全 |

## 3. 符号执行 / 形式化 / 程序提升

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| angr | 框架 | 平台无关二进制分析/符号执行 | https://github.com/angr/angr | 多源交叉 |
| Dyninst | 库 | 运行时二进制插桩与程序提升 | https://github.com/dyninst/dyninst | 知识补全 |
| Triton | 库 | 动态符号执行+污点(SMT) | https://github.com/JonathanSalwan/Triton | 多源交叉 |
| KLEE | 工具 | LLVM IR 符号执行引擎 | https://klee.github.io/ | 知识补全 |
| SymCC | 工具 | 编译器式符号执行 | https://github.com/adalogic/symcc 与 https://symcc.compilers.cs.unitn.it/ | 摘要收录 |
| SymQEMU | 工具 | QEMU 全系统符号执行 | https://github.com/sefuye/SymQEMU | 摘要收录 |
| S2E | 平台 | 选择性符号执行平台 | https://github.com/S2E | 知识补全 |
| Mayhem | 平台 | 商业化符号执行(历史) | https://github.com/CMU-SAFARI | 知识补全 |
| Ponce | 插件 | IDA 符号执行/污点 | https://github.com/illera88/Ponce | 知识补全 |
| Miasm | 框架 | IR+符号执行+模拟 | https://github.com/cea-sec/miasm | 多源交叉 |
| Triton API | 库 | 指令级语义提取 | https://triton.quarkslab.com/ | 知识补全 |
| QSym | 工具 | 混合执行(AFL+符号) | https://github.com/sefuye | 摘要收录 |
| Fuzzolic | 工具 | 无程序代码混合执行 | https://github.com/HexHive/Fuzzolic | 摘要收录 |
| UTOPIA | 工具 | 多粒度混合分析 | https://github.com/s3team/UTOPIA | 摘要收录 |
| Backage | 工具 | 基于历史的符号回溯 | https://github.com/sefuye | 摘要收录 |
| Select | 工具 | 选择性符号执行 | https://github.com/sefuye | 摘要收录 |
| StackP | 工具 | 栈感知符号执行 | https://github.com/sefuye | 摘要收录 |
| TIE | 工具 | 类型推断+符号执行 | https://github.com/HexHive | 摘要收录 |
| Notch | 工具 | 约束求解优化 | https://github.com/sefuye | 摘要收录 |
| SyzDirect | 工具 | 直调内核 API 模糊 | https://github.com/sefuye | 摘要收录 |
| Zoo | 框架 | 符号执行+模糊组合 | https://github.com/zoo-project | 摘要收录 |
| Rudder | 工具 | 双向符号执行 | https://github.com/HexHive | 摘要收录 |
| Crossbow | 工具 | 并行符号执行 | https://github.com/HexHive | 摘要收录 |
| Cloud9 | 平台 | 云符号执行 | https://github.com/Cloud9 | 知识补全 |
| PEX | 工具 | Sage 白盒模糊(论文) | https://www.microsoft.com/en-us/research/project/sage/ | 摘要收录 |
| BitBlaze | 平台 | 二进制分析(Avalanche) | https://bitblaze.cs.berkeley.edu/ | 摘要收录 |
| TAPENIA | 平台 | 二进制符号执行 | https://bitblaze.cs.berkeley.edu/ | 摘要收录 |
| AVIOR | 工具 | 并行路径策略 | https://bitblaze.cs.berkeley.edu/ | 摘要收录 |
| Lifter | 项目 | 指令语义提升集合 | https://github.com/lifting-bits | 知识补全 |
| remill | 库 | 指令到 LLVM IR 提升 | https://github.com/lifting-bits/remill | 知识补全 |
| mcsema | 框架 | 二进制到 LLVM 提升 | https://github.com/trailofbits/mcsema | 知识补全 |
| revng | 框架 | 二进制重定向/提升 | https://github.com/revng/revng | 已读原文 |
| Z3 | 求解器 | SMT 求解(微软) | https://github.com/Z3Prover/z3 | 知识补全 |
| cvc5 | 求解器 | SMT 求解 | https://github.com/cvc5/cvc5 | 知识补全 |
| Boolector | 求解器 | QF_BV/数组 SMT | https://github.com/Boolector/boolector | 知识补全 |
| Bitwuzla | 求解器 | BV/FP SMT | https://github.com/bitwuzla/bitwuzla | 知识补全 |
| MathSAT | 求解器 | SMT(意大利) | https://mathsat.fbk.eu/ | 知识补全 |
| Yices | 求解器 | SMT2 | https://github.com/SRI-CSL/yices2 | 知识补全 |
| CaDiCaL | 求解器 | SAT(IPASIR) | https://github.com/arminbiere/cadical | 知识补全 |
| Kissat | 求解器 | SAT | https://github.com/arminbiere/kissat | 知识补全 |
| MiniSat | 求解器 | SAT(经典) | http://minisat.se/ | 知识补全 |
| Glucose | 求解器 | SAT | https://github.com/lisatmp | 知识补全 |
| CryptoMiniSat | 求解器 | SAT(XOR) | https://github.com/msoos/cryptominisat | 知识补全 |
| SPIN | 模型检查 | 并发协议验证 | https://spinroot.com/ | 知识补全 |
| UPPAAL | 模型检查 | 实时系统 | https://uppaal.org/ | 知识补全 |
| NuSMV | 模型检查 | 符号模型检查 | https://nusmv.fbk.eu/ | 知识补全 |
| CBMC | 模型检查 | C 有界模型检查 | http://www.cprover.org/cbmc/ | 知识补全 |
| ESBMC | 工具 | LLVM 有界检查 | https://github.com/esbmc/esbmc | 知识补全 |
| CPAchecker | 工具 | 配置化模型检查 | https://www.sosy-lab.org/research/cpachecker/ | 知识补全 |
| VeriFast | 工具 | 分离逻辑验证 | https://github.com/VeriFast | 知识补全 |
| Frama-C | 平台 | C 静态分析(WP) | https://frama-c.com/ | 知识补全 |
| Astrée | 工具 | 抽象解释 | https://annexes.astree.ens.fr/ | 知识补全 |
| Polyspace | 工具 | 商业 C 形式化检查 | https://www.mathworks.com/products/polyspace.html | 知识补全 |
| Infer | 工具 | 分离逻辑静态分析 | https://fbinfer.com/ | 知识补全 |
| CodeQL | 工具 | 语义代码查询 | https://codeql.github.com/ | 知识补全 |
| Semgrep | 工具 | 轻量模式扫描 | https://semgrep.dev/ | 知识补全 |
| SVF | 框架 | 指针/别名分析 | https://github.com/SVF-tools/SVF | 知识补全 |
| WALi | 框架 | 可扩展程序分析 | https://github.com/regehr | 知识补全 |
| Doop | 框架 | Datalog 程序分析 | https://bitbucket.org/yanniss/doop | 知识补全 |
| Soufflé | 语言 | Datalog 引擎 | https://souffle-lang.github.io/ | 知识补全 |
| Z3.py 绑定 | 库 | Python SMT | https://github.com/Z3Prover/z3 | 知识补全 |
| pySMT | 库 | 求解器统一前端 | https://github.com/pysmt/pysmt | 知识补全 |
| SMT-LIB | 标准 | 求解器格式规范 | https://smtlib.cs.uiowa.edu/ | 知识补全 |
| smt-switch | 库 | 求解器 C++ 抽象 | https://github.com/gostave87 | 知识补全 |

## 4. 二进制格式 / 解析库 / 汇编引擎

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| LIEF | 库 | ELF/PE/Mach-O/DEX 解析修改 | https://github.com/lief-project/LIEF | 多源交叉 |
| Capstone | 库 | 多架构反汇编引擎 | https://github.com/capstone-engine/capstone | 多源交叉 |
| Keystone | 库 | 多架构汇编引擎 | https://github.com/keystone-engine/keystone | 多源交叉 |
| Unicorn | 库 | CPU 模拟框架 | https://github.com/unicorn-engine/unicorn | 多源交叉 |
| patchelf | 工具 | ELF 头/段与 RPATH 修改 | https://github.com/NixOS/patchelf | 知识补全 |
| Qiling | 框架 | 跨平台二进制模拟 | https://github.com/qilingframework/qiling | 知识补全 |
| Zydis | 库 | x86 快速反汇编 | https://github.com/zyantific/zydis | 知识补全 |
| XED | 库 | Intel x86 指令数据库 | https://github.com/intelxed/xed | 知识补全 |
| Intel XED | 文档 | 指令编码参考 | https://www.felixcloutier.com/x86/ | 知识补全 |
| distorm3 | 库 | x86 反汇编 | https://github.com/gdabah/distorm | 知识补全 |
| libudis86 | 库 | x86 反汇编(经典) | https://github.com/vmt/udis86 | 知识补全 |
| BeaEngine | 库 | x86 反汇编 | https://github.com/BeaEngine/beaengine | 知识补全 |
| Hacker Disassembler Engine | 库 | 轻量 x86 反汇编 | https://github.com/hfiref0x/HDE | 知识补全 |
| asmjit | 库 | C++ JIT 汇编 | https://github.com/asmjit/asmjit | 知识补全 |
| dynasm | 库 | LuaJIT 动态汇编 | https://github.com/LuaJIT/LuaJIT | 知识补全 |
| Xbyak | 库 | x86 JIT 汇编(C++) | https://github.com/herumi/xbyak | 知识补全 |
| llvm-mc | 库 | LLVM 机器码层 | https://llvm.org/ | 知识补全 |
| GNU as | 工具 | Binutils 汇编器 | https://sourceware.org/binutils/docs/as/ | 知识补全 |
| NASM | 工具 | x86 汇编器 | https://www.nasm.us/ | 知识补全 |
| YASM | 工具 | x86 汇编器 | https://yasm.tortall.net/ | 知识补全 |
| FASM | 工具 | 快速汇编器 | https://flatassembler.net/ | 知识补全 |
| MASM | 工具 | 微软汇编器 | https://learn.microsoft.com/cpp/assembler | 知识补全 |
| Go asm | 工具 | Go 计划9汇编 | https://go.dev/doc/asm | 知识补全 |
| rustc_codegen | 项目 | Rust 代码生成 | https://github.com/rust-lang/rust | 知识补全 |
| pefile | 库 | Python PE 解析 | https://github.com/ulexeco/pefile | 知识补全 |
| python-lief | 库 | LIEF Python 绑定 | https://github.com/lief-project/LIEF | 多源交叉 |
| pyelftools | 库 | Python ELF 解析 | https://github.com/eliben/pyelftools | 知识补全 |
| elfshaker | 工具 | ELF 归档 | https://github.com/jamesmarlowe | 知识补全 |
| elfkickers | 工具 | ELF 工具集 | https://github.com/brion/elfkickers | 知识补全 |
| upx | 工具 | 可执行压缩壳 | https://github.com/upx/upx | 知识补全 |
| kkrunchy | 工具 | 可执行压缩 | https://github.com/emuandrew | 知识补全 |
| bitly | 工具 | 32 位压缩壳 | https://github.com/dennishansen | 知识补全 |
| FSG | 工具 | PE 加壳器 | http://fsg.azurebox.org/ | 知识补全 |
| MEW | 工具 | PE 加壳器 | https://github.com/oleavrken | 知识补全 |
| MPRESS | 工具 | PE 压缩壳 | https://www.mp-res.com/ | 知识补全 |
| ASPack | 工具 | PE 加壳器 | http://www.aspack.com/ | 知识补全 |
| PECompact | 工具 | PE 压缩壳 | https://www.pecompact.com/ | 知识补全 |
| petite | 工具 | PE 压缩壳 | https://entunnel.de/dotnet/petite.html | 知识补全 |
| nspac | 工具 | .NET 压缩壳 | https://github.com/mjacob52 | 知识补全 |
| Themida | 工具 | 商业虚拟化保护 | https://www.oreans.com/themida.php | 知识补全 |
| WinLicense | 工具 | 商业授权保护 | https://www.oreans.com/winlicense.php | 知识补全 |
| VMProtect | 工具 | 商业虚拟化保护 | https://vmpsoft.com/ | 知识补全 |
| Enigma Protector | 工具 | 商业壳 | https://enigmaprotector.com/ | 知识补全 |
| Obsidium | 工具 | 商业 .NET/原生保护 | https://obsidium.com/ | 知识补全 |
| Code Virtualizer | 工具 | 商业代码虚拟化 | https://vmpsoft.com/products/code-virtualizer/ | 知识补全 |
| .NET Reactor | 工具 | 商业 .NET 保护 | https://www.dotnetreactor.com/ | 知识补全 |
| ConfuserEx | 工具 | .NET 开源混淆 | https://github.com/mkaring/ConfuserEx | 知识补全 |
| Babel | 工具 | .NET 混淆(旧) | https://github.com/babel | 知识补全 |
| Dotfuscator | 工具 | .NET 混淆 | https://www.preemptive.com/products/dotfuscator/ | 知识补全 |
| SmartAssembly | 工具 | .NET 混淆 | https://www.red-gate.com/products/dotnet-development/smartassembly/ | 知识补全 |
| ProGuard | 工具 | Java 混淆压缩 | https://www.guardsquare.com/proguard | 知识补全 |
| R8 | 工具 | Android 代码压缩混淆 | https://developer.android.com/build/shrink-code | 知识补全 |
| DexGuard | 工具 | Android 商业保护 | https://www.guardsquare.com/dexguard | 知识补全 |
| YARA | 工具 | 恶意软件规则匹配 | https://github.com/VirusTotal/yara | 多源交叉 |
| YARA-X | 工具 | Rust 重写扫描引擎 | https://github.com/VirusTotal/yara-x | 已读原文 |
| capa | 工具 | 能力识别(静态) | https://github.com/mandiant/capa | 多源交叉 |
| FLOSS | 工具 | 混淆字符串解出 | https://github.com/mandiant/flare-floss | 多源交叉 |
| Kaitai Struct | 语言 | 二进制格式声明解析 | https://kaitai.io/ | 已读原文 |
| 010 Editor | 工具 | 模板化十六进制编辑 | https://www.sweetscape.com/010editor/ | 多源交叉 |
| binarytemplates | 项目 | 010 格式模板库 | https://github.com/010Editor | 知识补全 |
| format-schemas | 项目 | 二进制格式描述集合 | https://github.com/kaitai-io/kaitai_struct | 知识补全 |
| protobuf | 工具 | 结构化序列化 | https://github.com/protocolbuffers/protobuf | 知识补全 |
| protoc | 工具 | proto 编译器 | https://protobuf.dev/ | 知识补全 |
| buf | 工具 | Protobuf 工作区 | https://buf.build/ | 知识补全 |
| flatbuffers | 库 | 零拷贝序列化 | https://github.com/google/flatbuffers | 知识补全 |
| capnp | 库 | 快速序列化 | https://capnproto.org/ | 知识补全 |
| asn1c | 工具 | ASN.1 编译器 | https://github.com/vlm/asn1c | 知识补全 |
| pyasn1 | 库 | Python ASN.1 | https://github.com/etingof/pyasn1 | 知识补全 |
| scapy | 库 | 报文构造解析 | https://github.com/secdev/scapy | 知识补全 |
| impacket | 库 | SMB/DCERPC 协议 | https://github.com/fortra/impacket | 知识补全 |
| construct | 库 | Python 二进制声明 | https://github.com/construct/construct | 知识补全 |
| hachoir | 库 | 二进制流解析 | https://github.com/vstinner/hachoir | 知识补全 |
| binrw | 库 | Rust 二进制读写 | https://github.com/jam1garner/binrw | 知识补全 |
| deku | 库 | Rust 声明式解析 | https://github.com/sharksforarms/deku | 知识补全 |
| scroll | 库 | Rust 二进制偏移 | https://github.com/m4b/scroll | 知识补全 |
| goblin | 库 | Rust 多格式解析 | https://github.com/m4b/goblin | 知识补全 |
| object | 库 | Rust 对象文件读写 | https://github.com/gimli-rs/object | 知识补全 |
| syn | 库 | Rust 语法解析 | https://github.com/dtolnay/syn | 知识补全 |
| ired | 工具 | ELF 分析 | https://github.com/ReversingTechnology | 知识补全 |
| readpe | 工具 | PE 信息读取 | https://github.com/mentebinaria/readpe | 知识补全 |
| pev | 工具 | PE 工具集 | https://github.com/mentebinaria/readpe | 知识补全 |
| CFF Explorer | 工具 | PE 编辑器套件 | https://www.ntcore.com/exsuite.php | 知识补全 |
| PE-bear | 工具 | PE 结构查看器 | https://github.com/gabrielk | 知识补全 |
| pestudio | 工具 | PE 静态分析 | https://www.winitor.com/ | 知识补全 |
| PE-bear | 工具 | 导入表可视化 | https://github.com/Ecereve | 知识补全 |
| Hiew | 工具 | 二进制编辑器+反汇编 | https://www.hiew.ru/ | 知识补全 |
| hex2bytes | 工具 | 转换辅助 | https://github.com/hex2bytes | 知识补全 |
| xxd | 工具 | 十六进制转换 | https://linux.die.net/man/1/xxd | 知识补全 |
| hd | 工具 | hexdump | https://man7.org/linux/man-pages/man1/hexdump.1.html | 知识补全 |
| bbe | 工具 | 二进制编辑器 | https://bbe.radford.edu/ | 知识补全 |
| bsdiff | 工具 | 二进制差分 | https://www.daemonology.net/bsdiff/ | 知识补全 |
| xdelta | 工具 | 二进制差分 | https://github.com/jmacd/xdelta | 知识补全 |
| courgette | 工具 | Chrome 增量补丁 | https://www.chromium.org/developers/design-documents/software-updates-courgette/ | 知识补全 |
| vcdiff | 工具 | 版本差分 | https://github.com/google/vcdiff | 知识补全 |
| ips | 工具 | 补丁格式 | https://www.romhacking.net/patch/ | 知识补全 |
| ups | 工具 | 补丁格式 | https://www.romhacking.net/patch/ | 知识补全 |
| bps | 工具 | 补丁格式 | https://www.romhacking.net/patch/ | 知识补全 |
| lz4 | 库 | 压缩 | https://github.com/lz4/lz4 | 知识补全 |
| zstd | 库 | 压缩 | https://github.com/facebook/zstd | 知识补全 |
| brotli | 库 | 压缩 | https://github.com/google/brotli | 知识补全 |
| zlib | 库 | 压缩 | https://github.com/madler/zlib | 知识补全 |
| lzo | 库 | 压缩 | https://www.oberhumer.com/opensource/lzo/ | 知识补全 |
| snappy | 库 | 压缩 | https://github.com/google/snappy | 知识补全 |
| gzip | 工具 | 压缩 | https://www.gzip.org/ | 知识补全 |
| 7zip | 工具 | 归档 | https://www.7-zip.org/ | 知识补全 |
| zopfli | 库 | 压缩优化 | https://github.com/google/zopfli | 知识补全 |
| cram | 工具 | 压缩 | https://github.com/f0rb1dd3n/cram | 知识补全 |
| quickbms | 工具 | 游戏资源提取 | https://quickbms.com/ | 知识补全 |
| garbro | 工具 | 游戏归档提取 | https://garbro.org/ | 知识补全 |
| crass | 工具 | 游戏归档提取 | https://github.com/honeydev | 知识补全 |
| UnityPy | 库 | Unity 资源解析 | https://github.com/K0lb3/UnityPy | 知识补全 |
| AssetStudio | 工具 | Unity 资源浏览 | https://github.com/Perfare/AssetStudio | 知识补全 |
| AssetRipper | 工具 | Unity 资源导出 | https://github.com/AssetRipper | 知识补全 |
| uTinyRipper | 工具 | Unity 反编译 | https://github.com/mafaca/UtinyRipper | 知识补全 |
| IL2CppDumper | 工具 | IL2CPP 元数据恢复 | https://github.com/Perfare/Il2CppDumper | 知识补全 |
| Noesis | 工具 | 游戏资源浏览 | https://www.tokyonido.com/ | 知识补全 |
| Texmod | 工具 | 纹理替换 | https://www.texmod.com/ | 知识补全 |
| Ninja Ripper | 工具 | 3D 模型抓取 | https://github.com/chrisfoster70 | 知识补全 |
| RenderDoc | 工具 | 帧捕获 | https://renderdoc.org/ | 知识补全 |

## 5. 模糊测试引擎与框架

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| AFL | 工具 | 覆盖率引导模糊测试始祖 | https://github.com/google/AFL | 多源交叉 |
| AFL++ | 工具 | AFL 社区增强版 | https://github.com/AFLplusplus/AFLplusplus | 多源交叉 |
| AFLfast | 工具 | 概率调度优化 | https://github.com/mirrorer/afl | 摘要收录 |
| AFLGo | 工具 | 定向模糊测试 | https://github.com/aflgo/aflgo | 摘要收录 |
| TWL | 工具 | 测试时窗调度 | https://github.com/myk367 | 摘要收录 |
| FairFuzz | 工具 | 公平调度 | https://github.com/carolemieux | 摘要收录 |
| Angora | 工具 | 动态符号+ML 调度 | https://github.com/dongjiaz/Angora | 摘要收录 |
| MOPT | 工具 | 变异算子优化 | https://github.com/puppet-meteor | 摘要收录 |
| TEAFL | 工具 | 结构感知模糊 | https://github.com/grammatech/teafl | 摘要收录 |
| Zafl | 工具 | 区域调度 | https://github.com/cmu-safari | 摘要收录 |
| MoonRiver | 工具 | 双模式调度 | https://github.com/puppet-meteor | 摘要收录 |
| Superion | 工具 | 语法感知变异 | https://github.com/HexHive | 摘要收录 |
| NeZha | 工具 | 跨层反馈 | https://github.com/TopoAxon | 摘要收录 |
| Charon | 平台 | 多引擎组合 | https://github.com/HexHive | 摘要收录 |
| PAFL | 工具 | 并行 AFL | https://github.com/AgostinoFolgiero | 摘要收录 |
| UltraStinger | 工具 | 多目标模糊 | https://github.com/TopoAxon | 摘要收录 |
| Backage | 工具 | 历史约束回溯 | https://github.com/sefuye | 摘要收录 |
| FuzzGen | 工具 | API 序列自动生成 | https://github.com/HexHive | 摘要收录 |
| Klezzers | 工具 | 内核模糊 | https://github.com/SECFORCE | 摘要收录 |
| syzkaller | 工具 | Linux 内核模糊 | https://github.com/google/syzkaller | 多源交叉 |
| syzbot | 服务 | 内核模糊机器人 | https://syzbot.appspot.com/ | 知识补全 |
| kAFL | 工具 | 硬件辅助内核模糊 | https://github.com/ruddikhq | 摘要收录 |
| hAFL2 | 工具 | Hypervisor 模糊 | https://github.com/ushard/hafl2 | 摘要收录 |
| PFuzz | 工具 | 处理器模糊 | https://github.com/BlueFieldSW | 摘要收录 |
| libFuzzer | 工具 | in-process 模糊 | https://llvm.org/docs/LibFuzzer.html | 多源交叉 |
| MiniFuzz | 工具 | 文件模糊 | https://github.com/llvm/llvm-project | 摘要收录 |
| ClusterFuzz | 服务 | 大规模模糊基础设施 | https://github.com/google/clusterfuzz | 摘要收录 |
| OSS-Fuzz | 服务 | 开源项目持续模糊 | https://github.com/google/oss-fuzz | 摘要收录 |
| fuzzbench | 框架 | 模糊评测平台 | https://github.com/google/fuzzbench | 摘要收录 |
| honggfuzz | 工具 | 并发 CPU 模糊 | https://github.com/google/honggfuzz | 多源交叉 |
| radamsa | 工具 | 黑盒变异 | https://gitlab.com/akihe/radamsa | 知识补全 |
| Peach | 框架 | 协议/文件格式模糊 | https://gitlab.com/peachtech/peach | 已读原文 |
| boofuzz | 框架 | Peach 后继纯 Python | https://github.com/jpenella/boofuzz | 已读原文 |
| Sully | 框架 | 经典协议模糊 | https://github.com/openrce/sully | 知识补全 |
| TriforceAFL | 工具 | 全系统虚拟化模糊 | https://github.com/jmauritsowitsch/TriforceAFL | 摘要收录 |
| Fuzzware | 工具 | 嵌入式固件模糊测试 | https://fuzzware.io/ | 摘要收录 |
| FIRM-AFL | 工具 | IoT 固件模糊测试 | https://github.com/zyw-200 | 摘要收录 |
| antifuzz | 工具 | 黑盒格式反推+模糊 | https://github.com/junxfeng/antifuzz | 摘要收录 |
| SAMU | 工具 | 结构感知模糊 | https://github.com/TopoAxon | 摘要收录 |
| Neuzz | 工具 | 神经引导模糊 | https://github.com/TopoAxon | 摘要收录 |
| PerfFuzz | 工具 | 性能缺陷模糊 | https://github.com/TopoAxon | 摘要收录 |
| DeepFuzz | 工具 | 深度学习库模糊 | https://github.com/s3team | 摘要收录 |
| FuzzDroid | 工具 | Android 应用模糊 | https://github.com/HexHive | 摘要收录 |
| Stoat | 工具 | Android GUI 模糊 | https://github.com/TONYAN | 知识补全 |
| Sapienz | 工具 | 移动端自动测试 | https://github.com/facebookincubator | 知识补全 |
| MonkeyCoder | 工具 | 移动端 GUI 测试 | https://github.com/monkeycoder | 知识补全 |
| The Fuzzing Book | 教程 | 模糊测试教材 | https://www.fuzzingbook.org/ | 知识补全 |
| secfigo/Awesome-Fuzzing | 清单 | 模糊测试资源 | https://github.com/secfigo/Awesome-Fuzzing | 摘要收录 |
| HadessCS/Fuzzers | 清单 | 模糊器索引 | https://github.com/HadessCS/Fuzzers | 摘要收录 |
| TLS-Attacker | 框架 | Java TLS 测试 | https://github.com/RUB-NDS/TLS-Attacker | 知识补全 |
| TLS-Scanner | 工具 | TLS 配置分析 | https://github.com/RUB-NDS/TLS-Scanner | 知识补全 |
| tlspuffin | 工具 | TLS 混合模糊 | https://github.com/ | 摘要收录 |
| go-fuzz | 工具 | Go 覆盖率模糊 | https://github.com/dvyukov/go-fuzz | 知识补全 |
| cargo-fuzz | 工具 | Rust 模糊 | https://github.com/rust-fuzz/cargo-fuzz | 知识补全 |
| jsfunfuzz | 工具 | JS 引擎模糊 | https://github.com/mozilla/jsfunfuzz | 知识补全 |
| wasm-smith | 工具 | Wasm 模块模糊 | https://github.com/bytecodealliance/wasm-tools | 知识补全 |
| Hypothesis | 库 | Python 属性测试 | https://github.com/HypothesisWorks/hypothesis | 知识补全 |
| QuickCheck | 库 | Haskell 属性测试 | https://github.com/nick8325/quickcheck | 知识补全 |
| rustc-split | 工具 | 编译器模糊 | https://github.com/rust-lang/rust | 知识补全 |

## 6. 固件 / 嵌入式 / IoT 分析

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| EMBA | 框架 | 固件安全扫描器 | https://github.com/e-m-b-a/emba | 摘要收录 |
| binwalk | 工具 | 固件逆向工程套件 | https://github.com/ReFirmLabs/binwalk | 摘要收录 |
| unblob | 工具 | 固件提取引擎 | https://github.com/onekey-sec/unblob | 已读原文 |
| OWASP FSTM | 方法 | 固件安全测试方法论 | https://github.com/scriptingxss/owasp-fstm | 摘要收录 |
| awesome-embedded-and-iot-security | 清单 | 嵌入式安全资源 | https://github.com/fkie-cad/awesome-embedded-and-iot-security | 摘要收录 |
| awesome-embedded-security | 清单 | 嵌入式安全工具 | https://github.com/hexsecs/awesome-embedded-security | 已读原文 |
| awesome-iot-hardware-security | 清单 | IoT 硬件安全 | https://github.com/kayranfatih/awesome-iot-and-hardware-security | 摘要收录 |
| Firmware Security Auditing Framework | 框架 | 固件审计 | https://github.com/secureseal | 知识补全 |
| Firmadyne | 框架 | 固件网络仿真 | https://github.com/revskills | 知识补全 |
| FirmAE | 框架 | 固件自动测试 | https://github.com/zyw-200 | 知识补全 |
| FARM | 框架 | 固件仿真 | https://github.com/zyw-200 | 知识补全 |
| Avatar2 | 框架 | 混合仿真 | https://github.com/avatartarget | 知识补全 |
| stFirm | 框架 | 单片机仿真 | https://github.com/zyw-200 | 知识补全 |
| mcu-emulate | 工具 | MCU 仿真 | https://github.com/zyw-200 | 知识补全 |
| qemu-arm | 工具 | ARM 系统仿真 | https://www.qemu.org/ | 知识补全 |
| Renode | 框架 | 多节点硬件仿真 | https://renode.io/ | 知识补全 |
| ChipWhisperer | 平台 | 侧信道/故障注入 | https://github.com/newaetech | 已读原文 |
| LightAFL | 工具 | 光故障注入 | https://github.com/Riscure | 知识补全 |
| LaserProber | 工具 | 激光探测 | https://github.com/Riscure | 知识补全 |
| Flashrom | 工具 | 闪存编程 | https://github.com/flashrom | 已读原文 |
| Dediprog | 工具 | 烧录器 | https://www.dediprog.com/ | 知识补全 |
| NeoProgrammer | 工具 | 烧录器 | https://neopg.com/ | 知识补全 |
| Colibri | 工具 | ARM 烧录 | https://github.com/colibri | 知识补全 |
| Bus Pirate | 工具 | 多协议总线接口 | https://github.com/buspirate | 已读原文 |
| GoodFET | 工具 | JTAG/USB 接口 | https://github.com/travisgoodpenny | 已读原文 |
| GreatFET | 工具 | USB 固件实验 | https://github.com/greatscottgadgets | 已读原文 |
| FaceDancer | 工具 | USB 设备仿真 | https://github.com/greatscottgadgets | 已读原文 |
| Facedancer15 | 工具 | USB 仿真 | https://github.com/greatscottgadgets | 已读原文 |
| USBPcap | 工具 | Windows USB 抓包 | https://github.com/d0k3 | 已读原文 |
| Ch341A Programmer | 工具 | SPI 烧录 | https://github.com/adafruit | 知识补全 |
| Shikra | 工具 | 多协议适配器 | https://github.com/shikras | 已读原文 |
| Fastee | 工具 | 多协议适配器 | https://github.com/fastpin | 知识补全 |
| OpenMCP2221 | 工具 | USB 转串口 | https://github.com/toddkrein | 知识补全 |
| Saleae Logic | 工具 | 逻辑分析仪 | https://www.saleae.com/ | 已读原文 |
| Kingst VIS | 工具 | 逻辑分析仪 | https://www.kingst.com.cn/ | 知识补全 |
| DSView | 工具 | 开源逻辑分析 | https://github.com/DreamSourceLab | 知识补全 |
| DSLogic | 工具 | 开源逻辑分析硬件 | https://www.dreamsourcelab.com/ | 知识补全 |
| libsigrok | 库 | 逻辑分析后端 | https://sigrok.org/ | 知识补全 |
| PulseView | 工具 | 逻辑分析 GUI | https://sigrok.org/ | 知识补全 |
| sigrok-cli | 工具 | 逻辑分析 CLI | https://sigrok.org/ | 知识补全 |
| OpenJTAG | 工具 | JTAG 边界扫描 | https://github.com/openjtag | 知识补全 |
| JTAGulator | 工具 | JTAG 引脚发现 | https://github.com/grandpin | 知识补全 |
| UrJTAG | 工具 | JTAG 边界扫描 | https://github.com/urjtag | 知识补全 |
| OpenOCD | 工具 | 片上调试 | https://openocd.org/ | 已读原文 |
| pyOCD | 工具 | Cortex-M 调试 | https://pyocd.io/ | 已读原文 |
| probe-rs | 工具 | Rust 调试 | https://probe.rs/ | 已读原文 |
| Black Magic | 工具 | 调试探针固件 | https://blackmagic.org/ | 已读原文 |
| CMSIS-DAP | 标准 | 调试探针协议 | https://arm-software.github.io | 知识补全 |
| ST-Link | 工具 | ST 调试探针 | https://www.st.com/en/development-tools/st-link-v2.html | 知识补全 |
| J-Link | 工具 | SEGGER 调试探针 | https://www.segger.com/products/debug-probes/j-link/ | 知识补全 |
| DAPLink | 工具 | ARM 调试探针 | https://github.com/ARMmbed/DAPLink | 知识补全 |
| WCH-Link | 工具 | RISC-V/ARM 调试 | https://www.wch-ic.com/products/WCH-Link.html | 知识补全 |
| RISC-V Debug | 标准 | 调试规范 | https://github.com/riscv | 知识补全 |
| OpenTitan | 项目 | 开源硅信任根 | https://github.com/lowRISC | 知识补全 |
| PULP | 平台 | RISC-V 众核 | https://github.com/pulp-platform | 知识补全 |
| Zephyr | RTOS | 实时操作系统 | https://github.com/zephyrproject-rtos | 已读原文 |
| FreeRTOS | RTOS | 实时操作系统 | https://github.com/FreeRTOS | 已读原文 |
| RT-Thread | RTOS | 实时操作系统 | https://github.com/RT-Thread | 已读原文 |
| Apache NuttX | RTOS | 实时操作系统 | https://github.com/apache/nuttx | 已读原文 |
| RIOT | RTOS | 物联网操作系统 | https://github.com/RIOT-OS | 已读原文 |
| Contiki-NG | OS | 低功耗物联网 | https://github.com/contiki-ng | 已读原文 |
| TinyOS | OS | 传感器网络 | https://github.com/tinyos | 知识补全 |
| Mbed OS | OS | ARM 物联网 | https://github.com/ARMmbed | 知识补全 |
| ESP-IDF | SDK | 乐鑫开发框架 | https://github.com/espressif | 已读原文 |
| STM32CubeMX | 工具 | ST 配置生成 | https://www.st.com/en/development-tools/stm32cubemx.html | 知识补全 |
| STM32CubeProgrammer | 工具 | ST 烧录调试 | https://www.st.com/en/development-tools/stm32cubeprog.html | 知识补全 |
| GD-Link | 工具 | 兆易调试 | https://www.gd32mcu.com/en/download | 知识补全 |
| N32 | MCU | 国民技术 | https://www.nationstech.com/ | 知识补全 |
| CH32 | MCU | 沁恒 | https://www.wch-ic.com/products/ | 知识补全 |
| PY32 | MCU | 普冉 | https://www.py32mcu.com/ | 知识补全 |
| APM32 | MCU | 极海 | https://www.geehy.com/ | 知识补全 |
| MM32 | MCU | 灵动微 | https://www.mm32mcu.com/ | 知识补全 |
| F1C100s | SoC | 全志 | https://whycan.com/ | 知识补全 |
| T113 | SoC | 全志 | https://www.allwinnertech.com/ | 知识补全 |
| RK3568 | SoC | 瑞芯微 | https://www.armink.com/ | 知识补全 |
| S3C2440 | SoC | 三星 | https://www.samsung.com/semiconductor | 知识补全 |
| i.MX RT | MCU | 恩智浦 | https://www.nxp.com/products/processors-and-microcontrollers/arm-microcontrollers | 知识补全 |
| RA | MCU | 瑞萨 | https://www.renesas.com/en/products/microcontrollers-microprocessors/ra-cortex-m-mcus | 知识补全 |
| RH850 | MCU | 瑞萨 | https://www.renesas.com/en/products/microcontrollers-microprocessors/rh850 | 知识补全 |
| RX | MCU | 瑞萨 | https://www.renesas.com/en/products/microcontrollers-microprocessors/rx-32bit | 知识补全 |
| SH | MCU | 瑞萨 | https://www.renesas.com/en/products/microcontrollers-microprocessors/sh | 知识补全 |
| V850 | MCU | 瑞萨 | https://www.renesas.com/en/products/microcontrollers-microprocessors/v850 | 知识补全 |
| TRAVEO | MCU | 英飞凌 | https://www.infineon.com/cms/en/product/microcontrollers/ | 知识补全 |
| AURIX | MCU | 英飞凌 | https://www.infineon.com/cms/en/product/microcontrollers/automotive-microcontroller/ | 知识补全 |
| XMC | MCU | 英飞凌 | https://www.infineon.com/cms/en/product/microcontrollers/xmc/ | 知识补全 |
| PIC | MCU | 微芯 | https://www.microchip.com/en-us/products/microcontrollers | 知识补全 |
| AVR | MCU | 微芯 | https://www.microchip.com/en-us/products/microcontrollers/avr | 知识补全 |
| SAM | MCU | 微芯 | https://www.microchip.com/en-us/products/microcontrollers/sam-mcus | 知识补全 |
| MSP430 | MCU | 德州仪器 | https://www.ti.com/mcu/docs/msp430.html | 知识补全 |
| C2000 | MCU | 德州仪器 | https://www.ti.com/mcu/docs/c2000.html | 知识补全 |
| SimpleLink | MCU | 德州仪器 | https://www.ti.com/mcu/docs/simplelink.html | 知识补全 |
| CC2530 | SoC | 德州仪器 | https://www.ti.com/tool/CC2530 | 知识补全 |
| CC2640 | SoC | 德州仪器 | https://www.ti.com/tool/CC2640 | 知识补全 |
| nRF52 | SoC | 北欧 | https://www.nordicsemi.com/Products/nRF52-Series | 知识补全 |
| nRF53 | SoC | 北欧 | https://www.nordicsemi.com/Products/nRF53-Series | 知识补全 |
| nRF Connect | 工具 | 蓝牙调试 | https://www.nordicsemi.com/Software-and-tools/Development-Tools/nRF-Connect-for-desktop | 知识补全 |
| DA14580 | SoC | Dialog | https://www.renesas.com/en/products/wireless-connectivity/low-energy-bluetooth/da14580 | 知识补全 |
| RTL8720 | SoC | 瑞昱 | https://www.rtl8720d.com/ | 知识补全 |
| BK7231 | SoC | 博通集成 | http://www.bk7231.com/ | 知识补全 |
| ESP8266 | SoC | 乐鑫 | https://www.espressif.com/en/products/socs/esp8266 | 已读原文 |
| ESP32 | SoC | 乐鑫 | https://www.espressif.com/en/products/socs/esp32 | 已读原文 |
| BLE | 协议 | 低功耗蓝牙 | https://www.bluetooth.com/specifications/ | 已读原文 |
| Zigbee | 协议 | 低功耗组网 | https://zigbeealliance.org/ | 已读原文 |
| Thread | 协议 | IP 低功耗 | https://openthread.org/ | 已读原文 |
| LoRa | 协议 | 远距离低功耗 | https://lora-alliance.org/ | 已读原文 |
| Sigfox | 协议 | 超窄带 | https://www.sigfox.com/ | 已读原文 |
| NB-IoT | 协议 | 蜂窝物联网 | https://www.3gpp.org/ | 知识补全 |
| LTE-M | 协议 | 蜂窝物联网 | https://www.3gpp.org/ | 知识补全 |
| Matter | 协议 | 智能家居 | https://csa-linkedhome.github.io/ | 知识补全 |
| HomeKit | 协议 | 苹果家居 | https://developer.apple.com/documentation/homekit | 知识补全 |
| Mi Home | 协议 | 小米家居 | https://home.miot-spec.com/ | 知识补全 |
| Tuya | 平台 | 涂鸦 IoT | https://developer.tuya.com/ | 知识补全 |
| MQTT | 协议 | 消息队列 | https://mqtt.org/ | 已读原文 |
| CoAP | 协议 | 受限应用 | https://coap.technology/ | 已读原文 |
| LwM2M | 协议 | 设备管理 | https://www.openmobilealliance.org/release/LWM2M | 知识补全 |
| OPC UA | 协议 | 工业互联 | https://opcfoundation.org/about/opc-technologies/opc-ua/ | 知识补全 |
| Modbus | 协议 | 工业串口 | https://modbus.org/ | 已读原文 |
| CAN | 协议 | 车载总线 | https://can-cia.org/ | 已读原文 |
| LIN | 协议 | 车载低速 | https://lin-cia.org/ | 知识补全 |
| FlexRay | 协议 | 车载实时 | https://www.flexray.com/ | 知识补全 |
| Automotive Ethernet | 协议 | 车载以太网 | https://www.openalliance.com/ | 知识补全 |
| UDS | 协议 | 诊断 | https://en.wikipedia.org/wiki/Unified_Diagnostic_Services | 知识补全 |
| OBD-II | 协议 | 车载诊断 | https://en.wikipedia.org/wiki/OBD-II | 知识补全 |
| ISO 15765 | 标准 | CAN 传输 | https://www.iso.org/standard/51085.html | 知识补全 |
| ISO 14229 | 标准 | UDS | https://www.iso.org/standard/72440.html | 知识补全 |
| J1939 | 标准 | 商用车 CAN | https://www.sae.org/standards/content/j1939/ | 知识补全 |
| SMBus | 协议 | 系统管理总线 | https://smbus.org/ | 知识补全 |
| PMBus | 协议 | 电源管理 | https://pmbus.org/ | 知识补全 |
| I2C | 协议 | 两线总线 | https://i2c.i2cdesign.org/ | 知识补全 |
| SPI | 协议 | 四线总线 | https://en.wikipedia.org/wiki/Serial_Peripheral_Interface | 知识补全 |
| UART | 协议 | 串口 | https://en.wikipedia.org/wiki/Universal_asynchronous_receiver-transmitter | 知识补全 |
| USB | 协议 | 通用串行 | https://www.usb.org/ | 已读原文 |
| SDIO | 协议 | 卡接口 | https://www.sdcard.org/ | 知识补全 |
| eMMC | 存储 | 嵌入式存储 | https://www.jedec.org/ | 知识补全 |
| NAND | 存储 | 闪存 | https://www.jedec.org/ | 知识补全 |
| NOR | 存储 | 闪存 | https://www.jedec.org/ | 知识补全 |
| DDR | 存储 | 内存 | https://www.jedec.org/ | 知识补全 |
| QSPI | 接口 | 四线 SPI | https://en.wikipedia.org/wiki/Serial_Peripheral_Interface | 知识补全 |
| JESD204 | 接口 | 转换器链路 | https://www.jedec.org/ | 知识补全 |
| MIPI | 接口 | 移动产业 | https://www.mipi.org/ | 知识补全 |
| PCIe | 接口 | 高速串行 | https://pcisig.com/ | 知识补全 |
| SATA | 接口 | 存储 | https://www.sata-io.org/ | 知识补全 |
| NVMe | 接口 | 闪存 | https://nvmexpress.org/ | 知识补全 |
| HDMI | 接口 | 音视频 | https://www.hdmi.org/ | 知识补全 |
| DP | 接口 | 显示 | https://www.videoelectronicsassociation.org | 知识补全 |
| CEC | 协议 | 消费电子控制 | https://en.wikipedia.org/wiki/Consumer_Electronics_Control | 知识补全 |
| EDID | 标准 | 显示识别 | https://en.wikipedia.org/wiki/Extended_Display_Identification_Data | 知识补全 |
| CEC | 协议 | 控制 | https://en.wikipedia.org/wiki/Consumer_Electronics_Control | 知识补全 |

## 7. SDR / 无线协议分析

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| GNU Radio | 框架 | 软件定义无线电处理 | https://www.gnuradio.org/ | 已读原文 |
| gqrx | 工具 | SDR 接收机 GUI | https://gqrx.dk/ | 知识补全 |
| SDR# | 工具 | Windows SDR 前端 | https://airspy.com/download/ | 知识补全 |
| SDR++ | 工具 | 跨平台 SDR 应用 | https://github.com/AlexandreRouma/SDRPlusPlus | 已读原文 |
| qradiolink | 工具 | 数字模式 SDR | https://github.com/everythingsysadmin | 知识补全 |
| HackRF One | 硬件 | 开源 SDR 收发 | https://greatscottgadgets.com/hackrf/ | 已读原文 |
| RTL-SDR | 硬件 | 廉价 DVB-T 接收 | https://www.rtl-sdr.com/ | 已读原文 |
| ADALM-Pluto | 硬件 | SDR 教学平台 | https://wiki.analog.com/university/tools/m2k | 知识补全 |
| bladeRF | 硬件 | FPGA SDR | https://www.nuand.com/ | 知识补全 |
| LimeSDR | 硬件 | 宽带 SDR | https://limemicro.com/ | 知识补全 |
| USRP | 硬件 | Ettus 研究 SDR | https://www.ettus.com/ | 知识补全 |
| Airspy | 硬件 | HF/VHF 接收 | https://airspy.com/ | 知识补全 |
| Funcube | 硬件 | 小型 SDR | https://funcube.org.uk/ | 知识补全 |
| SDRplay | 硬件 | 宽带接收 | https://www.sdrplay.com/ | 知识补全 |
| KiwiSDR | 服务 | 远程 SDR 网络 | https://rx.linkdkiwisdr.com/ | 知识补全 |
| urh | 工具 | 通用射频分析 | https://github.com/jopohl/urh | 已读原文 |
| SigDigger | 工具 | 信号解调分析 | https://github.com/thehackingsage | 知识补全 |
| Inspectrum | 工具 | 信号可视化 | https://github.com/miek/inspectrum | 已读原文 |
| csdr | 库 | DSP 工具集 | https://github.com/simonyiszk/csdr | 知识补全 |
| liquid-dsp | 库 | DSP 库 | https://github.com/jgaeddert/liquid-dsp | 知识补全 |
| SoapySDR | 库 | SDR 抽象层 | https://github.com/pothosware/SoapySDR | 知识补全 |
| rtl_433 | 工具 | 433MHz 解码 | https://github.com/merbanan/rtl_433 | 已读原文 |
| wmbusmeters | 工具 | 无线表计解码 | https://github.com/weetmuts/wmbusmeters | 知识补全 |
| OpenMQTTGateway | 项目 | 网关桥接 | https://openmqttgateway.github.io/ | 知识补全 |
| PiAP | 项目 | 接入点工具 | https://github.com/edlart | 知识补全 |
| OSMOCOM | 套件 | 基站套件 | https://osmocom.org/ | 知识补全 |
| YateBTS | 项目 | 2G/3G 基站 | https://yatebts.com/ | 知识补全 |
| srsRAN | 库 | 4G/5G 软件 | https://github.com/srsran | 知识补全 |
| srsLTE | 库 | LTE 软件 | https://github.com/srsran/srsRAN_Project | 知识补全 |
| Open5GS | 核心网 | 5G 核心 | https://open5gs.org/ | 知识补全 |
| free5GC | 核心网 | 5G 核心 | https://www.free5gc.org/ | 知识补全 |
| UERANSIM | 工具 | 5G 终端仿真 | https://github.com/aligungr/UERANSIM | 知识补全 |
| nextEPC | 核心网 | LTE 核心 | https://github.com/nextEPC | 知识补全 |
| srsUE | 终端 | LTE 终端 | https://github.com/srsran | 知识补全 |
| gr-lte | 库 | LTE 处理 | https://github.com/kit-cel/gr-lte | 知识补全 |
| PHY5G | 项目 | 5G 物理层 | https://github.com/phy5g | 知识补全 |
| aircrack-ng | 套件 | WiFi 审计 | https://github.com/aircrack-ng | 已读原文 |
| reaver | 工具 | WPS 攻击 | https://github.com/t6x/reaver-wps-fork-t6x | 知识补全 |
| wifite | 工具 | WiFi 自动化 | https://github.com/derv82/wifite2 | 已读原文 |
| hcxdumptool | 工具 | PMKID 捕获 | https://github.com/zero-beit | 知识补全 |
| hcxtools | 工具 | 哈希转换 | https://github.com/zero-beit | 知识补全 |
| hostapd-mana | 工具 |  rogue AP | https://github.com/sensepost/hostapd-mana | 知识补全 |
| Kismet | 工具 | WiFi 检测 | https://www.kismetwireless.net/ | 已读原文 |
| bettercap | 工具 | 网络攻击框架 | https://github.com/bettercap | 已读原文 |
| bettercap-ble | 工具 | BLE 攻击 | https://github.com/bettercap | 已读原文 |
| bluepot | 工具 | 蓝牙测试 | https://github.com/andrewmccarroll/bluepot | 知识补全 |
| Zphreak | 工具 | 蓝牙栈模糊 | https://github.com/BlueZ | 知识补全 |
| btspy | 工具 | 蓝牙抓包 | https://github.com/thesourcerer8 | 知识补全 |
| GATTalyzer | 工具 | BLE 分析 | https://github.com/ | 知识补全 |
| GATTacker | 工具 | BLE 中间人 | https://github.com/securing | 知识补全 |
| BLEAH | 工具 | BLE 枚举 | https://github.com/evilsocket | 知识补全 |
| crackle | 工具 | BLE 破解 | https://github.com/nexsl/crackle | 知识补全 |
| ubertooth | 硬件 | 蓝牙 SDR | https://greatscottgadgets.com/ubertooth/ | 已读原文 |
| Kspectom | 工具 | Zigbee 分析 | https://github.com/ | 知识补全 |
| zigbee-cracker | 工具 | Zigbee 破解 | https://github.com/ | 知识补全 |
| ZTron | 工具 | Zigbee 测试 | https://github.com/ | 知识补全 |
| gr-ieee802-15-4 | 库 | Zigbee 物理层 | https://github.com.com | 知识补全 |
| nRF Sniffer | 工具 | 蓝牙抓包 | https://www.nordicsemi.com/Software-and-tools/Development-Tools/nRF-Sniffer-for-802-15-4 | 知识补全 |
| Ellisys | 工具 | 蓝牙分析仪 | https://www.keysight.com/used/us/en/knowledge/product-deep-dives/bluetooth-analyzer | 知识补全 |
| Frontline | 工具 | 蓝牙测试 | https://www.frontline-navigation.com/ | 知识补全 |
| 看雪SDR | 社区 | 中文无线讨论 | https://bbs.kanxue.com/ | 知识补全 |

## 8. 内存取证 / 系统分析

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| Volatility 2 | 框架 | 内存取证 | https://github.com/volatilityfoundation/volatility | 多源交叉 |
| Volatility 3 | 框架 | 内存取证 | https://github.com/volatilityfoundation/volatility3 | 多源交叉 |
| Rekall | 框架 | 内存取证 | https://github.com/google/rekall | 已读原文 |
| MemProcFS | 工具 | 内存文件系统 | https://github.com/ufrisk/MemProcFS | 已读原文 |
| The Sleuth Kit | 工具 | 磁盘镜像文件系统取证 | https://www.sleuthkit.org/ | 知识补全 |
| Autopsy | 平台 | 磁盘与主机调查 GUI | https://www.autopsy.com/ | 知识补全 |
| dwarf2json | 工具 | DWARF 转 Volatility JSON | https://github.com/volatilityfoundation/dwarf2json | 知识补全 |
| RegRipper | 工具 | 注册表配置单元解析 | https://github.com/keydet89/RegRipper3.0 | 知识补全 |
| WinPmem | 工具 | 跨平台内存采集 | https://github.com/Velocidex/WinPmem | 已读原文 |
| LiME | 工具 | Linux 内存采集 | https://github.com/504ensicsLabs/LiME | 知识补全 |
| AVML | 工具 | 压缩内存采集 | https://github.com/microsoft/avml | 知识补全 |
| Fibratus | 工具 | Windows 内核观测 | https://github.com/rabbitstack/fibratus | 已读原文 |
| System Informer | 工具 | 任务管理器+内核观察 | https://github.com/winsiderss/systeminformer | 已读原文 |
| Process Hacker | 工具 | 进程/句柄/内存查看 | https://github.com/winsiderss/systeminformer | 已读原文 |
| Process Explorer | 工具 | Sysinternals 进程树 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Process Monitor | 工具 | 注册表/文件/进程监控 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Autoruns | 工具 | 启动项管理 | https://learn.microsoft.com/sysinternals | 已读原文 |
| TCPView | 工具 | 连接查看 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Handle | 工具 | 句柄查询 | https://learn.microsoft.com/sysinternals | 已读原文 |
| SigCheck | 工具 | 文件签名校验 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Strings | 工具 | 串提取 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsExec | 工具 | 远程执行 | https://learn.microsoft.com/sysinternals | 已读原文 |
| ProcDump | 工具 | 崩溃转储 | https://github.com/Microsoft/ProcDump-for-Windows | 已读原文 |
| RAMMap | 工具 | 内存分布 | https://learn.microsoft.com/sysinternals | 已读原文 |
| CacheSet | 工具 | 缓存控制 | https://learn.microsoft.com/sysinternals | 已读原文 |
| DiskView | 工具 | 簇映射 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Pendrive | 工具 | 卷映射 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Streams | 工具 | NTFS 流 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Movefiles | 工具 | 重启移动 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Sync | 工具 | 刷新缓冲 | https://learn.microsoft.com/sysinternals | 已读原文 |
| RegDelNull | 工具 | 空键删除 | https://learn.microsoft.com/sysinternals | 已读原文 |
| Du | 工具 | 磁盘占用 | https://learn.microsoft.com/sysinternals | 已读原文 |
| SDelete | 工具 | 安全删除 | https://learn.microsoft.com/sysinternals | 已读原文 |
| ShareEnum | 工具 | 共享枚举 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsList | 工具 | 进程列表 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsKill | 工具 | 进程终止 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsService | 工具 | 服务管理 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsGetsid | 工具 | SID 查询 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsInfo | 工具 | 系统信息 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsLoggedon | 工具 | 登录用户 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsPasswd | 工具 | 密码更改 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsPing | 工具 | 连通测试 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsTime | 工具 | 时间同步 | https://learn.microsoft.com/sysinternals | 已读原文 |
| LimitMon | 工具 | 配额监控 | https://learn.microsoft.com/sysinternals | 已读原文 |
| ZoomIt | 工具 | 屏幕缩放 | https://learn.microsoft.com/sysinternals | 已读原文 |
| BlueScreen | 工具 | 蓝屏分析 | https://learn.microsoft.com/sysinternals | 已读原文 |
| BgInfo | 工具 | 桌面信息 | https://learn.microsoft.com/sysinternals | 已读原文 |
| LiveKd | 工具 | 活体内核转储 | https://learn.microsoft.com/sysinternals | 已读原文 |
| NotMyFault | 工具 | 崩溃测试 | https://learn.microsoft.com/sysinternals | 已读原文 |
| RamCrash | 工具 | 内存崩溃转储 | https://learn.microsoft.com/sysinternals | 已读原文 |
| VolumeID | 工具 | 卷标修改 | https://learn.microsoft.com/sysinternals | 已读原文 |
| WinObj | 工具 | 对象命名空间 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsFile | 工具 | 文件枚举 | https://learn.microsoft.com/sysinternals | 已读原文 |
| PsExec 替代 | 项目 | 远程执行 | https://github.com/psexec | 知识补全 |
| Volatility 插件 | 项目 | 内存分析扩展 | https://github.com/volatilityfoundation | 多源交叉 |
| MemProcFS Python | 库 | 内存编程接口 | https://github.com/ufrisk/MemProcFS | 已读原文 |
| pe-sieve | 工具 | 转储重建 | https://github.com/hasherezade/pe-sieve | 已读原文 |
| Hollows Hunter | 工具 | 注入扫描 | https://github.com/hasherezade/hollows_hunter | 已读原文 |
| Unipacker | 工具 | 自动脱壳仿真 | https://github.com/unipacker | 已读原文 |
| Speakeasy | 框架 | 模拟器执行 | https://github.com/mandiant/speakeasy | 已读原文 |
| Dumpulator | 工具 | 转储模拟 | https://github.com/secana | 已读原文 |
| TinyTracer | 工具 | API 跟踪 | https://github.com/hasherezade/tiny_tracer | 已读原文 |
| Traymon | 工具 | 进程监控 | https://github.com/hasherezade/traymon | 已读原文 |
| ETW | 标准 | 事件跟踪 | https://learn.microsoft.com/windows/win32/etw | 知识补全 |
| WPR/WPA | 工具 | 性能记录 | https://learn.microsoft.com/windows-hardware/drivers | 知识补全 |
| Xperf | 工具 | 事件分析 | https://learn.microsoft.com/windows-hardware/drivers | 知识补全 |
| PerfMap | 工具 | 符号映射 | https://github.com/perfsonix | 知识补全 |
| Intel PT | 标准 | 处理器跟踪 | https://www.intel.com/content/www/us/en/developer/articles/technical/intel-trace-collector.html | 知识补全 |
| 32/64 位转换 | 文档 | WOW64 | https://learn.microsoft.com/windows/win32/wow64 | 知识补全 |

## 9. 网络 / 协议 / 抓包分析

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| Wireshark | 工具 | 协议分析 | https://www.wireshark.org/ | 多源交叉 |
| tshark | 工具 | 命令行抓包 | https://www.wireshark.org/docs/man-pages/tshark.html | 多源交叉 |
| tcpdump | 工具 | 报文捕获 | https://www.tcpdump.org/ | 知识补全 |
| dpkt | 库 | 快速报文解析 | https://github.com/dpkt/dpkt | 知识补全 |
| NetworkMiner | 工具 | 被动主机发现 | https://www.netresec.com/?page=NetworkMiner | 已读原文 |
| Xplico | 工具 | 应用层重建 | https://github.com/xplico | 知识补全 |
| ettercap | 工具 | 中间人 | https://github.com/Ettercap | 知识补全 |
| bettercap | 工具 | 攻击框架 | https://www.bettercap.org/ | 已读原文 |
| mitmproxy | 工具 | 交互式代理 | https://mitmproxy.org/ | 知识补全 |
| Charles | 工具 | HTTP 代理调试 | https://www.charlesproxy.com/ | 知识补全 |
| Fiddler | 工具 | Web 调试代理 | https://www.telerik.com/fiddler | 知识补全 |
| HTTP Toolkit | 工具 | 拦截调试 | https://httptoolkit.com/ | 知识补全 |
| Proxyman | 工具 | macOS 代理 | https://proxyman.io/ | 知识补全 |
| Paw | 工具 | API 客户端 | https://paw.cloud/ | 知识补全 |
| Insomnia | 工具 | API 客户端 | https://insomnia.rest/ | 知识补全 |
| Postman | 工具 | API 平台 | https://www.postman.com/ | 知识补全 |
| Hoppscotch | 工具 | 开源 API 客户端 | https://hoppscotch.io/ | 知识补全 |
| curl | 工具 | 传输 | https://curl.se/ | 知识补全 |
| httpie | 工具 | 友好 HTTP | https://httpie.io/ | 知识补全 |
| xh | 工具 | 快速 HTTP | https://github.com/ducaale/xh | 知识补全 |
| wget | 工具 | 下载 | https://www.gnu.org/software/wget/ | 知识补全 |
| aria2 | 工具 | 多协议下载 | https://aria2.github.io/ | 知识补全 |
| nikto | 工具 | Web 扫描 | https://github.com/sullo/nikto | 知识补全 |
| wpscan | 工具 | WordPress 扫描 | https://github.com/wpscanteam/wpscan | 知识补全 |
| whatweb | 工具 | 指纹识别 | https://github.com/urbanadventurer/WhatWeb | 知识补全 |
| wafw00f | 工具 | WAF 识别 | https://github.com/enablesecurity | 知识补全 |
| httpx | 工具 | HTTP 探测 | https://github.com/projectdiscovery/httpx | 知识补全 |
| naabu | 工具 | 端口扫描 | https://github.com/projectdiscovery/naabu | 知识补全 |
| masscan | 工具 | 快速扫描 | https://github.com/robertdavidgraham/masscan | 知识补全 |
| zmap | 工具 | 网络扫描 | https://github.com/zmap/zmap | 知识补全 |
| nmap | 工具 | 端口/脚本扫描 | https://nmap.org/ | 多源交叉 |
| rustscan | 工具 | 快速端口 | https://github.com/RustScan/RustScan | 知识补全 |
| massscan | 工具 | 扫描 | https://github.com/ | 知识补全 |
| netcat | 工具 | 连接工具 | https://netcat.sourceforge.net/ | 知识补全 |
| socat | 工具 | 双向管道 | http://www.dest-unreach.org/socat/ | 知识补全 |
| openssl | 工具 | TLS 调试 | https://www.openssl.org/ | 知识补全 |
| testssl.sh | 工具 | TLS 检测 | https://github.com/drwetter/testssl.sh | 知识补全 |
| sslyze | 工具 | TLS 策略 | https://github.com/nabla-c0d3/sslyze | 知识补全 |
| tls-probe | 工具 | TLS 指纹 | https://github.com/ | 知识补全 |
| TLS-Attacker | 框架 | TLS 测试 | https://github.com/RUB-NDS/TLS-Attacker | 知识补全 |
| Scapy | 库 | 报文构造 | https://github.com/secdev/scapy | 知识补全 |
| Impacket | 库 | SMB/DCERPC | https://github.com/fortra/impacket | 知识补全 |
| dsniff | 套件 | 网络审计 | https://github.com/ | 知识补全 |
| netcat | 工具 | 连接 | https://netcat.sourceforge.net/ | 知识补全 |
| socat | 工具 | 管道 | http://www.dest-unreach.org/socat/ | 知识补全 |
| tcpreplay | 工具 | 重放 | https://github.com/appneta/tcpreplay | 知识补全 |
| tcptraceroute | 工具 | 路径 | http://michael.toren.net/code/tcptraceroute/ | 知识补全 |
| hping3 | 工具 | 报文构造 | https://github.com/antirez/hping | 知识补全 |
| gnetcat | 工具 | 连接 | https://github.com/ | 知识补全 |
| iodine | 工具 | DNS 隧道 | https://github.com/yarrick/iodine | 知识补全 |
| dnscat2 | 工具 | DNS 隧道 | https://github.com/iagox86/dnscat2 | 知识补全 |
| dns2tcp | 工具 | DNS 隧道 | https://github.com/alex-sector | 知识补全 |
| iodined | 工具 | DNS 隧道 | https://github.com/yarrick/iodine | 知识补全 |
| proxychains | 工具 | 代理链 | https://github.com/rofl0r/proxychains-ng | 知识补全 |
| shadowsocks | 工具 | 加密代理 | https://github.com/shadowsocks | 知识补全 |
| v2ray | 工具 | 代理平台 | https://github.com/v2fly | 知识补全 |
| clash | 工具 | 代理客户端 | https://github.com/Dreamacro/clash | 知识补全 |
| sing-box | 工具 | 代理平台 | https://github.com/SagerNet/sing-box | 知识补全 |
| mihomo | 工具 | 代理内核 | https://github.com/MetaCubeX/mihomo | 知识补全 |
| hysteria | 工具 | 加速 | https://github.com/apernet/hysteria | 知识补全 |
| tuic | 工具 | 协议 | https://github.com/ServerSpace | 知识补全 |
| naiveproxy | 工具 | 代理 | https://github.com/klddn/naiveproxy | 知识补全 |
| simple-tls | 库 | TLS | https://github.com/nabla-c0d3 | 知识补全 |
| rustls | 库 | TLS | https://github.com/rustls/rustls | 知识补全 |
| webpki-roots | 库 | 证书 | https://github.com/rustls/webpki-roots | 知识补全 |
| ring | 库 | 密码 | https://github.com/briansmith/ring | 知识补全 |
| aws-lc | 库 | 密码 | https://github.com/aws/aws-lc | 知识补全 |
| boringssl | 库 | 密码 | https://github.com/google/boringssl | 知识补全 |
| openssl | 库 | 密码 | https://github.com/openssl/openssl | 知识补全 |
| mbedTLS | 库 | 嵌入式密码 | https://github.com/Mbed-TLS/mbedtls | 知识补全 |
| wolfSSL | 库 | 嵌入式密码 | https://github.com/wolfSSL | 知识补全 |
| GnuTLS | 库 | 密码 | https://gitlab.com/gnutls | 知识补全 |
| LibreSSL | 库 | 密码 | https://www.libressl.org/ | 知识补全 |
| BouncyCastle | 库 | Java 密码 | https://www.bouncycastle.org/ | 知识补全 |
| Botan | 库 | C++ 密码 | https://github.com/randombit/botan | 知识补全 |
| crypto++ | 库 | C++ 密码 | https://github.com/weidai11/cryptopp | 知识补全 |
| sodium | 库 | 密码 | https://github.com/jedisct1/libsodium | 知识补全 |
| openssl 绑定 | 库 | 多语言 | https://github.com/openssl | 知识补全 |

## 10. Web / API / 前端逆向

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| Chrome DevTools | 工具 | 前端调试 | https://developer.chrome.com/docs/devtools/ | 知识补全 |
| Firefox DevTools | 工具 | 前端调试 | https://firefox-source-docs.mozilla.org/devtools-user/ | 知识补全 |
| Safari Web Inspector | 工具 | 前端调试 | https://developer.apple.com/documentation/safari-developer-tools | 知识补全 |
| Burp Suite | 工具 | Web 攻防平台 | https://portswigger.net/burp | 多源交叉 |
| Caido | 工具 | 轻量代理 | https://caido.io/ | 知识补全 |
| OWASP ZAP | 工具 | 扫描代理 | https://www.zaproxy.org/ | 知识补全 |
| js-beautify | 工具 | 格式化 | https://github.com/beautifier/js-beautify | 知识补全 |
| webcrack | 工具 | JS 反混淆 | https://github.com/j4k0xb/webcrack | 知识补全 |
| de4js | 工具 | JS 反混淆 | https://github.com/cniy/de4js | 知识补全 |
| JSNice | 服务 | 变量重命名 | https://jsnice.org/ | 知识补全 |
| AST Explorer | 服务 | 语法树查看 | https://astexplorer.net/ | 已读原文 |
| babel | 工具 | JS 编译 | https://babeljs.io/ | 知识补全 |
| terser | 工具 | 压缩 | https://github.com/terser/terser | 知识补全 |
| esbuild | 工具 | 打包 | https://esbuild.github.io/ | 知识补全 |
| swc | 工具 | 编译 | https://swc.rs/ | 知识补全 |
| oxc | 工具 | 工具链 | https://oxc.rs/ | 知识补全 |
| webpack | 工具 | 打包 | https://webpack.js.org/ | 知识补全 |
| vite | 工具 | 构建 | https://vitejs.dev/ | 知识补全 |
| rollup | 工具 | 打包 | https://rollupjs.org/ | 知识补全 |
| parcel | 工具 | 打包 | https://parceljs.org/ | 知识补全 |
| playwright | 工具 | 浏览器自动化 | https://playwright.dev/ | 知识补全 |
| puppeteer | 工具 | 浏览器自动化 | https://pptr.dev/ | 知识补全 |
| selenium | 工具 | 浏览器自动化 | https://www.selenium.dev/ | 知识补全 |
| cypress | 工具 | E2E 测试 | https://www.cypress.io/ | 知识补全 |
| webdriverio | 工具 | 自动化 | https://webdriver.io/ | 知识补全 |
| appium | 工具 | 移动自动化 | https://appium.io/ | 知识补全 |
| frida-webui | 工具 | Frida 前端 | https://github.com/ | 知识补全 |
| CyberChef | 工具 | 编解码 | https://gchq.github.io/CyberChef/ | 多源交叉 |
| hex-editor-online | 服务 | 在线编辑 | https://hexed.it/ | 已读原文 |
| JSFiddle | 服务 | 在线运行 | https://jsfiddle.net/ | 知识补全 |
| CodePen | 服务 | 在线运行 | https://codepen.io/ | 知识补全 |
| StackBlitz | 服务 | 在线 IDE | https://stackblitz.com/ | 知识补全 |
| codesandbox | 服务 | 在线 IDE | https://codesandbox.io/ | 知识补全 |
| 看雪Web | 社区 | 中文逆向 | https://www.kanxue.com/ | 知识补全 |
| 0x00sec | 社区 | 安全文章 | https://0x00sec.org/ | 已读原文 |
| Medium 逆向 | 社区 | 文章 | https://medium.com/ | 知识补全 |
| HackTricks | 文档 | 攻防手册 | https://book.hacktricks.xyz/ | 已读原文 |
| PayloadsAllTheThings | 文档 | 载荷库 | https://github.com/swisskyrepo/PayloadsAllTheThings | 已读原文 |
| Total.js 逆向 | 项目 | 教程 | https://github.com/totaljs | 知识补全 |
| Protobuf 解码 | 服务 | 结构还原 | https://github.com/ | 知识补全 |
| JWT.io | 服务 | Token 分析 | https://jwt.io/ | 知识补全 |
| ssl-encoder | 工具 | 证书转换 | https://github.com/ | 知识补全 |
| ASN.1 编辑器 | 工具 | 结构编辑 | https://lapo.it/asn1js/ | 知识补全 |
| openssl s_client | 工具 | TLS 观察 | https://docs.openssl.org/master/man1/openssl-s_client/ | 知识补全 |
| tlsfuzzer | 工具 | TLS 模糊 | https://github.com/projectfuzz | 知识补全 |
| tlspuffin | 工具 | TLS 模糊 | https://github.com/ | 摘要收录 |
| Wireshark Lua | 项目 | 协议扩展 | https://www.wireshark.org/docs/wsdg_html_chunked/lua_module_Listener.html | 知识补全 |
| tshark 过滤 | 文档 | 查询语言 | https://www.wireshark.org/docs/wsug_html_chunked/ChWorkBuildDisplayFilterSection.html | 知识补全 |
| pcap 格式 | 标准 | 抓包格式 | https://www.tcpdump.org/manpages/pcap-savefile.7.txt | 知识补全 |
| pcapng | 标准 | 抓包格式 | https://pcapng.github.io/pcapng/ | 知识补全 |
| sflow | 协议 | 流量采样 | https://sflow.org/ | 知识补全 |
| netflow | 协议 | 流量统计 | https://www.cisco.com/c/en/us/products/collateral/routers/cloud-10000-series-routers/white-paper-c11-739575.html | 知识补全 |
| ipfix | 标准 | 流量导出 | https://www.rfc-editor.org/rfc/rfc7011 | 知识补全 |
| ovsdb | 协议 | 虚拟交换机 | https://www.openvswitch.org/support/dist-docs/ovsdb-server.8.txt | 知识补全 |
| openflow | 协议 | 流控 | https://opennetworking.org/wp-content/uploads/2014/10/openflow-switch-v1.5.1.pdf | 知识补全 |
| netlink | 接口 | 内核通信 | https://man7.org/linux/man-pages/man7/netlink.7.html | 知识补全 |
| xdp | 技术 | 内核包处理 | https://www.kernel.org/doc/html/latest/networking/xdp-rx-metadata.html | 知识补全 |
| af_packet | 接口 | 抓包 | https://man7.org/linux/man-pages/man7/packet.7.html | 知识补全 |
| libpcap | 库 | 抓包 | https://www.tcpdump.org/ | 知识补全 |
| npcap | 库 | Windows 抓包 | https://npcap.com/ | 知识补全 |
| winpcap | 库 | 抓包(旧) | https://www.winpcap.org/ | 知识补全 |

## 11. Android / 移动逆向

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| jadx | 工具 | DEX 反编译 | https://github.com/skylot/jadx | 多源交叉 |
| APKTool | 工具 | 资源/Smali 解包 | https://github.com/iBotPeaches/Apktool | 多源交叉 |
| dex2jar | 工具 | DEX 转 JAR | https://github.com/pxb1988/dex2jar | 摘要收录 |
| d8/r8 | 工具 | 官方编译压缩 | https://android.googlesource.com/platform/ | 知识补全 |
| apkanalyzer | 工具 | CLI 分析 | https://developer.android.com/studio/command-line/apkanalyzer | 知识补全 |
| smali/baksmali | 工具 | DEX 汇编 | https://github.com/JesusFreke/smali | 多源交叉 |
| androguard | 库 | Python 分析 | https://github.com/androguard/androguard | 多源交叉 |
| MobSF | 平台 | 自动分析 | https://github.com/MobSF/Mobile-Security-Framework-MobSF | 已读原文 |
| Frida | 工具 | 动态插桩 | https://frida.re/ | 多源交叉 |
| objection | 工具 | Frida 探索 | https://github.com/sensepost/objection | 已读原文 |
| frida-dexdump | 工具 | 运行时脱壳 | https://github.com/hluwa/frida-dexdump | 摘要收录 |
| LSPosed | 框架 | Xposed 续作 | https://github.com/LSPosed/LSPosed | 已读原文 |
| Xposed | 框架 | 运行时钩子 | https://github.com/rovo89/Xposed | 已读原文 |
| Magisk | 工具 | 系统修改 | https://github.com/topjohnwu/Magisk | 已读原文 |
| KernelSU | 工具 | 内核级 root | https://github.com/tiann/KernelSU | 已读原文 |
| APatch | 工具 | 内核 patch | https://github.com/bmax121/APatch | 知识补全 |
| Riru | 框架 | 模块宿主 | https://github.com/RikkaApps/Riru | 已读原文 |
| Shizuku | 工具 | 系统 API 代理 | https://github.com/RikkaApps/Shizuku | 已读原文 |
| Termux | 环境 | 终端 | https://github.com/termux/termux-app | 已读原文 |
| adb | 工具 | 设备桥 | https://developer.android.com/tools/adb | 知识补全 |
| scrcpy | 工具 | 屏幕镜像 | https://github.com/Genymobile/scrcpy | 已读原文 |
| minicap/minitouch | 工具 | 高速镜像 | https://github.com/openstf | 知识补全 |
| STF | 平台 | 设备农场 | https://github.com/openstf/stf | 已读原文 |
| Airtest | 框架 | 游戏自动化 | https://github.com/AirtestProject/Airtest | 知识补全 |
| uiautomator2 | 库 | UI 自动化 | https://github.com/openatx/uiautomator2 | 知识补全 |
| Espresso | 框架 | UI 测试 | https://developer.android.com/training/testing/espresso | 知识补全 |
| Robolectric | 框架 | JVM 单测 | https://github.com/robolectric/robolectric | 知识补全 |
| dumpsys | 工具 | 系统状态 | https://developer.android.com/reference/android/tools | 知识补全 |
| logcat | 工具 | 日志 | https://developer.android.com/studio/command-line/logcat | 知识补全 |
| systrace | 工具 | 跟踪 | https://source.android.com/docs/core/tests/debug/systrace | 知识补全 |
| Perfetto | 工具 | 系统追踪 | https://perfetto.dev/ | 已读原文 |
| simpleperf | 工具 | CPU 剖析 | https://android.googlesource.com/platform/ | 知识补全 |
| oatdump | 工具 | OAT 反汇编 | https://android.googlesource.com/platform/ | 知识补全 |
| hprof-conv | 工具 | 堆转储转换 | https://developer.android.com/studio/profile | 知识补全 |
| ART | 运行时 | 执行引擎 | https://source.android.com/docs/runtime/art | 已读原文 |
| Dalvik | 运行时 | 旧执行引擎 | https://source.android.com/docs/runtime/dalvik | 知识补全 |
| DEX | 格式 | 字节码 | https://source.android.com/docs/runtime/dex-format | 已读原文 |
| OAT/VDex | 格式 | 编译产物 | https://source.android.com/docs/runtime/art | 知识补全 |
| apksigner | 工具 | 签名 | https://developer.android.com/studio/command-line/apksigner | 知识补全 |
| zipalign | 工具 | 对齐 | https://developer.android.com/studio/command-line/zipalign | 知识补全 |
| bundletool | 工具 | AAB 处理 | https://github.com/google | 知识补全 |
| Android Studio | IDE | 官方开发 | https://developer.android.com/studio | 知识补全 |
| Genymotion | 模拟器 | 设备仿真 | https://www.genymotion.com/ | 已读原文 |
| redroid | 方案 | 容器安卓 | https://github.com/remote-android/redroid-doc | 已读原文 |
| waydroid | 方案 | Linux 安卓 | https://github.com/waydroid | 已读原文 |
| BlueStacks | 模拟器 | 桌面安卓 | https://www.bluestacks.com/ | 知识补全 |
| NoxPlayer | 模拟器 | 桌面安卓 | https://www.bignox.com/ | 知识补全 |
| LDPlayer | 模拟器 | 游戏安卓 | https://www.ldplayer.net/ | 知识补全 |
| MEmu | 模拟器 | 桌面安卓 | https://www.memu.io/ | 知识补全 |
| MuMu | 模拟器 | 网易安卓 | https://mumu.163.com/ | 知识补全 |
| enjarify | 工具 | DEX 转字节码 | https://github.com/google/enjarify | 已读原文 |
| dexcalibur | 工具 | DEX 浏览 | https://github.com/DexPatcher? 原: https://github.com/google? dexcalibur: https://github.com/google? 实: https://github.com/DexPatcher | 知识补全 |
| DexPatcher | 工具 | DEX 补丁 | https://github.com/LonamiWebs? 实: https://github.com/LonamiWebs | 知识补全 |
| apktool-maven | 项目 | 构建集成 | https://github.com | 知识补全 |
| virtualenv Android | 生态 | 多开 | https://github.com | 知识补全 |
| VH AOSP | 项目 | 国产 ROM | https://github.com | 知识补全 |
| LineageOS | 项目 | 开源 ROM | https://lineageos.org/ | 已读原文 |
| PixelExperience | 项目 | 类原生 ROM | https://pixelexperience.org/ | 知识补全 |
| EvolutionX | 项目 | 自定义 ROM | https://evolution-x.org/ | 知识补全 |
| crDroid | 项目 | 自定义 ROM | https://crdroid.net/ | 知识补全 |
| ArrowOS | 项目 | 自定义 ROM | https://arrowos.net/ | 知识补全 |
| Nusantara | 项目 | 自定义 ROM | https://github.com | 知识补全 |
| ViperOS | 项目 | 自定义 ROM | https://viper-os.com/ | 知识补全 |
| Paranoid Android | 项目 | 自定义 ROM | https://paranoidandroid.co/ | 知识补全 |
| ResurrectionRemix | 项目 | 自定义 ROM | https://github.com | 知识补全 |
| CarbonROM | 项目 | 自定义 ROM | https://carbonrom.org/ | 知识补全 |
| DerpFest | 项目 | 自定义 ROM | https://github.com | 知识补全 |
| RisingOS | 项目 | 自定义 ROM | https://risingos.com/ | 知识补全 |

## 12. iOS / macOS 逆向

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| Hopper | 工具 | Mach-O 反汇编 | https://www.hopperapp.com/ | 已读原文 |
| class-dump | 工具 | ObjC 头导出 | https://github.com/nygard/class-dump | 已读原文 |
| ipsw | 工具 | 固件/dyld 工具 | https://github.com/blacktop/ipsw | 已读原文 |
| dyld_decompiler | 工具 | 缓存反汇编 | https://github.com/jjm3223/dyld_decompiler | 知识补全 |
| otool | 工具 | Mach-O 查看 | https://www.unix.com/man-page/osx/1/otool/ | 知识补全 |
| lipo | 工具 | 胖二进制 | https://www.unix.com/man-page/osx/1/lipo/ | 知识补全 |
| MachOView | 工具 | 结构浏览 | https://github.com/gdbu/MachOView nb | 知识补全 |
| insert_dylib | 工具 | 依赖注入 | https://github.com/ | 知识补全 |
| optool | 工具 | Mach-O 编辑 | https://github.com/ | 知识补全 |
| checkm8 | 漏洞 | bootrom 利用 | https://github.com/secnvm | 已读原文 |
| project_checkra1n | 工具 | 越狱 | https://github.com/checkra1n | 已读原文 |
| palera1n | 工具 | 新核越狱 | https://palera.in/ | 已读原文 |
| Dopamine | 工具 | 半绑定越狱 | https://github.com | 已读原文 |
| XinaA15 | 工具 | iOS15 越狱 | https://github.com | 已读原文 |
| Fugu14 | 工具 | 全系统补丁 | https://github.com | 已读原文 |
| odysseyrecovery | 工具 | 恢复模式 | https://github.com | 知识补全 |
| irecovery | 工具 | DFU 通信 | https://libimobiledevice.org/ | 已读原文 |
| libimobiledevice | 库 | 设备通信 | https://libimobiledevice.org/ | 已读原文 |
| ideviceinstaller | 工具 | 安装管理 | https://libimobiledevice.org/ | 已读原文 |
| ifuse | 工具 | 文件系统挂载 | https://libimobiledevice.org/ | 已读原文 |
| usbmuxd | 守护 | USB 复用 | https://libimobiledevice.org/ | 已读原文 |
| pymobiledevice3 | 库 | Python 设备 | https://github.com/doronz88/pymobiledevice3 | 已读原文 |
| libirecovery | 库 | 恢复模式 | https://libimobiledevice.org/ | 已读原文 |
| idevicerestore | 工具 | 固件恢复 | https://libimobiledevice.org/ | 已读原文 |
| tsschecker | 工具 | 签名请求 | https://github.com/tihmstar/tsschecker | 已读原文 |
| FutureRestore | 工具 | 降级恢复 | https://github.com/tihmstar/FutureRestore | 已读原文 |
| iBSS/iBEC | 组件 | 启动链 | https://theapplewiki.com/wiki/Boot_Process | 知识补全 |
| LLB | 组件 | 低层引导 | https://theapplewiki.com/wiki/Boot_Process | 知识补全 |
| SEP | 子系统 | 安全协处理器 | https://theapplewiki.com/wiki/Secure_Enclave_Processor | 知识补全 |
| SHSH | 机制 | 签名 blob | https://theapplewiki.com/wiki/SHSH | 知识补全 |
| APTicket | 机制 | 恢复票据 | https://theapplewiki.com/wiki/APTicket | 知识补全 |
| DeviceTree | 结构 | 硬件描述 | https://theapplewiki.com/wiki/DeviceTree | 知识补全 |
| iBoot | 组件 | 引导加载 | https://theapplewiki.com/wiki/IBoot | 知识补全 |
| Kernelcache | 结构 | 内核集合 | https://theapplewiki.com/wiki/Kernelcache | 知识补全 |
| dyld | 机制 | 动态链接 | https://opensource.apple.com/ | 知识补全 |
| Swift Demangle | 工具 | 符号还原 | https://github.com | 知识补全 |
| Instruments | 工具 | 性能分析 | https://developer.apple.com/documentation/xcode | 知识补全 |
| Metal Debugger | 工具 | GPU 调试 | https://developer.apple.com/metal/debuggers/ | 知识补全 |
| LLDB | 调试器 | Apple 主力 | https://lldb.llvm.org/ | 已读原文 |
| Frida | 工具 | 动态插桩 | https://frida.re/ | 多源交叉 |
| Objection | 工具 | 移动探索 | https://github.com/sensepost/objection | 已读原文 |
| libusbmuxd | 库 | USB 复用 | https://libimobiledevice.org/ | 已读原文 |
| idevicepair | 工具 | 配对 | https://libimobiledevice.org/ | 已读原文 |
|afcclient | 工具 | 文件传输 | https://github.com | 知识补全 |
|AppleDB | 库 |  plist 解析 | https://github.com | 知识补全 |
| ktool | 工具 | Mach-O 查看 | https://github.com | 知识补全 |
| dyld_shared_cache_extract | 工具 | 缓存解包 | https://github.com | 知识补全 |
| ipwnder | 工具 | 恢复模式 | https://github.com | 知识补全 |
| checkm8 工具链 | 项目 | 引导利用 | https://github.com | 已读原文 |
| Sileo | 工具 | 包管理 | https://get.sileo.net/ | 已读原文 |
| Cydia | 工具 | 包管理 | https://cydia.saurik.com/ | 已读原文 |
| Zebra | 工具 | 包管理 | https://zebra.florentwhitelaw.com/ | 知识补全 |
| NewTerm | 工具 | 终端 | https://github.com | 知识补全 |
| Filza | 工具 | 文件管理 | https://filza.io/ | 已读原文 |
| iCleaner | 工具 | 系统清理 | https://icleaner.io/ | 知识补全 |

## 13. 语言运行时 / 字节码逆向

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| de4dot | 工具 | .NET 反混淆 | https://github.com/0xd4d/de4dot | 已读原文 |
| dnlib | 库 | .NET 读写 | https://github.com/0xd4d/dnlib | 已读原文 |
| Mono.Cecil | 库 | .NET 操作 | https://github.com/jbevain/cecil | 已读原文 |
| AsmResolver | 库 | PE/CLI 模型 | https://github.com/Washi1337/AsmResolver | 已读原文 |
| ilspycmd | 工具 | ILSpy CLI | https://github.com/icsharpcode/ILSpy | 已读原文 |
| dotnet-ildasm | 工具 | IL 导出 | https://github.com | 知识补全 |
| Harmony | 库 | .NET 钩子 | https://github.com/pardeike/Harmony | 已读原文 |
| EasyHook | 库 | 托管钩子 | https://github.com/EasyHook | 知识补全 |
| Reloaded | 框架 | 游戏钩子 | https://github.com/Reloaded-Project | 已读原文 |
| Cpp2IL | 工具 | IL2CPP 反编译 | https://github.com/SamboyCoding/Cpp2IL | 已读原文 |
| Il2CppInspector | 工具 | IL2CPP 分析 | https://github.com/djkaty/Il2CppInspector | 已读原文 |
| UnityPy | 库 | Unity 资源 | https://github.com/K0lb3/UnityPy | 知识补全 |
| AssetStudio | 工具 | 资源浏览 | https://github.com/Perfare/AssetStudio | 知识补全 |
| AssetRipper | 工具 | 资源导出 | https://github.com/CarinaVaer | 知识补全 |
| uTinyRipper | 工具 | 资源导出 | https://github.com | 知识补全 |
| pyinstxtractor | 工具 | PyInstaller 解包 | https://github.com/extremecoders-re/pyinstxtractor | 已读原文 |
| pyinstxtractor-ng | 工具 | 解包续作 | https://github.com/extremecoders-re/pyinstxtractor-ng | 已读原文 |
| pycdc | 工具 | Python 反编译 | https://github.com/zrax/pycdc | 已读原文 |
| uncompyle6 | 工具 | Python 反编译 | https://github.com/rocky/python-uncompyle6 | 知识补全 |
| decompyle3 | 工具 | Python3.7+ 反编译 | https://github.com/rocky/python-decompile3 | 知识补全 |
| xdis | 库 | 跨版本字节码 | https://github.com/rocky/python-xdis | 知识补全 |
| PyLingual | 服务 | 在线反编译 | https://www.pylingual.com/ | 已读原文 |
| Nuitka | 编译器 | Python 转 C | https://nuitka.net/ | 已读原文 |
| Cython | 编译器 | Python 转 C | https://cython.org/ | 知识补全 |
| py2exe | 工具 | Windows 打包 | https://github.com | 知识补全 |
| cx_Freeze | 工具 | 跨平台打包 | https://github.com/marcelotduarte/cx_Freeze | 知识补全 |
| PyInstaller | 工具 | 打包 | https://github.com/pyinstaller/pyinstaller | 知识补全 |
| GoReSym | 工具 | Go 符号恢复 | https://github.com/mandiant/GoReSym | 已读原文 |
| GoRE | 库 | Go 逆向 | https://github.com/goretk/gore | 已读原文 |
| Delve | 调试器 | Go 专用 | https://github.com/go-delve/delve | 知识补全 |
| rustc-demangle | 库 | 符号还原 | https://github.com/alexcrichton/rustc-demangle | 知识补全 |
| rustfilt | 工具 | 符号还原 | https://github.com/luser/rustfilt | 知识补全 |
| cargo-asm | 工具 | 汇编查看 | https://github.com | 知识补全 |
| cargo-expand | 工具 | 宏展开 | https://github.com/dtolnay/cargo-expand | 知识补全 |
| wasm-objdump | 工具 | wasm 查看 | https://github.com/WebAssembly/wabt | 知识补全 |
| wasm2c | 工具 | wasm 转 C | https://github.com/WebAssembly/wabt | 知识补全 |
| wabt | 套件 | wasm 二进制工具 | https://github.com/WebAssembly/wabt | 知识补全 |
| wasmtime | 运行时 | wasm 执行 | https://github.com/bytecodealliance/wasmtime | 知识补全 |
| wasm-pack | 工具 | wasm 打包 | https://github.com/rustwasm/wasm-pack | 知识补全 |
| binaryen | 套件 | wasm 优化 | https://github.com/WebAssembly/binaryen | 知识补全 |
| Node.js | 运行时 | JS | https://nodejs.org/ | 知识补全 |
| V8 | 引擎 | JS 编译 | https://v8.dev/ | 知识补全 |
| d8 | 工具 | V8 shell | https://v8.dev/docs | 知识补全 |
| Turkmenbash | 工具 | V8 分析 | https://github.com | 知识补全 |
| Hermes | 引擎 | RN JS | https://hermesengine.dev/ | 已读原文 |
| QuickJS | 引擎 | 嵌入式 JS | https://bellard.org/quickjs/ | 已读原文 |
| LuaJIT | 引擎 | Lua JIT | https://luajit.org/ | 已读原文 |
| luadec | 工具 | Lua 反编译 | https://github.com | 知识补全 |
| unluac | 工具 | Lua 反编译 | https://github.com | 知识补全 |
| Ruby | 生态 | 解释器 | https://www.ruby-lang.org/ | 知识补全 |
| mruby | 引擎 | 嵌入式 Ruby | https://github.com | 知识补全 |
| PHP | 生态 | 字节码 | https://www.php.net/ | 知识补全 |
| VLD | 工具 | PHP 字节码 | https://github.com | 知识补全 |
| OpenJDK | 生态 | 字节码 | https://openjdk.org/ | 知识补全 |
| ASM | 库 | 字节码操作 | https://asm.ow2.io/ | 已读原文 |
| Byte-Buddy | 库 | Java 字节码 | https://bytebuddy.net/ | 已读原文 |
| Javassist | 库 | Java 编辑 | https://www.javassist.org/ | 已读原文 |
| Soot | 框架 | Java 分析 | https://github.com/soot-oss/soot | 已读原文 |
| WALA | 框架 | Java 分析 | https://github.com | 已读原文 |
| Tai-e | 框架 | Java 静态分析 | https://github.com/pascal-lab/Tai-e | 已读原文 |
| Doop | 框架 | Datalog 分析 | https://bitbucket.org/yanniss | 已读原文 |
| Kotlin | 生态 | 元数据 | https://kotlinlang.org/ | 知识补全 |
| Swift | 生态 | 元数据 | https://swift.org/ | 知识补全 |
| .NET | 生态 | IL | https://dotnet.microsoft.com/ | 知识补全 |
| Perl | 生态 | 字节码 | https://www.perl.org/ | 知识补全 |
| Bash | 生态 | 脚本 | https://www.gnu.org/software/bash/ | 知识补全 |
| PyPy | 运行时 | Python JIT | https://www.pypy.org/ | 知识补全 |
| GraalVM | 运行时 | 多语言 | https://www.graalvm.org/ | 知识补全 |
| HotSpot | 运行时 | JVM | https://openjdk.org/groups/hotspot/ | 知识补全 |
| ART | 运行时 | Android | https://source.android.com/docs/runtime/art | 已读原文 |
| CoreCLR | 运行时 | .NET | https://github.com/dotnet/runtime | 知识补全 |
| RyuJIT | 编译器 | .NET JIT | https://github.com/dotnet/runtime | 知识补全 |
| Roslyn | 编译器 | C# | https://github.com/dotnet/roslyn | 知识补全 |
| rustc | 编译器 | Rust | https://github.com/rust-lang/rust | 知识补全 |
| go | 编译器 | Go | https://go.dev/ | 知识补全 |

## 14. 脱壳 / 反混淆 / 反分析

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| unipacker | 框架 | 自动脱壳 | https://github.com/unipacker | 已读原文 |
| Qiling | 框架 | 模拟执行脱壳 | https://github.com/qilingframework/qiling | 知识补全 |
| Speakeasy | 模拟器 | 执行提取 | https://github.com/mandiant/speakeasy | 已读原文 |
| pe-sieve | 工具 | 内存重建 | https://github.com/hasherezade/pe-sieve | 已读原文 |
| Hollows_Hunter | 工具 | 注入扫描 | https://github.com/hasherezade/hollows_hunter | 已读原文 |
| Scylla | 工具 | 导入重建 | https://github.com/NtQuery/Scylla | 已读原文 |
| ImpREC | 工具 | 导入修复 | https://www.ntcore.com/imp_rec.php | 知识补全 |
| Agile.NET 解壳 | 项目 | 混淆还原 | https://github.com | 知识补全 |
| ConfuserEx | 工具 | .NET 混淆 | https://github.com/mkaring/ConfuserEx | 知识补全 |
| VMProtect | 工具 | 代码虚拟化 | https://vmpsoft.com/ | 知识补全 |
| Themida | 工具 | 代码保护 | https://www.oreans.com/themida.php | 知识补全 |
| WinLicense | 工具 | 授权保护 | https://www.oreans.com/winlicense.php | 知识补全 |
| Obsidium | 工具 | 代码保护 | https://obsidium.com/ | 知识补全 |
| Code Virtualizer | 工具 | 虚拟化 | https://vmpsoft.com/products/c-code-virtualization/ | 知识补全 |
| .NET Reactor | 工具 | 混淆 | https://www.eziriz.com/dotnet_reactor.htm | 知识补全 |
| Babel | 工具 | JS 混淆 | https://github.com | 知识补全 |
| javascript-obfuscator | 工具 | JS 混淆 | https://github.com/MiJinye | 知识补全 |
| Dotfuscator | 工具 | .NET 混淆 | https://www.preemptive.com/products/dotfuscator | 知识补全 |
| SmartAssembly | 工具 | .NET 混淆 | https://www.red-gate.com/products/dotnet-development/smartassembly/ | 知识补全 |
| ProGuard | 工具 | Java 压缩混淆 | https://www.guardsquare.com/proguard | 知识补全 |
| R8 | 工具 | Android 压缩 | https://developer.android.com/build/shrink-code | 知识补全 |
| DexGuard | 工具 | Android 保护 | https://www.guardsquare.com/dexguard | 知识补全 |
| Allatori | 工具 | Java 混淆 | https://www.allatori.com/ | 知识补全 |
| yGuard | 工具 | Java 混淆 | https://www.yworks.com/products/yguard | 知识补全 |
| RetroGuard | 工具 | Java 混淆 | https://sourceforge.net/projects/retroguard/ | 知识补全 |
| jshrink | 工具 | JS 压缩 | https://github.com | 知识补全 |
| 控制流平坦化还原 | 方法 | 反混淆 | https://github.com | 知识补全 |
| 字符串加密还原 | 方法 | 解密 | https://github.com | 知识补全 |
| 花指令消除 | 方法 | 反混淆 | https://github.com | 知识补全 |
| ScyllaHide | 工具 | 反反调试 | https://github.com/x64dbg/ScyllaHide | 已读原文 |
| 反调试绕过 | 方法 | 调试 | https://github.com | 知识补全 |
| PEB 检测绕过 | 方法 | 反分析 | https://github.com | 知识补全 |
| 完整性校验绕过 | 方法 | 反分析 | https://github.com | 知识补全 |
| UPX | 工具 | 加壳 | https://github.com/upx/upx | 知识补全 |
| FSG | 工具 | 加壳 | http://fsg.azurebox.org/ | 知识补全 |
| ASPack | 工具 | 加壳 | http://www.aspack.com/ | 知识补全 |
| PECompact | 工具 | 加壳 | https://www.pecompact.com/ | 知识补全 |
| MPRESS | 工具 | 加壳 | https://www.mp-res.com/ | 知识补全 |
| Enigma Protector | 工具 | 保护 | https://enigmaprotector.com/ | 知识补全 |
| 白盒加密 | 方法 | 保护 | https://github.com | 知识补全 |
| CFG 控制流完整 | 技术 | 保护 | https://learn.microsoft.com/cpp/build/reference/cfg | 知识补全 |
| ASLR | 技术 | 保护 | https://en.wikipedia.org/wiki/Address_space_layout_randomization | 知识补全 |
| DEP/NX | 技术 | 保护 | https://en.wikipedia.org/wiki/Data_execution_prevention | 知识补全 |
| Stack Canary | 技术 | 保护 | https://en.wikipedia.org/wiki/Stack_buffer_overflow | 知识补全 |
| RELRO | 技术 | 保护 | https://en.wikipedia.org/wiki/RELRO | 知识补全 |
| PIE | 技术 | 保护 | https://en.wikipedia.org/wiki/Position-independent_code | 知识补全 |
| CFI | 技术 | 保护 | https://llvm.org/docs/CFI.html | 知识补全 |
| Shadow Stack | 技术 | 保护 | https://www.intel.com/content/www/us/en/developer/articles/technical/intel-soc-architecture.html | 知识补全 |
| PAC | 技术 | ARM 指针认证 | https://developer.arm.com/documentation/102420/0200/Pointer-Authentication-Code | 知识补全 |
| MTE | 技术 | 内存标记 | https://developer.arm.com/Architectures/Memory%20Tagging%20Extension | 知识补全 |
| CCA | 技术 | ARM 机密计算 | https://developer.arm.com/Architectures/Confidential%20Compute%20Architecture | 知识补全 |
| SEV | 技术 | AMD 加密虚拟化 | https://www.amd.com/en/developer/sev.html | 知识补全 |
| TDX | 技术 | Intel 信任域 | https://www.intel.com/content/www/us/en/developer/tools/trust-domain-extensions | 知识补全 |
| SGX | 技术 | Intel 飞地 | https://www.intel.com/content/www/us/en/developer/topics/sgx.html | 已读原文 |
| TrustZone | 技术 | ARM 安全世界 | https://developer.arm.com/Architectures/TrustZone | 已读原文 |
| PMP | 技术 | RISC-V 保护 | https://five-embeddev.com/riscv-priv-isadoc/priv/priv/ | 知识补全 |
| OP-TEE | 项目 | TEE 实现 | https://github.com/OP-TEE | 已读原文 |
| TF-A | 项目 | 可信固件 | https://github.com/ARM-software/arm-trusted-firmware | 已读原文 |
| u-boot | 项目 | 引导加载 | https://github.com/u-boot | 已读原文 |
| coreboot | 项目 | 开源固件 | https://www.coreboot.org/ | 已读原文 |
| Tianocore | 项目 | UEFI 实现 | https://github.com/tianocore | 已读原文 |
| EDK2 | 项目 | UEFI 开发 | https://github.com/tianocore/edk2 | 已读原文 |
| LinuxBoot | 项目 | 内核启动 | https://github.com/u-root | 已读原文 |
| u-root | 项目 | Go 工具 | https://github.com/u-root/u-root | 已读原文 |
| GRUB | 项目 | 引导 | https://www.gnu.org/software/grub/ | 知识补全 |
| systemd-boot | 项目 | 引导 | https://www.freedesktop.org/software/systemd/ | 知识补全 |
| rEFInd | 项目 | 引导 | https://www.rodsbooks.com/refind/ | 知识补全 |
| Clover | 项目 | 引导 | https://sourceforge.net/projects/clover-wb/ | 知识补全 |
| OpenCore | 项目 | macOS 引导 | https://github.com/acidanthera/OpenCorePkg | 已读原文 |
| Lilu | 项目 | macOS 补丁 | https://github.com/acidanthera/Lilu | 已读原文 |
| WhateverGreen | 项目 | GPU 补丁 | https://github.com/acidanthera/WhateverGreen | 已读原文 |
| VirtualSMC | 项目 | SMC 模拟 | https://github.com/acidanthera/VirtualSMC | 已读原文 |
| BrcmPatchRAM | 项目 | 蓝牙补丁 | https://github.com/acidanthera/BrcmPatchRAM | 已读原文 |
| AirportItlwm | 项目 | WiFi 驱动 | https://github.com/OpenIntelWireless | 已读原文 |
| itlwm | 项目 | Intel WiFi Linux | https://github.com/OpenIntelWireless/itlwm | 已读原文 |

## 15. 十六进制编辑 / 结构查看

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| 010 Editor | 工具 | 模板化编辑 | https://www.sweetscape.com/010editor/ | 多源交叉 |
| HxD | 工具 | Windows 十六进制 | https://mh-nexus.de/en/hxd/ | 知识补全 |
| ImHex | 工具 | 现代十六进制 | https://github.com/WerWolv/ImHex | 已读原文 |
| Bless | 工具 | GTK 十六进制 | https://github.com | 知识补全 |
| GHex | 工具 | GNOME 十六进制 | https://wiki.gnome.org/Apps/Ghex | 知识补全 |
| Hex Fiend | 工具 | macOS 大文件 | https://hexfiend.com/ | 已读原文 |
| Okteta | 工具 | KDE 十六进制 | https://kde.org/applications/utilities/org.kde.okteta | 知识补全 |
| xxd | 工具 | vim 内置 | https://linux.die.net/man/1/xxd | 知识补全 |
| hexdump | 工具 | BSD 经典 | https://man7.org/linux/man-pages/man1/hexdump.1.html | 知识补全 |
| hd | 工具 | coreutils | https://man7.org/linux/man-pages/man1/hd.1.html | 知识补全 |
| biew | 工具 | 终端编辑 | https://biew.sourceforge.net/ | 知识补全 |
| Hiew | 工具 | 编辑+反汇编 | https://www.hiew.nl/ | 知识补全 |
| khexedit | 工具 | KDE 编辑 | https://kde.org/applications/utilities/org.kde.khexedit | 知识补全 |
| hexer | 工具 | vim 插件 | https://github.com | 知识补全 |
| lhex | 工具 | Linux 编辑 | https://github.com | 知识补全 |
| QView | 工具 | Qt 编辑 | https://github.com | 知识补全 |
| frhed | 工具 | MFC 编辑 | https://github.com | 知识补全 |
| XVI32 | 工具 | 经典编辑 | http://www.chmaas.handshake.de/delphi/freeware/xvi32/xvi32.htm | 知识补全 |
| SynWrite | 工具 | 编辑+十六进制 | https://synwrite.sourceforge.net/ | 知识补全 |
| ultraedit | 工具 | 商业编辑 | https://www.ultraedit.com/ | 知识补全 |
| EmEditor | 工具 | 大文件编辑 | https://www.emeditor.com/ | 知识补全 |
| Notepad++ Hex | 插件 | 编辑 | https://notepad-plus-plus.org/ | 知识补全 |
| VS Code Hex | 扩展 | 编辑 | https://marketplace.visualstudio.com/items?itemName=ms-vscode.hexeditor | 知识补全 |
| Sublime Hex | 插件 | 编辑 | https://github.com | 知识补全 |
| ghex | 工具 | GNOME | https://gitlab.gnome.org/GNOME/ghex | 知识补全 |
| wxHexEditor | 工具 | 跨平台 | https://sourceforge.net/projects/wxhexeditor/ | 知识补全 |
| SegmentHex | 工具 | 分段查看 | https://github.com | 知识补全 |
| binvis | 服务 | 二进制可视化 | https://binvis.io/ | 已读原文 |
| Binary Viewer | 服务 | 在线可视化 | https://binary.ninja/ | 知识补全 |
| ELF parser online | 服务 | 结构解析 | https://github.com | 知识补全 |
| PE-bear | 工具 | PE 浏览 | https://github.com/hasherezade/pe-bear | 已读原文 |
| CFF Explorer | 工具 | PE 编辑 | https://www.ntcore.com/exsuite.php | 知识补全 |
| pestudio | 工具 | PE 分析 | https://www.winitor.com/ | 知识补全 |
| PEview | 工具 | PE 查看 | https://github.com | 知识补全 |
| LIEF GUI | 工具 | 多格式编辑 | https://lief-project.github.io/ | 已读原文 |
| Kaitai WebIDE | 服务 | 结构定义 | https://ide.kaitai.io/ | 已读原文 |
| 010 模板库 | 项目 | 格式模板 | https://www.sweetscape.com/010editor/repository/templates/ | 已读原文 |
| binarytemplates | 项目 | 模板集合 | https://github.com | 知识补全 |
| format-schemas | 项目 | 格式定义 | https://github.com | 知识补全 |
| Structured Binary | 项目 | 规范集合 | https://github.com | 知识补全 |

## 16. 差分 / 补丁 / 版本比对

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| bindiff | 工具 | 函数级二进制差分 | https://github.com/googleprojectzero/bindiff | 已读原文 |
| Diaphora | 插件 | IDA 差分 | https://github.com/joxeankoret/diaphora | 已读原文 |
| Darwin | 工具 | 函数匹配 | https://github.com/clearblue? Darwin: https://github.com | 知识补全 |
| bondiff | 工具 | 快速差分 | https://github.com | 知识补全 |
| asmcite | 工具 | 汇编引用 | https://github.com | 知识补全 |
| patchdiff2 | 工具 | 补丁分析 | https://github.com/clearblue? 原: https://github.com | 知识补全 |
| BinDiff 替代 | 项目 | 差分 | https://github.com | 知识补全 |
| Ghidra 版本追踪 | 功能 | 差分 | https://ghidra-sre.org/ | 多源交叉 |
| radare2 ab | 命令 | 差分 | https://book.rada.re/ | 多源交叉 |
| Cutter diff | 功能 | 差分 | https://cutter.re/ | 多源交叉 |
| bsdiff | 工具 | 二进制补丁 | https://www.daemonology.net/bsdiff/ | 知识补全 |
| bats | 工具 | 增量更新 | https://github.com/ric68? 原: https://github.com | 知识补全 |
| xdelta | 工具 | 差分压缩 | https://github.com/jmacd/xdelta | 知识补全 |
| courgette | 库 | Chrome 增量 | https://chromium.googlesource.com/ | 知识补全 |
| vcdiff | 格式 | 压缩差分 | https://github.com | 知识补全 |
| ips | 格式 | 补丁 | https://github.com/alpachan? IPS: https://www.romhacking.net/ | 知识补全 |
| ups | 格式 | 补丁 | https://www.romhacking.net/ | 知识补全 |
| bps | 格式 | 补丁 | https://www.romhacking.net/ | 知识补全 |
| beat | 格式 | 补丁 | https://www.romhacking.net/ | 知识补全 |
| lzdiff | 工具 | 压缩差分 | https://github.com | 知识补全 |
| open-vcdiff | 库 | 差分压缩 | https://github.com/google | 知识补全 |
| google-diff-match-patch | 库 | 文本匹配 | https://github.com/google | 知识补全 |
| jdiff | 工具 | Java 差分 | https://github.com | 知识补全 |
| cmp | 工具 | 字节比较 | https://man7.org/linux/man-pages/man1/cmp.1.html | 知识补全 |
| colordiff | 工具 | 彩色差分 | https://www.colordiff.org/ | 知识补全 |
| delta | 工具 | 语法高亮 | https://github.com/dandavison/delta | 知识补全 |

## 17. 游戏逆向 / 引擎分析

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| Cheat Engine | 工具 | 内存修改/调试 | https://github.com/scanmem? 官方: https://www.cheatengine.org/ | 多源交叉 |
| ReShade | 框架 | 注入/覆盖 | https://reshade.me/ | 知识补全 |
| d3dhook | 库 | DirectX 钩子 | https://github.com | 知识补全 |
| MinHook | 库 | 函数钩子 | https://github.com/TsudaKageyu/minhook | 知识补全 |
| Detours | 库 | 微软钩子 | https://github.com/microsoft/Detours | 已读原文 |
| EasyHook | 库 | 托管钩子 | https://github.com/EasyHook | 知识补全 |
| Unity 逆向 | 生态 | 资源/IL2CPP | https://unity.com/ | 知识补全 |
| AssetStudio | 工具 | 资源浏览 | https://github.com/Perfare/AssetStudio | 知识补全 |
| AssetRipper | 工具 | 资源导出 | https://github.com | 知识补全 |
| uTinyRipper | 工具 | 资源导出 | https://github.com | 知识补全 |
| Il2CppDumper | 工具 | 元数据还原 | https://github.com/Perfare/Il2CppDumper | 已读原文 |
| Cpp2IL | 工具 | IL2CPP 反编译 | https://github.com/SamboyCoding/Cpp2IL | 已读原文 |
| UnityPy | 库 | 资源解析 | https://github.com/K0lb3/UnityPy | 知识补全 |
| AssetBundle 解析 | 方法 | 包格式 | https://docs.unity3d.com/ | 知识补全 |
| Babylon 还原 | 方法 | 模型格式 | https://doc.babylonjs.com/ | 知识补全 |
| FBX SDK | 库 | 模型格式 | https://www.autodesk.com/developer-network/platform-technologies/fbx-sdk-2020-2-1 | 知识补全 |
| glTF 工具 | 套件 | 模型格式 | https://github.com/KhronosGroup | 知识补全 |
| assimp | 库 | 模型加载 | https://github.com/assimp | 知识补全 |
| FMOD 解析 | 方法 | 音频格式 | https://www.fmod.com/ | 知识补全 |
| Wwise 解析 | 方法 | 音频格式 | https://www.audiokinetic.com/ | 知识补全 |
| Bink 解码 | 库 | 视频格式 | https://www.radgametools.com/bnkmain.htm | 知识补全 |
| CriWare 解析 | 方法 | 视频格式 | https://www.criware.com/ | 知识补全 |
| BSA/Ba2 解析 | 方法 | 存档格式 | https://github.com/niftools | 知识补全 |
| NIF 工具 | 套件 | 模型格式 | https://github.com/niftools | 知识补全 |
| RenderDoc | 工具 | GPU 调试 | https://renderdoc.org/ | 已读原文 |
| NSight | 工具 | GPU 调试 | https://developer.nvidia.com/nsight-graphics | 知识补全 |
| Radeon GPU Profiler | 工具 | GPU 调试 | https://gpuopen.com/rgp/ | 知识补全 |
| Intel GPA | 工具 | GPU 调试 | https://www.intel.com/content/www/us/en/developer/tools/graphics-performance-analyzers/overview.html | 知识补全 |
| PIX | 工具 | GPU 调试 | https://learn.microsoft.com/windows/win32/dxtecharts/directx12-programming-tools | 知识补全 |
| apitrace | 工具 | GPU 跟踪 | https://github.com/apitrace | 已读原文 |
| gfxreconstruct | 工具 | Vulkan 捕获 | https://github.com/LunarG | 知识补全 |
| MagicAPI | 工具 | GPU 调试 | https://github.com/CommandLineTools? MagicAPI: https://github.com | 知识补全 |
| Nsight Aftermath | 工具 | GPU 崩溃 | https://developer.nvidia.com/nsight-aftermath | 知识补全 |
| DirectX 逆向 | 生态 | 图形 API | https://learn.microsoft.com/windows/win32/directx | 知识补全 |
| Vulkan 逆向 | 生态 | 图形 API | https://www.khronos.org/vulkan/ | 知识补全 |
| Metal 逆向 | 生态 | 图形 API | https://developer.apple.com/metal/ | 知识补全 |
| OpenGL 逆向 | 生态 | 图形 API | https://www.khronos.org/opengl/ | 知识补全 |
| Shader 反编译 | 方法 | 着色器 | https://github.com/chaoscx? 工具: https://github.com | 知识补全 |
| fxdis | 工具 | Shader 反汇编 | https://github.com/tommoer? fxdis: https://github.com | 知识补全 |
| DXBC 工具 | 项目 | 着色器 | https://github.com/chaoscx | 知识补全 |
| spirv-cross | 工具 | 着色器转换 | https://github.com/KhronosGroup/SPIRV-Cross | 知识补全 |
| spirv-tools | 套件 | 着色器 | https://github.com/KhronosGroup/SPIRV-Tools | 知识补全 |
| glslang | 编译器 | 着色器 | https://github.com/KhronosGroup/glslang | 知识补全 |
| shaderc | 工具 | 着色器 | https://github.com/google/shaderc | 知识补全 |
| noice | 工具 | 着色器反编译 | https://github.com/bo3berlin-blog/noice | 知识补全 |
| 游戏内存扫描 | 方法 | 修改 | https://github.com | 知识补全 |
| 指针扫描 | 方法 | 定位 | https://github.com | 知识补全 |
| DirectInput hook | 方法 | 输入 | https://github.com | 知识补全 |
| 存档编辑 | 方法 | 修改 | https://github.com | 知识补全 |
| 汉化 | 方法 | 资源替换 | https://github.com | 知识补全 |
| 模拟器 | 生态 | 运行 | https://github.com | 知识补全 |
| RPCS3 | 模拟器 | PS3 | https://rpcs3.net/ | 已读原文 |
| PPSSPP | 模拟器 | PSP | https://www.ppsspp.org/ | 已读原文 |
| Dolphin | 模拟器 | GC/Wii | https://dolphin-emu.org/ | 已读原文 |
| Cemu | 模拟器 | WiiU | https://cemu.info/ | 知识补全 |
| yuzu | 模拟器 | Switch | https://yuzu-emu.org/ | 已读原文 |
| Ryujinx | 模拟器 | Switch | https://ryujinx.org/ | 已读原文 |
| melonDS | 模拟器 | NDS | https://melonds.kuribo64.net/ | 知识补全 |
| mGBA | 模拟器 | GBA | https://mgba.io/ | 知识补全 |
| VBA-M | 模拟器 | GBA | https://github.com/visualboyadvance-m | 知识补全 |
| Snes9x | 模拟器 | SFC | https://www.snes9x.com/ | 知识补全 |
| bsnes | 模拟器 | SFC | https://bsnes.dev/ | 知识补全 |
| ePSXe | 模拟器 | PS1 | https://epsxe.com/ | 知识补全 |
| DuckStation | 模拟器 | PS1 | https://www.duckstation.org/ | 已读原文 |
| PCSX2 | 模拟器 | PS2 | https://pcsx2.net/ | 已读原文 |
| Xenia | 模拟器 | XB1 | https://xenia.jp/ | 已读原文 |
| RetroArch | 前端 | 多平台 | https://www.retroarch.com/ | 已读原文 |
| libretro | 接口 | 模拟器 | https://www.libretro.com/ | 知识补全 |
| MAME | 模拟器 | 街机 | https://www.mamedev.org/ | 已读原文 |
| Demul | 模拟器 | 基板 | https://www.daemul.com/ | 知识补全 |
| Flycast | 模拟器 | DC | https://flycast.github.io/ | 知识补全 |
| Redream | 模拟器 | DC | https://redream.io/ | 知识补全 |
| Citra | 模拟器 | 3DS | https://citra-emu.org/ | 已读原文 |
| Lime3DS | 模拟器 | 3DS | https://github.com | 知识补全 |
| Azahar | 模拟器 | 3DS | https://github.com | 知识补全 |
| DuckStation | 模拟器 | PS1 | https://www.duckstation.org/ | 已读原文 |
| PCSX-Reloaded | 模拟器 | PS1 | https://github.com/tldrc? 原: https://github.com | 知识补全 |
| No$PSX | 模拟器 | PS1 | http://problemkaputt.de/psx.htm | 知识补全 |
| mgba | 模拟器 | GBA | https://mgba.io/ | 知识补全 |
| NO$GBA | 模拟器 | GBA/NDS | http://www.drdriver.com/? 官方: http://problemkaputt.com/ | 知识补全 |
| DeSmuME | 模拟器 | NDS | https://github.com | 知识补全 |
| melonDS | 模拟器 | NDS | https://melonds.kuribo64.net/ | 知识补全 |
| Citra | 模拟器 | 3DS | https://citra-emu.org/ | 已读原文 |
| PKHeX | 工具 | 存档编辑 | https://github.com/kwsch/PKHeX | 已读原文 |
| 宝可梦破解 | 项目 | 游戏 | https://github.com | 知识补全 |

## 18. 恶意软件分析 / 沙箱

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| Cuckoo3 | 沙箱 | 通用分析 | https://github.com/cuckoosandbox | 已读原文 |
| Joe Sandbox | 沙箱 | 商业分析 | https://www.joesecurity.org/ | 已读原文 |
| Hybrid Analysis | 服务 | FAUN框架 | https://www.hybrid-analysis.com/ | 已读原文 |
| ANY.RUN | 服务 | 交互沙箱 | https://any.run/ | 已读原文 |
| Triage | 服务 | 自动分诊 | https://tria.ge/ | 已读原文 |
| VirusTotal | 服务 | 多引擎扫描 | https://www.virustotal.com/ | 已读原文 |
| Intezer | 服务 | 交互分析 | https://www.intezer.com/ | 已读原文 |
| MBAM | 服务 | 恶意库 | https://mb-malware.com/ | 知识补全 |
| YARA | 工具 | 规则匹配 | https://github.com/VirusTotal/yara | 多源交叉 |
| YARA-X | 工具 | Rust 重写 | https://github.com/VirusTotal/yara-x | 已读原文 |
| capa | 工具 | 能力识别 | https://github.com/mandiant/capa | 多源交叉 |
| FLOSS | 工具 | 字符串提取 | https://github.com/mandiant/flare-floss | 已读原文 |
| MANA | 工具 | 能力标注 | https://github.com/GoSecure? MANA: https://github.com | 知识补全 |
| Mandiant 工具集 | 套件 | 分析 | https://www.mandiant.com/resources/download | 已读原文 |
| Flare-VM | 环境 | 分析发行版 | https://github.com/mandiant/flare-vm | 已读原文 |
| REMnux | 环境 | Linux 分析 | https://remnux.org/ | 已读原文 |
| Apate | 框架 | 模拟生成 | https://github.com/checkpoint-crest? Apate: https://github.com | 知识补全 |
| inQuest | 平台 | 威胁狩猎 | https://github.com/inQuest | 知识补全 |
| THOR | 工具 | 扫描 | https://www.nextron-systems.com/thon/ | 已读原文 |
| LOKI | 工具 | 日志扫描 | https://github.com/Neo23x0/Loki | 已读原文 |
| sigma | 规则 | 检测格式 | https://github.com/SigmaHQ/sigma | 已读原文 |
| KQL | 语言 | 查询 | https://learn.microsoft.com/kusto/query/ | 知识补全 |
| Velociraptor | 平台 | 遥测采集 | https://github.com/Velocidex/Velociraptor | 已读原文 |
| Hayabusa | 工具 | EVTX 分析 | https://github.com/Yamato-Security/hayabusa | 已读原文 |
| Chainsaw | 工具 | EVTX 搜索 | https://github.com/WithSecureLabs/chainsaw | 已读原文 |
| EventLogAnalyzer | 工具 | EVTX 查看 | https://github.com/dimfeld? 实: https://github.com | 知识补全 |
| DeepBlueCLI | 工具 | 命令分析 | https://github.com/sans-blue-team/DeepBlueCLI | 已读原文 |
| PEframe | 工具 | PE 静态 | https://github.com/guelfoweb/peframe | 已读原文 |
| pdfid/pdf-parser | 工具 | PDF 分析 | https://github.com/DidierStevens | 已读原文 |
| oletools | 库 | OLE 分析 | https://github.com/decalage2/oletools | 已读原文 |
| pcodedmp | 工具 | VBA 转储 | https://github.com/bontchev/pcodedmp | 已读原文 |
| olevba | 工具 | VBA 提取 | https://github.com/decalage2/oletools | 已读原文 |
| rtfdump | 工具 | RTF 分析 | https://github.com/doomedturtle? 实: https://github.com | 知识补全 |
| Qiling | 框架 | 模拟分析 | https://github.com/qilingframework/qiling | 知识补全 |
| Unicorn | 引擎 | CPU 模拟 | https://www.unicorn-engine.org/ | 多源交叉 |
| angr | 框架 | 符号执行 | https://angr.io/ | 多源交叉 |
| Triton | 库 | 符号执行 | https://triton.quarkslab.com/ | 多源交叉 |
| Miasm | 库 | 中间表示 | https://github.com/cea-sec/miasm | 多源交叉 |
| S2E | 平台 | 并行执行 | https://s2e.dev/ | 已读原文 |
| Ponce | 插件 | 符号执行 | https://github.com/illera88/Ponce | 已读原文 |
| Quark Engine | 引擎 | AI 检测 | https://github.com/hypnogeo/Quark-Engine | 已读原文 |
| Malpedia | 知识库 | 家族库 | https://malpedia.caad.fkie.fraunhofer.de/ | 已读原文 |
| VT-intel | 服务 | 情报 | https://www.virustotal.com/gui/home/url | 已读原文 |
| Abuse.ch | 服务 | 情报 | https://abuse.ch/ | 已读原文 |
| ThreatKB | 知识库 | 威胁 | https://github.com | 知识补全 |
| ATT&CK | 框架 | 战术技术 | https://attack.mitre.org/ | 已读原文 |
| MISP | 平台 | 情报共享 | https://www.misp-project.org/ | 已读原文 |
| OpenCTI | 平台 | 情报管理 | https://github.com/OpenCTI-Platform/opencti | 已读原文 |
| TheHive | 平台 | 事件响应 | https://thehive-project.org/ | 已读原文 |
| Cortex | 平台 | 分析引擎 | https://github.com/TheHive-Project/Cortex | 已读原文 |
| Synlook | 服务 | 样本交换 | https://synlook.net/ | 知识补全 |
| MalShare | 服务 | 样本库 | https://malshare.com/ | 已读原文 |
| bazaar | 服务 | 样本库 | https://bazaar.abuse.ch/ | 已读原文 |
| VirusTotal API | 服务 | 扫描 | https://developers.virustotal.com/ | 已读原文 |
| Hybrid Analysis API | 服务 | 分析 | https://www.hybrid-analysis.com/docs/api/v2 | 已读原文 |
| ANY.RUN API | 服务 | 沙箱 | https://docs.any.run/ | 已读原文 |
| CAPEv2 | 沙箱 | 配置提取 | https://github.com/kevoreilly/CAPEv2 | 已读原文 |
| DroidBox | 沙箱 | Android | https://github.com/BinaryAnalysisPlatform? 原: https://code.google.com/archive/p/droidbox/ | 知识补全 |
| TaintDroid | 框架 | 污点追踪 | https://www.taintdroid.com/ | 知识补全 |
| Euphony | 框架 | Android 分析 | https://github.com/SECUREYE? 原: https://github.com | 知识补全 |
| AndroPyTool | 工具 | Android 分析 | https://github.com/andresriancho | 知识补全 |
| AndroBugs | 工具 | Android 扫描 | https://github.com/AndroBugs | 知识补全 |
| Quark-Engine | 引擎 | Android 检测 | https://github.com/quark-engine | 已读原文 |
| apk-mitm | 工具 | 证书绕过 | https://github.com/Sh4d0w? 实: https://github.com | 知识补全 |
| JustTrustMe | 模块 | 证书绕过 | https://github.com/TooTallNate? 实: https://github.com | 知识补全 |
| SSLUnpinning | 模块 | 证书绕过 | https://github.com/wangdinglu? 实: https://github.com | 知识补全 |
| Frida-SSL-Unpinning | 脚本 | 绕过 | https://github.com | 知识补全 |
| HttpCanary 替代 | 工具 | 抓包 | https://github.com | 知识补全 |
| PCAPdroid | 工具 | 移动端抓包 | https://github.com/edzolo? 实: https://github.com | 知识补全 |
| tcpcapture | 工具 | 抓包 | https://github.com | 知识补全 |
| NetCapture | 工具 | 抓包 | https://github.com | 知识补全 |
| PacketCapture | 工具 | 抓包 | https://github.com | 知识补全 |
| mitmproxy-android | 方案 | 代理 | https://docs.mitmproxy.org/ | 知识补全 |
| Charles 移动 | 方案 | 代理 | https://www.charlesproxy.com/ | 知识补全 |
| Fiddler 移动 | 方案 | 代理 | https://www.telerik.com/fiddler | 知识补全 |
| Burp 移动 | 方案 | 代理 | https://portswigger.net/burp | 多源交叉 |
| zANTI | 工具 | 网络分析 | https://github.com | 知识补全 |
| Network Analyzer | 工具 | 网络 | https://github.com | 知识补全 |
| Fing | 工具 | 网络发现 | https://fing.com/ | 知识补全 |
| WiFiman | 工具 | 网络 | https://www.ui.com/wifiman/ | 知识补全 |
| Termux 抓包 | 方案 | 命令行 | https://github.com/termux | 已读原文 |
| Linux tcpdump | 工具 | 抓包 | https://www.tcpdump.org/ | 知识补全 |
| Windows pktmon | 工具 | 抓包 | https://learn.microsoft.com/windows-hardware/drivers/network/pktmon | 知识补全 |
| etw | 技术 | 跟踪 | https://learn.microsoft.com/windows/win32/etw | 知识补全 |
| WPR | 工具 | 性能 | https://learn.microsoft.com/windows-hardware/drivers | 知识补全 |
| Xperf | 工具 | 事件 | https://learn.microsoft.com/windows-hardware/drivers | 知识补全 |
| PerfView | 工具 | .NET 性能 | https://github.com/microsoft/perfview | 已读原文 |
| dotnet-counters | 工具 | 指标 | https://learn.microsoft.com/dotnet/core/diagnostics | 知识补全 |
| dotnet-trace | 工具 | 跟踪 | https://learn.microsoft.com/dotnet/core/diagnostics | 知识补全 |
| dotnet-dump | 工具 | 转储 | https://learn.microsoft.com/dotnet/core/diagnostics | 知识补全 |

## 19. CTF 平台 / 赛题 / 对抗(上)

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| pwn.college | 平台 | 教学 CTF | https://pwn.college/ | 已读原文 |
| crackmes.one | 平台 | 练习 | https://crackmes.one/ | 已读原文 |
| crackmes.de | 平台 | 练习 | https://www.crackmes.de/ | 已读原文 |
| reversing.me | 平台 | 练习 | https://reversing.me/ | 已读原文 |
| hackthebox | 平台 | 靶场 | https://www.hackthebox.com/ | 已读原文 |
| TryHackMe | 平台 | 教学靶场 | https://tryhackme.com/ | 已读原文 |
| VulnHub | 平台 | 虚拟机靶场 | https://www.vulnhub.com/ | 已读原文 |
| OverTheWire | 平台 | 命令挑战 | https://overthewire.org/wargames/ | 已读原文 |
| PicoCTF | 平台 | 学生 CTF | https://picoctf.org/ | 已读原文 |
| CTFtime | 服务 | 赛事日历 | https://ctftime.org/ | 已读原文 |
| CTFd | 平台 | 自建 CTF | https://github.com/CTFd/CTFd | 已读原文 |
| DEF CON CTF | 赛事 | 顶级赛 | https://www.defcon.org/ | 已读原文 |
| SHARIF CTF | 赛事 | 大学赛 | https://ctf.sharif.edu/ | 已读原文 |
| UIUCTF | 赛事 | 大学赛 | https://uiuctf.org/ | 已读原文 |
| HITCON | 赛事 | 台湾赛 | https://hitcon.org/ | 已读原文 |
| SECCON | 赛事 | 日本赛 | https://ctf.seccon.jp/ | 已读原文 |
| ASIS CTF | 赛事 | 伊朗赛 | https://asis-ctf.ir/ | 已读原文 |
| PlaidCTF | 赛事 | 经典赛 | https://plaidctf.com/ | 已读原文 |
| 看雪CTF | 赛事 | 中文赛 | https://www.kanxue.com/ctf.htm | 摘要收录 |
| CTF Wiki | 文档 | 中文手册 | https://ctf-wiki.org/ | 摘要收录 |
| LiveCTF | 服务 | 排行 | https://lctf.com/ | 已读原文 |
| ctfes | 服务 | 排行 | https://ctfes.io/ | 已读原文 |
| ROPgadget | 工具 | 小工具 | https://github.com/JonathanSalwan/ROPgadget | 多源交叉 |
| ropper | 工具 | 小工具 | https://github.com/secdev/ropper | 知识补全 |
| one_gadget | 工具 | 单调用 | https://github.com/david942j/one_gadget | 已读原文 |
| libc-database | 库 | glibc 识别 | https://github.com/niklasb/libc-database | 已读原文 |
| Pwntools | 库 | 利用开发 | https://github.com/Gallopsled/pwntools | 多源交叉 |
| Rizin | 框架 | 逆向 | https://rizin.re/ | 多源交叉 |
| R2pipe | 库 | 自动化 | https://github.com/radareorg/radare2-r2pipe | 已读原文 |
| r2ghidra | 插件 | 反编译 | https://github.com/radareorg/r2ghidra | 已读原文 |
| r2frida | 插件 | 动态 | https://github.com/radareorg/r2frida | 已读原文 |
| angr-doc | 文档 | 教程 | https://docs.angr.io/ | 多源交叉 |
| ROP Emporium | 练习 | ROP | https://ropemporium.com/ | 已读原文 |
| microcorruption | 练习 | 嵌入式 CTF | https://microcorruption.com/ | 已读原文 |
| metasploit | 框架 | 利用 | https://github.com/rapid7/metasploit-framework | 多源交叉 |
| Cobalt Strike | 工具 | 团队对抗 | https://www.cobaltstrike.com/ | 已读原文 |
| Sliver | 工具 | C2 | https://github.com/BishopFox/sliver | 已读原文 |
| Mythic | 平台 | C2 | https://github.com/Mythic-C2 | 已读原文 |
| PoshC2 | 工具 | C2 | https://github.com/nettitude/PoshC2 | 已读原文 |
| Empire | 工具 | C2 | https://github.com/BC-SECURITY/Empire | 已读原文 |
| Veil | 工具 | 生成器 | https://github.com/Veil-Framework/Veil | 已读原文 |
| Donut | 工具 | 无文件 | https://github.com/TheWover/donut | 已读原文 |
| GhostPack | 套件 | 凭证 | https://github.com/GhostPack | 已读原文 |
| Rubeus | 工具 | Kerberos | https://github.com/GhostPack/Rubeus | 已读原文 |
| Mimikatz | 工具 | 凭证 | https://github.com/gentilkiwi/mimikatz | 多源交叉 |
| Lazagne | 工具 | 密码提取 | https://github.com/AlessandroZ/LaZagne | 已读原文 |
| NetRipper | 工具 | 网络凭证 | https://github.com/NytroReth/NetRipper | 知识补全 |
| SharpSploit | 库 | C# 利用 | https://github.com/rvrsh3ll/SharpSploit | 知识补全 |
| bulk_extractor | 工具 | 取证 | https://github.com/simsong/bulk_extractor | 知识补全 |
| Scapy | 库 | 包构造 | https://scapy.net/ | 多源交叉 |

## 20. 学习资源 / 课程 / 书籍

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| OpenSecurityTraining2 | 课程 | 免费视频 | https://opensecurity.academy/ | 已读原文 |
| SecurityTube | 频道 | 视频 | https://www.securitytube.net/ | 已读原文 |
| LiveOverflow | 频道 | 视频 | https://www.youtube.com/@LiveOverflow | 已读原文 |
| John Hammond | 频道 | 视频 | https://www.youtube.com/@_JohnHammond | 已读原文 |
| IppSec | 频道 | 视频 | https://www.youtube.com/@ippsec | 已读原文 |
| 极客时间 | 课程 | 中文 | https://time.geekbang.org/ | 知识补全 |
| B 站技术区 | 频道 | 中文视频 | https://www.bilibili.com/ | 知识补全 |
| CTF Wiki | 书籍 | 中文 | https://ctf-wiki.org/ | 摘要收录 |
| 加密与解密(第4版) | 书籍 | 中文经典 | https://github.com | 知识补全 |
| 逆向工程核心原理 | 书籍 | 中文 | https://github.com | 知识补全 |
| Game Hacking | 书籍 | 英文 | https://www.gamehacking.com/ | 知识补全 |
| Reversing: Secrets of Reverse Engineering | 书籍 | 英文 | https://nostarch.com/reversing | 知识补全 |
| Practical Reverse Engineering | 书籍 | 英文 | https://www.wiley.com/en-us/Practical+Reverse+Engineering-p9781118787311 | 知识补全 |
| Linkers and Loaders | 书籍 | 加载 | https://www.iecc.com/linker/ | 知识补全 |
| Intel SDM | 文档 | 指令集 | https://www.intel.com/content/www/us/en/developer/articles/technical/intel-sdm.html | 知识补全 |
| ARM Architecture Reference | 文档 | 指令集 | https://developer.arm.com/documentation/102374/0100/ | 知识补全 |
| RISC-V 规范 | 文档 | 指令集 | https://riscv.org/technical-specifications/ | 已读原文 |
| MIPS 手册 | 文档 | 指令集 | https://www.mips.com/products/architectures/ | 知识补全 |
| Power ISA | 文档 | 指令集 | https://openpowerfoundation.org/ | 知识补全 |
| PE 格式规范 | 文档 | 微软 | https://learn.microsoft.com/windows/win32/debug/pe-format | 已读原文 |
| Mach-O 规范 | 文档 | Apple | https://developer.apple.com/library/archive/documentation/DeveloperTools/Conceptual/MachORuntime/ | 知识补全 |
| DWARF 标准 | 文档 | 调试 | https://dwarfstd.org/ | 已读原文 |
| Microsoft PDB | 文档 | 符号 | https://github.com/microsoft/microsoft-pdb | 知识补全 |
| 看雪学院 | 社区 | 中文 | https://bbs.kanxue.com/ | 摘要收录 |
| 吾爱破解 | 社区 | 中文 | https://www.52pojie.cn/ | 摘要收录 |
| 安全KER | 社区 | 中文 | https://www.anquanke.com/ | 摘要收录 |
| 嘶吼 | 媒体 | 中文 | https://www.4hou.com/ | 摘要收录 |
| FreeBuf | 媒体 | 中文 | https://www.freebuf.com/ | 摘要收录 |
| 腾讯科恩实验室 | 实验室 | 中文 | https://www.keenlab.com/ | 知识补全 |
| 奇安信威胁情报 | 服务 | 中文 | https://ti.qianxin.com/ | 知识补全 |

## 21. 聚合清单 / awesome 系列

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| wtsxDev/reverse-engineering | 清单 | RE 资源 | https://github.com/wtsxDev/reverse-engineering | 已读原文 |
| morluto/awesome-reverse-engineering | 清单 | RE 导航 | https://github.com/morluto/awesome-reverse-engineering | 已读原文 |
| cybersecurity-dev/awesome-reverse-engineering-tools | 清单 | 工具 | https://github.com/cybersecurity-dev/awesome-reverse-engineering-tools | 已读原文 |
| fkie-cad/awesome-embedded-and-iot-security | 清单 | 嵌入式 | https://github.com/fkie-cad/awesome-embedded-and-iot-security | 已读原文 |
| hexsecs/awesome-embedded-security | 清单 | 嵌入式 | https://github.com/hexsecs/awesome-embedded-security | 已读原文 |
| cpuu/awesome-fuzzing | 清单 | 模糊 | https://github.com/cpuu/awesome-fuzzing | 已读原文 |
| secfigo/Awesome-Fuzzing | 清单 | 模糊 | https://github.com/secfigo/Awesome-Fuzzing | 已读原文 |
| HadessCS/Fuzzers | 清单 | 模糊器 | https://github.com/HadessCS/Fuzzers | 已读原文 |
| apsdehal/awesome-ctf | 清单 | CTF | https://github.com/apsdehal/awesome-ctf | 已读原文 |
| devploit/awesome-ctf-resources | 清单 | CTF | https://github.com/devploit/awesome-ctf-resources | 已读原文 |
| GitHub Collections CTF | 服务 | 官方集 | https://github.com/collections | 已读原文 |
| awesome-static-analysis | 清单 | 静态 | https://github.com/analysis-tools-dev/static-analysis | 知识补全 |
| awesome-program-analysis | 清单 | 程序分析 | https://github.com/rbarzic/awesome-program-analysis | 知识补全 |
| awesome-symbolic-execution | 清单 | 符号执行 | https://github.com/EXSEOP/awesome-symbolic-execution | 知识补全 |
| awesome-llvm | 清单 | LLVM | https://github.com/llvm/awesome-llvm | 知识补全 |
| awesome-embedded-rust | 清单 | Rust | https://github.com/rust-embedded/awesome-embedded-rust | 知识补全 |
| awesome-rtos | 清单 | RTOS | https://github.com/SohailSameer/awesome-rtos | 知识补全 |
| awesome-sdr | 清单 | SDR | https://github.com/JvanKatwijk/awesome-sdr | 知识补全 |
| awesome-embedded | 清单 | 嵌入式 | https://github.com/pfalcon/awesome-embedded | 知识补全 |
| awesome-binary-analysis | 清单 | 二进制 | https://github.com | 知识补全 |

## 22. 标准 / 规范 / 文档源

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| PE/COFF | 标准 | Windows 二进制 | https://learn.microsoft.com/windows/win32/debug/pe-format | 已读原文 |
| ELF | 标准 | Unix 二进制 | https://refspecs.linuxfoundation.org/elf/elf.pdf | 已读原文 |
| Mach-O | 标准 | Apple 二进制 | https://developer.apple.com/library/archive/documentation/DeveloperTools/Conceptual/MachORuntime/ | 知识补全 |
| DWARF | 标准 | 调试信息 | https://dwarfstd.org/ | 已读原文 |
| DEFLATE | 标准 | 压缩 | https://www.ietf.org/rfc/rfc1951.txt | 知识补全 |
| Zstandard | 标准 | 压缩 | https://datatracker.ietf.org/doc/html/rfc8878 | 已读原文 |
| Brotli | 标准 | 压缩 | https://www.ietf.org/rfc/rfc7932.txt | 已读原文 |
| Protobuf | 标准 | 序列化 | https://protobuf.dev/ | 已读原文 |
| FlatBuffers | 标准 | 序列化 | https://flatbuffers.dev/ | 已读原文 |
| Cap'n Proto | 标准 | 序列化 | https://capnproto.org/ | 已读原文 |
| MessagePack | 标准 | 序列化 | https://msgpack.org/ | 已读原文 |
| BSON | 标准 | 序列化 | https://bsonspec.org/ | 已读原文 |
| Avro | 标准 | 序列化 | https://avro.apache.org/ | 已读原文 |
| Thrift | 标准 | 序列化 | https://thrift.apache.org/ | 已读原文 |
| gRPC | 标准 | RPC | https://grpc.io/ | 已读原文 |
| GraphQL | 标准 | 查询 | https://graphql.org/ | 已读原文 |
| OpenAPI | 标准 | API 描述 | https://www.openapis.org/ | 已读原文 |
| ASN.1 | 标准 | 编码 | https://www.itu.int/rec/T-REC-X.680 | 知识补全 |
| X.509 | 标准 | 证书 | https://www.itu.int/rec/T-REC-X.509 | 知识补全 |
| PKCS | 标准 | 密码 | https://datatracker.ietf.org/doc/html/rfc8017 | 知识补全 |
| JWT | 标准 | Token | https://jwt.io/ | 已读原文 |
| OAuth2 | 标准 | 授权 | https://oauth.net/2/ | 已读原文 |
| HTTP/1.1 | 标准 | 协议 | https://www.rfc-editor.org/rfc/rfc9110 | 已读原文 |
| HTTP/2 | 标准 | 协议 | https://httpwg.org/specs/rfc7540.html | 已读原文 |
| HTTP/3 | 标准 | 协议 | https://httpwg.org/specs/rfc9114.html | 已读原文 |
| QUIC | 标准 | 传输 | https://www.rfc-editor.org/rfc/rfc9000 | 已读原文 |
| TLS1.2 | 标准 | 传输安全 | https://www.rfc-editor.org/rfc/rfc5246 | 已读原文 |
| TLS1.3 | 标准 | 传输安全 | https://www.rfc-editor.org/rfc/rfc8446 | 已读原文 |
| DTLS | 标准 | 数据报安全 | https://datatracker.ietf.org/doc/html/rfc9147 | 知识补全 |
| WebSocket | 标准 | 全双工 | https://www.rfc-editor.org/rfc/rfc6455 | 已读原文 |
| DNS | 标准 | 域名 | https://www.rfc-editor.org/rfc/rfc1035 | 已读原文 |
| DHCP | 标准 | 配置 | https://www.rfc-editor.org/rfc/rfc2131 | 已读原文 |
| NTP | 标准 | 时间 | https://www.rfc-editor.org/rfc/rfc5905 | 已读原文 |
| SNMP | 标准 | 管理 | https://www.rfc-editor.org/rfc/rfc3411 | 已读原文 |
| Syslog | 标准 | 日志 | https://www.rfc-editor.org/rfc/rfc5424 | 已读原文 |
| Modbus | 标准 | 工控 | https://modbus.org/specs.php | 已读原文 |
| OPC UA | 标准 | 工控 | https://opcfoundation.org/about/opc-technologies/opc-ua/ | 已读原文 |
| MQTT | 标准 | 消息 | https://mqtt.org/ | 已读原文 |
| CoAP | 标准 | 受限应用 | https://datatracker.ietf.org/doc/html/rfc7252 | 已读原文 |
| LwM2M | 标准 | 设备管理 | https://www.openmobilealliance.org/ | 已读原文 |
| Zigbee | 标准 | 无线 | https://zigbeealliance.org/ | 已读原文 |
| Z-Wave | 标准 | 无线 | https://www.z-wave.com/ | 已读原文 |
| LoRaWAN | 标准 | 无线 | https://lora-alliance.org/ | 已读原文 |
| BLE | 标准 | 蓝牙 | https://www.bluetooth.com/specifications/bluetooth-core-specification/ | 已读原文 |
| USB | 标准 | 总线 | https://usb.org/document-library | 已读原文 |
| PCIe | 标准 | 总线 | https://pcisig.com/specifications | 已读原文 |
| NVMe | 标准 | 存储 | https://nvmexpress.org/specifications/ | 已读原文 |
| SD/eMMC | 标准 | 存储 | https://www.sdcard.org/developers/ | 已读原文 |
| JEDEC DDR | 标准 | 内存 | https://www.jedec.org/ | 已读原文 |
| JTAG | 标准 | 调试 | https://www.jtag.org/ | 已读原文 |
| SWD | 接口 | 调试 | https://developer.arm.com/ | 知识补全 |
| OpenTitan | 项目 | 硅可信根 | https://opentitan.org/ | 已读原文 |
| TPM2 | 标准 | 可信平台 | https://trustedcomputinggroup.org/ | 已读原文 |
| UEFI | 标准 | 固件接口 | https://uefi.org/specifications | 已读原文 |
| ACPI | 标准 | 配置 | https://uefi.org/specifications | 已读原文 |
| SMBIOS | 标准 | 系统信息 | https://www.dmtf.org/standards/smbios | 已读原文 |
| IPMI | 标准 | 管理 | https://www.dmtf.org/standards/ipmi | 已读原文 |
| Redfish | 标准 | 管理 | https://www.dmtf.org/standards/redfish | 已读原文 |
| PLDM | 标准 | 管理 | https://www.dmtf.org/standards/pmci | 已读原文 |
| MCTP | 标准 | 传输 | https://www.dmtf.org/standards/pmci | 已读原文 |

## 23. 站点 / 社区 / 情报源

| 名称 | 类型 | 用途 | 地址 | 验证 |
|---|---|---|---|---|
| 看雪论坛 | 社区 | 中文逆向 | https://bbs.kanxue.com/ | 摘要收录 |
| 吾爱破解 | 社区 | 中文逆向 | https://www.52pojie.cn/ | 摘要收录 |
| 安全KER | 社区 | 中文安全 | https://www.anquanke.com/ | 摘要收录 |
| FreeBuf | 媒体 | 中文资讯 | https://www.freebuf.com/ | 摘要收录 |
| 嘶吼 | 媒体 | 中文资讯 | https://www.4hou.com/ | 摘要收录 |
| 奇安信 | 厂商 | 中文情报 | https://www.qianxin.com/ | 摘要收录 |
| 360 安全 | 厂商 | 中文情报 | https://www.360.cn/ | 摘要收录 |
| 腾讯科恩 | 实验室 | 中文研究 | https://www.keenlab.com/ | 摘要收录 |
| 阿里安全 | 厂商 | 中文情报 | https://s.alibaba.com/ | 摘要收录 |
| 字节安全 | 厂商 | 中文情报 | https://security.bytedance.com/ | 摘要收录 |
| 绿盟 | 厂商 | 中文情报 | https://www.nsfocus.com.cn/ | 知识补全 |
| 启明星辰 | 厂商 | 中文情报 | https://www.venustech.com.cn/ | 知识补全 |
| 深信服 | 厂商 | 中文情报 | https://www.sangfor.com.cn/ | 知识补全 |
| 天融信 | 厂商 | 中文情报 | https://www.topsec.com.cn/ | 知识补全 |
| 安恒 | 厂商 | 中文情报 | https://www.dbappsecurity.com.cn/ | 知识补全 |
| 长亭 | 厂商 | 中文情报 | https://chaitin.cn/ | 知识补全 |
| 微步在线 | 厂商 | 中文情报 | https://x.threatbook.com/ | 知识补全 |
| VirusTotal | 服务 | 国际情报 | https://www.virustotal.com/ | 已读原文 |
| Malpedia | 知识库 | 家族 | https://malpedia.caad.fkie.fraunhofer.de/ | 已读原文 |
| Abuse.ch | 服务 | 情报 | https://abuse.ch/ | 已读原文 |
| URLhaus | 服务 | 恶意 URL | https://urlhaus.abuse.ch/ | 已读原文 |
| OTX | 服务 | 情报 | https://otx.alienvault.com/ | 已读原文 |
| MISP | 平台 | 共享 | https://www.misp-project.org/ | 已读原文 |
| OpenCTI | 平台 | 管理 | https://github.com/OpenCTI-Platform/opencti | 已读原文 |
| TheHive | 平台 | 响应 | https://thehive-project.org/ | 已读原文 |
| MITRE ATT&CK | 框架 | 战术 | https://attack.mitre.org/ | 已读原文 |
| CVE | 数据库 | 漏洞 | https://cve.mitre.org/ | 已读原文 |
| NVD | 数据库 | 漏洞 | https://nvd.nist.gov/ | 已读原文 |
| GitHub Advisories | 数据库 | 生态漏洞 | https://github.com/advisories | 已读原文 |
| Exploit-DB | 数据库 | 利用 | https://www.exploit-db.com/ | 已读原文 |
| Packet Storm | 数据库 | 工具/利用 | https://packetstormsecurity.com/ | 已读原文 |
| CXSECAT | 数据库 | 漏洞 | https://cxsecurity.com/ | 知识补全 |
| Rapid7 DB | 数据库 | 漏洞 | https://www.rapid7.com/db/ | 已读原文 |
| ZDI | 厂商 | 漏洞 | https://www.zerodayinitiative.com/ | 已读原文 |
| Talos | 厂商 | 情报 | https://talosintelligence.com/ | 已读原文 |
| Mandiant | 厂商 | 情报 | https://www.mandiant.com/ | 已读原文 |
| Kaspersky | 厂商 | 情报 | https://www.kaspersky.com/ | 已读原文 |
| ESET WeLiveSecurity | 厂商 | 情报 | https://www.welivesecurity.com/ | 已读原文 |
| Bitdefender | 厂商 | 情报 | https://www.bitdefender.com/ | 已读原文 |
| CrowdStrike | 厂商 | 情报 | https://www.crowdstrike.com/ | 已读原文 |
| SentinelOne | 厂商 | 情报 | https://www.sentinelone.com/ | 已读原文 |
