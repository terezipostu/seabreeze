/**
 * The reader of the city database, checked on small files written by
 * `test/mmdb-fixture.ts` — once for each of the three record sizes the format
 * allows.
 *
 * Networks of the fixture (a database of IPv6 addresses, so the IPv4 ones sit
 * under 96 zero bits):
 *
 *   network            | city            | country
 *   -------------------+-----------------+---------
 *   94.20.0.0/16       | Baku            | AZ   ← the country is stored once and both
 *   5.197.128.0/17     | Sumqayit        | AZ   ← cities point at it, as the real file does
 *   8.8.8.0/24         | Mountain View   | US   + one value of every type the format has
 *   2a02:6b8::/32      | Moscow          | RU
 *
 * Every other address has no record.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MmdbFile, ipBytes } from "./mmdb";
import { buildMmdb, mm, type MmdbFixtureOptions } from "../test/mmdb-fixture";

/** 300 characters: longer than the one-byte size form reaches (284). */
const LONG_TEXT = "uzun mətn ".repeat(30);
/** 70 000 bytes: needs the three-byte size form (from 65 821). */
const HUGE = Buffer.alloc(70_000, 0x5a);

const AZ = mm.map({ iso_code: mm.text("AZ"), names: mm.map({ en: mm.text("Azerbaijan") }) });

function fixture(recordSize: 24 | 28 | 32, ipVersion: 4 | 6): MmdbFixtureOptions {
  const city = (name: string) => mm.map({ names: mm.map({ en: mm.text(name) }) });
  const networks: MmdbFixtureOptions["networks"] = [
    { cidr: "94.20.0.0/16", record: (shared) => mm.map({ city: city("Baku"), country: shared(0) }) },
    { cidr: "5.197.128.0/17", record: (shared) => mm.map({ city: city("Sumqayit"), country: shared(0) }) },
    {
      cidr: "8.8.8.0/24",
      record: () =>
        mm.map({
          city: city("Mountain View"),
          country: mm.map({ iso_code: mm.text("US") }),
          every: mm.map({
            text: mm.text("şəhər"),
            long: mm.text(LONG_TEXT),
            empty: mm.text(""),
            double: mm.double(-0.125),
            float: mm.float(1.5),
            u16: mm.uint16(65535),
            u32: mm.uint32(4294967295),
            zero: mm.uint32(0),
            i32: mm.int32(-42),
            u64: mm.uint64(1_790_000_000),
            beyond: mm.uint64(2n ** 60n),
            yes: mm.boolean(true),
            no: mm.boolean(false),
            list: mm.list([mm.text("a"), mm.uint16(2), mm.list([])]),
            raw: mm.bytes(Buffer.from([1, 2, 3])),
            huge: mm.bytes(HUGE),
          }),
        }),
    },
  ];
  if (ipVersion === 6) networks.push({ cidr: "2a02:6b8::/32", record: () => mm.map({ city: city("Moscow"), country: mm.map({ iso_code: mm.text("RU") }) }) });
  return { recordSize, ipVersion, shared: [AZ], networks, buildEpoch: 1_790_000_000 };
}

let dir = "";
const opened: MmdbFile[] = [];

async function openFixture(name: string, bytes: Buffer): Promise<MmdbFile> {
  const file = path.join(dir, name);
  await writeFile(file, bytes);
  const db = await MmdbFile.open(file);
  opened.push(db);
  return db;
}

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sb-mmdb-"));
});

after(async () => {
  for (const db of opened) await db.close();
  await rm(dir, { recursive: true, force: true });
});

const place = (record: any) => (record ? [record.city.names.en, record.country.iso_code] : null);

