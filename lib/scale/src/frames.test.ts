/**
 * Frame decoding of the CAS CI-200 serial output.
 *
 * Every expected value below is derived by hand from the layout in the
 * indicator manual (§11-3) — the hex literals are written out byte by byte:
 *
 *   "ST,GS," = 53 54 2c 47 53 2c      "US" = 55 53      "OL" = 4f 4c      "NT" = 4e 54
 *   lamp: 80 always | 40 stable | 10 hold | 04 gross | 02 tare | 01 zero
 *     stable gross          = c4      stable gross zero = c5
 *     unstable gross        = 84      stable net + tare = c2      stable gross hold = d4
 *   "   12340" = 20 20 20 31 32 33 34 30        " kg" = 20 6b 67        CR LF = 0d 0a
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FrameSplitter,
  MAX_LINE_BYTES,
  bytesToHex,
  bytesToPrintable,
  frameToHex,
  hexToBytes,
  parseDataField,
  parseFrame,
  parseFrameHex,
  checkOfficial,
  decideLive,
  FRESH_MS,
  DEFAULT_SCALE_CONNECTION,
  isValidConnection,
  sameConnection,
  requestBytes,
  type TimedFrame,
} from "./index";
import { and18Frame, cas10Frame, cas22Frame, stableGrossHex } from "./testing";

/** 12 340 kg, stable, gross — 22-byte layout. */
const STABLE_12340 = "53542c47532c00c42c2020203132333430206b670d0a";
/** A frame captured from a real CI-200: 0.0 kg, stable, gross, zero lamp on. */
const REAL_ZERO = "53542c47532c00c52c2020202020302e30206b670d0a";
/** Raw body captured from the 10 Dec 2026 indicator connection screenshot,
 * with the protocol's CR LF appended (the screen displays bodies only). */
const REAL_PADDED_ZERO = "53542c47532c00c52c2020202020203020206b670d0a";

function bytes(hex: string): Uint8Array {
  const b = hexToBytes(hex);
  assert.ok(b, `bad hex literal ${hex}`);
  return b;
}

// ---------------------------------------------------------------- 22-byte layout

test("22-byte frame: stable gross weight", () => {
  assert.deepEqual(parseFrameHex(STABLE_12340), {
    type: "weight",
    format: "cas22",
    stable: true,
    mode: "gross",
    hold: false,
    zero: false,
    tare: false,
    deviceId: 0,
    unit: "kg",
    milli: 12_340_000,
    weightKg: 12340,
    text: "   12340",
  });
  assert.deepEqual(checkOfficial(parseFrameHex(STABLE_12340)), {
    ok: true,
    weightKg: 12340,
    milli: 12_340_000,
    unit: "kg",
  });
});

test("22-byte frame: the real capture decodes as a stable zero and is not a weight", () => {
  const frame = parseFrameHex(REAL_ZERO);
  assert.deepEqual(frame, {
    type: "weight",
    format: "cas22",
    stable: true,
    mode: "gross",
    hold: false,
    zero: true,
    tare: false,
    deviceId: 0,
    unit: "kg",
    milli: 0,
    weightKg: 0,
    text: "     0.0",
  });
  assert.deepEqual(checkOfficial(frame), { ok: false, reason: "not_positive" });
});

