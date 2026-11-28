/**
 * Writes a small file in the «MaxMind DB» format, so the reader can be tested
 * without the real 120 MB database. Written from the format description
 * (https://maxmind.github.io/MaxMind-DB/), independently of the reader.
 *
 * A network is given as «a.b.c.d/len» or «hhhh:…/len»; its record is any
 * value built with the helpers below. Addresses outside every network get
 * the «no data» answer.
 */
import { ipBytes } from "../lib/mmdb";

// ---------------------------------------------------------------- values

type Encoded = { bytes: Buffer };

/** Control byte(s) of a value: the type, then the payload size in its short or extended form. */
function control(type: number, size: number): Buffer {
  const head: number[] = [];
  const sizeField = size < 29 ? size : size < 285 ? 29 : size < 65821 ? 30 : 31;
  if (type <= 7) head.push((type << 5) | sizeField);
  else head.push(sizeField, type - 7); // an «extended» type: the type number follows in its own byte
  if (sizeField === 29) head.push(size - 29);
  else if (sizeField === 30) head.push(((size - 285) >> 8) & 0xff, (size - 285) & 0xff);
  else if (sizeField === 31) head.push(((size - 65821) >> 16) & 0xff, ((size - 65821) >> 8) & 0xff, (size - 65821) & 0xff);
  return Buffer.from(head);
}

