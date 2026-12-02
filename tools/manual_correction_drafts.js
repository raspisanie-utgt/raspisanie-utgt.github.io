// Prototype reducer; no transport, persistence, or publication side effects.
const { applyCorrection } = require("./manual_corrections");
function transition(state, event, context) {
  // event.actor and context.owner must be provided by the trusted transport/configuration.
  // This is a pure reducer; the transport must persist under a lock/CAS before publishing.
  if (!event || !context || !/^[1-9]\d*$/.test(String(context.owner || "")) ||
      String(event.actor) !== String(context.owner) || String(event.peer) !== String(context.owner)) {
    throw new Error("Owner private chat only");
  }
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(event.eventId || "") ||
      !Number.isSafeInteger(context.now)) throw new Error("Invalid event");
  if (state && (state.seen || []).includes(event.eventId)) return {state, effect:null, duplicate:true};
  const next=JSON.parse(JSON.stringify(state || {draft:null,seen:[]}));
  next.seen.push(event.eventId);
  if (event.action === "preview") {
    if (next.draft && next.draft.status==="pending" && context.now < next.draft.expiresAt) throw new Error("Cancel existing draft first");
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(event.draftId || "")) throw new Error("Invalid draft ID");
    if (!event.patch || event.patch.id !== event.draftId) throw new Error("Draft ID mismatch");
    applyCorrection(context.order,event.patch);
    next.draft={id:event.draftId,patch:JSON.parse(JSON.stringify(event.patch)),status:"pending",expiresAt:context.now+600000};
    return {state:next,effect:null};
  }
  const draft=next.draft;
  if (!draft || draft.id !== event.draftId || draft.status !== "pending") throw new Error("No matching pending draft");
  if (context.now >= draft.expiresAt) throw new Error("Draft expired; preview again");
  if (event.action === "cancel") {
    draft.status="cancelled";
    return {state:next,effect:null};
  }
  if (event.action !== "confirm") throw new Error("Unknown action");
  const order=applyCorrection(context.order,draft.patch);
  // Caller must durably commit the approved patch and this state together; do not write raw OCR.
  draft.status="confirmed";
  return {state:next,effect:{kind:"commit-confirmed-patch",patch:JSON.parse(JSON.stringify(draft.patch))},previewOrder:order};
}
module.exports = { transition };
