/**
 * Auto arrange of the canvas ("View → Arrange screens"): the screens flow left to right and wrap into rows; a screen with variants is one block,
 * the original on top and its variants in a row below it. Pure: `items` are [{ file, w, h }] in reading order, `groups` come from `groupVariants`.
 * -> Map of file -> { x, y }.
 */
export function flowLayout(items, groups = [], { gap = 120, rowGap = 270, rowExtra = 150, minRow = 4600 } = {}) {
  const byFile = new Map(items.map((i) => [i.file, i])), byBase = new Map(groups.map((g) => [g.base, g]));
  const child = new Set(groups.flatMap((g) => g.members.slice(1).map((m) => m.file).filter((f) => byFile.has(f) && byFile.has(g.base))));
  const blocks = [];
  for (const it of items) {
    if (child.has(it.file)) continue;
    const kids = (byBase.get(it.file)?.members.slice(1) ?? []).map((m) => byFile.get(m.file)).filter(Boolean);
    const kidsW = kids.reduce((s, k) => s + k.w, 0) + gap * Math.max(0, kids.length - 1);
    blocks.push({ it, kids, w: Math.max(it.w, kidsW), h: kids.length ? it.h + rowGap + Math.max(...kids.map((k) => k.h)) : it.h });
  }
  const out = new Map(), maxRow = Math.max(minRow, ...blocks.map((b) => b.w));
  let x = 0, y = 0, rowH = 0;
  for (const b of blocks) {
    if (x > 0 && x + b.w > maxRow) { x = 0; y += rowH + gap + rowExtra; rowH = 0; } // rowExtra: room for the next row's title bar, which grows when zoomed out
    out.set(b.it.file, { x, y });
    let kx = x; for (const k of b.kids) { out.set(k.file, { x: kx, y: y + b.it.h + rowGap }); kx += k.w + gap; }
    x += b.w + gap; rowH = Math.max(rowH, b.h);
  }
  return out;
}

/**
 * Screens that lie on top of another one (more than half of the smaller one covered), as a saved layout can have them:
 * each such screen, after the first of the stack, is moved to the right of all the screens. `rects`: { file: { x, y, w, h } },
 * in the order the screens were put on the canvas. Returns [[file, x, y]] for the screens to move (none when nothing overlaps).
 */
export function unstack(rects, { gap = 120 } = {}) {
  const list = Object.entries(rects), placed = [], moves = [];
  let right = Math.max(-gap, ...list.map(([, r]) => r.x + r.w));
  const covered = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 && w * h > 0.5 * Math.min(a.w * a.h, b.w * b.h);
  };
  for (const [file, r] of list) {
    if (placed.some((p) => covered(p, r))) { const x = right + gap; moves.push([file, x, r.y]); placed.push({ ...r, x }); right = x + r.w; }
    else placed.push(r);
  }
  return moves;
}
