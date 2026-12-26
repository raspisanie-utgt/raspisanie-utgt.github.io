const assert = require('node:assert/strict');
const { URL, launch, read, report } = require('./lib');

const cases = [
  // Открытая группа, вторая избранная, действия, основная после изменения.
  ['21-С', '21-С', ['#myGroupStar'], '11-А'],
  ['11-А', '21-С', ['#myGroupStar'], '21-С'],
  ['21-А', '21-С', ['#myGroupStar', '#replaceFirst'], '21-А'],
  ['21-А', '21-С', ['#myGroupStar', '#replaceSecond'], '11-А'],
  ['21-С', '', ['#myGroupStar'], '21-С'],
  ['11-А', '21-С', ['#groupBtn', '#editFavorites'], '21-С'],
  ['21-С', '21-С', ['#groupBtn', '#editFavorites'], '21-С']
];

async function check(browser, width, view, second, actions, expected) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: 'block' });
  try {
    const p = await context.newPage();
    p.setDefaultTimeout(8000);
    await p.clock.setFixedTime(new Date('2026-12-14T11:00:00+03:00'));
    await p.addInitScript(group => {
      localStorage.setItem('utgt-home-group', '11-А');
      localStorage.setItem('utgt-second-group', group);
      localStorage.setItem('utgt-home-group-year', '2026');
    }, second);
    const origin = new globalThis.URL(URL).origin;
    await context.route('**/*', route => {
      const req = route.request();
      if (new globalThis.URL(req.url()).origin !== origin || req.method() !== 'GET') return route.abort();
      return route.continue();
    });
    const index = read('data/groups/index.json');
    await context.route('**/data/groups/index.json', route => route.fulfill({
      json: { ...index, valid_from: '2026-09-01', valid_to: '2027-01-11' }
    }));
    const file = 'data/groups/' + index.groups.find(g => g.group === view).file;
    await context.route('**/' + file, route => route.fulfill({
      json: { ...read(file), verified: true, days: {
        5: [{ lessons: [3, 4], subject: 'Математика', teacher: '?', room: '1-25' }]
      } }
    }));
    await p.goto(URL + '?group=' + encodeURIComponent(view));
    await p.locator('#list .lesson, #list .empty').first().waitFor();
    const panel = p.locator('#roomSurvey');
    assert.equal(await panel.isVisible(), view === '11-А');
    for (const id of actions) await p.locator(id).click();
    assert.equal(await p.evaluate(() => localStorage.getItem('utgt-home-group')), expected);
    assert.equal(await panel.isVisible(), view === expected);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await launch();
  const failures = [];
  try {
    for (const width of [360, 1366]) {
      for (const args of cases) {
        try { await check(browser, width, ...args); }
        catch (error) { failures.push([width, ...args, error.message].join(' ')); }
      }
    }
  } finally {
    await browser.close();
  }
  report('Подсказки после смены избранных групп', failures);
  if (failures.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
