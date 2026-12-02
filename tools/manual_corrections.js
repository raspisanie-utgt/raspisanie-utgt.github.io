// Pure, fail-closed substitution correction. No network, auth or persistence here.
// A trusted admin workflow must supply a confirmed correction. Source and row must match exactly.
function applyCorrection(order, correction) {
  function fail(message) { throw new Error(message); }
  function rowKey(row) {
    if (!row || !Array.isArray(row.lessons) || !row.lessons.length ||
        row.lessons.some((n, i) => !Number.isInteger(n) || n < 1 || n > 16 || (i > 0 && n <= row.lessons[i - 1])) ||
        typeof row.subject !== "string" || !row.subject.trim() || typeof row.room !== "string" ||
        !(row.time === null || typeof row.time === "string") || typeof row.uncertain !== "boolean") {
      fail("Invalid substitution row");
    }
    return JSON.stringify([row.lessons, row.subject, row.room, row.time, row.uncertain]);
  }
  if (!order || !correction || correction.date !== order.date ||
      !/^\d{4}-\d{2}-\d{2}$/.test(correction.date)) fail("Date mismatch");
  if (typeof correction.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(correction.id) ||
      typeof correction.reason !== "string" || !correction.reason.trim()) fail("Missing correction ID or reason");
  if (!Array.isArray(order.images) || !order.images.length ||
      order.images.some(x => !x || typeof x.sha1 !== "string" || !/^[0-9a-f]{40}$/i.test(x.sha1)) ||
      !Array.isArray(correction.sourceImages) ||
      JSON.stringify(order.images.map(x => x.sha1)) !== JSON.stringify(correction.sourceImages)) fail("Source changed; review again");
  const group = correction.group;
  if (typeof group !== "string" || !order.all_changes ||
      !Object.prototype.hasOwnProperty.call(order.all_changes, group) ||
      !Array.isArray(order.all_changes[group])) fail("Unknown group or no substitution");
  const before = rowKey(correction.before), after = rowKey(correction.after);
  if (before === after) fail("No change");
  if (correction.before.uncertain || correction.after.uncertain) fail("Uncertain row; requires separate review");
  if (correction.before.time !== correction.after.time) fail("Explicit time changes not supported");
  if (correction.before.time !== null && JSON.stringify(correction.before.lessons) !== JSON.stringify(correction.after.lessons)) fail("Explicit time needs manual review before moving lessons");
  const rows = order.all_changes[group];
  const matches = rows.map((r, i) => rowKey(r) === before ? i : -1).filter(i => i !== -1);
  if (matches.length !== 1) fail("Original row missing or ambiguous");
  const index = matches[0];
  const targets = new Set(correction.after.lessons);
  if (rows.some((r, i) => i !== index && r.lessons.some(n => targets.has(n)))) fail("Destination overlaps another substitution");
  const result = JSON.parse(JSON.stringify(order));
  const original = result.all_changes[group][index];
  result.all_changes[group][index] = Object.assign({}, original, {
    lessons: correction.after.lessons.slice(), subject: correction.after.subject,
    room: correction.after.room, time: correction.after.time, uncertain: correction.after.uncertain,
    manual_correction: {id: correction.id, reason: correction.reason}
  });
  return result;
}

module.exports = { applyCorrection };
