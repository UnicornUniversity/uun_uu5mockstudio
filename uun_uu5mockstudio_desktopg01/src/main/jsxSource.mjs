import { parse, parseExpression } from "@babel/parser";

/**
 * Reads and edits the JSX inside the `<script type="text/babel">` blocks of a mockup HTML file.
 * A uu5 mockup is a React program: the user's mental model is "component + props", not DOM. This module
 *  - numbers every JSX element of the file (document order = its `ordinal`),
 *  - tags the uu5 components with `data-uu5-src="<ordinal>"` in the copy served to the preview, so the inspector can map a
 *    running React component back to its JSX element,
 *  - reads / sets / removes the props of one JSX element directly in the file text (only that attribute is touched).
 */

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const isBabel = (attrs) => /\btype\s*=\s*["']?text\/babel["']?/i.test(attrs);
const UU5_SOURCE = /^(uu5|uu_|plus4u)/i;
export const SRC_ATTR = "data-uu5-src";

function babelScripts(html) {
  const out = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (!isBabel(m[1])) continue;
    const start = m.index + m[0].indexOf(">") + 1;
    out.push({ start, end: start + m[2].length, code: m[2] });
  }
  return out;
}

function jsxName(n) {
  if (!n) return "";
  if (n.type === "JSXIdentifier") return n.name;
  if (n.type === "JSXMemberExpression") return `${jsxName(n.object)}.${n.property.name}`;
  if (n.type === "JSXNamespacedName") return `${n.namespace.name}:${n.name.name}`;
  return "";
}

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "extra" || key.endsWith("Comments")) continue;
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) walk(c, visit); else if (v && typeof v.type === "string") walk(v, visit);
  }
}

/** The value of a literal attribute expression, or null when the expression is real code. */
function literalOf(expr) {
  if (!expr) return null;
  if (expr.type === "StringLiteral") return { type: "string", value: expr.value };
  if (expr.type === "NumericLiteral") return { type: "number", value: expr.value };
  if (expr.type === "BooleanLiteral") return { type: "boolean", value: expr.value };
  if (expr.type === "NullLiteral") return { type: "null", value: null };
  if (expr.type === "UnaryExpression" && expr.operator === "-" && expr.argument.type === "NumericLiteral") return { type: "number", value: -expr.argument.value };
  if (expr.type === "TemplateLiteral" && !expr.expressions.length) return { type: "string", value: expr.quasis[0].value.cooked };
  return null;
}

const NOT_DATA = Symbol("not data");
/** Value of an expression that is plain data (objects, arrays, literals); throws NOT_DATA for anything computed (functions, identifiers, JSX). */
function dataOf(n) {
  switch (n.type) {
    case "StringLiteral": case "NumericLiteral": case "BooleanLiteral": return n.value;
    case "NullLiteral": return null;
    case "UnaryExpression": if (n.operator === "-" && n.argument.type === "NumericLiteral") return -n.argument.value; throw NOT_DATA;
    case "TemplateLiteral": if (!n.expressions.length) return n.quasis[0].value.cooked; throw NOT_DATA;
    case "ArrayExpression": return n.elements.map((e) => { if (!e || e.type === "SpreadElement") throw NOT_DATA; return dataOf(e); });
    case "ObjectExpression": {
      const o = {};
      for (const p of n.properties) {
        if (p.type !== "ObjectProperty" || p.computed) throw NOT_DATA;
        const k = p.key.type === "Identifier" ? p.key.name : p.key.type === "StringLiteral" ? p.key.value : p.key.type === "NumericLiteral" ? String(p.key.value) : null;
        if (k == null) throw NOT_DATA;
        o[k] = dataOf(p.value);
      }
      return o;
    }
    default: throw NOT_DATA;
  }
}
const jsonOf = (expr) => { if (!expr || (expr.type !== "ObjectExpression" && expr.type !== "ArrayExpression")) return undefined; try { return JSON.stringify(dataOf(expr), null, 2); } catch { return undefined; } };

/**
 * `cond ? "a" : "b"` (also nested): the values the prop can take and under which condition. Each row is
 * {label, type, value, editable, start, end}; only literal values can be edited in place.
 */
function branchesOf(expr, code, abs) {
  if (!expr || expr.type !== "ConditionalExpression") return undefined;
  const rows = [];
  const text = (n) => { const t = code.slice(n.start, n.end).replace(/\s+/g, " "); return t.length > 70 ? `${t.slice(0, 67)}…` : t; };
  const walkC = (e, conds) => {
    if (e.type === "ConditionalExpression") {
      walkC(e.consequent, [...conds, text(e.test)]);
      walkC(e.alternate, [...conds, `not (${text(e.test)})`]);
      return;
    }
    const label = conds.join(" and ");
    const lit = literalOf(e);
    rows.push(lit ? { label, ...lit, editable: true, start: abs(e.start), end: abs(e.end) } : { label, type: "code", value: code.slice(e.start, e.end), editable: false });
  };
  walkC(expr, []);
  return rows;
}

/** The properties of an object literal, with source ranges (offsets are made absolute by `abs`). */
function objectProps(obj, code, abs, cx) {
  return obj.properties.map((p) => {
    if (p.type !== "ObjectProperty" || p.computed) return { spread: true, start: abs(p.start), end: abs(p.end), text: code.slice(p.start, p.end) };
    const name = p.key.type === "Identifier" ? p.key.name : p.key.type === "StringLiteral" ? p.key.value : String(p.key.value ?? "");
    const base = { name, start: abs(p.start), end: abs(p.end), shorthand: Boolean(p.shorthand) };
    const v = p.value, lit = literalOf(v), c = code.slice(v.start, v.end);
    if (lit) return { ...base, ...lit, code: c };
    const resolved = cx && textOf(v, cx);
    return { ...base, type: "code", value: c, code: c, json: jsonOf(v), branches: branchesOf(v, code, abs), ...(resolved ? { resolved } : {}) };
  });
}
/** Array literal -> items; an item that is an object literal gets its properties, anything else is opaque. */
/** The array literal a spread puts into the list: `...[{…}]`, `...(cond ? [] : [{…}])`, `...(cond && [{…}])`; the branch that holds items (null when it is unclear). */
function spreadArrayOf(e) {
  const a = e.argument;
  const arrays = (n) => !n ? [] : n.type === "ArrayExpression" ? [n] : n.type === "ConditionalExpression" ? [...arrays(n.consequent), ...arrays(n.alternate)]
    : n.type === "LogicalExpression" ? [...arrays(n.right)] : n.type === "ParenthesizedExpression" ? arrays(n.expression) : [];
  const full = arrays(a).filter((x) => x.elements.length);
  return full.length === 1 ? full[0] : null;
}
function arrayItems(arr, code, abs, cx) {
  return arr.elements.map((e, index) => {
    if (e && e.type === "SpreadElement") {
      const inner = spreadArrayOf(e);
      return { index, kind: "other", start: abs(e.start), end: abs(e.end), props: [], text: code.slice(e.start, e.end), ...(inner ? { spreadItems: arrayItems(inner, code, abs, cx) } : {}) };
    }
    if (e && e.type === "ObjectExpression") return { index, kind: "object", start: abs(e.start), end: abs(e.end), openEnd: abs(e.start + 1), closeStart: abs(e.end - 1), props: objectProps(e, code, abs, cx), text: code.slice(e.start, e.end) };
    return { index, kind: "other", start: e ? abs(e.start) : null, end: e ? abs(e.end) : null, props: [], text: e ? code.slice(e.start, e.end) : "" };
  });
}


// ---------------------------------------------------------------- values that come from a variable
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod"]);
/** Every `const name = init` of the program with the function (or the program) it lives in: [{ name, init, start, scope: { start, end } }]. */
function collectDecls(ast) {
  const out = [];
  const visit = (node, scope) => {
    if (!node || typeof node.type !== "string") return;
    const here = FUNCTIONS.has(node.type) ? { start: node.start, end: node.end } : scope;
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init) out.push({ name: node.id.name, init: node.init, start: node.start, scope });
    if (node.type === "FunctionDeclaration" && node.id) out.push({ name: node.id.name, init: node, start: node.start, scope });
    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "extra" || key.endsWith("Comments")) continue;
      const v = node[key];
      if (Array.isArray(v)) for (const c of v) visit(c, here); else if (v && typeof v.type === "string") visit(v, here);
    }
  };
  visit(ast.program, { start: 0, end: Infinity });
  return out;
}
/** The declaration `name` refers to at `pos`: from the innermost scope that contains `pos`, the last one before it. */
function lookupDecl(decls, name, pos) {
  const c = decls.filter((d) => d.name === name && d.scope.start <= pos && pos <= d.scope.end && d.start < pos);
  if (!c.length) return null;
  const inner = Math.max(...c.map((d) => d.scope.start));
  return c.filter((d) => d.scope.start === inner).at(-1);
}
const keyOf = (p) => (p.key.type === "Identifier" ? p.key.name : p.key.type === "StringLiteral" ? p.key.value : null);
const propOf = (obj, key) => obj?.type === "ObjectExpression" ? obj.properties.find((p) => p.type === "ObjectProperty" && !p.computed && keyOf(p) === key)?.value : undefined;
/** `a.b.c` -> ["a", "b", "c"], or null when the expression is anything else. */
function memberPath(ex) {
  const keys = [];
  let n = ex;
  while (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
    if (n.computed) { if (n.property.type !== "StringLiteral") return null; keys.unshift(n.property.value); } else if (n.property.type === "Identifier") keys.unshift(n.property.name); else return null;
    n = n.object;
  }
  return n.type === "Identifier" ? [n.name, ...keys] : null;
}
/**
 * A prop written as `title={ph.progressTitle}` or `label={TITLE}`: where the literal behind it is written. `ph` can be an object
 * literal, a constant, or `useLsi({ cs: {...}, en: {...} })` (then there is one target per language). Resolves to
 * { path, via, targets: [{ lang, type, value, start, end }] } or null when the value is not a literal somewhere in the file.
 */
