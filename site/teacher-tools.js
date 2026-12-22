// Расчёты для преподавателя. Данные и тайминги те же, что в карточках расписания.
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory;
  else root.TeacherTools = factory(root.Agenda);
})(this, function (A) {
  "use strict";

  function tentative(x) { return !!(x.guessed || x.uncertain || x.maybeCancel || x.overlapTime); }
  function invalidOrder(z) {
    return !!(z && (z.load_failed || z.retained_previous || z.manual_outdated ||
      (!z.po_raspisaniyu && (!z.ocr_ok || !z.all_changes || z.ocr_group_doubt || z.week_doubt || z.all_changes["?"]))));
  }
  function uncertainOrder(z) {
    return invalidOrder(z) || !!(z && !z.po_raspisaniyu && (z.ocr_uncertain ||
      Object.keys(z.all_changes).some(function (g) { return z.all_changes[g].some(function (r) { return r.uncertain; }); })));
  }
  // Если ошибка локализована в строке чужой группы, остальные замены можно отслеживать.
  function watchable(d) {
    if (d.expired || d.conflicts || invalidOrder(d.z)) return false;
    if (!uncertainOrder(d.z)) return true;
    var uncertain = Object.keys(d.z.all_changes).filter(function (g) {
      return d.z.all_changes[g].some(function (row) { return row.uncertain; });
    });
    return uncertain.length > 0 && !(d.entries || []).concat(d.changes).some(function (item) {
      return uncertain.indexOf(item.group) !== -1;
    });
  }
  function key(s) { return String(s || "").trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " "); }
  function time(x) { return x.startText + (x.startOnly ? "" : "–" + x.endText); }
  function room(x) { return x.roomUnspecified ? "" : String(x.room || "").trim(); }

  // Сопоставляем до склейки потоков. Сначала сохраняем неизменившиеся слоты,
  // потом сопоставляем переносы, только если нет неоднозначности.
  function changes(before, after) {
    var left = before.slice(), additions = [], result = [];
    function same(x, y) { return x.group === y.group && key(x.subject) === key(y.subject); }
    function add(kind, old, next) {
      var x = next || old;
      result.push({ kind: kind, group: x.group, subject: x.subject, start: x.start, before: old, after: next });
    }
    after.forEach(function (x) {
      var i = left.findIndex(function (y) { return same(x, y) && x.start === y.start; });
      if (i < 0) { additions.push(x); return; }
      var old = left.splice(i, 1)[0];
      if (x.maybeCancel) add("Под вопросом", old, x);
      else if (x.end !== old.end || x.startOnly !== old.startOnly) add("Другое время", old, x);
      else if (room(x) !== room(old)) add(!room(x) ? "Кабинет не указан" : "Другой кабинет", old, x);
      else if (x.guessed || x.uncertain) add("Уточнить", old, x);
    });
    additions.forEach(function (x) {
      var match = left.filter(function (y) { return same(x, y); });
      if (match.length === 1 && additions.filter(function (y) { return same(x, y); }).length === 1) {
        add("Перенос", left.splice(left.indexOf(match[0]), 1)[0], x);
      } else add("Добавлено", null, x);
    });
    left.forEach(function (x) { add("Снято", x, null); });
    return result.sort(function (a, b) { return a.start - b.start || a.group.localeCompare(b.group, "ru"); });
  }

  // Только собственные изменения, без времени загрузки, чужих групп и номеров распоряжений.
  function signature(rows) {
    function part(x) { return x && [time(x), key(room(x)), !!x.guessed, !!x.maybeCancel, !!x.uncertain]; }
    return JSON.stringify(rows.map(function (row) {
      return JSON.stringify([row.kind, row.group, key(row.subject), part(row.before), part(row.after)]);
    }).sort());
  }
  function updateWatch(previous, days, today) {
    var seen = {}, alerts = [];
    Object.keys(previous).forEach(function (date) {
      if (date >= today && date <= A.addDays(today, 6)) seen[date] = previous[date];
    });
    days.forEach(function (d) {
      if (!watchable(d) || d.date < today || d.date > A.addDays(today, 6)) return;
      var last = seen[d.date], sig = signature(d.changes);
      // Исчезнувшая запись в индексе не доказывает, что замены отменили.
      if (!d.z && last && last !== "[]") return;
      seen[d.date] = sig;
      if (last !== undefined && last !== sig) alerts.push(d.date);
    });
    return { seen: seen, alerts: alerts };
  }

  function workload(days) {
    var total = { hours: 0, pairs: 0, possible: 0, gaps: 0, extra: 0, special: 0, days: [] };
    days.forEach(function (d) {
      var lesson = {}, extra = {}, special = false, finish = null, gaps = [], times = [];
      (d.entries || d.items).forEach(function (x) {
        var maybe = tentative(x);
        if (!x.lessons.length) extra[x.start] = true;
        x.lessons.forEach(function (n) {
          if (n === 0) special = true;
          else lesson[n] = Math.max(lesson[n] || 0, maybe ? 1 : 2);
        });
        times.push(x);
      });
      times.sort(function (a, b) { return a.start - b.start; }).forEach(function (x) {
        if (finish && x.start - finish.end >= 60) gaps.push({ from: finish.endText, to: x.startText });
        if (!finish || finish.end < x.end) finish = x;
      });
      var hours = 0, possible = 0, pairs = 0;
      Object.keys(lesson).forEach(function (n) {
        if (lesson[n] === 1) possible++;
        else {
          hours++;
          if (n % 2 === 0 && lesson[n - 1] === 2) pairs++;
        }
      });
      total.hours += hours; total.pairs += pairs; total.possible += possible; total.gaps += gaps.length;
      total.extra += Object.keys(extra).length; total.special += Number(special);
      total.days.push({ date: d.date, hours: hours, pairs: pairs, possible: possible, gaps: gaps,
        finish: finish ? (finish.startOnly ? "уточнить" : finish.endText) : "", special: special, extra: Object.keys(extra).length });
    });
    return total;
  }

  function roomNumbers(raw, directory) {
    var aliases = directory.aliases || {};
    return String(raw || "").split(/\s*[/,;]\s*/).map(function (value) {
      var trimmed = key(value).replace(/[–—]/g, "-").replace(/^ауд\.?\s*/, "");
      return (aliases[trimmed] || trimmed).toUpperCase();
    });
  }
  function campus(x, directory) {
    if (!x || x.missingRoomGroups || !x.rooms.length || tentative(x) || x.startOnly) return "";
    var nums = roomNumbers(x.rooms.join(" / "), directory), first = nums[0].split("-")[0];
    return nums.every(function (n) {
      return /^\d+-\d+[А-ЯA-Z]?$/.test(n) && n.split("-")[0] === first && (directory.buildings || {})[first];
    }) ? first : "";
  }
  function walk(prev, next, directory) {
    var from = campus(prev, directory), to = campus(next, directory);
    if (!from || !to || from === to || next.start < prev.end) return null;
    return { from: from, to: to, minutes: next.start - prev.end };
  }
  function slots(bells, date) {
    var wd = A.isoWeekday(date), pairs = (wd === 1 ? bells.monday : bells.other_days).pairs;
    return Object.keys(pairs).map(function (p) {
      return { id: p, label: p + " пара · " + pairs[p].join("–"),
        start: A.lessonTime(bells, wd, p * 2 - 1).start, end: A.lessonTime(bells, wd, p * 2).end };
    });
  }

  // Не предлагаем служебные помещения из справочника. Нужны учебные аудитории,
  // которые действительно встречаются в расписании. Учитываем обе подгруппы.
  function available(directory, groups, agendas, slot, building) {
    var used = {}, occupied = {}, missing = 0, unknown = {};
    groups.forEach(function (g) {
      Object.keys(g.schedule.days).forEach(function (day) {
        g.schedule.days[day].forEach(function (it) {
          roomNumbers(it.room, directory).forEach(function (n) { used[n] = true; });
        });
      });
    });
    agendas.forEach(function (ag) {
      ag.items.forEach(function (x) {
        if (x.start >= slot.end || (!x.startOnly && x.end <= slot.start)) return;
        var incomplete = !!(x.roomUnspecified || x.startOnly || (x.missingRoomParts || []).some(Boolean));
        roomNumbers(x.room, directory).forEach(function (n) {
          if (!/^\d+-\d+[А-ЯA-Z]?$/.test(n)) {
            incomplete = true;
            if (/^\d+-\?$/.test(n)) unknown[n.split("-")[0]] = true;
          } else occupied[n] = true;
        });
        if (incomplete) missing++;
      });
    });
    var free = Object.keys(directory.rooms || {}).filter(function (n) {
      return used[n] && !occupied[n] && !unknown[n.split("-")[0]] &&
        !/^(?:1-20|1-22|1-34|2-14)$/.test(n) && (!building || n.split("-")[0] === building);
    }).sort(function (a, b) { return a.localeCompare(b, "ru", { numeric: true }); });
    return { free: free, missing: missing, unknown: Object.keys(unknown) };
  }

  return { tentative: tentative, uncertainOrder: uncertainOrder, invalidOrder: invalidOrder, watchable: watchable, time: time, changes: changes,
    signature: signature, updateWatch: updateWatch, workload: workload, walk: walk, slots: slots, available: available };
});