test("22-byte CI-200A integer display: trailing ASCII padding is recognised without changing the reading rules", () => {
  const frame = parseFrameHex(REAL_PADDED_ZERO);
  assert.deepEqual(frame, {
    type: "weight", format: "cas22", stable: true, mode: "gross",
    hold: false, zero: true, tare: false, deviceId: 0, unit: "kg",
    milli: 0, weightKg: 0, text: "      0 ",
  });
  assert.deepEqual(checkOfficial(frame), { ok: false, reason: "not_positive" });

  const raw = bytesToHex(cas22Frame({ data: "12340 " }));
  const good = parseFrameHex(raw);
  assert.equal(good.type === "weight" && good.text, "  12340 ");
  assert.deepEqual(checkOfficial(good), { ok: true, weightKg: 12340, milli: 12_340_000, unit: "kg" });
  assert.deepEqual(decideLive(timed(raw, 900), null, 1000), { ok: false, reason: "settling" });
  assert.deepEqual(decideLive(timed(raw, 900), timed(raw, 800), 1000), { ok: true, weightKg: 12340, hex: raw, at: 900 });
  for (const [data, reason] of [
    [cas22Frame({ data: "12340 ", status: "US" }), "unstable"],
    [cas22Frame({ data: "12340 ", mode: "NT" }), "net"],
    [cas22Frame({ data: "12340 ", hold: true }), "hold"],
    [cas22Frame({ data: "-1234 " }), "not_positive"],
  ] as const) {
    assert.deepEqual(checkOfficial(parseFrameHex(bytesToHex(data))), { ok: false, reason });
  }
  const broken = bytes(raw);
  broken[16] = 0x7f;
  assert.deepEqual(checkOfficial(parseFrameHex(bytesToHex(broken))), { ok: false, reason: "unrecognised" });
});

test("22-byte frame: unstable, overload, net and hold are recognised and refused", () => {
  const unstable = parseFrameHex("55532c47532c00842c2020203132333430206b670d0a");
  assert.equal(unstable.type, "weight");
  assert.deepEqual(checkOfficial(unstable), { ok: false, reason: "unstable" });

  // Overload: the data field is blank, which is fine — it is never read.
  const overload = parseFrameHex("4f4c2c47532c00842c2020202020202020206b670d0a");
  assert.deepEqual(overload, { type: "overload", format: "cas22" });
  assert.deepEqual(checkOfficial(overload), { ok: false, reason: "overload" });

  const net = parseFrameHex("53542c4e542c00c22c2020203132333430206b670d0a");
  assert.equal(net.type === "weight" && net.mode, "net");
  assert.equal(net.type === "weight" && net.tare, true);
  assert.deepEqual(checkOfficial(net), { ok: false, reason: "net" });

  const hold = parseFrameHex("53542c47532c00d42c2020203132333430206b670d0a");
  assert.equal(hold.type === "weight" && hold.hold, true);
  assert.deepEqual(checkOfficial(hold), { ok: false, reason: "hold" });
});

test("22-byte frame: decimals, zero padding and tonnes", () => {
  // "  1234.5" kg
  const decimal = parseFrameHex("53542c47532c00c42c2020313233342e35206b670d0a");
  assert.equal(decimal.type === "weight" && decimal.milli, 1_234_500);
  assert.equal(decimal.type === "weight" && decimal.weightKg, 1234.5);

  // "000013.5" kg — the manual's own example of 13.5 kg
  const padded = parseFrameHex("53542c47532c00c42c3030303031332e35206b670d0a");
  assert.equal(padded.type === "weight" && padded.weightKg, 13.5);

  // "   12.34" t → 12 340 kg, computed on integers
  const tonnes = parseFrameHex("53542c47532c00c42c20202031322e33342020740d0a");
  assert.equal(tonnes.type === "weight" && tonnes.unit, "t");
  assert.equal(tonnes.type === "weight" && tonnes.milli, 12_340);
  assert.equal(tonnes.type === "weight" && tonnes.weightKg, 12340);
  assert.deepEqual(checkOfficial(tonnes), { ok: true, weightKg: 12340, milli: 12_340, unit: "t" });
});

test("22-byte frame: a device id of 13 or 10 does not break the line", () => {
  for (const id of [13, 10, 99]) {
    const frame = cas22Frame({ deviceId: id, data: "12340" });
    const lines = new FrameSplitter().push(frame);
    assert.equal(lines.length, 1, `device id ${id}`);
    const parsed = parseFrame(lines[0]!);
    assert.equal(parsed.type === "weight" && parsed.deviceId, id);
    assert.equal(parsed.type === "weight" && parsed.weightKg, 12340);
  }
});

