// re_probe：本地样本探针。只读、无网络、无外部依赖，给逆向分析提供第一层直接观察。
// 输出分三级：观察（实测）、推断（阈值换算，附公式）、未验证（本次未覆盖）。
// 熵参数依据 ServiceNow Security Lab《Binary Data Analysis: The Role of Entropy》L13-L37
// 记录的 binwalk 默认值：块 1024 字节、最多 2048 数据点、触发阈值 0.85/0.95；
// 换算为比特熵 HIGH = 0.95 × 8 = 7.6、LOW = 0.85 × 8 = 6.8，换算本身是推断。
// CAFEBABE 双义（Java class / Mach-O 通用二进制）分流依据 file/file magic/Magdir/java L3-L5。
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";

import { captureHeader } from "./patch-format.ts";
import { identify as signature } from "./arsenal-bin.ts";
import { K, numMap, entropyBasisLine } from "./kernel.ts";
import { captureDetails, parsePcap } from "./pcap.ts";

const HEAD = K.entropy.head_bytes;
const SCAN = K.entropy.scan_bytes;
const BLOCK = K.entropy.block_bytes;
const POINTS = K.entropy.max_points;
const HIGH = K.entropy.probe_high_bits;
const LOW = K.entropy.probe_low_bits;
const OUTPUT = K.output.max_chars;

const hexs = (b: Buffer, n: number) =>
  [...b.subarray(0, n)].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join(" ");

class View {
  b: Buffer;
  be: boolean;
  constructor(b: Buffer, be: boolean) {
    this.b = b;
    this.be = be;
  }
  u16(o: number) {
    return this.be ? this.b.readUInt16BE(o) : this.b.readUInt16LE(o);
  }
  u32(o: number) {
    return this.be ? this.b.readUInt32BE(o) : this.b.readUInt32LE(o);
  }
  hex32(o: number) {
    return "0x" + this.u32(o).toString(16);
  }
  hex64(o: number) {
    const a = this.u32(o), c = this.u32(o + 4);
    return "0x" + (this.be ? a * 0x100000000 + c : c * 0x100000000 + a).toString(16);
  }
}

const elfMachines: Record<number, string> = numMap(K.elf.machines);
const peMachines: Record<number, string> = numMap(K.pe.machines);
const machoCpus: Record<number, string> = numMap(K.macho.cputypes);

