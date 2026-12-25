/**
 * Minimal ZIP reader/writer, stored (uncompressed) entries only: photos are already compressed. One
 * file is held in memory at a time. Opens with any unzip tool.
 * shortcut: no ZIP64 — 65,535 files / 4 GB per backup; add it if a wardrobe outgrows that.
 */
export interface ByteWriter {
  write(bytes: Uint8Array): Promise<void>;
}
export interface ByteReader {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}
export interface ZipEntry {
  name: string;
  size: number;
  crc: number;
  offset: number;
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Little-endian record: each field is [byteWidth, value]. */
function record(fields: [2 | 4, number][]): Uint8Array {
  const out = new Uint8Array(fields.reduce((n, [w]) => n + w, 0));
  const v = new DataView(out.buffer);
  let at = 0;
  for (const [width, value] of fields) {
    if (width === 2) v.setUint16(at, value, true);
    else v.setUint32(at, value, true);
    at += width;
  }
  return out;
}

export const MAX_ZIP_BYTES = 0xffffffff;

export class ZipWriter {
  private entries: ZipEntry[] = [];
  private offset = 0;
  constructor(private readonly out: ByteWriter) {}

  private async emit(bytes: Uint8Array): Promise<void> {
    await this.out.write(bytes);
    this.offset += bytes.length;
    if (this.offset > MAX_ZIP_BYTES) throw new Error('Backup is larger than 4 GB.');
  }

  async add(name: string, data: Uint8Array): Promise<void> {
    if (this.entries.length >= 0xffff) throw new Error('Too many files for one backup.');
    const nameBytes = new TextEncoder().encode(name);
    const e: ZipEntry = { name, size: data.length, crc: crc32(data), offset: this.offset };
    await this.emit(record([
      [4, 0x04034b50], [2, 20], [2, 0x800], [2, 0], [4, 0], [4, e.crc], [4, e.size], [4, e.size], [2, nameBytes.length], [2, 0],
    ]));
    await this.emit(nameBytes);
    await this.emit(data);
    this.entries.push(e);
  }

  async finish(): Promise<void> {
    const start = this.offset;
    for (const e of this.entries) {
      const nameBytes = new TextEncoder().encode(e.name);
      await this.emit(record([
        [4, 0x02014b50], [2, 20], [2, 20], [2, 0x800], [2, 0], [4, 0], [4, e.crc], [4, e.size], [4, e.size],
        [2, nameBytes.length], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, e.offset],
      ]));
      await this.emit(nameBytes);
    }
    const length = this.offset - start;
    await this.emit(record([
      [4, 0x06054b50], [2, 0], [2, 0], [2, this.entries.length], [2, this.entries.length], [4, length], [4, start], [2, 0],
    ]));
  }
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const BAD = 'This file is not a complete thwear backup.';

export async function readZipEntries(r: ByteReader): Promise<Map<string, ZipEntry>> {
  if (r.size < 22) throw new Error(BAD);
  const end = view(await r.read(r.size - 22, 22));
  if (end.byteLength < 22 || end.getUint32(0, true) !== 0x06054b50) throw new Error(BAD);
  const count = end.getUint16(10, true);
  const length = end.getUint32(12, true);
  const start = end.getUint32(16, true);
  if (start + length > r.size) throw new Error(BAD);
  const dir = await r.read(start, length);
  const d = view(dir);
  const out = new Map<string, ZipEntry>();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dir.length || d.getUint32(at, true) !== 0x02014b50) throw new Error(BAD);
    if (d.getUint16(at + 10, true) !== 0) throw new Error('Compressed archives are not supported.');
    const nameLength = d.getUint16(at + 28, true);
    const name = new TextDecoder().decode(dir.subarray(at + 46, at + 46 + nameLength));
    out.set(name, { name, crc: d.getUint32(at + 16, true), size: d.getUint32(at + 24, true), offset: d.getUint32(at + 42, true) });
    at += 46 + nameLength + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
  }
  return out;
}

/** Read one entry and verify its checksum. */
export async function readZipEntry(r: ByteReader, e: ZipEntry): Promise<Uint8Array> {
  const header = view(await r.read(e.offset, 30));
  if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw new Error(BAD);
  const data = await r.read(e.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true), e.size);
  if (data.length !== e.size || crc32(data) !== e.crc) throw new Error(`Backup is corrupt: ${e.name} failed its checksum.`);
  return data;
}
