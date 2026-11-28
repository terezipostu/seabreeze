/*
 * Who a tab may send for, followed by hand.
 *
 * Rəşad (id 4) is at the weighbridge; his tab stays open. In another tab of
 * the same browser he is signed out and Leyla (id 9) signs in — both tabs now
 * run under Leyla's session, but the first one still shows Rəşad.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { SessionGate } from "./session-gate";

const rashad = { id: 4, fullName: "Rəşad Əliyev", createsScaleRecords: true };
const leyla = { id: 9, fullName: "Leyla Həsənova", createsScaleRecords: true };

describe("who a tab may send for", () => {
  test("the user its screen shows, while nothing says otherwise", () => {
    const gate = new SessionGate();
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [null, null, false]);
    gate.set(rashad);
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [rashad, rashad, false]);
  });

  test("told that another tab signed somebody in or out: nobody, until the server has answered", () => {
    const gate = new SessionGate();
    gate.set(rashad);
    gate.doubt();
    // The record he is writing at this moment is still written down under his name; it is only not sent.
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [rashad, null, true]);
  });

  test("the server says Leyla is signed in: Rəşad's tab sends for nobody, then for Leyla once its screen shows her", () => {
    const gate = new SessionGate();
    gate.set(rashad);
    gate.doubt();
    gate.confirm(leyla.id);
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [null, null, false]);
    gate.set(leyla);
    assert.deepEqual([gate.shown(), gate.sender()], [leyla, leyla]);
  });

  test("the screen showing Leyla before the answer has come does not end the doubt", () => {
    const gate = new SessionGate();
    gate.set(rashad);
    gate.doubt();
    gate.set(leyla);
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [leyla, null, true]);
    gate.confirm(leyla.id);
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [leyla, leyla, false]);
  });

  test("the server says Rəşad is still signed in (he signed in again in the other tab): sending goes on", () => {
    const gate = new SessionGate();
    gate.set(rashad);
    gate.doubt();
    gate.confirm(rashad.id);
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [rashad, rashad, false]);
  });

  test("the server says nobody is signed in: the tab sends for nobody", () => {
    const gate = new SessionGate();
    gate.set(rashad);
    gate.doubt();
    gate.confirm(null);
    assert.deepEqual([gate.shown(), gate.sender(), gate.inDoubt()], [null, null, false]);
  });
});
