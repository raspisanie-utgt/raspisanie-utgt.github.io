// node --test tests/agenda.test.js
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const A = require("../site/agenda.js");

const root = path.join(__dirname, "..");
const schedule = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/data/groups/11a.json"), "utf8"));
const bells = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/data/bells.json"), "utf8"));
test("Проверенный день самоподготовки заменяет весь обычный день без выдуманного времени", () => {
  const date = "2026-10-28";
  const row = { lessons: [], time: null, subject: "День самоподготовки", room: "", uncertain: false };
  const z = { ocr_ok: true, checked_by_hand: true, changes: [row] };
  const base = A.build(date, schedule, bells, null);
  assert.ok(base.items.length);
  const ag = A.groupDay(date, schedule, bells, z, null);
  assert.strictEqual(ag.items.length, 0);
  assert.deepStrictEqual(ag.cancelled, []);
  assert.ok(ag.changed);
  assert.match(A.shortText(ag, z), /день самоподготовки/i);
  for (const flags of [{ ocr_ok: false }, { checked_by_hand: false }, { ocr_uncertain: true },
    { manual_outdated: true }, { changes: [{ ...row, uncertain: true }] }, { changes: [{ ...row, subject: "Самоподготовка?" }] }]) {
    assert.deepStrictEqual(A.build(date, schedule, bells, { ...z, ...flags }).items, base.items);
  }
});
const brief = (ag) => ag.items.map((i) => `${i.startText}-${i.endText} ${i.subject} ${i.room}${i.changed ? " *" : ""}`);

test("№100, 41-С: одно начало в 12:00, обычное время доступно, окончание не выдумывается", () => {
  const subject = "Транспортная безопасность";
  const base = { lessons: [3, 4], subject, room: "1-24", teacher: "Баева Н.В." };
  const timetable = { days: { 4: [base, { ...base, lessons: [5, 6], subject: "Охрана труда" },
    { ...base, lessons: [7, 8], subject: "МДК" }] } };
  const point = { lessons: [], time: "12:00", subject, room: "1-24" };
  const z = { ocr_ok: true, changes: [point, { lessons: [7, 8], subject: A.CANCEL }] };
  const day = A.build("2026-12-17", timetable, bells, z);
  assert.deepStrictEqual(day.items.map(i => i.subject), [subject, "Охрана труда"]);
  const item = day.items[0];
  assert.deepStrictEqual([item.startText, item.endText, item.teacher, item.room], ["12:00", "", base.teacher, "1-24"]);
  assert.match(A.timeNotice(item), /10:40–12:10/);
  assert.match(A.shortText(day, z), /12:00/);
  assert.ok(!A.shortText(day, z).includes("12:45"));
  assert.equal(day.cancelled[0].subject, "МДК");
  assert.equal(A.markNow(day, 721).items[0].state, "started");
  assert.ok(!A.manualEligible(item));
  assert.equal(A.build("2026-12-17", timetable, bells).items[0].startText, "10:40");
  for (const flag of ["load_failed", "retained_previous", "manual_outdated", "ocr_uncertain", "week_doubt", "ocr_group_doubt"]) {
    const doubtful = A.build("2026-12-17", timetable, bells, { ...z, [flag]: true });
    assert.equal(doubtful.items[0].startText, "10:40", flag);
  }
  for (const change of [{ room: "1-15" }, { room: "" }, { subject: "Консультация" },
    { time: "12:10" }, { uncertain: true }, { event: { start: "12:00", end: "12:40" } }]) {
    const other = A.build("2026-12-17", timetable, bells, { changes: [{ ...point, ...change }] });
    assert.equal(other.items.length, 4, JSON.stringify(change));
    assert.equal(other.items[0].startText, "10:40");
  }
});

