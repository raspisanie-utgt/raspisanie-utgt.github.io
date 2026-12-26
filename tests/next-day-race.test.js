'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
// Exercise the exact browser implementation, with deferred asynchronous data
// and minimal element objects; no browser timing or network required.
const source = fs.readFileSync(path.join(__dirname, '../site/app.js'), 'utf8');
const from = source.indexOf('  var NEXT =');
const to = source.indexOf('  // полоса дней', from);
assert.ok(from >= 0 && to > from, 'next-day implementation found');
function harness() {
  const elements = new Map();
  const $ = id => { if (!elements.has(id)) elements.set(id, { hidden: true }); return elements.get(id); };
  const state = { group: '11-А', offset: 0, teacher: null, data: { index: { days: [] } } };
  const render = { token: 1 };
  const pending = [];
  const scheduleFor = () => new Promise(resolve => pending.push(resolve));
  const ctx = { state, render, outdated: token => token !== render.token, $, scheduleFor,
    window: { matchMedia: () => ({ matches: true }) },
    replaceRows: (list, html) => { list.innerHTML = html; }, shortOrderWarning: () => '',
    A: { addDays: (d, i) => d + ':' + i, isoWeekday: () => 1 },
    build: (d, plan) => ({ items: plan.empty ? [] : [1] }), zamenaFor: () => Promise.resolve(null), isDesk: () => true,
    zamenaForGroup: () => null, dayLabel: d => d, pairsMeta: () => '', cardsHTML: () => '', zamenaUpdate: () => null };
  vm.createContext(ctx);
  vm.runInContext(source.slice(from, to), ctx);
  return { ctx, state, render, pending, visible: () => ['', '2', '3', '4'].filter(n => !$('nextDay' + n).hidden), id: $ };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
test('switching to week while next-day schedule is loading keeps those columns hidden', async () => {
  const h = harness();
  h.ctx.renderNext('2026-12-25', {});
  h.state.offset = 'week'; h.render.token++; h.ctx.hideNext();
  h.pending[0]({}); await flush();
  assert.deepEqual(h.visible(), []);
});
test('Скрытые колонки не появляются после окончания старой загрузки', async () => {
  const h = harness();
  h.ctx.renderNext('old', {});
  h.ctx.hideNext();
  h.pending[0]({});
  await flush();
  assert.deepEqual(h.visible(), []);
});
test('Из двух запросов в одном представлении побеждает последний', async () => {
  const h = harness();
  h.ctx.renderNext('old', {});
  h.ctx.renderNext('new', {});
  h.pending[1]({});
  await flush();
  assert.equal(h.id('nextT').textContent, 'new:1');
  h.pending[0]({});
  await flush();
  assert.equal(h.id('nextT').textContent, 'new:1');
});
test('a stale response for a day with no upcoming lessons cannot hide newer day columns', async () => {
  const h = harness();
  h.ctx.renderNext('old', {});
  h.state.offset = 1; h.render.token++;
  h.ctx.renderNext('new', {});
  h.pending[1]({}); await flush();
  assert.equal(h.id('nextT').textContent, 'new:1');
  assert.equal(h.visible().length, 4);
  h.pending[0]({ empty: true }); await flush();
  assert.equal(h.visible().length, 4);
});
