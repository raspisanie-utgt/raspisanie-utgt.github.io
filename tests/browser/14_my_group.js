// Только «Моя группа»: миграция, чужие ссылки, темы, телефон и offline/PWA.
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
          await p.locator('#groupBtn').click();
          await p.locator('[data-group="11-А"]').click();
          await ready(p, '11-А');
          // Перезапуск из корня (включая start_url PWA) открывает основную, не последнюю группу.
          await p.goto(URL);
          await ready(p, '21-А');
          assert.equal(await p.locator('#myGroupBack').isVisible(), false);
          await p.goto(URL + '?group=' + encodeURIComponent('11-А'));
          await ready(p, '11-А');
          assert.equal(await p.locator('#myGroupBack').isVisible(), true);
          const overflow = await p.evaluate(() => {
            const ids = ['groupBtn', 'myGroupStar', 'themeBtn', 'myGroupBack'];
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
    // Собственная группа переходит на курс выше независимо от просматриваемой.
    const annual = await page(browser, { now: false });
    try {
      await annual.addInitScript(() => {
        localStorage.setItem('utgt-home-group', '11-А');
        localStorage.setItem('utgt-home-group-year', '2025');
        localStorage.setItem('utgt-group', '11-П');
        localStorage.setItem('utgt-group-year', '2026');
      });
      await annual.goto(URL);
      await ready(annual, '21-А');
      assert.equal(await annual.evaluate(() => localStorage.getItem('utgt-home-group-year')), '2026');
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
      await p.ctx.setOffline(true);
      await p.reload();
      await ready(p, '21-А');
      await p.locator('#myGroupBack').click();
      await ready(p, '11-А');
      await p.goto(URL);
      await ready(p, '11-А');
      assert.equal(await p.evaluate(() => localStorage.getItem('utgt-home-group')), '11-А');
    } catch (e) { problems.push('PWA/offline: ' + e.message); }
    finally { await p.ctx.close(); }
  } finally { await browser.close(); }
  report('Моя группа', problems);
  if (problems.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
