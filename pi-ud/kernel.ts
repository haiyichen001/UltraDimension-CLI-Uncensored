import { readFileSync } from "node:fs";

export type Kernel = {
  version: number;
  note: string;
  entropy: {
    head_bytes: number;
    scan_bytes: number;
    block_bytes: number;
    max_points: number;
    probe_high_bits: number;
    probe_low_bits: number;
    triage_window_bytes: number;
    triage_packer_hint_bits: number;
    packer_ratio: { high: number; low: number; min_blocks: number };
    basis: string;
  };
  macho: {
    rule: string;
    magics: { name: string; be_bytes: string; le_bytes: string; alias?: string }[];
    fat: { min_arch_offset: number; max_arches: number; wide_magic: string };
    cputypes: Record<string, string>;
    unverified: string;
  };
  elf: {
    class_offset: number;
    endian_offset: number;
    hdr_size: Record<string, number>;
    header_offsets: Record<string, Record<string, number>>;
    machines: Record<string, string>;
    unverified: string;
  };
  pe: {
    optional_header: Record<string, number>;
    data_directories: string[];
    machines: Record<string, string>;
    basis: string;
  };
  dex: {
    checksum_offset: number;
    signature_offset: number;
    sha_coverage_from: number;
    adler_coverage_from: number;
    min_header: number;
    rule: string;
  };
  zip: {
    local_crc_offset: number;
    central_crc_offset: number;
    local_gp_offset: number;
    central_gp_offset: number;
    gp_data_descriptor: number;
    gp_encrypted: number;
    rule: string;
  };
  output: {
    max_chars: number;
    strings_max: number;
    strings_inline: number;
    utf16_inline: number;
    entropy_samples: number;
  };
};

// Standalone installs and the npm bundle ship the same data file.
export const K: Kernel = JSON.parse(readFileSync(new URL("./kernel.json", import.meta.url), "utf8"));
/** 十进制字符串键 → 数值键（表在 JSON 里保持字符串键，消费端转数值）。 */
export const numMap = (m: Record<string, string>): Record<number, string> =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [Number(k), v]));

/** 给输出行用的阈值说明，公式随数据走，不再手写。 */
export function entropyBasisLine(): string {
  const e = K.entropy;
  return `阈值 HIGH=${e.probe_high_bits}=${e.probe_high_bits / 8}×8、LOW=${e.probe_low_bits}=${e.probe_low_bits / 8}×8（内核 ${K.version}）`;
}
