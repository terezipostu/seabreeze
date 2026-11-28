/**
 * Which address a request is said to come from.
 *
 * The server never sees a visitor directly: the hosting proxies stand in
 * between and each writes the address it received the request from to the
 * right end of `X-Forwarded-For`. The socket peer (the last proxy) closes the
 * chain. The rule: read from the right, take the first public address that is
 * not one of Google's hosting proxies; when the whole chain is internal, take
 * the leftmost.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { classifyIp, cleanIp, clientAddress } from "./client-ip";
import { isGoogleAddress } from "./hosting";

describe("an address as it may be written in a header or a socket field", () => {
  test("is brought to one spelling", () => {
    const cases: [string, string][] = [
      [" 94.20.0.1 ", "94.20.0.1"],
      ["94.20.0.1:51234", "94.20.0.1"], // with a port
      ['"94.20.0.1"', "94.20.0.1"],
      ["094.020.000.001", "94.20.0.1"],
      ["::ffff:94.20.0.1", "94.20.0.1"], // IPv4 wrapped in IPv6, the way a dual-stack socket reports it
      ["::FFFF:5E14:1", "94.20.0.1"],
      ["[2a02:6b8::1]:443", "2a02:6b8::1"],
      ["[2a02:6b8::1]", "2a02:6b8::1"],
      ["2001:0DB8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
      ["2001:db8:0:1:0:0:0:1", "2001:db8:0:1::1"], // the longest run of zero groups is folded
      ["1:0:0:2:0:0:3:4", "1::2:0:0:3:4"], // of two equal runs, the first
      ["2001:db8:0:1:2:3:4:5", "2001:db8:0:1:2:3:4:5"], // a single zero group is not folded
      ["fe80::1%eth0", "fe80::1"],
      ["::1", "::1"],
      ["::", "::"],
      ["1::", "1::"],
    ];
    for (const [raw, want] of cases) assert.equal(cleanIp(raw), want, raw);
  });

  test("anything else is not an address", () => {
    for (const raw of ["", "   ", "unknown", "UNKNOWN", "bakı", "999.1.1.1", "1.2.3", "1.2.3.4.5", "1::2::3", "12345::", "_hidden", "94.20.0.1:port"]) {
      assert.equal(cleanIp(raw), null, raw);
    }
    assert.equal(cleanIp(null), null);
    assert.equal(cleanIp(undefined), null);
  });
});

describe("the kind of an address", () => {
  test("public, private, the machine itself, or unusable", () => {
    const cases: [string, string][] = [
      ["94.20.0.1", "public"],
      ["8.8.8.8", "public"],
      ["127.0.0.1", "loopback"],
      ["127.255.255.254", "loopback"],
      ["10.1.2.3", "private"],
      ["172.15.255.255", "public"], // just below 172.16.0.0/12
      ["172.16.0.1", "private"],
      ["172.31.255.255", "private"],
      ["172.32.0.1", "public"], // just above it
      ["192.167.1.1", "public"],
      ["192.168.1.1", "private"],
      ["100.63.255.255", "public"], // just below 100.64.0.0/10 (operators' shared range)
      ["100.64.0.1", "private"],
      ["100.127.255.255", "private"],
      ["100.128.0.1", "public"],
      ["169.254.10.10", "private"],
      ["0.0.0.0", "invalid"],
      ["224.0.0.1", "invalid"],
      ["255.255.255.255", "invalid"],
      ["::1", "loopback"],
      ["::", "invalid"],
      ["fc00::1", "private"],
      ["fd12:3456::1", "private"],
      ["fe80::1", "private"],
      ["febf::1", "private"], // the last of fe80::/10
      ["ff02::1", "invalid"],
      ["2a02:6b8::1", "public"],
      ["::ffff:10.0.0.1", "private"], // judged as the IPv4 address it wraps
      ["::ffff:94.20.0.1", "public"],
      ["bakı", "invalid"],
    ];
    for (const [address, want] of cases) assert.equal(classifyIp(address), want, address);
    assert.equal(classifyIp(null), "invalid");
  });
});

describe("the address of the visitor", () => {
  const from = (forwarded: string | string[] | undefined, socket: string | undefined) =>
    clientAddress(forwarded === undefined ? {} : { "x-forwarded-for": forwarded }, socket);

  test("the address the outer proxy saw is taken", () => {
    assert.deepEqual(from("94.20.0.1", "10.0.0.5"), { ip: "94.20.0.1", shape: "public,private" });
    assert.deepEqual(from("94.20.0.1, 10.0.0.7", "127.0.0.1"), { ip: "94.20.0.1", shape: "public,private,loopback" });
    assert.deepEqual(from("2a02:6b8::1", "::ffff:10.0.0.5"), { ip: "2a02:6b8::1", shape: "public,private" });
    assert.deepEqual(from(["94.20.0.1", "10.0.0.7"], "127.0.0.1"), { ip: "94.20.0.1", shape: "public,private,loopback" });
  });

  test("what a visitor wrote into the header himself does not replace it", () => {
    // Anything a client sends ends up to the left of what the proxies add.
    assert.deepEqual(from("1.2.3.4, 94.20.0.1", "10.0.0.5"), { ip: "94.20.0.1", shape: "public,public,private" });
    assert.deepEqual(from("192.168.1.50, 94.20.0.1", "10.0.0.5"), { ip: "94.20.0.1", shape: "private,public,private" });
    assert.deepEqual(from("8.8.8.8, 1.1.1.1, 94.20.0.1, 10.0.0.7", "127.0.0.1"), { ip: "94.20.0.1", shape: "hosting,public,public,private,loopback" });
  });

  test("no proxy at all: the socket peer is the visitor", () => {
    assert.deepEqual(from(undefined, "94.20.0.1"), { ip: "94.20.0.1", shape: "public" });
    assert.deepEqual(from("", "::ffff:94.20.0.1"), { ip: "94.20.0.1", shape: "public" });
  });

  test("a chain of internal addresses only (the workspace preview, a test): the leftmost is shown", () => {
    assert.deepEqual(from("10.81.0.3", "127.0.0.1"), { ip: "10.81.0.3", shape: "private,loopback" });
    assert.deepEqual(from("172.31.4.4, 10.81.0.3", "127.0.0.1"), { ip: "172.31.4.4", shape: "private,private,loopback" });
    assert.deepEqual(from(undefined, "127.0.0.1"), { ip: "127.0.0.1", shape: "loopback" });
  });

  test("rubbish in the header is skipped, and counted in the layout", () => {
    assert.deepEqual(from("unknown, , garbage, 94.20.0.1:443", "::ffff:10.0.0.5"), {
      ip: "94.20.0.1",
      shape: "invalid,invalid,public,private",
    });
    assert.deepEqual(from("garbage", undefined), { ip: null, shape: "invalid" });
    assert.deepEqual(from(undefined, undefined), { ip: null, shape: "" });
  });

  test("a hosting proxy of the platform (Google's network) in front of the server is passed over — the visitor behind it is shown", () => {
    // 35.191.0.0/16 is a Google Cloud load-balancer range; it sits in a data centre (e.g. Belgium), not where the visitor is.
    assert.deepEqual(from("94.20.0.1, 35.191.0.1", "10.0.0.5"), { ip: "94.20.0.1", shape: "public,hosting,private" });
    assert.deepEqual(from("94.20.0.1, 130.211.0.5, 35.191.0.1", "10.0.0.5"), { ip: "94.20.0.1", shape: "public,hosting,hosting,private" });
    // A visitor's own forged entry to the left changes nothing.
    assert.deepEqual(from("1.2.3.4, 94.20.0.1, 35.191.0.1", "10.0.0.5"), { ip: "94.20.0.1", shape: "public,public,hosting,private" });
  });

  test("only platform addresses in the chain: no place is shown (never the data centre's)", () => {
    assert.deepEqual(from("35.191.0.1", "10.0.0.5"), { ip: null, shape: "hosting,private" });
    assert.deepEqual(from(undefined, "35.191.0.1"), { ip: null, shape: "hosting" });
  });

  test("which addresses are Google's", () => {
    assert.equal(isGoogleAddress("35.191.0.1"), true);
    assert.equal(isGoogleAddress("94.20.0.1"), false);
    assert.equal(isGoogleAddress("2a02:6b8::1"), false);
  });
});
