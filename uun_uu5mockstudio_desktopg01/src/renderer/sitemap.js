import { slugify } from "./planDoc.js";
import { parseLink } from "./docLinks.js";

/**
 * The sitemap of a portal or a web site: a tree of pages. In a plan it is the fenced block `uu5-sitemap`:
 * { "kind"?: "web" | "portal", "root": { "id", "title", "type": "page" | "sheet" | "section" | "group" | "external", "notSolved"?: true, "approved"?: true, "file"?: "x.html", "note"?, "restricted"?: true, "access"?, "source"?, "children"?: [ … ] } }.
 * `restricted` marks content behind authorization (only some users see it) and `access` (optional, written only with it) says for whom, e.g. "teachers only".
 * The pages below a restricted node are behind it too (shown so in the app, not written).
 * `approved` marks a node the user has reviewed and approved: the agent keeps it as it is (title, place, type, file).
 * `notSolved` is a flag of a page, a sheet or a section that exists but is not solved here: it stays in the map, no screen is built for it and it is not counted.
 * An external link is always not solved here (it leads out), so it looks the same. The old type "stub" is read as a page with the flag.
 * `kind` says what the map is: a web site (pages and their sections, the default, not written) or portals (documents of uuManagementKit: a portal is a node
 * of type page, it is made of sheets, a sheet of sections). A sheet has a screen of its own, as a page.
 * `source` is the address the page was taken from (a page of a book, a document, a web page): its content is read when the screen is built.
 * `ref` (the id of another node) makes the node a link to that page shown at one more place of the map (a sheet or an external document that several portals
 * use): it is the same page, so it has no children, file, note or flags of its own; its title and type are copies of the original's, kept in step.
 * A link never points to another link, to the root or to a node above itself.
 * Everything here is pure; a node is addressed by its path (list of child indexes, the root is []).
 */
