/*
 * The indicator link, driven through a stand-in port: no browser and no serial
 * port are needed, the lines are the indicator's own 22-byte format.
 *
 * Lines used: a stable gross 23 450 kg and a stable gross 23 460 kg.
 * What has to hold: a weight is taken only from two identical lines that both
 * arrived after the last line error. A parity / framing / overrun / break error
 * takes the number off the screen at once, and nothing read before it can be
 * taken afterwards.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SCALE_CONNECTION, FRESH_MS } from "@workspace/scale";
import { cas22Frame } from "@workspace/scale/testing";
import { ScaleLink, ScaleReadError, type PortDriver, type ReadRefusal } from "./scale";

function standIn() {
  let deliver: ((chunk: Uint8Array) => void) | null = null;
  let fail: ((name: string) => void) | null = null;
  let finish: ((how: "lost" | "closed") => void) | null = null;
  const driver: PortDriver = {
    async open() {},
    read(onBytes, onPortError) {
      deliver = onBytes;
      fail = onPortError;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    async write() {},
    async close() {
      deliver = null;
      fail = null;
      finish?.("closed");
      finish = null;
    },
  };
  return {
    driver,
    bytes: (chunk: Uint8Array) => deliver?.(chunk),
    /** The indicator sends one stable gross line. */
    line: (kg: number) => deliver?.(cas22Frame({ data: String(kg) })),
    /** The browser reports a line error instead of bytes. */
    lineError: (name: string) => fail?.(name),
  };
}

async function openLink() {
  const link = new ScaleLink();
  const port = standIn();
  link.configure(DEFAULT_SCALE_CONNECTION);
  await link.attachDriver(port.driver);
  assert.equal(link.getSnapshot().status, "open");
  return { link, port };
}

const shownKg = (link: ScaleLink): number | null => {
  const f = link.getSnapshot().frame;
  return f?.type === "weight" ? f.weightKg : null;
};
const refused = (reason: ReadRefusal) => (e: unknown) => e instanceof ScaleReadError && e.reason === reason;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("İndikator bağlantısı: xətt xətasından sonra köhnə çəki götürülmür", () => {
  test("a line error drops the weight on screen; a reading needs two new lines", async () => {
    const { link, port } = await openLink();
    port.line(23450);
    port.line(23450);
    assert.equal(shownKg(link), 23450);
    const first = await link.take("gross");
    assert.deepEqual([first.kind, first.weightKg], ["gross", 23450]);

    port.lineError("ParityError");
    assert.equal(link.getSnapshot().status, "open", "the port itself stays open");
    assert.equal(shownKg(link), null, "the number leaves the screen at once");
    assert.equal(link.getLines()[0]!.portError, "ParityError", "the set-up screen lists the error");
    await assert.rejects(link.take("gross"), refused("no_data"), "the weight read before the error is not taken");

    // One line after the error is shown, but it is not yet a weight to take.
    port.line(23460);
    assert.equal(shownKg(link), 23460);
    await assert.rejects(link.take("gross"), refused("settling"));

    // Two identical new lines: the link reads again, and reads the new weight.
    port.line(23460);
    port.line(23460);
    const again = await link.take("gross");
    assert.equal(again.weightKg, 23460);
    assert.notEqual(again.clientKey, first.clientKey);
    await link.attachDriver(null);
  });

  test("a reading that is waiting when the error arrives does not pair lines across it", async () => {
    const { link, port } = await openLink();
    port.line(23450);
    const pending = link.take("tare"); // one line so far: waits for the second
    port.lineError("FramingError");
    port.line(23450); // the same number again — but the first line was before the error
    const state = await Promise.race([pending.then(() => "taken"), sleep(200).then(() => "waiting")]);
    assert.equal(state, "waiting");
    port.line(23450);
    assert.deepEqual([(await pending).kind, (await pending).weightKg], ["tare", 23450]);
    await link.attachDriver(null);
  });
});

describe("Official form capture", () => {
  test("the matching second line unlocks a button; motion, changes and link errors close it", async () => {
    const { link, port } = await openLink();
    const ready = () => link.getSnapshot().canRead;
    const changes: boolean[] = [];
    const stop = link.watch(() => changes.push(ready()));
    assert.equal(ready(), false);
    port.line(23450);
    const one = link.getSnapshot();
    assert.throws(() => link.takeNow("gross", one), refused("settling"));
    port.line(23450);
    port.line(23450);
    assert.deepEqual(changes, [false, true], "notify on the second line, not every repeated frame");
    const shown = link.getSnapshot();
    assert.throws(() => link.takeNow("gross", one), refused("settling"));
    assert.equal(link.takeNow("gross", shown).weightKg, 23450);
    port.line(23460);
    assert.equal(ready(), false);
    port.line(23460);
    assert.equal(ready(), true);
    assert.throws(() => link.takeNow("tare", shown), refused("settling"), "never take a different weight than the one displayed");
    assert.equal(link.takeNow("tare", link.getSnapshot()).weightKg, 23460);
    for (const frame of [
      cas22Frame({ status: "US", data: "23460" }), cas22Frame({ status: "OL", data: "23460" }),
      cas22Frame({ mode: "NT", data: "23460" }), cas22Frame({ hold: true, data: "23460" }),
      cas22Frame({ data: "0" }), cas22Frame({ data: "-50" }),
    ]) {
      port.bytes(frame);
      port.bytes(frame);
      assert.equal(ready(), false);
      assert.throws(() => link.takeNow("gross", link.getSnapshot()), ScaleReadError);
      port.line(23460);
      assert.equal(ready(), false);
      port.line(23460);
      assert.equal(ready(), true);
    }
    port.lineError("ParityError");
    assert.equal(ready(), false);
    port.line(23460);
    port.line(23460);
    const closing = link.attachDriver(null);
    assert.equal(ready(), false, "invalidate before the old port finishes closing");
    await closing;
    assert.equal(ready(), false);
    stop();
  });

  test("the earlier frame expiring disables capture before the display clears", async (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { link, port } = await openLink();
    port.line(10000);
    now = 800;
    t.mock.timers.tick(800);
    port.line(10000);
    assert.equal(link.getSnapshot().canRead, true);
    now = FRESH_MS + 2;
    t.mock.timers.tick(now - 800);
    assert.equal(link.getSnapshot().canRead, false);
    assert.equal(shownKg(link), 10000);
    now += 800;
    t.mock.timers.tick(800);
    assert.equal(shownKg(link), null);
    port.line(12000);
    port.line(12000);
    const visible = link.getSnapshot();
    now += FRESH_MS + 2; // Simulate a delayed timer on a busy browser thread.
    assert.equal(visible.canRead, true);
    assert.throws(() => link.takeNow("tare", visible), refused("no_data"));
    assert.equal(link.getSnapshot().canRead, false);
    await link.attachDriver(null);
  });
});
