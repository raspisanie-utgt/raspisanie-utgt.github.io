// Реальный app.js, но все запросы счётчика перехватываются: таблица не изменяется.
const assert = require('node:assert/strict');
const { launch, page, open, report } = require('./lib');

(async () => {
  const browser = await launch(), problems = [];
  try {
    const p = await page(browser);
    let attempts = 0;
    await p.route('**/macros/s/**/exec*', async route => {
      attempts++;
      if (attempts === 1) return route.abort('failed');
      return route.fulfill({ status: 200, body: 'ok' });
    });
    await p.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    const firstAttempt = p.waitForRequest('**/macros/s/**/exec*');
    await open(p);
    await p.waitForFunction(() => window.VisitStats && window.Agenda);
    await p.clock.runFor(5000);
    await firstAttempt; // Часы не ожидают завершения сетевых событий и загрузки публичного сайта.
    await p.waitForFunction(() => !localStorage.getItem('utgt-counted'));
    assert.equal(attempts, 1, 'первый запрос должен завершиться сетевым отказом');
    const retry = p.waitForResponse('**/macros/s/**/exec*');
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await retry;
    await p.waitForFunction(() => localStorage.getItem('utgt-counted') === window.Agenda.moscowNow().date);
    assert.equal(attempts, 2, 'восстановление связи должно повторить отправку');
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await p.clock.runFor(5000);
    assert.equal(attempts, 2, 'повторный online не должен повторять успешную отправку');
    await p.reload();
    await p.locator('#list .lesson, #list .empty').first().waitFor();
    await p.waitForLoadState('networkidle');
    await p.clock.runFor(5000);
    assert.equal(attempts, 2, 'сохранённая дневная отметка должна переживать перезагрузку');
    await p.ctx.close();
  } catch (e) { problems.push(e.message); }
  finally { await browser.close(); }
  report('Повтор счётчика после сбоя сети (без записи в таблицу)', problems);
  process.exitCode = problems.length ? 1 : 0;
})().catch(e => { console.error(e.message); process.exitCode = 1; });
