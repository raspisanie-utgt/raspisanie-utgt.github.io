const assert = require('node:assert/strict');
const { URL, launch, page, read, report } = require('./lib');
const semester = new Date('2026-12-14T11:00:00+03:00');

async function probe(browser, width) {
  const group = '21-С';
  const source = read('data/groups/21s.json');
  const known = { ...source, verified: true, days: { 5: [
    { lessons: [3, 4], subject: 'Математика', teacher: 'Петров А.Б.', room: '1-25' }
  ] } };
  const schedule = structuredClone(known);
  schedule.verified = true;
  schedule.days[5] = [{ lessons: [3, 4], subject: 'Математика', teacher: '?', room: '1-25' },
    { lessons: [5, 6], subject: 'Физика', teacher: 'Петров А.Б.', room: '2-?' }];
  const p = await page(browser, { w: width, h: width < 700 ? 780 : 900, mob: width < 700 });
  let verified = false;
  const readGroup = route => route.fulfill({ json: verified ? known : schedule });
  const location = URL + '?group=' + encodeURIComponent(group);
  const writes = [];
  const watch = tab => tab.on('request', request => {
    if (request.method() === 'GET') return;
    const url = new globalThis.URL(request.url());
    if (request.method() === 'HEAD' && url.origin === new globalThis.URL(URL).origin && url.pathname.endsWith('/data/health.json')) return;
    writes.push({ method: request.method(), path: url.pathname });
  });
  try {
    watch(p);
    await p.clock.setFixedTime(semester);
    await p.ctx.route('**/data/groups/index.json', r => r.fulfill({ json: {
      ...read('data/groups/index.json'), valid_from: '2026-09-01', valid_to: '2027-01-11'
    } }));
    await p.ctx.route('**/data/groups/11a.json', r => r.fulfill({ json: { ...known, group: '11-А' } }));
    // No requests to the deployed receiver, even on a regression.
    await p.ctx.route('**/vote', r => r.abort());
    await p.route('**/data/groups/21s.json', readGroup);
    await p.goto(URL + '?group=' + encodeURIComponent('11-А'));
    await p.locator('#list .lesson, #list .empty').first().waitFor();
    assert.equal(await p.locator('#roomSurvey').isVisible(), false);
    await p.evaluate(() => localStorage.setItem('utgt-home-group', '11-А'));
    await p.goto(location);
    await p.locator('#list .lesson, #list .empty').first().waitFor();
    assert.equal(await p.locator('#roomSurvey').isVisible(), false, 'visitors from another home group are not asked');
    await p.evaluate(() => localStorage.setItem('utgt-home-group', '21-С'));
    if (width === 360) {
      await p.route('**/data/groups/21s.json', r => r.fulfill({
        json: schedule, headers: { 'X-Utgt-Saved': '1' }
      }), { times: 1 });
    }
    await p.reload();
    await p.locator('#list .lesson, #list .empty').first().waitFor();
    const panel = p.locator('#roomSurvey');
    if (width === 360) {
      const saved = () => p.locator('#netBtn').getAttribute('aria-label');
      assert.equal(await panel.isVisible(), false, 'do not ask from an offline copy');
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await p.route('**/data/groups/21s.json', async r => { await gate; await readGroup(r); }, { times: 1 });
      try {
        await Promise.all([p.waitForRequest('**/data/groups/21s.json', { timeout: 5000 }),
          p.evaluate(() => window.dispatchEvent(new Event('online')))]);
        assert.match(await saved(), /сохран[её]н/i, 'a newer index is not a newer group file');
        assert.equal(await panel.isVisible(), false, 'still waiting for the group file');
      } finally { release(); }
      await panel.waitFor({ timeout: 5000 });
      assert.doesNotMatch(await saved(), /сохран[её]н/i);
    }
    const open = () => panel.locator('#roomSurveyOpen').click();
    const submit = panel.getByRole('button', { name: 'Отправить' });
    await open();
    const inputs = panel.locator('input');
    assert.equal(await inputs.count(), 2);
    const first = inputs.first();
    await first.fill('name@example.com');
    assert.equal(await first.getAttribute('aria-invalid'), 'true');
    await first.fill('Петров А. Б.');
    assert.equal(await first.getAttribute('aria-invalid'), 'true');
    assert.match(await panel.innerText(), /Только фамилия преподавателя/);
    await first.press('Enter');
    assert.equal(await submit.isEnabled(), false);
    await first.fill('Петров');
    assert.equal(await first.getAttribute('aria-invalid'), 'false');
    assert.equal(await inputs.last().inputValue(), '');
    assert.equal(await submit.isEnabled(), true);
    assert.equal(p.url(), location);
    assert.deepEqual(writes, []);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    await p.locator('.tabs button[data-day="week"]:visible').first().click();
    await p.locator('#weekView').waitFor();
    await panel.getByRole('button', { name: 'Пропустить' }).click();
    await panel.waitFor({ state: 'hidden' });
    await p.reload();
    await p.locator('#list .lesson, #list .empty').first().waitFor();
    assert.equal(await panel.isVisible(), false);

    const newTab = await p.ctx.newPage();
    await newTab.clock.setFixedTime(semester);
    watch(newTab);
    await newTab.route('**/data/groups/21s.json', readGroup);
    await newTab.goto(location);
    const nextPanel = newTab.locator('#roomSurvey');
    await nextPanel.locator('#roomSurveyOpen').click();
    verified = true;
    await newTab.reload();
    await newTab.locator('#list .lesson, #list .empty').first().waitFor();
    assert.equal(await nextPanel.isVisible(), false, 'known classroom removes the question');
    verified = false;
    await newTab.reload();
    await nextPanel.locator('#roomSurveyOpen').click();
    const received = [];
    await newTab.route('**/vote', route => {
      received.push(route.request().postDataJSON());
      if (received.length === 1) return route.abort();
      return route.fulfill({ json: { ok: true }, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await nextPanel.locator('input').first().fill('петров');
    await nextPanel.locator('input').first().press('Enter');
    await nextPanel.getByText('Не удалось подтвердить', { exact: false }).waitFor({ timeout: 5000 });
    await nextPanel.getByRole('button', { name: 'Отправить' }).click();
    await nextPanel.getByText('Спасибо!', { exact: false }).waitFor({ timeout: 5000 });
    assert.equal(received.length, 2);
    assert.deepEqual(received[0], received[1]);
    assert.equal(received[0].group, group);
    assert.equal(received[0].votes.length, 1);
    assert.equal(received[0].votes[0].value, 'Петров');
    await newTab.reload();
    await nextPanel.locator('#roomSurveyOpen').click();
    assert.equal(await nextPanel.locator('input').count(), 1);
    await nextPanel.getByRole('button', { name: 'Больше не показывать' }).click();
    await nextPanel.waitFor({ state: 'hidden' });
    const lastTab = await p.ctx.newPage();
    await lastTab.clock.setFixedTime(semester);
    await lastTab.route('**/data/groups/21s.json', readGroup);
    await lastTab.goto(location);
    await lastTab.locator('#list .lesson, #list .empty').first().waitFor();
    assert.equal(await lastTab.locator('#roomSurvey').isVisible(), false);
    assert.equal(await lastTab.evaluate(() => localStorage.getItem('utgt-room-survey-never')), '1');
    assert.deepEqual(writes.filter(w => w.method === 'POST'), [{ method: 'POST', path: '/vote' }, { method: 'POST', path: '/vote' }]);
    return p.errs;
  } finally { await p.ctx.close(); }
}

(async () => {
  const browser = await launch();
  const problems = [];
  try {
    for (const width of [360, 1366]) {
      try { problems.push(...(await probe(browser, width)).map(problem => `${width}px: ${problem}`)); }
      catch (error) { problems.push(`${width}px: ${error.stack || error}`); }
    }
  } finally { await browser.close(); }
  report('Group-specific voluntary timetable suggestions', problems);
  if (problems.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
