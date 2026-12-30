// Расписание любой группы очного отделения УТЖТ: выбор группы, замены, неделя, «где сейчас преподаватель».
(function () {
  try {
    localStorage.removeItem("utgt-appearance-v1");
    localStorage.removeItem("utgt-ukhta-weather-v1");
  } catch (_) { /* хранилище может быть недоступно */ }
  "use strict";
  var A = window.Agenda, C = window.Calendar;
  var STORE_KEY = "utgt-group", WHO_KEY = "utgt-who", TEACHER_KEY = "utgt-teacher", LANG_KEY = "utgt-lang", YEAR_KEY = "utgt-group-year";
  var HOME_KEY = "utgt-home-group", HOME_YEAR_KEY = "utgt-home-group-year";
  var SECOND_KEY = "utgt-second-group";
  var state = { weekOpen: {}, infoOpen: null, offset: 0, data: null, zamena: {}, group: null, teacher: null, schedules: {}, open: {}, pickWho: "group" };
  var params = new URLSearchParams(location.search);
  var teacherView = window.TeacherView.create({
    state: state, params: params, store: store, esc: esc, nice: nice, short: shortTeacher, room: roomLabel,
    teacherDay: teacherDay, build: build, allGroups: allGroups, compareLesson: compareLesson,
    setTeacher: setTeacher, setGroup: setGroup, stale: staleHTML, render: render
  });
  var roomSurvey = window.UTGTRoomSurvey ? window.UTGTRoomSurvey.mount(window, document) : { select: function () {}, update: function () {} };

  // Старые браузеры без <dialog> (iOS до 15.4): окна открываются и закрываются атрибутом open
  if (typeof HTMLDialogElement !== "function") {
    document.documentElement.classList.add("no-dialog");
    Array.prototype.forEach.call(document.querySelectorAll("dialog"), function (d) {
      d.showModal = function () { d.setAttribute("open", ""); };
      d.close = function () { d.removeAttribute("open"); d.dispatchEvent(new Event("close")); };
      d.addEventListener("submit", function (e) { if (e.target.getAttribute("method") === "dialog") { e.preventDefault(); d.close(); } });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") Array.prototype.forEach.call(document.querySelectorAll("dialog[open]"), function (d) { d.close(); });
    });
  }
  // неправильная дата в адресе (?date=2026-13-45) — не ломаем сайт, а показываем сегодня
  (function () {
    var d = params.get("date"), t = d && Date.parse(d);
    if (d !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d)) params.delete("date");
  })();

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  // «МДК.03.01 Технологии ...» -> код отдельно, длинное название мельче
  function subjectHTML(text) {
    var m = String(text).match(/^((?:МДК|ПМ|ОП|ОГСЭ|ЕН|УП|ПП)\.?\s?[\d.]+)\s+(.+)$/);
    return m ? '<span class="code">' + esc(m[1]) + '</span> <span class="long">' + esc(m[2]) + "</span>" : esc(text);
  }
  // «Иностранный язык (английский)» -> «Английский язык»
  // В карточке — коротко (полное название видно по нажатию на урок):
  // «Основы безопасности и защиты Родины» -> «ОБЗР», хвосты «(по видам транспорта)» убираются
  var SHORT = { "Основы безопасности и защиты Родины": "ОБЗР", "Безопасность жизнедеятельности": "БЖД" };
  function nice(subject) {
    return String(subject).split(" / ").map(function (x) {
      x = x.trim();
      return SHORT[x] || x.replace(/Иностранный язык \((\S+)\)/, function (m, l) {
        return l.charAt(0).toUpperCase() + l.slice(1) + " язык";
      }).replace(/\s*\(по видам[^)]*\)\s*$/, "");
    }).join(" / ");
  }
  // Полное название, если в карточке оно сокращено
  function fullSubject(subject) {
    return nice(subject) === subject ? "" : '<small class="fullsubj">' + esc(subject) + "</small>";
  }
  // Подгруппы «А / Б»: каждая своей строкой (кабинеты — так же, по порядку)
  function subjectsHTML(subject) {
    var parts = nice(subject).split(" / ");
    if (parts.length < 2) return subjectHTML(parts[0]);
    return parts.map(function (x) { return '<span class="sg">' + subjectHTML(x) + "</span>"; }).join("");
  }
  // Кабинет на уточнении: «?» — неизвестен, «2-?» — известен только корпус
  // (в узкой колонке — коротко «ауд. ?», полностью «Кабинет на уточнении» — при нажатии на пару)
  function canonicalRoom(r) { return ((state.data.rooms || {}).aliases || {})[String(r).trim().toLowerCase()] || r; }
  function roomLabel(r) { r = canonicalRoom(r); return /-\?$/.test(r) ? "корп. " + r.charAt(0) : r; }
  function roomsHTML(room) {
    if (!room) return "";
    var parts = String(room).split(" / ").map(roomLabel);
    return parts.length < 2 ? (/^(\d|\?)/.test(parts[0]) ? '<span class="pre">ауд. </span>' : "") + esc(parts[0]) : parts.map(function (r) { return '<span class="sg">' + esc(r) + "</span>"; }).join("");
  }
  // Где кабинет: «Ауд. 1-28: 2 этаж, левое крыло» (этажи — data/rooms.json, со слов куратора;
  // корпус и так виден по первой цифре номера)
  function roomPlaces(room) {
    var R = (state.data.rooms || {}).rooms || {};
    return String(room || "").split(" / ").filter(Boolean).map(function (r) {
      r = canonicalRoom(r);
      if (r === "?") return "Кабинет на уточнении";
      if (/-\?$/.test(r)) return "Корпус " + r.charAt(0) + ", кабинет на уточнении";
      return R[r] ? "Ауд. " + r + ": " + R[r] : "";
    }).filter(Boolean);
  }

  function getJSON(url, onSaved) {
    // запрос, начатый ещё в <head> (см. index.html), — забираем его ответ, второй раз не качаем
    // (только в первые полминуты — позже это уже устаревший ответ)
    var pre = window.__pre && window.__pre[url];
    if (pre) delete window.__pre[url];
    if (pre && Date.now() - window.__preAt > 30000) pre = null;
    return (pre || fetch(url, { cache: "no-cache" })).then(function (r) {
      if (!r.ok) {
        var error = new Error(url + ": " + r.status);
        error.status = r.status;
        throw error;
      }
      // ответ из сохранённой копии (нет сети или она слишком медленная) — показать это над расписанием
      if (r.headers.get("X-Utgt-Saved")) {
        if (onSaved) onSaved();
        else if (!state.savedHit) {
          state.savedHit = true;
          if (state.data) setTimeout(function () { drawCalendar(params.get("date") || A.moscowNow().date); }, 0);
        }
      }
      return r.json();
    });
  }
  var COUNTER = "https://script.google.com/macros/s/AKfycbxkVNaEgJqjMkCRt3MrcpXpaPKZ1DfhEt3qnq1Uv9LedPD5AfvjnugSVbdtS1OsFXNB/exec";
  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (e) { return null; }
  }

  function load() {
    var saved = false;
    refreshNews();
    function loadJSON(url) { return getJSON(url, function () { saved = true; }); }
    return Promise.all([
      loadJSON("data/groups/index.json"),
      loadJSON("data/bells.json"),
      loadJSON("data/zameny/index.json").catch(function () { return null; }),
      loadJSON("status.json").catch(function () { return {}; }),
      loadJSON("data/calendar.json").catch(function () { return {}; }),
      loadJSON("data/teachers.json").catch(function () { return { by_short: {} }; }),
      loadJSON("data/info.json").catch(function () { return null; }),
      loadJSON("data/rooms.json").then(function (directory) {
        directory.rooms = directory.rooms || {};
        (directory.other_rooms || []).forEach(function (number) {
          if (!directory.rooms[number]) directory.rooms[number] = "этаж уточняется";
        });
        return directory;
      }).catch(function () { return {}; })
    ]).then(function (r) {
      // открытая вкладка живёт неделями: новый семестр, перезалитый PDF, поправленная нумерация недель —
      // файлы групп берём заново, если поменялся список групп или наступил новый день
      var sig = JSON.stringify(r[0]) + A.moscowNow().date;
      // После офлайн-кэша проверяем и расписания групп, даже если их список не менялся.
      if (state.savedHit && !state.teacher) state.refreshingSavedGroup = state.group;
      if (state.savedHit || (state.groupsSig && state.groupsSig !== sig)) {
        state.schedules = {};
        state.loadingSchedules = {};
      }
      state.savedHit = saved;
      state.groupsSig = sig;
      state.indexFailed = !r[2];
      var directory = r[7] || {};
      directory.rooms = directory.rooms || {};
      (directory.other_rooms || []).forEach(function (number) {
        if (!directory.rooms[number]) directory.rooms[number] = "этаж уточняется";
      });
      state.data = { groups: r[0].groups, validFrom: r[0].valid_from, validTo: r[0].valid_to, year: r[0].year, bells: r[1], index: r[2] || { days: [] }, status: r[3], calendar: r[4],
        teachers: r[5], info: r[6], rooms: directory };
      state.zamena = {};
      state.loadingOrders = {};
      state.orderReadAt = {};
      state.loadedAt = A.moscowNow().time;
    });
  }

  function groupInfo(name) {
    return state.data.groups.filter(function (g) { return g.group === name; })[0] || null;
  }

  function showingSavedSchedule() {
    return state.savedHit || (!state.teacher && state.group && state.refreshingSavedGroup === state.group);
  }

  function scheduleFor(name) {
    var schedules = state.schedules;
    if (schedules[name]) return Promise.resolve(schedules[name]);
    // Вкладка дня и соседние колонки дожидаются общего запроса. При смене
    // версии расписания старый запрос может завершиться только в старом кэше.
    var pending = state.loadingSchedules || (state.loadingSchedules = {});
    if (pending[name]) return pending[name];
    pending[name] = getJSON("data/groups/" + groupInfo(name).file).then(function (s) {
      delete pending[name];
      schedules[name] = s;
      // The fresh group index alone cannot validate a cached timetable or its questions.
      if (schedules === state.schedules && state.refreshingSavedGroup === name) {
        state.refreshingSavedGroup = null;
        drawNet();
      }
      return s;
    }, function (err) {
      delete pending[name];
      throw err;
    });
    return pending[name];
  }

  // Замены на дату. Не загрузились (обрыв связи, нет сохранённой копии) — это не «замен нет»:
  // возвращаем отметку load_failed и не запоминаем её — при следующей перерисовке попробуем снова
  function zamenaFor(date) {
    if (state.indexFailed) return Promise.resolve({ load_failed: true, ocr_ok: true, all_changes: {}, changes: [], images: [] });
    if (state.data.index.days.indexOf(date) < 0) return Promise.resolve(null);
    if (state.zamena[date] !== undefined) return Promise.resolve(state.zamena[date]);
    // Метка «Завтра», выбранный день и соседняя колонка могут запросить один файл одновременно.
    var orders = state.zamena, readAt = state.orderReadAt, loading = state.loadingOrders;
    if (loading[date]) return loading[date];
    loading[date] = getJSON("data/zameny/" + date + ".json").then(function (z) {
      delete loading[date];
      orders[date] = z;
      readAt[date] = Date.now();
      return z;
    }, function () {
      delete loading[date];
      return { load_failed: true, ocr_ok: true, all_changes: {}, changes: [], images: [] };
    });
    return loading[date];
  }

  function refreshSelectedOrder() {
    if (!state.data || state.offset === "week" || !navigator.onLine) return;
    var now = A.moscowNow(), date = A.addDays(params.get("date") || now.date, state.offset);
    var data = state.data;
    if (date < now.date) return;
    var pending = state.orderRefreshPending;
    if (pending) {
      pending.recheck = pending.date !== date || pending.data !== data;
      return;
    }
    var indexed = data.index.days.indexOf(date) >= 0, current = state.zamena[date];
    if (indexed && (!current || Date.now() - state.orderReadAt[date] < 30000)) return;
    var saved = false;
    pending = state.orderRefreshPending = { date: date, data: data, recheck: false };
    if (indexed) state.orderReadAt[date] = Date.now();
    var path = indexed ? "data/zameny/" + date + ".json" : "data/zameny/index.json";
    function markSaved() { saved = state.savedHit = true; }
    function updateIndex(result) {
      if (saved || state.data !== data || !result || !Array.isArray(result.days)) return;
      var changed = state.indexFailed || result.days.join() !== data.index.days.join();
      data.index = result;
      state.indexFailed = false;
      if (result.days.indexOf(date) < 0) {
        delete state.zamena[date];
        delete state.orderReadAt[date];
      }
      if (changed) render();
    }
    getJSON(path, markSaved).then(function (result) {
      if (saved || state.data !== data || !result) return;
      if (!indexed) return updateIndex(result);
      if (result.date === date && JSON.stringify(result) !== JSON.stringify(current)) {
        state.zamena[date] = result;
        render();
      }
    }, function (error) {
      if (indexed && error.status === 404 && state.data === data) {
        return getJSON("data/zameny/index.json", markSaved).then(updateIndex);
      }
    }).catch(function () {}).then(function () {
      state.orderRefreshPending = null;
      if (pending.recheck) refreshSelectedOrder();
    });
  }

  // Данные давно не обновлялись (ежечасная проверка встала) — плашка об этом, а не спокойное «замен нет».
  // Днём проверка раз в час — тревога через 3 часа; ночью проверок нет (21:47–6:47) — через 12 часов.
  function staleHTML() {
    var st = state.data.status || {}, when = A.staleSince(st, new Date());
    if (when) return "<strong>Данные не обновлялись с " + when + "</strong>Замены могли выйти позже — сверьтесь с сайтом техникума.";
    if (st.ok === false) return "<strong>Не удалось проверить, есть ли новые замены</strong>Показаны сохранённые данные. Сверьтесь с сайтом техникума.";
    return "";
  }

  // Распоряжение одно на весь техникум — вырезаем строки выбранной группы
  // строки своей группы — общая часть с ботом домашки (agenda.js)
  function zamenaForGroup(z, group) { return A.zamenaForGroup(z, group); }

  // animate — плавно показать карточки (при открытии и смене вкладки, но не при ежеминутном обновлении)
  // Окно между парами — час и больше (обычные перемены и большой перерыв не отмечаем)
  function gapHTML(prev, it, date, now) {
    if (prev.startOnly || it.overlapTime) return "";
    var gap = it.start - prev.end;
    if (gap < 60) return "";
    if (date === now.date && now.minutes >= prev.end && now.minutes < it.start)
      return '<div class="gap now">Сейчас окно · ещё ' + C.minutesText(it.start - now.minutes) + "</div>";
    return '<div class="gap">Окно ' + C.minutesText(gap) + "</div>";
  }

  // Замены перевыложили (scraper.py пишет updated_at и prev_all_changes): что поменялось у группы —
  // по номерам уроков. null или { at: "16:40", rows: [{ lessons, was }] }
  function zamenaUpdate(z, g) {
    if (!z || !z.updated_at || !z.prev_all_changes) return null;
    var prev = z.prev_all_changes[g] || [], cur = z.changes || [], rows = [];
    var key = function (r) { return (r.lessons || []).join(","); };
    cur.forEach(function (r) {
      var o = prev.filter(function (x) { return key(x) === key(r); })[0];
      if (!o || o.subject !== r.subject || (o.room || "") !== (r.room || "")) rows.push({ lessons: r.lessons || [], was: o || null });
    });
    prev.forEach(function (o) {
      if (!cur.some(function (r) { return key(r) === key(o); })) rows.push({ lessons: o.lessons || [], was: o });
    });
    return rows.length ? { at: z.updated_at.slice(11, 16), rows: rows } : null;
  }
  function updRow(upd, it) {
    if (!upd) return null;
    return upd.rows.filter(function (r) { return r.lessons.some(function (l) { return it.lessons.indexOf(l) >= 0; }); })[0] || null;
  }

  // Точка на вкладке «Завтра» (как уведомление у значка приложения): на завтра вышли замены для группы
  // или преподавателя, а вкладку с тех пор не открывали. Открыл «Завтра» — точка пропадает.
  var SEEN_KEY = "utgt-seen";
  function drawTomorrowDot(now) {
    var token = render.token;
    var who = state.group || state.teacher, btn = document.querySelector('.tabs .strip[data-day="1"]') || document.querySelector('.tabs button[data-day="1"]');
    if (!who || !btn) return;
    var date = A.addDays(params.get("date") || now.date, 1);
    zamenaFor(date).then(function (z) {
      if (outdated(token) || !z || z.po_raspisaniyu) return false;
      if (state.teacher) return teacherDay(date).then(function (d) { return d.removed.length > 0 || d.items.some(function (i) { return i.changed; }); });
      return (zamenaForGroup(z, state.group).changes || []).length > 0;
    }).then(function (mine) {
      if (outdated(token)) return;
      var key = who + "|" + date + "|" + (state.zamena[date] ? (state.zamena[date].images || []).map(function (i) { return i.sha1 || i.file; }).join(",") : "");
      if (mine && state.offset === 1) store(SEEN_KEY, key);
      var show = !!mine && state.offset !== 1 && store(SEEN_KEY) !== key, dot = btn.querySelector(".tab-dot");
      if (show && !dot) {
        dot = document.createElement("span"); dot.className = "tab-dot"; dot.setAttribute("aria-hidden", "true"); btn.appendChild(dot);
        btn.setAttribute("aria-label", "Завтра — есть замены");
      } else if (!show && dot) {
        dot.remove();
        if (btn.classList.contains("strip")) btn.setAttribute("aria-label", A.humanDate(date));
        else btn.removeAttribute("aria-label");
      }
    }).catch(function () {});
  }

  // Каждый вызов render — новый номер: ответ, пришедший после того, как выбрали другой день,
  // уже не рисуется (на медленном интернете иначе мог показаться не тот день)
  function outdated(token) { return token !== render.token; }
  function render(animate) {
    // Пока определяем первый учебный день, поворот экрана и таймер не должны
    // отменять выбор. Явное нажатие на вкладку по-прежнему важнее.
    if (state.needsFirstDay && !animate) return;
    state.needsFirstDay = false;
    drawMyGroup();
    teacherView.begin();
    state.shareDay = null;
    if ($("groupCompare").open && !$("compareBody").hasAttribute("aria-busy")) drawComparison(compareDate, true);
    var now = A.moscowNow(), token = render.token = (render.token || 0) + 1;
    setClock(now.time);
    state.animNext = animate ? (animate === "next" || animate === "prev" ? animate : true) : false;
    if (animate) {
      // старое содержимое прячем сразу — новое появится одной анимацией, когда будет готово
      ["dayView", "weekView"].forEach(function (id) { $(id).classList.add("pending"); });
      clearTimeout(render.safety);
      render.safety = setTimeout(function () {
        ["dayView", "weekView"].forEach(function (id) { $(id).classList.remove("pending"); });
      }, 2500);
    }
    var g = state.group;
    var home = homeGroup();
    roomSurvey.select(state.teacher || (home && home !== g) ? null : g);
    drawCalendar(params.get("date") || now.date);
    drawUseful(now);
    drawStrip(now);
    document.querySelectorAll(".tabs button").forEach(function (b) {
      var selected = b.dataset.day === String(state.offset);
      b.setAttribute("aria-selected", String(selected));
      b.tabIndex = selected ? 0 : -1;
    });
    scrollStrip();
    drawTomorrowDot(now);
    if (state.offset === "week" || state.teacher || !isDesk()) hideNext();
    $("dayHead").hidden = state.offset === "week";
    $("langSwitch").hidden = !!state.teacher;
    $("langToggle").checked = lang() === "немецкий";
    var quest = $("questEntry");
    if (quest) {
      quest.hidden = !!state.teacher || !g;
      if (!quest.hidden) quest.href = "zachet/?group=" + encodeURIComponent(g)
        + "&lang=" + ($("langToggle").checked ? "de" : "en");
    }
    $("dayView").hidden = state.offset === "week";
    $("infoBtn").hidden = state.offset === "week";
    $("weekView").hidden = state.offset !== "week";
    if (state.teacher) return state.offset === "week" ? renderTeacherWeek(now) : renderTeacherDay(now);
    if (state.offset === "week") return renderWeek(now);
    var date = A.addDays(params.get("date") || now.date, state.offset);
    Promise.all([scheduleFor(g), zamenaFor(date)]).then(function (r) {
      if (outdated(token)) return;
      var schedule = r[0], z = zamenaForGroup(r[1], g);
      roomSurvey.update(showingSavedSchedule() ? null : schedule, now.date, state.data);
      var ag = build(date, schedule, z);
      if (date === now.date) A.markNow(ag, now.minutes);
      draw(ag, z, date, schedule, now);
    }).catch(function () { renderFailure(token); });
  }

  function renderFailure(token) {
    if (outdated(token)) return;
    roomSurvey.update(null);
    clearTimeout(render.safety);
    ["dayView", "weekView"].forEach(function (id) { $(id).classList.remove("pending"); });
    hideNext();
    $("list").removeAttribute("aria-busy");
    var failure = '<div class="empty"><p role="alert">Не удалось загрузить расписание. Проверьте подключение и попробуйте снова.</p>' +
      '<button type="button" class="retry-data">Повторить</button></div>';
    $("list").innerHTML = failure;
    $("cancelled").hidden = true;
    $("images").hidden = true;
    $("base").hidden = true;
    $("shareBtn").hidden = true;
    $("nextUp").hidden = true;
    teacherView.show();
    $("weekView").innerHTML = failure;
    $("infoBtn").hidden = true;
    $("banner").hidden = true;
    $("lessonHint").hidden = true;
    $("unverified").hidden = true;
    $("status").textContent = "";
  }

  // Заголовок дня/недели: при смене — «печатается» по буквам за то же время, что появляются пары
  function setTitle(text) {
    var h = $("title");
    text = text.charAt(0).toUpperCase() + text.slice(1);
    if (h.getAttribute("aria-label") === text && !state.animNext) return;
    h.setAttribute("aria-label", text);
    if (!state.animNext || reducedMotion()) { h.textContent = text; return; }
    h.innerHTML = typeHTML(text, 650, 0); // вся строка — за ~0,65 с, как карточки
  }

  function reducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  // Разметка «печати»: буквы появляются по очереди за total мс после delay мс;
  // буквы сгруппированы по словам — переносится только между словами
  function typeHTML(text, total, delay) {
    var step = total / Math.max(text.length, 1), i = 0;
    return text.split(" ").map(function (word) {
      var w = '<span class="w" aria-hidden="true">' + word.split("").map(function (ch) {
        return '<span class="ch" style="animation-delay:' + Math.round(delay + i++ * step) + 'ms">' + esc(ch) + "</span>";
      }).join("") + "</span>";
      i++; // пробел
      return w;
    }).join(" ");
  }
  // Короткая надпись (группа в кнопке, заголовок окна) «печатается», только когда меняется;
  // настоящий текст — в aria-label или спрятанном для глаз span
  function typeInto(el, text, force) {
    if (!force && el.dataset.typed === text) return;
    el.dataset.typed = text;
    if (reducedMotion()) { el.textContent = text; return; }
    el.innerHTML = '<span class="sr">' + esc(text) + "</span>" + typeHTML(text, Math.min(450, text.length * 40), 0);
  }

  // Часы: сменившиеся цифры мягко «перекатываются» снизу
  function setClock(time) {
    var el = $("clock"), prev = el.dataset.time || "";
    if (prev === time) return;
    el.dataset.time = time;
    if (reducedMotion()) { el.textContent = time; return; }
    el.innerHTML = time.split("").map(function (ch, i) {
      return ch === prev.charAt(i) ? esc(ch) : '<span class="roll">' + esc(ch) + "</span>";
    }).join("");
  }

  // Плавное появление карточек — только для нового содержимого и только когда его просили
  function animIn(el) {
    el.classList.remove("anim", "slide-next", "slide-prev", "pending");
    if (!state.animNext) return;
    void el.offsetWidth; // перезапуск анимации
    // свайп — блок въезжает целиком с той стороны; иначе карточки появляются по очереди
    el.classList.add(state.animNext === "next" || state.animNext === "prev" ? "slide-" + state.animNext : "anim");
  }

  // При смене минуты карточка с клавиатурным фокусом остаётся доступной.
  // Не переносим фокус на другую пару, если исходная исчезла из расписания.
  function replaceRows(list, html) {
    var active = document.activeElement;
    var key = !state.animNext && list.contains(active) && (active.dataset.key || active.dataset.date);
    list.innerHTML = html;
    if (!key) return;
    var rows = list.querySelectorAll("[tabindex][data-key], [tabindex][data-date]");
    for (var i = 0; i < rows.length; i++) {
      if ((rows[i].dataset.key || rows[i].dataset.date) === key) {
        rows[i].focus({ preventScroll: true });
        return;
      }
    }
  }

  // Неделя (пн–сб), в которой сегодняшний день; в воскресенье — следующая
  function renderWeek(now) {
    var base = params.get("date") || now.date, wd = A.isoWeekday(base), g = state.group;
    var monday = A.addDays(base, wd === 7 ? 1 : 1 - wd);
    var dates = [0, 1, 2, 3, 4, 5].map(function (i) { return A.addDays(monday, i); });
    var token = render.token;
    Promise.all([scheduleFor(g)].concat(dates.map(zamenaFor))).then(function (r) {
      if (outdated(token)) return;
      var schedule = r[0];
      roomSurvey.update(showingSavedSchedule() ? null : schedule, now.date, state.data);
      var orders = r.slice(1).map(function (z) { return zamenaForGroup(z, g); });
      var days = dates.map(function (d, i) { return build(d, schedule, orders[i]); });
      document.title = "Расписание УТЖТ · " + g;
      typeInto($("groupName"), g);
      setTitle("Неделя: " + C.dayMonth(dates[0]) + " — " + C.dayMonth(dates[5]));
      $("week").textContent = days[0].week + "-я неделя";
      replaceRows($("weekView"), days.map(function (ag, i) {
        var d = dates[i];
        var body = ag.items.length ? ag.items.map(function (it) {
          var who = teacherLabel(it);
          return '<li class="' + (it.changed ? "changed" : "") + '"><span class="t">' + it.startText + "</span>" +
            '<span class="s">' + esc(nice(it.subject)) + (A.roomNotice(it) ? " ⚠️ " + esc(A.roomNotice(it)) : "") + (it.changed ? ' <span class="tag">замена</span>' : "") + (it.guessed ? ' <small>' + esc(who) + '</small>' : "") + "</span>" +
            '<span class="r">' + esc(String(it.room || "").split(" / ").map(roomLabel).join(" / ")) + "</span>" +
            detHTML(it, [nice(it.subject) !== it.subject ? it.subject : "", it.guessed ? "" : who, it.was ? "Было по расписанию: " + nice(it.was) : ""].concat(roomPlaces(it.room))) + "</li>";
        }).join("") : '<li class="none">' + (ag.off ? esc(ag.off.reason) : "Занятий нет") + "</li>";
        return weekDayHTML(d, i, now, d === now.date ? ' <span class="tag state">сегодня</span>' : "", body, ag.items.length, orders[i]);
      }).join("") + '<p class="hint">' + (state.indexFailed ? "Список замен временно недоступен — расписание может быть неполным." : "Замены показаны только на дни, на которые их уже опубликовали.") + "</p>");
      teacherView.show();
      animIn($("weekView"));
    }).catch(function () { renderFailure(token); });
  }

  // Неделя: нажатие на день раскрывает его — время до, номера уроков, полные названия и преподавателей
  function detHTML(it, lines) {
    var n = it.lessons && it.lessons.length ? (it.lessons[0] === 0 ? "классный час"
      : it.lessons.length > 1 ? "уроки " + it.lessons[0] + "–" + it.lessons[it.lessons.length - 1] : "урок " + it.lessons[0]) : "";
    var parts = [it.startOnly ? A.timeNotice(it) : it.startText + "–" + it.endText + (n ? " · " + n : "")].concat(lines.filter(Boolean));
    return '<span class="det"><span>' + parts.map(esc).join("<br>") + "</span></span>";
  }
  // Шапка дня — дата (при смене недели «печатается» вместе с появлением карточки) и метки
  function weekDayHTML(date, i, now, tagsHTML, body, count, order) {
    var open = !!state.weekOpen[date], text = A.humanDate(date);
    text = text.charAt(0).toUpperCase() + text.slice(1);
    var head = state.animNext && !reducedMotion()
      ? '<span class="sr">' + esc(text) + "</span>" + typeHTML(text, 450, i * 70 + 150) : esc(text);
    // Внутри дня преподавателя есть самостоятельные ссылки на группы.
    var toggle = count ? ' tabindex="0" role="button" aria-expanded="' + open + '"' : "";
    return '<section class="wday' + (date === now.date ? " today" : "") + (open ? " open" : "") + '" style="--i:' + i +
      '" data-date="' + date + '"' + (state.teacher ? "" : toggle) + "><h3" +
      (state.teacher && count ? toggle + ' data-date="' + date + '"' : "") + ">" +
      '<span class="dt">' + head + "</span>" + tagsHTML + "</h3>" + shortOrderWarning(order) + "<ul>" + body + "</ul></section>";
  }

  // Расписание дня с учётом праздников, каникул и практики из учебного графика группы
  function build(date, schedule, z, group, bothLanguages) {
    group = group || state.group;
    // каникулы и практика (только строки замен), конец семестра — в A.groupDay (так же считает бот домашки)
    var ag = A.groupDay(date, schedule, state.data.bells, z, C.dayOff(date, state.data.calendar, group), state.data.validTo);
    // в распоряжении о замене преподаватель не указан — подставляем того, кто ведёт этот предмет у группы
    ag.items.forEach(function (it) {
      if (it.changed && !it.teacher && it.subject !== A.CANCEL && window.Teachers) {
        it.teacher = Teachers.guessTeacher(schedule, it.subject);
        it.guessed = !!it.teacher;
      }
      // «Разговоры о важном» ведёт куратор группы (data/info.json)
      var cur = ((state.data.info || {}).curators || {})[group];
      if (/Разговоры о важном/i.test(it.subject) && !it.teacher && cur) { it.teacher = cur; it.curator = true; }
    });
    // иностранный язык: только своя подгруппа (если язык выбран)
    return bothLanguages ? ag : A.forLanguage(ag, lang());
  }

  // Значок интернета у часов (вайфай: две толстые скруглённые дуги и точка). Цвет — только когда есть повод:
  // всё хорошо — обычный, как текст рядом; медленный интернет или показано сохранённое — жёлтый, внешняя дуга
  // бледная; интернета нет — красный и перечёркнут. Нажатие — пояснение рядом, само пропадает.
  // Состояние проверяется каждые 15 с.
  var NET_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="a2" d="M4.2 11.2a11 11 0 0 1 15.6 0"/>' +
    '<path class="a1" d="M7.8 14.8a6 6 0 0 1 8.4 0"/><circle cx="12" cy="19.2" r="2.1"/><path class="x" d="M5 4l14 16.5"/></svg>';
  function drawNet() {
    var b = $("netBtn"), st = state.data.status.checked_at, kind, text;
    var saved = st ? " (данные от " + st.slice(8, 10) + "." + st.slice(5, 7) + " " + st.slice(11, 16) + ")" : "";
    if (!navigator.onLine && (state.net === "off" || state.net === "check" || !state.net)) { kind = "off"; text = (showingSavedSchedule() ? "Нет сети — показано сохранённое" : "Устройство сообщает об отсутствии сети") + saved; }
    else if (state.net === "check") { kind = "slow"; text = "Не удалось проверить связь с сайтом — данные могут быть сохранёнными" + saved; }
    else if (showingSavedSchedule()) { kind = "slow"; text = "Медленный интернет — показано сохранённое" + saved; }
    else if (state.net === "slow") { kind = "slow"; text = "Медленный интернет" + (state.loadedAt ? " — данные обновлены в " + state.loadedAt : ""); }
    else if (state.loadedAt) { kind = "full"; text = "Интернет в порядке — данные обновлены в " + state.loadedAt; }
    else { b.hidden = true; return; }
    if (!b.firstChild) b.innerHTML = NET_SVG;
    b.hidden = false;
    b.className = "net-btn " + kind;
    b.setAttribute("aria-label", text);
    b.dataset.text = text;
    if (!$("netTip").hidden) $("netTip").textContent = text;
  }
  var netTimer;
  function netTip(show) {
    var t = $("netTip");
    clearTimeout(netTimer);
    if (show) {
      t.textContent = $("netBtn").dataset.text;
      t.classList.remove("out");
      t.hidden = false;
      netTimer = setTimeout(function () { netTip(false); }, 4500);
    } else if (!t.hidden) {
      t.classList.add("out");
      netTimer = setTimeout(function () { t.hidden = true; t.classList.remove("out"); }, 250);
    }
  }
  $("netBtn").addEventListener("click", function () { netTip($("netTip").hidden || $("netTip").classList.contains("out")); });
  document.addEventListener("click", function (e) { if (!e.target.closest("#netBtn")) netTip(false); });

  function drawCalendar(today) {
    var key = [today, state.group, navigator.onLine, state.data.status.checked_at, state.savedHit, state.loadedAt].join("|");
    if (drawCalendar.key === key) return;
    drawCalendar.key = key;
    var lines = C.countdown(today, state.data.calendar, state.group);
    drawNet();
    var ul = $("calendar");
    $("countdown").hidden = !lines.length;
    if (!drawCalendar.shown && lines.length) { drawCalendar.shown = true; $("countdown").classList.add("stagger"); }
    else $("countdown").classList.remove("stagger");
    // на строке коротко, полностью — в пояснении по нажатию
    ul.innerHTML = lines.map(function (l, i) {
      var tip = l.text + (l.exams && l.exams.length ? ". Экзамены: " + l.exams.join(", ") : "");
      return '<li class="cal-' + l.kind + '" style="--i:' + i + '" role="button" tabindex="0" data-tip="' + esc(tip) +
        '" aria-label="' + esc(tip) + '">' + esc(l.short || l.text) + "</li>";
    }).join("");
    // полоска: сколько прошло до каникул (или от идущего периода) — по первой строке, где это известно
    var pl = lines.filter(function (l) { return l.progress != null; })[0], bar = $("cdBar");
    bar.hidden = !pl;
    if (pl) {
      bar.className = "cd-bar cal-" + pl.kind;
      bar.setAttribute("aria-label", "Прошло " + Math.round(pl.progress * 100) + "%");
      var fill = bar.firstChild, w = (pl.progress * 100).toFixed(1) + "%";
      if (!fill.style.width) requestAnimationFrame(function () { requestAnimationFrame(function () { fill.style.width = w; }); });
      else fill.style.width = w;
    }
  }

  // Пояснение к метке отсчёта: появляется под меткой, само пропадает через несколько секунд
  var popTimer;
  function popTip(anchor) {
    var t = $("popTip");
    clearTimeout(popTimer);
    if (!anchor || (t.forEl === anchor && !t.hidden && !t.classList.contains("out"))) {
      if (!t.hidden) {
        t.classList.add("out");
        popTimer = setTimeout(function () { t.hidden = true; t.classList.remove("out"); t.forEl = null; }, 250);
      }
      return;
    }
    t.forEl = anchor;
    t.textContent = anchor.dataset.tip;
    t.classList.remove("out");
    t.hidden = false;
    var r = anchor.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    t.style.left = Math.max(16, Math.min(r.left, vw - t.offsetWidth - 16)) + window.scrollX + "px";
    t.style.top = r.bottom + window.scrollY + 6 + "px";
    popTimer = setTimeout(function () { popTip(null); }, 5000);
  }
  function calTap(e) {
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    var li = e.target.closest("li[data-tip]");
    if (!li) return;
    e.preventDefault();
    popTip(li);
  }
  $("calendar").addEventListener("click", calTap);
  $("calendar").addEventListener("keydown", calTap);
  document.addEventListener("click", function (e) { if (!e.target.closest("#calendar li")) popTip(null); });

  // Отображаем фамилию и инициалы, включая данные старого кэша.
  function shortTeacher(teacher) {
    return String(teacher || "").split(" / ").map(function (name) {
      var parts = name.trim().split(/\s+/);
      return parts[0] + (parts.length > 1 ? " " + parts.slice(1).map(function (part) {
        return part.indexOf(".") >= 0 ? part : part.charAt(0) + ".";
      }).join("") : "");
    }).filter(Boolean).join(" / ");
  }

  function teacherLabel(it) {
    var name = shortTeacher(it.teacher);
    return it.guessed && name ? "Обычно ведёт " + name : name;
  }

  function teacherInfo(teacher, it) {
    // Мероприятие не является учебным предметом; преподаватель может быть не указан.
    if (it && (it.event || /^\s*мероприятие(?:\s|\(|:|$)/i.test(String(it.subject || "")))) return "";
    if (!teacher) return it && /Разговоры о важном/i.test(it.subject) ? "Ведёт куратор группы."
      : "Преподаватель неизвестен — этого предмета нет в расписании группы.";
    return "<strong>" + esc(shortTeacher(teacher)) + "</strong>" + (it && it.curator ? "Куратор группы" : "") +
      (it && it.guessed ? "В распоряжении фамилия не указана. Здесь показан преподаватель из обычного расписания группы." : "");
  }

  // Языковая подгруппа: по умолчанию английский (обычное расписание), тумблер — немецкий
  function lang() { return store(LANG_KEY) === "немецкий" ? "немецкий" : "английский"; }

  // Расписания всех групп — для режима преподавателя, грузятся при первом выборе
  function allGroups() {
    return Promise.all(state.data.groups.map(function (g) {
      var cur = ((state.data.info || {}).curators || {})[g.group];
      return scheduleFor(g.group).then(function (s) { return { group: g.group, schedule: s, curator: cur || "" }; });
    }));
  }

  // «Полезное» для выбранной группы: учебная часть, ссылки, документы курса, курсовые, программа ГИА
  function drawUseful(now) {
    var key = [state.group, state.teacher, now.date, now.minutes, !!installEvt, standalone()].join("|");
    if (drawUseful.key === key) return;
    drawUseful.key = key;
    var info = state.data.info;
    $("useful").hidden = !info;
    if (!info) return;
    var g = state.group || "", course = g.charAt(0);
    var cg = (state.data.calendar.groups || {})[g] || {};
    var o = info.office, st = C.officeStatus(now.date, now.minutes, o, state.data.calendar);
    var curator = g && (info.curators || {})[g];
    var links = info.links.concat(info.by_course[course] || []);
    var gia = course === "4" && cg.specialty && info.gia_by_specialty[cg.specialty.code];
    if (gia) links.push({ title: "Программа ГИА " + cg.specialty.code + " (на " + info.gia_year + " уч. год)", url: gia });
    var cw = cg.courseworks || {}, cwHtml = Object.keys(cw).map(function (sem) {
      return "<li>" + sem + " семестр: " + cw[sem].map(esc).join("; ") + "</li>";
    }).join("");
    refreshWhere(now);
    $("usefulBody").innerHTML =
      installHTML() +
      '<button type="button" class="history-btn" id="historyBtn">История замен' +
        "<small>все распоряжения о заменах по дням, начиная с 19 октября</small></button>" +
      '<div class="office"><strong>' + esc(o.name) + "</strong>" +
      '<span class="status ' + (st.open ? "on" : "off") + '">' + esc(st.text) + "</span>" +
      "<small>Кабинет " + esc(o.room) + ' · <a href="tel:' + esc(o.tel) + '">' + esc(o.phone) + "</a> · " +
      "пн–пт " + o.hours["1"].join("–") + ", сб " + o.hours["6"].join("–") + ", обед " + o.lunch.join("–") +
      "</small></div>" +
      (curator ? '<div class="office"><strong>Куратор группы</strong><small>' + esc(shortTeacher(curator) || curator) + "</small></div>" : "") +
      (cwHtml ? '<div class="office"><strong>Курсовые работы и проекты</strong><ul class="plain">' + cwHtml + "</ul></div>" : "") +
      codesHTML(g) +
      "<ul>" + links.map(function (l) {
        var ext = /^https?:/.test(l.url) ? ' target="_blank" rel="noopener"' : "";
        return '<li><a href="' + esc(l.url) + '"' + ext + ">" + esc(l.title) + "</a></li>";
      }).join("") + "</ul>";
    drawTiles(now);
  }

  // ---------- плитки разделов (только компьютер) и окно раздела ----------
  // Каждая плитка — иконка, название и живая подпись; нажатие открывает раздел в окне #panel.
  function hm(s) { return +s.slice(0, 2) * 60 + +s.slice(3, 5); }
  // пары дня по звонкам: [{ n: "1", name: "1 пара", from: "09:00", to: "10:30" }, …] (в понедельник сначала «Разговоры»)
  function bellRows(monday) {
    var b = state.data.bells, set = monday ? b.monday : b.other_days, rows = [];
    if (monday && set.razgovory) rows.push({ n: "0", name: "Разговоры о важном", from: set.razgovory[0], to: set.razgovory[1] });
    Object.keys(set.pairs).forEach(function (k) { rows.push({ n: k, name: k + " пара", from: set.pairs[k][0], to: set.pairs[k][1] }); });
    return rows;
  }
  // подпись плитки «Звонки»: что идёт сейчас по звонкам
  function bellsText(now) {
    var wd = A.isoWeekday(now.date);
    if (wd === 7) return "сегодня воскресенье";
    var off = C.dayOff(now.date, state.data.calendar, state.group);
    if (off) return "сегодня " + (off.kind === "holiday" ? "выходной" : off.reason.toLowerCase());
    var rows = bellRows(wd === 1), m = now.minutes;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], name = r.n === "0" ? "«Разговоры о важном»" : r.n + "-я пара";
      if (m < hm(r.from)) return (i ? "перемена · " : "") + name + " в " + r.from;
      if (m < hm(r.to)) return "идёт " + name + " · до " + r.to;
    }
    return "пары на сегодня закончились";
  }
  function bellsHTML(now) {
    var wd = A.isoWeekday(now.date);
    return [[false, "Вторник — суббота"], [true, "Понедельник"]].map(function (x) {
      var rows = bellRows(x[0]), today = x[0] === (wd === 1) && wd !== 7;
      return '<h3 class="p-sub">' + x[1] + (today ? " · сегодня" : "") + "</h3>" + rows.map(function (r, i) {
        var a = hm(r.from), b = hm(r.to), on = today && now.minutes >= a && now.minutes < b;
        var gap = rows[i + 1] ? hm(rows[i + 1].from) - b : 0;
        var note = on ? "идёт · ещё " + C.minutesText(b - now.minutes) : gap >= 30 ? "дальше обед " + gap + " мин" : "";
        return '<div class="p-row' + (on ? " now" : "") + '"><b>' + esc(r.name) + "</b><span>" + r.from + " – " + r.to + "</span>" +
          "<small>" + esc(note) + "</small></div>";
      }).join("");
    }).join("") + '<p class="p-note">Урок внутри пары — 45 минут, между уроками перемены нет.</p>';
  }
  function officeHTML(now) {
    var info = state.data.info, o = info.office, st = C.officeStatus(now.date, now.minutes, o, state.data.calendar);
    var g = state.group || "", curator = g && (info.curators || {})[g];
    var place = ((state.data.rooms || {}).rooms || {})[o.room];
    var cg = (state.data.calendar.groups || {})[g] || {}, cw = cg.courseworks || {};
    var cwHtml = Object.keys(cw).map(function (sem) { return "<li>" + sem + " семестр: " + cw[sem].map(esc).join("; ") + "</li>"; }).join("");
    return '<p class="p-big"><span class="dot ' + (st.open ? "on" : /^Обед/.test(st.text) ? "lunch" : "off") + '"></span>' + esc(st.text) + "</p>" +
      '<div class="p-kv"><span>Кабинет</span><b>' + esc(o.room) + (place ? " · " + esc(place) : "") + "</b>" +
      '<span>Телефон</span><b><a href="tel:' + esc(o.tel) + '">' + esc(o.phone) + "</a></b>" +
      "<span>Пн – пт</span><b>" + o.hours["1"].join(" – ") + "</b><span>Суббота</span><b>" + o.hours["6"].join(" – ") + "</b>" +
      "<span>Обед</span><b>" + o.lunch.join(" – ") + "</b></div>" +
      (curator ? '<h3 class="p-sub">Куратор группы ' + esc(g) + "</h3><p>" + esc(shortTeacher(curator) || curator) + "</p>" : "") +
      (cwHtml ? '<h3 class="p-sub">Курсовые работы и проекты</h3><ul class="plain">' + cwHtml + "</ul>" : "");
  }
  // кабинеты по корпусам и этажам (data/rooms.json)
  function roomsListHTML() {
    var R = (state.data.rooms || {}).rooms || {}, B = (state.data.rooms || {}).buildings || {};
    var FL = function (s) { return /^цоколь/.test(s) ? 0 : parseInt(s, 10) || 9; };
    // кабинеты без номера корпуса (актовый зал) — отдельным разделом, а не теряются
    var other = Object.keys(R).filter(function (r) { return !B[r.split("-")[0]]; });
    var parts = Object.keys(B).map(function (k) { return { title: B[k].name + " · " + B[k].address, rooms: Object.keys(R).filter(function (r) { return r.split("-")[0] === k; }) }; });
    if (other.length) parts.push({ title: "Без номера кабинета", rooms: other });
    return '<p class="p-note">Крыло — если стоять лицом к зданию снаружи. Первая цифра номера — корпус.</p>' +
      parts.map(function (part) {
        var by = {};
        part.rooms.forEach(function (r) {
          var f = R[r].split(", ")[0];
          (by[f] = by[f] || []).push(r);
        });
        var floors = Object.keys(by).sort(function (a, b) { return FL(a) - FL(b); });
        if (!floors.length) return "";
        return '<h3 class="p-sub">' + esc(part.title) + "</h3>" + floors.map(function (f) {
          return '<div class="p-floor"><b>' + esc(f.charAt(0).toUpperCase() + f.slice(1)) + '</b><div class="p-rooms">' +
            by[f].map(function (r) {
              var rest = R[r].split(", ").slice(1).join(", ");
              return '<span class="p-room"><b>' + esc(r) + "</b>" + (rest ? "<small>" + esc(rest) + "</small>" : "") + "</span>";
            }).join("") + "</div></div>";
        }).join("");
      }).join("");
  }
  function linksHTML() {
    var info = state.data.info, g = state.group || "", course = g.charAt(0);
    var cg = (state.data.calendar.groups || {})[g] || {};
    var links = info.links.concat(info.by_course[course] || []);
    var gia = course === "4" && cg.specialty && info.gia_by_specialty[cg.specialty.code];
    if (gia) links.push({ title: "Программа ГИА " + cg.specialty.code + " (на " + info.gia_year + " уч. год)", url: gia });
    return '<ul class="p-links">' + links.map(function (l) {
      var ext = /^https?:/.test(l.url) ? ' target="_blank" rel="noopener"' : "";
      return '<li><a href="' + esc(l.url) + '"' + ext + ">" + esc(l.title) + "</a></li>";
    }).join("") + "</ul>";
  }
  var TILES = {
    bells: ["🔔", "Звонки"], office: ["👩‍🏫", "Учебная часть"], where: ["🔍", "Где преподаватель"],
    rooms: ["🗺️", "Кабинеты"], history: ["🕑", "История замен"], codes: ["🎓", "Расшифровка групп"],
    links: ["🔗", "Ссылки"], install: ["📲", "Установить"]
  };
  function drawTiles(now) {
    var info = state.data.info, g = state.group || "";
    var st = C.officeStatus(now.date, now.minutes, info.office, state.data.calendar);
    var sp = ((state.data.calendar.groups || {})[g] || {}).specialty;
    var sub = {
      bells: esc(bellsText(now)),
      office: '<span class="' + (st.open ? "on" : /^Обед/.test(st.text) ? "lunch" : "") + '">' + esc(st.text) + "</span>",
      where: state.whereT ? esc(state.whereT) : "по фамилии или предмету",
      rooms: "этаж и крыло",
      history: "все распоряжения с 19 октября",
      codes: sp ? esc(g) + " — " + esc(sp.code) : "шифр и специальность",
      links: esc(info.links.map(function (l) { return l.title.replace(/\s*\(.*\)$/, ""); }).join(", ")),
      install: "как приложение на компьютер"
    };
    var show = Object.keys(TILES).filter(function (k) { return k !== "install" || installWay(); });
    $("tiles").innerHTML = show.map(function (k) {
      return '<button type="button" class="tile" data-tile="' + k + '"><i aria-hidden="true">' + TILES[k][0] + "</i>" +
        "<span><b>" + TILES[k][1] + "</b><small>" + sub[k] + "</small></span></button>";
    }).join("");
    // открытое окно со временем (звонки, учебная часть) — тоже свежее
    var p = $("panel");
    if (p.open && (p.dataset.kind === "bells" || p.dataset.kind === "office")) $("panelBody").innerHTML = panelHTML(p.dataset.kind, now);
  }
  function panelHTML(kind, now) {
    if (kind === "bells") return bellsHTML(now);
    if (kind === "office") return officeHTML(now);
    if (kind === "rooms") return roomsListHTML();
    if (kind === "codes") return codesHTML(state.group || "");
    if (kind === "links") return linksHTML();
    if (kind === "install") return installHTML();
    return "";
  }
  function openPanel(kind) {
    if (kind === "history") return openHistory();
    var p = $("panel"), body = $("panelBody");
    p.dataset.kind = kind;
    $("panelIcon").textContent = TILES[kind][0];
    $("panelName").textContent = TILES[kind][1];
    if (kind === "where") { body.innerHTML = ""; body.appendChild($("whereBox")); }
    else body.innerHTML = panelHTML(kind, A.moscowNow());
    if (p.showModal) p.showModal(); else p.setAttribute("open", "");
    if (kind === "where") {
      refreshWhere(A.moscowNow());
      $("whereInput").focus();
    }
  }
  $("tiles").addEventListener("click", function (e) {
    var t = e.target.closest("[data-tile]");
    if (t) openPanel(t.dataset.tile);
  });
  $("panelClose").addEventListener("click", function () { $("panel").close(); });
  $("panel").addEventListener("click", function (e) { if (e.target === this) this.close(); });
  $("whereInput").addEventListener("keydown", function (e) {
    var panel = $("panel");
    if (e.key !== "Escape" || e.isComposing || !panel.open || !panel.contains(this)) return;
    // В поле поиска Chrome перехватывает Escape для очистки строки.
    e.preventDefault();
    panel.close();
  });
  // поиск преподавателя возвращается на своё место (на телефоне он в раскрывающемся блоке)
  $("panel").addEventListener("close", function () {
    if (this.dataset.kind === "where") $("whereD").appendChild($("whereBox"));
    this.dataset.kind = "";
    if (state.data) drawTiles(A.moscowNow());
  });

  // «Расшифровка групп»: буква в названии группы — специальность, первая цифра — курс.
  // У одной буквы на разных курсах может быть разный шифр (новые стандарты) — показываем каждый.
  function codesHTML(mine) {
    var groups = (state.data.calendar.groups || {}), by = {}, order = [];
    Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, "ru"); }).forEach(function (g) {
      var sp = groups[g].specialty, letter = g.split("-")[1];
      if (!sp || !letter) return;
      var k = letter + "|" + sp.code + "|" + sp.name;
      if (!by[k]) { by[k] = { letter: letter, code: sp.code, name: sp.name, groups: [] }; order.push(k); }
      by[k].groups.push(g);
    });
    if (!order.length) return "";
    order.sort(function (a, b) { return by[a].letter.localeCompare(by[b].letter, "ru") || by[a].groups[0].localeCompare(by[b].groups[0], "ru"); });
    var own = mine && groups[mine] && groups[mine].specialty;
    return '<div class="office codes"><strong>Расшифровка групп</strong>' +
      (own ? "<p class=\"own\">Группа " + esc(mine) + ": <b>" + esc(own.code) + "</b> " + esc(own.name) + "</p>" : "") +
      "<small>Буква в названии группы — специальность, первая цифра — курс.</small><ul class=\"plain\">" +
      order.map(function (k) {
        var x = by[k];
        return '<li' + (x.groups.indexOf(mine) >= 0 ? ' class="mine"' : "") + '><b class="lt">' + esc(x.letter) + "</b>" +
          "<span><b>" + esc(x.code) + "</b> " + esc(x.name) + "<small>" + x.groups.map(esc).join(", ") + "</small></span></li>";
      }).join("") + "</ul></div>";
  }

  // «Где сейчас преподаватель» (в «Полезном»): поиск по фамилии, быстрые кнопки — преподаватели своей группы.
  // Ответ — по расписаниям всех групп и заменам на сегодня: пара сейчас и следующая, с этажом кабинета.
  var WHERE_KEY = "utgt-where";
  function placeText(room) {
    if (!room) return "кабинет не указан";
    return String(room).split(" / ").map(function (r) {
      r = canonicalRoom(r);
      if (r === "?") return "кабинет на уточнении";
      var f = ((state.data.rooms || {}).rooms || {})[r];
      return "ауд. " + r + (f ? " (" + f + ")" : "");
    }).join(" / ");
  }
  // Поиск: по фамилии или по предмету («физ» — физика и физкультура, «мдк» — все МДК). Под фамилией —
  // какой предмет совпал. Без запроса — кнопки преподавателей своей группы.
  function drawWhereList() {
    var q = $("whereInput").value.trim().toLowerCase().replace(/ё/g, "е"), list = $("whereList");
    if (state.whereFailed) {
      list.innerHTML = '<small role="alert">Не удалось загрузить список преподавателей.</small>' +
        '<button type="button" class="retry-where">Повторить</button>';
      return;
    }
    if (!state.teacherList) { list.innerHTML = '<small>Загрузка списка преподавателей…</small>'; return; }
    var low = function (x) { return String(x).toLowerCase().replace(/ё/g, "е"); };
    var hits;
    if (q) {
      hits = state.teacherList.map(function (t) { return t.name || t; }).map(function (n) {
        var byName = low(shortTeacher(n) || n).split(" ").some(function (w) { return w.indexOf(q) === 0; }) || low(n).indexOf(q) === 0;
        var subj = byName ? null : ((state.whereSubj || {})[n] || []).filter(function (x) {
          return low(x).split(/[^а-яa-z0-9.]+/).some(function (w) { return w.indexOf(q) === 0; }) || (q.length >= 3 && low(x).indexOf(q) >= 0);
        });
        var cut = function (x) { return x.length > 48 ? x.slice(0, 46).replace(/\s+\S*$/, "") + "…" : x; };
        return byName || (subj && subj.length) ? { n: n, subj: byName ? "" : subj.slice(0, 2).map(cut).join(", ") + (subj.length > 2 ? " и др." : "") } : null;
      }).filter(Boolean).slice(0, 12);
      if (!hits.length) { list.innerHTML = "<small>Не нашлось — проверьте фамилию или название предмета.</small>"; return; }
    } else {
      hits = (state.whereMine || []).map(function (n) { return { n: n, subj: "" }; });
    }
    list.innerHTML = hits.map(function (h) {
      return '<button type="button" data-where="' + esc(h.n) + '"' + (h.n === state.whereT ? ' aria-current="true"' : "") + ">" + esc(h.n) +
        (h.subj ? "<small>" + esc(h.subj) + "</small>" : "") + "</button>";
    }).join("");
  }
  function drawWhere() {
    var t = state.whereT, out = $("whereOut");
    if (!t) { out.innerHTML = ""; return; }
    var now = A.moscowNow();
    Promise.all([allGroups(), zamenaFor(now.date)]).then(function (r) {
      if (state.whereT !== t) return;
      var off = C.dayOff(now.date, state.data.calendar, (r[0][0] || {}).group);
      var w = Teachers.whereIs(t, now.date, now.minutes, r[0], state.data.bells, state.data.calendar,
        function (g) { return zamenaForGroup(r[1], g); });
      var html = "<strong>" + esc(shortTeacher(t) || t) + "</strong>";
      if (A.isoWeekday(now.date) === 7 || (off && off.kind === "holiday")) {
        html += "<p>Сегодня выходной.</p>";
      } else if (!w.lessons.length) {
        html += "<p>Сегодня по расписанию пар нет.</p>";
      } else {
        html += w.now
          ? '<p><span class="lbl">Сейчас</span>пара у ' + esc(w.now.group) + " до " + w.now.endText + " — " + esc(placeText(w.now.room)) + teacherView.guess(w.now) + "</p>"
          : w.unclear ? '<p><span class="lbl">Уточните время</span>' + esc(w.unclear.group) + ' · ' +
            esc(w.unclear.subject) + ' · ' + esc(placeText(w.unclear.room)) + '. ' + esc(A.timeNotice(w.unclear)) + teacherView.guess(w.unclear) + '</p>'
          : '<p><span class="lbl">Сейчас</span>пары нет</p>';
        if (w.next && w.next !== w.unclear) {
          html += '<p><span class="lbl">Дальше</span>в ' + w.next.startText + " у " + esc(w.next.group) + " — " +
            (w.now && w.now.room === w.next.room ? "там же" : esc(placeText(w.next.room))) + teacherView.guess(w.next) + "</p>";
        } else if (!w.unclear) {
          html += w.now ? '<p><span class="lbl">Дальше</span>на сегодня последняя</p>' : '<p><span class="lbl">Дальше</span>сегодня пар больше нет</p>';
        }
      }
      out.innerHTML = html;
      out.dataset.minute = now.date + " " + now.minutes;
    }).catch(function () { out.innerHTML = "<p>Не удалось загрузить расписания — нет интернета?</p>"; });
  }
  function initWhere() {
    if (initWhere.done) return;
    initWhere.done = true;
    state.whereT = store(WHERE_KEY) || null;
    $("whereD").addEventListener("toggle", function () {
      if (this.open) refreshWhere(A.moscowNow());
    });
    $("whereInput").addEventListener("input", drawWhereList);
    $("whereList").addEventListener("click", function (e) {
      if (e.target.closest(".retry-where")) return refreshWhere(A.moscowNow());
      var b = e.target.closest("button[data-where]");
      if (!b) return;
      // повторное нажатие на выбранную фамилию — убрать ответ
      state.whereT = b.dataset.where === state.whereT ? null : b.dataset.where;
      store(WHERE_KEY, state.whereT || "");
      $("whereInput").value = "";
      drawWhereList();
      drawWhere();
    });
  }
  // Для поиска нужны расписания всех групп. Не загружаем их, пока панель закрыта.
  // Полную копию для офлайна независимо сохраняет sw.js.
  function refreshWhere(now) {
    initWhere();
    $("whereD").hidden = false;
    if (!$("whereD").open && !($("panel").open && $("panel").dataset.kind === "where")) return;
    state.whereFailed = false;
    if (!state.teacherList) drawWhereList();
    loadTeacherList().then(function () {
      return allGroups();
    }).then(function (gs) {
      // предметы каждого преподавателя — для поиска по предмету
      if (!state.whereSubj) {
        var subj = {};
        gs.forEach(function (x) {
          Object.keys(x.schedule.days || {}).forEach(function (d) {
            x.schedule.days[d].forEach(function (l) {
              var ts = String(l.teacher || "").split(" / "), ss = String(l.subject || "").split(" / ");
              ts.forEach(function (t, i) {
                t = t.trim(); var sj = nice((ss[i] || ss[0]).trim());
                if (!t || !sj) return;
                (subj[t] = subj[t] || []).indexOf(sj) < 0 && subj[t].push(sj);
              });
            });
          });
        });
        state.whereSubj = subj;
      }
      var mine = [];
      gs.filter(function (x) { return x.group === state.group; }).forEach(function (x) {
        Object.keys(x.schedule.days || {}).forEach(function (d) {
          x.schedule.days[d].forEach(function (l) {
            String(l.teacher || "").split(" / ").forEach(function (t) { t = t.trim(); if (t && mine.indexOf(t) < 0) mine.push(t); });
          });
        });
      });
      state.whereMine = mine.sort(function (a, b) { return a.localeCompare(b, "ru"); });
      // Запрос могли набрать, пока загружались преподаватели и предметы.
      drawWhereList();
    }, function () {
      state.whereFailed = true;
      drawWhereList();
    });
    if (state.whereT && $("whereOut").dataset.minute !== now.date + " " + now.minutes) drawWhere();
  }

  // На всякий случай и на самом сайте: без новостей про СВО, беспилотники, военную службу
  var NEWS_BLOCK = /(^|[^а-яё])СВО([^а-яё]|$)|специальн[а-яё]*\s+военн[а-яё]*\s+операц|беспилот|БПЛА|(^|[^а-яё])БАС([^а-яё]|$)|дрон|военн[а-яё]*\s+служб[а-яё]*\s+по\s+контракт|мобилизац|Минобороны|министерств[а-яё]*\s+обороны/i;
  // Лента не задерживает расписание. Сохранённые новости не делают пары устаревшими.
  var newsRequest = 0;
  function refreshNews() {
    var request = ++newsRequest;
    var saved = false;
    getJSON("data/news.json", function () { saved = true; }).then(function (feed) {
      if (request !== newsRequest || (saved && !$("news").hidden)) return;
      if (feed && Array.isArray(feed.items)) drawNews(feed.items);
    }).catch(function () { /* оставляем уже показанную ленту */ });
  }
  function drawNews(rows) {
    var items = rows.filter(function (n) {
      return n && typeof n.title === "string" && n.title.trim() && /^https?:\/\//i.test(n.url) && !NEWS_BLOCK.test(n.title);
    }).slice(0, 5);
    if (!items.length && rows.length) return;
    $("news").hidden = !items.length;
    $("newsList").innerHTML = items.map(function (n) {
      // пост ВК: сам текст (короткий — целиком, длинный — первая строка), ниже ссылка на пост
      if (n.from === "vk") return '<li class="vk"><span>' + esc(n.title) + "</span><small>" + (n.date ? esc(n.date) + " · " : "") +
        '<a href="' + esc(n.url) + '" target="_blank" rel="noopener">пост ВКонтакте</a></small></li>';
      return '<li><a href="' + esc(n.url) + '" target="_blank" rel="noopener">' + esc(n.title) + "</a>" +
        (n.date ? "<small>" + esc(n.date) + "</small>" : "") + "</li>";
    }).join("");
  }

  function teacherOrderUncertain(z) {
    return z && !z.po_raspisaniyu && (z.ocr_uncertain || z.manual_outdated || z.retained_previous ||
      z.ocr_group_doubt || z.week_doubt || Object.keys(z.all_changes || {}).some(function (g) {
        return g === "?" || z.all_changes[g].some(function (r) { return r.uncertain; });
      }));
  }

  function orderWarning(z, where) {
    var title = "Замены требуют проверки", details = "Часть строк могла быть пропущена или прочитана неверно. ";
    if (z.retained_previous) {
      title = "Показаны замены из предыдущей версии";
      details = "Новую таблицу прочитать не удалось. ";
    } else if (!z.ocr_ok) {
      title = "Замены опубликованы, но таблицу распознать не удалось";
      details = "";
    } else if (z.manual_outdated) {
      title = "Распоряжение изменилось";
      details = "Нужна повторная сверка. ";
    }
    return where ? "<strong>" + title + "</strong>" + details + "Сверьте пары с распоряжением " + where + "." : title;
  }

  // В коротком виде нет картинки распоряжения рядом, поэтому не ссылаемся на неё по направлению.
  function shortOrderWarning(z) {
    if (!z || z.po_raspisaniyu) return "";
    if (!z.load_failed && z.ocr_ok && !(state.teacher ? teacherOrderUncertain(z) : z.ocr_uncertain)) return "";
    return '<div class="banner warn">' + (z.load_failed ? "Замены не загрузились. Расписание может быть неполным." :
      orderWarning(z) + ". Сверьте пары с распоряжением.") + "</div>";
  }

  function draw(ag, z, date, schedule, now) {
    var g = state.group;
    document.title = "Расписание УТЖТ · " + g;
    typeInto($("groupName"), g);
    setTitle(A.humanDate(date));
    // в воскресенье и в каникулы / на практике номер недели ни к чему
    $("week").textContent = ag.weekday === 7 || (ag.off && ag.off.kind === "break") ? "" : ag.week + "-я неделя";
    // шифр и название специальности — не в шапке, а в «Полезном» («Расшифровка групп»)
    $("specialty").hidden = true;

    var banner = $("banner"), cls = "info", html, where = isDesk() ? "справа" : "ниже"; // где картинка распоряжения
    if (z && z.load_failed) {
      cls = "warn";
      html = "<strong>Не удалось загрузить замены на этот день</strong>Показано обычное расписание, оно может быть неполным. " +
        'Проверьте источник. <button type="button" class="retry-data">Повторить</button>';
    } else if (z) {
      if (z.po_raspisaniyu) {
        cls = "ok";
        html = "<strong>Замен нет</strong>На сайте техникума: занятия по расписанию.";
      } else if (!z.ocr_ok || z.ocr_uncertain) {
        cls = "warn";
        html = orderWarning(z, where);
      } else if (ag.off && ag.off.kind === "selfStudy") {
        cls = "info";
        html = "<strong>По распоряжению для " + esc(g) + "</strong>Обычных пар нет. " + esc(ag.off.reason) + ".";
      } else if (z.changes.length) {
        cls = "warn";
        html = "<strong>Есть замены для " + esc(g) + "</strong>Расписание ниже уже с их учётом.";
      } else {
        cls = "ok";
        html = "<strong>Замены опубликованы — " + esc(g) + " в них нет</strong>Занятия по обычному расписанию.";
      }
    } else if (ag.off) {
      cls = "ok";
      html = ag.off.kind === "holiday"
        ? "<strong>Выходной — " + esc(ag.off.reason) + "</strong>Занятий нет."
        : "<strong>" + esc(ag.off.reason) + "</strong>Занятий по расписанию нет до " + C.dayMonth(ag.off.until) + " включительно.";
    } else if (ag.weekday === 7) {
      html = "<strong>Воскресенье</strong>Занятий нет.";
    } else if ((C.current(date, state.data.calendar, g) || {}).type === "sessiya") {
      var ses = C.current(date, state.data.calendar, g);
      cls = "warn";
      html = "<strong>Сессия до " + C.dayMonth(ses.to) + "</strong>" +
        (ses.exams && ses.exams.length ? "Экзамены: " + ses.exams.map(esc).join(", ") + ". " : "") +
        "В дни сессии пары по расписанию могут не идти — расписание экзаменов уточняйте у куратора.";
    } else {
      html = "<strong>Замен на этот день пока нет</strong>Обычно их публикуют накануне. Сайт проверяет страницу замен несколько раз в день.";
    }
    // При изменении распоряжения выделяем кнопку «Замены» и исправленные пары.
    var upd = zamenaUpdate(z, g);
    if (upd) {
      cls = "warn";
      html = "<strong>Замены обновлены в " + upd.at + "</strong>Учебная часть выложила исправленное распоряжение — для " + esc(g) +
        " изменилось: " + upd.rows.length + " " + C.plural(upd.rows.length, "место", "места", "мест") + " (отмечено ниже). Расписание уже с учётом исправлений.";
    }
    var staleNote = staleHTML();
    if (staleNote) { cls = "warn"; html = staleNote + '<span class="also">' + html + "</span>"; }
    if (ag.expired) {
      cls = "warn";
      html = "<strong>Расписание этого семестра закончилось " + C.dayMonth(state.data.validTo) + "</strong>Нового расписания " +
        "на сайте пока нет — смотрите на сайте техникума.";
    }
    if (ag.manual_conflicts && ag.manual_conflicts.length) { cls = "warn"; html += '<span class="also">Ручное исправление требует повторной проверки; показаны исходные данные.</span>'; }
    else if (ag.items.some(function(it){return it.manual;}) || ag.cancelled.some(function(it){return it.manual;})) { cls = "warn"; html += '<span class="also">Есть ручные исправления расписания.</span>'; }
    showBanner(cls, html, !!(ag.expired || staleNote || upd || (ag.manual_conflicts && ag.manual_conflicts.length) || (z && (z.load_failed || !z.ocr_ok || z.ocr_uncertain))));
    $("infoBtn").classList.toggle("upd", !!upd);
    drawBase(ag, z, date, schedule);

    replaceRows($("list"), cardsHTML(ag, date, now, upd));
    $("list").removeAttribute("aria-busy");
    drawDayHead(ag, date, now);
    drawNextUp(ag, date, now);
    state.shareDay = { ag: ag, date: date, order: z };
    if (isDesk() && !state.teacher) renderNext(date, now); else hideNext();

    animIn($("dayView"));
    var c = $("cancelled");
    c.hidden = !ag.cancelled.length;
    c.innerHTML = ag.cancelled.length ? "Отменено: " + ag.cancelled.map(function (x) {
      return "<s>" + esc(x.subject) + "</s> (" + x.startText + "–" + x.endText + ")" + (x.manual ? " · " + (x.moved ? "перенесено вручную" : "отменено вручную") : "");
    }).join(", ") : "";
    $("unverified").hidden = !!schedule.verified;
    $("lessonHint").hidden = !ag.items.length;
    $("shareBtn").hidden = !ag.items.length;
    teacherView.show();

    $("images").hidden = !z || !z.images.length;
    $("imageList").innerHTML = imagesHTML(z, date);

    var st = state.data.status;
    $("status").textContent = st.checked_at
      ? "Страница замен проверена: " + st.checked_at.replace("T", " ").slice(0, 16) + " (МСК)" +
        (st.ok === false ? " — последняя проверка завершилась ошибкой" : "")
      : "";
  }


  // ---------- компьютер: столбцы «выбранный день» и «следующий учебный день», полоса дней в шапке ----------
  function isDesk() { return document.documentElement.classList.contains("desk"); }
  // цвет предмета (полоска сбоку и плашка кабинета на компьютере) — один и тот же у предмета везде
  function subjColor(subject) {
    var s = nice(String(subject).split(" / ")[0]).toLowerCase(), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return "sc" + (h % 10);
  }
  // Одна карточка практики может занимать несколько пар, а две подгруппы — одну.
  // Отдельное мероприятие и классный час (номер 0) не занимают номер пары.
  function pairCount(items) {
    var slots = {};
    items.forEach(function (it) {
      (it.lessons || []).forEach(function (n) { if (n > 0) slots[Math.ceil(n / 2)] = true; });
    });
    return Object.keys(slots).length;
  }
  function pairLabel(n) { return n + " " + C.plural(n, "пара", "пары", "пар"); }
  function pairsMeta(ag, date, now) {
    if (!ag.items.length) return "";
    var n = pairCount(ag.items), first = ag.items[0], last = ag.items[ag.items.length - 1];
    return (n ? pairLabel(n) + " · " : "") +
      (date === now.date && now.minutes >= first.start && last.endText ? "до " + last.endText : "с " + first.startText);
  }
  function dayLabel(date, now) {
    if (date === now.date) return "Сегодня";
    if (date === A.addDays(now.date, 1)) return "Завтра";
    var t = A.humanDate(date);
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function drawDayHead(ag, date, now) {
    $("dayHeadT").textContent = dayLabel(date, now);
    $("dayHeadM").textContent = pairsMeta(ag, date, now);
  }
  // следующие учебные дни после date (пропуская воскресенья, праздники, каникулы) — вторым столбцом,
  // на широких мониторах (21:9, 32:9) — ещё до трёх: сколько столбцов показать, решает desktop.css
  var NEXT = ["", "2", "3", "4"];
  // Те же пороги, что и у .next-day2/3/4 в desktop.css. Не загружаем скрытые дни.
  var nextWidths = [2200, 3200, 4200].map(function (width) {
    var mq = window.matchMedia("(min-width: " + width + "px)");
    function resizeDays() {
      if (state.initialized && isDesk() && state.group && !state.teacher && state.offset !== "week") render();
    }
    if (mq.addEventListener) mq.addEventListener("change", resizeDays);
    else if (mq.addListener) mq.addListener(resizeDays);
    return mq;
  });
  function hideNext() {
    renderNext.token = (renderNext.token || 0) + 1;
    NEXT.forEach(function (n) { $("nextDay" + n).hidden = true; });
  }
  function renderNext(date, now) {
    if (renderNext.group !== state.group || renderNext.date !== date) hideNext();
    var g = state.group, viewToken = render.token, token = renderNext.token = (renderNext.token || 0) + 1;
    function current() {
      return token === renderNext.token && !outdated(viewToken) && isDesk() &&
        !state.teacher && state.offset !== "week" && state.group === g;
    }
    scheduleFor(g).then(function (schedule) {
      if (!current()) return;
      var offset = 1, shown = 0, limit = 1 + nextWidths.filter(function (mq) { return mq.matches; }).length;
      renderNext.group = g;
      renderNext.date = date;
      // На практике занятие может появиться только в распоряжении. Берём кандидатов
      // по числу свободных колонок, не скачиваем все распоряжения за месяц.
      function fill() {
        var days = [];
        while (offset <= 35 && days.length < limit - shown) {
          var d = A.addDays(date, offset++);
          if (A.isoWeekday(d) === 7) continue;
          var regular = build(d, schedule, null);
          if (regular.expired) { offset = 36; break; }
          if (regular.items.length || state.data.index.days.indexOf(d) >= 0) days.push({ date: d, regular: regular });
        }
        return Promise.all(days.map(function (day) { return zamenaFor(day.date); })).then(function (orders) {
          if (!current()) return;
          days.forEach(function (day, i) {
            var z = zamenaForGroup(orders[i], g), ag = z ? build(day.date, schedule, z) : day.regular;
            var warning = shortOrderWarning(z);
            if (!day.regular.items.length && !ag.items.length && !warning) return;
            var n = NEXT[shown++];
            $("nextT" + n).textContent = dayLabel(day.date, now);
            $("nextM" + n).textContent = pairsMeta(ag, day.date, now);
            replaceRows($("nextList" + n), warning + cardsHTML(ag, day.date, now, zamenaUpdate(z, g)));
            $("nextDay" + n).hidden = false;
          });
          if (days.length && offset <= 35 && shown < limit) return fill();
          NEXT.slice(shown).forEach(function (n) { $("nextDay" + n).hidden = true; });
        });
      }
      return fill();
    });
  }
  // полоса дней (две недели без воскресений и «Неделя») — вместо вкладок «Сегодня / Завтра / Неделя»
  var WD_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  // «Завтра» для автоперехода, когда пары на сегодня закончились. В полосе дней нет воскресенья —
  // в субботу сразу понедельник (иначе ни один день в полосе не выбран)
  function nextOffset(now) {
    return A.isoWeekday(A.addDays(now.date, 1)) === 7 ? 2 : 1;
  }
  function drawStrip(now) {
    var nav = document.querySelector(".tabs");
    var base = params.get("date") || now.date, wd = A.isoWeekday(base), mon = A.addDays(base, wd === 7 ? 1 : 1 - wd), html = "", ahead = 0;
    for (var i = 0; i < 14; i++) {
      var d = A.addDays(mon, i);
      if (A.isoWeekday(d) === 7) continue;
      var off = Math.round((Date.parse(d) - Date.parse(base)) / 864e5);
      var dead = d < base || !!(state.data && C.dayOff(d, state.data.calendar, state.group));
      // past — прошедшие дни недели, far5/far — дальше 5/8 дней вперёд: на небольших экранах их не видно (desktop.css)
      var cls = d < base ? " past" : ahead >= 8 ? " far" : ahead >= 5 ? " far5" : "";
      if (d >= base) ahead++;
      html += '<button type="button" role="tab" class="strip' + cls + (dead ? " off" : "") + (d === now.date ? " today" : "") +
        '" data-day="' + off + '" aria-label="' + esc(A.humanDate(d)) + '"><b>' + WD_SHORT[A.isoWeekday(d) - 1] + "</b>" + Number(d.slice(8)) + "</button>";
    }
    // Не сбрасывать фокус и прокрутку полосы при обновлении часов.
    if (drawStrip.previous === html) return;
    drawStrip.previous = html;
    nav.querySelectorAll(".strip").forEach(function (b) { b.remove(); });
    nav.insertAdjacentHTML("beforeend", html + '<button type="button" role="tab" class="strip wk" data-day="week"><b>Неделя</b></button>');
  }
  // выбранный день — в начало видимой части полосы (на телефоне она листается вбок); только когда выбор сменился,
  // чтобы ежеминутная перерисовка не сбивала полосу, которую листают пальцем
  function scrollStrip() {
    var nav = document.querySelector(".tabs"), sel = nav.querySelector('.strip[aria-selected="true"]');
    if (!sel || nav.scrollWidth <= nav.clientWidth + 1 || scrollStrip.last === state.offset + "|" + nav.clientWidth) return;
    scrollStrip.last = state.offset + "|" + nav.clientWidth;
    nav.scrollLeft = sel.dataset.day === "week" ? nav.scrollWidth : Math.max(0, sel.offsetLeft - nav.offsetLeft - 4);
  }

  // Рамка-таймер идущей пары (на компьютере): синяя линия обходит карточку по мере того, как идёт пара
  function lessonTimeHTML(it) {
    return '<div class="time">' + it.startText + "<small>" + (it.startOnly ? "начало" : it.endText) + "</small></div>";
  }
  function timeNoticeHTML(it) {
    return it.overlapTime ? '<div class="who time-notice">' + esc(A.timeNotice(it)) + "</div>" : "";
  }
  function timerHTML(it, now) {
    var done = Math.max(0, Math.min(1, (now.minutes - it.start) / Math.max(1, it.end - it.start)));
    return '<svg class="timer" aria-hidden="true"><rect pathLength="100" style="stroke-dashoffset:' + (100 - done * 100).toFixed(1) + '"/></svg>';
  }

  // Карточки пар дня (и для основного столбца, и для «следующего дня» на компьютере)
  function cardsHTML(ag, date, now, upd) {
    if (!ag.items.length) {
      return '<div class="empty">' + (ag.expired ? "Расписание нового семестра на сайте ещё не появилось" : ag.off ? esc(ag.off.reason) :
        ag.weekday === 7 ? "Выходной" : "Занятий нет") + "</div>";
    }
    return ag.items.map(function (it, idx) {
      var n = it.lessons.length ? (it.lessons[0] === 0 ? "классный час"
        : (it.lessons.length > 1 ? "уроки " + it.lessons[0] + "–" + it.lessons[it.lessons.length - 1] : "урок " + it.lessons[0])) : "";
      var tags = "";
      if (it.state === "now") tags += '<span class="tag state">идёт · ещё ' + C.minutesText(it.end - now.minutes) + "</span>";
      if (it.maybeCancel) tags += '<span class="tag">возможно, отменена — сверьтесь с картинкой</span>';
      else if (it.manual) tags += '<span class="tag">исправлено вручную</span>';
      else if (it.changed) tags += '<span class="tag">замена</span>';
      if (it.event) tags += '<span class="tag">' + (it.event.dress === "yes" ? "парадная форма" : "без парадной формы") + "</span>";
      if (it.uncertain && !it.maybeCancel) tags += '<span class="tag" title="распознано неуверенно">?</span>';
      var who = [teacherLabel(it), it.was ? "вместо: " + it.was : ""].filter(Boolean).join(" · ");
      var key = it.startText + " " + it.subject + (it.event ? " " + it.event.id : "");
      var fix = updRow(upd, it), wasLine = "";
      if (fix) {
        tags += '<span class="tag upd">исправлено в ' + upd.at + "</span>";
        wasLine = '<div class="was-upd">до исправления: ' + (fix.was ? "<s>" + esc(fix.was.subject === A.CANCEL ? "отмена" : nice(fix.was.subject) + (fix.was.room ? ", ауд. " + fix.was.room : "")) + "</s>" : "замены не было") + "</div>";
      }
      return (idx ? gapHTML(ag.items[idx - 1], it, date, now) : "") + '<article class="lesson ' + subjColor(it.subject) + " " + (it.state || "") + (it.changed ? " changed" : "") + (it.maybeCancel ? " maybe" : "") + (fix ? " upd" : "") +
        (state.open[key] ? " open" : "") + '" style="--i:' + idx + '" data-key="' + esc(key) + '" tabindex="0" role="button" aria-expanded="' +
        !!state.open[key] + '">' +
        lessonTimeHTML(it) +
        '<div><div class="subj">' + (it.event ? esc(it.subject + (it.event.name ? ": " + it.event.name : "")) : subjectsHTML(it.subject)) + tags + "</div>" +
        '<div class="who">' + [esc(who), n ? '<span class="nw">' + n + "</span>" : ""].filter(Boolean).join(" · ") + "</div>" + wasLine + "</div>" +
        '<div class="room">' + roomsHTML(it.roomUnspecified ? '' : it.room) + "</div>" + timeNoticeHTML(it) +
        (A.roomNotice(it) ? '<div class="who" style="grid-column:1/-1">⚠️ ' + esc(A.roomNotice(it)) + '</div>' : '') +
        '<div class="full"><div><div class="in">' + (it.event ? '<strong>' + esc(it.event.dress === "yes" ? "Парадная форма обязательна" : "Парадная форма не требуется") + '</strong>' + (it.event.details ? '<small class="place" style="white-space:pre-wrap">' + esc(it.event.details) + '</small>' : "") : fullSubject(it.subject) + teacherInfo(it.teacher, it)) +
          (roomPlaces(it.room).length ? '<small class="place">' + roomPlaces(it.room).map(esc).join("<br>") + "</small>" : "") +
          "</div></div></div>" +
        (it.state === "now" ? timerHTML(it, now) : "") + "</article>";
    }).join("");
  }

  // До первой пары и на перемене (телефон, сегодня): крупно — какая пара следующая и через сколько.
  // Во время пары не нужно — её и так видно рамкой «Сейчас»; на компьютере не показываем вовсе.
  function drawNextUp(ag, date, now) {
    var box = $("nextUp"), items = ag.items, next = null, prev = null;
    if (!isDesk() && !state.teacher && date === now.date && !items.some(function (it) { return it.state === "now"; })) {
      for (var i = 0; i < items.length && !next; i++) if (items[i].start > now.minutes) { next = items[i]; prev = items[i - 1] || null; }
    }
    if (next && (next.overlapTime || (prev && prev.startOnly))) next = null;
    box.hidden = !next;
    if (!next) return;
    var gap = prev ? next.start - prev.end : 0, wait = C.minutesText(next.start - now.minutes);
    box.innerHTML = "<small>" + (!prev ? "Первая пара через " + wait : (gap >= 30 ? "Обед" : "Перемена") + " · следующая пара через " + wait) + "</small>" +
      "<b>" + esc(String(next.subject).split(" / ").map(nice).join(" / ")) + "</b>" +
      "<span>" + next.startText + (next.endText ? " – " + next.endText : "") + (next.room ? '<span class="rm">' + roomsHTML(next.room) + "</span>" : "") + "</span>";
  }

  // «Поделиться»: картинка выбранного дня (всегда светлая, с цветами предметов) — в меню «Поделиться» телефона,
  // а где его нет — просто скачивается
  var SHARE_C = ["#2456c7", "#7a3fc2", "#1f8a5b", "#c0541d", "#0d7f95", "#9a6a12", "#b3263a", "#3d8a1f", "#c2387e", "#4b55c2"]; // как .sc0–.sc9 в style.css
  function shareStatus(ag, z) {
    if ((ag.manual_conflicts && ag.manual_conflicts.length) ||
        (z && (z.load_failed || (!z.po_raspisaniyu && (!z.ocr_ok || z.ocr_uncertain))))) return "Замены не подтверждены";
    if (!navigator.onLine || state.savedHit) return "Сохранённая копия · проверьте замены";
    if (staleHTML()) return "Данные могли устареть · проверьте замены";
    if (ag.items.concat(ag.cancelled).some(function (it) { return it.manual; })) return "С ручными исправлениями";
    if (!z) return "Замены пока не опубликованы";
    if (z.po_raspisaniyu) return "Без замен";
    return z.changes.length ? "С заменами" : "Для группы замен нет";
  }
  function shareCanvas(ag, date, status) {
    var W = 600, P = 24, TX = P + 104, k = 2, font = getComputedStyle(document.body).fontFamily;
    var c = document.createElement("canvas"), x = c.getContext("2d");
    function f(weight, size) { x.font = weight + " " + size + "px " + font; }
    // В конце длинного названия может быть пометка «КОНСУЛЬТАЦИЯ».
    // Высоту картинки рассчитываем по всем строкам, включая отмены и предупреждения.
    function wrap(text, max) {
      var words = text.split(" "), out = [""];
      words.forEach(function (w) {
        var t = out[out.length - 1] ? out[out.length - 1] + " " + w : w;
        if (x.measureText(t).width <= max || !out[out.length - 1]) out[out.length - 1] = t; else out.push(w);
      });
      return out;
    }
    var rows = ag.items.map(function (it) {
      f(600, 20);
      var room = it.room ? String(it.room).split(" / ").map(roomLabel).join(", ") : "";
      var sub = wrap(String(it.subject).split(" / ").map(nice).join(" / "), W - TX - P - (room ? x.measureText(room).width + 16 : 0));
      f(400, 16);
      var notice = [it.startOnly ? A.timeNotice(it) : "", A.roomNotice(it)].filter(Boolean).join(" ");
      var notes = notice ? wrap(notice, W - TX - P) : [];
      return { it: it, room: room, sub: sub, notes: notes, h: 30 + sub.length * 26 + 22 + notes.length * 21 };
    });
    var head = 100, cancel = ag.cancelled.length ? "Отменено: " + ag.cancelled.map(function (z) { return nice(z.subject) + " (" + z.startText + ")"; }).join(", ") : "";
    f(400, 14);
    var cancellations = cancel ? wrap(cancel, W - 2 * P) : [];
    var foot = 48 + cancellations.length * 21, H = head + rows.reduce(function (s, r) { return s + r.h; }, 0) + foot;
    c.width = W * k; c.height = H * k; x.scale(k, k);
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
    var g = x.createLinearGradient(0, 0, W, head); g.addColorStop(0, "#1d47a8"); g.addColorStop(1, "#3b82f6");
    x.fillStyle = g; x.fillRect(0, 0, W, head);
    x.fillStyle = "rgba(255,255,255,.85)"; f(500, 16);
    x.fillText(state.group + (ag.weekday === 7 ? "" : " · " + ag.week + "-я неделя"), P, 36);
    var t = A.humanDate(date); x.fillStyle = "#fff"; f(700, 28); x.fillText(t.charAt(0).toUpperCase() + t.slice(1), P, 74);
    var y = head;
    rows.forEach(function (r, i) {
      var col = SHARE_C[+subjColor(r.it.subject).slice(2)];
      if (i) { x.fillStyle = "#eef0f4"; x.fillRect(0, y, W, 1); }
      x.fillStyle = col; x.fillRect(0, y, 5, r.h);
      x.fillStyle = "#10131a"; f(700, 21); x.fillText(r.it.startText, P, y + 34);
      x.fillStyle = "#6b7280"; f(400, 16); x.fillText(r.it.startOnly ? "начало" : r.it.endText, P, y + 58);
      x.fillStyle = "#10131a"; f(600, 20);
      r.sub.forEach(function (l, j) { x.fillText(l, TX, y + 34 + j * 26); });
      var ly = y + 34 + r.sub.length * 26 - 2;
      var teacher = teacherLabel(r.it);
      x.fillStyle = "#6b7280"; f(400, 16); x.fillText(teacher, TX, ly, W - TX - P - 72);
      if (r.it.changed) {
        var tw = teacher ? Math.min(x.measureText(teacher).width + 10, W - TX - P - 62) : 0;
        x.fillStyle = "#9a5b00"; f(600, 15); x.fillText("замена", TX + tw, ly, W - TX - tw - P);
      }
      if (r.room) { x.fillStyle = col; f(700, 20); x.textAlign = "right"; x.fillText(r.room, W - P, y + 34); x.textAlign = "left"; }
      x.fillStyle = "#8b4700"; f(400, 16);
      r.notes.forEach(function (line, j) { x.fillText(line, TX, ly + 21 * (j + 1)); });
      y += r.h;
    });
    x.fillStyle = "#eef0f4"; x.fillRect(0, y, W, 1);
    x.fillStyle = "#6b7280"; f(400, 14);
    cancellations.forEach(function (line) { x.fillText(line, P, y + 28); y += 21; });
    x.fillText(status + " · raspisanie-utgt.github.io", P, y + 30, W - 2 * P);
    return c;
  }
  $("shareBtn").addEventListener("click", function () {
    var d = state.shareDay;
    if (!d) return;
    var canvas = d.teacher ? teacherView.canvas(d) : shareCanvas(d.ag, d.date, shareStatus(d.ag, d.order));
    var url = canvas.toDataURL("image/png"), bin = atob(url.split(",")[1]), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // имя файла латиницей: с русскими буквами браузер может молча заменить его на «download»
    var lat = String(state.group).replace(/[А-ЯЁ]/g, function (ch) { return "ABVGDEEZZIIKLMNOPRSTUFHCCSSYYYEUA".charAt("АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ".indexOf(ch)) || "X"; });
    var name = "raspisanie-" + (d.teacher ? "teacher" : lat) + "-" + d.date.slice(8) + "." + d.date.slice(5, 7) + ".png";
    var blob = new Blob([bytes], { type: "image/png" }), file = typeof File === "function" ? new File([blob], name, { type: "image/png" }) : null;
    function download() {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    }
    // картинку готовим сразу, без ожиданий: iPhone разрешает «Поделиться» только прямо по нажатию
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(function (e) { if (!e || e.name !== "AbortError") download(); });
    } else download();
  });

  // «Обычное расписание на <день> (без замен)» — в дни с заменами, чтобы сравнить, не открывая PDF
  function drawBase(ag, z, date, schedule) {
    var box = $("base"), mine = z && z.changes && z.changes.length;
    box.hidden = !mine || state.teacher;
    if (box.hidden) return;
    var base = A.forLanguage(A.build(date, schedule, state.data.bells, null), lang());
    var day = A.humanDate(date).split(",")[0];
    var acc = { "понедельник": "понедельник", "вторник": "вторник", "среда": "среду", "четверг": "четверг",
      "пятница": "пятницу", "суббота": "субботу" }[day.toLowerCase()] || day;
    $("baseTitle").textContent = "Обычное расписание на " + acc + " (без замен)";
    $("baseList").innerHTML = base.items.length ? base.items.map(function (it) {
      var kept = ag.items.some(function (x) { return x.start === it.start && x.subject === it.subject && !x.changed; });
      var who = shortTeacher(it.teacher);
      return '<li class="' + (kept ? "" : "gone") + '" tabindex="0" role="button"><span class="t">' + it.startText + "</span>" +
        '<span class="s"><span class="nm">' + esc(nice(it.subject)) + "</span>" + (it.teacher ? "<small>" + esc(shortTeacher(it.teacher)) + "</small>" : "") +
        (kept ? "" : ' <span class="tag">изменено</span>') + "</span>" +
        '<span class="r">' + esc(String(it.room || "").split(" / ").map(roomLabel).join(" / ")) + "</span>" +
        detHTML(it, [nice(it.subject) !== it.subject ? it.subject : "", who].concat(roomPlaces(it.room))) + "</li>";
    }).join("") : '<li class="none">По расписанию пар нет</li>';
  }

  // На телефоне подробности открывает кнопка «Замены» над списком.
  // urgent — данным сейчас нельзя полностью верить (устарели, не прочитаны, неуверенно, перевыложены):
  // Важное предупреждение открываем сразу. Дальше учитываем выбор пользователя.
  function showBanner(cls, html, urgent) {
    var banner = $("banner"), btn = $("infoBtn");
    var open = state.infoOpen === null ? !!urgent : state.infoOpen;
    banner.className = "banner " + cls;
    banner.innerHTML = html;
    banner.hidden = !open;
    btn.hidden = false;
    btn.className = "info-btn " + cls;
    btn.setAttribute("aria-expanded", String(open));
    btn.title = html.replace("</strong>", ". ").replace(/<[^>]+>/g, "");
  }

  // Картинка распоряжения: на сайте — только таблица замен, на всю ширину (на телефоне читается);
  // нажатие открывает полный лист. Рамку таблицы находит scraper.py (images[].table).
  function imagesHTML(z, date) {
    if (!z) return "";
    return z.images.map(function (i) {
      var alt = "Распоряжение о замене занятий на " + esc(A.humanDate(date));
      var src = "data/zameny/" + esc(i.file);
      // на сайте показываем WebP (в 2 раза легче, его делает build_site.py), PNG — запасной и для «открыть целиком»
      var img = function (style) {
        return '<picture><source type="image/webp" srcset="' + src.replace(/\.(png|jpe?g)$/, ".webp") + '"><img loading="lazy" decoding="async" src="' +
          src + '" alt="' + alt + '"' + (style ? ' style="' + style + '"' : "") + "></picture>";
      };
      var t = i.table;
      if (!t) return '<a class="whole" href="' + src + '">' + img("") + "</a>";
      var pad = 6, x0 = Math.max(0, t[0] - pad), y0 = Math.max(0, t[1] - pad),
        w = Math.min(t[4], t[2] + pad) - x0, h = Math.min(t[5], t[3] + pad) - y0;
      var pct = function (v) { return (100 * v / w).toFixed(3) + "%"; };
      return '<a class="crop" href="' + src + '" style="aspect-ratio:' + w + "/" + h + '">' +
        img("width:" + pct(t[4]) + ";margin-left:-" + pct(x0) + ";margin-top:-" + pct(y0)) + "</a>" +
        '<a class="full-link" href="' + src + '" target="_blank" rel="noopener">Открыть распоряжение целиком</a>';
    }).join("");
  }

  // История замен (из архива): все распоряжения по дням, от новых к старым; день раскрывается
  // в таблицу по всем группам, своя группа — первой и выделена
  function openHistory() {
    var mine = state.group, d = $("history");
    typeInto($("historyTitle"), "История замен", true);
    $("historyHint").textContent = "Загрузка…";
    $("historyList").innerHTML = "";
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
    getJSON("data/history/all.json").then(function (h) {
      var first = h.days.length ? h.days[h.days.length - 1].date : null;
      $("historyHint").innerHTML = '<span class="hnote">История ведётся с начала работы сайта' +
        (first ? " — первое сохранённое распоряжение на " + esc(C.dayMonth(first)) : "") +
        ". Более ранних замен здесь нет.</span>" + (h.days.length
          ? h.days.length + " " + C.plural(h.days.length, "распоряжение", "распоряжения", "распоряжений") +
            ". Здесь показаны распоряжения. Дополнительные правки владельца видны в расписании." +
            (mine ? " Группа " + esc(mine) + " выделена." : "")
          : "Архив пока пуст.");
      $("historyList").innerHTML = h.days.map(function (day) {
        var failed = day.quality === "failed";
        var wd = A.isoWeekday(day.date), names = failed ? [] : Object.keys(day.groups);
        var check = day.quality === "check" || names.some(function (g) {
          return g === "?" || day.groups[g].some(function (r) { return r.uncertain; });
        });
        names.sort(function (a, b) { return (b === mine) - (a === mine) || a.localeCompare(b, "ru"); });
        var week = (day.title.match(/[12]\s*-?\s*я\s+неделя/i) || [""])[0];
        var count = day.po_raspisaniyu ? "занятия по расписанию" : names.length + " " + C.plural(names.length, "группа", "группы", "групп") +
          (mine && day.groups[mine] ? " · есть " + mine : "");
        if (failed) count = "Не удалось прочитать";
        else if (check) count = "Нужна проверка";
        else if (day.quality === "reviewed") count += " · сверено вручную";
        var note = failed ? "Распоряжение не удалось прочитать полностью. Список замен не подтверждён." :
          check ? "В распознанном тексте возможны ошибки. Сверьте строки с распоряжением." : "";
        var rows = names.map(function (g) {
          return day.groups[g].map(function (r, k) {
            var ls = r.lessons || [], cancel = r.subject === A.CANCEL;
            var t = ls.length ? A.lessonTime(state.data.bells, wd, ls[0]) : null;
            var when = ls.length ? (ls[0] === 0 ? "кл. час" : ls.length > 1 ? ls[0] + "–" + ls[ls.length - 1] : String(ls[0])) : (r.time || "");
            return '<tr class="' + (g === mine ? "mine" : "") + (k === 0 ? " first" : "") + '"><td class="g">' + (k === 0 ? esc(g === "?" ? "группа?" : g) : "") +
              '</td><td class="u">' + esc(when) + (t ? "<small>" + fromMinutes(t.start) + "</small>" : "") + "</td>" +
              '<td class="s' + (cancel ? " cancel" : "") + '">' + (cancel ? "Отменено" : esc(nice(r.subject))) +
              (r.uncertain ? ' <span class="tag">Проверить</span>' : "") + '</td><td class="r">' + esc(r.room || "") + "</td></tr>";
          }).join("");
        }).join("");
        var imgs = (day.images || []).map(function (f) {
          return '<a href="data/history/img/' + esc(f) + '" target="_blank" rel="noopener">картинка распоряжения</a>';
        }).join(" · ");
        return '<details class="hday"><summary><strong>' + esc(A.humanDate(day.date)) + "</strong>" +
          (week && !failed ? " <small>" + esc(week) + "</small>" : "") + '<span class="cnt">' + esc(count) + "</span></summary>" +
          (note ? '<p class="himg">⚠ ' + esc(note) + "</p>" : "") +
          (note && imgs ? '<p class="himg">' + imgs + "</p>" : "") +
          (rows ? '<table><thead><tr><th>Группа</th><th>Урок</th><th>Дисциплина</th><th>Ауд.</th></tr></thead><tbody>' + rows + "</tbody></table>" : "") +
          (!note && imgs ? '<p class="himg">' + imgs + "</p>" : "") + "</details>";
      }).join("");
    }).catch(function () { $("historyHint").textContent = "Не удалось загрузить историю."; });
  }
  function fromMinutes(m) { return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); }
  $("usefulBody").addEventListener("click", function (e) { if (e.target.closest("#historyBtn")) openHistory(); });

  // ---------- приложение (PWA): установка с учётом браузера, работа без интернета ----------

  var installEvt = null;
  function standalone() {
    return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  }
  // Как установить в этом браузере: { button: true } или { text: "…" }; null — уже установлено
  function installWay() {
    if (standalone()) return null;
    if (installEvt) return { button: true };
    var ua = navigator.userAgent;
    var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    var android = /Android/.test(ua);
    var inApp = /Telegram|VKAndroidApp|VKClient|vkontakte|Instagram|FBAN|FBAV|OKApp/i.test(ua) || (android && /; wv\)/.test(ua));
    // открыто из приложения во встроенной вкладке Chrome (вверху ✕ вместо адресной строки) — она не устанавливает
    if (android && /^android-app:\/\//.test(document.referrer)) return { text: "Сайт открыт из другого приложения " +
      "во встроенной вкладке — отсюда установить нельзя. Нажмите ⋮ (вверху справа) → «Открыть в Chrome» и установите там." };
    if (inApp) return { text: "Сайт открыт внутри другого приложения (Телеграм, ВК…) — отсюда установить нельзя. " +
      "Откройте его в браузере: меню ⋮ или ⋯ → «Открыть в браузере», и установите там." };
    if (ios) {
      if (/CriOS|EdgiOS/.test(ua)) return { text: "Нажмите «Поделиться» (квадрат со стрелкой в адресной строке) → " +
        "«На экран „Домой“» → «Добавить». Нужен iOS 16.4 или новее; если пункта нет — откройте сайт в Safari." };
      if (/FxiOS|YaBrowser|OPiOS/.test(ua)) return { text: "В этом браузере на iPhone установить нельзя. " +
        "Откройте сайт в Safari → «Поделиться» (квадрат со стрелкой) → «На экран „Домой“» → «Добавить»." };
      return { text: "Нажмите «Поделиться» (квадрат со стрелкой внизу экрана) → прокрутите вниз → " +
        "«На экран „Домой“» → «Добавить»." };
    }
    if (android) {
      if (/SamsungBrowser/.test(ua)) return { text: "Меню ☰ (внизу справа) → «Добавить страницу на» → «Главный экран»." };
      if (/YaBrowser/.test(ua)) return { text: "Меню ⋮ → «Добавить ярлык» (или «Установить приложение»)." };
      if (/Firefox/.test(ua)) return { text: "Меню ⋮ → «Установить» (или «Добавить на главный экран»)." };
      if (/OPR|Opera/.test(ua)) return { text: "Меню ⋮ → «Главный экран» (или «Установить приложение»)." };
      return { text: "Меню ⋮ (вверху справа) → «Установить приложение» или «Добавить на главный экран». " +
        "Если вверху ✕ вместо адресной строки и пишет «нельзя установить» — сайт открыт из другого приложения: " +
        "⋮ → «Открыть в Chrome», и установите уже там." };
    }
    if (/Firefox/.test(ua)) return { text: "Firefox на компьютере не устанавливает сайты как приложения — откройте сайт в Chrome, Edge или Яндекс Браузере." };
    if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return { text: "Safari на Mac: меню «Файл» → «Добавить в Dock»." };
    return { text: "Значок установки ⊕ в правой части адресной строки, или меню ⋮ → «Установить приложение»." };
  }
  function installHTML() {
    var w = installWay();
    if (!w) return "";
    return '<div class="install"><strong>Установить как приложение</strong>' +
      '<ul class="plus"><li>В одно касание</li><li>На весь экран</li><li>Без интернета</li>' +
        "<li>Сразу своя группа</li><li>Обновляется само</li></ul>" +
      (w.button ? '<button type="button" id="installBtn">Установить</button>' : "<p>" + esc(w.text) + "</p>") + "</div>";
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    installEvt = e;
    if (state.data) drawUseful(A.moscowNow());
  });
  window.addEventListener("appinstalled", function () {
    installEvt = null;
    if (state.data) drawUseful(A.moscowNow());
  });
  function onInstall(e) {
    if (!e.target.closest("#installBtn") || !installEvt) return;
    installEvt.prompt();
    installEvt.userChoice.then(function () { installEvt = null; drawUseful(A.moscowNow()); });
  }
  $("usefulBody").addEventListener("click", onInstall);
  $("panelBody").addEventListener("click", onInstall);
  // интернет вернулся — сразу подтянуть свежее
  window.addEventListener("online", function () {
    reloadSchedule(false);
  });
  window.addEventListener("offline", redrawIfReady);
  if ("serviceWorker" in navigator) {
    // чуть позже загрузки: на слабом интернете сохранение для офлайна не отнимает скорость у первой страницы
    window.addEventListener("load", function () {
      setTimeout(function () { navigator.serviceWorker.register("sw.js").catch(function () {}); }, 2500);
    });
    // Новая версия сайта: на медленном интернете страница открывается из сохранённой копии (старой), а новая
    // докачивается в фоне. Как только она сохранена и вступила в силу — тихо перезагружаем страницу, чтобы
    // правки дошли сразу, а не при следующем заходе. Первый заход (кеша ещё не было) не трогаем;
    // открытое окно (выбор группы, история) не прерываем — ждём, пока закроют.
    var hadWorker = !!navigator.serviceWorker.controller, reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (!hadWorker) { hadWorker = true; return; }
      // При ручном обновлении переход выполнит сама кнопка один раз.
      if (reloading || ($("forceRefresh") && $("forceRefresh").disabled)) return;
      reloading = true;
      (function go() {
        if (document.querySelector("dialog[open]") || document.documentElement.classList.contains("snake-on")) { setTimeout(go, 1500); return; }
        location.reload();
      })();
    });
  }

  // ---------- режим преподавателя ----------


  // Пары преподавателя на дату по расписаниям всех групп и заменам
  function teacherRoomNotice(it) {
    if (!it.missingRoomGroups) return "";
    var groups = it.missingRoomGroups.length < it.groups.length ? " для " + esc(it.missingRoomGroups.join(", ")) : "";
    return "⚠️ В распоряжении не указано место" + groups + "." +
      (/^\s*мероприятие(?:\s|\(|:|$)/i.test(it.subject) ? "" : " Возможен дистант.");
  }

  function teacherDay(date, name) {
    name = name || state.teacher;
    return Promise.all([allGroups(), zamenaFor(date)]).then(function (r) {
      var expired = (state.data.validTo && date > state.data.validTo) || (state.data.validFrom && date < state.data.validFrom);
      var d = Teachers.day(name, date, expired ? [] : r[0], state.data.bells, state.data.calendar,
        function (g) { return zamenaForGroup(r[1], g); });
      d.teacher = name;
      d.date = date;
      d.changes = [];
      if (r[1] && !r[1].load_failed && !expired) {
        var base = Teachers.day(name, date, r[0], state.data.bells, state.data.calendar, function () {
          return { title: r[1].title, week_doubt: r[1].week_doubt, changes: [] };
        });
        d.changes = TeacherTools.changes(base.entries, d.entries);
        d.removed = d.changes.filter(function (c) { return !c.after; }).map(function (c) { return c.before; });
      }
      d.z = r[1];
      d.week = A.weekNumber(date, r[0][0].schedule, r[1]);
      d.expired = !!expired;
      d.weekday = A.isoWeekday(date);
      d.holiday = (state.data.calendar.holidays || []).filter(function (h) { return h.date === date; })[0] || null;
      return d;
    });
  }

  function teacherHeader() {
    var t = shortTeacher(state.teacher);
    document.title = "Расписание УТЖТ · " + t;
    typeInto($("groupName"), t);
    $("specialty").textContent = "Расписание преподавателя";
    $("specialty").hidden = false;
  }

  function lessonsLabel(ls) {
    return ls.length ? (ls[0] === 0 ? "классный час" : ls.length > 1 ? "уроки " + ls[0] + "–" + ls[ls.length - 1] : "урок " + ls[0]) : "";
  }

  function renderTeacherDay(now) {
    var date = A.addDays(params.get("date") || now.date, state.offset);
    $("dayHeadT").textContent = dayLabel(date, now);
    $("dayHeadM").textContent = "";
    var token = render.token;
    teacherDay(date).then(function (d) {
      if (outdated(token)) return;
      teacherHeader();
      setTitle(A.humanDate(date));
      $("week").textContent = d.weekday === 7 ? "" : d.week + "-я неделя";
      if (date === now.date) A.markNow(d, now.minutes);

      var banner = $("banner"), cls = "info", html, where = isDesk() ? "справа" : "ниже"; // где картинка распоряжения
      // распознано неуверенно (у любой группы: перепутанная группа может оказаться чьей угодно) — сверить с картинкой
      var unsure = teacherOrderUncertain(d.z);
      if (d.z && d.z.load_failed) {
        cls = "warn";
        html = '<strong>Не удалось загрузить замены на этот день</strong>Обычное расписание может быть неполным. ' +
          'Проверьте источник. <button type="button" class="retry-data">Повторить</button>';
      } else if (d.z && !d.z.po_raspisaniyu && (!d.z.ocr_ok || unsure)) {
        cls = "warn";
        html = orderWarning(d.z, where);
      } else if (d.z && !d.z.po_raspisaniyu) {
        var touched = d.removed.length || d.items.some(function (i) { return i.changed; });
        cls = touched ? "warn" : "ok";
        html = "<strong>Замены на этот день учтены</strong>" +
          (d.removed.length ? "Часть пар снята — см. ниже." : touched ? "Пары по замене отмечены." : "Ваших пар замены не коснулись.");
      } else if (d.z) {
        cls = "ok";
        html = "<strong>Замен нет</strong>На сайте техникума: занятия по расписанию.";
      } else if (d.holiday) {
        cls = "ok";
        html = "<strong>Выходной — " + esc(d.holiday.name) + "</strong>Занятий нет.";
      } else if (d.weekday === 7) {
        html = "<strong>Воскресенье</strong>Занятий нет.";
      } else {
        html = "<strong>Замен на этот день пока нет</strong>Обычно их публикуют накануне. Сайт проверяет страницу замен несколько раз в день.";
      }
      var staleNote = staleHTML();
      if (staleNote) { cls = "warn"; html = staleNote + '<span class="also">' + html + "</span>"; }
      if (d.expired && state.data.validFrom && date < state.data.validFrom) {
        cls = "warn";
        html = "<strong>Нет расписания на эту дату</strong>Текущий семестр начинается " + C.dayMonth(state.data.validFrom) + ".";
      } else if (d.expired) {
        cls = "warn";
        html = "<strong>Расписание этого семестра закончилось " + C.dayMonth(state.data.validTo) + "</strong>Нового расписания " +
          "на сайте пока нет — смотрите на сайте техникума.";
      }
      showBanner(cls, html, !!(d.expired || staleNote || unsure || (d.z && (d.z.load_failed || !d.z.ocr_ok))));
      $("base").hidden = true;

      var list = $("list");
      list.removeAttribute("aria-busy");
      list.innerHTML = d.items.length ? d.items.map(function (it, idx) {
        var gapRow = idx ? gapHTML(d.items[idx - 1], it, date, now) + teacherView.walk(d.items, idx) : "";
        var tags = "";
        if (it.state === "now") tags += '<span class="tag state">идёт · ещё ' + C.minutesText(it.end - now.minutes) + "</span>";
        if (it.maybeCancel) tags += '<span class="tag">возможно, отменена — сверьтесь с картинкой</span>';
        else if (it.changed) tags += '<span class="tag">замена</span>';
        if (it.uncertain && !it.maybeCancel) tags += '<span class="tag" title="распознано неуверенно">?</span>';
        tags += teacherView.guess(it);
        var n = lessonsLabel(it.lessons);
        return gapRow + '<article class="lesson tlesson ' + subjColor(it.subject) + " " + (it.state || "") + (it.changed ? " changed" : "") + '" style="--i:' + idx + '">' +
          lessonTimeHTML(it) +
          '<div><div class="subj">' + subjectsHTML(it.subject) + tags + "</div>" +
          '<div class="who"><span class="groups">' + teacherView.links(it.groups, date) + "</span>" +
          (n ? ' · <span class="nw">' + n + "</span>" : "") + "</div></div>" +
          '<div class="room">' + (it.rooms.length ? (it.rooms.every(function (r) { return /-\?$/.test(r); }) ? "" : "ауд. ") + it.rooms.map(roomLabel).map(esc).join(", ") : "") + "</div>" +
          (it.missingRoomGroups ? '<div class="who" style="grid-column:1/-1">' + teacherRoomNotice(it) + "</div>" : "") +
          timeNoticeHTML(it) +
          (it.state === "now" ? timerHTML(it, now) : "") + "</article>";
      }).join("") : '<div class="empty">' + (d.expired ? "Дата вне семестра" : d.holiday ? esc(d.holiday.name) : d.weekday === 7 ? "Выходной" : "Пар нет") + "</div>";

      animIn($("dayView"));
      var c = $("cancelled");
      c.hidden = !d.removed.length;
      c.innerHTML = d.removed.length ? "Снято заменой: " + d.removed.map(function (x) {
        return "<s>" + esc(nice(x.subject)) + "</s> у " + esc(x.group) + " (" + x.startText + "–" + x.endText + ")";
      }).join(", ") : "";
      $("unverified").hidden = true;
      $("lessonHint").hidden = true;
      $("shareBtn").hidden = !!d.expired;
      state.shareDay = d.expired ? null : d;
      teacherView.show([d], now);
      var z = d.z;
      $("images").hidden = !z || !z.images.length;
      $("imageList").innerHTML = imagesHTML(z, date);
      drawStatus();
    }).catch(function () { renderFailure(token); });
  }

  function renderTeacherWeek(now) {
    var base = params.get("date") || now.date, wd = A.isoWeekday(base);
    var monday = A.addDays(base, wd === 7 ? 1 : 1 - wd);
    var dates = [0, 1, 2, 3, 4, 5].map(function (i) { return A.addDays(monday, i); });
    var token = render.token;
    Promise.all(dates.map(function (date) { return teacherDay(date); })).then(function (days) {
      if (outdated(token)) return;
      teacherHeader();
      setTitle("Неделя: " + C.dayMonth(dates[0]) + " — " + C.dayMonth(dates[5]));
      $("week").textContent = days[0].week + "-я неделя";
      var counts = days.map(function (d) { return pairCount(d.items); });
      replaceRows($("weekView"), teacherView.summary(days) +
        days.map(function (d, i) {
          var date = dates[i];
          var body = d.items.length ? d.items.map(function (it) {
            return '<li class="' + (it.changed ? "changed" : "") + '"><span class="t">' + it.startText + "</span>" +
              '<span class="s">' + esc(nice(it.subject)) + ' <span class="g">' + teacherView.links(it.groups, date) + "</span>" +
              (it.missingRoomGroups ? " " + teacherRoomNotice(it) : "") +
              (it.changed ? ' <span class="tag">замена</span>' : "") + teacherView.guess(it) + "</span>" +
              '<span class="r">' + it.rooms.map(roomLabel).map(esc).join(", ") + "</span>" +
              detHTML(it, [nice(it.subject) !== it.subject ? it.subject : "",
                (it.groups.length > 1 ? "Поток: " : "Группа: ") + it.groups.join(", ")].concat(roomPlaces(it.rooms.join(" / ")))) + "</li>";
          }).join("") : '<li class="none">' + (d.expired ? "Дата вне семестра" : d.holiday ? esc(d.holiday.name) : "Пар нет") + "</li>";
          return weekDayHTML(date, i, now, (date === now.date ? ' <span class="tag state">сегодня</span>' : "") +
            (counts[i] ? ' <span class="cnt">' + pairLabel(counts[i]) + "</span>" : ""),
            body, d.items.length, d.z);
        }).join("") + '<p class="hint">Замены учтены на дни, на которые их уже опубликовали.</p>');
      teacherView.show(days, now);
      animIn($("weekView"));
    }).catch(function () { renderFailure(token); });
  }

  function drawStatus() {
    var st = state.data.status;
    $("status").textContent = st.checked_at
      ? "Страница замен проверена: " + st.checked_at.replace("T", " ").slice(0, 16) + " (МСК)" +
        (st.ok === false ? " — последняя проверка завершилась ошибкой" : "")
      : "";
  }

  function setTeacher(name) {
    var first = !state.group && !state.teacher;
    state.teacher = name;
    state.group = null;
    store(WHO_KEY, "teacher");
    store(TEACHER_KEY, name);
    params.delete("group");
    params.set("teacher", name);
    history.replaceState(null, "", "?" + params.toString());
    renderSelection(first);
  }

  // ---------- выбор группы ----------

  function drawPicker() {
    var home = homeGroup(), second = secondGroup(), adding = state.addingFavorite;
    var byCourse = {};
    state.data.groups.forEach(function (g) { (byCourse[g.course] = byCourse[g.course] || []).push(g); });
    $("courses").innerHTML = Object.keys(byCourse).sort().map(function (k, i) {
      return '<section class="course" style="--i:' + i + '"><h3>' + k + " курс</h3><div class=\"grid\">" +
        byCourse[k].map(function (g) {
          var mark = g.group === home ? ", моя группа" : g.group === second ? ", вторая группа" : "";
          return '<button type="button" data-group="' + esc(g.group) + '" aria-current="' +
            (g.group === state.group) + '"' + (mark ? ' aria-label="' + esc(g.group + mark) + '"' : '') +
            (adding && g.group === home ? " disabled" : "") + ">" + esc(g.group) +
            (mark ? ' <span aria-hidden="true">★</span>' : '') + "</button>";
        }).join("") + "</div></section>";
    }).join("");
    var teachers = state.teacherList || [];
    $("teacherList").innerHTML = !state.teacherList ? '<p class="hint small">Загрузка списка…</p>' : teachers.map(function (t, i) {
      var label = shortTeacher(t);
      // по очереди появляются первые строки, остальные (их не видно без прокрутки) — вместе с последней
      return '<button type="button" data-teacher="' + esc(t) + '" aria-current="' + (t === state.teacher) + '" style="--i:' + Math.min(i, 12) + '">' +
        "<strong>" + esc(label) + "</strong>" + "</button>";
    }).join("");
    var who = state.pickWho;
    $("whoSeg").dataset.who = who;
    document.querySelectorAll("#whoSeg button").forEach(function (b) {
      b.setAttribute("aria-selected", String(b.dataset.who === who));
    });
    $("courses").hidden = who !== "group";
    $("teacherList").hidden = who !== "teacher";
    // при переключении «Я студент / Я преподаватель» список мягко появляется
    ["courses", "teacherList"].forEach(function (id) { $(id).classList.toggle("appear", !!drawPicker.animate); });
    drawPicker.animate = false;
    $("pickerTitle").textContent = who === "teacher" ? "Выберите себя" : adding ? "Вторая группа" : "Выберите группу";
    $("favoriteTools").hidden = who !== "group" || !home;
    $("favoriteHint").hidden = who !== "group" || (!!home && !adding);
    $("favoriteHint").textContent = adding ? "Выберите группу для быстрого переключения и сравнения." :
      "Нажмите ☆ рядом с названием группы, чтобы сохранить её на этом устройстве.";
    $("favoriteNote").textContent = home ? "★ " + home + " · основная" : "";
    $("editFavorites").textContent = second ? "Сделать " + second + " основной" : adding ? "Отмена" : "+ Вторая группа";
    $("pickerClose").hidden = !state.group && !state.teacher;
  }

  // Живое обновление: часы — каждую секунду, расписание — при смене минуты, данные — раз в 10 минут;
  // при возврате на вкладку (телефон «замораживает» страницу в фоне) — сразу.
  function startLive() {
    var start = A.moscowNow(), shown = start.time, day = start.date, loaded = Date.now();
    var refreshing = false;
    function refresh() {
      if (document.hidden || refreshing || state.reloading) return;
      refreshing = true;
      loaded = Date.now();
      // Даже при обрыве связи не оставляем вчерашние отмены до следующей минуты.
      load().catch(function () { state.savedHit = true; }).then(function () {
        refreshing = false;
        if (state.group || state.teacher) render();
      });
    }
    // медленный интернет: сначала быстро показали сохранённое — через несколько секунд тихо подтягиваем свежее
    // (сеть за это время успевает догрузить, плашка сменится на «Обновлено в …»)
    setTimeout(function () { if (state.savedHit && navigator.onLine) refresh(); }, 5000);
    // Анонимный счётчик устройств (tools/schetchik.gs, таблица на почте расписания): раз в день «+1»,
    // открыт ли сайт как приложение, вид устройства, семейство ОС и браузера. Ни меток, ни адресов —
    // на устройстве хранится только дата последней отметки (см. privacy.html). Автопроверки (Playwright) не считаются.
    var countVisit = window.VisitStats.dailyCounter({
      day: function () { return A.moscowNow().date; },
      skip: function () { return navigator.webdriver || !navigator.onLine; },
      read: function () { return store("utgt-counted"); },
      write: function (value) { store("utgt-counted", value); },
      send: function () {
        return fetch(COUNTER + "?" + window.VisitStats.query(navigator, screen, window.matchMedia && window.matchMedia.bind(window), standalone()), { mode: "no-cors", cache: "no-store", keepalive: true });
      }
    });
    setTimeout(countVisit, 4000);
    window.addEventListener("online", countVisit);
    // Проверка интернета для значка: каждые 15 с, пока страница на экране, — крошечный запрос одних
    // заголовков мимо офлайн-кеша. Ответил быстро — всё хорошо, медленно — «медленный», не ответил — «нет».
    // Показано сохранённое, а связь появилась — сразу подтягиваем свежие данные.
    var probing = false;
    function setNet(v) { if (state.net !== v) { state.net = v; if (state.data) drawNet(); } }
    function probe() {
      if (probing || document.hidden) return;
      // navigator.onLine can be wrong with VPN or PWA: confirm by contacting our own server.
      probing = true;
      var t0 = Date.now(), ctl = window.AbortController ? new AbortController() : null;
      var stop = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
      fetch("data/health.json?net=" + t0, { method: "HEAD", cache: "no-store", signal: ctl ? ctl.signal : undefined })
        .then(function (r) {
          if (!r.ok) throw new Error(r.status);
          setNet(Date.now() - t0 > 1500 ? "slow" : "full");
          if (state.savedHit && Date.now() - loaded > 15000) refresh();
        })
        .catch(function () { setNet(navigator.onLine ? "check" : "off"); })
        .then(function () { clearTimeout(stop); probing = false; });
    }
    setTimeout(probe, 3000);
    setInterval(probe, 15000);
    document.addEventListener("visibilitychange", probe);
    window.addEventListener("online", probe);
    window.addEventListener("offline", function () { setNet("off"); probe(); });
    function tick() {
      if (document.hidden) return;
      var now = A.moscowNow();
      if (now.time === shown && now.date === day) return;
      shown = now.time;
      if (now.date !== day) {
        day = now.date;
        if (!params.get("date")) state.offset = 0;
      }
      // свежие данные — раз в 10 минут; если показано сохранённое, а интернет есть — пробуем каждую минуту
      if (Date.now() - loaded > (state.savedHit && navigator.onLine ? 50000 : 10 * 60000)) refresh();
      else if (state.group || state.teacher) render();
    }
    setInterval(tick, 1000);
    function wake(event) {
      if (document.hidden) return;
      if (teacherView.watching() && (event.type === "visibilitychange" || event.persisted) && navigator.onLine &&
          Date.now() - loaded > 60000) { refresh(); return; }
      tick();
      teacherView.check();
      if (!refreshing && !state.reloading && (event.type === "visibilitychange" || event.persisted)) refreshSelectedOrder();
    }
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("focus", wake);
  }

  function setGroup(name) {
    var first = !state.group && !state.teacher;
    if (first && !homeGroup()) saveHomeGroup(name);
    state.group = name;
    state.teacher = null;
    store(STORE_KEY, name);
    store(YEAR_KEY, String(studyYearNow()));
    store(WHO_KEY, "group");
    params.delete("teacher");
    params.set("group", name);
    history.replaceState(null, "", "?" + params.toString());
    renderSelection(first);
  }

  // Для списка преподавателей нужны все группы. Грузим по запросу и делим результат с поиском.
  function loadTeacherList() {
    if (!loadTeacherList.p) loadTeacherList.p = allGroups().then(function (gs) { state.teacherList = Teachers.list(gs); },
      function (e) { loadTeacherList.p = null; throw e; }); // без интернета — попробуем снова при следующем нажатии
    return loadTeacherList.p;
  }

  function openPicker() {
    // При первом открытии ссылки на игру список групп может прийти уже во время партии.
    if (document.documentElement.classList.contains("snake-on")) {
      document.addEventListener("snakeclose", openPicker, { once: true });
      return;
    }
    if (!state.data) return;
    state.addingFavorite = false;
    state.pickWho = state.teacher ? "teacher" : "group";
    drawPicker();
    var d = $("picker");
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
    if (state.pickWho === "teacher" && !state.teacherList) showTeacherList();
    // фокус на заголовок, а не на первую группу — иначе 11-П выглядит «уже выбранной»
    var h = $("pickerTitle"); h.tabIndex = -1; h.focus();
  }

  function showTeacherList() {
    $("teacherList").textContent = "Загрузка списка…";
    loadTeacherList().then(function () {
      drawPicker.animate = state.pickWho === "teacher";
      drawPicker();
    }, function () {
      if (state.pickWho !== "teacher") return;
      $("teacherList").innerHTML = '<p class="hint small" role="alert">Не удалось загрузить список преподавателей.</p>' +
        '<button type="button" class="retry-teachers">Повторить</button>';
    });
  }

  $("groupBtn").addEventListener("click", openPicker);
  function homeGroup() {
    var name = state.homeGroup !== undefined ? state.homeGroup : store(HOME_KEY);
    return name && (!state.data || groupInfo(name)) ? name : null;
  }
  function secondGroup() {
    var name = state.secondGroup !== undefined ? state.secondGroup : store(SECOND_KEY);
    return name && name !== homeGroup() && state.data && groupInfo(name) ? name : null;
  }
  function saveHomeGroup(name, second) {
    state.homeGroup = name;
    state.secondGroup = second && second !== name ? second : null;
    store(HOME_KEY, name || "");
    store(SECOND_KEY, state.secondGroup || "");
    store(HOME_YEAR_KEY, String(studyYearNow()));
    if (state.group && state.data) {
      var home = homeGroup();
      roomSurvey.select(state.teacher || (home && home !== state.group) ? null : state.group);
      roomSurvey.update(showingSavedSchedule() ? null : state.schedules[state.group], A.moscowNow().date, state.data);
    }
  }
  function drawMyGroup() {
    var home = homeGroup(), second = secondGroup(), current = state.group;
    var mine = !!current && (home === current || second === current);
    var star = $("myGroupStar"), back = $("myGroupBack");
    star.hidden = !state.group || !!state.teacher;
    star.textContent = mine ? "★" : "☆";
    star.setAttribute("aria-pressed", String(mine));
    var label = mine ? "Убрать " + current + " из избранного" : "Добавить " + (current || "группу") + " в избранное";
    star.setAttribute("aria-label", label);
    star.title = label;
    var bar = $("favoriteGroups");
    bar.hidden = !home || (!second && mine);
    bar.classList.toggle("paired", !!second);
    $("secondGroup").hidden = $("compareGroups").hidden = !second;
    back.setAttribute("aria-label", home ? "Моя группа " + home : "Моя группа");
    back.textContent = home ? (second ? home : "★ Моя группа " + home) : "";
    back.setAttribute("aria-pressed", String(current === home));
    $("secondGroup").textContent = second || "Вторая группа";
    $("secondGroup").setAttribute("aria-pressed", String(current === second));
  }
  $("myGroupStar").addEventListener("click", function () {
    if (state.teacher) return teacherView.pin();
    if (!state.group || state.teacher) return;
    var home = homeGroup(), second = secondGroup();
    if (home === state.group) saveHomeGroup(second);
    else if (second === state.group) saveHomeGroup(home);
    else if (!second) saveHomeGroup(state.group, home);
    else {
      $("replaceTitle").textContent = "Добавить " + state.group + " в избранное";
      $("replaceFirst").textContent = home;
      $("replaceSecond").textContent = second;
      $("replaceFavorite").showModal();
      return;
    }
    drawMyGroup();
  });
  $("replaceFirst").addEventListener("click", function () {
    saveHomeGroup(state.group, secondGroup());
    $("replaceFavorite").close();
    drawMyGroup();
  });
  $("replaceSecond").addEventListener("click", function () {
    saveHomeGroup(homeGroup(), state.group);
    $("replaceFavorite").close();
    drawMyGroup();
  });
  $("editFavorites").addEventListener("click", function () {
    var second = secondGroup();
    if (second) {
      saveHomeGroup(second, homeGroup());
      drawMyGroup();
    } else state.addingFavorite = !state.addingFavorite;
    drawPicker();
  });
  $("myGroupBack").addEventListener("click", function () {
    var home = homeGroup();
    if (home && home !== state.group) setGroup(home);
  });
  $("secondGroup").addEventListener("click", function () {
    var second = secondGroup();
    if (second && second !== state.group) setGroup(second);
  });

  // Две группы на один день. Время начала выравнивает колонки даже при отменах и окнах.
  function compareLesson(it, cancelled) {
    var title = nice(it.subject) + (it.event && it.event.name ? " · " + it.event.name : "");
    var status = cancelled ? (it.moved ? "Перенос" : "Отмена") :
      it.maybeCancel ? "Возможна отмена" : it.manual ? "Исправлено вручную" : it.changed ? "Замена" : "";
    var room = it.roomUnspecified ? A.roomNotice(it) : String(it.room || "").split(" / ").map(roomLabel).join(" / ");
    var current = !cancelled && it.state === "now";
    return '<div class="compare-lesson ' + subjColor(it.subject) + (current ? ' current' : '') + (cancelled ? ' cancelled-item' : '') + '">' +
      '<time>' + (current ? 'Сейчас · ' : '') + esc(it.startText) + '–' + esc(it.endText) + '</time>' +
      (status ? '<em>' + status + '</em>' : '') + '<strong>' + esc(title) + '</strong>' +
      (!cancelled && it.teacher ? '<small>' + esc(teacherLabel(it)) + '</small>' : '') +
      (!cancelled && room ? '<span>' + esc(room) + '</span>' : '') + '</div>';
  }
  function compareHTML(groups, schedules, date, order) {
    var rows = {}, notes = [], now = A.moscowNow();
    var headers = groups.map(function (name, col) {
      if (!schedules[col]) return "Расписание не загрузилось";
      var z = zamenaForGroup(order, name);
      var ag = build(date, schedules[col], z, name);
      if (date === now.date) A.markNow(ag, now.minutes);
      var doubtful = z && !z.load_failed && !z.po_raspisaniyu && (!z.ocr_ok || z.ocr_uncertain || z.retained_previous || z.manual_outdated);
      if (doubtful || (ag.manual_conflicts && ag.manual_conflicts.length)) notes.push(name);
      function put(it, cancelled) {
        var key = it.startText;
        if (!rows[key]) rows[key] = ["", ""];
        rows[key][col] += compareLesson(it, cancelled);
      }
      ag.items.forEach(function (it) { put(it, false); });
      ag.cancelled.forEach(function (it) { put(it, true); });
      if (ag.expired) return "Новое расписание ещё не опубликовано";
      if (!ag.items.length) return ag.off ? ag.off.reason : ag.weekday === 7 ? "Выходной" : "Занятий нет";
      return pairsMeta(ag, date, now);
    });
    var warning = order && order.load_failed ? "Замены не загрузились. Показаны обычные пары." :
      notes.length ? "Сверьте замены с распоряжением для " + notes.join(" и ") + "." :
      staleHTML() || state.savedHit || !navigator.onLine ? "Данные могут быть устаревшими." : "";
    if (!schedules[0] || !schedules[1]) warning = "Часть данных недоступна. " + warning;
    return (warning ? '<p class="compare-warning" role="status">' + esc(warning) + '</p>' : '') +
      '<div class="compare-meta"><span>' + esc(headers[0]) + '</span><span>' + esc(headers[1]) + '</span></div>' +
      Object.keys(rows).sort().map(function (start) {
        return '<div class="compare-row">' + rows[start].map(function (html, i) {
          return '<div role="group" aria-label="' + esc(groups[i]) + '">' + (html || '<span aria-hidden="true">—</span>') + '</div>';
        }).join("") + '</div>';
      }).join("");
  }
  var compareDate, compareToken = 0;
  function drawComparison(date, refresh) {
    var dialog = $("groupCompare"), body = $("compareBody"), token = ++compareToken;
    var groups = [homeGroup(), secondGroup()];
    if (!groups[0] || !groups[1]) { dialog.close(); return; }
    compareDate = date;
    $("compareDate").textContent = A.humanDate(date);
    $("compareFirst").textContent = groups[0];
    $("compareSecond").textContent = groups[1];
    if (!refresh) body.textContent = "Загружаем расписание…";
    body.setAttribute("aria-busy", "true");
    var schedules = groups.map(function (g) { return scheduleFor(g).catch(function () { return null; }); });
    Promise.all([Promise.all(schedules), zamenaFor(date)]).then(function (r) {
      if (token !== compareToken || !dialog.open) return;
      body.innerHTML = compareHTML(groups, r[0], date, r[1]);
      if (!refresh) body.scrollTop = 0;
      body.removeAttribute("aria-busy");
    }).catch(function () {
      if (token !== compareToken) return;
      body.textContent = "Не удалось показать расписания. Попробуйте ещё раз.";
      body.removeAttribute("aria-busy");
    });
  }
  $("compareGroups").addEventListener("click", function () {
    $("groupCompare").showModal();
    drawComparison(A.addDays(params.get("date") || A.moscowNow().date, state.offset === "week" ? 0 : state.offset));
  });
  $("comparePrev").addEventListener("click", function () { drawComparison(A.addDays(compareDate, -1)); });
  $("compareNext").addEventListener("click", function () { drawComparison(A.addDays(compareDate, 1)); });
  $("groupCompare").addEventListener("keydown", function (e) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    drawComparison(A.addDays(compareDate, e.key === "ArrowLeft" ? -1 : 1));
  });
  $("courses").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-group]");
    if (!b || b.disabled) return;
    if (state.addingFavorite) {
      saveHomeGroup(homeGroup(), b.dataset.group);
      state.addingFavorite = false;
    }
    setGroup(b.dataset.group);
    $("picker").close();
  });
  $("teacherList").addEventListener("click", function (e) {
    if (e.target.closest(".retry-teachers")) return showTeacherList();
    var b = e.target.closest("button[data-teacher]");
    if (!b) return;
    setTeacher(b.dataset.teacher);
    $("picker").close();
  });
  document.querySelectorAll("#whoSeg button").forEach(function (b) {
    b.addEventListener("click", function () {
      if (state.pickWho === b.dataset.who) return;
      state.addingFavorite = false;
      state.pickWho = b.dataset.who;
      drawPicker.animate = true;
      drawPicker();
      if (state.pickWho === "teacher" && !state.teacherList) showTeacherList();
    });
  });
  $("picker").addEventListener("cancel", function (e) {
    if (!state.group && !state.teacher) e.preventDefault(); // первый вход: без выбора закрыть нельзя
  });
  // Нажатие на урок — показать/скрыть сведения об уроке
  function toggleLesson(e) {
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    var card = e.target.closest(".lesson");
    if (!card || !card.querySelector(".full")) return; // у преподавателя карточки не раскрываются
    e.preventDefault();
    var key = card.dataset.key;
    state.open[key] = !state.open[key];
    card.classList.toggle("open", state.open[key]);
    card.setAttribute("aria-expanded", String(state.open[key]));
  }
  $("list").addEventListener("click", toggleLesson);
  $("list").addEventListener("keydown", toggleLesson);
  // Распоряжение открывается поверх сайта, с крестиком: раньше картинка открывалась вместо сайта,
  // и в установленном приложении (без кнопки «назад») из неё было не выйти
  $("imageList").addEventListener("click", function (e) {
    var a = e.target.closest("a");
    if (!a || a.classList.contains("full-link")) return;
    e.preventDefault();
    var v = $("viewer");
    var image = $("viewerImg"), preview = a.querySelector("img");
    var error = $("viewerError");
    if (error) error.remove();
    image.hidden = false;
    image.dataset.original = a.getAttribute("href");
    image.dataset.preview = preview ? preview.currentSrc || preview.src : "";
    image.dataset.previewUsed = "";
    image.src = image.dataset.original;
    image.alt = (preview || {}).alt || "Распоряжение о замене";
    if (v.showModal) v.showModal(); else v.setAttribute("open", "");
  });
  $("viewerImg").addEventListener("error", function () {
    var image = this, viewer = $("viewer");
    var preview = image.dataset.preview;
    if (!image.dataset.previewUsed && preview && preview !== image.src) {
      image.dataset.previewUsed = "1";
      image.src = preview;
    } else image.hidden = true;
    var message = $("viewerError");
    if (!message) {
      message = document.createElement("p");
      message.id = "viewerError"; message.className = "viewer-error";
      viewer.querySelector(".viewer-body").appendChild(message);
    }
    message.innerHTML = '<strong>Оригинал временно недоступен.</strong> ' +
      (image.hidden ? "Проверьте интернет." : "Показано сохранённое превью.") +
      ' <button type="button" id="viewerRetry">Повторить</button>';
  });
  $("viewer").addEventListener("click", function (e) {
    if (e.target.id !== "viewerRetry") return;
    var image = $("viewerImg");
    image.hidden = false;
    image.dataset.previewUsed = "";
    $("viewerError").remove();
    image.src = image.dataset.original + (image.dataset.original.includes("?") ? "&" : "?") + "retry=" + Date.now();
  });
  $("viewerClose").addEventListener("click", function () { $("viewer").close(); });
  $("viewer").addEventListener("click", function (e) { if (e.target === this || e.target.classList.contains("viewer-body")) this.close(); });
  $("nextList").addEventListener("click", toggleLesson);
  $("nextList").addEventListener("keydown", toggleLesson);

  function toggleBase(e) {
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    var li = e.target.closest("#baseList li[role=button]");
    if (!li) return;
    e.preventDefault();
    li.classList.toggle("open");
  }
  $("baseList").addEventListener("click", toggleBase);
  $("baseList").addEventListener("keydown", toggleBase);

  // Раскрывающиеся блоки («Обычное расписание», «Новости», «Полезное», дни в истории) — плавно по высоте
  document.addEventListener("click", function (e) {
    var sum = e.target.closest("details > summary");
    if (!sum || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !sum.parentElement.animate) return;
    var d = sum.parentElement;
    e.preventDefault();
    // нажатие посреди анимации: продолжаем с текущей высоты, а направление берём из того,
    // куда блок ехал (при закрытии он до конца анимации остаётся open)
    var from = d.getBoundingClientRect().height, opening = !d.open || !!d._closing, to;
    if (d._anim) { var old = d._anim; d._anim = null; old.cancel(); }
    if (opening) { d.open = true; to = d.offsetHeight; }
    else { d.open = false; to = d.offsetHeight; d.open = true; }
    d._closing = !opening;
    d.style.overflow = "hidden";
    var a = d._anim = d.animate({ height: [from + "px", to + "px"] }, { duration: 600, easing: "cubic-bezier(.33, 1, .68, 1)" });
    // отмена старой анимации приходит позже запуска новой — её не слушаем, иначе она снимет обрезку у новой
    a.onfinish = a.oncancel = function () {
      if (d._anim !== a) return;
      d._anim = null;
      d._closing = false;
      d.style.overflow = "";
      if (!opening) d.open = false;
    };
  });

  function toggleWeekDay(e) {
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    var card = e.target.closest(".wday");
    if (!card || e.target.closest("a")) return;
    var toggle = card.hasAttribute("role") ? card : card.querySelector("h3[role=button]");
    if (!toggle) return;
    e.preventDefault();
    var d = card.dataset.date;
    state.weekOpen[d] = !state.weekOpen[d];
    card.classList.toggle("open", state.weekOpen[d]);
    toggle.setAttribute("aria-expanded", String(state.weekOpen[d]));
  }
  $("weekView").addEventListener("click", toggleWeekDay);
  $("weekView").addEventListener("keydown", toggleWeekDay);

  // Тема: как в телефоне -> светлая -> тёмная -> как в телефоне…
  var THEMES = [
    { id: "auto", name: "Как в телефоне", icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>' },
    { id: "light", name: "Светлая", icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' },
    { id: "dark", name: "Тёмная", icon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>' }
  ];
  function themeNow() { var t = store("utgt-theme"); return t === "light" || t === "dark" ? t : "auto"; }
  function drawTheme(flash) {
    var t = THEMES.filter(function (x) { return x.id === themeNow(); })[0], b = $("themeBtn");
    b.querySelector(".ico").innerHTML = t.icon;
    b.querySelector(".lbl").textContent = t.name;
    b.title = "Тема: " + t.name;
    if (flash) {
      b.classList.add("show");
      clearTimeout(drawTheme.timer);
      drawTheme.timer = setTimeout(function () { b.classList.remove("show"); }, 1600);
    }
  }
  $("themeBtn").addEventListener("click", function () {
    var i = THEMES.map(function (x) { return x.id; }).indexOf(themeNow()), next = THEMES[(i + 1) % THEMES.length].id;
    var root = document.documentElement;
    root.classList.add("theme-anim");
    if (next === "auto") { delete root.dataset.theme; try { localStorage.removeItem("utgt-theme"); } catch (e) {} }
    else { root.dataset.theme = next; store("utgt-theme", next); }
    drawTheme(true);
    setTimeout(function () { root.classList.remove("theme-anim"); }, 600);
  });
  drawTheme(false);

  ["banner", "list", "weekView"].forEach(function (id) {
    $(id).addEventListener("click", function (e) {
      if (e.target.closest(".retry-data")) reloadSchedule(true);
    });
  });
  $("infoBtn").addEventListener("click", function () {
    state.infoOpen = $("banner").hidden;
    $("banner").hidden = !state.infoOpen;
    this.setAttribute("aria-expanded", String(state.infoOpen));
  });

  $("langToggle").addEventListener("change", function (e) {
    store(LANG_KEY, e.target.checked ? "немецкий" : "английский");
    render(true);
  });

  // Пасхалка — змейка: W A S D подряд на клавиатуре или 5 быстрых нажатий на плашку «Неофициальный сайт».
  // По прямой ссылке ?game=snake ждём первого хода. Обычный вход в расписание не загружает игру.
  function openSnake(ready) {
    if (window.Snake) { window.Snake.open(ready); return; }
    if ($("snakeScript")) return;
    var sc = document.createElement("script");
    var early = navigator.serviceWorker && !navigator.serviceWorker.controller;
    sc.id = "snakeScript";
    sc.src = "snake.js?v=" + SNAKE_V;
    // При первом заходе по ссылке игра успевает загрузиться до установки офлайн-кэша.
    // После активации передаём уже загруженный файл из кэша браузера в кэш сайта.
    function saveGame() { fetch(sc.src, { cache: "force-cache" }).catch(function () {}); }
    sc.onload = function () {
      window.Snake.open(ready);
      if (!early) return;
      if (navigator.serviceWorker.controller) saveGame();
      else navigator.serviceWorker.addEventListener("controllerchange", saveGame, { once: true });
    };
    sc.onerror = function () { sc.remove(); };
    document.head.appendChild(sc);
  }
  (function () {
    if (params.get("game") === "snake") {
      document.addEventListener("snakeclose", function () {
        params.delete("game");
        var q = params.toString();
        history.replaceState(history.state, "", location.pathname + (q ? "?" + q : "") + location.hash);
      }, { once: true });
      openSnake(true);
    }
    var typed = "";
    document.addEventListener("keydown", function (e) {
      if (e.target.closest && e.target.closest("input, textarea") || e.ctrlKey || e.metaKey || e.altKey) return;
      // по коду клавиши — сработает и в русской раскладке (Ц Ф Ы В)
      var k = { KeyW: "w", KeyA: "a", KeyS: "s", KeyD: "d" }[e.code];
      typed = (typed + (k || "-")).slice(-4);
      if (typed === "wasd" && !document.documentElement.classList.contains("snake-on")) { typed = ""; openSnake(); }
    });
    var taps = [];
    document.querySelector(".disclaimer").addEventListener("click", function (e) {
      if (e.target.closest("a")) return;
      var t = Date.now();
      taps = taps.filter(function (x) { return t - x < 2500; }).concat(t);
      if (taps.length >= 5) { taps = []; openSnake(); }
    });
  })();

  // Свайп по расписанию: влево — следующий день полосы (в конце «Неделя»), вправо — предыдущий
  (function () {
    var x0 = null, y0 = 0, t0 = 0;
    var area = document.querySelector("main");
    area.addEventListener("touchstart", function (e) {
      x0 = null;
      if (e.touches.length !== 1 || e.target.closest(".tabs, .switch, input, dialog, .crop")) return;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    }, { passive: true });
    area.addEventListener("touchend", function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) < 60 || Math.abs(dx) < 1.8 * Math.abs(dy) || Date.now() - t0 > 800) return;
      var TABS = Array.prototype.map.call(document.querySelectorAll(".tabs .strip"), function (b) { return b.dataset.day === "week" ? "week" : +b.dataset.day; });
      if (!TABS.length) TABS = [0, 1, "week"];
      var i = TABS.indexOf(state.offset), j = i + (dx < 0 ? 1 : -1);
      if (i < 0 || j < 0 || j >= TABS.length) return;
      state.offset = TABS[j];
      render(dx < 0 ? "next" : "prev");
      refreshSelectedOrder();
    }, { passive: true });
  })();

  document.querySelector(".tabs").addEventListener("keydown", function (e) {
    if (!state.group && !state.teacher) return;
    if (["ArrowLeft", "ArrowRight", "Home", "End"].indexOf(e.key) < 0) return;
    var tabs = Array.prototype.slice.call(this.querySelectorAll('button[role="tab"]'));
    var i = tabs.indexOf(document.activeElement);
    if (i < 0 || !tabs.length) return;
    e.preventDefault();
    var next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 :
      (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    var day = tabs[next].dataset.day;
    state.offset = day === "week" ? "week" : +day;
    render(true);
    refreshSelectedOrder();
    var updated = Array.prototype.slice.call(this.querySelectorAll('button[role="tab"]')).filter(function (b) { return b.dataset.day === day; })[0];
    if (updated) { updated.focus(); updated.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  });

  document.querySelector(".tabs").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-day]");
    if (!b || (!state.group && !state.teacher)) return;
    state.offset = b.dataset.day === "week" ? "week" : +b.dataset.day;
    render(true);
    refreshSelectedOrder();
    // переключились снизу длинной страницы — вернуть наверх, к заголовку с датой
    window.scrollTo(0, 0);
  });
  // Пока грузится расписание, первый показ ещё выбирает дату с учётом замен.
  // Техническая перерисовка не должна отменять этот выбор, как нажатие на день.
  function redrawIfReady() {
    if (state.initialized && (state.group || state.teacher)) render();
  }
  window.addEventListener("utgt-desk", redrawIfReady);

  // Сайт открыт во встроенном браузере ВК / Телеграма / Инстаграма — плашка «Открыть в Хроме» (Андроид)
  // или подсказка «Открыть в Safari» (Айфон: перебросить в другой браузер оттуда нельзя). Закрыли — не показываем неделю.
  (function inApp() {
    var ua = navigator.userAgent || "", INAPP_KEY = "utgt-inapp-hide";
    if (!/VKAndroidApp|com\.vkontakte|VKClient|vkclient|Telegram|Instagram|FBAN|FBAV/i.test(ua)) return;
    if (Date.now() - (+store(INAPP_KEY) || 0) < 7 * 864e5) return;
    var name = /Telegram/i.test(ua) ? "Телеграма" : /Instagram/i.test(ua) ? "Инстаграма" : /FBAN|FBAV/i.test(ua) ? "Фейсбука" : "ВКонтакте";
    var url = location.href;
    var action = /Android/i.test(ua)
      ? '<a class="inapp-go" href="intent://' + esc(url.replace(/^https?:\/\//, "")) + "#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=" +
        encodeURIComponent(url) + ';end">Открыть в Хроме</a>'
      : "<small>Нажмите «…» или значок «поделиться» вверху и выберите «Открыть в Safari».</small>";
    document.body.insertAdjacentHTML("afterbegin", '<div class="inapp" id="inapp" role="note"><div class="inapp-in"><p><strong>Вы во встроенном браузере ' + name +
      "</strong>В обычном браузере сайт работает быстрее, и его можно установить как приложение.</p>" + action +
      '<button type="button" class="inapp-x" aria-label="Закрыть">✕</button></div></div>');
    document.querySelector("#inapp .inapp-x").addEventListener("click", function () {
      store(INAPP_KEY, String(Date.now()));
      $("inapp").remove();
    });
  })();

  // Новый учебный год: запомненная группа переходит на следующий курс («11-А» -> «21-А»), после 4 курса —
  // выбор группы заново. Год, когда группу выбрали, — рядом с ней (у кого его ещё нет — этот год).
  // Учебный год — по дате (с 20 августа новый) или по расписанию на сайте, если оно уже на новый год (бывает с ~11 августа)
  function studyYearNow() {
    var y = A.studyYear(A.moscowNow().date), d = state.data && +String(state.data.year || "").slice(0, 4);
    return d > y ? d : y;
  }
  function promoteStored() {
    var g = store(STORE_KEY), y = studyYearNow(), was = +store(YEAR_KEY) || y;
    if (g && was < y) {
      var up = A.promote(g, y - was);
      state.promoted = { from: g, to: up };  // ссылка ?group=<старая группа> (закладка, вкладка) — тоже на новую
      if (up) store(STORE_KEY, up);
      else { try { localStorage.removeItem(STORE_KEY); } catch (e) {} }
    }
    if (g) store(YEAR_KEY, String(Math.max(was, y)));
    // Основная группа хранится независимо от последней открытой и тоже переходит на курс выше.
    if (store(HOME_KEY) === null && g) {
      store(HOME_KEY, store(STORE_KEY) || "");
      store(HOME_YEAR_KEY, String(Math.max(was, y)));
    }
    var home = store(HOME_KEY), second = store(SECOND_KEY), homeYear = +store(HOME_YEAR_KEY) || y;
    if (home || second) {
      var selected = [home, second].map(function (name) {
        return homeYear < y ? A.promote(name, y - homeYear) : name;
      }).filter(function (name, i, all) {
        return name && all.indexOf(name) === i && (!state.data || groupInfo(name));
      });
      store(HOME_KEY, selected[0] || "");
      store(SECOND_KEY, selected[1] || "");
      store(HOME_YEAR_KEY, String(Math.max(homeYear, y)));
    }
  }
  promoteStored();

  // Сразу, ещё до загрузки данных: полоса дней, запомненная группа и сегодняшняя дата —
  // а не пустые «Группа / Расписание» (данные на слабом интернете идут несколько секунд)
  (function () {
    var now = A.moscowNow(), who = params.get("group") || params.get("teacher") ||
      (store(WHO_KEY) === "teacher" ? store(TEACHER_KEY) : homeGroup() || store(STORE_KEY));
    setClock(now.time);
    drawStrip(now);
    document.querySelectorAll(".tabs button").forEach(function (b) {
      var active = b.dataset.day === "0";
      b.setAttribute("aria-selected", String(active)); b.tabIndex = active ? 0 : -1;
    });
    scrollStrip();
    if (who) { $("groupName").textContent = who; $("groupName").dataset.typed = who; }
    setTitle(A.humanDate(params.get("date") || now.date));
  })();

  // Первый выбор из списка, сохранённая группа и прямая ссылка открывают один день.
  // При смене группы на уже открытом расписании сохраняем выбранную вкладку.
  function renderSelection(first) {
    if (!first) return render(true);
    var token = render.token;
    showFirstDay(token).catch(function () { renderFailure(token); });
  }

  function showFirstDay(token) {
    if (params.get("date")) { render(true); return Promise.resolve(); }
    var now = A.moscowNow(), group = state.group;
    // При сбое оставляем флаг, чтобы «Повторить» тоже выбрало учебный день.
    state.needsFirstDay = true;
    var day = state.teacher ? teacherDay(now.date) :
      Promise.all([scheduleFor(group), zamenaFor(now.date)]).then(function (r) {
        return build(now.date, r[0], zamenaForGroup(r[1], group));
      });
    return day.then(function (today) {
      if (outdated(token)) return;
      var last = today.items[today.items.length - 1];
      if (today.weekday === 7 || !last || (!last.startOnly && now.minutes >= last.end)) state.offset = nextOffset(now);
      render(true);
    });
  }

  function initialize(token) {
    return load().then(function () {
      if (outdated(token)) return;
      // преподаватель: ?teacher=… или запомненный выбор (если в ссылке нет группы)
      var wantedT = params.get("teacher") || (!params.get("group") && store(WHO_KEY) === "teacher" ? store(TEACHER_KEY) : null);
      if (wantedT) {
        return allGroups().then(function (gs) {
          if (outdated(token)) return;
          state.teacherList = Teachers.list(gs);
          if (state.teacherList.indexOf(wantedT) < 0) return openPicker();
          state.teacher = wantedT;
          store(WHO_KEY, "teacher");
          store(TEACHER_KEY, wantedT);
          return showFirstDay(token);
        });
      }
      promoteStored();  // расписание на сайте уже на новый учебный год — группа тоже
      var wanted = params.get("group") || homeGroup() || store(STORE_KEY);
      if (state.promoted && wanted === state.promoted.from) {
        wanted = state.promoted.to;
        if (wanted) params.set("group", wanted); else params.delete("group");
        history.replaceState(null, "", "?" + params.toString());
      }
      if (wanted && groupInfo(wanted)) {
        state.group = wanted;
        store(STORE_KEY, wanted);
        store(YEAR_KEY, String(studyYearNow()));
        return showFirstDay(token);
      }
      openPicker();
    }).then(function () {
      state.initialized = true;
      startLive();
    });
  }

  // Повторяем первоначальный выбор, если данные не загрузились до первого показа.
  function reloadSchedule(animate) {
    if (state.reloading) return;
    var token = render.token;
    state.reloading = true;
    var pending = state.initialized ? load().then(function () {
      if (state.needsFirstDay) return showFirstDay(token);
      if (state.group || state.teacher) render(animate);
    }) : initialize(token);
    pending.then(function () { state.reloading = false; }, function () {
      state.reloading = false;
      renderFailure(token);
    });
  }

  reloadSchedule(true);
})();
