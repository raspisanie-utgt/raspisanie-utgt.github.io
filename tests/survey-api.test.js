const { test } = require('node:test');
const assert = require('node:assert/strict');
const { questions } = require('../site/room-survey.js');
const schedule = { group: '21-С', verified: true, days: { 3: [
  { lessons: [3, 4], subject: 'Алгебра', room: '2-?', teacher: '?' }
] } };
const index = { groups: [{ group: '21-С', file: '21s.json', verified: true }],
  valid_from: '2026-09-01', valid_to: '2027-01-11' };
const load = name => ({ 'index.json': index, '21s.json': schedule }[name]);
const day = '2026-12-11';
const request = { group: '21-С', votes: questions(schedule, schedule.group, day, {
  validFrom: index.valid_from, validTo: index.valid_to
}).map(q => ({ key: q.key, id: crypto.randomUUID(), value: q.kind === 'teacher' ? 'Петров' : '2-15' })) };

test('write endpoint has no public reader, rejects cross-site forms and enforces limits before fetching', async () => {
  const { default: worker } = await import('../workers/survey/worker.mjs');
  const req = async (path, method, origin, type, rate, body) => worker.fetch(new Request('https://worker.test' + path,
    { method, headers: { Origin: origin, 'Content-Type': type }, body }), { SUBMISSIONS: { limit: async () => ({ success: rate }) } });
  const site = 'https://raspisanie-utgt.github.io';
  assert.equal((await req('/summary', 'GET', site)).status, 404);
  assert.equal((await req('/vote', 'GET', site)).status, 405);
  assert.equal((await req('/vote', 'OPTIONS', site)).headers.get('Access-Control-Allow-Origin'), site);
  assert.equal((await req('/vote', 'POST', 'https://other.invalid', 'application/json')).status, 403);
  assert.equal((await req('/vote', 'POST', site, 'text/plain')).status, 415);
  assert.equal((await req('/vote', 'POST', site, 'application/json', false)).status, 429);
  assert.equal((await req('/vote', 'POST', site, 'application/json', true, 'x'.repeat(1601))).status, 400);
});

test('server recomputes gaps for the group, dates and active semester, rejects forged or stale ballots', async () => {
  const { collect } = await import('../workers/survey/worker.mjs');
  const attempt = (v, at = day, source = load) => collect(v, Date.parse(at), source);
  const ok = await attempt(request);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.rows.map(r => r.value), ['Петров', '2-15']);
  assert.ok(ok.rows.every(r => r.label.includes('21-С · Среда, 2-я пара · Алгебра')));
  const [teacher, room] = request.votes;
  for (const votes of [[], [teacher, teacher], [{ ...teacher, value: 'Петров О.И.' }], [{ ...room, value: '1-25' }],
    [{ ...teacher, id: 'name' }], [{ ...teacher, value: '' }], [null]]) {
    assert.equal((await attempt({ ...request, votes })).status, 400);
  }
  assert.equal((await attempt(request, '2027-01-11T21:00:00Z')).status, 409);
  assert.equal((await attempt({ ...request, group: '11-А' })).status, 409);
  assert.equal((await attempt({ ...request, votes: [{ ...room, key: 'other' }] })).status, 409);
  assert.equal((await attempt(request, day, n => n === 'index.json' ? index : { ...schedule, days: {} })).status, 409);
});

const config = { SURVEY_TARGET: 'raspisanie-utgt/private-test#9', SURVEY_ISSUES_TOKEN: 'offline' };
const base = 'https://api.github.com/repos/raspisanie-utgt/private-test';
function github() {
  const repo = { private: true, visibility: 'private', full_name: 'raspisanie-utgt/private-test' };
  const issue = { repository_url: base, number: 9, state: 'open', body: '<!-- utgt-private-suggestions-v1 -->' };
  const comments = [];
  async function call(url, options) {
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Bearer offline');
    assert.equal(options.cache, 'no-store');
    if (url === base) return Response.json(repo);
    if (url === base + '/issues/9') return Response.json({ ...issue, comments: comments.length });
    if (url.startsWith(base + '/issues/9/comments?')) {
      const start = (Number(new URL(url).searchParams.get('page')) - 1) * 100;
      return Response.json(comments.slice(start, start + 100));
    }
    assert.equal(url, base + '/issues/9/comments');
    assert.equal(options.method, 'POST');
    comments.push(JSON.parse(options.body));
    return Response.json({ id: comments.length }, { status: 201 });
  }
  return { repo, issue, comments, call };
}

test('one marked private issue only, with no redirects, public fallback, PR or closed issue writes', async () => {
  const { collect, publish } = await import('../workers/survey/worker.mjs');
  const { rows } = await collect(request, Date.parse(day), load);
  const ready = github();
  assert.equal(await publish([], config, ready.call), 204);
  assert.equal(ready.comments.length, 0);
  for (const [part, changes] of [
    ['repo', { private: false }], ['repo', { visibility: 'internal' }], ['repo', { archived: true }],
    ['repo', { full_name: 'someone/else' }], ['issue', { locked: true }], ['issue', { state: 'closed' }],
    ['issue', { repository_url: 'other' }], ['issue', { number: 2 }],
    ['issue', { pull_request: {} }], ['issue', { body: 'wrong thread' }]
  ]) {
    const api = github();
    Object.assign(api[part], changes);
    assert.equal(await publish(rows, config, api.call), 410);
    assert.equal(api.comments.length, 0);
  }
  assert.equal(await publish(rows, {}, () => assert.fail()), 503);
  await assert.rejects(() => publish(rows, config, () => Response.redirect('https://other.invalid/', 301)));
});

test('lost reply, simultaneous posts and retry across a page boundary do not duplicate a comment', async () => {
  const { collect, publish } = await import('../workers/survey/worker.mjs');
  const { rows } = await collect(request, Date.parse(day), load);
  const api = github();
  await assert.rejects(() => publish(rows, config, async (...args) => {
    const response = await api.call(...args);
    if (args[1].method === 'POST') throw Error('reply lost');
    return response;
  }));
  assert.equal(api.comments.length, 1);
  const body = api.comments[0].body;
  assert.match(body, /21-С · Среда, 2-я пара · Алгебра\n    Преподаватель — Петров/);
  assert.match(body, /Кабинет — 2-15/);
  assert.ok(!body.includes(request.votes[0].id) && !body.includes('offline'));
  api.comments.push(...Array(100).fill({ body: 'other' }));
  assert.equal(await publish(rows, config, api.call), 200);
  assert.equal(api.comments.length, 101);
  const second = rows.map(r => ({ ...r, id: crypto.randomUUID() }));
  await Promise.all([publish(second, config, api.call), publish(second, config, api.call)]);
  assert.equal(api.comments.length, 102);
});
