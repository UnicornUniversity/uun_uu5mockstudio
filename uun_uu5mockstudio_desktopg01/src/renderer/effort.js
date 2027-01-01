// How hard the model thinks about one request (reasoning effort), as in uuBookKit Studio and uuCourseKit Studio. Plain data and
// functions, imported by the main process too.

/** The levels the app offers, from the least. Codex has more ("ultra" hands parts over to other agents, "persistent" is for long-running
 *  work); they do not fit one request of the chat and are left out. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** The levels of `list` the app offers, in their order (names, or Codex's rows `{ effort }`). */
export const offeredEfforts = (list) => { const has = new Set((Array.isArray(list) ? list : []).map((x) => x?.effort ?? x)); return EFFORTS.filter((e) => has.has(e)); };
/** The effort to send: Economy is always low; anything unknown means none (the default of the user's Claude Code or Codex). */
export const effortFor = ({ economy = false, effort } = {}) => (economy ? "low" : EFFORTS.includes(effort) ? effort : undefined);

const LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
export const effortLabel = (e) => LABELS[e] ?? String(e ?? "");

const KEY = "uu5studio.effort";
const read = () => { try { const o = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
/** The level chosen for `model` ("" = Claude's default), remembered for each model; one that is not in `offered` is "" (the default). */
export const effortOf = (model, offered = null) => { const e = read()[model || "default"] ?? ""; return offered && !offered.includes(e) ? "" : e; };
export function rememberEffort(model, effort) {
  const o = read();
  if (effort) o[model || "default"] = effort; else delete o[model || "default"];
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* not remembered */ }
}
