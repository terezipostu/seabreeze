import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  arrival,
  companyPassword,
  companyUser,
  integer,
  pageNumber,
  portalIdentity,
  portalLife,
} from "./contractor-policy";

const before = new Date("2026-12-31T19:59:59.999Z");
const midnight = new Date("2026-12-31T20:00:00Z");
const booking = {
  day: "2027-01-01",
  time: "08:15",
  plate: " 77 JS-433 ",
  material: "  Şeben   5/15 ",
};

test("A booking starts tomorrow in Baku, across new year and leap days", () => {
  assert.deepEqual(arrival(booking, before), {
    day: "2027-01-01",
    time: "08:15",
    plate: "77JS433",
    material: "Şeben 5/15",
  });
  assert.throws(() => arrival(booking, midnight));
  assert.equal(
    arrival({ ...booking, day: "2027-01-02", time: "00:00" }, midnight).time,
    "00:00",
  );
  assert.equal(
    arrival({ ...booking, day: "2028-02-29", time: "23:59" }, midnight).day,
    "2028-02-29",
  );
  for (const invalid of [
    { day: "2027-02-29" },
    { day: "2027-02-31" },
    { day: "2028-05-1" },
    { time: "23:60" },
    { time: "24:00" },
    { time: "1:02" },
  ]) {
    assert.throws(() => arrival({ ...booking, ...invalid }, before));
  }
});

test("A contractor supplies load data only, never company, account or status", () => {
  for (const invalid of [
    { companyId: 1 },
    { company: 1 },
    { account: 1 },
    { status: "arrived" },
    { id: 2 },
    { material: " " },
    { material: "x".repeat(181) },
    { plate: "77<>JS" },
    { plate: " --- " },
  ]) {
    assert.throws(() => arrival({ ...booking, ...invalid }, before));
  }
});

test("Only current contractor claims are accepted after cookie signature verification", () => {
  const now = midnight.getTime();
  const claim = (validUntil: number) => "company1:13:42:5:" + validUntil;
  assert.deepEqual(portalIdentity(claim(now + portalLife), now), {
    account: 13,
    company: 42,
    generation: 5,
  });
  for (const invalid of [
    false,
    undefined,
    "",
    claim(now),
    claim(now - 1),
    claim(now + portalLife + 1),
    "company1:2147483648:42:1:" + (now + 1),
  ]) {
    assert.equal(portalIdentity(invalid, now), null);
  }
});

test("Account names, password byte length, row IDs and page numbers are validated", () => {
  assert.equal(companyUser(" SaNaq.MMC_1 "), "sanaq.mmc_1");
  assert.throws(() => companyUser("."));
  assert.throws(() => companyUser("A MMC"));
  assert.equal(companyPassword("ğ".repeat(36)).length, 36);
  assert.throws(() => companyPassword("ğ".repeat(37)));
  assert.throws(() => companyPassword("x".repeat(11)));
  assert.throws(() => integer("1"));
  assert.throws(() => integer(1.9));
  assert.throws(() => integer(2147483648));
  assert.equal(integer(45), 45);
  assert.throws(() => pageNumber("-1"));
  assert.throws(() => pageNumber("1000000"));
  assert.equal(pageNumber(undefined), 1);
});