// ---------------------------------------------------------------- other layouts

test("18-byte frame", () => {
  // "ST,GS,+0123.45kg"
  const frame = parseFrameHex("53542c47532c2b303132332e34356b670d0a");
  assert.deepEqual(frame, {
    type: "weight",
    format: "and18",
    stable: true,
    mode: "gross",
    hold: null,
    zero: null,
    tare: null,
    deviceId: null,
    unit: "kg",
    milli: 123_450,
    weightKg: 123.45,
    text: "+0123.45",
  });
  assert.deepEqual(checkOfficial(frame), { ok: true, weightKg: 123.45, milli: 123_450, unit: "kg" });

  // "US,NT,-0000.50kg"
  const negative = parseFrameHex("55532c4e542c2d303030302e35306b670d0a");
  assert.equal(negative.type === "weight" && negative.milli, -500);
  assert.equal(negative.type === "weight" && negative.stable, false);
  assert.equal(negative.type === "weight" && negative.mode, "net");
  assert.deepEqual(checkOfficial(negative), { ok: false, reason: "unstable" });

  assert.deepEqual(parseFrameHex(bytesToHex(and18Frame({ status: "OL", data: "" }))), {
    type: "overload",
    format: "and18",
  });
});

test("10-byte frame is recognised but is never a weight", () => {
  const frame = parseFrameHex("20202031323334300d0a");
  assert.deepEqual(frame, { type: "diagnostic", format: "cas10", text: "   12340" });
  assert.deepEqual(checkOfficial(frame), { ok: false, reason: "diagnostic" });
});

// ---------------------------------------------------------------- damaged and partial lines

test("damaged frames are unknown, each with its reason", () => {
  const cases: [string, string, string][] = [
    ["one data byte lost (21 bytes)", "53542c47532c00c42c20203132333430206b670d0a", "length"],
    ["one byte too many (23 bytes)", "53542c47532c00c42c202020203132333430206b670d0a", "length"],
    ["status letters damaged", "58582c47532c00c42c2020203132333430206b670d0a", "header"],
    ["mode letters damaged", "53542c47582c00c42c2020203132333430206b670d0a", "header"],
    ["first comma damaged", "53543b47532c00c42c2020203132333430206b670d0a", "separator"],
    ["comma after the lamp byte damaged", "53542c47532c00c43b2020203132333430206b670d0a", "separator"],
    ["blank before the unit damaged", "53542c47532c00c42c20202031323334302d6b670d0a", "separator"],
    ["lamp bit 7 cleared", "53542c47532c00442c2020203132333430206b670d0a", "lamp"],
    ["lamp bit 5 set", "53542c47532c00e42c2020203132333430206b670d0a", "lamp"],
    ["header says stable, lamp says moving", "53542c47532c00842c2020203132333430206b670d0a", "lamp"],
    ["header says gross, lamp says net", "53542c47532c00c02c2020203132333430206b670d0a", "lamp"],
    ["a letter among the digits", "53542c47532c00c42c2020203132413430206b670d0a", "data"],
    ["two decimal points", "53542c47532c00c42c202031322e332e34206b670d0a", "data"],
    ["four decimals", "53542c47532c00c42c2020312e32333435206b670d0a", "data"],
    ["blank data field", "53542c47532c00c42c2020202020202020206b670d0a", "data"],
    ["pounds", "53542c47532c00c42c2020203132333430206c620d0a", "unit"],
    ["empty line", "0d0a", "empty"],
    ["no terminator", "53542c47532c00c42c2020203132333430206b67", "length"],
    ["odd number of hex digits", "53542c47532c00c42c2020203132333430206b670d0", "length"],
    ["not hex", "zz", "length"],
    ["nothing", "", "length"],
  ];
  for (const [name, hex, problem] of cases) {
    const frame = parseFrameHex(hex);
    assert.deepEqual(frame, { type: "unknown", problem }, name);
    assert.deepEqual(checkOfficial(frame), { ok: false, reason: "unrecognised" }, name);
  }
});

