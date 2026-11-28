/*
 * The exit rule of a weighbridge trip, with numbers worked out by hand.
 *
 * A truck came in loaded: Brutto 41 280 kg was read at entry, Tara was not.
 * On the way out Tara 14 760 kg is read, so Netto = 41 280 − 14 760 = 26 520 kg.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { exitProblem, weightsAfter } from "./exit-rule";

describe("exit rule", () => {
  test("a weight read at entry counts at exit", () => {
    const w = weightsAfter({ grossKg: 41280, tareKg: null }, [{ kind: "tare", weightKg: 14760 }]);
    assert.deepEqual(w, { gross: 41280, tare: 14760, net: 26520 });
    assert.equal(exitProblem(w), null);
  });

  test("a record that already has both weights needs no new reading", () => {
    const w = weightsAfter({ grossKg: 41280, tareKg: 14760 }, []);
    assert.deepEqual(w, { gross: 41280, tare: 14760, net: 26520 });
    assert.equal(exitProblem(w), null);
  });

  test("one weight missing stops the exit", () => {
    assert.equal(exitProblem(weightsAfter({ grossKg: 41280, tareKg: null }, [])), "needBoth");
    assert.equal(exitProblem(weightsAfter({ grossKg: null, tareKg: undefined }, [{ kind: "tare", weightKg: 14760 }])), "needBoth");
    assert.equal(weightsAfter({ grossKg: 41280, tareKg: null }, []).net, null);
  });

  test("the latest reading of a kind replaces the earlier one", () => {
    // Tara read twice at exit: 14 800 first, 14 760 after the driver stepped off.
    const w = weightsAfter({ grossKg: 41280, tareKg: null }, [
      { kind: "tare", weightKg: 14800 },
      { kind: "tare", weightKg: 14760 },
    ]);
    assert.equal(w.tare, 14760);
    assert.equal(w.net, 26520);
    // Brutto read again at exit replaces the one read at entry: 41 300 − 14 760 = 26 540.
    const again = weightsAfter({ grossKg: 41280, tareKg: 14760 }, [{ kind: "gross", weightKg: 41300 }]);
    assert.equal(again.net, 26540);
  });

  test("Brutto smaller than Tara stops the exit; equal weights do not", () => {
    assert.equal(exitProblem(weightsAfter({ grossKg: 14000, tareKg: 14760 }, [])), "negative");
    const same = weightsAfter({ grossKg: 14760, tareKg: 14760 }, []);
    assert.equal(same.net, 0);
    assert.equal(exitProblem(same), null);
  });

  test("decimals of the indicator do not pick up floating-point dust", () => {
    // 20,3 − 10,1 = 10,2 (a plain subtraction gives 10.200000000000001)
    assert.equal(weightsAfter({ grossKg: 20.3, tareKg: 10.1 }, []).net, 10.2);
  });
});
