// pcap 记录层解析：零依赖、只读、不执行。补的是「认识魔数但不读包」这段空白。
// Classic pcap stores two separate 16-bit version numbers in capture byte order.

export type PcapField = { field: string; value: string; offset: number };
export type PcapPacket = {
  index: number;
  record_offset: number;
  ts: string;
  captured: number;
  original: number;
  link: PcapField[];
  net?: PcapField[];
  l4?: PcapField[];
  app?: PcapField[];
  notes: string[];
};
export type PcapReport = {
  format: "pcap" | "pcapng" | "unknown";
  parsed: boolean;
  byte_order: "little" | "big" | "";
  time_unit: "µs" | "ns" | "";
  version: string;
  snaplen: number;
  network: number;
  packets: PcapPacket[];
  fields: PcapField[];
  warnings: string[];
};

export function captureDetails(report: PcapReport) {
  const order = report.byte_order === "little" ? "小端" : "大端";
  return order + "，时间精度为" + (report.time_unit === "ns" ? "纳秒" : "微秒") + "，版本 " + report.version;
}

const SCAN = 16 << 20;
const hex = (n: number, w = 4) => "0x" + n.toString(16).toUpperCase().padStart(w, "0");
const mac = (b: Buffer, o: number) =>
  [...b.subarray(o, o + 6)].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join(":");
const ip = (b: Buffer, o: number) => `${b[o]}.${b[o + 1]}.${b[o + 2]}.${b[o + 3]}`;

const MAGIC: Record<string, ["little" | "big", "µs" | "ns"]> = {
  D4C3B2A1: ["little", "µs"], A1B2C3D4: ["big", "µs"],
  "4D3CB2A1": ["little", "ns"], A1B23C4D: ["big", "ns"],
};

const rd = (b: Buffer, o: number, le: boolean) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));

function firstQuestionName(b: Buffer, start: number, end: number): string | undefined {
  // The first question includes a terminated name followed by QTYPE and QCLASS.
  const out: string[] = [];
  let p = start;
  const limit = Math.min(start + 255, end - 4);
  while (p < limit) {
    const len = b[p];
    if (len === 0) return out.join(".") || ".";
    if (len > 63 || p + 1 + len >= limit) return;
    const label = b.subarray(p + 1, p + 1 + len).toString("latin1");
    if (!/^[a-zA-Z0-9_-]+$/.test(label)) return;
    out.push(label);
    p += 1 + len;
  }
}