test("data field: accepted and refused spellings", () => {
  assert.equal(parseDataField("   12340"), 12_340_000);
  assert.equal(parseDataField("  12340."), 12_340_000);
  assert.equal(parseDataField("00012340"), 12_340_000);
  assert.equal(parseDataField("+0012.34"), 12_340);
  assert.equal(parseDataField("-   12.5"), -12_500);
  assert.equal(parseDataField("    -0.0"), 0);
  assert.equal(parseDataField("   0.005"), 5);
  assert.equal(parseDataField("      0 "), 0);
  assert.equal(parseDataField("  12340 "), 12_340_000);
  assert.equal(parseDataField(" 12.34  "), 12_340);
  assert.equal(parseDataField("-1234   "), -1_234_000);
  assert.equal(parseDataField("12340   "), 12_340_000);
  assert.equal(parseDataField("  12340\t"), null);
  assert.equal(parseDataField("  12340\n"), null);
  assert.equal(parseDataField("  12340\r"), null);
  assert.equal(parseDataField("  12340\u007f"), null);
  assert.equal(parseDataField("        "), null);
  assert.equal(parseDataField("  12 34 "), null);
  assert.equal(parseDataField("12340"), null, "shorter than 8 bytes");
  assert.equal(parseDataField("  12 340"), null, "blank inside the number");
  assert.equal(parseDataField("  12,340"), null, "comma");
  assert.equal(parseDataField("     .50"), null, "no digit before the point");
  assert.equal(parseDataField("  1.2e03"), null, "exponent");
  assert.equal(parseDataField("    --12"), null, "two signs");
});

test("splitter: frames cut anywhere, also between CR and LF", () => {
  const stream = bytes(STABLE_12340 + REAL_ZERO);
  const splitter = new FrameSplitter();
  // 44 bytes in pieces of 10, 11 (ends with the first CR), 1 (the LF), then the rest.
  assert.deepEqual(splitter.push(stream.subarray(0, 10)), []);
  assert.deepEqual(splitter.push(stream.subarray(10, 21)), []);
  const first = splitter.push(stream.subarray(21, 22));
  assert.equal(first.length, 1);
  assert.equal(frameToHex(first[0]!), STABLE_12340);
  const second = splitter.push(stream.subarray(22));
  assert.equal(second.length, 1);
  assert.equal(frameToHex(second[0]!), REAL_ZERO);
});

test("splitter: a line joined mid-frame is unknown, the next one is read", () => {
  // The port was opened in the middle of a frame: "340 kg" CR LF, then a whole frame.
  const lines = new FrameSplitter().push(bytes("333430206b670d0a" + STABLE_12340));
  assert.equal(lines.length, 2);
  assert.deepEqual(parseFrame(lines[0]!), { type: "unknown", problem: "length" });
  assert.equal(checkOfficial(parseFrame(lines[1]!)).ok, true);
});

test("splitter: a lone CR or LF does not end a line; endless garbage is flushed", () => {
  const splitter = new FrameSplitter();
  assert.deepEqual(splitter.push(Uint8Array.of(0x41, 0x0d, 0x41, 0x0a, 0x41)), []);
  const lines = splitter.push(Uint8Array.of(0x0d, 0x0a));
  assert.equal(lines.length, 1);
  assert.equal(bytesToHex(lines[0]!), "410d410a41");

  const garbage = new FrameSplitter().push(new Uint8Array(70).fill(0x41));
  assert.equal(garbage.length, 1);
  assert.equal(garbage[0]!.length, MAX_LINE_BYTES + 1);
  assert.deepEqual(parseFrame(garbage[0]!), { type: "unknown", problem: "length" });
});

