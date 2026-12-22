// Работа без интернета. Страница и данные (расписания, замены): сначала сеть — чтобы замены были
// свежими, — а без сети последнее сохранённое. Файлы с ?v=… (стили, скрипты) не меняются — из кэша.
// __BUILD__ подставляет build_site.py: новая сборка = новый кэш, старый удаляется.
// В версию кэша входят и файлы сайта, и данные, которые телефон читает офлайн
// (data/teachers.json, data/rooms.json, data/info.json) — обновилось хоть одно из них,
// версия меняется, и офлайн получает свежие данные без ручной очистки кэша.
var CACHE = "utgt-__BUILD__";
// Ссылка всегда остаётся в пределах этого сайта, включая отдельный тестовый путь.
self.addEventListener("notificationclick", function (event) {
  var data = event.notification.data;
  if (!data || !data.teacher || !data.date) return;
  event.notification.close();
  var url = new URL("./", self.registration.scope);
  url.searchParams.set("teacher", data.teacher);
  url.searchParams.set("date", data.date);
  event.waitUntil(self.clients.openWindow(url.href));
});
var ROOT = new URL("./", location.href);

// На том же домене живёт тестовый сайт со своим офлайном. Имена основных сборок
// заканчиваются на 10 символов хэша из build_site.py.
function oldVersions(keys) {
  return keys.filter(function (k) { return k !== CACHE && /^utgt-[0-9a-f]{10}$/.test(k); });
}

// Сразу при установке сохраняем всё, что нужно для работы без интернета: страницу, стили и скрипты
// (их адреса с ?v=… берём из самой страницы), общие данные, расписания всех групп и последние замены.
var CORE = ["data/bells.json", "status.json", "data/calendar.json", "data/teachers.json", "data/info.json", "data/rooms.json"];
var OPTIONAL = ["data/news.json", "manifest.webmanifest", "icons/icon-192.png"];

function keyOf(u) { var x = new URL(u, ROOT); return x.searchParams.has("v") ? x.href : x.origin + x.pathname; }

// Даже с HTTP 200 вместо расписания иногда приходит HTML или оборванный JSON.
// Проверяем ответ до замены сохранённого файла, в том числе при фоновой загрузке.
async function checkResponse(key, response) {
  var path = new URL(key).pathname.slice(ROOT.pathname.length);
  if (/\.(js|css)$/.test(path) && /text\/html/i.test(response.headers.get("Content-Type"))) {
    throw new Error("вместо файла пришла страница: " + path);
  }
  if (!/\.json$/.test(path)) return;
  var data = await response.clone().json();
  if (!data || typeof data !== "object" ||
      (path === "data/groups/index.json" && (!Array.isArray(data.groups) || !data.groups.length)) ||
      (path === "data/zameny/index.json" && !Array.isArray(data.days)) ||
      (path.startsWith("data/groups/") && !path.endsWith("/index.json") && (!data.group || !data.days)) ||
      (path.startsWith("data/zameny/") && !path.endsWith("/index.json") && path !== "data/zameny/" + data.date + ".json")) {
    throw new Error("неверные данные: " + path);
  }
  return data;
}

