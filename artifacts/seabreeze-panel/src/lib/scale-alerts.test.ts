import { strict as assert } from "node:assert";
import { test } from "node:test";
import { materialLookup, weightAlerts, type WeightProfile } from "./scale-alerts";

const one: WeightProfile = { nTare:1, tare:12000, nLoad:1, load:[27000,27000,27000] };
test("A second reading warns strictly above ±300 kg even before gross is available", () => {
  for (const [tare,difference] of [[16000,4000],[12300,null],[11700,null],[11699,-301],[12301,301]] as const) {
    assert.equal(weightAlerts(one,null,tare).tareDifference,difference);
  }
  assert.equal(weightAlerts(undefined,null,16000).tareDifference,null);
  assert.equal(weightAlerts(one,39000,null).tareDifference,null);
  assert.equal(weightAlerts({...one,nTare:0},null,16000).tareDifference,null);
});

test("Invalid gross/tare and uncommon load are distinct findings", () => {
  assert.equal(weightAlerts(undefined,11000,12000).invalid,true);
  assert.equal(weightAlerts(one,35000,12000).invalid,false);
  const stable: WeightProfile = {...one,nLoad:5,load:[26000,27000,28000]};
  assert.equal(weightAlerts(stable,39000,12000).unusualLoad,false);
  assert.equal(weightAlerts(stable,16000,12000).unusualLoad,true);
  assert.equal(weightAlerts(stable,10000,12000).unusualLoad,false);
  assert.equal(weightAlerts(one,16000,12000).unusualLoad,false);
});

test("Material suggestions preserve grades, ignore exact hits and avoid ambiguous names", () => {
  const suggest = materialLookup([{ name:"Şeben 5/15" },{ name:"Armatur" },{ name:"Sement" },{ name:"Səmant" }]);
  assert.equal(suggest("Şebn 5/15"),"Şeben 5/15");
  assert.equal(suggest("Şeben 5/16"),null);
  assert.equal(suggest("armtaur"),"Armatur");
  assert.equal(suggest(" ARMATUR"),null);
  assert.equal(suggest("Səment"),null);
});

test("Two common load ranges are recognised while the gap is unusual", () => {
  const profile:WeightProfile={nLoad:100,nTare:100,tare:12000,load:[5000,10000,15000],
    landmarks:[...Array(9).fill(5000),10000,...Array(9).fill(15000)]};
  assert.equal(weightAlerts(profile,17000,12000).unusualLoad,false);
  assert.equal(weightAlerts(profile,27000,12000).unusualLoad,false);
  assert.equal(weightAlerts(profile,22000,12000).unusualLoad,true);
});
