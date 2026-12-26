'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { expectedNextDates } = require('./browser/wide-layout-expectations');
const schedule = require('./fixtures/data/groups/11a.json');
const bells = require('./fixtures/data/bells.json');
const calendar = require('./fixtures/data/calendar.json');
const { valid_to: validTo } = require('./fixtures/data/groups/index.json');
const dates = (date, width, mobile = false) => expectedNextDates({ date, width, mobile, group: '11-А', schedule, bells, calendar, validTo });

test('ultrawide before winter holiday: three, two, one, then zero valid upcoming days', () => {
  assert.deepEqual(dates('2026-12-24', 3440), ['2026-12-25', '2026-12-26', '2026-12-28']);
  assert.deepEqual(dates('2026-12-25', 3440), ['2026-12-26', '2026-12-28']);
  assert.deepEqual(dates('2026-12-26', 3440), ['2026-12-28']);
  assert.deepEqual(dates('2026-12-28', 3440), []);
});
test('layout oracle respects display capacity and never invents January classes', () => {
  assert.deepEqual(dates('2026-12-24', 2560), ['2026-12-25', '2026-12-26']);
  assert.deepEqual(dates('2026-12-24', 5120), ['2026-12-25', '2026-12-26', '2026-12-28']);
  assert.deepEqual(dates('2026-12-25', 412, true), []);
  assert.deepEqual(dates('2027-01-12', 3440), []);
});
