const assert = require('node:assert/strict');
const { URL, read, latestScan, launch, report } = require('./lib');

const { date, order, group } = latestScan();
const previous = new Date(Date.parse(date + 'T10:00:00+03:00') - 86400000);
const targetOffset = previous.getUTCDay() === 0 ? 2 : 1;
if (targetOffset === 2) previous.setUTCDate(previous.getUTCDate() - 1);
const previousDate = previous.toISOString().slice(0, 10);

async function checkWeekWarning(page, day, expected) {
  await page.locator('.tabs button[data-day="week"]:visible').first().click();
  const section = page.locator('#weekView .wday[data-date="' + day + '"]');
  await section.locator('ul').waitFor({ timeout: 5000 });
  const warning = section.locator('.warn');
  if (!expected) return assert.equal(await warning.count(), 0);
  assert.equal(await warning.count(), 1, 'Нужна пометка у конкретного дня недели');
  assert.match(await warning.innerText(), expected);
  assert.ok(await section.evaluate(el => el.querySelector('.warn').getBoundingClientRect().bottom <=
    el.querySelector('ul').getBoundingClientRect().top));
  assert.equal(await page.locator('#weekView .wday .warn').count(), 1);
}

// Проверяем именно текст на PNG. Данные и системное меню подменены только в этой вкладке.
async function checkSharedStatus(browser) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const day = '2026-12-17', moment = day + 'T09:30:00+03:00';
  const changed = { lessons: [1, 2], room: '1-9',
    subject: 'Техническая эксплуатация железных дорог и безопасность движения (КОНСУЛЬТАЦИЯ)' };
  const base = { date: day, images: [], ocr_ok: true, all_changes: { '11-А': [changed] } };
  let order, saved, requests = 0;
  try {
    await page.clock.setFixedTime(new Date(moment));
    await page.route('**/status.json', route => route.fulfill({ json: { ok: true, checked_at: moment } }));
    await page.route('**/data/zameny/index.json', route => route.fulfill({ json: { days: order ? [day] : [] } }));
    await page.route('**/data/zameny/' + day + '.json', route => {
      requests++;
      return route.fulfill({ json: order, headers: saved ? { 'X-Utgt-Saved': '1' } : {} });
    });
    for (const [data, expected, fromCache] of [
      [null, 'Замены пока не опубликованы'],
      [base, 'С заменами'],
      [{ ...base, all_changes: {} }, 'Для группы замен нет'],
      [{ ...base, all_changes: {}, po_raspisaniyu: true }, 'Без замен'],
      [{ ...base, all_changes: {}, ocr_ok: false }, 'Замены не подтверждены'],
      [{ ...base, ocr_ok: false, retained_previous: true, manual_outdated: true }, 'Замены не подтверждены'],
      [{ ...base, manual_outdated: true }, 'Замены не подтверждены'],
      [{ ...base, all_changes: {}, ocr_uncertain: true }, 'Замены не подтверждены'],
      [{ ...base, ocr_uncertain: true }, 'Замены не подтверждены'],
      [base, 'Сохранённая копия · проверьте замены', true],
    ]) {
      order = data; saved = fromCache;
      await page.goto(URL + '?group=' + encodeURIComponent('11-А') + '&date=' + day);
      await page.locator('#list .lesson').first().waitFor({ timeout: 5000 });
      if (data && expected === 'Замены не подтверждены') {
        const banner = page.locator('#banner');
        await banner.waitFor({ timeout: 5000 });
        const warning = await banner.innerText();
        if (data.retained_previous) assert.match(warning, /предыдущей версии/i);
        else if (data.manual_outdated) assert.match(warning, /повторная сверка/i);
        else if (!data.ocr_ok) assert.match(warning, /таблицу распознать не удалось/i);
        else assert.doesNotMatch(warning, /в них нет|уже с их учётом/i);
        assert.ok(await banner.evaluate(el => el.getBoundingClientRect().bottom <=
          document.querySelector('#list').getBoundingClientRect().top));
      }
      const labels = await page.evaluate(() => {
        const drawn = [], fill = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
          drawn.push(text);
          return fill.call(this, text, ...args);
        };
        Object.defineProperty(navigator, 'canShare', { value: () => true });
        Object.defineProperty(navigator, 'share', { value: async () => {} });
        document.getElementById('shareBtn').click();
        return drawn;
      });
      assert.equal(labels.at(-1), expected + ' · raspisanie-utgt.github.io');
      if (data === base) assert.ok(labels.join(' ').includes(changed.subject));
      if (data === base && !saved) await checkWeekWarning(page, day, null);
      if (data?.retained_previous) {
        await checkWeekWarning(page, day, /предыдущей версии/i);
        await page.setViewportSize({ width: 1366, height: 768 });
        await page.goto(URL + '?group=' + encodeURIComponent('11-А') + '&date=2026-12-16');
        await page.locator('#nextList .lesson').first().waitFor({ timeout: 5000 });
        assert.match(await page.locator('#nextList > :first-child').innerText(), /предыдущей версии/i);
      }
      if (data?.retained_previous || data?.manual_outdated || data?.ocr_uncertain) {
        await page.goto(URL + '?teacher=' + encodeURIComponent('Трудова С.В.') + '&date=' + day);
        const banner = page.locator('#banner');
        await banner.waitFor({ timeout: 5000 });
        const expectedText = data.retained_previous ? /предыдущей версии/i :
          data.manual_outdated ? /повторная сверка/i : /требуют проверки/i;
        assert.match(await banner.innerText(), expectedText);
        assert.ok(await banner.evaluate(el => el.getBoundingClientRect().bottom <=
          document.querySelector('#list').getBoundingClientRect().top));
        if (data.retained_previous) await checkWeekWarning(page, day, /предыдущей версии/i);
      }
    }
    // У 31-Д в календаре практика. Только распоряжение задаёт время и кабинет.
    order = { ...base, all_changes: { '31-Д': [{ ...changed, lessons: [3, 4, 5, 6, 7, 8],
      subject: 'Учебная практика', room: '1-27' }] } };
    saved = false;
    await page.goto(URL + '?group=' + encodeURIComponent('31-Д') + '&date=2026-12-16');
    await page.locator('#list .lesson, #list .empty').first().waitFor({ timeout: 5000 });
    await page.locator('#nextList .lesson').filter({ hasText: '1-27' }).first().waitFor({ timeout: 3500 });
    assert.match(await page.locator('#nextList').innerText(), /Учебная практика/i);
    assert.match(await page.locator('#nextM').innerText(), /^3 пары ·/);
    // Вечером вкладка и метка «Завтра» открывают один день одновременно.
    requests = 0;
    await page.clock.setFixedTime(new Date('2026-12-16T22:00:00+03:00'));
    await page.goto(URL + '?group=' + encodeURIComponent('31-Д'));
    await page.locator('#list .lesson').filter({ hasText: '1-27' }).first().waitFor({ timeout: 5000 });
    assert.equal(requests, 1, 'Для расписания и метки достаточно одного запроса');
    assert.match(await page.locator('#dayHeadM').innerText(), /^3 пары ·/);
  } finally { await page.close(); }
}