/** Big-endian bytes of a non-negative whole number without leading zero bytes (zero takes no bytes). */
function wholeNumber(n: number | bigint): Buffer {
  let value = BigInt(n);
  const out: number[] = [];
  while (value > 0n) {
    out.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  return Buffer.from(out);
}

export const mm = {
  text(value: string): Encoded {
    const payload = Buffer.from(value, "utf8");
    return { bytes: Buffer.concat([control(2, payload.length), payload]) };
  },
  double(value: number): Encoded {
    const payload = Buffer.alloc(8);
    payload.writeDoubleBE(value);
    return { bytes: Buffer.concat([control(3, 8), payload]) };
  },
  bytes(value: Buffer): Encoded {
    return { bytes: Buffer.concat([control(4, value.length), value]) };
  },
  uint16(value: number): Encoded {
    const payload = wholeNumber(value);
    return { bytes: Buffer.concat([control(5, payload.length), payload]) };
  },
  uint32(value: number): Encoded {
    const payload = wholeNumber(value);
    return { bytes: Buffer.concat([control(6, payload.length), payload]) };
  },
  int32(value: number): Encoded {
    const payload = Buffer.alloc(4);
    payload.writeInt32BE(value);
    return { bytes: Buffer.concat([control(8, 4), payload]) };
  },
  uint64(value: number | bigint): Encoded {
    const payload = wholeNumber(value);
    return { bytes: Buffer.concat([control(9, payload.length), payload]) };
  },
  boolean(value: boolean): Encoded {
    return { bytes: control(14, value ? 1 : 0) }; // the size field is the value
  },
  float(value: number): Encoded {
    const payload = Buffer.alloc(4);
    payload.writeFloatBE(value);
    return { bytes: Buffer.concat([control(15, 4), payload]) };
  },
  map(entries: Record<string, Encoded>): Encoded {
    const keys = Object.keys(entries);
    return { bytes: Buffer.concat([control(7, keys.length), ...keys.flatMap((k) => [mm.text(k).bytes, entries[k]!.bytes])]) };
  },
  list(items: Encoded[]): Encoded {
    return { bytes: Buffer.concat([control(11, items.length), ...items.map((i) => i.bytes)]) };
  },
  /**
   * A pointer to a value stored earlier in the data section, at `offset` from
   * its start. The shortest of the four pointer sizes that fits is used unless
   * `size` forces one.
   */
  pointer(offset: number, size?: 0 | 1 | 2 | 3): Encoded {
    const klass = size ?? (offset < 2048 ? 0 : offset < 526336 ? 1 : offset < 134744064 ? 2 : 3);
    if (klass === 0) return { bytes: Buffer.from([0x20 | (offset >> 8), offset & 0xff]) };
    if (klass === 1) {
      const v = offset - 2048;
      return { bytes: Buffer.from([0x28 | (v >> 16), (v >> 8) & 0xff, v & 0xff]) };
    }
    if (klass === 2) {
      const v = offset - 526336;
      return { bytes: Buffer.from([0x30 | (v >> 24), (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]) };
    }
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(offset);
    return { bytes: Buffer.concat([Buffer.from([0x38]), payload]) };
  },
};

// ---------------------------------------------------------------- the file

export type MmdbFixtureOptions = {
  recordSize: 24 | 28 | 32;
  ipVersion: 4 | 6;
  /** Values stored at the start of the data section, to be pointed at; `shared(i)` gives the pointer to the i-th. */
  shared?: Encoded[];
  networks: { cidr: string; record: (shared: (index: number) => Encoded) => Encoded }[];
  buildEpoch?: number;
};

type TrieNode = { children: [TrieNode | number | null, TrieNode | number | null]; id: number };

export function buildMmdb(options: MmdbFixtureOptions): Buffer {
  // ---- data section: the shared values first, then one record per network
  const chunks: Buffer[] = [];
  let dataLength = 0;
  const put = (value: Encoded): number => {
    const at = dataLength;
    chunks.push(value.bytes);
    dataLength += value.bytes.length;
    return at;
  };
  const sharedOffsets = (options.shared ?? []).map(put);
  const shared = (index: number): Encoded => mm.pointer(sharedOffsets[index]!);

  // ---- search tree
  const root: TrieNode = { children: [null, null], id: 0 };
  const nodes: TrieNode[] = [root];
  for (const network of options.networks) {
    const [address, lengthText] = network.cidr.split("/");
    let bytes = ipBytes(address!);
    if (!bytes) throw new Error(`fixture: bad network ${network.cidr}`);
    let length = Number(lengthText);
    if (bytes.length === 4 && options.ipVersion === 6) {
      // IPv4 lives under 96 zero bits in a database of IPv6 addresses.
      bytes = Buffer.concat([Buffer.alloc(12), bytes]);
      length += 96;
    }
    if (bytes.length === 16 && options.ipVersion === 4) throw new Error("fixture: an IPv6 network in an IPv4 database");
    const offset = put(network.record(shared));
    let node = root;
    for (let i = 0; i < length; i += 1) {
      const bit = ((bytes[i >> 3]! >> (7 - (i & 7))) & 1) as 0 | 1;
      if (i === length - 1) {
        if (node.children[bit] !== null) throw new Error(`fixture: ${network.cidr} overlaps another network`);
        node.children[bit] = offset; // a number marks «a record at this data offset»
        break;
      }
      let next = node.children[bit];
      if (typeof next === "number") throw new Error(`fixture: ${network.cidr} lies inside another network`);
      if (next === null) {
        next = { children: [null, null], id: nodes.length };
        nodes.push(next);
        node.children[bit] = next;
      }
      node = next;
    }
  }

  const nodeCount = nodes.length;
  const recordValue = (child: TrieNode | number | null): number => {
    if (child === null) return nodeCount; // «no data»
    if (typeof child === "number") return nodeCount + 16 + child; // a record: counted past the 16-byte separator
    return child.id;
  };
  const width = options.recordSize / 4;
  const tree = Buffer.alloc(nodeCount * width);
  for (const node of nodes) {
    const [left, right] = [recordValue(node.children[0]), recordValue(node.children[1])];
    const at = node.id * width;
    if (options.recordSize === 24) {
      tree.writeUIntBE(left, at, 3);
      tree.writeUIntBE(right, at + 3, 3);
    } else if (options.recordSize === 28) {
      // 3 bytes of the left record, a byte shared by the top four bits of each, 3 bytes of the right record
      tree.writeUIntBE(left & 0xffffff, at, 3);
      tree[at + 3] = (((left >> 24) & 0x0f) << 4) | ((right >> 24) & 0x0f);
      tree.writeUIntBE(right & 0xffffff, at + 4, 3);
    } else {
      tree.writeUInt32BE(left, at);
      tree.writeUInt32BE(right, at + 4);
    }
  }

  const metadata = mm.map({
    binary_format_major_version: mm.uint16(2),
    binary_format_minor_version: mm.uint16(0),
    build_epoch: mm.uint64(options.buildEpoch ?? 1_790_000_000),
    database_type: mm.text("Test-City"),
    description: mm.map({ en: mm.text("a hand-made test database") }),
    ip_version: mm.uint16(options.ipVersion),
    languages: mm.list([mm.text("en")]),
    node_count: mm.uint32(nodeCount),
    record_size: mm.uint16(options.recordSize),
  });

  return Buffer.concat([
    tree,
    Buffer.alloc(16), // separator between the tree and the data
    ...chunks,
    Buffer.from([0xab, 0xcd, 0xef]),
    Buffer.from("MaxMind.com", "latin1"),
    metadata.bytes,
  ]);
}