test("№99, 11-П: отмена 3–5 сохраняет урок 6, мероприятие в 14:00 не получает фиктивный интервал", () => {
  const timetable = { days: { 3: [
    { lessons: [3, 4], subject: "История", room: "2-10" },
    { lessons: [5, 6], subject: "Физика", room: "2-5" }
  ] } };
  const day = A.build("2026-12-16", timetable, bells, { changes: [
    { lessons: [3, 4, 5], subject: A.CANCEL },
    { lessons: [], time: "14:00", subject: "Мероприятие", room: "1-34" },
    { lessons: [7, 8], subject: "Физика", room: "2-5" }
  ] });
  assert.deepStrictEqual(day.items.map(i => i.lessons), [[6], [], [7, 8]]);
  assert.deepStrictEqual(day.items.map(i => i.endText), ["14:20", "", "16:00"]);
  assert.match(A.timeNotice(day.items[1]), /13:35–14:20/);
  assert.equal(A.markNow(day, 845).items[1].state, "started");
  assert.equal(A.markNow(day, 875).items[2].state, "now");
});

test("день самоподготовки снимает обычные пары только при однозначном распоряжении", () => {
  const row = { subject: "День самоподготовки", lessons: [], time: null, room: "" };
  const z = { changes: [row], ocr_ok: true };
  const day = changes => A.groupDay("2026-10-26", schedule, bells, changes, null);
  const ag = day(z);
  assert.deepStrictEqual(ag.items, []);
  assert.strictEqual(ag.off.reason, row.subject);
  assert.match(A.shortText(ag, z), /День самоподготовки/);
  const baseline = brief(day(null));
  assert.ok(baseline.length > 0);
  for (const extra of [{ ocr_ok: false }, { ocr_uncertain: true }, { load_failed: true },
    { retained_previous: true }, { week_doubt: true }, { manual_outdated: true },
    { ocr_group_doubt: true }, { po_raspisaniyu: true }, { changes: [{ ...row, uncertain: true }] },
    { changes: [row, { ...row, subject: "Математика" }] }]) {
    const unsafe = day({ ...z, ...extra });
    assert.deepStrictEqual(brief(unsafe), baseline);
    assert.ok(!unsafe.off);
  }
});

test("понедельник 26.10 без замен", () => {
  assert.deepStrictEqual(brief(A.build("2026-10-26", schedule, bells, null)), [
    "08:30-09:15 Разговоры о важном ",
    "09:20-10:50 Информатика 1-25",
    "11:00-12:30 Математика 1-8",
    "13:10-14:40 География 2-7",
  ]);
});

test("понедельник: строка «8-30» в заменах — это «Разговоры о важном», а не вторая карточка", () => {
  const z = (subject, room) => ({ changes: [{ lessons: [], time: "08:30", subject, room, uncertain: false }] });
  const ag = A.build("2026-11-02", schedule, bells, z("Разговоры о важном", "1-25"));
  assert.deepStrictEqual(brief(ag).slice(0, 2), ["08:30-09:15 Разговоры о важном 1-25 *", "09:20-10:50 Информатика 1-25"]);
  const off = A.build("2026-11-02", schedule, bells, z("Отменить", ""));
  assert.strictEqual(off.items[0].subject, "Информатика");
  assert.deepStrictEqual(off.cancelled.map((c) => c.subject), ["Разговоры о важном"]);
});

test("пятница, 3-я пара: 1-я неделя История, 2-я неделя Литература (на всю пару)", () => {
  const w1 = A.build("2026-10-23", schedule, bells, null);
  const w2 = A.build("2026-10-30", schedule, bells, null);
  assert.deepStrictEqual([w1.week, w2.week], [1, 2]);
  assert.deepStrictEqual(brief(w1).slice(2), ["12:50-14:20 История 2-10"]);
  assert.deepStrictEqual(brief(w2).slice(2), ["12:50-14:20 Литература 2-18"]);
});

test("суббота, 3-я пара по неделям", () => {
  assert.deepStrictEqual(brief(A.build("2026-10-31", schedule, bells, null)).slice(2), ["12:50-14:20 Физика 2-5"]);
  assert.deepStrictEqual(brief(A.build("2026-11-07", schedule, bells, null)).slice(2), ["12:50-14:20 Математика 1-8"]);
});

