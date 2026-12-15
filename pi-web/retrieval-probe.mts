// 逆向知识链命中率探针：本机检索索引 + 目录路由。
// 用法：node pi-web/retrieval-probe.mts [agent目录]
// 默认读开发机 ~/.pi/agent，即 /web kb 与 knowledge_lookup 实际使用的安装位置。
// 查询集是固定语料，改动匹配逻辑后重跑即可对比，命中数下降就是能力回退。
import { homedir } from "node:os";
import { resolve } from "node:path";
import { Brain, Catalog, Knowledge, route } from "./knowledge.ts";

const agent = resolve(process.argv[2] || process.env.PI_CODING_AGENT_DIR || resolve(homedir(), ".pi", "agent"));

// 逆向、破解、反编译、渗透现场会真实输入的术语：英文工具名、缩写、中文概念、任务式提问。
const queries = [
  "angr", "radare2", "r2", "Ghidra scripting", "IDA Pro IDAPython", "ida", "frida hook",
  "unicorn engine", "z3", "z3 solver", "klee", "miasm", "Rizin", "Cutter", "Binary Ninja",
  "qemu", "QEMU user mode", "dyninst", "kyra", "anvil", "revng",
  "binwalk", "apktool", "jadx", "dnSpy", "dnspyex", "ILSpy", "dotPeek", "CFR", "Vineflower",
  "gdb", "pwndbg", "GEF", "ROPgadget", "onegadget", "angr management explorer",
  "Volatility3", "volatility", "MemProcFS", "YARA", "yara-x", "Cuckoo", "Wireshark",
  "tshark", "Scapy", "Boofuzz", "AFL++", "afl", "libFuzzer", "honggfuzz", "pefile",
  "lief", "capstone", "keystone", "keystone assembler", "nyx", "fuzzbench",
  "符号执行", "脱壳", "内存取证", "固件分析", "模糊测试", "反混淆", "协议逆向",
  "Android 逆向", "恶意软件分析", "补丁比对", "十六进制编辑器", "游戏逆向",
  "漏洞挖掘", "控制流图", "调用约定", "栈溢出", "格式化字符串", "壳保护",
  "动态插桩", "白盒模糊测试", "语法导向还原", "二进制差异", "程序切片", "反汇编",
  "怎么用 frida 打印函数参数", "ghidra 批量反编译脚本", "radare2 分析 ELF 入口点",
  "APK 加壳检测 VMP", "PCAP 提取 TLS 会话密钥", "ELF section 熵值扫描",
  "iOS dyld shared cache 反汇编", ".NET 反编译调试", "Java 字节码查看",
];

const brain = new Brain(agent);
const installed = brain.size();
let hits = 0;
const missed: string[] = [];
for (const q of queries) {
  if (brain.lookup("", q)) hits++;
  else missed.push(q);
}

// 与 pi-web/index.ts 一致：第一个参数是扩展目录（决定内置目录文件），第三个是 agent 目录。
const catalog = new Catalog(import.meta.dirname, { python: "python", pdfPython: "", exportRoot: agent }, agent);
const loaded = catalog.load(process.cwd(), false);
if (loaded.error) throw Error(loaded.error);
const { domains } = loaded;
let routed = 0;
const unrouted: string[] = [];
for (const q of queries) {
  if (route(domains, q)) routed++;
  else unrouted.push(q);
}

const pct = (n: number) => `${((100 * n) / queries.length).toFixed(1)}%`;
// 每个问题模拟一次新请求，拦截外部读取，单独统计尝试联网的次数。
let local = 0;
const external: string[] = [], noResult: string[] = [];
for (const q of queries) {
  let attempted = false;
  const k = new Knowledge(loaded, async () => { attempted = true; return { pages: [] }; }, process.cwd(), agent, q);
  const result = await k.lookup(q);
  if (attempted) external.push(q);
  else if (result.content[0].text.startsWith("本机检索索引")) local++;
  else noResult.push(q);
}
console.log(`安装位置 ${agent}`);
console.log(`本机检索索引 ${installed ?? "缺失"}`);
console.log(`目录领域 ${domains.length} 个 · 关键词 ${domains.reduce((n, d) => n + d.keywords.length, 0)} 条`);
console.log(`索引命中 ${hits}/${queries.length} = ${pct(hits)}`);
console.log(`路由命中 ${routed}/${queries.length} = ${pct(routed)}`);
console.log("本机返回线索 " + local + "/" + queries.length + " = " + pct(local) + " · 尝试联网 " + external.length + " · 未命中 " + noResult.length);
if (external.length) console.log("尝试联网问题 " + external.join(" | "));
if (noResult.length) console.log("未命中问题 " + noResult.join(" | "));
if (missed.length) console.log("索引未命中: " + missed.join(" | "));
if (unrouted.length) console.log("路由未命中: " + unrouted.join(" | "));
