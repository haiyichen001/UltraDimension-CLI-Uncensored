// re_pcap 的扩展接线：内核在 pcap.ts（零依赖、可单测），这里只做参数与读取。
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { load } from "./patch-io.ts";
import { captureDetails, parsePcap, type PcapReport } from "./pcap.ts";

const parameters = Type.Object(
  {
    path: Type.String({ minLength: 1, maxLength: 500, description: "工作目录内 pcap/pcapng 路径" }),
    packets: Type.Optional(Type.Integer({ minimum: 1, maximum: 64, description: "列出前 N 个记录，默认 8" })),
  },
  { additionalProperties: false },
);

const seg = (p: PcapReport["packets"][number]) => {
  const bits = [
    p.link.length && `eth ${p.link[2]?.value ?? "?"} ${p.link[0]?.value}→${p.link[1]?.value}`,
    p.net?.length && `ip ${p.net.find((f) => f.field === "src")?.value}→${p.net.find((f) => f.field === "dst")?.value}`,
    p.l4?.length && `l4 ${p.l4.map((f) => f.value).join("/")}`,
    p.app?.length && `app ${p.app.map((f) => f.value).join(" ")}`,
  ].filter(Boolean);
  return [...bits, ...p.notes].join(" ") || "未按 Ethernet 展开";
};

export function registerPcap(pi: ExtensionAPI) {
  if (process.argv.includes("--no-tools") || process.argv.includes("--ud-eval")) return "已禁用";
  pi.registerTool({
    name: "re_pcap",
    label: "读取抓包文件",
    description:
      "读本机抓包文件到记录层：全局头端序、版本、snaplen、链路类型，逐包 Ethernet/IPv4/IPv6/TCP/UDP/ICMP 与 DNS 查询名，字段带文件内偏移。只读、不执行、不重放、不重组分片。pcapng 只识别不解析。",
    promptSnippet: "读 pcap 的包字段与偏移",
    promptGuidelines: [
      "抓包结论必须来自 re_pcap 读到的偏移字段；未列出的记录不代表不存在，被截断的包要照实说。",
      "会话语义、分片重组、TLS 明文与请求重放不在覆盖范围，需要时交给专门工具并标注未验证。",
      "只读取本地文件。查看网页后需另起一轮才能使用本机工具。",
    ],
    parameters,
    async execute(_id, args, _signal, _update, ctx) {
      const path = args.path;
      const bytes = load(path, ctx.cwd);
      const size = bytes.length;
      const r = parsePcap(bytes);
      const n = args.packets ?? 8;
      const out = [
        `re_pcap 观察（只读实测）：${path}`,
        r.parsed
          ? `格式 ${r.format}，${captureDetails(r)}，snaplen ${r.snaplen}，链路 ${r.network}，窗口内 ${r.packets.length} 个记录（列出前 ${Math.min(n, r.packets.length)} 个）`
          : `格式 ${r.format}，未解析：${r.warnings.join("；") || "依据不足"}`,
        ...r.fields.map((f) => `  ${f.field} @0x${f.offset.toString(16)} = ${f.value}`),
        ...r.packets.slice(0, n).map(
          (p) => `  包[${p.index}] @0x${p.record_offset.toString(16)} ${p.captured}/${p.original}B ts ${p.ts} ${seg(p)}`,
        ),
        ...(r.parsed ? r.warnings.map((w) => `提示：${w}`) : []),
        "边界：字段来自记录头直读，链路层仅按 Ethernet 展开，会话与重放未覆盖",
      ];
      return {
        isError: r.format === "unknown" || (r.format === "pcap" && !r.parsed),
        content: [{ type: "text" as const, text: out.join("\n") }],
        details: {
          path, size, format: r.format, parsed: r.parsed, packets: r.packets.length,
          byte_order: r.byte_order, network: r.network, snaplen: r.snaplen, warnings: r.warnings.length,
        },
      };
    },
  });
  return undefined;
}