test("номер недели: от опорной даты, через Новый год, и из распоряжения", () => {
  const wk = (d, z) => A.weekNumber(d, schedule, z || null);
  assert.deepStrictEqual(["2026-10-19", "2026-10-25", "2026-10-26", "2026-11-02", "2026-12-28", "2027-01-04"].map((d) => wk(d)),
    [1, 1, 2, 1, 1, 2]);
  assert.strictEqual(wk("2026-10-27", { title: "Вторник, 2-я неделя" }), 2);
  assert.strictEqual(wk("2026-10-27", { title: "Вторник, 1-я неделя" }), 1); // распоряжение важнее расчёта
  assert.strictEqual(wk("2026-10-27", { title: "" }), 2);
});

test("суббота 24.10 с реальными заменами", () => {
  const z = { changes: [
    { lessons: [1, 2], subject: "Математика", room: "1-8" },
    { lessons: [5, 6], subject: "Химия", room: "2-7" },
    { lessons: [7, 8], subject: "Биология", room: "2-7" },
  ] };
  const ag = A.build("2026-10-24", schedule, bells, z);
  assert.deepStrictEqual(brief(ag), [
    "09:00-10:30 Математика 1-8 *",
    "10:40-12:10 Обществознание 2-10",
    "12:50-14:20 Химия 2-7 *",
    "14:30-16:00 Биология 2-7 *",
  ]);
  assert.strictEqual(ag.items[0].was, "Химия");
  assert.ok(ag.changed);
});

test("отмена урока попадает в список отменённых", () => {
  const ag = A.build("2026-10-27", schedule, bells, { changes: [{ lessons: [3, 4], subject: "Отменить", room: "" }] });
  assert.deepStrictEqual(brief(ag), ["09:00-10:30 Литература 2-18", "12:50-14:20 История 2-10"]);
  assert.deepStrictEqual(ag.cancelled.map((c) => `${c.subject} ${c.startText}-${c.endText}`), ["Физика 10:40-12:10"]);
});

test("замена с тем же предметом и кабинетом не считается изменением", () => {
  const ag = A.build("2026-10-26", schedule, bells, { changes: [{ lessons: [0], subject: "Разговоры о важном", room: "1-25" }] });
  assert.strictEqual(ag.items[0].room, "1-25");
  assert.strictEqual(ag.items[0].changed, true); // кабинет появился — это новая информация
  const same = A.build("2026-10-26", schedule, bells, { changes: [{ lessons: [1, 2], subject: "Информатика", room: "1-25" }] });
  assert.strictEqual(same.changed, false);
});

test("статусы идёт/далее", () => {
  const ag = A.markNow(A.build("2026-10-27", schedule, bells, null), 11 * 60);
  assert.deepStrictEqual(ag.items.map((i) => i.state), ["past", "now", "next"]);
});

test("воскресенье пустое, московская дата считается верно", () => {
  assert.strictEqual(A.build("2026-11-01", schedule, bells, null).items.length, 0);
  const now = A.moscowNow(new Date("2026-10-26T21:30:00Z"));
  assert.deepStrictEqual([now.date, now.time], ["2026-10-27", "00:30"]);
});

test("языковая подгруппа: чужой язык скрывается, подгруппы «А / Б» делятся", () => {
  const ag = { items: [
    { subject: "Иностранный язык (немецкий)", teacher: "Хаменева И.И.", room: "1-14" },
    { subject: "Иностранный язык (английский) / Иностранный язык (немецкий)", teacher: "Баякчан Л.А. / Хаменева И.И.", room: "2-15 / 1-14" },
    { subject: "Математика", teacher: "Трудова С.В.", room: "1-8" },
  ] };
  const en = A.forLanguage(ag, "английский").items;
  assert.deepStrictEqual(en.map((i) => [i.subject, i.teacher, i.room]), [
    ["Иностранный язык (английский)", "Баякчан Л.А.", "2-15"], ["Математика", "Трудова С.В.", "1-8"]]);
  const all = A.forLanguage(ag, null).items;
  assert.strictEqual(all.length, 3);
  assert.strictEqual(all[0].langOnly, "немецкий");
  assert.strictEqual(all[1].langOnly, null);
  assert.strictEqual(A.langOf("Иностранный язык в профессиональной деятельности (английский)"), "английский");
  assert.strictEqual(A.langOf("Русский язык"), null);
});