export function parsePcap(buf: Buffer): PcapReport {
  const warnings: string[] = [];
  const rep: PcapReport = {
    format: "unknown", parsed: false, byte_order: "", time_unit: "", version: "",
    snaplen: 0, network: 0, packets: [], fields: [], warnings,
  };
  if (!buf || buf.length < 4) { rep.warnings.push("不足 4 字节，无法判定"); return rep; }
  const m = buf.readUInt32BE(0).toString(16).toUpperCase().padStart(8, "0");
  if (m === "0A0D0D0A") {
    rep.format = "pcapng";
    rep.warnings.push("pcapng 本轮只识别未解析，需要 SHB/IDB/EPB 分块读取");
    return rep;
  }
  const magic = MAGIC[m];
  if (!magic) { rep.warnings.push(`非 pcap 全局头，magic=${hex(buf.readUInt32BE(0))}`); return rep; }
  if (buf.length < 24) { rep.format = "pcap"; rep.warnings.push("全局头被截断"); return rep; }

  const le = magic[0] === "little";
  rep.format = "pcap";
  rep.byte_order = magic[0];
  rep.time_unit = magic[1];
  const u16 = (at: number) => le ? buf.readUInt16LE(at) : buf.readUInt16BE(at);
  rep.version = [u16(4), u16(6)].join(".");
  rep.snaplen = rd(buf, 16, le);
  rep.network = rd(buf, 20, le) & 0xffff;
  rep.fields = [
    { field: "version", value: rep.version, offset: 4 },
    { field: "thiszone", value: String(rd(buf, 8, le)), offset: 8 },
    { field: "sigfigs", value: String(rd(buf, 12, le)), offset: 12 },
    { field: "snaplen", value: String(rep.snaplen), offset: 16 },
    { field: "network", value: `${rep.network}（${linkName(rep.network)}）`, offset: 20 },
  ];

  let o = 24, index = 0;
  const limit = Math.min(buf.length, SCAN);
  while (o + 16 <= limit && index < 4096) {
    const cap = rd(buf, o + 8, le), orig = rd(buf, o + 12, le);
    const sec = rd(buf, o, le), fraction = rd(buf, o + 4, le);
    const digits = rep.time_unit === "ns" ? 9 : 6;
    const validTime = fraction < 10 ** digits;
    const p: PcapPacket = {
      index, record_offset: o,
      ts: validTime ? `${sec}.${String(fraction).padStart(digits, "0")}` : "无效",
      captured: cap, original: orig, link: [], notes: [],
    };
    if (!validTime) p.notes.push("时间戳的小数部分超出范围");
    if (cap > orig) p.notes.push("记录长度超过原始长度");
    if (cap > rep.snaplen) p.notes.push("记录长度超过抓包上限");
    if (o + 16 + cap > limit) {
      p.notes.push(`记录长度越界（cap=${cap}），其后停止`);
      rep.packets.push(p);
      break;
    }
    const d = o + 16;
    if (rep.network === 1) {
      if (cap >= 14) {
        const et = buf.readUInt16BE(d + 12);
        p.link = [
          { field: "dst", value: mac(buf, d), offset: d },
          { field: "src", value: mac(buf, d + 6), offset: d + 6 },
          { field: "etype", value: hex(et, 4), offset: d + 12 },
        ];
        let l3 = d + 14, proto = -1, end = d + cap;
        if (et === 0x0800 && cap >= 34) {
          const hlen = (buf[l3] & 0x0f) * 4;
          const total = buf.readUInt16BE(l3 + 2);
          const fragment = (buf.readUInt16BE(l3 + 6) & 0x1fff) !== 0;
          if (hlen < 20 || total < hlen || (buf[l3] >> 4) !== 4) p.notes.push("IPv4 头无效");
          else if (fragment) p.notes.push("非首片，未解析传输层");
          else proto = buf[l3 + 9];
          end = Math.min(end, l3 + total);
          p.net = [
            { field: "version", value: String(buf[l3] >> 4), offset: l3 },
            { field: "src", value: ip(buf, l3 + 12), offset: l3 + 12 },
            { field: "dst", value: ip(buf, l3 + 16), offset: l3 + 16 },
            { field: "proto", value: protoName(buf[l3 + 9]), offset: l3 + 9 },
            { field: "total_length", value: String(buf.readUInt16BE(l3 + 2)), offset: l3 + 2 },
          ];
          l3 += hlen;
        } else if (et === 0x86DD && cap >= 54) {
          if ((buf[l3] >> 4) === 6) proto = buf[l3 + 6];
          end = Math.min(end, l3 + 40 + buf.readUInt16BE(l3 + 4));
          p.net = [
            { field: "next_header", value: protoName(proto), offset: l3 + 6 },
            { field: "payload_length", value: String(buf.readUInt16BE(l3 + 4)), offset: l3 + 4 },
            { field: "src", value: buf.subarray(l3 + 8, l3 + 24).toString("hex"), offset: l3 + 8 },
            { field: "dst", value: buf.subarray(l3 + 24, l3 + 40).toString("hex"), offset: l3 + 24 },
          ];
          l3 += 40;
        }
        if (proto === 6 && l3 + 20 <= end) {
          p.l4 = [
            { field: "sport", value: String(buf.readUInt16BE(l3)), offset: l3 },
            { field: "dport", value: String(buf.readUInt16BE(l3 + 2)), offset: l3 + 2 },
            { field: "seq", value: String(rd(buf, l3 + 4, false)), offset: l3 + 4 },
            { field: "flags", value: hex(buf.readUInt16BE(l3 + 12) & 0x03ff, 3), offset: l3 + 12 },
            { field: "window", value: String(buf.readUInt16BE(l3 + 14)), offset: l3 + 14 },
          ];
        } else if (proto === 17 && l3 + 8 <= end) {
          const dport = buf.readUInt16BE(l3 + 2);
          p.l4 = [
            { field: "sport", value: String(buf.readUInt16BE(l3)), offset: l3 },
            { field: "dport", value: String(dport), offset: l3 + 2 },
            { field: "udp_length", value: String(buf.readUInt16BE(l3 + 4)), offset: l3 + 4 },
          ];
          const udpEnd = Math.min(end, l3 + buf.readUInt16BE(l3 + 4));
          if ((dport === 53 || dport === 5353) && l3 + 8 + 12 <= udpEnd) {
            p.app = [
              { field: "dns_id", value: hex(buf.readUInt16BE(l3 + 8), 4), offset: l3 + 8 },
              { field: "dns_flags", value: hex(buf.readUInt16BE(l3 + 10), 4), offset: l3 + 10 },
            ];
            if (buf.readUInt16BE(l3 + 12) > 0) {
              const name = firstQuestionName(buf, l3 + 20, udpEnd);
              if (name) p.app.push({ field: "qname_labels", value: name, offset: l3 + 20 });
              else p.notes.push("DNS 问题不完整或名称编码不支持");
            }
          }
        } else if (proto === 1 && l3 + 2 <= end) {
          p.l4 = [{ field: "icmp_type", value: String(buf[l3]), offset: l3 },
                  { field: "icmp_code", value: String(buf[l3 + 1]), offset: l3 + 1 }];
        } else if (proto >= 0) p.notes.push(`传输层 ${protoName(proto)} 未展开`);
      } else p.notes.push("链路层不足 14 字节");
    } else p.notes.push(`链路类型 ${rep.network} 未按 Ethernet 解析`);
    rep.packets.push(p);
    o = d + cap;
    index++;
  }
  if (o < buf.length && (index === 4096 || limit < buf.length)) warnings.push("已达读取上限，仅显示文件前部的记录");
  else if (o < buf.length) warnings.push(`文件 ${buf.length}B，解析到 ${o}B 停止（截断或记录不完整）`);
  rep.parsed = true;
  return rep;
}

const protoName = (n: number) => ({ 1: "ICMP", 6: "TCP", 17: "UDP", 58: "IPv6-ICMP" }[n] ?? `proto ${n}`);
const linkName = (n: number) =>
  ({ 0: "BSD loopback", 1: "Ethernet", 105: "IEEE 802.11", 113: "Linux SLL" }[n] ?? "非 Ethernet");