export const NODE_TYPES = ["page", "sheet", "section", "group", "external"];
/** The types that can be marked as not solved here. */
export const canFlag = (t) => t === "page" || t === "sheet" || t === "section";
/** What is not solved here: a node with the flag, and an external link always (it leads out). */
export const isOutside = (n) => Boolean(n && (n.type === "external" || (n.notSolved && canFlag(n.type))));
/** A node that is approved and has its screen: changing its name, place or type changes what the user has settled (and the file that is linked). */
export const isLocked = (n, exists) => Boolean(n?.approved && n.file && exists(n.file));
/** The nodes of the subtree (the node included) that are approved and have a screen. */
export function lockedIn(n, exists) { const out = []; const walk = (x) => { if (isLocked(x, exists)) out.push(x); x.children.forEach(walk); }; if (n) walk(n); return out; }
/** How many pages are approved, of all the pages that count (not groups, external links or pages that are not solved here). */
export function countApproved(sm) { let ok = 0, all = 0; const walk = (x) => { if (canFlag(x.type) && !x.notSolved && !x.ref) { all++; if (x.approved) ok++; } x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return { approved: ok, all }; }
/** What the map is: a web site, or portals (documents of uuManagementKit made of sheets). */
export const MAP_KINDS = ["web", "portal"];
export const kindOf = (sm) => (sm?.kind === "portal" ? "portal" : "web");
/** The kinds of nodes that have a screen of their own. */
export const isScreenType = (t) => t === "page" || t === "sheet";
const TYPE_ALIAS = { portal: "page", document: "page", list: "sheet", stub: "page" }; // what the agent may write for a portal or a sheet
const typeOf = (t) => (NODE_TYPES.includes(t) ? t : TYPE_ALIAS[t]);
/** The names of the types as the user reads them, in a map of a web site or of portals. */
export function typeLabels(kind = "web") {
  const portal = kind === "portal";
  return {
    page: portal ? "Portal (document)" : "Page (own screen)",
    sheet: portal ? "Sheet (own screen)" : "Sheet (of a portal)",
    section: portal ? "Section (part of a sheet)" : "Section (part of a page)",
    group: "Group (menu only)", external: "External link",
  };
}
/** The short name of a type (the chip on a node, the counts). */
export const typeShort = (kind, t) => (({ page: kind === "portal" ? "Portal" : "Page", sheet: "Sheet", section: "Section", group: "Group", external: "Link" })[t] ?? t);
/** The types the map offers: a map of a web site has no sheets (unless it has one already). */
export const typesFor = (sm) => (kindOf(sm) === "portal" || countType(sm, (t) => t === "sheet") ? NODE_TYPES : NODE_TYPES.filter((t) => t !== "sheet"));
/** The most pages a map can have; the links (one page shown at more places) have a limit of their own. */
export const MAX_NODES = 500, MAX_LINKS = 500;
const MAX_DEPTH = 8, FILE = /^[A-Za-z0-9][\w.-]*\.html$/;
/** Old review comments of a page (from before annotations) were kept in its one `comment` field, apart by this mark; they are only read to become annotations. */
const CM_SEP = " ¦ ";
const splitComments = (c) => String(c ?? "").split(CM_SEP).map((t) => t.trim()).filter(Boolean);
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
/** The address a page was taken from, when it is a link the app can read (http/https, at most 500 characters). */
/** For whom restricted content is (at most 160 characters). */
const accessOf = (v) => clip(v, 160);
const sourceOf = (v) => { const d = typeof v === "string" && v.length <= 500 ? parseLink(v) : null; return d ? d.url : undefined; };

/** A valid sitemap ({ root }) from whatever the agent or an editor wrote, or null when there is nothing usable. Unknown keys are dropped, ids made unique. */
export function normalizeSitemap(raw) {
  const src = raw?.root ?? (raw && (raw.title || raw.name) ? raw : null);
  if (!src || typeof src !== "object") return null;
  const used = new Set(), renamed = new Map(), links = []; let count = 0; // the pages count to MAX_NODES; links (small, no sub-pages) have a limit of their own
  const id = (want) => { let base = clip(want, 40).replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "n", v = base; for (let i = 2; used.has(v); i++) v = `${base}-${i}`; used.add(v); return v; };
  const walk = (n, depth) => {
    const isLink = typeof n?.ref === "string" && n.ref && depth > 0;
    if (!n || typeof n !== "object" || (isLink ? links.length >= MAX_LINKS : count >= MAX_NODES)) return null;
    if (!isLink) count++;
    const title = clip(n.title ?? n.name, 80) || "Page", myId = id(n.id ?? title); // the id before the children's: a parent keeps the plain one
    if (n.id != null && !renamed.has(String(n.id))) renamed.set(String(n.id), myId);
    if (isLink) { const link = { id: myId, ref: n.ref, title, type: typeOf(n.type) ?? "page", children: [] }; links.push(link); return link; } // a link: the rest comes from the original
    const kids = depth < MAX_DEPTH && Array.isArray(n.children) ? n.children.map((c) => walk(c, depth + 1)).filter(Boolean) : [];
    const file = FILE.test(String(n.file ?? "")) ? String(n.file) : undefined;
    const type = typeOf(n.type) ?? "page", note = clip(n.note, 240), comment = clip(n.comment, 1000), source = sourceOf(n.source);
    const notSolved = (n.notSolved === true || n.type === "stub") && canFlag(type), approved = n.approved === true;
    const access = accessOf(n.access), restricted = n.restricted === true || Boolean(access); // who it is for says it is restricted
    return { id: myId, title, type, ...(notSolved ? { notSolved } : {}), ...(approved ? { approved } : {}), ...(file ? { file } : {}), ...(note ? { note } : {}), ...(restricted ? { restricted } : {}), ...(access ? { access } : {}), ...(source ? { source } : {}), ...(comment ? { comment } : {}), children: kids };
  };
  const root = walk(src, 0), kind = raw?.kind === "portal" ? "portal" : null;
  if (!root) return null;
  for (const l of links) l.ref = renamed.get(l.ref) ?? l.ref; // the ids were made unique: the link follows its original
  for (const l of badRefs(root)) delete l.ref; // a link to nothing (or to a link, or above itself) stays as a page of its own
  syncRefs(root);
  return { ...(kind ? { kind } : {}), root };
}

export const serializeSitemap = (sm) => JSON.stringify(sm, null, 2);
/** The pages of the map without the links: what the limit of its size counts. */
const countOwn = (sm) => { let n = 0; const walk = (x) => { if (!x.ref) n++; x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return n; };
const countLinks = (sm) => { let n = 0; const walk = (x) => { if (x.ref) n++; x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return n; };
/** All nodes of the map. */
export const countNodes = (sm) => { let n = 0; const walk = (x) => { n++; x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return n; };
const countType = (sm, ok) => { let n = 0; const walk = (x) => { if (ok(x.type) && !x.notSolved && !x.ref) n++; x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return n; };
/** The pages (their own screens): sections are parts of a page, groups only gather pages in the menu, external ones lead out; what is not solved here is not counted, nor a link to a page counted already. */
export const countPages = (sm) => countType(sm, (t) => t === "page");
export const countSections = (sm) => countType(sm, (t) => t === "section");
export const countSheets = (sm) => countType(sm, (t) => t === "sheet");
/** The nodes that have (or will have) a screen of their own: pages and sheets. */
export const countScreens = (sm) => countType(sm, isScreenType);
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What the map holds, in words: "12 pages, 4 sections" or, for portals, "3 portals, 18 sheets, 9 sections". */
export function mapSummary(sm) {
  const portal = kindOf(sm) === "portal", pages = countPages(sm), sheets = countSheets(sm), sections = countSections(sm);
  return [plural(pages, portal ? "portal" : "page"), ...(sheets || portal ? [plural(sheets, "sheet")] : []), ...(sections ? [plural(sections, "section")] : [])].join(", ");
}
/** The map of another kind (web site or portals); the nodes stay as they are. */
export function setKind(sm, kind) { const out = clone(sm); if (kind === "portal") return { kind, root: out.root }; return { root: out.root }; }

const block = /```uu5-sitemap[^\n]*\n([\s\S]*?)```/;
/** The text without the `uu5-sitemap` block, and the sitemap read from it (null when absent or not valid JSON: the block then stays in the text). */
export function extractSitemap(text) {
  const src = String(text ?? ""), m = block.exec(src);
  if (!m) return { text: src, sitemap: null };
  let sm = null; try { sm = normalizeSitemap(JSON.parse(m[1])); } catch { /* not valid JSON */ }
  if (!sm) return { text: src, sitemap: null };
  return { text: (src.slice(0, m.index) + src.slice(m.index + m[0].length)).replace(/\n{3,}/g, "\n\n").trim(), sitemap: sm };
}

/** The body of a plan with its sitemap block replaced (or appended when there was none). */
export function replaceSitemapBlock(body, sm) {
  const text = `\`\`\`uu5-sitemap\n${serializeSitemap(sm)}\n\`\`\``, src = String(body ?? "");
  return block.test(src) ? src.replace(block, () => text) : `${src.trimEnd()}\n\n${text}\n`;
}

// ---------------------------------------------------------------- reading and editing by path (every edit returns a new sitemap)
const clone = (x) => JSON.parse(JSON.stringify(x));
export const getNode = (sm, path) => path.reduce((n, i) => n?.children?.[i], sm?.root) ?? null;
const parentOf = (sm, path) => getNode(sm, path.slice(0, -1));
/** The path of a node object in the tree (null when it is not there). */
const pathOfNode = (root, x, cur = root, path = []) => { if (cur === x) return path; for (let i = 0; i < cur.children.length; i++) { const r = pathOfNode(root, x, cur.children[i], [...path, i]); if (r) return r; } return null; };
/** id -> node. */
const nodeIndex = (root) => { const m = new Map(); const walk = (n) => { m.set(n.id, n); n.children.forEach(walk); }; walk(root); return m; };

// ---------------------------------------------------------------- links: one page shown at several places of the map
/** The links that cannot stay: to no node, to a link, to the root, to a node above the link, or a link with children. */
function badRefs(root) {
  const ids = nodeIndex(root), bad = [];
  const walk = (n, up) => { if (n.ref) { const t = ids.get(n.ref); if (!t || t.ref || t === root || up.includes(n.ref) || n.children.length) bad.push(n); } n.children.forEach((c) => walk(c, [...up, n.id])); };
  walk(root, []);
  return bad;
}
/** The links take the title and the type of their originals again. */
function syncRefs(root) { const ids = nodeIndex(root); const walk = (n) => { const t = n.ref && ids.get(n.ref); if (t) { n.title = t.title; n.type = t.type; } n.children.forEach(walk); }; walk(root); }
/** The links whose original left the map go too. */
function dropDangling(root) { const ids = nodeIndex(root); const walk = (n) => { n.children = n.children.filter((c) => !c.ref || ids.has(c.ref)); n.children.forEach(walk); }; walk(root); }
/** The page a node stands for: the original of a link, else the node itself. */
export function resolveNode(sm, n) { if (!n?.ref || !sm?.root) return n; return nodeIndex(sm.root).get(n.ref) ?? n; }
/** The paths of the links to the node with this id (the other places where the page is shown). */
export function refsTo(sm, id) { const out = []; const walk = (n, path) => { if (n.ref === id) out.push(path); n.children.forEach((c, i) => walk(c, [...path, i])); }; if (sm?.root && id) walk(sm.root, []); return out; }
/** The path of the node with this id (null when it is not in the map). */
export function pathOfId(sm, id) { const n = sm?.root && nodeIndex(sm.root).get(id); return n ? pathOfNode(sm.root, n) : null; }
/**
 * The page at `target` is shown also inside `parent` (as its last child, or at index `at`): a link to it. A link to a link links its original. Nothing changes when the page would be
 * inside itself, when the parent is a link, when the parent shows the page already, or when the map is full. Returns { sitemap, path } with the path of the link.
 */
export function addRef(sm, target, parent, at) {
  const none = { sitemap: sm, path: target };
  const t0 = getNode(sm, target), orig = resolveNode(sm, t0), par = getNode(sm, parent);
  if (!orig || !par || par.ref || orig === sm.root || countLinks(sm) >= MAX_LINKS || parent.length >= MAX_DEPTH) return none;
  const op = pathOfNode(sm.root, orig); if (isPrefix(op, parent)) return none; // inside the page itself (or its subtree)
  if (par.children.some((c) => c === orig || c.ref === orig.id)) return none;
  const out = clone(sm), p = getNode(out, parent);
  const i = Number.isInteger(at) ? Math.max(0, Math.min(at, p.children.length)) : p.children.length;
  p.children.splice(i, 0, { id: uniqueId(out, `${orig.id}-link`), ref: orig.id, title: orig.title, type: orig.type, children: [] });
  return { sitemap: out, path: [...parent, i] };
}
/**
 * The agent sets links (the tool sitemap_links): `replace` = [{ node, original, dropSubPages? }] turns the node (a copy of the same page at another place) into a link
 * to `original`, in its place; `add` = [{ original, under }] shows the original once more inside `under`; `primary` = [{ node, under }] moves the node
 * into `under` (its primary place, e.g. the portal of internal regulations) and leaves a link to it at its old place. All ids. A change that cannot be made is skipped
 * with the reason (an approved node, a node with sub-pages, a link that would point above itself, …). -> { sitemap, done: [text], skipped: [text] }
 */
export function applyLinks(sm, { replace = [], add = [], primary = [] } = {}) {
  let out = clone(sm); const done = [], skipped = [];
  const where = (m, id) => { const p = pathOfId(m, id); return p ? pathTitles(m, p) : id; };
  for (const r of replace ?? []) {
    const np = pathOfId(out, r?.node), n = np && getNode(out, np), o0 = pathOfId(out, r?.original), o = o0 && resolveNode(out, getNode(out, o0));
    const why = !n ? `no node with the id "${r?.node}"` : !o ? `no node with the id "${r?.original}"` : !np.length ? "the root cannot be a link" : n === o ? "a node cannot link to itself" : n.ref === o.id ? "it is already a link to it" : n.children.length && !r.dropSubPages ? `it has ${n.children.length} sub-page(s): pass dropSubPages when they are the same as the original's, else move them first` : n.approved ? "it is approved by the user: ask the user to take the approval back first" : refsTo(out, n.id).length ? "other links point to it: link them to the original first" : "";
    if (why) { skipped.push(`${n ? where(out, n.id) : r?.node}: ${why}`); continue; }
    const next = clone(out), x = getNode(next, np);
    for (const k of Object.keys(x)) if (k !== "id") delete x[k];
    Object.assign(x, { ref: o.id, title: o.title, type: o.type, children: [] }); // its sub-pages (with dropSubPages) go: the original has them
    dropDangling(next.root);
    if (badRefs(next.root).length) { skipped.push(`${where(out, n.id)}: it would be a link to a page above it`); continue; }
    done.push(`${where(out, n.id)} -> link to ${where(out, o.id)}`); out = next;
  }
  for (const m of primary ?? []) { // first, so that `replace` and `add` can point to the page at its new place
    const np = pathOfId(out, m?.node), up = pathOfId(out, m?.under), n = np && getNode(out, np), u = up && getNode(out, up);
    const why = !n ? `no node with the id "${m?.node}"` : !u ? `no node with the id "${m?.under}"` : !np.length ? "the root cannot move" : n.ref ? "it is a link: move its original instead" : u.ref ? "a link has no sub-pages" : n.approved ? "it is approved by the user: ask the user to take the approval back first" : isPrefix(np, up) ? "it cannot go inside itself" : isPrefix(up, np) && np.length === up.length + 1 ? "it is there already" : "";
    if (why || countLinks(out) >= MAX_LINKS) { skipped.push(`${n ? where(out, n.id) : m?.node} into ${u ? where(out, u.id) : m?.under}: ${why || "the map has the most links it can have"}`); continue; }
    const from = where(out, n.id), oldParent = getNode(out, np.slice(0, -1)), at = np[np.length - 1];
    const moved = relocateNode(out, np, up, "inside"); if (moved.sitemap === out) { skipped.push(`${from} into ${where(out, u.id)}: the map would get too deep`); continue; }
    const next = moved.sitemap, op = pathOfId(next, oldParent.id), par = getNode(next, op);
    par.children.splice(Math.min(at, par.children.length), 0, { id: uniqueId(next, `${n.id}-link`), ref: n.id, title: n.title, type: n.type, children: [] });
    if (badRefs(next.root).length) { skipped.push(`${from} into ${where(out, u.id)}: the link left behind would be inside the page`); continue; }
    done.push(`${from} -> moved to ${where(next, n.id)}, a link to it stays at its old place`); out = next;
  }
  for (const a of add ?? []) {
    const op = pathOfId(out, a?.original), up = pathOfId(out, a?.under);
    if (!op || !up) { skipped.push(`${a?.original} under ${a?.under}: no such node`); continue; }
    const r = addRef(out, op, up);
    if (r.sitemap === out) { skipped.push(`${where(out, a.original)} under ${where(out, a.under)}: not possible (it is there already, it would be inside itself, under a link, or the map is full)`); continue; }
    done.push(`${where(out, a.original)} -> also shown under ${where(out, a.under)}`); out = r.sitemap;
  }
  syncRefs(out.root);
  return { sitemap: out, done, skipped };
}
/**
 * The agent changes the structure of the map (the tool sitemap_edit). `ops` run in order, each by ids, and a later one may use the id an `add` reported:
 * { op: "add", title, type?, under?, before?, after?, id?, note?, file?, notSolved?, restricted?, access? } a new page (or group, sheet, section, external link) inside `under` (at its end)
 * or right before / after a node; { op: "update", node, title?, type?, note?, file?, notSolved?, restricted?, access? }; { op: "move", node, under? | before? | after? } with its sub-pages;
 * { op: "remove", node } with its sub-pages and the links to them (screen files stay in the project). A node approved by the user is not renamed, retyped, moved or
 * removed (nor a subtree that holds one); a change that cannot be made is skipped with the reason. -> { sitemap, done: [text], skipped: [text] }
 */
export function applyEdits(sm, ops = []) {
  let out = clone(sm); const done = [], skipped = [];
  const where = (m, id) => { const p = pathOfId(m, id); return p ? pathTitles(m, p) : id; };
  const anyApproved = (n) => Boolean(n.approved || n.children.some(anyApproved));
  const placeOf = (o) => (o.under ? [o.under, "inside"] : o.before ? [o.before, "before"] : o.after ? [o.after, "after"] : [null, null]);
  for (const o of Array.isArray(ops) ? ops : []) {
    const op = o?.op, label = `${op ?? "?"} ${o?.node && pathOfId(out, o.node) ? where(out, o.node) : o?.node ?? o?.title ?? ""}`.trim();
    const skip = (why) => skipped.push(`${label}: ${why}`);
    if (op === "add") {
      const [ref, how] = placeOf(o); if (!ref) { skip("say where: under, before or after"); continue; }
      const tp = pathOfId(out, ref), t = tp && getNode(out, tp);
      if (!t) { skip(`no node with the id "${ref}"`); continue; }
      if (how === "inside" && t.ref) { skip("a link has no sub-pages: add it under its original"); continue; }
      if (how !== "inside" && !tp.length) { skip("nothing goes before or after the root: use under"); continue; }
      if (countOwn(out) >= MAX_NODES) { skip(`the map has the most pages it can have (${MAX_NODES})`); continue; }
      const parentPath = how === "inside" ? tp : tp.slice(0, -1);
      if (parentPath.length >= MAX_DEPTH) { skip("the map would get too deep"); continue; }
      const next = clone(out), par = getNode(next, parentPath), title = clip(o.title, 80);
      if (!title) { skip("a title is needed"); continue; }
      const type = typeOf(o.type) ?? (how === "inside" ? childType(next, par) : siblingType(next, getNode(next, tp)));
      const node = { id: uniqueId(next, slugify(o.id || title)), title, type, children: [] };
      const at = how === "inside" ? par.children.length : tp[tp.length - 1] + (how === "after" ? 1 : 0);
      par.children.splice(at, 0, node);
      const np = [...parentPath, at], patched = updateNode(next, np, { ...(o.note != null ? { note: o.note } : {}), ...(o.file != null ? { file: o.file } : {}), ...(o.notSolved != null ? { notSolved: o.notSolved } : {}), ...(o.restricted != null ? { restricted: o.restricted } : {}), ...(o.access != null ? { access: o.access } : {}) });
      done.push(`added ${where(patched, node.id)} {id: ${node.id}} [${type}]`); out = patched; continue;
    }
    const np = pathOfId(out, o?.node), n = np && getNode(out, np);
    if (!n) { skip(`no node with the id "${o?.node}"`); continue; }
    if (op === "update") {
      const patch = {}; for (const k of ["title", "type", "note", "file", "notSolved", "restricted", "access"]) if (o[k] !== undefined) patch[k] = o[k];
      if (!Object.keys(patch).length) { skip("nothing to change"); continue; }
      const target = n.ref ? getNode(out, pathOfId(out, n.ref) ?? np) : n;
      if (target.approved && (patch.title !== undefined || patch.type !== undefined || patch.file !== undefined)) { skip("it is approved by the user: its title, type and file stay; ask the user to take the approval back first"); continue; }
      if (patch.type !== undefined && !typeOf(patch.type)) { skip(`unknown type "${patch.type}"`); continue; }
      const next = updateNode(out, np, patch); if (next === out) { skip("nothing changed"); continue; }
      done.push(`changed ${where(next, target.id)} (${Object.keys(patch).join(", ")})`); out = next; continue;
    }
    if (op === "move") {
      const [ref, how] = placeOf(o); if (!ref) { skip("say where: under, before or after"); continue; }
      const tp = pathOfId(out, ref);
      if (!tp) { skip(`no node with the id "${ref}"`); continue; }
      if (!np.length) { skip("the root cannot move"); continue; }
      if (anyApproved(n)) { skip("it (or a page inside it) is approved by the user: ask the user to take the approval back first"); continue; }
      if (isPrefix(np, tp)) { skip("it cannot go inside itself"); continue; }
      const from = where(out, n.id), r = relocateNode(out, np, tp, how);
      if (r.sitemap === out) { skip("not possible (under a link, or the map would get too deep, or a link would end up inside its own page)"); continue; }
      done.push(`moved ${from} -> ${where(r.sitemap, n.id)}`); out = r.sitemap; continue;
    }
    if (op === "remove") {
      if (!np.length) { skip("the root cannot be removed"); continue; }
      if (anyApproved(n)) { skip("it (or a page inside it) is approved by the user: ask the user to take the approval back first"); continue; }
      const from = where(out, n.id), files = []; const walk = (x) => { if (x.file) files.push(x.file); x.children.forEach(walk); }; walk(n);
      out = removeNode(out, np).sitemap;
      done.push(`removed ${from}${n.children.length ? ` with ${n.children.length} sub-page(s)` : ""}${files.length ? ` (the screen files ${files.join(", ")} stay in the project)` : ""}`); continue;
    }
    skip(`unknown op "${op}": use add, update, move or remove`);
  }
  syncRefs(out.root);
  return { sitemap: out, done, skipped };
}
/** The link becomes a page of its own: a copy of the original (title, type, note, source, the flags, who it is for), without the screen file and sub-pages. */
export function detachRef(sm, path) {
  const n = getNode(sm, path); if (!n?.ref) return { sitemap: sm, path };
  const o = resolveNode(sm, n), out = clone(sm), x = getNode(out, path);
  delete x.ref; x.title = o.title; x.type = o.type;
  if (o.notSolved) x.notSolved = true; if (o.note) x.note = o.note; if (o.source) x.source = o.source;
  if (o.restricted) x.restricted = true; if (o.access) x.access = o.access;
  return { sitemap: out, path };
}

export function updateNode(sm, path, patch) {
  const hit = getNode(sm, path); if (hit?.ref) { const op = pathOfId(sm, hit.ref); return op ? updateNode(sm, op, patch) : sm; } // a link: the page is its original
  const out = clone(sm), n = getNode(out, path); if (!n) return sm;
  for (const [k, v] of Object.entries(patch)) {
    if (k === "title") n.title = clip(v, 80) || n.title;
    else if (k === "type") { const t = typeOf(v); if (t) { n.type = t; if (!canFlag(t)) delete n.notSolved; } }
    else if (k === "notSolved") { if (v && canFlag(n.type)) n.notSolved = true; else delete n.notSolved; }
    else if (k === "approved") { if (v) n.approved = true; else delete n.approved; }
    else if (k === "file") { if (!v) delete n.file; else if (FILE.test(String(v))) n.file = String(v); }
    else if (k === "note") { const t = clip(v, 240); if (t) n.note = t; else delete n.note; }
    else if (k === "restricted") { if (v) n.restricted = true; else { delete n.restricted; delete n.access; } } // open to all: for whom goes too
    else if (k === "access") { const t = accessOf(v); if (t) { n.access = t; n.restricted = true; } else delete n.access; }
    else if (k === "source") { const u = sourceOf(v); if (u) n.source = u; else delete n.source; }
    else if (k === "comment") { const t = clip(v, 1000); if (t) n.comment = t; else delete n.comment; }
  }
  syncRefs(out.root);
  return out;
}

/** The same patch on several nodes (their paths stay valid: nothing moves). */
export function updateNodes(sm, paths, patch) { return paths.reduce((acc, p) => updateNode(acc, p, patch), sm); }

const uniqueId = (sm, base) => { const ids = new Set(); const walk = (n) => { ids.add(n.id); n.children.forEach(walk); }; walk(sm.root); let v = base, i = 2; while (ids.has(v)) v = `${base}-${i++}`; return v; };
const blank = (sm, title, type = "page") => { const t = title || (kindOf(sm) === "portal" ? `New ${typeShort("portal", type).toLowerCase()}` : "New page"); return { id: uniqueId(sm, slugify(t)), title: t, type, children: [] }; };
/** In a map of portals a portal is made of sheets and a sheet of sections; in a web site a new node is a page. */
export function childType(sm, parent) { if (kindOf(sm) !== "portal") return "page"; return parent?.type === "page" ? "sheet" : parent?.type === "sheet" || parent?.type === "section" ? "section" : "page"; }
const siblingType = (sm, node) => (kindOf(sm) === "portal" && ["page", "sheet", "section"].includes(node?.type) ? node.type : "page");

/** A child at the end of the node; returns { sitemap, path } with the path of the new node. */
export function addChild(sm, path, title) {
  const out = clone(sm), n = getNode(out, path); if (!n || n.ref || countOwn(out) >= MAX_NODES || path.length >= MAX_DEPTH) return { sitemap: sm, path };
  n.children.push(blank(out, title, childType(out, n))); return { sitemap: out, path: [...path, n.children.length - 1] };
}
/** A sibling right after the node (a child of the root for the root itself). */
export function addSibling(sm, path, title) {
  if (!path.length) return addChild(sm, path, title);
  const out = clone(sm), p = parentOf(out, path); if (!p || countOwn(out) >= MAX_NODES) return { sitemap: sm, path };
  const at = path[path.length - 1] + 1; p.children.splice(at, 0, blank(out, title, siblingType(out, getNode(out, path)))); return { sitemap: out, path: [...path.slice(0, -1), at] };
}
/** A copy of a leaf right after it: the same type and note, the title with "(copy)"; the screen file and the comments stay with the original. Nothing changes for the root or a page with sub-pages. */
export function duplicateNode(sm, path) {
  const src = getNode(sm, path); if (!path.length || !src || src.ref || src.children.length || countOwn(sm) >= MAX_NODES) return { sitemap: sm, path };
  const out = clone(sm), p = parentOf(out, path), at = path[path.length - 1] + 1, title = clip(`${src.title.slice(0, 73)} (copy)`, 80);
  p.children.splice(at, 0, { id: uniqueId(out, slugify(title)), title, type: src.type, ...(src.notSolved ? { notSolved: true } : {}), ...(src.note ? { note: src.note } : {}), ...(src.restricted ? { restricted: true } : {}), ...(src.access ? { access: src.access } : {}), children: [] });
  return { sitemap: out, path: [...path.slice(0, -1), at] };
}
/** Removes the node with its subtree (never the root) and the links to the removed pages; returns the path of the neighbour to select. */
export function removeNode(sm, path) {
  if (!path.length) return { sitemap: sm, path };
  const out = clone(sm), p = parentOf(out, path); if (!p) return { sitemap: sm, path };
  const i = path[path.length - 1]; p.children.splice(i, 1);
  const next = p.children[Math.min(i, p.children.length - 1)] ?? p;
  dropDangling(out.root); // the links to the removed pages go with them
  return { sitemap: out, path: pathOfNode(out.root, next) ?? pathOfNode(out.root, p) ?? [] };
}
/** Moves the node by `dir` (-1 / +1) among its siblings. */
export function moveNode(sm, path, dir) {
  if (!path.length) return { sitemap: sm, path };
  const out = clone(sm), p = parentOf(out, path), i = path[path.length - 1], j = i + dir;
  if (!p || j < 0 || j >= p.children.length) return { sitemap: sm, path };
  [p.children[i], p.children[j]] = [p.children[j], p.children[i]]; return { sitemap: out, path: [...path.slice(0, -1), j] };
}
/** The node becomes the last child of its previous sibling (indent) or the next sibling of its parent (outdent). */
export function indentNode(sm, path) {
  const i = path[path.length - 1]; if (!path.length || !i) return { sitemap: sm, path };
  const out = clone(sm), p = parentOf(out, path), prev = p.children[i - 1];
  if (path.length >= MAX_DEPTH) return { sitemap: sm, path };
  if (prev.ref) return { sitemap: sm, path }; // a link has no sub-pages
  const [n] = p.children.splice(i, 1); prev.children.push(n); if (badRefs(out.root).length) return { sitemap: sm, path };
  return { sitemap: out, path: [...path.slice(0, -1), i - 1, prev.children.length - 1] };
}
export function outdentNode(sm, path) {
  if (path.length < 2) return { sitemap: sm, path };
  const out = clone(sm), p = parentOf(out, path), gp = parentOf(out, path.slice(0, -1)), i = path[path.length - 1], pi = path[path.length - 2];
  const [n] = p.children.splice(i, 1); gp.children.splice(pi + 1, 0, n); if (badRefs(out.root).length) return { sitemap: sm, path };
  return { sitemap: out, path: [...path.slice(0, -2), pi + 1] };
}

/**
 * Drag and drop: moves the node `from` before / after / inside the node `to` (with its subtree). Nothing changes (the same map comes back) for the root, for a drop
 * on the node itself or into its own subtree, or when the map would get too deep. Returns { sitemap, path } with the new path of the moved node.
 */
export function relocateNode(sm, from, to, where) {
  const none = { sitemap: sm, path: from };
  if (!from.length || isPrefix(from, to)) return none;
  const out = clone(sm), n = getNode(out, from), target = getNode(out, to); if (!n || !target) return none;
  const height = (x) => 1 + Math.max(0, ...x.children.map(height));
  const pathOf = (x) => pathOfNode(out.root, x);
  parentOf(out, from).children.splice(from[from.length - 1], 1);
  let at = where; if (!to.length) at = "inside"; // before / after the root: inside it
  if (at === "inside" && target.ref) return none; // a link has no sub-pages
  if (at === "inside") target.children.push(n);
  else { const tp = pathOf(target), par = getNode(out, tp.slice(0, -1)); par.children.splice(tp[tp.length - 1] + (at === "after" ? 1 : 0), 0, n); }
  const np = pathOf(n); if (!np || np.length + height(n) - 1 > MAX_DEPTH || badRefs(out.root).length) return none; // a link may not end up inside its own page
  return { sitemap: out, path: np };
}

/** A file name for a page without one: the title in kebab case, not used by another node. */
export function fileFor(sm, node) {
  const used = new Set(); const walk = (n) => { if (n.file) used.add(n.file); n.children.forEach(walk); }; walk(sm.root);
  const base = slugify(node.title); let f = `${base}.html`, i = 2; while (used.has(f)) f = `${base}-${i++}.html`; return f;
}
/** The titles from the root down to the node, joined (" > "): where the page is in the portal. */
export function pathTitles(sm, path) { const out = []; let n = sm.root; out.push(n.title); for (const i of path) { n = n.children[i]; if (!n) break; out.push(n.title); } return out.join(" > "); }

/** The open review comments of the user on the pages: [{ path, where: "Portal > Study > Exams", comment }]. */
export function commentsOf(sm) {
  const out = [];
  const walk = (n, path, titles) => { const t = [...titles, n.title]; if (n.comment) out.push({ path, where: t.join(" > "), comment: n.comment }); n.children.forEach((c, i) => walk(c, [...path, i], t)); };
  if (sm?.root) walk(sm.root, [], []);
  return out;
}

/**
 * Old review comments (`comment` of the nodes, from before annotations): they become annotations of the message being written and leave the map.
 * Returns { sitemap (without them, or the same map when there were none), notes: [{ id, path, where, note }] } (one note per comment, a `¦` apart).
 */
export function takeComments(sm) {
  const notes = [];
  if (!sm?.root) return { sitemap: sm, notes };
  const strip = (n, path, titles) => {
    const t = [...titles, n.title];
    for (const note of splitComments(n.comment)) notes.push({ id: n.id, path, where: t.join(" > "), type: n.type, note });
    const { comment, ...rest } = n;
    return { ...rest, children: n.children.map((c, i) => strip(c, [...path, i], t)) };
  };
  const root = strip(sm.root, [], []);
  return { sitemap: notes.length ? { ...sm, root } : sm, notes };
}

/**
 * The request to the agent to revise the map, from the annotations of the user on its pages: `notes` = [{ where: "Portal > Study > Exams", note }]
 * (several notes on one page, or one note on several pages, are listed as they are). The plan or the map as it is now goes along.
 */
const hasApproved = (sm) => { let f = false; const walk = (x) => { if (x.approved) f = true; x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return f; };
export function reviseMessage({ slug, sm, notes = [], body = "", direct = false }) {
  if (direct && !slug) return [ // Agent mode, the map of the project: the agent changes it at once with its tools (the app keeps the previous map, the user can take the change back), no plan
    "The user annotated pages of the SITEMAP of this project (sitemap.json).",
    ...(kindOf(sm) === "portal" ? ["", "It is a map of PORTALS (`\"kind\": \"portal\"`, keep it): a node of type `page` is a portal (a document of uuManagementKit), a `sheet` is a sheet of the portal above it with its own screen, a `section` is a part of the sheet above it."] : []),
    ...(notes.length ? ["", "Resolve every annotation:", ...notes.map((n) => `- ${n.where}: ${n.note}`)] : []),
    "", "Do NOT write a plan. When an annotation asks for a change (rename, move, merge, split, make a page a section or the other way round, add or remove pages), make it right away: read the map with sitemap_read (for the ids), then change it with sitemap_edit (or sitemap_links for a page shown at several places). When an annotation is a question, or you disagree, answer it in a few sentences and leave that part of the map as it is; ask back when it is unclear what to change. Finish with one or two sentences on what you changed.",
    ...(hasApproved(sm) ? ["", "Nodes with `\"approved\": true` are approved by the user: do not rename, move, retype or remove them (sitemap_edit skips them); say so when an annotation asks for it."] : []),
  ].join("\n");
  const head = slug ? `The user annotated pages of the SITEMAP of the plan plans/${slug}.md (the user may have edited it, so start from this text).` : "The user annotated pages of the SITEMAP of this project, the file sitemap.json (the user may have edited it, so start from the map below).";
  return [
    head,
    ...(kindOf(sm) === "portal" ? ["", "It is a map of PORTALS (`\"kind\": \"portal\"`, keep it): a node of type `page` is a portal (a document of uuManagementKit), a `sheet` is a sheet of the portal above it with its own screen, a `section` is a part of the sheet above it."] : []),
    ...(notes.length ? ["", "Resolve every annotation on the map: change the map as it asks (rename, move, merge, split, make a page a section or the other way round, add or remove pages), or when you disagree say why in the `note` of that node.", ...notes.map((n) => `- ${n.where}: ${n.note}`)] : []),
    ...(hasApproved(sm) ? ["", "Nodes with `\"approved\": true` are reviewed and approved by the user. Do NOT rename, move, retype, delete or re-link them, and do not change their `file`; keep the `approved` flag and the `file` in the new map. Add or change other nodes around them as needed."] : []),
    "", slug ? "Keep the rest of the plan as it is, and answer with the whole plan, the changed `uu5-sitemap` block included." : "Answer with a short plan in the usual format: what you changed and why, and the whole revised map as the `uu5-sitemap` block (no component tree). The user reviews it and approves it; only then it replaces the sitemap of the project.",
    "", slug ? String(body).trim() : "```uu5-sitemap\n" + serializeSitemap(sm) + "\n```",
  ].join("\n");
}

/**
 * The map without the pages of a deleted screen: every node whose `file` is `file` goes; its sub-pages take its place. The root stays and only
 * loses the link. -> { sitemap, removed: [{ title, where }] } (`where` = the titles of the path), the same sitemap when nothing names the file.
 */
export function dropScreen(sm, file) {
  if (!sm?.root) return { sitemap: sm, removed: [] };
  const name = String(file).toLowerCase(), removed = [];
  const walk = (n, trail) => n.children.flatMap((c) => {
    const kids = walk(c, [...trail, c.title]);
    if (String(c.file ?? "").toLowerCase() !== name) return [{ ...c, children: kids }];
    removed.push({ title: c.title, where: trail.join(" > ") });
    return kids;
  });
  const root = { ...sm.root, children: walk(sm.root, [sm.root.title]) };
  if (removed.length) dropDangling(root); // the links to the removed pages go too
  if (String(root.file ?? "").toLowerCase() === name) { delete root.file; removed.unshift({ title: root.title, where: "", root: true }); }
  return removed.length ? { sitemap: { ...sm, root }, removed } : { sitemap: sm, removed };
}

// ---------------------------------------------------------------- the map and the screens that really exist
/** file -> path of the node that names it. */
export function fileNodes(sm) {
  const m = new Map();
  const walk = (n, path) => { if (n.file && !m.has(n.file)) m.set(n.file, path); n.children.forEach((c, i) => walk(c, [...path, i])); };
  if (sm?.root) walk(sm.root, []);
  return m;
}
const isPrefix = (a, b) => a.length <= b.length && a.every((x, i) => x === b[i]);
/** file -> every path where its page is shown (the original and its links). */
function filePlaces(sm) {
  const m = new Map(), ids = sm?.root ? nodeIndex(sm.root) : new Map();
  const walk = (n, path) => { const f = n.ref ? ids.get(n.ref)?.file : n.file; if (f) m.set(f, [...(m.get(f) ?? []), path]); n.children.forEach((c, i) => walk(c, [...path, i])); };
  if (sm?.root) walk(sm.root, []);
  return m;
}

/**
 * What the screens do that the map does not say: `extra` = links between two pages of the map that are not in the map (the map shows no relation
 * between them: not parent and child, not on one path, not siblings), `unmapped` = screens that no page names, `missing` = files of the map without a screen.
 * `edges` = [{ from, to }] as the flow of the screens finds them.
 */
export function linkDiff(sm, edges, screens = []) {
  const where = fileNodes(sm), places = filePlaces(sm), extra = [], seen = new Set();
  const near = (a, b) => isPrefix(a, b) || isPrefix(b, a) || (a.length === b.length && a.slice(0, -1).join(".") === b.slice(0, -1).join("."));
  for (const e of edges ?? []) {
    const a = places.get(e.from), b = places.get(e.to); if (!a || !b || e.from === e.to) continue;
    const covered = a.some((x) => b.some((y) => near(x, y))); // a page shown at several places (links): any of them
    const key = `${e.from}>${e.to}`; if (!covered && !seen.has(key)) { seen.add(key); extra.push({ from: e.from, to: e.to }); }
  }
  return { extra, unmapped: screens.filter((f) => !where.has(f)), missing: [...where.keys()].filter((f) => !screens.includes(f)) };
}

/** "room-list.html" -> "Room list". */
export const titleFromFile = (file) => { const t = String(file).replace(/\.html$/, "").replace(/[-_]+/g, " ").trim(); return t ? t[0].toUpperCase() + t.slice(1) : "Page"; };

/**
 * A first map made of the screens that exist: the root is index / home (or the screen that links to most others), the pages below it follow the
 * links of the content (the menu links, which every screen has, would make everything a child of the root); screens that no content link reaches go under the root.
 * `edges` = [{ from, to, nav }]. Returns a sitemap or null without screens.
 */
export function sitemapFromScreens({ screens, edges = [] }) {
  const list = [...new Set(screens ?? [])]; if (!list.length) return null;
  const links = new Map(list.map((f) => [f, []]));
  const count = new Map(list.map((f) => [f, 0]));
  for (const e of edges) { if (e.from === e.to || !links.has(e.from) || !links.has(e.to)) continue; count.set(e.from, count.get(e.from) + 1); if (!e.nav && !links.get(e.from).includes(e.to)) links.get(e.from).push(e.to); }
  const root = list.find((f) => /^(index|home|start|main)\.html$/.test(f)) ?? [...list].sort((a, b) => count.get(b) - count.get(a))[0];
  const children = new Map(list.map((f) => [f, []])), q2 = [root], vis = new Set([root]); // breadth first: a screen belongs to the first one that links to it
  while (q2.length) { const f = q2.shift(); for (const t of links.get(f)) if (!vis.has(t)) { vis.add(t); children.get(f).push(t); q2.push(t); } }
  for (const f of list) if (!vis.has(f)) { vis.add(f); children.get(root).push(f); }
  const node = (f) => ({ title: titleFromFile(f), type: "page", file: f, children: children.get(f).map(node) });
  return normalizeSitemap({ root: node(root) });
}

/** The map with a page for a screen added under the page at `path` (the root by default). */
export function addScreenPage(sm, file, path = []) {
  const out = clone(sm), n = getNode(out, path) ?? out.root;
  n.children.push({ id: uniqueId(out, slugify(titleFromFile(file))), title: titleFromFile(file), type: "page", file, children: [] });
  return out;
}

// ---------------------------------------------------------------- where a sitemap is offered
export const SCOPES = ["single", "site"];
/** The levels that have a second choice on the dashboard (one page, or the whole web site / portal). */
export const hasScope = (level) => level === "web" || level === "page";
/**
 * Whether the app offers the sitemap in a project (the button of the toolbar, the hint on a plan). A sitemap that exists is always shown;
 * otherwise only a project started as a whole web site or portal (scope "site") gets it, not one page, an application, a route or a component.
 * A project made before the scope was stored (no scope) is judged by its level: Web and Document keep the button.
 */
export function sitemapOffered({ hasSitemap = false, scope = null, level = null } = {}) {
  if (hasSitemap) return true;
  if (scope === "site") return true;
  if (scope === "single") return false;
  return hasScope(level);
}

// ---------------------------------------------------------------- progress and folding
/** How many pages and sheets (with a file) have a screen that exists. */
export function countBuilt(sm, exists) { let n = 0; const walk = (x) => { if (isScreenType(x.type) && !x.notSolved && x.file && exists(x.file)) n++; x.children.forEach(walk); }; if (sm?.root) walk(sm.root); return n; }
/** ids of the nodes below the first level that have children (what "Collapse all" folds; the root and its pages stay in sight). */
export function foldable(sm, minDepth = 1) { const ids = []; const walk = (x, d) => { if (d >= minDepth && x.children.length) ids.push(x.id); x.children.forEach((c) => walk(c, d + 1)); }; if (sm?.root) walk(sm.root, 0); return ids; }
/** A big map starts folded below its second level; a small one open. */
export const defaultCollapsed = (sm, limit = 40) => (countNodes(sm) > limit ? foldable(sm, 2) : []);
/** The number of nodes below a node. */
export const descendants = (n) => n.children.reduce((a, c) => a + 1 + descendants(c), 0);

/** Text without diacritics and case, to compare what the user types with the map. */
const fold = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/**
 * The pages that match a search: the title, the screen file, the note or the comment of a page contains every word of `query` (no case, no diacritics).
 * Returns { hits: [{ path, id }] in the order of the map, open: ids of the pages above the hits (they have to be unfolded to show them) }.
 */
export function searchNodes(sm, query) {
  const words = fold(query).split(/\s+/).filter(Boolean), hits = [], open = new Set();
  if (!words.length || !sm?.root) return { hits, open: [] };
  const walk = (n, path, up) => { // a link is found as its original, not again
    const text = fold([n.title, n.file, n.note, n.access, n.comment].filter(Boolean).join(" "));
    if (!n.ref && words.every((w) => text.includes(w))) { hits.push({ path, id: n.id }); up.forEach((id) => open.add(id)); }
    n.children.forEach((c, i) => walk(c, [...path, i], [...up, n.id]));
  };
  walk(sm.root, [], []);
  return { hits, open: [...open] };
}

/** The map as indented lines for the agent: title, type, file, note and source of every node (what exists, what is planned); a link names the page it shows. */
export function sitemapOutline(sm, { limit = 6000, ids = false } = {}) {
  const lines = [], where = new Map();
  const at = (n, t) => { const here = [...t, n.title]; where.set(n.id, here.join(" > ")); n.children.forEach((c) => at(c, here)); };
  if (sm?.root) at(sm.root, []);
  const id = (n) => (ids ? ` {id: ${n.id}}` : "");
  const walk = (n, d) => { if (n.ref) { lines.push(`${"  ".repeat(d)}- ${n.title}${id(n)} [link: the same page as ${where.get(n.ref) ?? n.ref}${ids ? ` {id: ${n.ref}}` : ""}, shown here too]`); return; } lines.push(`${"  ".repeat(d)}- ${n.title}${id(n)}${n.type !== "page" ? ` [${n.type}]` : ""}${n.notSolved ? " [not solved here: no screen]" : ""}${n.restricted ? ` [restricted access${n.access ? `: ${n.access}` : ""}]` : ""}${n.approved ? " [APPROVED: keep as it is]" : ""}${n.file ? ` -> ${n.file}` : ""}${n.note ? ` (${n.note})` : ""}${n.source ? ` [source: ${n.source}]` : ""}`); n.children.forEach((c) => walk(c, d + 1)); };
  if (kindOf(sm) === "portal") lines.push("(a map of portals: [page] nodes are portals, documents of uuManagementKit; a [sheet] is a sheet of the portal above, with its own screen; a [section] is a part of the sheet above)");
  if (sm?.root) walk(sm.root, 0);
  const text = lines.join("\n");
  return text.length > limit ? `${text.slice(0, limit)}\n… (shortened, read sitemap.json for the rest)` : text;
}

// ---------------------------------------------------------------- the map as a picture (to share it)
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const cut = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
/** The kinds of nodes the picture tells apart, in the order of the legend (what each one means for the user reading the picture). */
export function svgLegend(kind = "web") {
  const portal = kind === "portal", P = portal ? "Portal" : "Page";
  return [
    { key: "built", type: "page", label: `${P}, its screen is built` },
    { key: "planned", type: "page", label: `${P}, no screen yet` },
    { key: "sheet-built", type: "sheet", label: `Sheet${portal ? " of the portal" : ""}, its screen is built` },
    { key: "sheet-planned", type: "sheet", label: `Sheet${portal ? " of the portal" : ""}, no screen yet` },
    { key: "section", type: "section", label: portal ? "Section, part of the sheet above" : "Section, part of the page above" },
    { key: "group", type: "group", label: "Group, only a menu item" },
    { key: "external", type: "external", label: portal ? "Link out of the portal" : "Link out of the site" },
    { key: "outside", type: "page", ns: true, label: "Not solved here, no screen is built" },
    { key: "ref", type: "page", ref: true, label: `The same ${portal ? "sheet or document" : "page"} as elsewhere in the map` },
    { key: "folded", type: "page", label: "Folded branch, pages below" },
    { key: "restricted", type: "page", lock: true, label: "Restricted access, only some users see it" },
  ];
}
export const SVG_LEGEND = svgLegend("web");
/** One node as SVG: the box, the accent bar, the mark (✔ ○ ↗ –), the title, for a folded branch the number below, and a lock for restricted access. */
function nodeSvg({ x, y, w, h, type: t, ns = false, built, title = "", folded = 0, maxChars = 31, ref = false, lock = false, access = "" }) {
  const grey = ns || t === "external"; // not solved here (an external link always): grey, whatever its type
  const out = [], accent = grey ? "#cdd3dd" : t === "page" ? "#2f6df6" : t === "sheet" ? "#14a3a3" : t === "group" ? "#98a2b3" : "#cdd3dd";
  const dash = t === "group" || ref ? ` stroke-dasharray="5 3"` : "";
  const sec = t === "section"; // a block of a page: a tinted pill in full colour, without the bar of a page (grey is for what is not solved here)
  const fill = grey ? "#f4f5f7" : sec ? "#eef3fe" : "#ffffff", ink = grey || t === "group" ? "#667085" : "#1d1f24";
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${sec ? h / 2 : 8}" fill="${fill}" stroke="${sec && !grey ? "#b9cdfb" : "#d6dbe4"}"${dash}/>`);
  if (!sec) out.push(`<rect x="${x}" y="${y + 6}" width="3" height="${h - 12}" rx="1.5" fill="${accent}"/>`);
  let mark = "", col = "#667085";
  if (ref) mark = "↪"; else if (t === "external") mark = "↗"; else if (ns) mark = "–"; else if (isScreenType(t)) { mark = built ? "✔" : "○"; col = built ? "#2f8f49" : "#667085"; }
  const ty = y + h / 2 + (access ? -1.5 : 4.5); // with for whom (restricted access) the title goes up and that text below it
  if (mark) out.push(`<text x="${x + 14}" y="${ty}" fill="${col}">${mark}</text>`);
  if (title) out.push(`<text x="${x + (mark ? 32 : 14)}" y="${ty}" fill="${ink}"${sec ? ` font-size="12"` : ""}>${esc(cut(title, (mark ? maxChars - 3 : maxChars) - (folded ? 5 : 0) - (lock ? 2 : 0)))}</text>`);
  if (access) out.push(`<text x="${x + (mark ? 32 : 14)}" y="${y + h / 2 + 10.5}" fill="#b54708" font-size="10">${esc(cut(access, Math.floor(((mark ? maxChars - 3 : maxChars) - (folded ? 5 : 0) - 2) * 1.25)))}</text>`);
  if (folded) out.push(`<text x="${x + w - 12}" y="${y + h / 2 + 4}" text-anchor="end" fill="#667085" font-size="12">▸ ${folded}</text>`);
  if (lock) { const lx = x + w - (folded ? 46 : 20), ly = y + h / 2 - 6; out.push(`<g fill="none" stroke="#b54708" stroke-width="1.4"><path d="M${lx + 2} ${ly + 5}v-2a3 3 0 0 1 6 0v2"/><rect x="${lx}" y="${ly + 5}" width="10" height="7" rx="1.5" fill="#fef0c7"/></g>`); } // restricted access: a small lock at the right end
  if (lock && access) out.unshift(`<g><title>${esc(`Restricted access: ${access}`)}</title>`), out.push("</g>"); // the whole text on hover
  return out.join("");
}
/**
 * The whole map (every branch unfolded) as an SVG picture, the root on the left and the pages to the right, as in the app. Review comments are not drawn.
 * `isScreen(file)` marks the pages that have a screen; the branches in `collapsed` (ids) stay folded, with the number of pages below, exactly as in the app.
 * Below the map a legend explains the kinds of nodes the map uses (only those; `legend: false` leaves it out). Returns { svg, width, height }.
 */
export function sitemapSvg(sm, { isScreen = () => false, collapsed = new Set(), legend = true } = {}) {
  const NW = 236, NH = 34, GX = 44, GY = 12, PAD = 28;
  if (!sm?.root) return { svg: "", width: 0, height: 0 };
  let cursor = 0, maxDepth = 0; const flat = [], edges = [];
  const lay = (n, depth) => {
    maxDepth = Math.max(maxDepth, depth);
    const folded = n.children.length > 0 && collapsed.has(n.id), kids = folded ? [] : n.children.map((c) => lay(c, depth + 1)), box = { n, folded, x: PAD + depth * (NW + GX), y: 0 };
    if (kids.length) box.y = (kids[0].y + kids[kids.length - 1].y) / 2; else { box.y = PAD + cursor; cursor += NH + GY; }
    for (const k of kids) edges.push([box, k]); flat.push(box); return box;
  };
  lay(sm.root, 0);
  const ids = nodeIndex(sm.root), orig = (n) => (n.ref ? ids.get(n.ref) ?? n : n);
  const mapHeight = PAD * 2 + Math.max(NH, cursor - GY);
  let width = PAD * 2 + (maxDepth + 1) * NW + maxDepth * GX;
  // ----- the legend: the kinds used by this map, as small nodes with a text, in rows as wide as the map
  const used = new Set();
  for (const { n, folded } of flat) {
    const b = n.file && isScreen(n.file);
    if (n.ref) { used.add("ref"); continue; }
    if (n.restricted) used.add("restricted");
    used.add(n.notSolved ? "outside" : n.type === "page" ? (b ? "built" : "planned") : n.type === "sheet" ? (b ? "sheet-built" : "sheet-planned") : n.type);
    if (folded) used.add("folded");
  }
  const items = legend ? svgLegend(kindOf(sm)).filter((l) => used.has(l.key)) : [];
  const LW = 64, LH = 26, LGAP = 10, LROW = LH + 10, textW = (t) => Math.ceil(t.length * 6.6);
  width = Math.max(width, items.length ? PAD * 2 + LW + LGAP + Math.max(...items.map((l) => textW(l.label))) : 0);
  const placed = []; let lx = PAD, ly = 0;
  for (const l of items) {
    const w = LW + LGAP + textW(l.label);
    if (lx > PAD && lx + w > width - PAD) { lx = PAD; ly += LROW; }
    placed.push({ ...l, x: lx, y: ly }); lx += w + 28;
  }
  const legendTop = mapHeight, legendHeight = placed.length ? 24 + 18 + ly + LH + PAD : 0, height = mapHeight + legendHeight;
  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}" font-size="13">`, `<rect width="100%" height="100%" fill="#ffffff"/>`];
  for (const [a, b] of edges) { const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, xm = x1 + GX / 2; out.push(`<path d="M${x1} ${y1}H${xm}V${y2}H${x2}" fill="none" stroke="#cdd3dd" stroke-width="1.5"/>`); }
  for (const { n, x, y, folded } of flat) { const o = orig(n); out.push(nodeSvg({ x, y, w: NW, h: NH, type: o.type, ns: Boolean(o.notSolved), built: Boolean(o.file && isScreen(o.file)), title: o.title, folded: folded ? descendants(n) : 0, ref: Boolean(n.ref), lock: Boolean(o.restricted), access: o.restricted ? o.access ?? "" : "" })); }
  if (placed.length) {
    const top = legendTop + 4;
    out.push(`<g class="legend"><line x1="${PAD}" y1="${top}" x2="${width - PAD}" y2="${top}" stroke="#e4e7ec"/>`);
    out.push(`<text x="${PAD}" y="${top + 24}" fill="#667085" font-size="11" font-weight="600" letter-spacing=".06em">LEGEND</text>`);
    for (const l of placed) {
      const y = top + 24 + 14 + l.y;
      out.push(nodeSvg({ x: l.x, y, w: LW, h: LH, type: l.type, ns: Boolean(l.ns), built: l.key === "built" || l.key === "sheet-built", folded: l.key === "folded" ? "N" : 0, ref: Boolean(l.ref), lock: Boolean(l.lock) }));
      out.push(`<text x="${l.x + LW + LGAP}" y="${y + LH / 2 + 4}" fill="#344054" font-size="12">${esc(l.label)}</text>`);
    }
    out.push("</g>");
  }
  out.push("</svg>");
  return { svg: out.join(""), width, height };
}

// ---------------------------------------------------------------- the map as a uu5string (Uu5TreeBricks.Tree, to paste it into a book)
const U5_SCHEME = { page: "primary", sheet: "secondary", section: "neutral", group: "neutral", external: "neutral" };
const u5Text = (t) => String(t).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
/**
 * The whole map as a uu5string with `Uu5TreeBricks.Tree`: a title and a badge with the kind of each node (plus NOT SOLVED, RESTRICTED with for whom, and APPROVED badges), nested as in the map.
 * The branches in `collapsed` (ids) stay folded, as in the app. Comments, notes, files and sources are left out. Returns "" when there is no map.
 */
export function sitemapUu5String(sm, { collapsed = new Set() } = {}) {
  if (!sm?.root) return "";
  const kind = kindOf(sm), ids = nodeIndex(sm.root);
  const item = (n0) => {
    const n = n0.ref ? ids.get(n0.ref) ?? n0 : n0, link = Boolean(n0.ref); // a link shows its original, without its sub-pages
    const out = isOutside(n), scheme = out ? "neutral" : U5_SCHEME[n.type] ?? "neutral", label = typeShort(kind, n.type).toUpperCase();
    const badge = (s, text) => `<Uu5Bricks.Badge colorScheme="${s}">${text}</Uu5Bricks.Badge>`;
    const it = { header: `<uu5string />${u5Text(n.title)} ${badge(scheme, label)}${n.notSolved ? ` ${badge("neutral", "NOT SOLVED")}` : ""}${n.restricted ? ` ${badge("warning", `RESTRICTED${n.access ? ` · ${u5Text(n.access)}` : ""}`)}` : ""}${n.approved ? ` ${badge("positive", "APPROVED")}` : ""}${link ? ` ${badge("neutral", "ALSO ELSEWHERE")}` : ""}`, colorScheme: scheme };
    if (out || n.type === "group" || link) it.significance = "subdued";
    if (!link && n.children.length) { it.expanded = !collapsed.has(n.id); it.itemList = n.children.map(item); }
    return it;
  };
  const json = JSON.stringify([item(sm.root)]).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `<Uu5TreeBricks.Tree itemList="<uu5json/>${json}" itemSignificance="distinct"/>`;
}

/**
 * The screens of the map behind authorization: { "file.html": { access, under? } } — `access` for whom ("" when not said), `under` the title
 * of the restricted page above when the screen is behind it only through that page. A screen at several places counts once restricted at any.
 */
export function restrictedScreens(sm) {
  const out = {};
  if (!sm?.root) return out;
  const walkR = (n, up) => {
    const o = resolveNode(sm, n), own = o.restricted === true;
    if (o.file && (own || up) && !out[o.file]?.own) out[o.file] = own ? { access: o.access ?? "", own: true } : { access: up.access, under: up.title };
    const next = own ? { title: o.title, access: o.access ?? "" } : up;
    for (const c of n.children ?? []) walkR(c, next);
  };
  walkR(sm.root, null);
  for (const v of Object.values(out)) delete v.own;
  return out;
}