async function precache(c) {
  var previous = oldVersions(await caches.keys()).pop();
  async function put(u) {
    var k = keyOf(u);
    // стили и скрипты с ?v=… не меняются: если такой уже лежит в прошлом кэше — берём оттуда, не качаем заново
    var hit = previous && /[?&]v=/.test(u) && await caches.match(k, { cacheName: previous });
    var r = hit || await fetch(u, { cache: "no-cache" });
    if (!r.ok) throw new Error("не скачался " + u);
    var data = await checkResponse(k, r);
    await c.put(k, r);
    return data;
  }
  var page = await fetch("./", { cache: "no-cache" });
  if (!page.ok) throw new Error("не скачалась страница");
  var html = await page.clone().text();
  var assets = (html.match(/(?:src|href)="([\w.-]+\.(?:js|css)\?v=[0-9a-f]+)"/g) || [])
    .map(function (m) { return m.replace(/^(?:src|href)="|"$/g, ""); });
  if (!assets.some(function (s) { return s.startsWith("app.js?v="); })) throw new Error("нет скрипта расписания");
  await c.put(ROOT.href, page);
  await Promise.all(assets.map(put));
  // Индексы и файлы берём из одного снимка. При обрыве не заменяем рабочую
  // офлайн-копию неполной, даже если страница и стили уже загрузились.
  var indexes = await Promise.all([put("data/groups/index.json"), put("data/zameny/index.json")]);
  var groups = indexes[0].groups.map(function (g) { return "data/groups/" + g.file; });
  var orders = indexes[1].days.slice(-4).map(function (d) { return "data/zameny/" + d + ".json"; });
  await Promise.all(CORE.concat(groups, orders).map(put));
  await Promise.all(OPTIONAL.map(function (u) { return put(u).catch(function () {}); }));
}

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(precache).then(function () { return self.skipWaiting(); }, function (err) {
    return caches.delete(CACHE).then(function () { throw err; });  // недокачанный кэш не оставляем
  }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(oldVersions(keys).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Картинки распоряжений и истории кэшируются по ходу просмотра — держим не больше 60 последних
function trimImages(c) {
  return c.keys().then(function (keys) {
    var imgs = keys.filter(function (r) { return /\.(png|webp|jpe?g)$/i.test(new URL(r.url).pathname); });
    return Promise.all(imgs.slice(0, Math.max(0, imgs.length - 60)).map(function (r) { return c.delete(r); }));
  });
}

function fromNetwork(e, key) {
  var req = e.request;
  var response = fetch(req).then(async function (res) {
    if (res.ok) await checkResponse(key || req.url, res);
    return res;
  });
  // Дозагрузка продолжается и после того, как на медленной сети уже показали
  // сохранённую копию. Ошибка записи в кэш не должна прерывать сам ответ.
  e.waitUntil(response.then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      return caches.open(CACHE).then(function (c) {
        return c.put(key || req.url, copy).then(function () { if (/\.(png|webp|jpe?g)$/i.test(new URL(req.url).pathname)) return trimImages(c); });
      });
    }
  }).catch(function () {}));
  return response;
}

self.addEventListener("fetch", function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // Дочерние проекты GitHub Pages на этом же домене обслуживают себя сами.
  var path = url.pathname.slice(ROOT.pathname.length);
  if (path.includes("/") && !/^(data|icons)\//.test(path)) return;
  if (req.mode !== "navigate" && url.searchParams.has("v")) {
    // стили и скрипты с версией — неизменны
    e.respondWith(caches.match(req, { cacheName: CACHE }).then(function (hit) { return hit || fromNetwork(e); }));
    return;
  }
  // страница (с любыми ?group=…) хранится под одним ключом
  // (другие страницы, например privacy.html, — под своим адресом, чтобы не подменить главную)
  var main = req.mode === "navigate" && (path === "" || path === "index.html");
  var key = main ? ROOT.href : url.origin + url.pathname;
  // медленный интернет: если сеть не ответила за 1 с (страница) или 1,5 с (данные), а сохранённая копия
  // есть — сразу она. На обычном интернете ответ приходит быстрее, и показывается свежее.
  // (сеть при этом догружает свежее в кэш для следующего раза)
  // Новая страница должна попасть в офлайн вместе со всеми своими скриптами при установке.
  var net = main ? fetch(req, url.searchParams.has("force-refresh") ? { cache: "reload" } : {}) : fromNetwork(e, key);
  // сохранённая копия с пометкой — сайт по ней показывает «Показано сохранённое»
  var saved = function () {
    return caches.match(key, { cacheName: CACHE })
      .then(function (hit) {
        if (!hit) return hit;
        return hit.blob().then(function (body) {
          var h = new Headers(hit.headers);
          h.set("X-Utgt-Saved", "1");
          return new Response(body, { status: hit.status, statusText: hit.statusText, headers: h });
        });
      });
  };
  e.respondWith(new Promise(function (resolve, reject) {
    var done = false;
    var timer = setTimeout(function () {
      saved().then(function (hit) { if (hit && !done) { done = true; resolve(hit); } });
    }, req.mode === "navigate" ? 1000 : 1500);
    net.then(function (res) {
      if (done) return;
      // Временная ошибка сервера не должна скрывать сохранённую копию.
      if (res && [500, 502, 503, 504].indexOf(res.status) >= 0) {
        return saved().then(function (hit) {
          if (!done) { done = true; clearTimeout(timer); resolve(hit || res); }
        }, function () { if (!done) { done = true; clearTimeout(timer); resolve(res); } });
      }
      done = true; clearTimeout(timer); resolve(res);
    }, function () {
      clearTimeout(timer);
      saved().then(function (hit) { if (!done) { done = true; hit ? resolve(hit) : reject(new Error("нет сети")); } });
    });
  }));
});
