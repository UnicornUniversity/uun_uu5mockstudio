/**
 * Turns the tree collected from a screen (`uu5StringCollect.js`) into a uu5String that can be pasted into a document, and describes
 * what could not go in. Pure functions, no DOM.
 *
 * Rules: `<uu5string/>` prefix; numbers and booleans unquoted; data as `'<uu5json/>…'`; JSX in a prop as a nested `"<uu5string/>…"`;
 * strings in the quotes they do not contain (double, else single, else double with `\"`); children with text stay on one line exactly
 * as they are, children that are only elements go one per line.
 */
import { MDI_BASELINE, MDI_BASELINE_VERSION } from "./mdiBaseline.js";

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "source", "wbr", "col", "area"]);

export function quote(s) {
  s = String(s);
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes("'")) return `'${s}'`;
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

const escapeText = (s) => s.replace(/<(?=[A-Za-z/!])/g, "&lt;");
/**
 * A space at the edge of a text, next to a tag (`Zbývá <span>7 míst</span> za`), is trimmed by the uu5String parsers of documents;
 * written as `&nbsp;` it survives (uu5g05 renders the entity as a space). Spaces inside a text stay as they are.
 */
const keepEdgeSpaces = (s) => s.replace(/^[ \t\r\n]+(?=\S)/, "&nbsp;").replace(/(?<=\S)[ \t\r\n]+$/, "&nbsp;").replace(/^[ \t\r\n]+$/, "&nbsp;");

/** Adjacent texts merged (JSX splits `{" "}text` into two). */
/** The wrapper that marks a section behind authorization on a screen (only the app draws it): its content goes on, the wrapper does not. */
export const RESTRICTED_ATTR = "data-uu5mock-restricted";
const isRestrictedWrap = (n) => n?.t === "el" && n.host && n.name === "div" && n.props && RESTRICTED_ATTR in n.props;
function normalize(nodes = []) {
  const out = [];
  for (const n of nodes.flatMap((x) => (isRestrictedWrap(x) ? normalize(x.children) : [x]))) {
    if (!n) continue;
    if (n.t === "text") { if (n.v === "") continue; const last = out.at(-1); if (last?.t === "text") last.v += n.v; else out.push({ ...n }); }
    else out.push(n);
  }
  return out;
}


/**
 * Documents do not paint a `background` written in the `style` of a div or a Card (a gradient hero comes out white, its white text
 * invisible); `Uu5Bricks.Background` does. The export stays faithful to the components of the screen and does not rewrite them: it only
 * recognises a gradient or a dark solid colour in the style of a `div` / `Uu5Bricks.Card` so that `notesOf` can say the screen should use
 * `Uu5Bricks.Background` there. Translucent (glass), light and text-clip backgrounds are fine in a style.
 */
