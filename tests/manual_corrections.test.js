"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {applyCorrection} = require("../tools/manual_corrections.js");

const row = {lessons:[7,8],subject:"Физическая культура",room:"1-33",time:null,uncertain:false};
const hash = "a".repeat(40);
const order = {date:"2026-12-03",images:[{sha1:hash}],all_changes:{"41-С":[row],"11-А":[{...row}]}};
const patch = {id:"test-1",date:order.date,group:"41-С",sourceImages:[hash],reason:"Уточнение куратора",before:row,after:{...row,lessons:[9,10]}};

test("moves only the selected substitution and retains the original", () => {
  const snapshot = JSON.stringify(order);
  const out = applyCorrection(order,patch);
  assert.deepEqual(out.all_changes["41-С"][0].lessons,[9,10]);
  assert.equal(out.all_changes["41-С"][0].manual_correction.id,"test-1");
  assert.equal(JSON.stringify(order),snapshot);
  assert.deepEqual(out.all_changes["11-А"],order.all_changes["11-А"]);
});
test("rejects stale image, invalid date, and unknown group", () => {
  assert.throws(()=>applyCorrection(order,{...patch,sourceImages:["b".repeat(40)]}),/Source changed/);
  assert.throws(()=>applyCorrection(order,{...patch,date:"2026-12-04"}),/Date mismatch/);
  assert.throws(()=>applyCorrection(order,{...patch,group:"21-С"}),/Unknown group/);
});
test("rejects overlapping destination, ambiguous or already changed row", () => {
  assert.throws(()=>applyCorrection({...order,all_changes:{"41-С":[row,{...row,lessons:[9,10]}]}},patch),/overlaps/);
  assert.throws(()=>applyCorrection({...order,all_changes:{"41-С":[row,row]}},patch),/ambiguous/);
  assert.throws(()=>applyCorrection(applyCorrection(order,patch),patch),/Original row/);
});
test("rejects invalid numbers, unchanged or uncertain rows", () => {
  assert.throws(()=>applyCorrection(order,{...patch,after:{...row,lessons:[0]}}),/Invalid/);
  assert.throws(()=>applyCorrection(order,{...patch,after:{...row}}),/No change/);
  assert.throws(()=>applyCorrection(order,{...patch,after:{...row,uncertain:true}}),/Uncertain/);
});
