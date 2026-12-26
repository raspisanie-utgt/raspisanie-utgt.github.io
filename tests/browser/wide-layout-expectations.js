'use strict';
const A = require('../../site/agenda');
const C = require('../../site/calendar');

// Expected columns are bounded by viewport AND by published calendar/semester.
// This is an oracle for the layout test, not a change to the live timetable.
function expectedNextDates({ date, group, schedule, bells, calendar, validTo, width, mobile, getOrder = () => null }) {
  const capacity = mobile ? 0 : width >= 4200 ? 4 : width >= 3200 ? 3 : width >= 2200 ? 2 : 1;
  const dates = [];
  for (let i = 1; i <= 35 && dates.length < capacity; i++) {
    const day = A.addDays(date, i);
    if (A.isoWeekday(day) === 7) continue;
    const off = C.dayOff(day, calendar, group);
    const regular = A.groupDay(day, schedule, bells, null, off, validTo);
    if (regular.expired) break;
    const order = A.zamenaForGroup(getOrder(day), group);
    const actual = order ? A.groupDay(day, schedule, bells, order, off, validTo) : regular;
    const warning = order && !order.po_raspisaniyu && (order.load_failed || !order.ocr_ok || order.ocr_uncertain);
    if (regular.items.length || actual.items.length || warning) dates.push(day);
  }
  return dates;
}
module.exports = { expectedNextDates };
