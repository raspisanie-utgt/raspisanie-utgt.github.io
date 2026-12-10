const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../site/agenda.js');
const schedule = require('./fixtures/data/groups/11a.json');
const bells = require('./fixtures/data/bells.json');
const change = room => ({changes:[{lessons:[7,8,9,10],subject:'История',room,uncertain:false}]});

test('11-А: пустой кабинет в распоряжении №90 явно обозначен как неопределённость', () => {
  const day = A.build('2026-12-05',schedule,bells,change(''));
  const history = day.items.find(x=>x.subject==='История');
  assert.deepEqual(history.lessons,[7,8,9,10]);
  assert.equal(history.roomUnspecified,true);
  assert.match(A.roomNotice(history),/кабинет не указан — возможен дистант/);
  assert.match(A.shortText(day,change('')),/История \(кабинет не указан — возможен дистант, уточните у преподавателя\)/);
  assert.doesNotMatch(A.shortText(day,change('')),/дистант подтверждён|дистанционно/);
});
test('известный кабинет и обычное расписание не получают предположения о дистанте', () => {
  const day = A.build('2026-12-05',schedule,bells,change('1-3'));
  assert.doesNotMatch(A.shortText(day,change('1-3')),/дистант/);
  const base = A.build('2026-12-05',schedule,bells,null);
  assert.doesNotMatch(A.shortText(base,null),/дистант/);
  assert.equal(A.roomNotice({room:''}), '');
});
test('пустой кабинет у отмены не превращается в возможный дистант', () => {
  const day = A.build('2026-12-05',schedule,bells,{changes:[{lessons:[7,8],subject:A.CANCEL,room:''}]});
  assert.doesNotMatch(A.shortText(day,null),/дистант/);
});