const BG_KEYS = ["background", "backgroundColor", "backgroundImage"];
const toHex = (v) => {
  v = v.trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (m) return "#" + (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase();
  m = /^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/i.exec(v);
  return m ? "#" + [m[1], m[2], m[3]].map((x) => Math.min(255, +x).toString(16).padStart(2, "0")).join("") : null;
};
const luminance = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
/**
 * Safety net for screens that paint with `style`: the gradient or dark colour is moved into a `Uu5Bricks.Background` around the element
 * (screens should use `Uu5Bricks.Background` themselves, see the Web templates; then nothing is rewritten). Only `div`s and
 * `Uu5Bricks.Card`s: wrapped, a button would turn into a full-width block. No `background="full"`: it puts the components inside into
 * their dark-mode grey. A Card cannot take a colour, so it becomes the Background (its margin and radius) with a padding div inside.
 */
function backgroundLift(n) {
  const isCard = n.name === "Uu5Bricks.Card";
  if (!(n.host && n.name === "div") && !isCard) return null;
  const st = n.props?.style?.$json;
  if (!st || typeof st !== "object" || st.backgroundClip === "text" || st.WebkitBackgroundClip === "text") return null;
  const key = BG_KEYS.find((k) => typeof st[k] === "string" && st[k].trim());
  if (!key) return null;
  const v = st[key].trim();
  if (/\btext\b|^(transparent|none|inherit|initial|unset)$/i.test(v)) return null;
  let attrs;
  if (/gradient\(/i.test(v)) {
    if (/rgba\(|hsla\(/i.test(v) && !/#[0-9a-f]{3,6}\b/i.test(v)) return null; // only translucent layers: nothing to show on its own
    attrs = { gradient: v };
  } else {
    const hex = toHex(v);
    if (!hex || luminance(hex) >= 0.5) return null; // light colours (white cards) render in the style as they are
    attrs = { color: hex };
  }
  const rest = { ...st }; for (const k of BG_KEYS) delete rest[k];
  if (isCard) {
    const p = n.props ?? {};
    const inner = { t: "el", name: "div", host: true, props: { style: { $json: { boxSizing: "border-box", padding: p.contentPadding ?? 0, ...rest } } }, children: n.children };
    return { attrs: { ...attrs, margin: p.margin ?? 0, borderRadius: p.borderRadius ?? "none" }, inner };
  }
  const props = { ...n.props }; if (Object.keys(rest).length) props.style = { $json: rest }; else delete props.style;
  const r = rest.borderRadius; // the Background paints the element now, so it takes the radius (and clips its content) too
  const round = r !== undefined && r !== null && !/^0(px|%)?$/.test(String(r)) ? { style: { $json: { borderRadius: r, overflow: "hidden" } } } : {};
  return { attrs: { ...attrs, margin: 0, borderRadius: "none", ...round }, inner: { ...n, props } };
}

export function createSerializer() {
  const stats = { components: 0, html: 0, jsxInData: 0, backgrounds: 0 };
  const names = new Set(), icons = new Set();
  const seeIcon = (v) => { if (typeof v === "string" && /^mdi-[a-z0-9-]+$/.test(v)) icons.add(v); }; // icon props, items of action lists, …

  const nested = (nodes) => {
    const list = normalize(nodes);
    if (list.every((n) => n.t === "text")) return list.map((n) => n.v).join("");
    return "<uu5string/>" + list.map((n) => node(n, "", true)).join("");
  };
  const data = (v) => {
    if (Array.isArray(v)) return v.map(data);
    if (v && typeof v === "object") {
      if (v.$nodes) { stats.jsxInData++; return nested(v.$nodes); }
      const o = {}; for (const k of Object.keys(v)) o[k] = data(v[k]); return o;
    }
    seeIcon(v);
    return v;
  };
  const attr = (v) => {
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (typeof v === "string") { seeIcon(v); return quote(v); }
    if (v && v.$json !== undefined) return quote("<uu5json/>" + JSON.stringify(data(v.$json)));
    if (v && v.$nodes) return quote(nested(v.$nodes));
    return quote(String(v));
  };
  function children(list, indent, inline) {
    const nodes = normalize(list);
    if (inline || nodes.some((n) => n.t === "text" && n.v.trim())) return nodes.map((n) => node(n, "", true)).join("");
    return "\n" + nodes.filter((n) => n.t !== "text").map((n) => indent + "  " + node(n, indent + "  ", false)).join("\n") + "\n" + indent;
  }
  function node(n, indent, inline) {
    if (n.t === "text") return keepEdgeSpaces(escapeText(n.v));
    const lift = backgroundLift(n);
    if (lift) {
      stats.components++; stats.backgrounds++; names.add("Uu5Bricks.Background");
      const a = Object.entries(lift.attrs).map(([k, v]) => ` ${k}=${attr(v)}`).join("");
      return `<Uu5Bricks.Background${a}>${children([lift.inner], indent, inline)}</Uu5Bricks.Background>`;
    }
    if (n.host) stats.html++; else { stats.components++; names.add(n.name); }
    const attrs = Object.entries(n.props ?? {}).map(([k, v]) => ` ${k}=${attr(v)}`).join("");
    const kids = normalize(n.children);
    if (!kids.length) return n.host && !VOID.has(n.name) ? `<${n.name}${attrs}></${n.name}>` : `<${n.name}${attrs}/>`;
    return `<${n.name}${attrs}>${children(kids, indent, inline)}</${n.name}>`;
  }
  const render = (nodes) => normalize(nodes).filter((n) => n.t !== "text" || n.v.trim()).map((n) => node(n, "", false)).join("\n");
  return { render, stats, names, icons };
}

/** `tree` = the result of `collectUu5Tree`. Returns `{ text, stats, notes }` (`notes`: what was left out or may not render, for the user). */
export function toUu5String(tree) {
  const s = createSerializer();
  const body = s.render(tree?.nodes ?? []);
  const stats = { ...s.stats, names: [...s.names].sort(), icons: [...s.icons].sort() };
  return { text: body ? `<uu5string/>\n${body}\n` : "", stats, notes: notesOf(tree?.report ?? {}, stats, tree?.missing ?? []) };
}

const times = (o) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
const list = (a, max = 6) => (a.length > max ? `${a.slice(0, max).join(", ")} and ${a.length - max} more` : a.join(", "));

export function notesOf(report, stats = {}, missing = []) {
  const notes = [];
  const fn = times(report.fn);
  if (fn.length) notes.push(`Left out functions (event handlers do not go into uu5String): ${list(fn)}.`);
  const closed = times(report.closed);
  if (closed.length) notes.push(`Left out closed dialogs: ${list(closed)}. Open one in the screen and copy again to include it.`);
  const unresolved = times(report.unresolved);
  if (unresolved.length) notes.push(`Not rendered, so left out: ${list(unresolved)}.`);
  if (report.renderProp) notes.push(`Left out ${report.renderProp} child render function${report.renderProp > 1 ? "s" : ""}.`);
  if (report.cssLost?.length) notes.push(`CSS that cannot be written inline (hover on components, nested selectors, missing rules): ${list(report.cssLost)}.`);
  if (report.hover) notes.push(`${report.hover} element${report.hover > 1 ? "s have" : " has"} a hover style (shadow, lift, …) that was left out: a uu5String cannot hold :hover. Use a component that has hover itself (Button, Link) or add it in the document.`);
  const newIcons = (stats.icons ?? []).filter((i) => !MDI_BASELINE.has(i.slice(4)));
  if (newIcons.length) notes.push(`Icons that a document may not show (not in Material Design Icons ${MDI_BASELINE_VERSION}, which documents may still load): ${list(newIcons)}. Pick older icons in the screen if they stay empty.`);
  if (stats.backgrounds) notes.push(`${stats.backgrounds} background${stats.backgrounds > 1 ? "s" : ""} (gradient or dark colour) written as Uu5Bricks.Background because a document does not paint a background from style. Use Uu5Bricks.Background in the screen itself to get the same look in the preview.`);
  if (stats.jsxInData) notes.push(`${stats.jsxInData} piece${stats.jsxInData > 1 ? "s" : ""} of JSX inside data written as nested uu5String; it may show as text.`);
  const skipped = times(report.skipped);
  if (skipped.length) notes.push(`Values that are not plain data were left out: ${list(skipped)}.`);
  if (missing.length) notes.push(`${missing.length} chosen component${missing.length > 1 ? "s are" : " is"} not rendered in the screen now.`);
  if (report.truncated) notes.push("The screen is too large: the result was cut off.");
  return notes;
}

/** One line for a toast. */
export function summaryOf(result, { scope = "screen" } = {}) {
  const what = scope === "screen" ? "The screen" : scope;
  const n = result.stats.components;
  const left = result.notes.length ? ` ${result.notes.length} note${result.notes.length > 1 ? "s" : ""} on what was left out.` : "";
  return `${what} copied as uu5String (${n} component${n === 1 ? "" : "s"}, ${Math.max(1, Math.round(result.text.length / 1024))} kB).${left}`;
}

/** Several collected trees (components marked in more screens) as one: nodes one after another, the reports added up. */
export function mergeTrees(trees) {
  const add = (a = {}, b = {}) => { const o = { ...a }; for (const [k, n] of Object.entries(b)) o[k] = (o[k] ?? 0) + n; return o; };
  return trees.reduce((m, t) => ({
    nodes: [...m.nodes, ...(t.nodes ?? [])],
    missing: [...m.missing, ...(t.missing ?? [])],
    report: {
      fn: add(m.report.fn, t.report?.fn), closed: add(m.report.closed, t.report?.closed), unresolved: add(m.report.unresolved, t.report?.unresolved), skipped: add(m.report.skipped, t.report?.skipped),
      renderProp: m.report.renderProp + (t.report?.renderProp ?? 0), hover: (m.report.hover ?? 0) + (t.report?.hover ?? 0), cssClasses: m.report.cssClasses + (t.report?.cssClasses ?? 0),
      cssLost: [...new Set([...m.report.cssLost, ...(t.report?.cssLost ?? [])])], truncated: m.report.truncated || Boolean(t.report?.truncated),
    },
  }), { nodes: [], missing: [], report: { fn: {}, closed: {}, unresolved: {}, skipped: {}, renderProp: 0, hover: 0, cssClasses: 0, cssLost: [], truncated: false } });
}
