const test = require("node:test");
const assert = require("node:assert/strict");
const {transition} = require("../tools/manual_correction_drafts");
const row={lessons:[7,8],subject:"Физическая культура",room:"1-33",time:null,uncertain:false};
const hash="a".repeat(40);
const order={date:"2026-12-03",images:[{sha1:hash}],all_changes:{"41-С":[row]}};
const patch={id:"draft-1",date:order.date,group:"41-С",sourceImages:[hash],reason:"Уточнение",before:row,after:{...row,lessons:[9,10]}};
const ctx={owner:"123",now:1000,order};
const event={actor:"123",peer:"123",eventId:"1",draftId:"draft-1",action:"preview",patch};
const confirm={...event,eventId:"2",action:"confirm"};
test("preview does not commit; explicit confirmation emits a separate patch",()=>{
  const p=transition(null,event,ctx);
  assert.equal(p.effect,null);
  assert.equal(p.state.draft.status,"pending");
  const c=transition(p.state,confirm,ctx);
  assert.equal(c.effect.kind,"commit-confirmed-patch");
  assert.deepEqual(c.previewOrder.all_changes["41-С"][0].lessons,[9,10]);
  assert.deepEqual(order.all_changes["41-С"][0].lessons,[7,8]);
  assert.equal(transition(c.state,confirm,ctx).duplicate,true);
  assert.throws(()=>transition(c.state,{...confirm,eventId:"3"},ctx),/No matching/);
});
test("rejects foreign user, group chat, expired draft and stale order",()=>{
  assert.throws(()=>transition(null,{...event,actor:"124"},ctx),/Owner private chat/);
  assert.throws(()=>transition(null,{...event,peer:"999"},ctx),/Owner private chat/);
  const p=transition(null,event,ctx);
  assert.throws(()=>transition(p.state,{...confirm,draftId:"wrong"},ctx),/No matching/);
  assert.throws(()=>transition(p.state,confirm,{...ctx,now:601000}),/expired/);
  assert.throws(()=>transition(p.state,confirm,{...ctx,order:{...order,images:[{sha1:"b".repeat(40)}]}}),/Source changed/);
});
test("cancel does not commit and prevents later confirmation",()=>{
  const p=transition(null,event,ctx);
  const c=transition(p.state,{...confirm,action:"cancel"},ctx);
  assert.equal(c.effect,null);
  assert.equal(c.state.draft.status,"cancelled");
  assert.throws(()=>transition(c.state,{...confirm,eventId:"3"},ctx),/No matching/);
});
