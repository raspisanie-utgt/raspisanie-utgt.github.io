const test=require("node:test");
const assert=require("node:assert/strict");
const A=require("../site/agenda.js");
const schedule=require("./fixtures/data/groups/11a.json");
const bells=require("./fixtures/data/bells.json");
const date="2026-12-09",group="11-А";
const baseline=A.build(date,schedule,bells,null);
const it=baseline.items.find(A.manualEligible);
const row=(p)=>({images:[],ocr_ok:true,manual_group:group,changes:[],manual_corrections:[p]});
const draft=(action,value,id)=>A.createManualCorrection(baseline,null,bells,group,it.lessons,action,value,id);
test("изменить кабинет, предмет и отменить обычную пару, не меняя базу",()=>{
  const room=draft("room","9-99","test-1");
  const result=A.build(date,schedule,bells,row(room.patch));
  assert.equal(result.items.find(x=>x.manual==="test-1").room,"9-99");
  assert.notEqual(it.room,"9-99");
  const subject=draft("subject",{subject:"Тестовый предмет",room:"1-10"},"test-2");
  assert.equal(subject.after.teacher,"");
  assert.equal(subject.after.subject,"Тестовый предмет");
  const cancel=draft("cancel",null,"test-3");
  const cancelled=A.build(date,schedule,bells,row(cancel.patch));
  assert.equal(cancel.after,null);
  assert(cancelled.cancelled.some(x=>x.manual==="test-3"));
  assert.equal(cancelled.items.length,baseline.items.length-1);
});
test("при изменении оригинала правка не применяется; отключение записи откатывает",()=>{
  const p=draft("room","9-99","test-4").patch;
  const stale=A.build(date,schedule,bells,{...row(p),images:[{sha1:"a".repeat(40)}]});
  assert.equal(stale.manual_conflicts[0].id,p.id);
  assert.deepEqual(stale.items,baseline.items);
  const inactive=A.build(date,schedule,bells,row({...p,active:false}));
  assert.deepEqual(inactive.items,baseline.items);
});
test("перенос не перезаписывает занятую пару",()=>{
  const oldPair=Math.ceil(it.lessons[0]/2);
  const occupied=baseline.items.find(x=>x!==it&&x.lessons.length&&Math.ceil(x.lessons[0]/2)!==oldPair);
  if(occupied)assert.throws(()=>draft("move",Math.ceil(occupied.lessons[0]/2),"test-5"),/занято/);
  const tiny={...baseline,items:[it],cancelled:[]};
  const dest=oldPair===1?2:1;
  const move=A.createManualCorrection(tiny,null,bells,group,it.lessons,"move",dest,"test-6");
  assert.equal(Math.ceil(move.after.lessons[0]/2),dest);
  assert.equal(move.after.teacher,it.teacher);
});
test("ручная правка действует только для своей группы",()=>{
  const p=draft("room","9-99","test-7").patch;
  const z={images:[],ocr_ok:true,all_changes:{},manual_corrections:{[group]:[p]}};
  assert.equal(A.zamenaForGroup(z,group).manual_corrections.length,1);
  assert.equal(A.zamenaForGroup(z,"21-А").manual_corrections.length,0);
});
