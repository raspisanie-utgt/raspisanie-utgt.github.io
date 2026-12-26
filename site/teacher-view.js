// Команды преподавателя. Общий календарь, выбор группы и источники данных остаются в app.js.
(function (root) {
  "use strict";
  var A = root.Agenda, C = root.Calendar, T = root.TeacherTools;
  function $(id) { return document.getElementById(id); }
  var icons = {
    changes: "M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4",
    rooms: "M3 21h18M6 21V4l12-2v19M14 12h.2",
    curator: "M3 5h18v14H3zM12 5v14M6 9h3M15 9h3M6 13h3M15 13h3",
    more: "M5 12h.4m6.4 0h.4m6.4 0h.4",
    load: "M4 19V9m8 10V4m8 15v-7",
    print: "M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1",
    notify: "M5 16v-6a7 7 0 0 1 14 0v6l2 2H3zm5 5h4",
    pin: "m12 2 3 6.5 7 .9-5.2 5 1.4 7L12 18l-6.2 3.4 1.4-7-5.2-5 7-.9z",
    share: "M12 15V3m-5 5 5-5 5 5M4 13v8h16v-8",
    back: "M20 12H4m6-6-6 6 6 6"
  };
  function icon(id) {
    return '<svg class="tt-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
      (id === "more" ? 3.5 : 1.8) + '" stroke-linecap="round" stroke-linejoin="round"><path d="' + icons[id] + '"/></svg>';
  }
  function button(action, label, glyph, attr) {
    return '<button type="button" data-tt="' + action + '" ' + (attr || "") + '>' + (glyph ? icon(glyph) : "") + label + "</button>";
  }
  function guess(it) {
    return it.guessed ? '<span class="tt-guess" title="В распоряжении фамилии нет. Преподаватель определён по обычному расписанию группы.">Предположительно</span>' : "";
  }
  function status(x) {
    return [x.guessed ? "Фамилия из обычного расписания" : "", x.maybeCancel ? "Возможна отмена" :
      x.uncertain || x.overlapTime ? "Сверить с распоряжением" : x.changed ? "Замена" : ""].filter(Boolean).join(" · ");
  }
  function range(date) {
    var wd = A.isoWeekday(date), mon = A.addDays(date, wd === 7 ? 1 : 1 - wd);
    return [0, 1, 2, 3, 4, 5].map(function (i) { return A.addDays(mon, i); });
  }
  function title(date) { var s = A.humanDate(date); return s.charAt(0).toUpperCase() + s.slice(1); }
  function totalText(n) { return n + " " + C.plural(n, "пара", "пары", "пар"); }
  function gapText(n) { return n + " " + C.plural(n, "окно", "окна", "окон"); }

  function create(api) {
    var s = api.state, esc = api.esc, store = api.store, short = api.short, nice = api.nice;
    var PIN = "utgt-pinned-teacher", WATCH = "utgt-teacher-watch", CURATOR = "utgt-curator-";
    var bar = $("teacherBar"), dialog = $("teacherDialog"), controls = $("teacherControls"), panel = $("teacherPanel");
    var shown = [], lastTeacher = "", returnWeek = "", current = "", date = "", mode = "", ticket = 0, message = "";
    var pinName = store(PIN) || "", checkToken = 0, checkedData = null, checkedKey = "", checkedDate = "";
    var selection = { pair: "", building: "", group: "" };
    function readWatch() {
      try {
        var w = JSON.parse(store(WATCH) || "null");
        return w && pinName && w.teacher === pinName && w.seen && Array.isArray(w.unread) ? w : null;
      } catch (_) { return null; }
    }
    function watching() { return !!readWatch(); }
    function storeWatch(w) { store(WATCH, JSON.stringify(w)); }
    function offline() { return s.savedHit || !navigator.onLine; }
    function stale() { return !!(offline() || api.stale() || s.indexFailed); }
    function caution(d) {
      if (d.expired) return "Дата вне текущего семестра.";
      var saved = offline() ? "Сохранённая копия. " : "";
      if (d.z && d.z.load_failed) return saved + "Замены не загрузились. Данные могут быть неполными.";
      if (d.conflicts || T.uncertainOrder(d.z)) return saved + "Сверьте занятия с распоряжением. Часть данных требует проверки.";
      if (saved) return saved + "Данные могут быть устаревшими.";
      if (api.stale()) return "Данные давно не обновлялись. Сверьте замены с техникумом.";
      return "";
    }
    function warning(d) { var text = caution(d); return text ? '<p class="tt-warning">' + esc(text) + "</p>" : ""; }
    function roomText(it) {
      var text = (it.rooms || [it.room]).filter(Boolean).map(api.room).join(", ");
      var missing = it.missingRoomGroups;
      if (it.roomUnspecified || missing) {
        return (text ? text + " · " + missing.join(", ") + " — " : "") + "кабинет не указан, возможен дистант";
      }
      return text && text !== "?" ? text : "кабинет уточняется";
    }
    function links(groups, day) {
      return groups.map(function (g) {
        return '<a class="tt-group" href="?group=' + encodeURIComponent(g) + '&amp;date=' + day + '" data-group="' + esc(g) +
          '" aria-label="Расписание ' + esc(g) + ' на ' + esc(C.dayMonth(day)) + '">' + esc(g) + "</a>";
      }).join(", ");
    }
    function walk(items, i) {
      var prev = items[i - 1], next = items[i];
      if (!prev || !next || (items[i - 2] && items[i - 2].end > prev.start) ||
          (items[i + 1] && items[i + 1].start < next.end)) return "";
      var change = T.walk(prev, next, s.data.rooms);
      if (!change) return "";
      return '<div class="tt-walk' + (change.minutes <= 15 ? " tt-urgent" : "") + '">' +
        'Корпус ' + esc(change.from) + ' → корпус ' + esc(change.to) + ' · ' +
        (change.minutes ? change.minutes + ' мин на переход' : 'без перерыва') + '</div>';
    }
    function nextCard(d, now) {
      var el = $("nextUp"), next = d.items.find(function (x) { return x.state === "next"; });
      el.hidden = !next || d.date !== now.date || d.expired || d.items.some(function (x) { return x.state === "now"; });
      if (el.hidden) return;
      var group = d.items.filter(function (x) { return x.start === next.start; });
      el.innerHTML = "<small>" + (group.length > 1 ? "Совпадение по времени" : "Следующая пара") + " через " +
        esc(C.minutesText(next.start - now.minutes)) + "</small>" + group.map(function (x) {
          return "<b>" + esc(nice(x.subject)) + "</b><span>" + esc(T.time(x)) + " · " + links(x.groups, d.date) +
            '<span class="rm">' + esc(roomText(x)) + "</span></span>" +
            (status(x) ? "<strong>" + esc(status(x)) + "</strong>" : "");
        }).join("") + (caution(d) && !next.guessed ? "<strong>Предварительно · сверьте расписание</strong>" : "");
    }

    function begin() {
      var teacher = s.teacher;
      document.documentElement.classList.toggle("tt-teacher", !!teacher);
      if (teacher) {
        var star = $("myGroupStar"), mine = pinName === teacher;
        star.hidden = false;
        star.textContent = mine ? "★" : "☆";
        star.setAttribute("aria-pressed", String(mine));
        star.title = (mine ? "Открепить расписание " : "Закрепить как моё расписание · ") + short(teacher);
        star.setAttribute("aria-label", star.title);
      }
      if (!shown.length || shown[0].teacher !== teacher) { bar.hidden = true; shown = []; }
    }
    function drawBar() {
      var t = s.teacher, viewer = shown.length && t && shown[0].teacher === t;
      var go = pinName && t !== pinName ? pinName : !t ? lastTeacher : "", w = readWatch();
      var html = go ? button("back", (go === pinName ? "Моё расписание" : "К преподавателю") + " · " + esc(short(go)), "back") : "";
      if (w && w.unread.length) html += button("unread", "Изменения · " + esc(short(pinName)) + " · " +
        w.unread.map(function (v) { return esc(C.dayMonth(v)); }).join(", "), "notify", 'class="tt-unread"');
      if (viewer) {
        var n = shown.reduce(function (a, d) { return a + d.changes.length; }, 0);
        html += '<div class="tt-actions">' +
          button("changes", "Изменения" + (n ? '<span class="tt-count">' + n + "</span>" : ""), "changes", 'aria-haspopup="dialog"') +
          button("rooms", "Кабинеты", "rooms", 'aria-haspopup="dialog"') +
          button("curator", "Куратор", "curator", 'aria-haspopup="dialog"') +
          button("more", "Ещё", "more", 'aria-haspopup="dialog" aria-label="Ещё инструменты преподавателя"') + "</div>";
      }
      if (message) html += '<div role="status" class="tt-note">' + esc(message) + "</div>";
      if (bar.dataset.content !== html) { bar.innerHTML = html; bar.dataset.content = html; }
      bar.hidden = !html;
      if (s.offset === "week") {
        if (bar.parentNode !== $("weekView")) $("weekView").prepend(bar);
      } else if (bar.parentNode !== $("dayView")) $("dayHead").after(bar);
    }
    function show(days, now) {
      shown = days || [];
      if (shown.length === 1) nextCard(shown[0], now);
      drawBar();
      if (watching()) check();
    }
    function pin() {
      if (!s.teacher) return;
      var next = pinName === s.teacher ? "" : s.teacher;
      store(PIN, next);
      if (store(PIN) !== next) { message = "Браузер не разрешил сохранить выбор."; drawBar(); return; }
      var hadWatch = watching();
      pinName = next; checkToken++; checkedData = null;
      if (hadWatch) store(WATCH, "");
      message = (next ? "Расписание закреплено на этом устройстве." : "Расписание откреплено.") +
        (hadWatch ? " Уведомления отключены." : "");
      begin(); drawBar();
      clearTimeout(pin.timer);
      pin.timer = setTimeout(function () { message = ""; drawBar(); }, 4200);
    }
    function summary(days) {
      var load = T.workload(days);
      return '<p class="total tt-summary">' + totalText(load.pairs) + " · " + load.hours + " акад. ч · " + gapText(load.gaps) +
        (load.possible ? " · ещё " + load.possible + " ч под вопросом" : "") + ' ' + button("load", "Подробнее") + "</p>" +
        (days.some(caution) ? '<p class="tt-warning">Неделя показана предварительно. Проверьте данные по дням.</p>' : "");
    }
    function menu() {
      var w = readWatch(), mine = pinName === current;
      var label = mine ? "Открепить моё расписание" : "Закрепить как моё расписание";
      panel.innerHTML = '<p class="tt-sub">' + esc(short(current)) + '</p><div class="tt-menu">' +
        button("load", "Нагрузка за неделю", "load") +
        button("print", "Печать недели · А4", "print") +
        (s.shareDay && s.shareDay.teacher === current ? button("share", "Поделиться днём · PNG", "share") : "") +
        button("pin", label, "pin") +
        button("notify", "Мои уведомления" + (mine && w ? " · вкл." : ""), "notify") +
        '</div><p class="tt-sub">Звезда рядом с фамилией сохраняет быстрый переход к вашему расписанию на этом устройстве.</p>';
    }

    function nav(week) {
      var dates = week ? range(date) : [date];
      var prev = week ? "Предыдущая неделя" : "Предыдущий день", next = week ? "Следующая неделя" : "Следующий день";
      return '<div class="compare-nav">' + button("prev", "‹", "", 'aria-label="' + prev + '"') +
        '<strong aria-live="polite">' + esc(week ? C.dayMonth(dates[0]) + " — " + C.dayMonth(dates[5]) : title(date)) +
        "</strong>" + button("next", "›", "", 'aria-label="' + next + '"') + "</div>";
    }
    function option(id, label, selected) {
      return '<option value="' + esc(id) + '"' + (id === selected ? ' selected' : '') + '>' + esc(label) + '</option>';
    }
    function changeCard(c, day) {
      var a = c.before, b = c.after, uncertain = b && T.tentative(b);
      function line(item) {
        return esc(T.time(item) + " · " + roomText(item));
      }
      return '<article class="tt-change"><div>' + links([c.group], day) + '<span>' + esc(c.kind) + '</span></div><b>' +
        esc(nice(c.subject)) + "</b>" + (a ? '<div class="tt-was">Было · ' + line(a) + "</div>" : "") +
        (b ? '<div>' + (uncertain ? "Возможно" : "Стало") + " · " + line(b) + "</div>" : "") +
        (uncertain ? '<small>' + esc(status(b)) + '</small>' : '') + '</article>';
    }
    function changesHTML(days) {
      var html = '<p class="tt-sub">' + esc(short(current)) + ' · сравнение с обычным расписанием</p>';
      return html + days.map(function (d) {
        var no = d.expired ? "" : caution(d) ? "Подтверждённых данных об изменениях нет." :
          !d.z && d.weekday !== 7 && !d.holiday ? "Распоряжение пока не опубликовано." : "Ваших пар изменения не коснулись.";
        return '<section class="tt-day">' + (days.length > 1 || mode === "unread" ? '<h3>' + esc(title(d.date)) + '</h3>' : '') + warning(d) +
          (d.changes.length ? d.changes.map(function (c) { return changeCard(c, d.date); }).join("") :
            '<p class="tt-sub">' + esc(no) + '</p>') + '</section>';
      }).join("");
    }

    function roomControls() {
      var slots = T.slots(s.data.bells, date), now = A.moscowNow();
      if (!selection.pair) {
        var first = slots.find(function (p) { return now.date !== date || p.end > now.minutes; });
        selection.pair = (first || slots[0]).id;
      }
      var buildings = s.data.rooms.buildings || {};
      return '<div class="tt-selects"><select id="ttPair" aria-label="Пара">' +
        slots.map(function (p) { return option(p.id, p.label, selection.pair); }).join("") +
        '</select><select id="ttBuilding" aria-label="Корпус">' + option("", "Оба корпуса", selection.building) +
        Object.keys(buildings).map(function (b) { return option(b, buildings[b].name, selection.building); }).join("") + '</select></div>';
    }
    function roomsHTML(d, groups) {
      if (d.expired || d.weekday === 7 || d.holiday) return warning(d) || '<p class="tt-sub">Выходной. Доступность кабинетов неизвестна.</p>';
      if (!s.data.rooms.rooms || s.indexFailed || T.invalidOrder(d.z) || d.conflicts || !s.data.calendar.holidays)
        return '<p class="tt-warning">Недостаточно данных. Проверьте расписание и распоряжение перед выбором кабинета.</p>';
      var slot = T.slots(s.data.bells, date).find(function (p) { return p.id === selection.pair; });
      var agendas = [];
      groups.forEach(function (g) {
        var off = C.dayOff(date, s.data.calendar, g.group), z = A.zamenaForGroup(d.z, g.group);
        agendas.push(A.groupDay(date, g.schedule, s.data.bells, z, off, s.data.validTo));
        if (z && z.ocr_uncertain) agendas.push(A.groupDay(date, g.schedule, s.data.bells, null, off, s.data.validTo));
      });
      if (agendas.every(function (ag) { return ag.off && !ag.items.length; }))
        return '<p class="tt-sub">Нет занятий. Доступность корпусов уточните в учебной части.</p>';
      var result = T.available(s.data.rooms, groups, agendas, slot, selection.building);
      var text = warning(d) + (!d.z ? '<p class="tt-sub">На этот день распоряжения ещё нет.</p>' : '');
      if (result.missing) text += '<p class="tt-warning">Не для всех занятий известны место или время.' +
        (result.unknown.length ? " Корпус " + esc(result.unknown.join(", ")) + " исключён." : "") + " Уточните на месте.</p>";
      return text + '<p class="tt-sub">Свободны по расписанию на всю пару · ' + result.free.length +
        '. Бронирования и мероприятия вне расписания не учтены.</p>' +
        (result.free.length ? '<div class="tt-rooms">' + result.free.map(function (n) {
          return '<div><b>' + esc(n) + "</b><small>" + esc(s.data.rooms.rooms[n]) + "</small></div>";
        }).join("") + "</div>" : '<p class="tt-sub">Нет подходящих кабинетов с известным расписанием.</p>');
    }
    function curatorControls() {
      var curators = (s.data.info || {}).curators || {};
      function norm(x) { return short(x).toLowerCase().replace(/ё/g, "е").replace(/[.\s]/g, ""); }
      if (!selection.group) {
        var own = Object.keys(curators).find(function (g) { return norm(curators[g]) === norm(current); });
        selection.group = [store(CURATOR + current), own].find(function (name) {
          return name && s.data.groups.some(function (g) { return g.group === name; });
        }) || "";
      }
      return '<div class="compare-names tt-curator"><strong>' + esc(short(current)) + '</strong>' +
        '<select id="ttCurator" aria-label="Группа куратора">' + option("", "Выбрать группу", selection.group) +
        s.data.groups.map(function (g) { return option(g.group, g.group, selection.group); }).join("") + "</select></div>";
    }
    function curatorHTML(d, groups) {
      if (d.expired) return warning(d);
      var g = groups.find(function (v) { return v.group === selection.group; });
      if (!g) return '<p class="tt-sub">Выберите группу для сравнения. Выбор сохранится для ' + esc(short(current)) + ' на этом устройстве.</p>';
      var ag = api.build(date, g.schedule, A.zamenaForGroup(d.z, g.group), g.group, true), now = A.moscowNow();
      if (date === now.date) { A.markNow(d, now.minutes); A.markNow(ag, now.minutes); }
      var rows = {};
      function put(col, x, html) {
        if (!rows[x.startText]) rows[x.startText] = ["", ""];
        rows[x.startText][col] += html;
      }
      d.items.forEach(function (x) {
        put(0, x, '<div class="compare-lesson' + (x.state === "now" ? " current" : "") + '"><time>' + esc(T.time(x)) +
          '</time><strong>' + esc(nice(x.subject)) + '</strong>' + links(x.groups, date) + '<span>' + esc(roomText(x)) + '</span>' +
          (status(x) ? "<em>" + esc(status(x)) + "</em>" : "") + "</div>");
      });
      d.removed.forEach(function (x) { put(0, x, '<div class="compare-lesson cancelled-item"><time>' +
        esc(T.time(x)) + '</time><em>Снято</em><s>' + esc(nice(x.subject) + " · " + x.group) + '</s></div>'); });
      ag.items.forEach(function (x) { put(1, x, api.compareLesson(x, false)); });
      ag.cancelled.forEach(function (x) { put(1, x, api.compareLesson(x, true)); });
      var times = Object.keys(rows).sort();
      return warning(d) + (!d.z && !d.holiday && d.weekday !== 7 ? '<p class="tt-sub">Замены пока не опубликованы.</p>' : "") +
        (ag.off && !ag.items.length ? '<p class="tt-sub">' + esc(g.group + " · " + ag.off.reason) + '</p>' : '') +
        (times.length ? times.map(function (start) {
          return '<div class="compare-row">' + rows[start].map(function (text, i) {
            return '<div role="group" aria-label="' + esc(i ? g.group : short(current)) + '">' + (text || '<span aria-hidden="true">—</span>') + '</div>';
          }).join("") + "</div>";
        }).join("") : '<p class="tt-sub">На этот день занятий нет.</p>') +
        '<p class="tt-sub">Показаны обе языковые подгруппы. Выбор группы хранится на этом устройстве.</p>';
    }

    function loadHTML(days, printView) {
      var load = T.workload(days);
      var brief = totalText(load.pairs) + " · " + load.hours + " акад. ч · " + gapText(load.gaps);
      var details = [load.possible ? "Предположительно ещё " + load.possible + " акад. ч" : "",
        load.special ? "Классных часов отдельно — " + load.special : "",
        load.extra ? "Вне сетки — " + load.extra : ""].filter(Boolean).join(" · ");
      var html = '<p class="tt-sub">' + esc(short(current)) + '</p><div class="tt-metrics">' +
        [[load.pairs, "Полных пар"], [load.hours, "Акад. часов"], [load.gaps, "Окон"]].map(function (m) {
          return "<div><b>" + m[0] + "</b>" + m[1] + "</div>";
        }).join("") + '</div>';
      if (printView) html = '<h1>' + esc(short(current)) + '</h1><p>УТЖТ · ' + esc(C.dayMonth(days[0].date)) + ' — ' +
        esc(C.dayMonth(days[5].date)) + " " + days[5].date.slice(0, 4) + ' · ' + esc(brief) + '</p>';
      if (details) html += '<p class="tt-note">' + esc(details) + '</p>';
      if (days.some(caution)) html += '<p class="tt-warning">Расчёт предварительный. Сверьте отмеченные дни с распоряжением.</p>';
      html += days.map(function (d, i) {
        var info = load.days[i];
        var desc = [info.hours ? info.hours + " ч" : "", info.possible ? "+" + info.possible + " ч под вопросом" : "",
          info.special ? "Классный час" : "", info.extra ? "Вне сетки" : "", info.gaps.map(function (g) {
            return "Окно " + g.from + "–" + g.to;
          }).join(", ")].filter(Boolean).join(" · ");
        var end = info.finish === "уточнить" ? "Время уточнить" : info.finish ? "до " + info.finish :
          d.expired || caution(d) ? "Уточнить" : d.holiday ? "Выходной" : "Нет пар";
        var line = '<div class="tt-load-title"><b>' + esc(title(d.date)) + '</b><strong>' + esc(end) + '</strong></div>' +
          (desc ? '<div class="tt-sub">' + esc(desc) + '</div>' : '') + warning(d);
        if (!printView) return '<div class="tt-load-row">' + line + '</div>';
        return '<article>' + line + d.items.map(function (x, j) {
          return walk(d.items, j) + '<div class="tt-print-line"><time>' + esc(T.time(x)) + '</time><b>' + esc(x.groups.join(", ")) +
            '</b><div>' + esc(nice(x.subject)) + (status(x) ? " · " + esc(status(x)) : "") + '</div><div>' + esc(roomText(x)) + '</div></div>';
        }).join("") + d.removed.map(function (x) {
          return '<div>Снято · ' + esc(T.time(x) + " · " + x.group + " · " + nice(x.subject)) + '</div>';
        }).join("") + '</article>';
      }).join("");
      return html + '<p class="tt-sub">Полная пара — два урока. Поток считаем один раз. Окно — перерыв от часа с учётом возможных пар. Учтены только опубликованные замены.</p>' +
        (printView ? "" : button("print", "Печать недели · А4", "print", 'class="tt-primary"'));
    }
    function print(days) {
      var el = $("teacherPrint");
      el.innerHTML = loadHTML(days, true);
      el.hidden = false;
      document.body.classList.add("tt-printing");
      window.print();
    }
    window.addEventListener("afterprint", function () {
      document.body.classList.remove("tt-printing");
      $("teacherPrint").hidden = true;
    });

    // Отдельный макет для дня преподавателя: нет ограничения по длине списка групп и снятых пар.
    function canvas(d) {
      var c = document.createElement("canvas"), ctx = c.getContext("2d"), width = 640, y = 0;
      var font = getComputedStyle(document.body).fontFamily;
      function text(value, x, top, size, weight, color) {
        ctx.font = weight + " " + size + "px " + font;
        ctx.fillStyle = color;
        ctx.fillText(value, x, top, width - x - 24);
      }
      function lines(value, x, size, weight, color, draw) {
        if (!value) return;
        ctx.font = weight + " " + size + "px " + font;
        var line = "";
        value.split(" ").forEach(function (word) {
          if (line && ctx.measureText(line + " " + word).width > width - x - 24) {
            if (draw) text(line, x, y + size, size, weight, color);
            y += size + 6; line = "";
          }
          line += (line ? " " : "") + word;
        });
        if (draw) text(line, x, y + size, size, weight, color);
        y += size + 6;
      }
      function layout(draw) {
        y = 110;
        lines(caution(d), 24, 16, 600, "#864713", draw);
        d.items.concat(d.removed).forEach(function (x, i) {
          var removed = i >= d.items.length;
          y += 14;
          if (draw) {
            text(x.startText, 24, y + 22, 21, 700, "#17335d");
            if (!x.startOnly) text(x.endText, 24, y + 46, 16, 500, "#52647b");
          }
          lines((removed ? "Снято · " : "") + nice(x.subject), 124, 21, 700, removed ? "#a22e2e" : "#121e34", draw);
          lines(removed ? x.group : x.groups.join(", ") + "  ·  " + roomText(x), 124, 18, 600, "#375070", draw);
          if (!removed) lines(status(x), 124, 16, 600, "#94520c", draw);
          y += 14;
          if (draw) { ctx.fillStyle = "#dce4ef"; ctx.fillRect(24, y, width - 48, 1); }
        });
        if (!d.items.length && !d.removed.length && !caution(d)) lines("Занятий нет", 24, 21, 600, "#193769", draw);
        y += 18;
        lines((d.z && !T.uncertainOrder(d.z) ? "С учётом распоряжения" : d.z ? "Сверьте с распоряжением" : "Обычное расписание") +
          " · УТЖТ · " + d.date.slice(0, 4), 24, 15, 500, "#53627a", draw);
        return y + 18;
      }
      var height = layout(false);
      c.width = width * 2; c.height = height * 2; ctx.scale(2, 2);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#204fae"; ctx.fillRect(0, 0, width, 96);
      text(short(d.teacher) + "  ·  " + d.week + "-я неделя", 24, 34, 18, 600, "#e1ebff");
      text(title(d.date), 24, 74, 28, 700, "#ffffff");
      layout(true);
      return c;
    }

    function notifyMenu(note) {
      var mine = pinName === current, w = mine && readWatch();
      var can = "Notification" in root && !!navigator.serviceWorker && root.isSecureContext;
      panel.innerHTML = '<p class="tt-sub">' + esc(short(current)) + '</p>' +
        (note ? '<p class="tt-note" role="status">' + esc(note) + "</p>" : "") +
        '<p>Сайт проверяет ваши замены на ближайшие семь дней при открытии, возврате и обновлении данных. При закрытом сайте оповещения не приходят.</p>' +
        (!mine ? '<p class="tt-sub">Сначала закрепите своё расписание звездой.' +
          (pinName ? ' Уведомления для ' + esc(short(pinName)) + ' отключатся.' : '') + '</p>' + button("pin", "Закрепить моё расписание", "pin") :
          '<div class="tt-menu">' + button("toggle", w ? "Отключить уведомления" : "Включить на сайте", "notify") +
          (w && can && root.Notification.permission !== "denied" ? button("system", w.system ? "Оставить только на сайте" : "Показывать и на устройстве", "notify") : "") +
          '</div>' + (w && (!can || root.Notification.permission === "denied") ? '<p class="tt-sub">Уведомления устройства недоступны. На сайте они работают.</p>' : "")) +
        '<p class="tt-sub">Настройки и отметки о просмотренных изменениях хранятся в этом браузере. Первое включение проходит без оповещений.</p>';
    }
    function sendSystem(w, dates) {
      if (!w.system || !dates.length || !navigator.serviceWorker || !root.Notification || root.Notification.permission !== "granted") return;
      var name = w.teacher;
      navigator.serviceWorker.getRegistration(location.href).then(function (reg) {
        var active = readWatch();
        if (!reg || !reg.active || !reg.showNotification || !active || !active.system || name !== active.teacher ||
            reg.scope !== new URL("./", location.href).href) return;
        return reg.showNotification("Изменения в расписании · УТЖТ", {
          body: short(name) + " · " + dates.map(function (d) { return C.dayMonth(d); }).join(", ") + ". Сверьте занятия и кабинеты.",
          tag: "utgt-teacher-alert", data: { teacher: name, date: dates[0] }
        });
      }).catch(function () { /* Уведомление в самом расписании остаётся. */ });
    }
    function check() {
      var w = readWatch(), today = A.moscowNow().date, data = s.data;
      if (!w || !data || document.hidden || stale()) return;
      var dates = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return A.addDays(today, i); });
      var key = dates.map(function (d) { return data.index.days.indexOf(d) >= 0 ? s.orderReadAt[d] || "?" : "-"; }).join("/");
      if (checkedData === data && checkedKey === key && checkedDate === today) return;
      checkedData = data; checkedKey = key; checkedDate = today;
      var token = ++checkToken;
      Promise.all(dates.map(function (d) {
        if (data.index.days.indexOf(d) < 0) return { date: d, changes: [], z: null };
        return api.teacherDay(d, w.teacher);
      })).then(function (days) {
        if (token !== checkToken || s.data !== data || stale() || document.hidden) { if (token === checkToken) checkedData = null; return; }
        var active = readWatch();
        if (!active || active.teacher !== w.teacher) return;
        var result = T.updateWatch(active.seen, days, today);
        active.seen = result.seen;
        active.unread = active.unread.filter(function (d) { return d >= today; });
        result.alerts.forEach(function (d) { if (active.unread.indexOf(d) < 0) active.unread.push(d); });
        active.unread.sort();
        storeWatch(active);
        drawBar();
        sendSystem(active, result.alerts);
        if (days.some(function (d) { return d.z && d.z.load_failed; })) checkedData = null;
      }).catch(function () { checkedData = null; });
    }
    function systemToggle() {
      var w = readWatch();
      if (!w || w.teacher !== current || !root.Notification) return;
      if (w.system) { w.system = false; storeWatch(w); notifyMenu("Остались только уведомления на сайте."); return; }
      function done(permission) {
        var active = readWatch();
        if (!active || w.teacher !== active.teacher) return;
        active.system = permission === "granted"; storeWatch(active);
        if (mode === "notify" && dialog.open) notifyMenu(active.system ? "Уведомления устройства включены." : "Уведомления будут только на сайте.");
      }
      try { Promise.resolve(root.Notification.requestPermission()).then(done, function () { done("denied"); }); }
      catch (_) { done("denied"); }
    }

    var titles = { more: "Преподавателю", changes: "Мои изменения", rooms: "Свободные кабинеты", curator: "Моя группа и я",
      load: "Нагрузка за неделю", print: "Печать недели", notify: "Мои уведомления", unread: "Новые изменения" };
    var weekly = false;
    function open(action) {
      var w = readWatch();
      current = action === "unread" ? w && w.teacher : s.teacher;
      if (!current) return;
      date = (shown.length === 1 ? shown[0].date : api.params.get("date")) || A.moscowNow().date;
      weekly = action === "load" || action === "print" || (action === "changes" && s.offset === "week");
      selection = { pair: "", building: "", group: "" };
      mode = action;
      if (!dialog.open) dialog.showModal();
      drawPanel();
    }
    function drawPanel(focusId) {
      var token = ++ticket, name = current, w = readWatch();
      dialog.dataset.mode = mode;
      $("teacherTitle").textContent = titles[mode];
      controls.innerHTML = "";
      panel.scrollTop = 0;
      if (mode === "more") return menu();
      if (mode === "notify") return notifyMenu();
      if (mode === "changes") controls.innerHTML = '<div class="tt-tabs">' +
        button("one", "День", "", 'aria-pressed="' + !weekly + '"') +
        button("week", "Неделя", "", 'aria-pressed="' + weekly + '"') + "</div>";
      if (mode !== "unread") controls.insertAdjacentHTML("beforeend", nav(weekly));
      if (mode === "rooms") controls.insertAdjacentHTML("beforeend", roomControls());
      if (mode === "curator") controls.insertAdjacentHTML("beforeend", curatorControls());
      if (focusId) {
        var el = controls.querySelector(focusId);
        if (el) el.focus();
      }
      var dates = mode === "unread" ? w && w.unread || [] : weekly ? range(date) : [date];
      panel.innerHTML = '<p class="tt-sub" role="status">Загружаем расписание…</p>';
      var groups = mode === "rooms" || mode === "curator" ? api.allGroups() : null;
      var request = Promise.all(dates.map(function (day) { return api.teacherDay(day, name); }));
      Promise.all([request, groups]).then(function (r) {
        if (token !== ticket || !dialog.open) return;
        var days = r[0], d = days[0];
        if (mode === "rooms") panel.innerHTML = roomsHTML(d, r[1]);
        if (mode === "curator") panel.innerHTML = curatorHTML(d, r[1]);
        if (mode === "changes" || mode === "unread") panel.innerHTML = changesHTML(days);
        if (mode === "unread" && w && days.length) {
          var active = readWatch();
          if (active && active.teacher === name) {
            active.unread = active.unread.filter(function (day) {
              return !days.some(function (x) { return x.date === day && x.z && !stale() && T.watchable(x) && active.seen[day] === T.signature(x.changes); });
            });
            storeWatch(active); drawBar();
          }
        }
        if (mode === "load" || mode === "print") {
          panel.innerHTML = loadHTML(days, false);
          if (mode === "print") { mode = "load"; $("teacherTitle").textContent = titles.load; print(days); }
        }
      }).catch(function () {
        if (token === ticket) panel.innerHTML = '<p role="alert">Расписание не загрузилось. Проверьте подключение.</p>' + button("retry", "Повторить");
      });
    }
    dialog.addEventListener("close", function () { ticket++; });
    controls.addEventListener("change", function (event) {
      var input = event.target;
      if (input.id === "ttPair") selection.pair = input.value;
      if (input.id === "ttBuilding") selection.building = input.value;
      if (input.id === "ttCurator") { selection.group = input.value; store(CURATOR + current, input.value); }
      drawPanel("#" + input.id);
    });
    function command(event) {
      var target = event.target.closest("[data-tt], .tt-group");
      if (!target || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0) return;
      if (target.classList.contains("tt-group")) {
        event.preventDefault();
        if (dialog.open) dialog.close();
        lastTeacher = s.teacher;
        var day = new URL(target.href).searchParams.get("date");
        returnWeek = target.closest(".wday") ? day : "";
        if (s.offset === "week" || day !== A.addDays(api.params.get("date") || A.moscowNow().date, s.offset)) {
          api.params.set("date", day); s.offset = 0;
        }
        api.setGroup(target.dataset.group); window.scrollTo(0, 0); return;
      }
      var a = target.dataset.tt;
      if (a === "back") {
        var targetTeacher = pinName && s.teacher !== pinName ? pinName : lastTeacher;
        if (returnWeek && targetTeacher === lastTeacher && api.params.get("date") === returnWeek && s.offset === 0)
          s.offset = "week";
        returnWeek = "";
        api.setTeacher(targetTeacher);
        window.scrollTo(0, 0); return;
      }
      if (a === "share") { dialog.close(); $("shareBtn").click(); return; }
      if (a === "pin") { pin(); drawPanel(); return; }
      if (a === "toggle") {
        if (pinName !== current) return;
        var enabled = !readWatch();
        if (enabled) storeWatch({ teacher: pinName, seen: {}, unread: [], system: false });
        else store(WATCH, "");
        checkedData = null; checkToken++;
        check(); drawBar();
        notifyMenu(watching() ? "Уведомления на сайте включены." : enabled ? "Не удалось сохранить выбор." : "Уведомления отключены.");
        return;
      }
      if (a === "system") return systemToggle();
      if (a === "prev" || a === "next") {
        date = A.addDays(weekly ? range(date)[0] : date, (a === "next" ? 1 : -1) * (weekly ? 7 : 1));
        return drawPanel('[data-tt="' + a + '"]');
      }
      if (a === "one" || a === "week") { weekly = a === "week"; return drawPanel('[data-tt="' + a + '"]'); }
      if (a === "print" && mode === "load" && dialog.open) { mode = "print"; return drawPanel(); }
      if (a === "retry") return drawPanel();
      if (titles[a]) open(a);
    }
    document.addEventListener("click", command);
    return { begin: begin, show: show, guess: guess, links: links, walk: walk, pin: pin, summary: summary,
      watching: watching, check: check, canvas: canvas };
  }
  root.TeacherView = { create: create };
})(window);
