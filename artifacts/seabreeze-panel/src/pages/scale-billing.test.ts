import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, amountInput, matches, money, parseAmount, picks } from "./scale-billing-data";

test("tariffs, opening amounts and payments are exact qəpik values", () => {
  for (const [input, value] of [
    ["0,01", 1], ["0.29", 29], [" 2.3 ", 230], ["012", 1200], ["9999999,99", 999999999],
  ] as const) {
    assert.equal(parseAmount(input), value);
    assert.equal(parseAmount(amountInput(value)), value);
  }
  for (const input of ["", "0", "0.00", "1 000", "-3", "+7", "7,9.1", "7.096", "2e1", "10000000", "1,000"]) {
    assert.equal(parseAmount(input), null);
  }
  assert.equal(money(0), "0,00\u00a0₼");
  assert.equal(money(100001), "1\u00a0000,01\u00a0₼");
  assert.equal(money(-200), "−2,00\u00a0₼");
});

test("account filters and payment defaults use exact company and project IDs", () => {
  const account = {companyId: 4, projectId: 9, companyName:"Şirkət",projectName:"Layihə"};
  assert.ok(matches(account, 4, 9));
  assert.ok(matches(account, 4, 0));
  assert.ok(matches(account, 0, 9));
  assert.ok(matches(account, 0, 0));
  assert.equal(matches(account, 5, 9), false);
  assert.equal(matches(account, 4, 2), false);
  assert.deepEqual(picks(account), {company:{id:4,label:"Şirkət"}, project:{id:9,label:"Layihə"}});
});

test("one ticket charged across two projects sums both rates and keeps unrelated advances separate", () => {
  const common = { companyId: 1, companyName: "Şirkət A", opening: 0, paid: 0, count: 1 };
  const accounts = [
    { ...common, projectId: 1, projectName: "A", charged: 500, balance: 500 },
    { ...common, projectId: 2, projectName: "B", charged: 700, balance: 700 },
    { ...common, projectId: 3, projectName: "C", charged: 0, count: 0, paid: 300, balance: -300 },
  ];
  assert.deepEqual(aggregate(accounts), { opening: 0, charged: 1200, paid: 300, count: 2, due: 1200, credit: 300 });
});