export function detect(b: Buffer, size = b.length): { format: string; fields: string[]; inferred: string[]; endian?: string } {
  const inferred: string[] = [];
  if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) {
    const cls = b[4] === 1 ? "ELF32" : b[4] === 2 ? "ELF64" : "ELF未知位宽";
    const be = b[5] === 2;
    const v = new View(b, be);
    if (b.length < (cls === "ELF64" ? 64 : 52))
      return { format: cls, fields: ["截断：头部不完整"], inferred };
    const six = cls === "ELF64";
    return {
      format: cls,
      fields: [
        `字节序 ${be ? "大端" : "小端"}`,
        `类型 ${v.u16(0x10)}`,
        `架构 0x${v.u16(0x12).toString(16)} (${elfMachines[v.u16(0x12)] ?? "未知"})`,
        `入口 ${six ? v.hex64(0x18) : v.hex32(0x18)}`,
        `段表项 ${v.u16(six ? 0x38 : 0x2c)}`,
        `节表项 ${v.u16(six ? 0x3c : 0x30)}`,
      ],
      inferred,
    };
  }
  if (b[0] === 0x4d && b[1] === 0x5a) {
    if (size < 0x40) return { format: "MZ", fields: ["截断：不足以定位PE头"], inferred };
    const lfanew = b.readUInt32LE(0x3c);
    if (lfanew + 26 > b.length && lfanew + 26 <= size) return { format: "MZ", fields: ["PE 头超出读取窗口"], inferred };
    if (lfanew + 26 <= b.length && b[lfanew] === 0x50 && b[lfanew + 1] === 0x45 && !b[lfanew + 2] && !b[lfanew + 3]) {
      const machine = b.readUInt16LE(lfanew + 4);
      const opt = b.readUInt16LE(lfanew + 24);
      return {
        format: "PE",
        fields: [
          `PE头偏移 0x${lfanew.toString(16)}`,
          `架构 0x${machine.toString(16)} (${peMachines[machine] ?? "未知"})`,
          `节数 ${b.readUInt16LE(lfanew + 6)}`,
          `时间戳 ${b.readUInt32LE(lfanew + 8)}`,
          `可选头 ${opt === 0x10b ? "PE32" : opt === 0x20b ? "PE32+" : `0x${opt.toString(16)}`}`,
        ],
        inferred,
      };
    }
    return { format: "MZ", fields: [`PE头偏移 0x${lfanew.toString(16)} 处未找到PE签名`], inferred };
  }
  const magic = hexs(b, 4).replace(/ /g, "");
  const macho: Record<string, [string, boolean]> = {
    FEEDFACF: ["Mach-O64大端", true], CFFAEDFE: ["Mach-O64小端", false],
    FEEDFACE: ["Mach-O32大端", true], CEFAEDFE: ["Mach-O32小端", false],
  };
  if (macho[magic]) {
    const [name, be] = macho[magic];
    if (size < 32) return { format: name, fields: ["截断：头部不完整"], inferred };
    const v = new View(b, be);
    const cpu = v.u32(4);
    return {
      format: name,
      fields: [`CPU 0x${cpu.toString(16)} (${machoCpus[cpu] ?? "未知"})`, `命令数 ${v.u32(16)}`, `文件类型 ${v.u32(12)}`],
      inferred,
    };
  }
  if (magic === "CAFEBABE" && b.length >= 8) {
    const n = b.readUInt32BE(4);
    if (b[4] === 0 && b[5] === 0 && b[6] === 0 && b[7] >= 0x2c && b[7] <= 0x4a)
      return { format: "Java class", fields: [`minor ${b.readUInt16BE(4)}`, `major ${b.readUInt16BE(6)}`], inferred };
    if (n >= 1 && n <= 16 && size >= 8 + n * 20) {
      const arches: string[] = [];
      for (let i = 0; i < Math.min(n, 8); i++) {
        const cpu = b.readUInt32BE(8 + i * 20);
        arches.push(`0x${cpu.toString(16)}(${machoCpus[cpu] ?? "未知"})@0x${b.readUInt32BE(16 + i * 20).toString(16)}`);
      }
      return { format: "Mach-O通用二进制", fields: [`架构数 ${n}`, arches.join(" ")], inferred };
    }
    return {
      format: "CAFEBABE",
      fields: [`后续字段 ${hexs(b.subarray(4, 8), 4)} 不满足两种已知形态`],
      inferred: ["Java class 与 Mach-O 通用二进制分流失败，归为歧义头（推断）"],
    };
  }
  if (b[0] === 0x64 && b[1] === 0x65 && b[2] === 0x78 && b[3] === 0x0a)
    return { format: "DEX", fields: [`版本 ${b.subarray(4, 8).toString("latin1").replace(/\0.*/, "")}`], inferred };
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    if (b.length < 30) return { format: "ZIP", fields: ["截断：本地文件头不完整"], inferred };
    const nl = b.readUInt16LE(26);
    const name = 30 + Math.min(nl, 120) <= b.length ? b.subarray(30, 30 + Math.min(nl, 120)).toString("latin1") : "（名称越界）";
    return {
      format: "ZIP",
      fields: [`首条目 ${name}`, `方法 ${b.readUInt16LE(8)}`],
      inferred: ["ZIP 容器可能承载 APK/JAR/DocX，需条目内容确认（推断）"],
    };
  }
  if (magic === "504B0506") return { format: "ZIP", fields: [b.length < 22 ? "截断：结束记录不完整" : "起始为结束记录"], inferred };
  const simple: [string, string][] = [
    ["1F8B", "gzip"], ["28B52FFD", "zstd"], ["FD377A585A00", "xz"], ["377ABCAF271C", "7z"],
    ["526172211A070100", "RAR5"], ["526172211A0700", "RAR4"], ["89504E470D0A1A0A", "PNG"], ["FFD8FF", "JPEG"], ["255044462D", "PDF"],
  ];
  for (const [k, name] of simple) {
    const bytes = [...Buffer.from(k, "hex")];
    if (bytes.every((value, i) => b[i] === value)) return { format: name, fields: [], inferred };
  }
  if (b[0] === 0x78 && b.length > 1 && b.readUInt16BE(0) % 31 === 0) return { format: "zlib", fields: [], inferred };
  if (b.length > 262 && b.subarray(257, 262).toString("latin1") === "ustar") return { format: "tar", fields: [], inferred };
  const capture = captureHeader(b);
  if (capture) {
    const fields = [capture.endian === "little" ? "小端" : capture.endian ? "大端" : "字节序未确认"];
    if (b.length < (capture.format === "pcap" ? 24 : 28)) fields.push("截断：文件头不完整");
    return { ...capture, fields, inferred };
  }
  const hit = signature(b);
  if (hit.family !== "unknown")
    return { format: hit.format, fields: ["签名 " + hit.magic + " @0x" + hit.offset.toString(16)], inferred: hit.note ? [hit.note] : [] };
  return { format: "未识别", fields: [], inferred: ["魔数未命中内置表，格式未验证"] };
}

function entropy(b: Buffer, from: number, to: number) {
  const len = to - from;
  if (len <= 0) return 0;
  const c = new Array(256).fill(0);
  for (let i = from; i < to; i++) c[b[i]]++;
  let h = 0;
  for (const n of c) if (n) { const p = n / len; h -= p * Math.log2(p); }
  return h;
}