test("splitter: a valid-looking suffix of an overlong noisy line is never a weight", () => {
  const splitter = new FrameSplitter();
  const good = bytes(STABLE_12340);
  const noise = new Uint8Array(MAX_LINE_BYTES + 1).fill(0x7f);
  const garbage = splitter.push(noise);
  assert.equal(garbage.length, 1);
  assert.deepEqual(checkOfficial(parseFrame(garbage[0]!)), { ok: false, reason: "unrecognised" });
  // A full weight-shaped tail before the first real boundary is still damage.
  assert.deepEqual(splitter.push(good.subarray(0, good.length - 1)), []);
  assert.deepEqual(splitter.push(good.subarray(good.length - 1)), []);
  // Only genuinely complete, subsequent frames are used again.
  const clean = splitter.push(bytes(STABLE_12340 + STABLE_12340));
  assert.equal(clean.length, 2);
  assert.equal(frameToHex(clean[0]!), STABLE_12340);
  assert.equal(frameToHex(clean[1]!), STABLE_12340);
  const timedLine = (body: Uint8Array, at: number): TimedFrame => ({ frame: parseFrame(body), hex: frameToHex(body), at });
  assert.deepEqual(decideLive(timedLine(clean[0]!, 900), timedLine(garbage[0]!, 800), 1000), { ok: false, reason: "settling" });
  assert.equal(decideLive(timedLine(clean[1]!, 950), timedLine(clean[0]!, 900), 1000).ok, true);
});

test("splitter: recovery recognises CR LF across a chunk boundary and reset clears discard mode", () => {
  const splitter = new FrameSplitter();
  const overlong = new Uint8Array(MAX_LINE_BYTES + 1).fill(0x7f);
  overlong[overlong.length - 1] = 0x0d;
  assert.equal(splitter.push(overlong).length, 1);
  const next = splitter.push(Uint8Array.from([0x0a, ...bytes(STABLE_12340)]));
  assert.equal(next.length, 1);
  assert.equal(frameToHex(next[0]!), STABLE_12340);
  assert.equal(splitter.push(new Uint8Array(MAX_LINE_BYTES + 1).fill(0x7f)).length, 1);
  splitter.reset();
  const afterReset = splitter.push(bytes(STABLE_12340));
  assert.equal(afterReset.length, 1);
  assert.equal(frameToHex(afterReset[0]!), STABLE_12340);
});

// ---------------------------------------------------------------- helpers

test("hex and printable helpers", () => {
  assert.equal(bytesToHex(Uint8Array.of(0, 15, 16, 255)), "000f10ff");
  assert.deepEqual(hexToBytes("000F10ff"), Uint8Array.of(0, 15, 16, 255));
  assert.equal(hexToBytes("abc"), null);
  assert.equal(hexToBytes("zz"), null);
  assert.equal(bytesToPrintable(bytes(STABLE_12340)), "ST,GS,··,   12340 kg··");
});

test("frame builders write the layouts of the manual", () => {
  assert.equal(bytesToHex(cas22Frame({ data: "12340" })), STABLE_12340);
  assert.equal(bytesToHex(cas22Frame({ data: "0.0", zero: true })), REAL_ZERO);
  assert.equal(stableGrossHex(12340), STABLE_12340);
  assert.equal(
    bytesToHex(cas22Frame({ status: "US", data: "12340" })),
    "55532c47532c00842c2020203132333430206b670d0a",
  );
  assert.equal(
    bytesToHex(and18Frame({ data: "+0123.45" })),
    "53542c47532c2b303132332e34356b670d0a",
  );
  assert.equal(bytesToHex(cas10Frame("12340")), "20202031323334300d0a");
});

// ---------------------------------------------------------------- live decision

function timed(hex: string, at: number): TimedFrame {
  return { at, hex, frame: parseFrameHex(hex) };
}