function resolveValueRef(ex, decls, pos, abs) {
  const path = memberPath(ex); if (!path) return null;
  let d = lookupDecl(decls, path[0], pos), init = d?.init, via = null, hops = 0;
  while (init?.type === "Identifier" && hops++ < 3) init = lookupDecl(decls, init.name, d.start)?.init ?? null;
  if (!init) return null;
  let roots; // [{ lang, node }]
  const callee = init.type === "CallExpression" ? (init.callee.type === "Identifier" ? init.callee.name : init.callee.property?.name) ?? "" : "";
  if (/Lsi$/.test(callee)) { // useLsi({ cs: {...}, en: {...} }): the text of the current language
    let arg = init.arguments[0], h = 0;
    while (arg?.type === "Identifier" && h++ < 3) arg = lookupDecl(decls, arg.name, d.start)?.init;
    if (arg?.type !== "ObjectExpression") return null;
    via = "useLsi";
    roots = arg.properties.filter((p) => p.type === "ObjectProperty" && !p.computed && propOf(arg, keyOf(p))?.type === "ObjectExpression").map((p) => ({ lang: keyOf(p), node: p.value }));
  } else roots = [{ lang: null, node: init }];
  const targets = [];
  for (const { lang, node } of roots) {
    let cur = node;
    for (const k of path.slice(1)) cur = propOf(cur, k);
    const lit = cur && literalOf(cur);
    if (lit && lit.type !== "null") targets.push({ lang, ...lit, start: abs(cur.start), end: abs(cur.end) });
  }
  if (!targets.length && path.length === 1) { const lit = literalOf(init); if (lit && lit.type !== "null") targets.push({ lang: null, ...lit, start: abs(init.start), end: abs(init.end) }); }
  return targets.length ? { path: path.join("."), via, targets } : null;
}