test("неуверенная отмена: пара не исчезает, а помечена «возможно, отменена»", () => {
  const z = (uncertain) => ({ changes: [{ lessons: [1, 2], time: null, subject: "Отменить", room: "", uncertain }] });
  const sure = A.build("2026-10-26", schedule, bells, z(false));
  assert.ok(!sure.items.some((i) => i.subject === "Информатика"));
  assert.deepStrictEqual(sure.cancelled.map((c) => c.subject), ["Информатика"]);
  const maybe = A.build("2026-10-26", schedule, bells, z(true));
  const it = maybe.items.find((i) => i.subject === "Информатика");
  assert.ok(it && it.maybeCancel && it.uncertain);
  assert.deepStrictEqual(maybe.cancelled, []);
});

test("заголовок распоряжения с сомнительной неделей (week_doubt) — неделя по расчёту", () => {
  assert.strictEqual(A.weekNumber("2026-10-27", schedule, { title: "Вторник, 1-я неделя", week_doubt: true }), 2);
});

test("общее с ботом домашки: groupDay и shortText", () => {
  const z = A.zamenaForGroup({ all_changes: { "11-А": [{ lessons: [1, 2], time: null, subject: "Отменить", room: "", uncertain: true }] }, ocr_ok: true }, "11-А");
  const ag = A.groupDay("2026-10-26", schedule, bells, z, null, "2027-01-11");
  assert.strictEqual(A.shortText(ag, z), "Актуальные замены не подтверждены. Предварительный список (может быть неполным): Информатика (возможно, отменена), Математика, География. Замены распознаны неуверенно — сверьтесь с картинкой на сайте: https://raspisanie-utgt.github.io/");
  const holiday = A.groupDay("2026-11-04", schedule, bells, null, { kind: "holiday", reason: "День народного единства" }, "2027-01-11");
  assert.strictEqual(A.shortText(holiday, null), "пар нет — День народного единства.");
  const after = A.groupDay("2027-01-12", schedule, bells, null, null, "2027-01-11");
  assert.ok(after.expired && /нового семестра/.test(A.shortText(after, null)));
});

test("данные давно не обновлялись", () => {
  const st = { checked_at: "2026-10-31T15:49+03:00" };
  assert.strictEqual(A.staleSince(st, new Date("2026-10-31T17:00:00+03:00")), "");
  assert.strictEqual(A.staleSince(st, new Date("2026-10-31T19:30:00+03:00")), "31.10 в 15:49");
  assert.strictEqual(A.staleSince({ checked_at: "2026-10-31T21:47+03:00" }, new Date("2026-11-01T07:30:00+03:00")), "");  // ночь — проверок нет
});

test("замена у одной языковой подгруппы не стирает пару другой", () => {
  const sch = { days: { "2": [{ lessons: [1, 2], subject: "Иностранный язык (английский) / Иностранный язык (немецкий)", teacher: "Баякчан Л.А. / Хаменева И.И.", room: "2-15 / 1-14" }] } };
  const z = { changes: [{ lessons: [1, 2], time: null, subject: "Иностранный язык (английский)", room: "2-12", uncertain: false }] };
  const ag = A.build("2026-10-27", sch, bells, z);
  assert.strictEqual(ag.items[0].subject, "Иностранный язык (английский) / Иностранный язык (немецкий)");
  assert.strictEqual(ag.items[0].room, "2-12 / 1-14");
  const de = A.forLanguage(ag, "немецкий").items[0], en = A.forLanguage(ag, "английский").items[0];
  assert.deepStrictEqual([de.subject, de.teacher, de.room], ["Иностранный язык (немецкий)", "Хаменева И.И.", "1-14"]);
  assert.deepStrictEqual([en.subject, en.room], ["Иностранный язык (английский)", "2-12"]);
});

test("договор с ботом домашки: нужные ему функции на месте и того же вида", () => {
  // бот (dz-bot/bot.gs) берёт agenda.js прямо с сайта; поменяли это — поднять BOT_API и поправить бота
  assert.strictEqual(A.BOT_API, 1);
  assert.deepStrictEqual(["zamenaForGroup", "groupDay", "shortText", "staleSince"].map((f) => typeof A[f]), ["function", "function", "function", "function"]);
  assert.deepStrictEqual([A.zamenaForGroup.length, A.groupDay.length, A.shortText.length, A.staleSince.length], [2, 6, 2, 2]);
});

