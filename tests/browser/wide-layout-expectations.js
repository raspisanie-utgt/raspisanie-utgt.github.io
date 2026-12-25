'use strict';
const A = require('../../site/agenda');
const C = require('../../site/calendar');

// Expected columns are bounded by viewport AND by published calendar/semester.
// This is an oracle for the layout test, not a change to the live timetable.
function expectedNextDates({ date, group, schedule, bells, calendar, validTo, width, mobile }) {
  const capacity = mobile ? 0 : width >= 4200 ? 4 : width >= 3200 ? 3 : width >= 2200 ? 2 : 1;
  const dates = [];
  for (let i = 1; i <= 35 && dates.length < capacity; i++) {
    const day = A.addDays(date, i);
    if (A.isoWeekday(day) !== 7 && A.groupDay(day, schedule, bells, null, C.dayOff(day, calendar, group), validTo).items.length) dates.push(day);
  }
  return dates;
}
module.exports = { expectedNextDates };