// ---------------------------------------------------------------- texts: a string, an LSI (one text per language) and where each is written
const LANGS = new Set(["cs", "en", "sk", "de", "pl", "fr", "es", "it", "ru", "uk", "nl", "pt", "hu", "ro", "sl", "hr", "da", "sv", "fi", "no", "ja", "zh", "ko"]);
const strLit = (n) => (n?.type === "StringLiteral" ? n.value : n?.type === "TemplateLiteral" && !n.expressions.length ? n.quasis[0].value.cooked : undefined);
/** Functions whose first parameters are language codes – `const t = (cs, en) => …`, `L(cs, en)`: name -> ["cs", "en"]. A call with literal texts is an LSI. */
function langFunctions(decls) {
  const out = new Map();
  for (const d of decls) {
    const f = d.init;
    if (!f || !["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(f.type)) continue;
    const langs = []; for (const p of f.params) { if (p.type === "Identifier" && LANGS.has(p.name)) langs.push(p.name); else break; }
    if (langs.length >= 2) out.set(d.name, langs);
  }
  return out;
}
/**
 * What an expression says as a text: { kind: "string" | "lsi", via, langs: [{ lang, value, start, end }] } or null. A string literal; an LSI object
 * `{ cs: "…", en: "…" }`; a call of a function that takes language codes (`t("Ano", "Yes")`); an element with an `lsi` prop (`<T lsi={…} />`);
 * and a variable, constant or member of an object that holds one of these (`TITLE`, `LABEL.save`, `ph.title` of `useLsi({ cs: {…}, en: {…} })`).
 */
function textOf(ex, cx, depth = 0) {
  if (!ex || depth > 5) return null;
  const range = (n) => ({ start: cx.abs(n.start), end: cx.abs(n.end) });
  const s = strLit(ex);
  if (s !== undefined) return { kind: "string", via: null, langs: [{ lang: null, value: s, ...range(ex) }] };
  if (ex.type === "ObjectExpression") {
    const ps = ex.properties;
    if (ps.length && ps.every((p) => p.type === "ObjectProperty" && !p.computed && LANGS.has(keyOf(p)) && strLit(p.value) !== undefined)) return { kind: "lsi", via: null, langs: ps.map((p) => ({ lang: keyOf(p), value: strLit(p.value), ...range(p.value) })) };
    return null;
  }
  if (ex.type === "CallExpression" && ex.callee.type === "Identifier") {
    const langs = cx.langFns.get(ex.callee.name); if (!langs) return null;
    const got = langs.map((lang, i) => ({ lang, a: ex.arguments[i] })).filter((x) => strLit(x.a) !== undefined).map((x) => ({ lang: x.lang, value: strLit(x.a), ...range(x.a) }));
    return got.length >= 2 ? { kind: "lsi", via: `${ex.callee.name}(…)`, langs: got } : null;
  }
  if (ex.type === "JSXElement") {
    const at = ex.openingElement.attributes.find((a) => a.type === "JSXAttribute" && a.name?.name === "lsi" && a.value?.type === "JSXExpressionContainer");
    const r = at && textOf(at.value.expression, cx, depth + 1);
    return r ? { ...r, via: r.via ?? `<${jsxName(ex.openingElement.name)} lsi>` } : null;
  }
  if (ex.type === "ConditionalExpression" || ex.type === "LogicalExpression") return null;
  const path = memberPath(ex);
  if (path) {
    const vr = resolveValueRef(ex, cx.decls, ex.start, cx.abs); // `ph.title` of useLsi({ cs: {…}, en: {…} }), `LABEL.save`, `TITLE`
    if (vr) return { kind: vr.targets.some((t) => t.lang) ? "lsi" : "string", via: vr.path, langs: vr.targets.map(({ lang, value, start, end }) => ({ lang, value, start, end })) };
    let d = lookupDecl(cx.decls, path[0], ex.start), init = d?.init, hops = 0;
    while (init?.type === "Identifier" && hops++ < 3) init = lookupDecl(cx.decls, init.name, d.start)?.init;
    for (const k of path.slice(1)) init = propOf(init, k);
    const r = init && init !== ex ? textOf(init, cx, depth + 1) : null;
    return r ? { ...r, via: path.join(".") } : null; // the variable the prop points to, not what is inside it
  }
  return null;
}
const publicText = (t) => (t ? { kind: t.kind, via: t.via, langs: t.langs.map(({ lang, value }) => ({ lang, value })) } : undefined);


/**
 * The array literal that holds the items of a list prop, wherever it is written: `[…]`, a constant, a function that returns it
 * (`getActionList={getActionList}`, `() => […]`), or a condition between arrays (`cond ? [{…}] : []`, `cond && […]`).
 * Of several arrays only the one that holds items counts; null when it is not one array.
 */
function findListArray(ex, decls, depth = 0) {
  if (!ex || depth > 5) return null;
  const only = (list) => { const found = list.map((e) => findListArray(e, decls, depth + 1)).filter((a) => a && a.elements.length); return found.length === 1 ? found[0] : null; };
  switch (ex.type) {
    case "ArrayExpression": return ex;
    case "ParenthesizedExpression": return findListArray(ex.expression, decls, depth + 1);
    case "Identifier": { const d = lookupDecl(decls, ex.name, ex.start); return d ? findListArray(d.init, decls, depth + 1) : null; }
    case "ConditionalExpression": return only([ex.consequent, ex.alternate]);
    case "LogicalExpression": return only([ex.left, ex.right]);
    case "ArrowFunctionExpression": case "FunctionExpression": case "FunctionDeclaration": return only(returnsOf(ex).map((r) => r.expr));
    default: return null;
  }
}

const collapse = (s) => String(s).replace(/\s+/g, " ").trim();
/** The texts an element shows as its children: `<Text>Hello</Text>` (a JSX text) and `{TITLE}` / `{t("Ano", "Yes")}` (a text written somewhere). */
function childTextsOf(el, script, cx) {
  const out = [];
  for (const c of el?.children ?? []) {
    if (c.type === "JSXText") { const text = collapse(c.value); if (text) out.push({ kind: "jsx", text, start: script.start + c.start, end: script.start + c.end }); }
    else if (c.type === "JSXExpressionContainer") { const t = textOf(c.expression, cx); if (t) out.push({ kind: "expr", via: t.via, langs: t.langs }); }
  }
  return out;
}

/**
 * The callbacks of `LIST.map((item) => …)` whose list is an array written in the file: `{ param, start, end, arr, list }`.
 * A prop written as `icon={item.icon}` inside such a callback takes its value from the items of that array (see resolveMapRef).
 */
function mapCallbacks(ast, decls, code) {
  const out = [];
  walk(ast.program, (n) => {
    if (n.type !== "CallExpression" && n.type !== "OptionalCallExpression") return;
    const c = n.callee;
    if (!/MemberExpression$/.test(c?.type ?? "") || c.computed || c.property?.name !== "map") return;
    const fn = n.arguments[0];
    if (!fn || !/FunctionExpression$/.test(fn.type)) return;
    const arr = findListArray(c.object, decls);
    // every callback counts for the copies an element is rendered in (loopOf); only an identifier parameter over an array of the file resolves `item.key` (resolveMapRef)
    out.push({ param: fn.params[0]?.type === "Identifier" ? fn.params[0].name : null, start: fn.start, end: fn.end, arr: arr?.elements.length ? arr : null, list: code.slice(c.object.start, c.object.end) });
  });
  return out;
}

// the keys that usually tell the items of a list apart, in the order they are tried
const LABEL_KEYS = ["name", "title", "label", "heading", "header", "caption", "text", "code", "id", "key", "value"];
/** The text of an item value: a literal, or a localized `{ cs: "…", en: "…" }`; null for anything else. */
function itemText(v) {
  const lit = literalOf(v);
  if (lit && lit.type !== "null") return lit;
  if (v?.type === "ObjectExpression") for (const lang of ["cs", "en"]) { const l = literalOf(propOf(v, lang)); if (l?.type === "string") return l; }
  return null;
}
/** What tells one item of a list from the others: `name: "Jan Novák"` (the first of LABEL_KEYS, else the first text), or the literal itself. */
function itemLabel(it) {
  if (!it || it.type === "SpreadElement") return null;
  if (it.type !== "ObjectExpression") { const l = literalOf(it); return l && l.type !== "null" ? JSON.stringify(l.value) : null; }
  const props = it.properties.filter((p) => p.type === "ObjectProperty" && !p.computed && keyOf(p) != null);
  const pick = LABEL_KEYS.map((k) => props.find((p) => keyOf(p) === k)).find((p) => p && itemText(p.value)) ?? props.find((p) => itemText(p.value)?.type === "string");
  return pick ? `${keyOf(pick)}: ${JSON.stringify(itemText(pick.value).value)}` : null;
}
/** The primitive values of an item (to find the item by the React key of a copy, `key={contact.name}`). */
function itemValues(it) {
  if (it?.type !== "ObjectExpression") { const l = literalOf(it); return l && l.type !== "null" ? [String(l.value)] : []; }
  return it.properties.filter((p) => p.type === "ObjectProperty" && !p.computed).map((p) => itemText(p.value)).filter(Boolean).map((l) => String(l.value));
}
/**
 * The `.map(…)` an element is written in (the innermost one): `{ list, count, items: [{ index, label, values }] }`. Such an element is one
 * JSX element of the file but is rendered once per item; the inspector can pick one copy and this says which item of the list it is.
 * `count` and `items` are null when the list is not an array written in the file (`rows.filter(…).map(…)`).
 */
function loopOf(maps, start, end, cache) {
  const around = maps.filter((m) => m.start <= start && end <= m.end);
  if (!around.length) return null;
  const m = around.reduce((a, b) => (b.start > a.start ? b : a));
  if (!cache.has(m)) cache.set(m, { list: m.list, count: m.arr ? m.arr.elements.length : null, items: m.arr ? m.arr.elements.map((it, index) => ({ index, label: itemLabel(it), values: itemValues(it) })) : null });
  return cache.get(m);
}
/** `item.icon` inside `LIST.map((item) => …)`: the literal of that key in every item of LIST, `{ list, path, items: [{ index, type, value, start, end }] }`. */
function resolveMapRef(ex, maps, abs) {
  const path = memberPath(ex);
  if (!path || path.length < 2) return null;
  const around = maps.filter((m) => m.arr && m.param === path[0] && m.start <= ex.start && ex.end <= m.end);
  if (!around.length) return null;
  const m = around.reduce((a, b) => (b.start > a.start ? b : a)); // the innermost callback with that parameter
  const items = [];
  m.arr.elements.forEach((it, index) => {
    let cur = it;
    for (const k of path.slice(1)) cur = propOf(cur, k);
    const lit = cur && literalOf(cur);
    if (lit && lit.type !== "null") items.push({ index, ...lit, start: abs(cur.start), end: abs(cur.end) });
  });
  return items.length ? { list: m.list, path: path.slice(1).join("."), items } : null;
}

/** `E`, `E.Block` of an identifier or a chain of plain member accesses; null for anything else. */
function dotted(n) {
  if (n?.type === "Identifier") return n.name;
  if (n?.type === "MemberExpression" && !n.computed && n.property.type === "Identifier") { const o = dotted(n.object); return o && `${o}.${n.property.name}`; }
  return null;
}

/**
 * The names a file binds to the uu5 libraries: Map local name -> what it stands for. An import binds itself (`Uu5Elements` -> `Uu5Elements`);
 * a constant of the file that names a library does too (`const E = Uu5Elements;` -> `E` stands for `Uu5Elements`, and
 * `const { Block, Text } = Uu5Elements;` -> `Block` stands for `Uu5Elements.Block`). Models like to write this: `<E.Block>` is still a uu5 component.
 */
export function uu5Bindings(ast) {
  const m = new Map();
  for (const s of ast.program.body) if (s.type === "ImportDeclaration" && UU5_SOURCE.test(s.source.value)) for (const sp of s.specifiers) m.set(sp.local.name, sp.local.name);
  for (let pass = 0; pass < 3; pass++) for (const st of ast.program.body) { // a few passes: a constant may name an earlier one
    const d = st.type === "ExportNamedDeclaration" ? st.declaration : st;
    if (d?.type !== "VariableDeclaration") continue;
    for (const v of d.declarations) {
      const src = dotted(v.init); if (!src) continue;
      const root = src.split(".")[0], base = m.get(root); if (base == null) continue;
      const full = base + src.slice(root.length);
      if (v.id.type === "Identifier") m.set(v.id.name, full);
      else if (v.id.type === "ObjectPattern") for (const p of v.id.properties) if (p.type === "ObjectProperty" && p.key.type === "Identifier" && p.value.type === "Identifier") m.set(p.value.name, `${full}.${p.key.name}`);
    }
  }
  return m;
}
/** The name of an element with its library alias resolved: `E.Block` -> `Uu5Elements.Block`. */
const canonName = (bindings, name) => { const root = name.split(/[.:]/)[0], b = bindings.get(root); return b && b !== root ? b + name.slice(root.length) : name; };

/** All JSX elements of the file in document order, with their attributes and source ranges (offsets into `html`). */
export function parseElements(html) {
  const elements = [];
  for (const script of babelScripts(html)) {
    let ast;
    try { ast = parse(script.code, { sourceType: "module", plugins: ["jsx"], errorRecovery: true, allowReturnOutsideFunction: true }); } catch { continue; }
    const imported = uu5Bindings(ast);
    // top-level `const NAME = <expr>` declarations: a prop written as `itemList={NAME}` is resolved to this value
    const decls = new Map();
    for (const st of ast.program.body) {
      const d = st.type === "ExportNamedDeclaration" ? st.declaration : st;
      if (d?.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier" && v.init && !decls.has(v.id.name)) decls.set(v.id.name, v.init);
    }
    const declList = collectDecls(ast), cx = { decls: declList, abs: (o) => script.start + o, langFns: langFunctions(declList) };
    const maps = mapCallbacks(ast, declList, script.code), loops = new Map();
    const found = [];
    const elOf = new Map();
    walk(ast.program, (n) => { if (n.type === "JSXOpeningElement") found.push(n); else if (n.type === "JSXElement") elOf.set(n.openingElement, n); });
    found.sort((a, b) => a.start - b.start);
    for (const n of found) {
      const name = jsxName(n.name), root = name.split(/[.:]/)[0];
      const abs = (o) => script.start + o;
      const attrs = n.attributes.map((a) => {
        if (a.type !== "JSXAttribute") return { spread: true, start: abs(a.start), end: abs(a.end), text: script.code.slice(a.start, a.end) };
        const attr = { name: jsxName(a.name), start: abs(a.start), end: abs(a.end) };
        if (!a.value) return { ...attr, type: "boolean", value: true, bare: true };
        if (a.value.type === "StringLiteral") return { ...attr, type: "string", value: a.value.value };
        if (a.value.type === "JSXExpressionContainer") {
          const lit = literalOf(a.value.expression);
          const code = script.code.slice(a.value.expression.start, a.value.expression.end);
          const ex = a.value.expression;
          if (lit) return { ...attr, ...lit, code };
          const init = ex.type === "Identifier" ? decls.get(ex.name) : null;
          const ref = init ? { name: ex.name, start: abs(init.start), end: abs(init.end), code: script.code.slice(init.start, init.end), json: jsonOf(init) } : null;
          const arr = (ex.type === "ArrayExpression" ? ex : init?.type === "ArrayExpression" ? init : null) ?? findListArray(ex, declList);
          const valueRef = resolveValueRef(ex, declList, ex.start, abs), resolvedText = textOf(ex, cx);
          const mapRef = valueRef ? null : resolveMapRef(ex, maps, abs);
          return { ...attr, type: "code", value: code, code, json: jsonOf(ex), branches: branchesOf(ex, script.code, abs), ...(ref ? { ref } : {}), ...(valueRef ? { valueRef } : {}), ...(mapRef ? { mapRef } : {}), ...(resolvedText ? { resolved: resolvedText } : {}), ...(arr ? { items: arrayItems(arr, script.code, abs, cx), itemsRange: { start: abs(arr.start), end: abs(arr.end) } } : {}) };
        }
        return { ...attr, type: "code", value: script.code.slice(a.value.start, a.value.end) };
      });
      elements.push({
        ordinal: elements.length, name: canonName(imported, name), uu5: /^[A-Z]/.test(root) && imported.has(root),
        start: abs(n.start), end: abs(n.end), nameEnd: abs(n.name.end), selfClosing: Boolean(n.selfClosing), attrs,
        snippet: script.code.slice(n.start, n.end), childTexts: childTextsOf(elOf.get(n), script, cx), loop: loopOf(maps, n.start, n.end, loops),
      });
    }
  }
  return elements;
}

/** The copy of the page that is shown in the preview: every uu5 component and every plain HTML element gets its ordinal as a prop. Any failure returns the page untouched. */
export function tagHtml(html) {
  try {
    const els = parseElements(html).filter((e) => e.uu5 || /^[a-z][\w-]*$/.test(e.name)); // uu5 components and plain HTML elements (a tile made of a <div>)
    let out = html;
    for (let i = els.length - 1; i >= 0; i--) out = out.slice(0, els[i].nameEnd) + ` ${SRC_ATTR}="${els[i].ordinal}"` + out.slice(els[i].nameEnd);
    return out;
  } catch { return html; }
}

const publicAttrs = (e) => e.attrs.filter((a) => !a.spread && a.name !== SRC_ATTR).map(({ name, type, value, code, bare, json, ref, branches, valueRef, mapRef, items, resolved }) => ({ name, type, value, code, bare, json, ...(items ? { listed: true, count: items.length } : {}), ...(resolved ? { resolved: publicText(resolved) } : {}), ...(valueRef ? { valueRef: { path: valueRef.path, via: valueRef.via, targets: valueRef.targets.map(({ lang, type: t, value: v }) => ({ lang, type: t, value: v })) } } : {}), ...(mapRef ? { mapRef: { list: mapRef.list, path: mapRef.path, items: mapRef.items.map(({ index, type: t, value: v }) => ({ index, type: t, value: v })) } } : {}), ...(branches ? { branches: branches.map(({ label, type: t, value: v, editable }) => ({ label, type: t, value: v, editable })) } : {}), ...(ref ? { ref: { name: ref.name, code: ref.code, json: ref.json } } : {}) }));

/** How many times the file writes `ICON.edit`-like reference `via`: what changing the constant (instead of this one place) would touch. */
function withUses(html, attrs) {
  return attrs.map((a) => {
    const via = a.resolved?.via;
    if (!via || !/^[\w$]+(\.[\w$]+)*$/.test(via)) return a;
    const n = (html.match(new RegExp(`(?<![\\w$.])${via.replace(/\./g, "\\.")}(?![\\w$])`, "g")) ?? []).length;
    return n ? { ...a, uses: n } : a;
  });
}

export function describeElement(html, ordinal) {
  const e = parseElements(html)[ordinal];
  if (!e) return null;
  return { ordinal: e.ordinal, name: e.name, uu5: e.uu5, selfClosing: e.selfClosing, attrs: withUses(html, publicAttrs(e)), spread: e.attrs.some((a) => a.spread), snippet: e.snippet, ...(e.loop ? { loop: e.loop } : {}) };
}

export function elementNames(html, ordinals) {
  const els = parseElements(html);
  return ordinals.map((o) => ({ ordinal: o, name: els[o]?.name ?? null }));
}

const safeAttrString = (s) => !/["\\\n\r&{}<>]/.test(s);

/** `{type, value}` -> the attribute text, e.g. {type:"string", value:"blue"} -> `colorScheme="blue"`. */
function attrSource(name, { type, value }) {
  if (type === "string") return safeAttrString(String(value)) ? `${name}="${value}"` : `${name}={${JSON.stringify(String(value))}}`;
  if (type === "number") { const n = Number(value); if (!Number.isFinite(n)) throw new Error("Not a number."); return `${name}={${n}}`; }
  if (type === "boolean") return value ? name : `${name}={false}`;
  if (type === "null") return `${name}={null}`;
  if (type === "code") {
    const code = String(value).trim();
    if (!code) throw new Error("The expression is empty.");
    try { parseExpression(code, { plugins: ["jsx"] }); } catch (e) { throw new Error(`Invalid expression: ${String(e.message).replace(/ \(\d+:\d+\)$/, "")}`); }
    return `${name}={${code}}`;
  }
  throw new Error(`Unknown value type ${type}.`);
}

/** Continuation lines of a multi-line value are indented like the line the value goes on. */
function reindent(text, html, pos) {
  if (!text.includes("\n")) return text;
  const lineStart = html.lastIndexOf("\n", pos - 1) + 1, indent = /^[ \t]*/.exec(html.slice(lineStart))[0];
  return text.replace(/\n/g, "\n" + indent);
}

function assertValid(html) {
  for (const script of babelScripts(html)) {
    try { parse(script.code, { sourceType: "module", plugins: ["jsx"], allowReturnOutsideFunction: true }); }
    catch (e) { throw new Error(`The change would break the file: ${String(e.message).replace(/ \(\d+:\d+\)$/, "")}`); }
  }
}

function element(html, ordinal) {
  const e = parseElements(html)[ordinal];
  if (!e) throw new Error("The component no longer exists in the file.");
  return e;
}

/** Sets (adds or replaces) one prop of the JSX element. Returns the new file content. */
export function setProp(html, ordinal, name, value) {
  if (!/^[A-Za-z_][\w.:-]*$/.test(name)) throw new Error(`Invalid prop name: ${name}`);
  const e = element(html, ordinal), cur = e.attrs.find((a) => a.name === name);
  if (value.type === "valueRef") { // the literal behind `title={ph.progressTitle}`, edited where it is written
    if (!cur?.valueRef) throw new Error(`“${name}” does not take its value from a literal in the file.`);
    const { to, from } = value.value, targets = cur.valueRef.targets;
    const same = targets.filter((t) => String(t.value) === String(from));
    const t = same.length === 1 ? same[0] : targets.length === 1 ? targets[0] : null;
    if (!t) throw new Error(`The value of ${cur.valueRef.path} is written in ${targets.length} places (${targets.map((x) => x.lang ?? "?").join(", ")}) and none of them is clearly the one shown. Edit it in the file or ask in the chat.`);
    const conv = t.type === "number" ? Number(to) : t.type === "boolean" ? to === true || to === "true" : String(to);
    const out = html.slice(0, t.start) + literalSource({ type: t.type, value: conv }, html.slice(t.start, t.end)) + html.slice(t.end);
    assertValid(out);
    return out;
  }
  if (value.type === "mapItem") { // `icon={m.icon}` in `MODULES.map((m) => …)`: the value in the item of MODULES that the shown copy comes from
    if (!cur?.mapRef) throw new Error(`“${name}” does not take its value from the items of a list in the file.`);
    const { to, from } = value.value, { list, path, items } = cur.mapRef;
    const same = items.filter((t) => String(t.value) === String(from));
    if (!same.length) throw new Error(`No item of ${list} has ${path} = “${from}”. Edit it in the file or ask in the chat.`);
    if (same.length > 1) throw new Error(`${same.length} items of ${list} have ${path} = “${from}”, so it is not clear which one this is. Edit it in the file or ask in the chat.`);
    const t = same[0], conv = t.type === "number" ? Number(to) : t.type === "boolean" ? to === true || to === "true" : String(to);
    const out = html.slice(0, t.start) + literalSource({ type: t.type, value: conv }, html.slice(t.start, t.end)) + html.slice(t.end);
    assertValid(out);
    return out;
  }
  if (value.type === "ref") { // edit the constant the prop refers to (`itemList={ROUTE_ACTION}`), not the attribute
    if (!cur?.ref) throw new Error(`“${name}” does not refer to a constant defined in the file.`);
    const code = String(value.value).trim();
    if (!code) throw new Error("The expression is empty.");
    try { parseExpression(code, { plugins: ["jsx"] }); } catch (err) { throw new Error(`Invalid expression: ${String(err.message).replace(/ \(\d+:\d+\)$/, "")}`); }
    const out = html.slice(0, cur.ref.start) + reindent(code, html, cur.ref.start) + html.slice(cur.ref.end);
    assertValid(out);
    return out;
  }
  // a later {...spread} wins over the props in front of it (`card="none" {...containerProps}`: splitProps puts card: undefined in it), so a prop
  // set here goes after the last spread: the value the user chose is the one that applies
  const lastSpread = [...e.attrs].reverse().find((a) => a.spread);
  const first = e.attrs[0], gap = first ? html.slice(e.nameEnd, first.start) : "";
  // a tag written with one attribute per line gets the new attribute on its own line, indented like the others
  const sep = gap.includes("\n") ? "\n" + gap.slice(gap.lastIndexOf("\n") + 1) : " ";
  let out;
  if (lastSpread && (!cur || cur.start < lastSpread.start)) {
    const text = reindent(attrSource(name, value), html, lastSpread.start);
    out = html.slice(0, lastSpread.end) + sep + text + html.slice(lastSpread.end);
    if (cur) { let from = cur.start; while (from > e.nameEnd && /\s/.test(html[from - 1])) from--; out = out.slice(0, from) + out.slice(cur.end); } // cur is in front of the spread: the positions before it are unchanged
  } else if (cur) out = html.slice(0, cur.start) + reindent(attrSource(name, value), html, cur.start) + html.slice(cur.end);
  else out = html.slice(0, e.nameEnd) + sep + reindent(attrSource(name, value), html, e.nameEnd) + html.slice(e.nameEnd);
  assertValid(out);
  return out;
}

/** Removes one prop (and the whitespace in front of it). */
export function removeProp(html, ordinal, name) {
  const e = element(html, ordinal), cur = e.attrs.find((a) => a.name === name);
  if (!cur) return html;
  let from = cur.start; while (from > e.nameEnd && /\s/.test(html[from - 1])) from--;
  const out = html.slice(0, from) + html.slice(cur.end);
  assertValid(out);
  return out;
}

// ---------------------------------------------------------------- nested items (object literals inside an array prop, e.g. ActionGroup itemList)

function itemOf(html, ordinal, prop, index, count) {
  const e = element(html, ordinal), attr = e.attrs.find((a) => a.name === prop);
  if (!attr?.items) throw new Error(`“${prop}” is built dynamically in the file (not a list written out in the JSX), so its items cannot be edited here. Ask in the chat instead.`);
  // the items the file lists, with the items of a conditional spread (`...(readOnly ? [] : [{…}])`) put in place of the spread
  const flat = attr.items.flatMap((it) => it.spreadItems ?? [it]);
  const items = attr.items.some((it) => it.spreadItems) && (count == null || flat.length === count) ? flat : attr.items;
  if (count != null && items.length !== count) throw new Error(`“${prop}” in the file has ${items.length} items but ${count} are rendered (some are added or filtered in code). Ask in the chat instead.`);
  const item = items[index];
  if (!item || item.kind !== "object") throw new Error(`Item ${index + 1} of “${prop}” is not an object written out in the JSX, so it cannot be edited here.`);
  return { e, attr, item };
}

export function describeItem(html, ordinal, prop, index, count) {
  const { e, item } = itemOf(html, ordinal, prop, index, count);
  const attrs = item.props.filter((p) => !p.spread).map(({ name, type, value, code, json, branches, resolved }) => ({ name, type, value, code, json, ...(resolved ? { resolved: publicText(resolved) } : {}), ...(branches ? { branches: branches.map(({ label, type: t, value: v, editable }) => ({ label, type: t, value: v, editable })) } : {}) }));
  return { ordinal: e.ordinal, name: null, uu5: true, selfClosing: true, attrs: withUses(html, attrs), spread: item.props.some((p) => p.spread), snippet: item.text, item: { prop, index }, ...(e.loop ? { loop: e.loop } : {}) };
}

const keySource = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
function propSource(name, { type, value }) {
  const key = keySource(name);
  if (type === "string") return `${key}: ${JSON.stringify(String(value))}`;
  if (type === "number") { const n = Number(value); if (!Number.isFinite(n)) throw new Error("Not a number."); return `${key}: ${n}`; }
  if (type === "boolean") return `${key}: ${Boolean(value)}`;
  if (type === "null") return `${key}: null`;
  if (type === "code") {
    const code = String(value).trim();
    if (!code) throw new Error("The expression is empty.");
    try { parseExpression(code, { plugins: ["jsx"] }); } catch (err) { throw new Error(`Invalid expression: ${String(err.message).replace(/ \(\d+:\d+\)$/, "")}`); }
    return `${key}: ${code}`;
  }
  throw new Error(`Unknown value type ${type}.`);
}

/** Sets (adds or replaces) one property of an object item. */
export function setItemProp(html, ordinal, prop, index, name, value, count) {
  const { item } = itemOf(html, ordinal, prop, index, count);
  const text = reindent(propSource(name, value), html, (item.props.find((p) => p.name === name) ?? item.props[0])?.start ?? item.openEnd);
  const cur = item.props.find((p) => p.name === name);
  let out;
  if (cur) out = html.slice(0, cur.start) + text + html.slice(cur.end);
  else if (!item.props.length) out = html.slice(0, item.openEnd) + ` ${text} ` + html.slice(item.closeStart);
  else {
    const first = item.props[0], gap = html.slice(item.openEnd, first.start);
    const sep = gap.includes("\n") ? "\n" + gap.slice(gap.lastIndexOf("\n") + 1) : " ";
    out = html.slice(0, item.openEnd) + sep + text + "," + html.slice(item.openEnd);
  }
  assertValid(out);
  return out;
}

/** Removes one property of an object item (with its comma). */
export function removeItemProp(html, ordinal, prop, index, name, count) {
  const { item } = itemOf(html, ordinal, prop, index, count);
  const cur = item.props.find((p) => p.name === name);
  if (!cur) return html;
  let end = cur.end; while (end < html.length && /[ \t]/.test(html[end])) end++;
  if (html[end] === ",") end++;
  let start = cur.start;
  const lineStart = html.lastIndexOf("\n", start - 1) + 1;
  if (/^[ \t]*$/.test(html.slice(lineStart, start))) { start = lineStart; while (end < html.length && /[ \t]/.test(html[end])) end++; if (html[end] === "\n") end++; }
  else while (end < html.length && html[end] === " ") end++;
  const out = html.slice(0, start) + html.slice(end);
  assertValid(out);
  return out;
}

// ---------------------------------------------------------------- the items of a list prop (add, remove, move, duplicate)

function listOf(html, ordinal, prop) {
  const e = element(html, ordinal), attr = e.attrs.find((a) => a.name === prop);
  if (!attr?.items || !attr.itemsRange) throw new Error(`“${prop}” is built dynamically in the file (not a list written out in the JSX), so its items cannot be edited here. Ask in the chat instead.`);
  return { e, attr, items: attr.items, range: attr.itemsRange };
}

/** The items of a list prop as the editor shows them: for each the properties written in it (objects) or its text (anything else). */
export function describeList(html, ordinal, prop) {
  const { items } = listOf(html, ordinal, prop);
  return {
    prop,
    items: items.map((it) => ({
      index: it.index, kind: it.kind, text: it.text,
      attrs: it.props.filter((p) => !p.spread).map(({ name, type, value, code, json, branches, resolved }) => ({ name, type, value, code, json, ...(resolved ? { resolved: publicText(resolved) } : {}), ...(branches ? { branches: branches.map(({ label, type: t, value: v, editable }) => ({ label, type: t, value: v, editable })) } : {}) })),
      spread: it.props.some((p) => p.spread),
    })),
  };
}

/** How the items of the list are laid out: on lines of their own (with the indentation) or on one line. */
function layoutOf(html, items) {
  const first = items[0];
  if (!first) return { multi: false, indent: "" };
  const lineStart = html.lastIndexOf("\n", first.start - 1) + 1, before = html.slice(lineStart, first.start);
  return /^[ \t]*$/.test(before) ? { multi: true, indent: before } : { multi: false, indent: "" };
}

/** `{ name: value, … }` for a new item; `props` = [{ name, type, value }]. */
function itemSource(props) {
  return props.length ? `{ ${props.map((p) => propSource(p.name, p)).join(", ")} }` : "{}";
}

/** Inserts `text` as the item number `at` (at the end when `at` is not before an item); the commas and the layout of the list are kept. */
function insertItem(html, { items, range }, text, at) {
  const lay = layoutOf(html, items), sep = lay.multi ? `\n${lay.indent}` : " ";
  if (!items.length) return html.slice(0, range.start + 1) + text + html.slice(range.end - 1);
  if (at != null && at < items.length) return html.slice(0, items[at].start) + text + "," + sep + html.slice(items[at].start);
  const last = items.at(-1);
  let p = last.end; while (p < html.length && /[ \t]/.test(html[p])) p++;
  if (html[p] === ",") return html.slice(0, p + 1) + sep + text + "," + html.slice(p + 1); // the list ends with a comma: so does the new item
  return html.slice(0, last.end) + "," + sep + text + html.slice(last.end);
}

/** Adds an object item (`props` = [{ name, type, value }]) at position `at` (default: the end). */
export function addItem(html, ordinal, prop, props, at) {
  const out = insertItem(html, listOf(html, ordinal, prop), itemSource(props ?? []), at);
  assertValid(out);
  return out;
}

/** Inserts a copy of the item right after it. */
export function duplicateItem(html, ordinal, prop, index) {
  const l = listOf(html, ordinal, prop), it = l.items[index];
  if (!it) throw new Error("That item no longer exists in the file.");
  const out = insertItem(html, l, html.slice(it.start, it.end), index + 1);
  assertValid(out);
  return out;
}

/** Removes the item with its comma (and its line). */
export function removeItem(html, ordinal, prop, index) {
  const { items, range } = listOf(html, ordinal, prop), it = items[index];
  if (!it) throw new Error("That item no longer exists in the file.");
  let out;
  if (items.length === 1) out = html.slice(0, range.start + 1) + html.slice(range.end - 1);
  else {
    let end = it.end; while (end < html.length && /[ \t]/.test(html[end])) end++;
    if (html[end] === ",") {
      end++;
      let start = it.start;
      const lineStart = html.lastIndexOf("\n", start - 1) + 1;
      if (/^[ \t]*$/.test(html.slice(lineStart, start))) { start = lineStart; while (end < html.length && /[ \t]/.test(html[end])) end++; if (html[end] === "\n") end++; }
      else while (end < html.length && html[end] === " ") end++;
      out = html.slice(0, start) + html.slice(end);
    } else { // the last item without a comma behind it: the comma in front of it goes
      const prev = items[index - 1];
      let c = prev.end; while (c < html.length && html[c] !== ",") c++;
      out = html.slice(0, c) + html.slice(it.end);
    }
  }
  assertValid(out);
  return out;
}

/** Replaces the whole item with `text` (any expression: an object, or something else); the text must be valid code. */
export function replaceItem(html, ordinal, prop, index, text) {
  const { items } = listOf(html, ordinal, prop), it = items[index];
  if (!it) throw new Error("That item no longer exists in the file.");
  const code = String(text).trim();
  if (!code) throw new Error("The item is empty (use Delete to remove it).");
  try { parseExpression(code, { plugins: ["jsx"] }); } catch (err) { throw new Error(`Invalid code: ${String(err.message).replace(/ \(\d+:\d+\)$/, "")}`); }
  const out = html.slice(0, it.start) + reindent(code, html, it.start) + html.slice(it.end);
  assertValid(out);
  return out;
}

/**
 * Several items of a list prop in one change: `op` = "remove" / "duplicate" with `indexes`, or "add" with `props` ([{ name, type, value }]) at the place `at`.
 * -> { html, removed } | { html, copies: [the indexes of the copies in the new list] } | { html, added: the index of the new item }. Throws like the single operations.
 */
export function changeItems(html, ordinal, prop, op, { indexes = [], props = [], at } = {}) {
  const idx = [...new Set(indexes.filter(Number.isInteger))].sort((a, b) => a - b);
  if (op === "remove" || op === "duplicate") {
    if (!idx.length) throw new Error("No item is chosen.");
    let out = html;
    for (const i of [...idx].reverse()) out = op === "remove" ? removeItem(out, ordinal, prop, i) : duplicateItem(out, ordinal, prop, i); // from the end: the indexes before are not moved
    return op === "remove" ? { html: out, removed: idx.length } : { html: out, copies: idx.map((i, k) => i + 1 + k) };
  }
  if (op === "add") {
    const count = listOf(html, ordinal, prop).items.length, place = Number.isInteger(at) ? Math.max(0, Math.min(at, count)) : count;
    return { html: addItem(html, ordinal, prop, props, place), added: place };
  }
  throw new Error("Unknown operation.");
}

/** Moves the item `from` to the place `to` (the other items shift); everything between the items (commas, comments, line breaks) stays where it is. */
export function moveItem(html, ordinal, prop, from, to) {
  const { items } = listOf(html, ordinal, prop);
  if (!items[from] || to < 0 || to >= items.length) throw new Error("That item cannot be moved there.");
  if (from === to) return html;
  const texts = items.map((it) => html.slice(it.start, it.end)), order = items.map((_, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]);
  let out = html;
  for (let i = items.length - 1; i >= 0; i--) out = out.slice(0, items[i].start) + texts[order[i]] + out.slice(items[i].end);
  assertValid(out);
  return out;
}

/**
 * Replaces the text of one language where it is written (a literal in an LSI object, an argument of `t("Ano", "Yes")`, a constant, …).
 * `scope` = { attr } for a prop of the element, or { item: { prop, index }, name } for a property of an item of a list prop.
 */
export function setText(html, ordinal, scope, langIdx, value) {
  const e = element(html, ordinal);
  const target = scope.item ? itemOf(html, ordinal, scope.item.prop, scope.item.index, null).item.props.find((p) => p.name === scope.name)?.resolved : e.attrs.find((a) => a.name === scope.attr)?.resolved;
  const t = target?.langs?.[langIdx];
  if (!t) throw new Error("That text is not written out as a literal in the file, so it cannot be edited here.");
  const out = html.slice(0, t.start) + literalSource({ type: "string", value: String(value) }, html.slice(t.start, t.end)) + html.slice(t.end);
  assertValid(out);
  return out;
}

/**
 * Changes a text that an element shows, found by what it says: `oldText` is what the page shows (the user double-clicked it), `value` the new text.
 * The places searched, in this order: a text child (`<Text>Hello</Text>`), a text child written elsewhere (`{TITLE}`, `{t("Ano", "Yes")}`: the text of
 * the language that says `oldText` is changed where it is written), a text prop (`header="Title"`, an LSI prop). Whitespace is not compared.
 * Throws when the element has no such text written out as a literal (it is computed, or part of a bigger text). -> the new file.
 */
export function editText(html, ordinal, oldText, value) {
  const e = element(html, ordinal), old = collapse(oldText), val = collapse(value);
  if (!old) throw new Error("There is no text to change.");
  if (!val) throw new Error("A text cannot be empty here (delete the component or the prop instead).");
  const literal = (t) => literalSource({ type: "string", value: val }, html.slice(t.start, t.end));
  const swap = (t) => html.slice(0, t.start) + literal(t) + html.slice(t.end);
  let out = null;
  const jsx = e.childTexts.find((c) => c.kind === "jsx" && c.text === old);
  if (jsx) {
    const raw = html.slice(jsx.start, jsx.end), lead = /^\s*/.exec(raw)[0], trail = /\s*$/.exec(raw)[0];
    out = html.slice(0, jsx.start) + lead + (/[{}<>&]/.test(val) ? `{${JSON.stringify(val)}}` : val) + trail + html.slice(jsx.end); // characters that mean something in JSX are written as a string expression
  }
  if (!out) for (const c of e.childTexts) { const t = c.kind === "expr" && c.langs.find((l) => collapse(l.value) === old); if (t) { out = swap(t); break; } }
  if (!out) for (const a of e.attrs) {
    if (a.spread) continue;
    if (a.type === "string" && collapse(a.value) === old) { out = setProp(html, ordinal, a.name, { type: "string", value: val }); break; }
    const t = a.resolved?.langs?.find((l) => collapse(l.value) === old);
    if (t) { out = swap(t); break; }
  }
  if (!out) throw new Error(`The text “${clip(old, 40)}” is not written out as a plain text of this component in the file (it may be computed, or part of a bigger text).`);
  assertValid(out);
  return out;
}

// ---------------------------------------------------------------- one branch of a conditional value

/** A literal value written the way the original was (same quote character when it is safe). */
function literalSource({ type, value }, original) {
  if (type === "string") {
    const q = original?.[0], v = String(value);
    if ((q === '"' || q === "'") && !v.includes(q) && !/[\\\n\r]/.test(v)) return `${q}${v}${q}`;
    return JSON.stringify(v);
  }
  if (type === "number") { const n = Number(value); if (!Number.isFinite(n)) throw new Error("Not a number."); return String(n); }
  if (type === "boolean") return value ? "true" : "false";
  if (type === "null") return "null";
  throw new Error(`Unknown value type ${type}.`);
}

function branchOf(owner, idx) {
  const b = owner?.branches?.[idx];
  if (!b) throw new Error("That condition no longer exists in the file.");
  if (!b.editable) throw new Error("This value is computed in code, so it cannot be edited here.");
  return b;
}

/** Sets the literal value of one branch of a conditional prop (`icon={open ? "a" : "b"}`). */
export function setBranch(html, ordinal, name, idx, value) {
  const e = element(html, ordinal), b = branchOf(e.attrs.find((a) => a.name === name), idx);
  const out = html.slice(0, b.start) + literalSource(value, html.slice(b.start, b.end)) + html.slice(b.end);
  assertValid(out);
  return out;
}

/** The same for a property of an item of a list prop. */
export function setItemBranch(html, ordinal, prop, index, name, idx, value, count) {
  const { item } = itemOf(html, ordinal, prop, index, count), b = branchOf(item.props.find((p) => p.name === name), idx);
  const out = html.slice(0, b.start) + literalSource(value, html.slice(b.start, b.end)) + html.slice(b.end);
  assertValid(out);
  return out;
}

// ---------------------------------------------------------------- the structure (decomposition) of a screen
const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod"]);
const MAX_STRUCT_NODES = 400, MAX_STRUCT_DEPTH = 8;
const clip = (s, n = 100) => { const t = String(s).replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const both = (a, b) => (a ? `${a} && ${b}` : b);

/** The render function of a component definition: the `render` method of createVisualComponent({…}), else the first function inside. */
function renderFunctionOf(init) {
  if (!init) return null;
  if (FUNCTION_TYPES.has(init.type)) return init;
  let render = null, first = null;
  walk(init, (n) => {
    if (!first && FUNCTION_TYPES.has(n.type)) first = n;
    if (!render && (n.type === "ObjectMethod" || n.type === "ObjectProperty") && !n.computed && keyOf(n) === "render") render = n.type === "ObjectMethod" ? n : n.value;
  });
  return render && FUNCTION_TYPES.has(render.type) ? render : first;
}

/** The expressions a function returns (not those of the functions inside it), each with the condition of the `if` it stands in. */
function returnsOf(fn) {
  if (fn.type === "ArrowFunctionExpression" && fn.body.type !== "BlockStatement") return [{ expr: fn.body, cond: "" }];
  const out = [];
  const visit = (n, cond) => {
    if (!n || typeof n.type !== "string") return;
    if (n.type === "ReturnStatement") { if (n.argument) out.push({ expr: n.argument, cond }); return; }
    if (FUNCTION_TYPES.has(n.type) && n !== fn) return;
    if (n.type === "IfStatement") { visit(n.consequent, both(cond, `${n.__code}`)); if (n.alternate) visit(n.alternate, cond); return; }
    for (const key of Object.keys(n)) {
      if (key === "loc" || key === "extra" || key.endsWith("Comments")) continue;
      const v = n[key];
      if (Array.isArray(v)) v.forEach((c) => visit(c, cond)); else if (v && typeof v.type === "string") visit(v, cond);
    }
  };
  visit(fn.body, "");
  return out;
}

/**
 * The structure of a screen in the notation of the decomposition of Unicorn: a tree of the components in the order of rendering.
 * Components defined in the file are opened, `.map(…)` is an iteration (relation "1:N"), `cond && <X/>` and `cond ? <A/> : <B/>` give the
 * condition of rendering (`render`), a non-literal `disabled={…}` the condition of disabling (`disabled`), plain HTML tags are skipped and
 * their children lifted. Every node of a JSX element carries its `ordinal` (the one of `parseElements`), so the inspector can show it.
 * -> a tree { name, kind, change?, note?, children? } or null when the file has no JSX.
 */
export function structureOf(html, name = "", { ordinal: only = null } = {}) {
  const scripts = [];
  let ordinal = 0, any = false;
  for (const script of babelScripts(html)) {
    let ast;
    try { ast = parse(script.code, { sourceType: "module", plugins: ["jsx"], errorRecovery: true, allowReturnOutsideFunction: true }); } catch { continue; }
    const imported = uu5Bindings(ast), found = [];
    walk(ast.program, (n) => { if (n.type === "JSXOpeningElement") found.push(n); });
    found.sort((a, b) => a.start - b.start);
    const ords = new Map(found.map((n) => [n.start, ordinal++]));
    if (found.length) any = true;
    scripts.push({ code: script.code, ast, imported, ords });
  }
  if (!any) return null;

  const defs = new Map(); // name -> { fn, sc }
  for (const sc of scripts) for (const st of sc.ast.program.body) {
    const d = st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration" ? st.declaration : st;
    if (d?.type === "FunctionDeclaration" && /^[A-Z]/.test(d.id?.name ?? "") && !defs.has(d.id.name)) defs.set(d.id.name, { fn: d, sc });
    else if (d?.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier" && /^[A-Z]/.test(v.id.name) && v.init && !defs.has(v.id.name)) {
      const fn = renderFunctionOf(v.init); if (fn) defs.set(v.id.name, { fn, sc });
    }
  }
  // the if-conditions of returns are read from the source: annotate the tests with their text
  for (const sc of scripts) walk(sc.ast.program, (n) => { if (n.type === "IfStatement") n.__code = clip(sc.code.slice(n.test.start, n.test.end)); });

  let count = 0;
  const stack = [];
  const withCond = (nodes, key, cond) => { if (cond) for (const n of nodes) n[key] = both(cond, n[key] ?? "").replace(/ && $/, ""); return nodes; };
  const text = (sc, n) => clip(sc.code.slice(n.start, n.end));

  function expr(e, sc) {
    if (!e || count > MAX_STRUCT_NODES) return [];
    switch (e.type) {
      case "JSXElement": return element(e, sc);
      case "JSXFragment": return children(e.children, sc);
      case "ParenthesizedExpression": return expr(e.expression, sc);
      case "LogicalExpression": {
        if (e.operator === "&&") return withCond(expr(e.right, sc), "render", text(sc, e.left));
        return [...expr(e.left, sc), ...expr(e.right, sc)];
      }
      case "ConditionalExpression": {
        const t = text(sc, e.test);
        return [...withCond(expr(e.consequent, sc), "render", t), ...withCond(expr(e.alternate, sc), "render", `!(${t})`)];
      }
      case "CallExpression": {
        const c = e.callee;
        if (c.type === "MemberExpression" && !c.computed && (c.property.name === "map" || c.property.name === "flatMap") && FUNCTION_TYPES.has(e.arguments[0]?.type)) {
          const nodes = fnResult(e.arguments[0], sc);
          for (const n of nodes) { n.relation = "1:N"; n.data ??= `item of ${text(sc, c.object)}`; }
          return nodes;
        }
        return [];
      }
      case "ArrowFunctionExpression": case "FunctionExpression": return fnResult(e, sc);
      default: return [];
    }
  }
  function fnResult(fn, sc) {
    const rets = returnsOf(fn), nodes = [], earlier = [];
    for (const { expr: ex, cond } of rets) {
      // a return after `if (x) return …` is rendered when none of the conditions before it holds
      nodes.push(...withCond(expr(ex, sc), "render", cond || earlier.map((c) => `!(${c})`).join(" && ")));
      if (cond) earlier.push(cond);
    }
    return nodes;
  }
  function children(list, sc) {
    const out = [];
    for (const c of list ?? []) {
      if (c.type === "JSXElement") out.push(...element(c, sc));
      else if (c.type === "JSXFragment") out.push(...children(c.children, sc));
      else if (c.type === "JSXExpressionContainer" && c.expression.type !== "JSXEmptyExpression") out.push(...expr(c.expression, sc));
    }
    return out;
  }
  function element(el, sc) {
    const open = el.openingElement, name = jsxName(open.name);
    const kids = [];
    // props that hold components (header={<Text/>}, component={<X/>}) belong to the component too
    let disabled = "";
    for (const a of open.attributes) {
      if (a.type !== "JSXAttribute" || a.value?.type !== "JSXExpressionContainer") continue;
      const prop = jsxName(a.name), ex = a.value.expression;
      if (prop === "disabled" && !literalOf(ex)) disabled = text(sc, ex);
      else if (prop !== "disabled") { const sub = expr(ex, sc); if (sub.length && (ex.type === "JSXElement" || ex.type === "JSXFragment" || ex.type === "ArrowFunctionExpression" || ex.type === "LogicalExpression" || ex.type === "ConditionalExpression")) kids.push(...sub.map((n) => ({ ...n, note: n.note ?? `prop ${prop}` }))); }
    }
    kids.push(...children(el.children, sc));
    const transparent = /^[a-z]/.test(name) || name === "Fragment" || name === "React.Fragment" || name === "";
    if (transparent) return kids;
    if (++count > MAX_STRUCT_NODES) return [];
    const local = defs.get(name);
    const node = { name: canonName(sc.imported, name), kind: sc.imported.has(name.split(".")[0]) ? "library" : "existing", ordinal: sc.ords.get(open.start) };
    if (disabled) node.disabled = disabled;
    if (local && !stack.includes(name) && stack.length < MAX_STRUCT_DEPTH && !kids.length) {
      stack.push(name);
      const inner = fnResult(local.fn, local.sc);
      stack.pop();
      node.note = "defined in this file";
      if (inner.length) node.children = inner;
    } else if (kids.length) node.children = kids;
    return [node];
  }

  // the root: what the page renders (`….render(<App/>)`), else the last component of the file
  let rootEl = null, rootSc = null;
  for (const sc of scripts) if (!rootEl) walk(sc.ast.program, (n) => {
    if (!rootEl && n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "render" && (n.arguments[0]?.type === "JSXElement" || n.arguments[0]?.type === "JSXFragment")) { rootEl = n.arguments[0]; rootSc = sc; }
  });
  let kids;
  if (rootEl) kids = expr(rootEl, rootSc);
  else { const last = [...defs.values()].at(-1); kids = last ? fnResult(last.fn, last.sc) : []; }
  const tree = { name: name ? `Screen: ${name}` : "Screen", kind: "screen" };
  if (kids.length) tree.children = kids;
  if (only != null) { // only the part inside one component: the component is the root
    const find = (n) => { if (n.ordinal === only) return n; for (const c of n.children ?? []) { const f = find(c); if (f) return f; } return null; };
    const part = find(tree);
    return part ? { ...part, kind: part.kind === "screen" ? "screen" : part.kind } : null;
  }
  return tree;
}

/** The structure as text for the agent: one line per component, indented; ×N = once per item, [R: …] rendered when, [D: …] disabled when. */
export function structureOutline(tree) {
  const lines = [];
  const walkTree = (n, depth) => {
    const tags = [n.relation ? "×N" : "", n.render ? `[R: ${n.render}]` : "", n.disabled ? `[D: ${n.disabled}]` : "", n.label ? `// ${n.label}` : "", n.data ? `← ${n.data}` : "", n.note ? `(${n.note})` : ""].filter(Boolean);
    lines.push(`${"  ".repeat(depth)}${n.name}${tags.length ? ` ${tags.join(" ")}` : ""}`);
    for (const c of n.children ?? []) walkTree(c, depth + 1);
  };
  walkTree(tree, 0);
  return lines.join("\n");
}

// ---------------------------------------------------------------- moving JSX elements (the rearranged structure of a screen, done in the file)
const MV = "data-mv";
/** Every JSX element gets a temporary attribute with its ordinal, so that it can be found again after another one was moved. */
function tagMv(html) {
  const els = parseElements(html);
  let out = html;
  for (let i = els.length - 1; i >= 0; i--) out = out.slice(0, els[i].nameEnd) + ` ${MV}="${els[i].ordinal}"` + out.slice(els[i].nameEnd);
  return out;
}
const stripMv = (html) => html.replace(new RegExp(` ${MV}="\\d+"`, "g"), "");

/** The JSX elements of the file with what is needed to move them: the whole range, the parent, the function they are in. */
function jsxLayout(html) {
  const out = [];
  babelScripts(html).forEach((script, si) => {
    let ast;
    try { ast = parse(script.code, { sourceType: "module", plugins: ["jsx"], errorRecovery: true, allowReturnOutsideFunction: true }); } catch { return; }
    const local = new Set();
    for (const st of ast.program.body) {
      const d = st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration" ? st.declaration : st;
      if (d?.type === "FunctionDeclaration" && d.id) local.add(d.id.name);
      else if (d?.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier" && v.init) local.add(v.id.name);
    }
    const visit = (n, parent, fn) => {
      if (!n || typeof n.type !== "string") return;
      const f = FUNCTION_TYPES.has(n.type) ? n : fn;
      if (n.type === "JSXElement") {
        const attr = n.openingElement.attributes.find((a) => a.type === "JSXAttribute" && jsxName(a.name) === MV);
        out.push({
          id: attr ? Number(attr.value.value) : null, name: jsxName(n.openingElement.name), script: si, fn: f,
          start: script.start + n.start, end: script.start + n.end,
          closeStart: n.closingElement ? script.start + n.closingElement.start : null, selfClosing: !n.closingElement,
          viaChild: Boolean(parent && (parent.type === "JSXElement" || parent.type === "JSXFragment") && parent.children.includes(n)),
          isLocal: local.has(jsxName(n.openingElement.name)),
        });
      }
      for (const key of Object.keys(n)) {
        if (key === "loc" || key === "extra" || key.endsWith("Comments")) continue;
        const v = n[key];
        if (Array.isArray(v)) v.forEach((c) => visit(c, n, f)); else if (v && typeof v.type === "string") visit(v, n, f);
      }
    };
    visit(ast.program, null, null);
  });
  return out;
}

const lineOf = (html, start, end) => {
  const ls = html.lastIndexOf("\n", start - 1) + 1, nl = html.indexOf("\n", end), le = nl < 0 ? html.length : nl;
  return { ls, le, nl, own: /^[ \t]*$/.test(html.slice(ls, start)) && /^[ \t]*$/.test(html.slice(end, le)), indent: /^[ \t]*/.exec(html.slice(ls, start))[0] };
};
/** The lines of a piece of code with their indentation changed from `from` to `to`. */
const shift = (text, from, to) => text.split("\n").map((l, i) => (i === 0 ? l : to + (l.startsWith(from) ? l.slice(from.length) : l.replace(/^[ \t]+/, "")))).join("\n");

/**
 * The edit that puts `code` (an element written without indentation) before / after / inside the element `T` (from `jsxLayout`).
 * -> { edit: { start, end, text }, off: where the code begins inside `edit.text` }.
 */
function placement(html, T, position, code) {
  const t = lineOf(html, T.start, T.end);
  const own = (at, indent) => ({ edit: { start: at, end: at, text: `${indent}${shift(code, "", indent)}\n` }, off: indent.length });
  const bare = (at) => ({ edit: { start: at, end: at, text: code }, off: 0 });
  if (position === "before") return t.own ? own(t.ls, t.indent) : bare(T.start);
  if (position === "after") {
    if (!t.own) return bare(T.end);
    return t.nl < 0 ? { edit: { start: t.le, end: t.le, text: `\n${t.indent}${shift(code, "", t.indent)}` }, off: 1 + t.indent.length } : own(t.nl + 1, t.indent);
  }
  if (T.selfClosing) {
    const open = html.slice(T.start, T.end - 2).replace(/\s+$/, ""), indent = t.indent;
    return { edit: { start: T.start, end: T.end, text: `${open}>\n${indent}  ${shift(code, "", `${indent}  `)}\n${indent}</${T.name}>` }, off: open.length + 2 + indent.length + 2 };
  }
  const c = lineOf(html, T.closeStart, T.closeStart + `</${T.name}>`.length);
  return c.own ? own(c.ls, `${c.indent}  `) : bare(T.closeStart);
}

/**
 * Moves the JSX element `op.id` (its ordinal in the file as it was) before / after / inside the element `op.target`.
 * Only the safe case is done: both are plain JSX children in the same function (a condition, a list, a prop, the root of a component
 * and a move into another component are not). -> { html } or { error: why }.
 */
function moveElement(html, op) {
  const L = jsxLayout(html), E = L.find((x) => x.id === op.id), T = L.find((x) => x.id === op.target);
  const nm = `${op.name ?? "the component"}`;
  if (!E || !T) return { error: `${nm} is not a JSX element written in the file` };
  if (E === T) return { error: "a component cannot be moved onto itself" };
  if (E.script !== T.script) return { error: `${nm} and its new place are in different scripts` };
  if (!E.viaChild) return { error: `${nm} is not a plain child in the JSX (it is in a condition, a list, a prop, or it is the root of a component)` };
  if (T.start >= E.start && T.end <= E.end) return { error: `${nm} cannot be moved into itself` };
  if (E.fn !== T.fn) return { error: `${nm} would move into another function or component` };
  if (op.position === "inside") { if (T.isLocal) return { error: `${T.name} is a component of this file: what is put inside it is shown only when it renders its children` }; }
  else if (!T.viaChild) return { error: `the new place next to ${T.name} is not a plain child in the JSX` };

  const e = lineOf(html, E.start, E.end);
  const code = shift(html.slice(E.start, E.end), e.indent, "");
  const edits = [{ start: e.own ? e.ls : E.start, end: e.own ? (e.nl < 0 ? e.le : e.nl + 1) : E.end, text: "" }, placement(html, T, op.position, code).edit];
  const sorted = edits.sort((a, b) => b.start - a.start);
  for (let i = 1; i < sorted.length; i++) if (sorted[i].end > sorted[i - 1].start) return { error: `${nm} cannot be moved there (the places overlap)` };
  let out = html;
  for (const ed of sorted) out = out.slice(0, ed.start) + ed.text + out.slice(ed.end);
  try { assertValid(out); } catch (err) { return { error: `the moved code would not be valid (${String(err.message).slice(0, 80)})` }; }
  return { html: out };
}

/**
 * Moves of the rearranged structure, in the order they were made: `ops` = [{ ordinal, target, position: "before" | "after" | "inside", name?, targetName? }]
 * (ordinals as the file had them before the first move). -> { html, applied: [index], failed: [{ index, reason }], moved: [the ordinals of the moved elements in the new file] }.
 */
export function moveElements(html, ops) {
  let cur = tagMv(html);
  const applied = [], failed = [];
  ops.forEach((op, i) => {
    if (!Number.isInteger(op.ordinal) || !Number.isInteger(op.target)) return void failed.push({ index: i, reason: `${op.name ?? "the component"} or its new place is not a JSX element written in the file` });
    const r = moveElement(cur, { id: op.ordinal, target: op.target, position: op.position, name: op.name });
    if (r.error) failed.push({ index: i, reason: r.error }); else { cur = r.html; applied.push(i); }
  });
  // where the moved elements are in the new file (the temporary attribute still tells which is which): to mark them again after the page is rendered
  const at = new Map(parseElements(cur).map((e) => [Number(e.attrs.find((a) => a.name === MV)?.value), e.ordinal]));
  const moved = applied.map((i) => at.get(ops[i].ordinal)).filter(Number.isInteger);
  return { html: stripMv(cur), applied, failed, moved };
}

/** The names that the babel scripts of the file import or declare at the top level. */
function boundNames(html) {
  const names = new Set();
  for (const script of babelScripts(html)) {
    let ast;
    try { ast = parse(script.code, { sourceType: "module", plugins: ["jsx"], errorRecovery: true, allowReturnOutsideFunction: true }); } catch { continue; }
    for (const st of ast.program.body) {
      if (st.type === "ImportDeclaration") for (const sp of st.specifiers) names.add(sp.local.name);
      const d = st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration" ? st.declaration : st;
      if (d?.type === "FunctionDeclaration" && d.id) names.add(d.id.name);
      else if (d?.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier") names.add(v.id.name);
    }
  }
  return names;
}

/** `import Root from "source";` after the last import of the first babel script that has imports (same indentation). null when the file has no import to follow. */
function addImport(html, root, source) {
  for (const script of babelScripts(html)) {
    let ast;
    try { ast = parse(script.code, { sourceType: "module", plugins: ["jsx"], errorRecovery: true, allowReturnOutsideFunction: true }); } catch { continue; }
    const imports = ast.program.body.filter((st) => st.type === "ImportDeclaration");
    if (!imports.length) continue;
    const lastImport = imports.at(-1), at = script.start + lastImport.end, ls = html.lastIndexOf("\n", script.start + lastImport.start - 1) + 1;
    const indent = /^[ \t]*/.exec(html.slice(ls, script.start + lastImport.start))[0];
    return html.slice(0, at) + `\n${indent}import ${root} from "${source}";` + html.slice(at);
  }
  return null;
}

/**
 * Puts a new JSX element (`op.snippet`, one element written as JSX) before / after / inside the element `op.target` (its ordinal in the file).
 * Same safe cases as the move: a plain JSX child of a function, or the inside of an element that is not a component written in the file.
 * -> { html, ordinal: the ordinal of the new element in the new file, addedImport?: the name whose import was added (`op.imports`), missingImport?: the name the snippet uses that the file does not import }, or { error: why }.
 */
export function insertElement(html, op) {
  const nm = op.name ?? "the component", snippet = String(op.snippet ?? "").trim();
  let root;
  try { root = parseExpression(snippet, { plugins: ["jsx"] }); } catch (err) { return { error: `the code of ${nm} is not valid JSX (${String(err.message).slice(0, 80)})` }; }
  if (root.type !== "JSXElement") return { error: `the code of ${nm} must be one JSX element` };
  if (!Number.isInteger(op.target) || !["before", "after", "inside"].includes(op.position)) return { error: "the place for the new component is not set" };
  const tagged = tagMv(html), T = jsxLayout(tagged).find((x) => x.id === op.target);
  if (!T) return { error: "the place for the new component is not a JSX element written in the file" };
  if (op.position === "inside") { if (T.isLocal) return { error: `${T.name} is a component of this file: what is put inside it is shown only when it renders its children` }; }
  else if (!T.viaChild) return { error: `the place next to ${T.name} is not a plain child in the JSX (it is in a condition, a list, a prop, or it is the root of a component)` };

  const { edit, off } = placement(tagged, T, op.position, snippet);
  const codeAt = edit.start + off, ordinal = parseElements(tagged).filter((e) => e.start < codeAt).length;
  const out = stripMv(tagged.slice(0, edit.start) + edit.text + tagged.slice(edit.end));
  try { assertValid(out); } catch (err) { return { error: `the new code would not be valid (${String(err.message).slice(0, 80)})` }; }
  const used = jsxName(root.openingElement.name).split(/[.:]/)[0];
  if (!/^[A-Z]/.test(used) || boundNames(out).has(used)) return { html: out, ordinal };
  // `op.imports` = { Root: "module" } of the libraries that may be imported without more dependencies: the import is added to the file
  const withImport = op.imports?.[used] ? addImport(out, used, op.imports[used]) : null;
  if (withImport) { try { assertValid(withImport); return { html: withImport, ordinal, addedImport: used }; } catch { /* reported as missing */ } }
  return { html: out, ordinal, missingImport: used };
}

/**
 * Removes JSX elements of the file (`ordinals` as the file has them now), the way the move takes one out: the whole line when the element is alone on it.
 * Only plain JSX children are removed (not one in a condition, a list or a prop, and not the root of a component: the rest of the code would need a decision).
 * An element inside one that is removed too goes with it. -> { html, applied: [ordinal], failed: [{ ordinal, reason }] }.
 */
export function removeElements(html, ordinals) {
  let cur = tagMv(html);
  const applied = [], failed = [];
  for (const id of ordinals) {
    if (!Number.isInteger(id)) { failed.push({ ordinal: id, reason: "it is not a JSX element written in the file" }); continue; }
    const E = jsxLayout(cur).find((x) => x.id === id);
    if (!E) { if (parseElements(html)[id]) applied.push(id); else failed.push({ ordinal: id, reason: "it is not a JSX element written in the file" }); continue; } // gone with an element that was removed before it
    if (!E.viaChild) { failed.push({ ordinal: id, reason: `${E.name} is not a plain child in the JSX (it is in a condition, a list, a prop, or it is the root of a component)` }); continue; }
    const e = lineOf(cur, E.start, E.end);
    const out = e.own ? cur.slice(0, e.ls) + cur.slice(e.nl < 0 ? e.le : e.nl + 1) : cur.slice(0, E.start) + cur.slice(E.end);
    try { assertValid(stripMv(out)); } catch (err) { failed.push({ ordinal: id, reason: `the file would not be valid without ${E.name} (${String(err.message).slice(0, 80)})` }); continue; }
    cur = out; applied.push(id);
  }
  return { html: stripMv(cur), applied, failed };
}

/**
 * Copies of JSX elements, each put right after its original (the same safe cases as the insert: a plain child of a function).
 * `ordinals` as the file has them now. -> { html, copies: [the ordinals of the copies in the new file], failed: [{ ordinal, reason }] }.
 */
export function duplicateElements(html, ordinals) {
  const ids = [...new Set((ordinals ?? []).filter(Number.isInteger))].sort((a, b) => b - a); // from the end of the file: an insert does not move the ordinals before it
  let cur = html;
  const failed = [], copies = [];
  for (const id of ids) {
    const tagged = tagMv(cur), E = jsxLayout(tagged).find((x) => x.id === id);
    if (!E) { failed.push({ ordinal: id, reason: "it is not a JSX element written in the file" }); continue; }
    const snippet = shift(stripMv(tagged.slice(E.start, E.end)), lineOf(tagged, E.start, E.end).indent, "");
    const before = parseElements(cur).length, r = insertElement(cur, { target: id, position: "after", snippet, name: E.name });
    if (r.error) { failed.push({ ordinal: id, reason: r.error }); continue; }
    const size = parseElements(r.html).length - before;
    for (let i = 0; i < copies.length; i++) if (copies[i] >= r.ordinal) copies[i] += size; // the copies of later elements move down by what was inserted before them
    copies.push(r.ordinal); cur = r.html;
  }
  return { html: cur, copies, failed };
}

/** The wrapper that marks a section of a screen as behind authorization (see restricted.mjs). */
const RESTRICTED = "data-uu5mock-restricted";
const restrictedOf = (e) => (e?.name === "div" ? e.attrs.find((a) => a.name === RESTRICTED) : null);

/**
 * The mark of a section behind authorization on the element `ordinal`, or on the wrapper it is the only child of.
 * -> { ordinal, access } (access: for whom, "" when not said) or null when it is not marked.
 */
export function restrictedOfElement(html, ordinal) {
  const els = parseElements(html), e = els[ordinal];
  if (!e) return null;
  const own = restrictedOf(e);
  if (own) return { ordinal, access: String(own.value ?? "") };
  const w = wrapperOf(html, ordinal);
  return w ? { ordinal: w.id, access: String(restrictedOf(els[w.id]).value ?? "") } : null;
}
/** The restricted wrapper whose only child is the element `ordinal` (whitespace aside), from jsxLayout of the tagged file. */
function wrapperOf(html, ordinal) {
  const tagged = tagMv(html), L = jsxLayout(tagged), E = L.find((x) => x.id === ordinal), els = parseElements(html);
  if (!E) return null;
  const P = L.filter((x) => x.start < E.start && x.end > E.end && !x.selfClosing).sort((a, b) => b.start - a.start)[0];
  if (!P || !restrictedOf(els[P.id])) return null;
  const openEnd = tagged.indexOf(">", tagged.indexOf(`${MV}="${P.id}"`)) + 1;
  return tagged.slice(openEnd, E.start).trim() === "" && tagged.slice(E.end, P.closeStart).trim() === "" ? { ...P, tagged } : null;
}

/**
 * Marks the element `ordinal` as a section behind authorization (`access`: for whom, "" when not said), changes for whom on a marked one,
 * or with `access` null takes the mark away (the wrapper goes, its content stays). The mark is a wrapper
 * <div data-uu5mock-restricted="…"> around the element, or the element itself when it is such a div.
 * -> { html, ordinal: of the wrapper (or of the element once unwrapped) } or { error }.
 */
export function setRestricted(html, ordinal, access) {
  const els = parseElements(html), e = els[ordinal];
  if (!e) return { error: "The component no longer exists in the file." };
  const value = access == null ? null : String(access).trim().slice(0, 160);
  const marked = restrictedOf(e) ? { id: ordinal } : wrapperOf(html, ordinal);
  try {
    if (marked && value !== null) return { html: setProp(html, marked.id, RESTRICTED, { type: "string", value }), ordinal: marked.id };
    if (!marked && value === null) return { html, ordinal };
    const tagged = tagMv(html), L = jsxLayout(tagged);
    if (marked) { // unwrap: the content of the wrapper takes its place
      const W = L.find((x) => x.id === marked.id), openEnd = tagged.indexOf(">", tagged.indexOf(`${MV}="${W.id}"`)) + 1;
      const inner = tagged.slice(openEnd, W.closeStart).replace(/^\s*\n/, "").replace(/\n\s*$/, "");
      const ind = lineOf(tagged, W.start, W.end).indent, innerInd = /^[ \t]*/.exec(inner)[0];
      if (W.selfClosing || !inner.trim()) return { error: "The marked section is empty." };
      const kids = L.filter((x) => x.start >= openEnd && x.end <= W.closeStart && !L.some((y) => y !== x && y.start >= openEnd && y.end <= W.closeStart && y.start <= x.start && y.end >= x.end));
      if (kids.length > 1 && !W.viaChild) return { error: "The marked section holds more than one component and it is not a plain child in the JSX: take the mark away in the chat." };
      const out = stripMv(tagged.slice(0, W.start) + shift(inner.trimStart(), innerInd, ind) + tagged.slice(W.end));
      assertValid(out);
      return { html: out, ordinal: W.id };
    }
    const E = L.find((x) => x.id === ordinal);
    if (!E) return { error: "The component is not a JSX element written in the file." };
    const ind = lineOf(tagged, E.start, E.end).indent, code = shift(tagged.slice(E.start, E.end), ind, ind + "  ");
    const open = `<div ${attrSource(RESTRICTED, { type: "string", value })}>`;
    const out = stripMv(tagged.slice(0, E.start) + `${open}\n${ind}  ${code}\n${ind}</div>` + tagged.slice(E.end));
    assertValid(out);
    return { html: out, ordinal };
  } catch (err) { return { error: String(err.message) }; }
}
