import { open, type FileHandle } from "node:fs/promises";

/**
 * A reader of the «MaxMind DB» file format (version 2.0) — the format the
 * offline IP → city database comes in.
 *
 * It never loads the file: a lookup walks the search tree with a few dozen
 * small reads at known offsets and decodes one record, so the 120 MB file
 * costs no memory in the sign-in path. Format reference:
 * https://maxmind.github.io/MaxMind-DB/
 */

export type MmdbValue =
  | string
  | number
  | bigint
  | boolean
  | Buffer
  | MmdbValue[]
  | { [key: string]: MmdbValue };

const MARKER = Buffer.concat([Buffer.from([0xab, 0xcd, 0xef]), Buffer.from("MaxMind.com", "latin1")]);
const PAGE = 4096;
/** Records nest maps and arrays a few levels deep; anything deeper is a damaged file. */
const MAX_DEPTH = 32;

/** The 4 or 16 bytes of an address written the usual way; null when it is not one. */
export function ipBytes(address: string): Buffer | null {
  const text = address.trim();
  if (text.includes(":")) return ipv6Bytes(text);
  return ipv4Bytes(text);
}

function ipv4Bytes(text: string): Buffer | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const out = Buffer.alloc(4);
  for (let i = 0; i < 4; i += 1) {
    const part = parts[i]!;
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out[i] = n;
  }
  return out;
}

function ipv6Bytes(text: string): Buffer | null {
  let source = text;
  const zone = source.indexOf("%");
  if (zone >= 0) source = source.slice(0, zone);
  // A dotted tail («::ffff:1.2.3.4») stands for the last two groups.
  let tail: Buffer | null = null;
  if (source.includes(".")) {
    const cut = source.lastIndexOf(":");
    tail = ipv4Bytes(source.slice(cut + 1));
    if (!tail) return null;
    source = `${source.slice(0, cut + 1)}0:0`;
  }
  const halves = source.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    for (const g of part.split(":")) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = groups(halves[0]!);
  const rest = halves.length === 2 ? groups(halves[1]!) : [];
  if (!head || !rest) return null;
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...new Array<number>(halves.length === 2 ? missing : 0).fill(0), ...rest];
  const out = Buffer.alloc(16);
  all.forEach((g, i) => out.writeUInt16BE(g, i * 2));
  if (tail) tail.copy(out, 12);
  return out;
}

export class MmdbFile {
  private ipv4Start: number | null = null;

  private constructor(
    private readonly handle: FileHandle,
    readonly nodeCount: number,
    readonly recordSize: number,
    readonly ipVersion: 4 | 6,
    readonly buildEpoch: number,
    private readonly treeBytes: number,
    private readonly dataEnd: number,
  ) {}

  static async open(file: string): Promise<MmdbFile> {
    const handle = await open(file, "r");
    try {
      const { size } = await handle.stat();
      const tail = Buffer.alloc(Math.min(size, 128 * 1024));
      await handle.read(tail, 0, tail.length, size - tail.length);
      const at = tail.lastIndexOf(MARKER);
      if (at < 0) throw new Error("not a MaxMind DB file: no metadata block");
      const metaStart = size - tail.length + at + MARKER.length;
      // The metadata block is a record like any other; its pointers (none in practice) would count from its own start.
      const probe = new MmdbFile(handle, 0, 0, 4, 0, 0, size);
      const meta = (await probe.decode(new Pages(handle, size), metaStart, metaStart, 0)).value;
      if (typeof meta !== "object" || meta === null || Array.isArray(meta) || Buffer.isBuffer(meta)) {
        throw new Error("not a MaxMind DB file: unreadable metadata");
      }
      const nodeCount = Number(meta["node_count"]);
      const recordSize = Number(meta["record_size"]);
      const ipVersion = Number(meta["ip_version"]);
      if (!Number.isInteger(nodeCount) || nodeCount <= 0) throw new Error("MaxMind DB: bad node count");
      if (recordSize !== 24 && recordSize !== 28 && recordSize !== 32) throw new Error(`MaxMind DB: unsupported record size ${recordSize}`);
      if (ipVersion !== 4 && ipVersion !== 6) throw new Error(`MaxMind DB: unsupported IP version ${ipVersion}`);
      const treeBytes = (nodeCount * recordSize * 2) / 8;
      if (treeBytes + 16 > size) throw new Error("MaxMind DB: the search tree does not fit the file");
      return new MmdbFile(handle, nodeCount, recordSize, ipVersion, Number(meta["build_epoch"] ?? 0), treeBytes, size - tail.length + at);
    } catch (err) {
      await handle.close().catch(() => {});
      throw err;
    }
  }