test("новый учебный год: группа переходит на следующий курс", () => {
  assert.deepStrictEqual(["2026-09-01", "2027-01-15", "2027-08-19", "2027-08-20", "2027-12-31"].map(A.studyYear), [2026, 2026, 2026, 2027, 2027]);
  assert.strictEqual(A.promote("11-А", 1), "21-А");
  assert.strictEqual(A.promote("31-П", 1), "41-П");
  assert.strictEqual(A.promote("41-С", 1), null);  // выпуск
  assert.strictEqual(A.promote("11-Д", 2), "31-Д");
  assert.strictEqual(A.promote("21-Л", 0), "21-Л");
});


test("сбой OCR: предварительный список, а не подтверждённое расписание", () => {
  const z = A.zamenaForGroup({ocr_ok:false, all_changes:{}}, "11-А");
  const ag = A.groupDay("2026-10-26", schedule, bells, z, null, "2027-01-11");
  const answer = A.shortText(ag, z);
  assert.ok(answer.startsWith("Актуальные замены не подтверждены. Предварительный список"));
  assert.ok(answer.includes("Математика"));
  assert.match(A.shortText(ag, { load_failed: true }), /Не удалось загрузить замены/);
  for (const flag of ["manual_outdated", "retained_previous", "ocr_uncertain"]) {
    assert.ok(A.zamenaForGroup({ocr_ok:true, all_changes:{}, [flag]:true}, "11-А").ocr_uncertain);
  }
  const partial={ocr_ok:true,ocr_uncertain:true,all_changes:{"21-С":[{uncertain:true}]}};
  assert.equal(A.zamenaForGroup(partial,"11-А").ocr_uncertain,false);
  assert.equal(A.zamenaForGroup(partial,"21-С").ocr_uncertain,true);
  assert.ok(A.zamenaForGroup({...partial,groups_in_order:["21-С","11-А"]},"11-А").ocr_uncertain);
  assert.ok(A.zamenaForGroup({...partial,all_changes:{"11-А":[{uncertain:false}]}},"11-А").ocr_uncertain);
  assert.equal(A.zamenaForGroup({ocr_ok:true,all_changes:{},groups_in_order:[],manual_corrections:{}},"11-А").ocr_uncertain,false);
  assert.ok(answer.includes("https://raspisanie-utgt.github.io/"));
  for (const bad of [z, {load_failed:true}, {ocr_ok:true, ocr_uncertain:true}]) {
    const empty = A.shortText({items:[], weekday:4}, bad);
    assert.ok(empty.startsWith("Актуальные замены не подтверждены."));
    assert.ok(empty.includes("не подтверждает отмену пар"));
  }
  const verified = A.zamenaForGroup({ocr_ok:true, all_changes:{"11-А":[{lessons:[7,8], subject:"Иностранный язык (немецкий)", room:"1-14", uncertain:false}]}}, "11-А");
  const confirmed = A.shortText(A.groupDay("2026-12-10", schedule, bells, verified, null, "2027-01-11"), verified);
  assert.ok(confirmed.includes("немецкий"));
  assert.ok(!confirmed.includes("Предварительный список"));
});

test("понедельник: отдельное занятие в 09:00 не превращается в Разговоры о важном в 08:30", () => {
  const z = { changes: [
    { lessons: [0], time: "08:30", subject: "Отменить", room: "", uncertain: false },
    { lessons: [], time: "09:00", subject: "Общий курс железных дорог (ЭКЗАМЕН)", room: "2-12", uncertain: false }
  ] };
  const ag = A.build("2026-12-28", schedule, bells, z);
  assert.equal(ag.items.find(x => x.subject.includes("ЭКЗАМЕН")).startText, "09:00");
  assert.ok(!ag.items.some(x => x.startText === "08:30"));
  assert.equal(ag.cancelled[0].subject, "Разговоры о важном");
});