(async () => {
  const browser = await launch();
  const problems = [];
  try {
    await checkSharedStatus(browser);
    for (const width of [1366, 393]) {
      const context = await browser.newContext({
        viewport: { width, height: 840 }, isMobile: width < 500,
        hasTouch: width < 500, serviceWorkers: 'block',
      });
      const page = await context.newPage();
      let published = false;
      let freshIndexRequests = 0;
      let corrected = false;
      let orderStatus = 200;
      let indexed = true;
      let savedIndex = false;
      let correctedFile = order.images[0].file + '?review=2';
      try {
        await page.clock.setFixedTime(previous);
        await page.route('**/data/zameny/index.json', async route => {
          if (published) freshIndexRequests++;
          if (published && indexed) return route.continue();
          const index = read('data/zameny/index.json');
          index.days = index.days.filter(day => day !== date);
          await route.fulfill({ json: index, headers: savedIndex ? { 'X-Utgt-Saved': '1' } : {} });
        });
        await page.route('**/data/zameny/' + date + '.json', route => {
          if (orderStatus !== 200) return route.fulfill({ status: orderStatus });
          if (!corrected) return route.continue();
          const images = [{ ...order.images[0], file: correctedFile }, ...order.images.slice(1)];
          return route.fulfill({ json: { ...order, images } });
        });
        await page.goto(URL + '?group=' + encodeURIComponent(group));
        await page.locator('#list .lesson, #list .empty').first().waitFor();
        const tomorrow = page.locator('.tabs button[data-day="' + targetOffset + '"]:visible').first();
        const photo = page.locator('#imageList a:is(.crop,.whole)[href="data/zameny/' + order.images[0].file + '"]');
        assert.equal(await photo.count(), 0);
        published = true;
        await tomorrow.click();
        await photo.waitFor({ timeout: 5000 });
        assert.ok(freshIndexRequests > 0);
        await page.locator('.tabs button[data-day="0"]:visible').first().click();
        corrected = true;
        await page.clock.setFixedTime(new Date(previous.getTime() + 31000));
        await tomorrow.click();
        await page.locator('#imageList a:is(.crop,.whole)[href="data/zameny/' + correctedFile + '"]').waitFor({ timeout: 5000 });
        const correctedPhoto = page.locator('#imageList a:is(.crop,.whole)[href="data/zameny/' + correctedFile + '"]');
        const today = page.locator('.tabs button[data-day="0"]:visible').first();
        async function revisit(ms, expectedRequest) {
          await page.clock.setFixedTime(new Date(previous.getTime() + ms));
          const response = page.waitForResponse(expectedRequest, { timeout: 5000 });
          await tomorrow.click();
          // The app may cancel an HTTP-error response without reading its body.
          // Waiting for response.finished() can then hang indefinitely in Playwright.
          await response;
          await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        }
        const indexResponse = response => response.url().endsWith('/data/zameny/index.json');
        const orderResponse = response => response.url().endsWith('/data/zameny/' + date + '.json');
        orderStatus = 503;
        await revisit(62000, orderResponse);
        await correctedPhoto.waitFor({ timeout: 5000 });
        orderStatus = 404;
        await revisit(93000, indexResponse);
        await correctedPhoto.waitFor({ timeout: 5000 });
        indexed = false;
        savedIndex = true;
        await revisit(124000, indexResponse);
        await correctedPhoto.waitFor({ timeout: 5000 });
        savedIndex = false;
        await revisit(155000, indexResponse);
        await correctedPhoto.waitFor({ state: 'detached', timeout: 5000 });
        indexed = true;
        orderStatus = 200;
        await revisit(186000, indexResponse);
        await correctedPhoto.waitFor({ timeout: 5000 });
        await page.reload();
        await tomorrow.click();
        await correctedPhoto.waitFor({ timeout: 5000 });

        // Keep the refresh for the other day in flight while the selection changes.
        const oldDayFile = read('data/zameny/index.json').days.includes(previousDate) ? previousDate + '.json' : 'index.json';
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const oldDayPath = '/data/zameny/' + oldDayFile;
        await page.route('**' + oldDayPath, async route => {
          await gate;
          await route.fallback();
        }, { times: 1 });
        await page.clock.setFixedTime(new Date(previous.getTime() + 250000));
        const started = page.waitForRequest(request => request.url().endsWith(oldDayPath), { timeout: 5000 });
        try {
          await today.click();
          await started;
          correctedFile = order.images[0].file + '?review=3';
          await tomorrow.click();
        } finally {
          release();
        }
        await page.locator('#imageList a:is(.crop,.whole)[href="data/zameny/' + correctedFile + '"]').waitFor({ timeout: 5000 });
      } catch (error) {
        problems.push(width + 'px: ' + String(error).split('\n')[0]);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  report('Substitutions published, corrected, withdrawn, and restored in an open tab', problems);
  if (problems.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
