// How the range floor looks. Cells are filled, not framed: one repeating tile texture gives every cell a
// soft plate with a thin gap, so a whole row is a single rectangle and any range costs about the same.
// The fill alone shows where the range ends; only the outline style draws a line around it.

const INK = 0x05080d;
export const FLOOR = Object.freeze({
  normal: Object.freeze({ fill: 0x2f9bff, edge: 0xa6e4ff, plate: 0.46, flat: 0.17, line: 0.95 }),
  long: Object.freeze({ fill: 0xff9a2e, edge: 0xffc680, plate: 0.3, flat: 0.1, line: 0.7 }),
});

const cache = {};
/** A canvas texture, made once; made again if Foundry dropped it with the canvas. */
function texture(key, size, paint) {
  const old = cache[key];
  if (old?.baseTexture && !old.baseTexture.destroyed) return old;
  const c = document.createElement("canvas"); c.width = c.height = size;
  paint(c.getContext("2d"), size);
  const t = PIXI.Texture.from(c, { wrapMode: PIXI.WRAP_MODES.REPEAT, mipmap: PIXI.MIPMAP_MODES.ON });
  return cache[key] = t;
}

/** One cell: a rounded plate, lighter in the middle and firmer toward its rim. */
const plate = () => texture("plate", 128, (x, s) => {
  const gap = s * 0.035, w = s - gap * 2;
  x.beginPath(); x.roundRect(gap, gap, w, w, s * 0.09); x.clip();
  const g = x.createRadialGradient(s / 2, s / 2, s * 0.12, s / 2, s / 2, s * 0.68);
  g.addColorStop(0, "rgba(255,255,255,0.36)"); g.addColorStop(1, "rgba(255,255,255,0.86)");
  x.fillStyle = g; x.fillRect(0, 0, s, s);
  x.lineWidth = s * 0.03; x.strokeStyle = "rgba(255,255,255,0.45)";
  x.beginPath(); x.roundRect(gap, gap, w, w, s * 0.09); x.stroke();
});

/** Gridless circle: nearly clear at the caster, filling in toward the edge. */
const disc = () => texture("disc", 256, (x, s) => {
  const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, "rgba(255,255,255,0.35)"); g.addColorStop(0.7, "rgba(255,255,255,0.55)"); g.addColorStop(1, "rgba(255,255,255,1)");
  x.fillStyle = g; x.fillRect(0, 0, s, s);
});

/** Rows of cells: `runs` = [{ x, y, w, band }] in pixels, each one cell high. */
export function paintRuns(g, runs, cell) {
  const tex = plate();
  for (const band of ["long", "normal"]) {
    const mine = runs.filter(r => r.band === band);
    if (!mine.length) continue;
    const { fill, plate: alpha } = FLOOR[band], o = mine[0], k = cell / tex.width;
    g.lineStyle(0).beginTextureFill({ texture: tex, color: fill, alpha, matrix: new PIXI.Matrix(k, 0, 0, k, o.x, o.y) });
    for (const r of mine) g.drawRect(r.x, r.y, r.w, cell);
    g.endFill();
  }
}

/** Hex plates, repeating: one period holds a hex and its neighbour in the next row (or column). */
const hexPlate = columns => texture(columns ? "hexC" : "hexR", 256, (x, s) => {
  // Unit hex, pointy side along the longer period; `columns` swaps the axes.
  const at = (u, v) => columns ? [v * s, u * s] : [u * s, v * s];
  const corners = [[0.5, 0], [1, 1 / 6], [1, 0.5], [0.5, 2 / 3], [0, 0.5], [0, 1 / 6]];
  const hex = (cu, cv, k) => { x.beginPath(); corners.forEach(([u, v], n) => x[n ? "lineTo" : "moveTo"](...at(cu + (u - 0.5) * k, cv + (v - 1 / 3) * k))); x.closePath(); };
  x.lineJoin = "round";
  for (const [cu, cv] of [[0.5, 1 / 3], [0, 5 / 6], [1, 5 / 6], [0, -1 / 6], [1, -1 / 6], [0.5, 4 / 3]]) {
    const [cx, cy] = at(cu, cv), g = x.createRadialGradient(cx, cy, s * 0.08, cx, cy, s * 0.42);
    g.addColorStop(0, "rgba(255,255,255,0.36)"); g.addColorStop(1, "rgba(255,255,255,0.86)");
    hex(cu, cv, 0.93); x.fillStyle = g; x.fill();
    hex(cu, cv, 0.91); x.lineWidth = s * 0.018; x.strokeStyle = "rgba(255,255,255,0.45)"; x.stroke();
  }
});