for (const recordSize of [24, 28, 32] as const) {
  describe(`a database with ${recordSize}-bit records`, () => {
    let db: MmdbFile;

    before(async () => {
      db = await openFixture(`v6-${recordSize}.mmdb`, buildMmdb(fixture(recordSize, 6)));
    });

    test("the file describes itself", () => {
      assert.equal(db.recordSize, recordSize);
      assert.equal(db.ipVersion, 6);
      assert.equal(db.buildEpoch, 1_790_000_000);
      assert.ok(db.nodeCount > 96, "at least the 96 nodes that lead to the IPv4 part");
    });

    test("an address gets the record of the network it lies in, and its neighbours outside get none", async () => {
      const expected: [string, [string, string] | null][] = [
        ["94.20.0.0", ["Baku", "AZ"]],
        ["94.20.0.1", ["Baku", "AZ"]],
        ["94.20.255.255", ["Baku", "AZ"]],
        ["94.19.255.255", null],
        ["94.21.0.0", null],
        ["5.197.128.0", ["Sumqayit", "AZ"]],
        ["5.197.255.255", ["Sumqayit", "AZ"]],
        ["5.197.127.255", null], // the other half of 5.197.0.0/16
        ["5.198.0.0", null],
        ["8.8.8.8", ["Mountain View", "US"]],
        ["8.8.9.0", null],
        ["8.8.7.255", null],
        ["2a02:6b8::1", ["Moscow", "RU"]],
        ["2a02:6b8:ffff:ffff:ffff:ffff:ffff:ffff", ["Moscow", "RU"]],
        ["2a02:6b9::1", null],
        ["2a02:6b7:ffff::", null],
        ["::1", null],
      ];
      for (const [address, want] of expected) assert.deepEqual(place(await db.lookup(address)), want, address);
    });

    test("a value stored once and pointed at reads the same from both places", async () => {
      const baku: any = await db.lookup("94.20.0.1");
      const sumqayit: any = await db.lookup("5.197.200.1");
      assert.deepEqual(baku.country, { iso_code: "AZ", names: { en: "Azerbaijan" } });
      assert.deepEqual(sumqayit.country, baku.country);
      assert.deepEqual(Object.keys(baku), ["city", "country"], "reading goes on after the pointer");
    });

    test("an IPv4 address written inside IPv6 is that IPv4 address", async () => {
      assert.deepEqual(place(await db.lookup("::ffff:94.20.0.1")), ["Baku", "AZ"]);
      assert.deepEqual(place(await db.lookup("::ffff:5e14:1")), ["Baku", "AZ"]); // 0x5e.0x14.0.1 = 94.20.0.1
    });

    test("every kind of value is read back as written", async () => {
      const record: any = await db.lookup("8.8.8.8");
      const { huge, raw, ...rest } = record.every;
      assert.deepEqual(rest, {
        text: "şəhər",
        long: LONG_TEXT,
        empty: "",
        double: -0.125,
        float: 1.5,
        u16: 65535,
        u32: 4294967295,
        zero: 0,
        i32: -42,
        u64: 1_790_000_000,
        beyond: 2n ** 60n,
        yes: true,
        no: false,
        list: ["a", 2, []],
      });
      assert.deepEqual([...raw], [1, 2, 3]);
      assert.equal(Buffer.compare(huge, HUGE), 0);
    });

    test("text that is not an address has no record", async () => {
      for (const text of ["", "bakı", "94.20.0", "94.20.0.256", "1::2::3", "12345::1"]) assert.equal(await db.lookup(text), null, text);
    });
  });
}

describe("a database of IPv4 addresses only", () => {
  test("IPv4 is looked up from the root; an IPv6 address has no record", async () => {
    const db = await openFixture("v4-24.mmdb", buildMmdb(fixture(24, 4)));
    assert.equal(db.ipVersion, 4);
    assert.deepEqual(place(await db.lookup("94.20.77.1")), ["Baku", "AZ"]);
    assert.deepEqual(place(await db.lookup("::ffff:94.20.77.1")), ["Baku", "AZ"]);
    assert.equal(await db.lookup("94.21.0.1"), null);
    assert.equal(await db.lookup("2a02:6b8::1"), null);
  });
});

describe("a file that is not a usable database", () => {
  test("is refused when opened, with a reason", async () => {
    const good = buildMmdb(fixture(24, 6));
    const marker = good.lastIndexOf(Buffer.from("MaxMind.com", "latin1")) - 3;

    const notOne = path.join(dir, "text.mmdb");
    await writeFile(notOne, "bu fayl baza deyil\n".repeat(50));
    await assert.rejects(MmdbFile.open(notOne), /no metadata block/);

    // Only the description survived: the tree it promises is not there.
    const headless = path.join(dir, "headless.mmdb");
    await writeFile(headless, good.subarray(marker));
    await assert.rejects(MmdbFile.open(headless), /does not fit the file/);

    await assert.rejects(MmdbFile.open(path.join(dir, "missing.mmdb")), /ENOENT/);
  });
});

describe("the bytes of an address", () => {
  test("IPv4", () => {
    assert.deepEqual([...ipBytes("94.20.0.1")!], [94, 20, 0, 1]);
    assert.deepEqual([...ipBytes(" 255.255.255.255 ")!], [255, 255, 255, 255]);
    for (const bad of ["94.20.0", "94.20.0.1.5", "94.20.0.256", "94.20.0.-1", "94.20.0.1e1", "a.b.c.d", "1234.1.1.1", ""]) {
      assert.equal(ipBytes(bad), null, bad);
    }
  });

  test("IPv6: full, shortened, with an IPv4 tail, with a zone", () => {
    const hex = (text: string) => ipBytes(text)?.toString("hex") ?? null;
    assert.equal(hex("2001:0db8:0000:0000:0000:0000:0000:0001"), "20010db8000000000000000000000001");
    assert.equal(hex("2001:db8::1"), "20010db8000000000000000000000001");
    assert.equal(hex("2001:DB8::1"), "20010db8000000000000000000000001");
    assert.equal(hex("::"), "00000000000000000000000000000000");
    assert.equal(hex("::1"), "00000000000000000000000000000001");
    assert.equal(hex("1::"), "00010000000000000000000000000000");
    assert.equal(hex("::ffff:94.20.0.1"), "00000000000000000000ffff5e140001");
    assert.equal(hex("64:ff9b::8.8.8.8"), "0064ff9b000000000000000008080808");
    assert.equal(hex("fe80::1%eth0"), "fe800000000000000000000000000001");
    for (const bad of ["1::2::3", "12345::1", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7::8", "g::1", "::ffff:94.20.0.256", ":::"]) {
      assert.equal(hex(bad), null, bad);
    }
  });
});
