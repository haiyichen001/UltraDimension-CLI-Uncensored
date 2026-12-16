// 字节层与格式识别。侦察层与改写层共用同一套偏移口径，避免两侧口径漂移。
// 只读函数，不写盘、不联网；Mach-O 魔数/cputype 取自 kernel.ts 唯一参数源。
import { K } from "./kernel.ts";

const machoMagic = (name: string) => {
  const g = K.macho.magics.find((x) => x.name === name);
  if (!g) throw new Error(`kernel.json 缺 Mach-O 魔数：${name}`);
  return { be: parseInt(g.be_bytes, 16), le: parseInt(g.le_bytes, 16) };
};
const M32 = machoMagic("Mach-O32");
const M64 = machoMagic("Mach-O64");
const MF32 = machoMagic("Mach-O-fat32");
const MACHO_CPU = new Set(Object.keys(K.macho.cputypes).map(Number));


export type Kind = "elf" | "pe" | "macho" | "fat" | "zip" | "dex" | "class" | "wasm" | "pcap" | "pcapng" | "png" | "pdf" | "generic";
export type Format = { kind: Kind; bits: 0 | 32 | 64; le: boolean; sub: string };

export function rd(b: Buffer, p: number, n: 1 | 2 | 4 | 8, le: boolean): number {
  if (!b || p < 0 || p + n > b.length) return NaN;
  if (n === 1) return b[p];
  if (n === 2) return le ? b.readUInt16LE(p) : b.readUInt16BE(p);
  if (n === 4) return le ? b.readUInt32LE(p) : b.readUInt32BE(p);
  return Number(le ? b.readBigUInt64LE(p) : b.readBigUInt64BE(p));
}

export function wr(b: Buffer, p: number, v: number, n: 1 | 2 | 4 | 8, le: boolean): boolean {
  if (!b || p < 0 || p + n > b.length || !Number.isFinite(v)) return false;
  if (n === 1) b[p] = v & 0xff;
  else if (n === 2) (le ? b.writeUInt16LE(v >>> 0, p) : b.writeUInt16BE(v >>> 0, p));
  else if (n === 4) (le ? b.writeUInt32LE(v >>> 0, p) : b.writeUInt32BE(v >>> 0, p));
  else (le ? b.writeBigUInt64LE(BigInt(Math.trunc(v)), p) : b.writeBigUInt64BE(BigInt(Math.trunc(v)), p));
  return true;
}

export const hx = (v: number | bigint, n: number) => v.toString(16).toUpperCase().padStart(n * 2, "0");

export const span = (b: Buffer, p: number, n: number) =>
  !b || p < 0 || p + n > b.length ? "" : b.subarray(p, p + n).toString("hex").toUpperCase();

/** 定长 ASCII，遇 0 截断；max 限制长度，用于节名与库名。 */
export const text = (b: Buffer, p: number, max = 96) => {
  if (!b || p < 0 || p >= b.length) return "";
  let i = p, out = "";
  while (i < b.length && i - p < max && b[i] !== 0) out += String.fromCharCode(b[i++]);
  return out;
};

const BE = (b: Buffer) => (b.length >= 4 ? b.readUInt32BE(0) : -1);

export function captureHeader(b: Buffer) {
  const magic = BE(b);
  if (magic === 0x0a0d0d0a) {
    const order = rd(b, 8, 4, false);
    const endian = order === 0x4d3c2b1a ? "little" : order === 0x1a2b3c4d ? "big" : undefined;
    return { format: "pcapng", endian } as const;
  }
  if ([0xa1b2c3d4, 0xd4c3b2a1, 0xa1b23c4d, 0x4d3cb2a1].includes(magic))
    return { format: "pcap", endian: b[0] === 0xa1 ? "big" : "little" } as const;
}

/** 只看头部字节给出格式、位宽与字节序；读不出来的不猜。 */
export function identify(b: Buffer): Format {
  const out: Format = { kind: "generic", bits: 0, le: true, sub: "" };
  if (!b || b.length < 4) return out;
  if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) {
    out.kind = "elf";
    out.bits = b[4] === 2 ? 64 : 32;
    out.le = b[5] !== 2;
    out.sub = "ELF" + (b[4] === 2 ? "64" : "32") + (out.le ? " 小端" : " 大端");
    return out;
  }
  if (b[0] === 0x4d && b[1] === 0x5a) {
    out.kind = "pe";
    out.sub = "MZ/PE";
    const nt = rd(b, 0x3c, 4, true);
    if (nt > 0 && nt + 26 < b.length && b[nt] === 0x50 && b[nt + 1] === 0x45) {
      out.bits = rd(b, nt + 24, 2, true) === 0x20b ? 64 : 32;
      out.sub = (out.bits === 64 ? "PE32+" : "PE32") + " 小端";
    }
    return out;
  }
  const m = BE(b);
  if (m === M32.be || m === M64.be) {
    out.kind = "macho";
    out.bits = m === M64.be ? 64 : 32;
    out.le = false;
    out.sub = "Mach-O" + out.bits + " 大端";
    return out;
  }
  if (m === M32.le || m === M64.le) {
    out.kind = "macho";
    out.bits = m === M64.le ? 64 : 32;
    out.le = true;
    out.sub = "Mach-O" + out.bits + " 小端";
    return out;
  }
  if (m === MF32.be || m === MF32.le) {
    // 0xcafebabe 同名两用：Mach-O 胖二进制在 8 放 cputype，Java class 在 8 放常量池计数+首标签。
    const v = rd(b, 8, 4, m === MF32.le);
    const cputype = MACHO_CPU.has(v >>> 0);
    const cphead = v >>> 16 >= 2 && ((v >>> 8) & 0xff) >= 0x01 && ((v >>> 8) & 0xff) <= 0x13;
    const major = rd(b, 6, 2, false);
    const java = m === MF32.be && major >= 45 && (v >>> 16) >= 1;
    out.kind = m === MF32.be && !cputype && (cphead || java) ? "class" : "fat";
    if (out.kind === "fat") {
      out.le = m === MF32.le;
      out.sub = "通用二进制容器 " + rd(b, 4, 4, out.le) + " 架构";
      return out;
    }
    out.le = false;
    out.sub = "Java class";
    return out;
  }
  if (m === 0x504b0304 || m === 0x504b0506) {
    out.kind = "zip";
    out.sub = "ZIP 容器";
    return out;
  }
  if (b[0] === 0x64 && b[1] === 0x65 && b[2] === 0x78 && b[3] === 0x0a) {
    out.kind = "dex";
    out.sub = "DEX " + text(b, 4, 5);
    return out;
  }
  if (b[0] === 0x00 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d) {
    out.kind = "wasm";
    out.sub = "WebAssembly";
    return out;
  }
  const capture = captureHeader(b);
  if (capture) {
    out.kind = capture.format;
    out.le = capture.endian === "little";
    out.sub = out.kind + " " + (out.le ? "小端" : capture.endian ? "大端" : "字节序未确认");
    return out;
  }
  if (m === 0x89504e47) {
    out.kind = "png";
    out.sub = "PNG";
    return out;
  }
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) {
    out.kind = "pdf";
    out.sub = "PDF";
    return out;
  }
  return out;
}
