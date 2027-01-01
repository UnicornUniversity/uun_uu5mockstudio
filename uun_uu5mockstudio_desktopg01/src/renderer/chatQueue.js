// Messages written while the agent works: they wait in a queue above the message field and go to the agent one after another, each as
// a request of its own once the one before it is done (as in uuBookKit Studio). The queue belongs to its conversation and is remembered.

const MAX = 20, KEY = "uu5studio.queue";

/** The queue as it was left: an app closed in the middle of the work loses no message. */
export function loadQueue() {
  try { const list = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(list) ? list.filter((q) => q?.id && q.chatId && typeof q.prompt === "string") : []; } catch { return []; }
}
/** Remembered without the data of the pictures: they are files of the project already. */
export function saveQueue(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.map((q) => ({ ...q, imgs: q.imgs.map(({ thumb, name, asset }) => ({ thumb, name, asset })), chips: q.chips.map(({ shot, ...c }) => c) })))); } catch { /* too large to remember: it stays in this window */ }
}
export const isFull = (list, chatId) => list.filter((q) => q.chatId === chatId).length >= MAX;
/** Back to the message field to be rewritten: a text, or a text with pictures that are still at hand. */
export const canEdit = (q) => !q.docs.length && !q.pages && !q.chips.length && !q.brief && q.imgs.every((i) => i.data);

/** Whether the next message may go by itself after a request that ended well: a proposed plan waits for the user (only a message of Plan mode goes on, it revises the plan and builds nothing). */
export function mayContinue(entries, next) {
  if (!next) return false;
  const last = [...entries].reverse().find((e) => ["user", "ai", "plan", "err"].includes(e.kind));
  if (!last || last.kind === "err") return false;
  return last.kind !== "plan" || last.state !== "proposed" || Boolean(next.plan);
}