function strings(b: Buffer) {
  const ascii: string[] = [], utf16: string[] = [];
  let run = "", start = 0;
  for (let i = 0; i < b.length && ascii.length < K.output.strings_max; i++) {
    const v = b[i];
    if (v >= 0x20 && v <= 0x7e) { if (!run.length) start = i; run += String.fromCharCode(v); }
    else { if (run.length >= 6) ascii.push(`${run.slice(0, 64)}@0x${start.toString(16)}`); run = ""; }
  }
  if (run.length >= 6 && ascii.length < K.output.strings_max) ascii.push(`${run.slice(0, 64)}@0x${start.toString(16)}`);
  for (let i = 0; i + 1 < b.length && utf16.length < 20; i++) {
    let j = i, s = "";
    while (j + 1 < b.length && b[j + 1] === 0 && b[j] >= 0x20 && b[j] <= 0x7e) { s += String.fromCharCode(b[j]); j += 2; }
    if (s.length >= 8) { utf16.push(`${s.slice(0, 64)}@0x${i.toString(16)}`); i = j - 2; }
  }
  return { ascii, utf16 };
}

export function probeFile(path: string): { text: string; format: string; size: number } {
  if (!existsSync(path)) return { text: `re_probe 观察：文件不存在 ${path}`, format: "缺失", size: 0 };
  const st = statSync(path);
  if (st.isDirectory()) return { text: `re_probe 观察：路径是目录 ${path}`, format: "目录", size: st.size };
  const size = st.size;
  const fd = openSync(path, "r");
  try {
    const scanLen = Math.max(1, Math.min(size, SCAN));
    const b = Buffer.alloc(scanLen);
    const got = readSync(fd, b, 0, scanLen, 0);
    const data = b.subarray(0, got);
    const head = data.subarray(0, Math.min(got, HEAD));
    const out = [`re_probe 观察（只读实测）：${path}`, `大小 ${size} 字节；文件头 0x00: ${hexs(head, 16)}`];
    const { format, fields, inferred } = detect(head, size);
    out.push(`格式：${format}${fields.length ? "；" + fields.join("；") : ""}`);
    if (/pcap/i.test(format)) {
      const capture = parsePcap(data);
      if (capture.parsed) {
        out.push(`抓包：${captureDetails(capture)}，窗口内记录 ${capture.packets.length} 个`);
        for (const packet of capture.packets.slice(0, 3)) {
          const qname = packet.app?.find(f => f.field === "qname_labels");
          const detail = [qname && "qname " + qname.value, ...packet.notes].filter(Boolean).join("，");
          out.push(`包[${packet.index}] @0x${packet.record_offset.toString(16)} ${packet.captured}B ${detail}`);
        }
      }
      out.push(...capture.warnings);
    }
    const blockSize = Math.max(BLOCK, Math.ceil(size / POINTS / BLOCK) * BLOCK || BLOCK);
    const blocks = Math.floor(data.length / blockSize);
    let high = 0, low = 0;
    const samples: number[] = [];
    const step = Math.max(1, Math.ceil(blocks / K.output.entropy_samples));
    for (let i = 0; i < blocks; i++) {
      const h = entropy(data, i * blockSize, (i + 1) * blockSize);
      if (h >= HIGH) high++;
      if (h <= LOW) low++;
      if (i % step === 0 && samples.length < K.output.entropy_samples) samples.push(Number(h.toFixed(2)));
    }
    out.push(
      `熵（块 ${blockSize}B×${blocks}，窗口 ${data.length}B，${entropyBasisLine()}）：总体 ${Number(entropy(data, 0, data.length).toFixed(2))}，高熵块 ${high}，低熵块 ${low}`,
      `熵采样：${samples.join(" ") || "无完整块"}`,
    );
    const PR = K.entropy.packer_ratio;
    if (blocks >= PR.min_blocks && high / blocks >= PR.high) inferred.push(`高熵占比≥${Math.round(PR.high * 100)}%，疑似压缩/加密/加壳区（推断，非结论）`);
    else if (blocks >= PR.min_blocks && low / blocks >= PR.low) inferred.push(`总体低随机占比≥${Math.round(PR.low * 100)}%，疑似填充/明文/未压缩（推断，非结论）`);
    if (size > data.length) out.push(`未验证：熵与字符串仅覆盖前 ${SCAN >> 20} MiB，其后未测`);
    out.push("未验证：符号表、重定位与节内容未解析，需专门工具");
    const s = strings(head);
    out.push(`ASCII 串（${s.ascii.length} 条，前 ${K.output.strings_max}）：${s.ascii.slice(0, K.output.strings_inline).join(" | ") || "无"}`);
    if (s.utf16.length) out.push(`UTF-16 串（前 20）：${s.utf16.slice(0, K.output.utf16_inline).join(" | ")}`);
    if (inferred.length) out.push(`推断：${inferred.join("；")}`);
    let text = out.join("\n");
    if (text.length > OUTPUT) text = text.slice(0, OUTPUT) + "\n…（输出封顶截断）";
    return { text, format, size };
  } finally {
    closeSync(fd);
  }
}