/** Hexes: `cells` = [{ points: [{x, y} x6], band }]; the outline style gets a flat wash. */
export function paintHexes(g, cells, grid, wash) {
  const columns = !!grid.columns, tex = hexPlate(columns);
  const pw = (columns ? 1.5 : 1) * grid.sizeX / tex.width, ph = (columns ? 1 : 1.5) * grid.sizeY / tex.height;
  for (const band of ["long", "normal"]) {
    const mine = cells.filter(c => c.band === band);
    if (!mine.length) continue;
    const { fill, plate: alpha, flat } = FLOOR[band], o = mine[0].points;
    const ox = Math.min(...o.map(p => p.x)), oy = Math.min(...o.map(p => p.y));
    g.lineStyle(0);
    if (wash) g.beginFill(fill, flat); else g.beginTextureFill({ texture: tex, color: fill, alpha, matrix: new PIXI.Matrix(pw, 0, 0, ph, ox, oy) });
    for (const c of mine) g.drawPolygon(c.points.flatMap(p => [p.x, p.y]));
    g.endFill();
  }
}

/** A flat wash for the outline style, or the soft disc for a circle. */
export function paintArea(g, shape, band) {
  const { fill, flat } = FLOOR[band], c = shape.circle;
  g.lineStyle(0);
  if (c) {
    const tex = disc(), k = (c.r * 2) / tex.width;
    g.beginTextureFill({ texture: tex, color: fill, alpha: flat * 2, matrix: new PIXI.Matrix(k, 0, 0, k, c.x - c.r, c.y - c.r) }).drawCircle(c.x, c.y, c.r).endFill();
  } else g.beginFill(fill, flat).drawPolygon(shape.points).endFill();
}

/** Round the corners of a staircase outline. */
function softCorners(points, radius) {
  const n = points.length / 2, out = [];
  for (let i = 0; i < n; i++) {
    const p = k => { const j = ((i + k + n) % n) * 2; return [points[j], points[j + 1]]; };
    const [ax, ay] = p(-1), [bx, by] = p(0), [cx, cy] = p(1);
    const la = Math.hypot(ax - bx, ay - by) || 1, lc = Math.hypot(cx - bx, cy - by) || 1, r = Math.min(radius, la / 2, lc / 2);
    const sx = bx + (ax - bx) / la * r, sy = by + (ay - by) / la * r, ex = bx + (cx - bx) / lc * r, ey = by + (cy - by) / lc * r;
    for (let s = 0; s <= 4; s++) { const t = s / 4, u = 1 - t; out.push(u * u * sx + 2 * u * t * bx + t * t * ex, u * u * sy + 2 * u * t * by + t * t * ey); }
  }
  return out;
}

/** The edge of a band: a light line on a dark one, so it reads on snow and in a cave alike. */
export function paintEdge(g, shape, band, cell) {
  const { edge, line } = FLOOR[band], w = Math.max(2, cell / 34), c = shape.circle;
  const pts = c ? null : softCorners(shape.points, cell * 0.12);
  for (const [width, color, alpha] of [[w * 2.6, INK, line * 0.4], [w, edge, line]]) {
    g.lineStyle({ width, color, alpha, join: PIXI.LINE_JOIN.ROUND });
    if (c) g.drawCircle(c.x, c.y, c.r); else g.drawPolygon(pts);
  }
  g.lineStyle(0);
}
