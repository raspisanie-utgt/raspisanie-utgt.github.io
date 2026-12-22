"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../site/agenda.js");
const T = require("../site/teacher-tools.js")(A);

const day = "2026-12-22";
const ordinary = { group: "11-А", subject: "История", room: "2-10",
  lessons: [1, 2], start: 540, end: 630, startText: "09:00", endText: "10:30" };
const other = { ...ordinary, group: "11-С" };
const late = { ...ordinary, lessons: [5, 6], start: 770, end: 860, startText: "12:50", endText: "14:20" };
const order = { ocr_ok: true, all_changes: {} };

test("Изменения различают перенос, кабинет, снятие и добавление по каждой группе потока", () => {
  const alt = { ...other, room: "1-25" };
  assert.deepEqual(T.changes([ordinary, other], [other, ordinary]), []);
  const rows = T.changes([ordinary, other], [late, alt]);
  assert.deepEqual(rows.map(x => [x.group, x.kind]), [["11-С", "Другой кабинет"], ["11-А", "Перенос"]]);
  assert.equal(rows[1].before.room, "2-10");
  assert.equal(rows[1].after.start, 770);
  assert.deepEqual(T.changes([ordinary], [other]).map(c => c.kind).sort(), ["Добавлено", "Снято"].sort());
  assert.equal(T.changes([ordinary], [{ ...ordinary, roomUnspecified: true }])[0].kind, "Кабинет не указан");
  assert.equal(T.changes([ordinary], [{ ...ordinary, maybeCancel: true }])[0].kind, "Под вопросом");
  assert.ok(T.changes([ordinary, late], [{ ...late, start: 990 }]).every(c => c.kind !== "Перенос"));
});
test("Различаем спаренную запись, половину пары, поток и возможное занятие", () => {
  const joined = { ...ordinary, lessons: [1, 2, 3, 4], end: 730, endText: "12:10" };
  const load = T.workload([{ date: day, entries: [joined, other, { ...ordinary, guessed: true }, { ...late, guessed: true }] },
    { date: "2026-12-23", entries: [{ ...ordinary, lessons: [0] }, { ...ordinary, lessons: [1] }, late] }]);
  assert.deepEqual([load.pairs, load.hours, load.possible, load.special, load.gaps], [3, 7, 2, 1, 1]);
  assert.equal(load.days[0].finish, "14:20");
  assert.deepEqual(load.days[1].gaps, [{ from: "10:30", to: "12:50" }]);
  assert.equal(T.workload([{ entries: [{ ...ordinary, lessons: [] }] }]).extra, 1);
});
test("Переход между корпусами только при известных местах и времени", () => {
  const dir = { buildings: { "1": {}, "2": {} }, aliases: { "акт. зал": "1-34" } };
  const a = { ...ordinary, rooms: ["2-10"] }, b = { ...late, start: 640, rooms: ["акт. зал"] };
  assert.deepEqual(T.walk(a, b, dir), { from: "2", to: "1", minutes: 10 });
  for (const extra of [{ rooms: [] }, { rooms: ["1-?"] }, { rooms: ["2-15"] }, { rooms: ["1-8", "2-15"] },
    { guessed: true }, { start: 600 }, { missingRoomGroups: ["11-С"] }]) {
    assert.equal(T.walk(a, { ...b, ...extra }, dir), null);
  }
});
test("Кабинеты учитывают обе подгруппы, даже частичную занятость, звонки и границы пары", () => {
  const bells = { lesson_minutes: 45, monday: { pairs: { 1: ["09:20", "10:50"] } }, other_days: { pairs: { 1: ["09:00", "10:30"] } } };
  const slot = T.slots(bells, day)[0];
  assert.equal(T.slots(bells, "2026-12-21")[0].start, 560);
  assert.equal(slot.start, 540);
  const known = ["1-8", "1-20", "1-14", "2-10", "2-15", "2-2", "2-7"];
  const dir = { rooms: Object.fromEntries([...known, "1-9"].map(n => [n, "этаж"])) };
  const all = [{ schedule: { days: { 1: known.map(room => ({ room })) } } }];
  const items = [{ ...ordinary, end: 585, room: "1-14 / 2-15" }, { ...ordinary, start: 585 }, { ...ordinary, room: "2-2", start: 630 },
    { ...ordinary, room: "", roomUnspecified: true }, { ...ordinary, room: "2-7", end: 540 }];
  const result = T.available(dir, all, [{ items }], slot, "");
  assert.equal(result.missing, 1);
  assert.deepEqual(result.free, ["1-8", "2-2", "2-7"]);
  assert.deepEqual(T.available(dir, all, [{ items }], slot, "1").free, ["1-8"]);
  assert.deepEqual(T.available(dir, all, [{ items: [...items, { ...ordinary, room: "2-?" }] }], slot, "").free, ["1-8"]);
});
test("Первая проверка и чужая правка проходят тихо, своя и её откат приходят по одному разу", () => {
  const changes = T.changes([ordinary], [late]);
  const check = (seen, data, z = order) => T.updateWatch(seen, [{ date: day, z, changes: data }], day);
  const first = check({}, [], null);
  assert.deepEqual(first.alerts, []);
  assert.deepEqual(check({}, changes).alerts, []);
  const updated = check(first.seen, changes);
  assert.deepEqual(updated.alerts, [day]);
  assert.deepEqual(check(updated.seen, changes, { ...order, all_changes: { "21-С": [] } }).alerts, []);
  const reversed = check(updated.seen, [], { po_raspisaniyu: true });
  assert.deepEqual(reversed.alerts, [day]);
  assert.deepEqual(check(reversed.seen, []).alerts, []);
});
test("Исчезновение файла, сбой OCR и ошибку сети нельзя принять за отмену или откат", () => {
  const previous = { [day]: T.signature(T.changes([ordinary], [])) };
  for (const z of [null, { load_failed: true }, { ocr_ok: false }, { ...order, retained_previous: true },
    { ...order, week_doubt: true }, { ...order, all_changes: { "?": [] } }, { ...order, ocr_uncertain: true },
    { ...order, all_changes: { "11-А": [{ uncertain: true }] } }]) {
    const updated = T.updateWatch(previous, [{ date: day, z, entries: [ordinary], changes: [] }], day);
    assert.deepEqual(updated, { seen: previous, alerts: [] });
  }
});
