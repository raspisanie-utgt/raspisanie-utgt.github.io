const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../site/agenda.js');
const T = require('../site/teachers.js');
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

test('при совпадении предмета пустая аудитория из распоряжения не подменяется обычной', () => {
  const pair = {lessons:[1,2], subject:'История', teacher:'Петрова А.А.', room:'1-25'};
  const base = {days:{'2':[pair]}};
  const update = {changes:[{lessons:pair.lessons, subject:pair.subject, room:''}],ocr_ok:true};
  const item = A.build('2026-12-15', base, bells, update).items[0];
  assert.equal(item.teacher, pair.teacher);
  assert.equal(item.room, '');
  assert.match(A.roomNotice(item), /возможен дистант/);
  assert.equal(A.build('2026-12-15', base, bells, null).items[0].room, '1-25');
});

test('уточнение кабинета только у той языковой подгруппы, для которой вышло распоряжение', () => {
  const en = 'Иностранный язык (английский)', de = 'Иностранный язык (немецкий)';
  const pair = {lessons:[1,2], subject:en+' / '+de, teacher:'Баякчан Л.А. / Хаменева И.И.', room:'2-15 / 1-14'};
  const update = {changes:[{lessons:pair.lessons, subject:en, room:''}],ocr_ok:true};
  const ag = A.build('2026-12-15', {days:{'2':[pair]}}, bells, update);
  const english = A.forLanguage(ag, 'английский').items[0], german = A.forLanguage(ag, 'немецкий').items[0];
  assert.equal(english.room, '');
  assert.match(A.roomNotice(english), /возможен дистант/);
  assert.equal(german.room, '1-14');
  assert.equal(german.changed, false);
  assert.equal(english.changed, true);
  assert.equal(A.roomNotice(german), '');
  const combined = A.forLanguage(ag, null).items[0];
  assert.match(combined.room, /1-14/);
  assert.doesNotMatch(combined.room, /2-15/);
  assert.match(A.roomNotice(combined), /английск/);
  const resolved = A.build('2026-12-15', {days:{'2':[pair]}}, bells, {
    changes:[...update.changes, {lessons:pair.lessons, subject:en, room:'1-25'}], ocr_ok:true
  });
  assert.equal(A.roomNotice(A.forLanguage(resolved, 'английский').items[0]), '');
  assert.equal(A.forLanguage(resolved, 'немецкий').items[0].room, '1-14');
  const forTeacher = (name, change) => T.day(name, '2026-12-15', [
    {group:'11-А', schedule:{days:{'2':[pair]}}}
  ], bells, {}, () => change).items[0];
  const first = forTeacher('Баякчан Л.А.', update);
  assert.deepEqual(first.rooms, []);
  assert.deepEqual(first.missingRoomGroups, ['11-А']);
  const second = forTeacher('Хаменева И.И.', update);
  assert.deepEqual(second.rooms, ['1-14']);
  assert.equal(second.changed, false);
  const noGermanRoom = {changes:[{lessons:pair.lessons, subject:de, room:''}],ocr_ok:true};
  assert.deepEqual(forTeacher('Хаменева И.И.', noGermanRoom).rooms, []);
  assert.deepEqual(forTeacher('Баякчан Л.А.', noGermanRoom).rooms, ['2-15']);
});
