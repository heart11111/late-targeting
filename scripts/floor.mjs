// Range floor geometry. Pure functions (no Foundry globals) so they can be unit-tested.
// The floor is drawn once per session: as rows of filled cells (rangeRuns, kept to the scene) and one or two
// outline polygons (rangeOutline). Both grow with the height of the range, not with its area.

/** Foundry CONST.GRID_DIAGONALS values. */
export const DIAGONALS = Object.freeze({
  EQUIDISTANT: 0, EXACT: 1, APPROXIMATE: 2, RECTILINEAR: 3, ALTERNATING_1: 4, ALTERNATING_2: 5, ILLEGAL: 6,
});

/**
 * Distance in grid cells from a token edge to a cell, given how many cells it lies
 * beyond the token horizontally (dx) and vertically (dy). An adjacent cell is 1.
 */
export function cellDistance(dx, dy, diagonals = DIAGONALS.EQUIDISTANT) {
  dx = Math.abs(dx); dy = Math.abs(dy);
  const hi = Math.max(dx, dy), lo = Math.min(dx, dy);
  switch (diagonals) {
    case DIAGONALS.EXACT: return Math.hypot(dx, dy);
    case DIAGONALS.APPROXIMATE: return hi + lo * 0.5;
    case DIAGONALS.ALTERNATING_1: return hi + Math.floor(lo / 2);
    case DIAGONALS.ALTERNATING_2: return hi + Math.ceil(lo / 2);
    case DIAGONALS.RECTILINEAR:
    case DIAGONALS.ILLEGAL: return dx + dy;
    case DIAGONALS.EQUIDISTANT:
    default: return hi;
  }
}

/** Cells a token edge is from cell (col,row): 0 inside the token's columns/rows. */
export function cellsBeyond(col, row, box) {
  const dx = Math.max(0, box.c0 - col, col - box.c1);
  const dy = Math.max(0, box.r0 - row, row - box.r1);
  return { dx, dy };
}

/** For each vertical step dy = 0..R, how far sideways (cells) the range reaches. */
export function rowReach(rangeCells, diagonals) {
  const out = [];
  for (let dy = 0; dy <= rangeCells; dy++) {
    let w = -1;
    while (cellDistance(w + 1, dy, diagonals) <= rangeCells + 1e-9) w++;
    out.push(w);
  }
  return out;
}

/** Drop vertices that lie on a straight line between their neighbours. */
export function simplify(points) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    out.push(p);
  }
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
      if ((b[0] - a[0]) * (c[1] - a[1]) === (b[1] - a[1]) * (c[0] - a[0])) { out.splice(i, 1); changed = true; break; }
    }
  }
  return out;
}

/**
 * Outline of every cell within `rangeCells` of a token box {c0,r0,c1,r1} (inclusive cell
 * indices), as grid-corner coordinates [col,row]: a staircase that follows the diagonal rule.
 */
export function rangeOutline(box, rangeCells, diagonals) {
  if (!(rangeCells >= 0)) return [];
  const reach = rowReach(rangeCells, diagonals);
  const rows = [];
  for (let k = rangeCells; k >= 1; k--) rows.push({ row: box.r0 - k, w: reach[k] });
  for (let r = box.r0; r <= box.r1; r++) rows.push({ row: r, w: reach[0] });
  for (let k = 1; k <= rangeCells; k++) rows.push({ row: box.r1 + k, w: reach[k] });
  const live = rows.filter(r => r.w >= 0);
  const right = [], left = [];
  for (const { row, w } of live) {
    right.push([box.c1 + w + 1, row], [box.c1 + w + 1, row + 1]);
    left.push([box.c0 - w, row], [box.c0 - w, row + 1]);
  }
  return simplify([...right, ...left.reverse()]);
}

/**
 * The cells in range as horizontal runs, for the tile view: [{row, c0, c1, band}] (inclusive columns) with
 * band "normal" (within `normalCells`) or "long" (beyond it, within `longCells`). The token's own cells are
 * left out. `clip` {c0,r0,c1,r1} keeps only cells inside the scene.
 */
export function rangeRuns(box, normalCells, longCells, diagonals, clip = null) {
  const far = Math.max(normalCells, longCells || 0), out = [];
  if (!(far >= 1)) return out;
  const near = rowReach(normalCells, diagonals), wide = rowReach(far, diagonals);
  const push = (row, c0, c1, band) => {
    if (clip) { c0 = Math.max(c0, clip.c0); c1 = Math.min(c1, clip.c1); }
    if (c0 <= c1) out.push({ row, c0, c1, band });
  };
  const top = Math.max(box.r0 - far, clip?.r0 ?? -Infinity), bottom = Math.min(box.r1 + far, clip?.r1 ?? Infinity);
  for (let row = top; row <= bottom; row++) {
    const dy = Math.max(0, box.r0 - row, row - box.r1), n = near[dy] ?? -1, w = wide[dy];
    if (w < 0) continue;
    // n < 0: this row holds no normal-range cell, so the long band runs straight across it.
    if (w > n) {
      if (n < 0 && dy > 0) push(row, box.c0 - w, box.c1 + w, "long");
      else { push(row, box.c0 - w, box.c0 - n - 1, "long"); push(row, box.c1 + n + 1, box.c1 + w, "long"); }
    }
    if (n < 0) continue;
    if (dy > 0) push(row, box.c0 - n, box.c1 + n, "normal");
    else { push(row, box.c0 - n, box.c0 - 1, "normal"); push(row, box.c1 + 1, box.c1 + n, "normal"); }
  }
  return out;
}

/** Leave single cells ("row,col") out of the runs. */
export function cutRuns(runs, holes) {
  if (!holes.size) return runs;
  const out = [];
  for (const r of runs) {
    let from = r.c0;
    for (let c = r.c0; c <= r.c1; c++) {
      if (!holes.has(`${r.row},${c}`)) continue;
      if (c > from) out.push({ ...r, c0: from, c1: c - 1 });
      from = c + 1;
    }
    if (from <= r.c1) out.push({ ...r, c0: from });
  }
  return out;
}

/** Range in scene units → whole cells (a 7 ft range on a 5 ft grid reaches 1 cell). */
export function rangeToCells(range, gridDistance) {
  if (!(range > 0) || !(gridDistance > 0)) return 0;
  return Math.floor(range / gridDistance + 1e-9);
}

/** Classify a measured distance against the normal / long range. */
export function rangeBand(distance, { normal = 0, long = 0 } = {}) {
  if (!(normal > 0) && !(long > 0)) return "normal";
  if (distance <= normal + 1e-9) return "normal";
  if (long > normal && distance <= long + 1e-9) return "dis";
  return "fail";
}