  close(): Promise<void> {
    return this.handle.close();
  }

  /** The record stored for the address, or null when the database has none (or the text is not an address). */
  async lookup(address: string): Promise<MmdbValue | null> {
    let bytes = ipBytes(address);
    if (!bytes) return null;
    // An IPv4 address written inside IPv6 («::ffff:a.b.c.d») is that IPv4 address.
    if (bytes.length === 16 && bytes.subarray(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
      bytes = bytes.subarray(12);
    }
    let node = 0;
    if (bytes.length === 4 && this.ipVersion === 6) node = await this.ipv4StartNode();
    else if (bytes.length === 16 && this.ipVersion === 4) return null;

    const bits = bytes.length * 8;
    for (let i = 0; i < bits && node < this.nodeCount; i += 1) {
      const bit = (bytes[i >> 3]! >> (7 - (i & 7))) & 1;
      node = await this.child(node, bit);
    }
    if (node <= this.nodeCount) return null; // equal: «no data»; smaller: the tree is deeper than the address (damaged)
    const dataStart = this.treeBytes + 16;
    const offset = node - this.nodeCount + this.treeBytes;
    if (offset < dataStart || offset >= this.dataEnd) throw new Error("MaxMind DB: record pointer outside the data section");
    return (await this.decode(new Pages(this.handle, this.dataEnd), offset, dataStart, 0)).value;
  }

  /** In a database of IPv6 addresses the IPv4 ones live under 96 zero bits. */
  private async ipv4StartNode(): Promise<number> {
    if (this.ipv4Start !== null) return this.ipv4Start;
    let node = 0;
    for (let i = 0; i < 96 && node < this.nodeCount; i += 1) node = await this.child(node, 0);
    this.ipv4Start = node;
    return node;
  }

  private async child(node: number, bit: number): Promise<number> {
    const width = this.recordSize / 4; // bytes per node: 6, 7 or 8
    const b = Buffer.alloc(width);
    const { bytesRead } = await this.handle.read(b, 0, width, node * width);
    if (bytesRead !== width) throw new Error("MaxMind DB: short read in the search tree");
    if (this.recordSize === 24) return bit ? b.readUIntBE(3, 3) : b.readUIntBE(0, 3);
    if (this.recordSize === 28) {
      return bit ? ((b[3]! & 0x0f) << 24) + b.readUIntBE(4, 3) : ((b[3]! & 0xf0) << 20) + b.readUIntBE(0, 3);
    }
    return bit ? b.readUInt32BE(4) : b.readUInt32BE(0);
  }

  /**
   * Decodes one value at `pos`. `base` is where pointer offsets count from
   * (the start of the data section). Returns the value and the position
   * right after it.
   */
  private async decode(pages: Pages, pos: number, base: number, depth: number): Promise<{ value: MmdbValue; next: number }> {
    if (depth > MAX_DEPTH) throw new Error("MaxMind DB: record nested too deep");
    const control = (await pages.bytes(pos, 1))[0]!;
    pos += 1;
    let type = control >> 5;

    if (type === 1) {
      // Pointer: the value lives elsewhere; reading goes on after the pointer itself.
      const klass = (control >> 3) & 3;
      const b = await pages.bytes(pos, klass + 1);
      pos += klass + 1;
      const low = control & 7;
      let target: number;
      if (klass === 0) target = (low << 8) + b[0]!;
      else if (klass === 1) target = (low << 16) + b.readUIntBE(0, 2) + 2048;
      else if (klass === 2) target = (low << 24) + b.readUIntBE(0, 3) + 526336;
      else target = b.readUInt32BE(0);
      const pointed = await this.decode(pages, base + target, base, depth + 1);
      return { value: pointed.value, next: pos };
    }

    if (type === 0) {
      type = 7 + (await pages.bytes(pos, 1))[0]!;
      pos += 1;
    }
    let size = control & 0x1f;
    if (size === 29) {
      size = 29 + (await pages.bytes(pos, 1))[0]!;
      pos += 1;
    } else if (size === 30) {
      size = 285 + (await pages.bytes(pos, 2)).readUIntBE(0, 2);
      pos += 2;
    } else if (size === 31) {
      size = 65821 + (await pages.bytes(pos, 3)).readUIntBE(0, 3);
      pos += 3;
    }

    switch (type) {
      case 2: // UTF-8 text
        return { value: (await pages.bytes(pos, size)).toString("utf8"), next: pos + size };
      case 3: // double
        if (size !== 8) throw new Error("MaxMind DB: a double must take 8 bytes");
        return { value: (await pages.bytes(pos, 8)).readDoubleBE(0), next: pos + 8 };
      case 4: // bytes
        return { value: Buffer.from(await pages.bytes(pos, size)), next: pos + size };
      case 5: // uint16
      case 6: // uint32
        if (size > 4) throw new Error("MaxMind DB: integer too long");
        return { value: size === 0 ? 0 : (await pages.bytes(pos, size)).readUIntBE(0, size), next: pos + size };
      case 8: {
        // int32: fewer than four bytes hold a non-negative number
        if (size > 4) throw new Error("MaxMind DB: integer too long");
        if (size === 0) return { value: 0, next: pos };
        const b = await pages.bytes(pos, size);
        return { value: size === 4 ? b.readInt32BE(0) : b.readUIntBE(0, size), next: pos + size };
      }
      case 9: // uint64
      case 10: {
        // uint128
        if (size > 16) throw new Error("MaxMind DB: integer too long");
        let n = 0n;
        for (const byte of await pages.bytes(pos, size)) n = (n << 8n) | BigInt(byte);
        return { value: n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n, next: pos + size };
      }
      case 7: {
        // map: `size` pairs of key and value
        const map: { [key: string]: MmdbValue } = {};
        for (let i = 0; i < size; i += 1) {
          const key = await this.decode(pages, pos, base, depth + 1);
          if (typeof key.value !== "string") throw new Error("MaxMind DB: a map key must be text");
          const value = await this.decode(pages, key.next, base, depth + 1);
          map[key.value] = value.value;
          pos = value.next;
        }
        return { value: map, next: pos };
      }
      case 11: {
        // array of `size` values
        const list: MmdbValue[] = [];
        for (let i = 0; i < size; i += 1) {
          const item = await this.decode(pages, pos, base, depth + 1);
          list.push(item.value);
          pos = item.next;
        }
        return { value: list, next: pos };
      }
      case 14: // boolean: the size field is the value
        return { value: size !== 0, next: pos };
      case 15: // float
        if (size !== 4) throw new Error("MaxMind DB: a float must take 4 bytes");
        return { value: (await pages.bytes(pos, 4)).readFloatBE(0), next: pos + 4 };
      default:
        throw new Error(`MaxMind DB: unknown value type ${type}`);
    }
  }
}

/** Reads of one lookup, a page at a time: a record and the texts it points to sit close together. */
class Pages {
  private readonly pages = new Map<number, Buffer>();

  constructor(
    private readonly handle: FileHandle,
    private readonly limit: number,
  ) {}

  async bytes(pos: number, length: number): Promise<Buffer> {
    if (length === 0) return Buffer.alloc(0);
    if (pos < 0 || pos + length > this.limit) throw new Error("MaxMind DB: read outside the file");
    const first = Math.floor(pos / PAGE);
    const last = Math.floor((pos + length - 1) / PAGE);
    if (first === last) {
      const page = await this.page(first);
      return page.subarray(pos - first * PAGE, pos - first * PAGE + length);
    }
    const parts: Buffer[] = [];
    for (let index = first; index <= last; index += 1) parts.push(await this.page(index));
    const joined = Buffer.concat(parts);
    return joined.subarray(pos - first * PAGE, pos - first * PAGE + length);
  }

  private async page(index: number): Promise<Buffer> {
    const known = this.pages.get(index);
    if (known) return known;
    const start = index * PAGE;
    const length = Math.min(PAGE, this.limit - start);
    const page = Buffer.alloc(length);
    const { bytesRead } = await this.handle.read(page, 0, length, start);
    if (bytesRead !== length) throw new Error("MaxMind DB: short read");
    this.pages.set(index, page);
    return page;
  }
}
