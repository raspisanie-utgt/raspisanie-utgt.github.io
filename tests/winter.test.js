const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../site/appearance-rules.js');

test('Оформление на Новый год включается и выключается по московскому времени', () => {
  const prefs = rules.normalize(null);
  const at = iso => rules.select(prefs, new Date(iso), null);
  assert.equal(at('2026-12-19T20:59:59Z').effect, 'none');
  assert.equal(at('2026-12-19T21:00:00Z').effect, 'snow');
  assert.equal(at('2026-12-21T09:00:00Z').holiday[0], 'new-year');
  assert.equal(at('2027-01-08T20:59:59Z').effect, 'snow');
  assert.equal(at('2027-01-08T21:00:00Z').effect, 'none');
  assert.equal(at('2027-07-14T00:00:00Z').holiday, null);
});

test('Явный выбор режима и отключение эффектов сохраняют приоритет', () => {
  const select = options => rules.select(rules.normalize(options), new Date('2026-12-21T11:00:00Z'), null);
  assert.equal(select({ mode: 'off' }).effect, 'none');
  assert.equal(select({ intensity: 0 }).holiday, null);
  assert.equal(select({ mode: 'manual', manual: 'rain' }).effect, 'rain');
  assert.equal(select({ holidays: false }).holiday, null);
});
