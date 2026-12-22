import { strict as assert } from "node:assert";
import { test } from "node:test";
import { identityKeys, restrictionKey } from "./restriction-keys";

test("Vehicle punctuation, casing and spaces normalize without conflating distinct plates", () => {
  assert.equal(restrictionKey("plate","77 js-433"), restrictionKey("plate","77JS433"));
  assert.notEqual(restrictionKey("plate","77JS433"), restrictionKey("plate","77JS434"));
});

test("The driver's full name and both company roles are checked with Azerbaijani casing", () => {
  assert.deepEqual(identityKeys({driverName:" SƏFƏROV  GƏRAY ", senderCompanyName:"«Dəniz» MMC",
    receiverCompanyName:"İNŞAAT-MMC", plateNumber:"77-JS-433"}), [
    ["plate","77JS433"],["driver","səfərovgəray"],["company","dənizmmc"],["company","inşaatmmc"],
  ]);
  assert.deepEqual(identityKeys({driverName:"",receiverCompanyName:null}), []);
});