test("live decision: needs two fresh, equal, acceptable frames", () => {
  const now = 100_000;
  const a = timed(STABLE_12340, now - 300);
  const b = timed(STABLE_12340, now - 100);
  assert.deepEqual(decideLive(b, a, now), { ok: true, weightKg: 12340, hex: STABLE_12340, at: now - 100 });

  assert.deepEqual(decideLive(null, null, now), { ok: false, reason: "no_data" });
  assert.deepEqual(decideLive(b, null, now), { ok: false, reason: "settling" });

  // The latest frame is older than the freshness window: nothing is read.
  assert.deepEqual(decideLive(timed(STABLE_12340, now - FRESH_MS - 1), a, now), {
    ok: false,
    reason: "no_data",
  });
  // Exactly at the edge of the window both frames still count.
  assert.equal(
    decideLive(timed(STABLE_12340, now - FRESH_MS), timed(STABLE_12340, now - FRESH_MS), now).ok,
    true,
  );
  // A frame "from the future" (clock moved back) is not fresh either.
  assert.deepEqual(decideLive(timed(STABLE_12340, now + 1), a, now), { ok: false, reason: "no_data" });

  // The frame before was old, different, moving or unreadable.
  assert.deepEqual(decideLive(b, timed(STABLE_12340, now - FRESH_MS - 1), now), {
    ok: false,
    reason: "settling",
  });
  assert.deepEqual(decideLive(b, timed(stableGrossHex(12320), now - 300), now), {
    ok: false,
    reason: "settling",
  });
  assert.deepEqual(
    decideLive(b, timed("55532c47532c00842c2020203132333430206b670d0a", now - 300), now),
    { ok: false, reason: "settling" },
  );
  assert.deepEqual(decideLive(b, timed("0d0a", now - 300), now), { ok: false, reason: "settling" });

  // The latest frame itself is refused with its own reason.
  assert.deepEqual(
    decideLive(timed("55532c47532c00842c2020203132333430206b670d0a", now - 100), a, now),
    { ok: false, reason: "unstable" },
  );
  assert.deepEqual(decideLive(timed(REAL_ZERO, now - 100), timed(REAL_ZERO, now - 300), now), {
    ok: false,
    reason: "not_positive",
  });
  assert.deepEqual(decideLive(timed("20202031323334300d0a", now - 100), a, now), {
    ok: false,
    reason: "diagnostic",
  });
});

test("live decision: the same weight in kilograms and in tonnes is not 'equal'", () => {
  const now = 5_000;
  const kg = timed(STABLE_12340, now - 100);
  const t = timed("53542c47532c00c42c20202031322e33342020740d0a", now - 300);
  assert.deepEqual(decideLive(kg, t, now), { ok: false, reason: "settling" });
});

// ---------------------------------------------------------------- connection

test("connection settings", () => {
  assert.equal(isValidConnection(DEFAULT_SCALE_CONNECTION), true);
  assert.deepEqual(DEFAULT_SCALE_CONNECTION, {
    baudRate: 9600,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "none",
    requestMode: "stream",
    deviceId: 0,
  });
  assert.equal(isValidConnection({ ...DEFAULT_SCALE_CONNECTION, baudRate: 9601 }), false);
  assert.equal(isValidConnection({ ...DEFAULT_SCALE_CONNECTION, dataBits: 9 }), false);
  assert.equal(isValidConnection({ ...DEFAULT_SCALE_CONNECTION, deviceId: 100 }), false);
  assert.equal(isValidConnection({ ...DEFAULT_SCALE_CONNECTION, deviceId: 1.5 }), false);
  assert.equal(
    isValidConnection({ ...DEFAULT_SCALE_CONNECTION, dataBits: 7, parity: "even", requestMode: "request", deviceId: 99 }),
    true,
  );
  assert.equal(sameConnection(DEFAULT_SCALE_CONNECTION, { ...DEFAULT_SCALE_CONNECTION }), true);
  assert.equal(sameConnection(DEFAULT_SCALE_CONNECTION, { ...DEFAULT_SCALE_CONNECTION, parity: "odd" }), false);
  assert.deepEqual(requestBytes(7), Uint8Array.of(7));
});
