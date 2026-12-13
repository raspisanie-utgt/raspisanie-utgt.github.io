const assert = require('node:assert/strict');
const { test } = require('node:test');
const { questions, roomNumber, answerFor, slot } = require('../site/room-survey');
const period = { validFrom: '2026-09-01', validTo: '2027-01-11' };
const ask = (schedule, group = schedule.group, date = '2026-11-12') => questions(schedule, group, date, period);

test('a specific unknown Friday slot disappears when a verified room is supplied', () => {
  const group = { group: '21-С', verified: true, days: {
    5: [{ lessons: [3, 4], subject: 'Математические методы', teacher: 'Петров А.А.', room: '?' }],
    6: [{ lessons: [3, 4], subject: 'Математические методы', teacher: 'Петров А.А.', room: '1-3' }]
  } };
  const [q] = ask(group);
  assert.equal(ask(group).length, 1);
  assert.deepEqual([q.day, q.lessons], [5, [3, 4]]);
  group.days[5].find(row => row.subject === q.subject).room = '1-3';
  assert.deepEqual(ask(group), []);
  group.days[5][0].room = '?';
  assert.deepEqual(ask(group, '11-А'), []);
  assert.deepEqual(ask(group, group.group, '2027-01-12'), []);
  assert.deepEqual(questions(group, group.group, '2027-02-01', {
    validFrom: '2027-02-01', validTo: '2027-06-30'
  }), [], 'temporary survey must not restart next semester');
});

test('questions are bounded and skip activities or overlapping rows with ambiguous rooms', () => {
  const group = { group: '11-А', verified: true, days: { 1: [
    { lessons: [0], subject: 'Разговоры о важном', room: '' },
    { lessons: [1], subject: 'Производственная практика', room: '' },
    { lessons: [2], subject: 'Физика', room: '?' },
    { lessons: [2], subject: 'Физика', room: '1-25' },
    ...[3, 4, 5, 6].map(n => ({ lessons: [n], subject: 'Математика', teacher: 'Иванова А.А.', room: '2-?' }))
  ] } };
  assert.deepEqual(ask(group).map(q => [q.lessons[0], q.building]), [[3, '2'], [4, '2'], [5, '2']]);
  assert.deepEqual(ask({ ...group, verified: false }), []);
});

test('only the missing fact in the selected verified regular group is requested', () => {
  const schedule = { group: '21-С', verified: true, days: { 3: [
    { lessons: [1, 2], subject: 'История', room: '1-32', teacher: '?' },
    { lessons: [3, 4], subject: '', room: '1-10', week: 2 },
    { lessons: [5, 6], subject: 'Учебная практика', room: '' },
    { lessons: [7, 8], subject: 'Физика', cancelled: true }
  ] } };
  const [teacher, subject] = ask(schedule);
  assert.deepEqual(ask(schedule).map(q => q.kind), ['teacher', 'subject']);
  assert.equal(slot(subject), 'Среда, 2-я пара, 2-я неделя');
  assert.equal(slot(teacher), 'Среда, 1-я пара · История');
  assert.deepEqual(ask(schedule, '11-А'), []);
  assert.deepEqual(ask(schedule, null), []);
  assert.deepEqual(questions(schedule, '21-С', '2026-10-12', period, k => k === teacher.key), [subject]);
  schedule.days[3][0].teacher = 'Петров А.Б.';
  assert.deepEqual(ask(schedule), [subject]);
  assert.equal(answerFor(teacher, '  сОлОвьЁв-Сидоров ').value, 'Соловьёв-Сидоров');
  for (const invalid of ['Петров А. Б.', 'Алексей Петров', '@учитель', 'telegram.org', '1-3', '+7900', 'Петров\nИванов']) {
    assert.equal(answerFor(teacher, invalid).valid, false, invalid);
  }
  assert.equal(answerFor(subject, 'русский язык').value, 'Русский язык');
  assert.equal(answerFor(subject, 'Иванов А.А.').valid, false);
  assert.equal(answerFor(subject, '8 911 000 00 00').valid, false);
});

test('blank answers are allowed and only a classroom number in the requested building validates', () => {
  assert.deepEqual(roomNumber(''), { valid: true, value: '' });
  assert.deepEqual(roomNumber(' 2 — 1е ', '2'), { valid: true, value: '2-1Е' });
  for (const input of ['name@example.com', '2-15 Иван', '1-8', '2-00', '2-12-4']) {
    assert.equal(roomNumber(input, '2').valid, false, input);
  }
});
