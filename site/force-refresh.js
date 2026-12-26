(function () {
  'use strict';
  var busy = false;
  async function updateWorker() {
    if (!('serviceWorker' in navigator)) return;
    var reg = await navigator.serviceWorker.getRegistration();
    if (!reg || reg.scope !== new URL('./', location.href).href) return;
    // Успех HEAD ещё не означает, что удастся скачать все файлы. Старая
    // версия остаётся активной до полной установки новой.
    await reg.update();
    var worker = reg.installing || reg.waiting;
    if (!worker) return;
    await new Promise(function (resolve, reject) {
      function changed() {
        if (worker.state === 'activated') resolve();
        else if (worker.state === 'redundant') reject(new Error('Обновление не установлено'));
        else return;
        worker.removeEventListener('statechange', changed);
      }
      worker.addEventListener('statechange', changed);
      changed();
    });
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    var buttons = [document.getElementById('forceRefresh'), document.getElementById('forceRefreshAppearance')];
    buttons.forEach(function (b) { if (b) { b.disabled = true; b.textContent = 'Загружаем новую версию…'; } });
    try {
      // Do not erase localStorage: group, theme, appearance, and other preferences remain.
      // First verify the origin is reachable; otherwise keep the offline copy intact.
      // HEAD requests bypass our service worker, so a stale offline response cannot masquerade as fresh.
      var check = await fetch('./?refresh-check=' + Date.now(), { method: 'HEAD', cache: 'no-store' });
      if (!check.ok) throw new Error('Сервер недоступен');
      await updateWorker();
      var url = new URL(location.href);
      url.searchParams.set('force-refresh', String(Date.now()));
      location.replace(url.href);
    } catch (err) {
      buttons.forEach(function (b) { if (b) { b.disabled = false; b.textContent = '↻ Принудительно обновить сайт'; } });
      busy = false;
      alert('Не удалось загрузить свежую версию. Попробуйте позже — сохранённые данные не удалены.');
    }
  }
  ['forceRefresh', 'forceRefreshAppearance'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', refresh);
  });
})();
