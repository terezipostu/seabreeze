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
import { DEFAULT_SCALE_CONNECTION } from "@workspace/scale";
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
