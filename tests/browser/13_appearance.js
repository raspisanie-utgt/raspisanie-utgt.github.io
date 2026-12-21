const assert = require('node:assert/strict');
const { URL, launch, page, report } = require('./lib');
(async () => {
  const browser = await launch();
  const problems = [];
  try {
    for (const mode of ['weather', 'season', 'manual']) {
      const p = await page(browser, { now: false, dark: mode === 'manual' });
      try {
        await p.clock.setFixedTime(new Date('2026-12-21T11:00:00+03:00'));
        const external = [];
        p.on('request', r => { if (r.url().includes('open-meteo.com')) external.push(r.url()); });
        await p.addInitScript(mode => {
          localStorage.setItem('utgt-appearance-v1', JSON.stringify({mode, manual:'rain', intensity:100, holidays:true}));
          localStorage.setItem('utgt-ukhta-weather-v1', '{}');
        }, mode);
        await p.goto(URL + '?group=' + encodeURIComponent('11-А'));
        await p.waitForSelector('#list .lesson, #list .empty');
        await p.locator('#appearanceBtn:enabled').waitFor();
        await p.locator('canvas.appearance-layer').waitFor();
        assert.equal(await p.locator('#appearanceForm [name=mode]').inputValue(), 'winter');
        assert.equal(await p.locator('#appearanceRange').inputValue(), '65');
        assert.equal(await p.locator('#preview-notice, #lightDemo, #tryBlizzard').count(), 0);
        assert.equal(await p.locator('script[src*="winter-effects.js?v="]').count(), 1);
        assert.equal(await p.evaluate(() => localStorage.getItem('utgt-appearance-v1')), null);
        assert.equal(await p.evaluate(() => localStorage.getItem('utgt-ukhta-weather-v1')), null);
        await p.locator('#appearanceBtn').click();
        const choice = p.locator('#appearanceForm [name=mode]');
        await choice.selectOption('manual');
        await p.locator('#appearanceManual select').selectOption('rain');
        assert.equal(await p.locator('[name=accumulation]').isVisible(), false);
        await choice.selectOption('off');
        await p.locator('#appearanceForm .appearance-close').click();
        await p.reload();
        await p.locator('#appearanceBtn:enabled').waitFor();
        assert.equal(await choice.inputValue(), 'off');
        assert.equal(await p.locator('.appearance-layer, .utgt-snow-drift, .timer.lit').count(), 0);
        assert.deepEqual(external, []);
        problems.push(...p.errs);
      } catch (error) { problems.push(mode + ': ' + error.message); }
      finally { await p.ctx.close(); }
    }
  } finally { await browser.close(); }
  report('Новогоднее оформление и изоляция настроек', problems);
  if (problems.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
