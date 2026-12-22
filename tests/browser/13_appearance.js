const assert = require('node:assert/strict');
const { URL, launch, page, report } = require('./lib');
(async () => {
  const browser = await launch();
  const problems = [];
  try {
    for (const mode of ['weather', 'season', 'manual']) {
      const p = await page(browser, { now: false, dark: mode === 'manual' });
      try {
        await p.clock.setFixedTime(new Date('2026-12-21T09:57:00+03:00'));
        // The real order leaves the public rolling index after a few weeks.
        await p.route('**/data/zameny/index.json', r => r.fulfill({ json: { days: ['2026-12-21'] } }));
        await p.route('**/data/zameny/2026-12-21.json', r => r.fulfill({ json: {
          date: '2026-12-21', ocr_ok: true, images: [],
          all_changes: { '11-А': [{ lessons: [1, 2], subject: 'Информатика', room: '1-25' }] }
        } }));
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
        const timer = p.locator('#list .lesson.now .timer.lit').first();
        await timer.waitFor({ timeout: 5000 });
        const lights = await timer.evaluate(svg => {
          const off = [...svg.querySelectorAll('.off .glass')];
          return {
            colors: new Set(off.map(el => getComputedStyle(el).fill)).size,
            dim: off.every(el => getComputedStyle(el.parentNode.querySelector('.halo')).display === 'none'),
            visible: svg.querySelectorAll('.light-bulbs .glass').length - off.length,
            path: svg.querySelector('.light-progress').getAttribute('d') === svg.querySelector('.light-wire').getAttribute('d'),
            fraction: parseFloat(svg.querySelector('.light-progress').style.strokeDashoffset)
          };
        });
        assert.ok(lights.colors >= 3 && lights.dim && lights.visible > 0 && lights.path);
        assert.ok(Math.abs(lights.fraction - 100 * (1 - 37 / 90)) < 0.1);
        const info = p.locator('#infoBtn'), bounds = await info.boundingBox();
        assert.ok(bounds.height >= 44 && bounds.y + bounds.height <= (await p.locator('#list').boundingBox()).y);
        const before = await p.locator('#banner').isVisible();
        await info.click();
        assert.equal(await p.locator('#banner').isVisible(), !before);
        await p.locator('#base summary').click();
        await p.locator('#base[open]').waitFor();
        assert.equal(await p.locator('#baseList').isVisible(), true);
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
