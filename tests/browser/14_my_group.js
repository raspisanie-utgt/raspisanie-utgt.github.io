// Избранные группы: миграция, переключение, сравнение, чужие ссылки и offline/PWA.
const assert = require('node:assert/strict');
const { URL, launch, page, report } = require('./lib');

(async () => {
  const browser = await launch(), problems = [];
  async function ready(p, group) {
    await p.waitForFunction(g => document.querySelector('#groupName').dataset.typed === g &&
      !document.querySelector('#myGroupStar').hidden, group).catch(async e => {
      throw new Error('Ожидалась ' + group + ': ' + JSON.stringify(await p.evaluate(() => ({
        shown: document.querySelector('#groupName').textContent,
        starHidden: document.querySelector('#myGroupStar').hidden,
        home: localStorage.getItem('utgt-home-group'),
        picker: document.querySelector('#picker').open
      }))) + '; ' + e.message);
    });
  }
  try {
    for (const theme of ['light', 'dark', 'auto']) {
      for (const w of [320, 393, 1366]) {
        const p = await page(browser, { w, mob: w < 1024, dark: theme === 'auto', now: false });
        p.setDefaultTimeout(10000);
        console.log('Проверка ' + theme + '/' + w);
        try {
          await p.addInitScript(theme => {
            if (theme !== 'auto') localStorage.setItem('utgt-theme', theme);
            if (!localStorage.getItem('my-group-fixture')) {
              localStorage.setItem('utgt-group', '11-А');
              localStorage.setItem('my-group-fixture', '1');
            }
          }, theme);
          await p.goto(URL + '?group=' + encodeURIComponent('21-А'));
          await ready(p, '21-А');
          assert.equal(await p.evaluate(() => localStorage.getItem('utgt-home-group')), '11-А');
          await p.locator('#myGroupBack').click();
          await ready(p, '11-А');
          assert.equal(await p.locator('#myGroupStar').getAttribute('aria-pressed'), 'true');
          await p.locator('#groupBtn').click();
          assert.equal(await p.locator('[data-group="11-А"]').getAttribute('aria-label'), '11-А, моя группа');
          await p.locator('[data-group="21-А"]').click();
          await ready(p, '21-А');
          await p.locator('#myGroupStar').click();
          assert.equal(await p.evaluate(() => localStorage.getItem('utgt-home-group')), '21-А');
          assert.equal(await p.evaluate(() => localStorage.getItem('utgt-second-group')), '11-А');
          await p.locator('#groupBtn').click();
          await p.locator('[data-group="11-А"]').click();
          await ready(p, '11-А');
          // Перезапуск из корня (включая start_url PWA) открывает основную, не последнюю группу.
          await p.goto(URL);
          await ready(p, '21-А');
          assert.equal(await p.locator('#myGroupBack').getAttribute('aria-pressed'), 'true');
          assert.equal(await p.locator('#secondGroup').innerText(), '11-А');
          await p.locator('#secondGroup').click();
          await ready(p, '11-А');
          assert.equal(await p.locator('#myGroupStar').getAttribute('aria-pressed'), 'true');
          assert.equal(await p.locator('#secondGroup').getAttribute('aria-pressed'), 'true');
          await p.locator('#myGroupBack').click();
          await ready(p, '21-А');
          await p.goto(URL + '?group=' + encodeURIComponent('11-А'));
          await ready(p, '11-А');
          assert.equal(await p.locator('#myGroupBack').isVisible(), true);
          const overflow = await p.evaluate(() => {
            const ids = ['groupBtn', 'myGroupStar', 'themeBtn', 'myGroupBack', 'secondGroup', 'compareGroups'];
            return ids.some(id => { const r = document.getElementById(id).getBoundingClientRect();
              return r.left < 0 || r.right > innerWidth; });
          });
          assert.equal(overflow, false, 'кнопки выходят за экран');
          assert.equal(await p.evaluate(() => document.documentElement.dataset.theme || 'auto'), theme);
          problems.push(...p.errs);
        } catch (e) { console.log(e.message); problems.push(`${theme}/${w}: ${e.message}`); }
        finally { await p.ctx.close(); }
      }
    }
    const pair = await page(browser, { w: 320, now: false });
    pair.setDefaultTimeout(7500);
    try {
      await pair.clock.setFixedTime(new Date('2026-12-21T09:57:00+03:00'));
      await pair.goto(URL + '?date=2026-12-21');
      const pick = group => pair.locator('#courses button[data-group="' + group + '"]').click();
      await pick('11-А');
      await ready(pair, '11-А');
      assert.equal(await pair.locator('#favoriteGroups').isVisible(), false);
      await pair.locator('#groupBtn').click();
      await pair.locator('#editFavorites').click();
      assert.equal(await pair.locator('#courses [data-group="11-А"]').isDisabled(), true);
      await pick('21-А');
      await ready(pair, '21-А');
      await pair.locator('.tabs button[data-day="1"]:visible').first().click();
      await pair.locator('#myGroupBack').click();
      await ready(pair, '11-А');
      assert.equal(await pair.locator('.tabs button[data-day="1"]:visible').first().getAttribute('aria-selected'), 'true');
      await pair.locator('#compareGroups').click();
      await pair.locator('#compareBody[aria-busy]').waitFor({ state: 'hidden' });
      assert.match(await pair.locator('#compareDate').innerText(), /22 декабря/);
      assert.equal(await pair.locator('#compareFirst').innerText(), '11-А');
      assert.equal(await pair.locator('#compareSecond').innerText(), '21-А');
      await pair.locator('#comparePrev').click();
      await pair.locator('#compareBody[aria-busy]').waitFor({ state: 'hidden' });
      assert.match(await pair.locator('#compareDate').innerText(), /21 декабря/);
      assert.equal(await pair.locator('#compareBody').evaluate(e => e.scrollWidth > e.clientWidth), false);
      await pair.locator('#groupCompare .close').click();
      await pair.locator('#groupBtn').click();
      await pick('31-Д');
      await ready(pair, '31-Д');
      await pair.locator('#myGroupStar').click();
      await pair.locator('#replaceFavorite .favorite-cancel').click();
      assert.equal(await pair.locator('#secondGroup').innerText(), '21-А');
      await pair.locator('#myGroupStar').click();
      await pair.locator('#replaceSecond').click();
      assert.equal(await pair.locator('#secondGroup').innerText(), '31-Д');
      await pair.locator('#myGroupBack').click();
      await ready(pair, '11-А');
      await pair.locator('#myGroupStar').click();
      await pair.goto(URL);
      await ready(pair, '31-Д');
      assert.equal(await pair.locator('#favoriteGroups').isVisible(), false);
      problems.push(...pair.errs);
    } catch (e) { problems.push('Две группы: ' + e.message); }
    finally { await pair.ctx.close(); }
    // Собственные группы переходят на курс выше независимо от просматриваемой.
    const annual = await page(browser, { now: false });
    try {
      await annual.addInitScript(() => {
        localStorage.setItem('utgt-home-group', '11-А');
        localStorage.setItem('utgt-home-group-year', '2025');
        localStorage.setItem('utgt-second-group', '21-А');
        localStorage.setItem('utgt-group', '11-П');
        localStorage.setItem('utgt-group-year', '2026');
      });
      await annual.goto(URL);
      await ready(annual, '21-А');
      assert.equal(await annual.evaluate(() => localStorage.getItem('utgt-home-group-year')), '2026');
      assert.equal(await annual.evaluate(() => localStorage.getItem('utgt-second-group')), '31-А');
    } catch (e) { problems.push('Переход курса: ' + e.message); }
    finally { await annual.ctx.close(); }
    const p = await page(browser, { sw: 'allow', now: false });
    p.setDefaultTimeout(15000);
    console.log('Проверка PWA/offline');
    try {
      await p.goto(URL + '?group=' + encodeURIComponent('11-А'));
      await ready(p, '11-А');
      await p.locator('#myGroupStar').click();
      await p.evaluate(() => navigator.serviceWorker.ready);
      await p.waitForFunction(() => !!navigator.serviceWorker.controller);
      await p.goto(URL + '?group=' + encodeURIComponent('21-А'));
      await ready(p, '21-А');
      await p.locator('#groupBtn').click();
      await p.locator('#editFavorites').click();
      await p.locator('#courses [data-group="21-А"]').click();
      await p.ctx.setOffline(true);
      await p.reload();
      await ready(p, '21-А');
      await p.locator('#myGroupBack').click();
      await ready(p, '11-А');
      await p.locator('#compareGroups').click();
      await p.waitForSelector('#compareBody .compare-meta');
      assert.doesNotMatch(await p.locator('#compareBody').innerText(), /не загрузилось|Часть данных недоступна/);
      await p.locator('#groupCompare .close').click();
      await p.goto(URL);
      await ready(p, '11-А');
      assert.equal(await p.evaluate(() => localStorage.getItem('utgt-home-group')), '11-А');
    } catch (e) { problems.push('PWA/offline: ' + e.message); }
    finally { await p.ctx.close(); }
  } finally { await browser.close(); }
  report('Мои группы', problems);
  if (problems.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
