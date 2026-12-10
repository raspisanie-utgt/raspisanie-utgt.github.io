const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../site/agenda.js");
const schedule = require("./fixtures/data/groups/11a.json");
const bells = require("./fixtures/data/bells.json");
const day = "2026-12-09";
const metadata = {id:"test-event",name:"Встреча",dress:"yes",details:"За 10 минут",start:"09:10",end:"10:00"};
const row = {lessons:[1,2],time:null,subject:"Мероприятие",room:"акт. зал",uncertain:false,event:metadata};

test("мероприятие заменяет первую пару, имеет своё время и не меняет остальные пары", () => {
  const ordinary = A.build(day,schedule,bells,null);
  const ag = A.build(day,schedule,bells,{changes:[row]});
  const events = ag.items.filter(x=>x.event);
  assert.equal(events.length,1);
  assert.deepEqual(events[0].lessons,[1,2]);
  assert.deepEqual([events[0].startText,events[0].endText],["09:10","10:00"]);
  assert.deepEqual(events[0].event,metadata);
  assert.deepEqual(ag.items.filter(x=>x.lessons[0]>=3),ordinary.items.filter(x=>x.lessons[0]>=3));
  assert.match(A.shortText(ag,null),/парадная форма обязательна/);
});
test("дополнительное мероприятие не удаляет пары и без кабинета не объявляется дистантом", () => {
  const extra = {...row,lessons:[],time:"18:00",room:"",event:{...metadata,start:"18:00",end:"18:25",dress:"no"}};
  const ordinary = A.build(day,schedule,bells,null);
  const ag = A.build(day,schedule,bells,{changes:[extra]});
  assert.equal(ag.items.length,ordinary.items.length+1);
  const item = ag.items.find(x=>x.event);
  assert.equal(item.endText,"18:25");
  assert.match(A.roomNotice(item),/Место мероприятия/);
  assert.doesNotMatch(A.roomNotice(item),/дистант/);
  assert.match(A.shortText(ag,null),/парадная форма не требуется/);
});
