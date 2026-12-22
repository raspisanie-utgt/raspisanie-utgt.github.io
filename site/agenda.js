// Сборка расписания на конкретный день: базовое расписание + звонки + замены.
// Работает и в браузере (window.Agenda), и в node (require) — для тестов.
(function (root) {
  "use strict";

  var CANCEL = "Отменить";
  var WEEKDAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  var MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
    "сентября", "октября", "ноября", "декабря"];

  function toMin(hhmm) {
    var p = hhmm.split(":");
    return +p[0] * 60 + +p[1];
  }

  function fromMin(m) {
    var h = Math.floor(m / 60), mm = m % 60;
    return (h < 10 ? "0" : "") + h + ":" + (mm < 10 ? "0" : "") + mm;
  }

  // "2026-10-26" -> 1..7 (1 = понедельник)
  function isoWeekday(iso) {
    var p = iso.split("-");
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
    return d === 0 ? 7 : d;
  }

  function addDays(iso, n) {
    var p = iso.split("-");
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)).toISOString().slice(0, 10);
  }

  function humanDate(iso) {
    var p = iso.split("-");
    var wd = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
    return WEEKDAYS[wd] + ", " + +p[2] + " " + MONTHS[+p[1] - 1];
  }

  // Время урока: пара делится на два урока по lesson_minutes без перемены.
  function lessonTime(bells, weekday, n) {
    var day = weekday === 1 ? bells.monday : bells.other_days;
    if (n === 0) {
      var r = bells.monday.razgovory;
      return { start: toMin(r[0]), end: toMin(r[1]) };
    }
    var pair = day.pairs[String(Math.ceil(n / 2))];
    if (!pair) return null;
    var s = toMin(pair[0]), e = toMin(pair[1]), len = bells.lesson_minutes;
    return n % 2 === 1 ? { start: s, end: s + len } : { start: e - len, end: e };
  }

  // Номер учебной недели (1 или 2). Если в распоряжении о замене написано
  // «2-я неделя» — верим ему, иначе считаем от опорной даты из расписания.
  function weekNumber(date, schedule, zamena) {
    var m = zamena && zamena.title && zamena.title.match(/([12])\s*-?\s*я\s+недел/i);
    // заголовок не совпал с расчётом (scraper.py: week_doubt) — скорее всего, цифра прочитана неверно: верим расчёту
    if (m && !zamena.week_doubt) return +m[1];
    var a = schedule.week_anchor;
    if (!a) return 1;
    var days = Math.round((Date.parse(date) - Date.parse(a.date)) / 86400000);
    var weeks = Math.floor(days / 7);
    return ((((weeks % 2) + 2) % 2) === 0) ? a.week : 3 - a.week;
  }

  // Кабинеты составной пары разделены «/»; с пробелами («1-14 / 2-7») и без («1-14/2-7» — так бывает при распознавании картинки)
  var ROOM_SPLIT = /\s*\/\s*/;

  // Номер части составной пары («английский / немецкий»), которую заменяет строка распоряжения, или -1.
  // Только для пар из нескольких частей: язык замены совпал с языком одной из частей или совпал сам предмет.
  function part(oldSubject, subject) {
    var parts = String(oldSubject).split(" / ");
    if (parts.length < 2) return -1;
    var l = langOf(subject);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === subject || (l && langOf(parts[i]) === l)) return i;
    }
    return -1;
  }

  // Возвращает { items: [...], cancelled: [...], changed: bool, week: 1|2 }
  // Ручные исправления используют ту же проверку источника, точного исходного
  // состояния и пересечения, что и прототип tools/manual_corrections.js.
  // Они не меняют исходный OCR и применяются только к вычисленному расписанию.
  function manualSource(z) {
    if (!z) return [];
    if (z.load_failed || z.ocr_ok === false || z.ocr_uncertain || z.ocr_group_doubt || z.week_doubt)
      throw Error("Исходное распоряжение требует проверки");
    if (!Array.isArray(z.images) || z.images.some(function(i){return !i || !/^[0-9a-f]{40}$/i.test(i.sha1 || "");}))
      throw Error("Не удалось установить версию распоряжения");
    return z.images.map(function(i){return i.sha1;});
  }
  function manualSignature(it) {
    return JSON.stringify([it.lessons,it.subject,String(it.teacher||""),String(it.room||""),it.start,it.end,
      !!it.changed,!!it.uncertain,!!it.maybeCancel,!!it.roomUnspecified]);
  }
  function manualEligible(it) {
    return !!it && !it.event && !it.manual && !it.uncertain && !it.maybeCancel &&
      !/^\s*мероприятие(?:\s|\(|:|$)/i.test(String(it.subject||"")) &&
      Array.isArray(it.lessons) && it.lessons.length > 0 && it.lessons.length <= 2 &&
      it.lessons.every(function(n,i){return Number.isInteger(n) && n>=1 && n<=10 && (!i || n===it.lessons[i-1]+1);}) &&
      Math.ceil(it.lessons[0]/2)===Math.ceil(it.lessons[it.lessons.length-1]/2);
  }
  function manualText(s, max, optional) {
    if (typeof s !== "string" || s.length > max || (!optional && !s.trim()) || /[\u0000-\u001f]/.test(s))
      throw Error("Некорректное текстовое поле");
    return s.trim();
  }
  function applyManualCorrection(agenda,z,bells,patch) {
    if (!patch || !/^[a-zA-Z0-9_-]{1,80}$/.test(patch.id||"") || patch.date!==agenda.date ||
        !Array.isArray(patch.sourceImages) || JSON.stringify(patch.sourceImages)!==JSON.stringify(manualSource(z)) ||
        (z && z.manual_group && patch.group!==z.manual_group) || !Array.isArray(patch.lessons))
      throw Error("Источник изменился; нужна повторная проверка");
    var hits=agenda.items.filter(function(it){return JSON.stringify(it.lessons)===JSON.stringify(patch.lessons);});
    if (hits.length!==1 || !manualEligible(hits[0]) || manualSignature(hits[0])!==patch.before)
      throw Error("Исходная пара изменилась или недоступна для правки");
    var before=hits[0], items=agenda.items.slice(), cancelled=agenda.cancelled.slice(), i=items.indexOf(before);
    var after=Object.assign({},before,{manual:patch.id,changed:true});
    delete after.changedParts;
    if (patch.action==="room" || patch.action==="subject") delete after.missingRoomParts;
    if (patch.action==="cancel") {
      items.splice(i,1);
      cancelled.push(Object.assign({},before,{manual:patch.id,changed:true}));
    } else if (patch.action==="room") {
      after.room=manualText(patch.value,100,false);
      after.roomUnspecified=false;
      if (after.room===before.room && !before.roomUnspecified) throw Error("Кабинет не изменился");
      items[i]=after;
    } else if (patch.action==="subject") {
      if (!patch.value || typeof patch.value!=="object") throw Error("Некорректный предмет");
      after.subject=manualText(patch.value.subject,240,false);
      after.room=manualText(patch.value.room,100,true);
      if (after.subject===CANCEL || /^\s*мероприятие(?:\s|\(|:|$)/i.test(after.subject)) throw Error("Используй отдельное действие");
      if (after.subject===before.subject && after.room===before.room) throw Error("Пара не изменилась");
      if (after.subject!==before.subject) {after.teacher="";after.was=before.subject;}
      after.roomUnspecified=!after.room;
      items[i]=after;
    } else if (patch.action==="move") {
      var pair=patch.value, oldPair=Math.ceil(before.lessons[0]/2);
      if (!Number.isInteger(pair) || pair<1 || pair>5 || pair===oldPair) throw Error("Выбери другую пару");
      var ns=before.lessons.map(function(n){return n+(pair-oldPair)*2;});
      var first=lessonTime(bells,agenda.weekday,ns[0]), last=lessonTime(bells,agenda.weekday,ns[ns.length-1]);
      if (!first || !last || items.some(function(it){return it!==before &&
          ((it.lessons||[]).some(function(n){return ns.indexOf(n)>=0;}) ||
           (it.start<last.end && (it.startOnly ? it.start>=first.start : it.end>first.start)));}))
        throw Error("Выбранное время занято; сначала разберись с другой парой");
      if (cancelled.some(function(it){return (it.lessons||[]).some(function(n){return ns.indexOf(n)>=0;});}))
        throw Error("На выбранную пару действует официальная отмена");
      after.lessons=ns;after.start=first.start;after.end=last.end;
      after.startText=fromMin(first.start);after.endText=fromMin(last.end);
      items[i]=after;
      cancelled.push(Object.assign({},before,{manual:patch.id,changed:true,moved:true}));
    } else throw Error("Неизвестный вид правки");
    items.sort(function(a,b){return a.start-b.start;});
    cancelled.sort(function(a,b){return String(a.startText).localeCompare(String(b.startText));});
    return Object.assign({},agenda,{items:items,cancelled:cancelled,changed:true});
  }
  function createManualCorrection(agenda,z,bells,group,lessons,action,value,id) {
    var before=agenda.items.filter(function(it){return JSON.stringify(it.lessons)===JSON.stringify(lessons);});
    if(before.length!==1||!manualEligible(before[0]))throw Error("Пара недоступна для правки");
    var patch={id:id,date:agenda.date,group:group,lessons:lessons.slice(),action:action,value:value,
      sourceImages:manualSource(z),before:manualSignature(before[0]),active:true};
    var updated=applyManualCorrection(agenda,z,bells,patch);
    return {patch:patch,before:before[0],after:updated.items.filter(function(it){return it.manual===id;})[0]||null};
  }
  function applyManualCorrections(agenda,z,bells) {
    var list=z&&z.manual_corrections;
    if(!Array.isArray(list)||!list.length)return agenda;
    var result=agenda, conflicts=[];
    list.forEach(function(p){
      if(!p||p.active!==true)return;
      try{result=applyManualCorrection(result,z,bells,p);}
      catch(e){conflicts.push({id:String(p.id||""),reason:e.message});}
    });
    if(conflicts.length)result=Object.assign({},result,{manual_conflicts:conflicts});
    return result;
  }

  function build(date, schedule, bells, zamena) {
    var wd = isoWeekday(date);
    var week = weekNumber(date, schedule, zamena);
    var changes = (zamena && zamena.changes) || [];
    var orderRows = changes.filter(function (c) { return !c.event; });
    var only = orderRows.length === 1 && orderRows[0];
    // Без ручной сверки принимаем только точное название, подтверждённое распознавателем.
    var selfStudy = only && (zamena.checked_by_hand === undefined
      ? only.subject === "День самоподготовки"
      : !!zamena.checked_by_hand && /^день\s+самоподготовки$/i.test(only.subject)) && !only.uncertain &&
      Array.isArray(only.lessons) && !only.lessons.length && !only.time && !only.room &&
      zamena.ocr_ok === true && !zamena.ocr_uncertain && !zamena.load_failed && !zamena.retained_previous &&
      !zamena.week_doubt && !zamena.ocr_group_doubt && !zamena.manual_outdated && !zamena.po_raspisaniyu;
    var byLesson = {};
    (selfStudy ? [] : schedule.days[String(wd)] || []).forEach(function (b, i) {
      if (b.week && b.week !== week) return;
      b.lessons.forEach(function (n) {
        byLesson[n] = { subject: b.subject, teacher: b.teacher, room: b.room, block: "b" + i, changed: false };
      });
    });

    var cancelled = [], extra = [];
    changes.forEach(function (c, i) {
      // строка со временем вместо урока («8-30»): в понедельник до первой пары — это «Разговоры о важном»
      // (урок 0) — меняем их кабинет или отменяем их, а не добавляем вторую карточку
      if (!c.event && !c.lessons.length && c.time && wd === 1 && toMin(c.time) < toMin(bells.monday.pairs["1"][0])) {
        c = Object.assign({}, c, { lessons: [0] });
      }
      if (!c.lessons.length) {
        if (c.time && c.subject !== CANCEL) {
          var t = toMin(c.time);
          // Одно время в распоряжении — отметка начала. Продолжительность неизвестна.
          extra.push({ lessons: [], start: t, end: c.event ? toMin(c.event.end) : t, startOnly: !c.event, subject: c.subject, teacher: "", room: c.room,
            changed: true, uncertain: c.uncertain, event: c.event || null, roomUnspecified: !String(c.room || "").trim() });
        }
        return;
      }
      c.lessons.forEach(function (n) {
        var old = byLesson[n];
        if (c.subject === CANCEL && c.uncertain) {
          // отмена распознана неуверенно — пару не убираем (вдруг она есть), а помечаем «возможно, отменена»
          if (old) byLesson[n] = Object.assign({}, old, { maybeCancel: true, uncertain: true });
        } else if (c.subject === CANCEL) {
          if (old) cancelled.push({ n: n, subject: old.subject, teacher: old.teacher, room: old.room });
          delete byLesson[n];
        } else if (!c.event && old && part(old.subject, c.subject) >= 0) {
          // пара у двух языковых подгрупп («английский / немецкий»), замена — у одной: меняем только её часть,
          // вторая подгруппа остаётся со своей парой, преподавателем и кабинетом
          var k = part(old.subject, c.subject), sp = old.subject.split(" / "), tp = String(old.teacher || "").split(" / "),
            rp = String(old.room || "").split(ROOM_SPLIT);
          var same1 = sp[k] === c.subject;
          // Один общий кабинет до замены относится и ко второй подгруппе.
          if (rp.length === 1) rp = sp.map(function () { return rp[0]; });
          var previousRoom = rp[k], missing = (old.missingRoomParts || []).slice();
          var changedParts = old.changedParts ? old.changedParts.slice() : sp.map(function () { return old.changed; });
          sp[k] = c.subject;
          if (!same1) tp[k] = "";
          missing[k] = !String(c.room || "").trim();
          rp[k] = missing[k] ? "?" : c.room;
          changedParts[k] = changedParts[k] || !same1 || rp[k] !== previousRoom;
          byLesson[n] = Object.assign({}, old, { subject: sp.join(" / "), teacher: tp.join(" / "), room: rp.join(" / "),
            missingRoomParts: missing, block: "z" + i, changedParts: changedParts, changed: changedParts.some(Boolean),
            uncertain: old.uncertain || c.uncertain });
        } else {
          var same = old && old.subject === c.subject;
          var specifiedRoom = String(c.room || "").trim();
          byLesson[n] = {
            subject: c.subject,
            teacher: same && !c.event ? old.teacher : "",
            room: specifiedRoom,
            event: c.event || null,
            block: "z" + i,
            changed: !(same && specifiedRoom === (old.room || "")),
            roomUnspecified: !specifiedRoom,
            was: old && !same ? old.subject : null,
            uncertain: c.uncertain
          };
        }
      });
    });

    // Склеиваем соседние уроки одного блока в одну строку
    var nums = Object.keys(byLesson).map(Number).sort(function (a, b) { return a - b; });
    var items = [];
    nums.forEach(function (n) {
      var l = byLesson[n], t = lessonTime(bells, wd, n);
      if (!t) return;
      var last = items[items.length - 1];
      if (last && last.block === l.block && !!last.maybeCancel === !!l.maybeCancel && last.lessons[last.lessons.length - 1] === n - 1) {
        last.lessons.push(n);
        last.end = t.end;
        return;
      }
      items.push({ lessons: [n], start: t.start, end: t.end, subject: l.subject, teacher: l.teacher,
        room: l.room, block: l.block, changed: l.changed, was: l.was || null, uncertain: !!l.uncertain,
        maybeCancel: !!l.maybeCancel, event: l.event || null });
      if (l.roomUnspecified) items[items.length - 1].roomUnspecified = true;
      if (l.changedParts) items[items.length - 1].changedParts = l.changedParts;
      if (l.missingRoomParts && l.missingRoomParts.some(Boolean)) items[items.length - 1].missingRoomParts = l.missingRoomParts;
    });
    items.forEach(function (it) {
      if (it.event) { it.start = toMin(it.event.start); it.end = toMin(it.event.end); }
    });
    extra.forEach(function (point) {
      if (!point.startOnly) return;
      var hits = items.filter(function (it) { return it.start <= point.start && point.start < it.end; });
      if (hits.length !== 1) return;
      var base = hits[0];
      point.overlapTime = fromMin(base.start) + "–" + fromMin(base.end);
      // Сворачиваем только однозначное совпадение с обычной парой. Прежнее время
      // остаётся на карточке. Другой предмет и мероприятия не отменяют урок.
      if (point.uncertain || zamena.ocr_ok !== true || zamena.ocr_uncertain || zamena.ocr_group_doubt ||
          zamena.week_doubt || zamena.load_failed || zamena.retained_previous || zamena.manual_outdated ||
          base.uncertain || base.event || base.block.charAt(0) !== "b" || base.lessons.length > 2 ||
          !point.room || point.room === "?" || /-\?$/.test(point.room) || base.room !== point.room ||
          base.subject !== point.subject || extra.some(function (other) {
            return other !== point && other.start >= base.start && other.start < base.end;
          })) return;
      point.usualStart = base.start;
      point.teacher = base.teacher;
      items.splice(items.indexOf(base), 1);
    });
    items = items.concat(extra);
    items.sort(function (a, b) { return a.start - b.start; });
    items.forEach(function (it) {
      it.startText = fromMin(it.start);
      it.endText = it.startOnly ? "" : fromMin(it.end);
      delete it.block;
    });

    // Отменённые уроки, которые потом заменили другим предметом, отменой не считаем
    cancelled = mergeCancelled(cancelled.filter(function (c) { return !byLesson[c.n]; }), bells, wd);
    var agenda = applyManualCorrections({ date: date, weekday: wd, week: week, items: items, cancelled: cancelled,
      changed: selfStudy || cancelled.length > 0 || items.some(function (i) { return i.changed || i.maybeCancel; }) },zamena,bells);
    if (selfStudy) agenda.off = { kind: "selfStudy", reason: "День самоподготовки", until: date };
    return agenda;
  }

  function mergeCancelled(list, bells, wd) {
    var out = [];
    list.sort(function (a, b) { return a.n - b.n; }).forEach(function (c) {
      var t = lessonTime(bells, wd, c.n), last = out[out.length - 1];
      if (last && last.subject === c.subject && last.lessons[last.lessons.length - 1] === c.n - 1) {
        last.lessons.push(c.n);
        last.endText = fromMin(t.end);
      } else {
        out.push({ lessons: [c.n], subject: c.subject, teacher: c.teacher, room: c.room,
          startText: fromMin(t.start), endText: fromMin(t.end) });
      }
    });
    return out;
  }

  // Статус каждого урока относительно текущего времени (минуты от полуночи)
  function markNow(agenda, nowMin) {
    var nextFound = false;
    agenda.items.forEach(function (it) {
      if (it.startOnly && nowMin >= it.start) it.state = "started";
      else if (nowMin >= it.end) it.state = "past";
      else if (nowMin >= it.start) it.state = "now";
      else if (!nextFound) { it.state = "next"; nextFound = true; }
      else it.state = "later";
    });
    return agenda;
  }

  // Текущие дата и время в Ухте (Europe/Moscow)
  // В Москве всегда UTC+3 (переходов на летнее время нет с 2014 года) — считаем сдвигом, без Intl:
  // его первый вызов на слабом телефоне заметно подтормаживает загрузку
  function moscowNow(d) {
    var iso = new Date((d || new Date()).getTime() + 3 * 3600e3).toISOString();
    var h = +iso.slice(11, 13), m = +iso.slice(14, 16);
    return { date: iso.slice(0, 10), minutes: h * 60 + m, time: iso.slice(11, 16) };
  }

  // Иностранный язык подгруппы: «Иностранный язык (немецкий)» -> «немецкий», иначе null
  function langOf(subject) {
    var m = String(subject).match(/иностранн[^(]*\(([а-яё]+)\)/i);
    return m ? m[1].toLowerCase() : null;
  }

  // Оставить только пары своей языковой подгруппы. lang не выбран — всё как есть,
  // но у пар одного языка ставится item.langOnly (например, общий немецкий у всего 1 курса).
  function forLanguage(agenda, lang) {
    var items = [];
    agenda.items.forEach(function (it) {
      var subj = String(it.subject).split(" / "), teach = String(it.teacher || "").split(" / "),
        rooms = String(it.room || "").split(ROOM_SPLIT);
      var keep = subj.map(function (s, i) { return i; }).filter(function (i) {
        var l = langOf(subj[i]);
        return !lang || !l || l === lang;
      });
      if (!keep.length) return;
      var pick = function (arr) {
        return arr.length === subj.length ? keep.map(function (i) { return arr[i]; }).join(" / ") : arr.join(" / ");
      };
      var copy = Object.assign({}, it, { subject: pick(subj), teacher: pick(teach), room: pick(rooms) });
      if (it.changedParts) {
        copy.changedParts = keep.map(function (i) { return it.changedParts[i]; });
        copy.changed = copy.changedParts.some(Boolean);
      }
      if (it.missingRoomParts) {
        copy.missingRoomParts = keep.map(function (i) { return !!it.missingRoomParts[i]; });
        if (copy.missingRoomParts.every(Boolean)) {
          copy.roomUnspecified = true;
          copy.room = "";
        }
      }
      var langs = keep.map(function (i) { return langOf(subj[i]); });
      copy.langOnly = !lang && subj.length === 1 && langs[0] ? langs[0] : null;
      copy.lang = langs.filter(Boolean)[0] || null;
      items.push(copy);
    });
    return Object.assign({}, agenda, { items: items });
  }

  // ---------- общее для сайта и бота домашки (бот берёт этот файл прямо с сайта — правки доходят до него сами) ----------

  // Строки распоряжения для одной группы (файл распоряжения один на весь техникум)
  function zamenaForGroup(z, group) {
    if (!z || z.load_failed) return z || null;
    var all = z.all_changes, mine = all ? (all[group] || []) : [];
    // Уверенно относим ошибку только к чужой группе, когда она отмечена в её строке.
    // Общий флаг без таких строк мог появиться из-за неполного разбора таблицы.
    var unscoped = z.ocr_uncertain && !Object.keys(all || {}).some(function (g) {
      return Array.isArray(all[g]) && all[g].some(function (c) { return c && c.uncertain; });
    });
    var missingRows = !z.po_raspisaniyu && !mine.length &&
      Array.isArray(z.groups_in_order) && z.groups_in_order.indexOf(group) >= 0;
    return Object.assign({}, z, {
      changes: mine,
      manual_group: group,
      manual_corrections: (z.manual_corrections || {})[group] || [],
      // не по всем строкам распознана группа (или название группы прочитано криво — строка может быть чьей угодно),
      // номер недели под сомнением, или в файле нет разбивки по группам
      ocr_uncertain: !all || !!all["?"] || !!z.ocr_group_doubt || !!z.week_doubt || !!z.manual_outdated ||
        !!z.retained_previous || !!unscoped || missingRows || mine.some(function (c) { return c.uncertain; })
    });
  }

  // День группы целиком: в каникулы и на практике (off — Calendar.dayOff) — только строки замен,
  // после конца семестра (validTo — data/groups/index.json: valid_to) — ничего (ag.expired)
  function groupDay(date, schedule, bells, z, off, validTo) {
    var ag = build(date, off ? Object.assign({}, schedule, { days: {} }) : schedule, bells, z);
    ag.off = ag.off || off || null;
    if (off && !(z && z.changes && z.changes.length)) { ag.items = []; ag.cancelled = []; }
    if (validTo && date > validTo) { ag.items = []; ag.cancelled = []; ag.expired = true; }
    return ag;
  }

  // Коротко, одной строкой (ответ бота «какие пары»): «Химия, Физика (возможно, отменена).» и пометки
  function roomNotice(it) {
    if (!it.roomUnspecified && it.missingRoomParts && it.missingRoomParts.some(Boolean)) {
      var subjects = String(it.subject).split(" / ").filter(function (_, i) { return it.missingRoomParts[i]; });
      return subjects.join(" / ") + ": кабинет не указан — возможен дистант. Уточните у преподавателя.";
    }
    if (!it.roomUnspecified) return "";
    if (it.event || /^\s*мероприятие(?:\s|\(|:|$)/i.test(it.subject)) return "Место мероприятия не указано — уточните у организатора.";
    return "В распоряжении кабинет не указан — возможен дистант. Уточните у преподавателя.";
  }

  function timeNotice(it) {
    if (!it.startOnly) return "";
    if (it.usualStart != null) return "По расписанию " + it.overlapTime + ". В распоряжении указано только начало в " + it.startText + ". Уточните время у преподавателя.";
    if (it.overlapTime) return "Начало в " + it.startText + " совпадает с занятием " + it.overlapTime + ". Уточните время у преподавателя.";
    return "Указано только начало в " + it.startText + ".";
  }
  function shortText(ag, z) {
    if (ag.expired) return "расписания нового семестра на сайте пока нет — смотрите на сайте техникума.";
    var parts = [];
    ag.items.forEach(function (it) {
      if (/Разговоры о важном/i.test(it.subject)) return;
      var s = it.event ? it.subject + (it.event.name ? ": " + it.event.name : "") + " (" + it.startText + "–" + it.endText + ", " +
        (it.event.dress === "yes" ? "парадная форма обязательна" : "парадная форма не требуется") + (it.room ? ", " + it.room : "") + ")" : it.subject;
      if (it.startOnly) s += " (" + timeNotice(it).replace(/\.$/, "") + ")";
      s += (it.maybeCancel ? " (возможно, отменена)" : "") +
        (roomNotice(it) ? " (" + (it.missingRoomParts || it.event || /^\s*мероприятие(?:\s|\(|:|$)/i.test(it.subject) ? roomNotice(it) : "кабинет не указан — возможен дистант, уточните у преподавателя") + ")" : "");
      if (parts.indexOf(s) < 0) parts.push(s);
    });
    var unverified = !!(z && (z.load_failed || z.ocr_uncertain || !z.ocr_ok));
    if (unverified) {
      var warning = "Актуальные замены не подтверждены. ";
      if (!parts.length) return warning + "По доступным данным занятия не отображаются, но это не подтверждает отмену пар. Проверьте распоряжение: https://raspisanie-utgt.github.io/";
      var reason = z.load_failed ? "Не удалось загрузить замены. Проверьте сайт" : "Замены распознаны неуверенно — сверьтесь с картинкой на сайте";
      return warning + "Предварительный список (может быть неполным): " + parts.join(", ") + ". " + reason + ": https://raspisanie-utgt.github.io/";
    }
    if (!parts.length) return "пар нет" + (ag.off ? " — " + ag.off.reason : ag.weekday === 7 ? " — воскресенье" : "") + ".";
    return parts.join(", ") + ".";
  }

  // Данные давно не обновлялись (ежечасная проверка встала): «31.10 в 15:49» или "".
  // Днём проверка раз в час — тревога через 3 часа; ночью проверок нет (21:47–6:47) — через 12 часов.
  function staleSince(status, now) {
    var st = status || {}, at = st.checked_at && Date.parse(st.checked_at);
    if (!at) return "";
    var hours = ((now || new Date()) - at) / 36e5, h = moscowNow(now).minutes / 60;
    if (hours <= (h >= 9 && h < 22 ? 3 : 12)) return "";
    return st.checked_at.slice(8, 10) + "." + st.checked_at.slice(5, 7) + " в " + st.checked_at.slice(11, 16);
  }

  // Учебный год даты: 2026 — с 20 августа 2026 по 19 августа 2027 (в конце августа выбирают группу уже на новый год)
  function studyYear(date) {
    var y = +date.slice(0, 4), md = date.slice(5);
    return md >= "08-20" ? y : y - 1;
  }
  // Группа через years учебных лет: «11-А» -> «21-А» (первая цифра — курс); после 4 курса — null (выпуск)
  function promote(group, years) {
    var m = /^([1-9])(\d-.+)$/.exec(String(group || ""));
    if (!m || years <= 0) return m ? group : null;
    var course = +m[1] + years;
    return course <= 4 ? course + m[2] : null;
  }

  // BOT_API — версия того, чем пользуется бот домашки (dz-bot/bot.gs): zamenaForGroup, groupDay, shortText, staleSince.
  // Поменяли их вид — поднять версию и поправить бота (тест «договор с ботом» в tests/agenda.test.js напомнит).
  var api = { BOT_API: 1, langOf: langOf, forLanguage: forLanguage, build: build, zamenaForGroup: zamenaForGroup, groupDay: groupDay,
    createManualCorrection: createManualCorrection, applyManualCorrection: applyManualCorrection, manualEligible: manualEligible,
    shortText: shortText, roomNotice: roomNotice, timeNotice: timeNotice, staleSince: staleSince, studyYear: studyYear, promote: promote, weekNumber: weekNumber, markNow: markNow, moscowNow: moscowNow, isoWeekday: isoWeekday,
    addDays: addDays, humanDate: humanDate, lessonTime: lessonTime, CANCEL: CANCEL };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Agenda = api;
})(this);
