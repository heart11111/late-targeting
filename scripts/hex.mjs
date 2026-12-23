// Range on a hex grid, counted in hexes from the caster. Pure functions, so they can be unit-tested.

export function hexDistance(a, b) { return (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2; }

/** Hexes from the nearest hex a token stands on (`own`, cube coordinates) to one hex. */
export function hexesAway(own, cube) { let best = Infinity; for (const o of own) best = Math.min(best, hexDistance(o, cube)); return best; }

/**
 * Every hex in range: [{ i, j, band }], band "own" (under the token), "normal" or "long".
 * `clip` { r0, c0, r1, c1 } keeps to the scene; `toCube` turns an offset into cube coordinates.
 */
export function hexRange(offsets, normal, long, toCube, clip = null) {
  const far = Math.max(normal, long || 0), out = [];
  if (!offsets.length || !(far >= 1)) return out;
  const own = offsets.map(toCube), is = offsets.map(o => o.i), js = offsets.map(o => o.j);
  // One step moves an offset by at most one row and one column.
  const r0 = Math.max(Math.min(...is) - far, clip?.r0 ?? -Infinity), r1 = Math.min(Math.max(...is) + far, clip?.r1 ?? Infinity);
  const c0 = Math.max(Math.min(...js) - far, clip?.c0 ?? -Infinity), c1 = Math.min(Math.max(...js) + far, clip?.c1 ?? Infinity);
  for (let i = r0; i <= r1; i++) for (let j = c0; j <= c1; j++) {
    const d = hexesAway(own, toCube({ i, j }));
    if (d <= far) out.push({ i, j, band: d === 0 ? "own" : d <= normal ? "normal" : "long" });
  }
  return out;
}

/** The border around a set of hexes, as closed loops [x, y, ...]. `polygons`: each hex's corners, all wound the same way. */
export function hexLoops(polygons) {
  const key = p => `${Math.round(p.x * 4)},${Math.round(p.y * 4)}`, edges = new Map();
  for (const poly of polygons) for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length], ka = key(a), kb = key(b);
    if (!edges.delete(`${kb}|${ka}`)) edges.set(`${ka}|${kb}`, { a, ka, kb });   // shared by two hexes: inside, not border
  }
  const from = new Map([...edges.values()].map(e => [e.ka, e])), loops = [];
  while (from.size) {
    const loop = [];
    let e = from.values().next().value;
    while (e && from.delete(e.ka)) { loop.push(e.a.x, e.a.y); e = from.get(e.kb); }
    if (loop.length >= 6) loops.push(loop);
  }
  return loops;
}
