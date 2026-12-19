// Target markers: a clear, animated mark on every token this user targets, in place of Foundry's small
// corner arrows (other users' target pips stay). Drawn by code on this screen only: no image or video
// files, no sockets, no document writes.
// Each mark is a child of its token, so it follows movement and hides with the token. Shapes are built
// once (and again only when the token's size or the zoom changes a lot); each frame only moves them.
// The ticker runs only while a mark is animating.
import { setting } from "./util.mjs";
import { INTRO, chevron, chevronReach, dashes, lockOn, ringAngle } from "./marker-shape.mjs";
import { parseColor } from "./style.mjs";

const DEFAULT_COLOR = 0xff3b3b;
const SHADOW = 0x07080c;
const marks = new Map();          // token id -> mark
let ticking = false;

function mode() {
  const m = setting("targetMarker") ?? "animated";
  if (m === "animated" && globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return "still";
  return m;
}
export function markersOn() { return mode() !== "off"; }
function color() { return parseColor(setting("targetMarkerColor")) ?? DEFAULT_COLOR; }
function zoom() { return canvas?.stage?.scale?.x || 1; }
function mine(token) { return !!token?.targeted?.has?.(game.user); }

/* ---------------- building ---------------- */

function build(token) {
  const box = new PIXI.Container();
  box.name = "late-targeting-marker"; box.eventMode = "none";
  const burst = box.addChild(new PIXI.Graphics());
  const glow = box.addChild(new PIXI.Graphics());
  const ring = box.addChild(new PIXI.Graphics());
  const ticks = box.addChild(new PIXI.Graphics());
  const chevrons = [0, 1, 2, 3].map(() => box.addChild(new PIXI.Graphics()));
  const m = { token, box, burst, glow, ring, ticks, chevrons, born: performance.now(), key: "" };
  token.addChild(box);
  shape(m);
  return m;
}

/** (Re)draw the static shapes for the token's current size, the zoom and the colour. */
function shape(m) {
  const { token } = m;
  const px = 1 / zoom(), col = color();
  const unit = (Math.max(token.w, token.h) / 2) * 1.16;
  const key = `${token.w}|${token.h}|${px.toFixed(2)}|${col}`;
  if (key === m.key) return;
  m.key = key; m.unit = unit; m.px = px;
  const cap = { cap: PIXI.LINE_CAP?.ROUND ?? "round", join: PIXI.LINE_JOIN?.ROUND ?? "round" };

  // Glow: three soft strokes outside the ring, so the mark reads on bright and dark maps alike.
  const gl = m.glow; gl.clear();
  gl.lineStyle(0).beginFill(col, 0.12).drawCircle(0, 0, unit).endFill();
  for (const [w, al] of [[20, 0.12], [12, 0.2], [7, 0.3]]) gl.lineStyle({ width: w * px, color: col, alpha: al }).drawCircle(0, 0, unit);

  // Ring: dark under-stroke, faint full circle, then thick turning dashes with a white core.
  const r = m.ring; r.clear();
  r.lineStyle({ width: 10 * px, color: SHADOW, alpha: 0.4, ...cap }).drawCircle(0, 0, unit);
  r.lineStyle({ width: 2.5 * px, color: col, alpha: 0.7, ...cap }).drawCircle(0, 0, unit);
  for (const [s0, e] of dashes(8, 0.62)) {
    const sx = Math.cos(s0) * unit, sy = Math.sin(s0) * unit;
    r.lineStyle({ width: 9.5 * px, color: SHADOW, alpha: 0.55, ...cap }).moveTo(sx, sy).arc(0, 0, unit, s0, e);
    r.lineStyle({ width: 6.5 * px, color: col, alpha: 1, ...cap }).moveTo(sx, sy).arc(0, 0, unit, s0, e);
    r.lineStyle({ width: 2 * px, color: 0xffffff, alpha: 0.8, ...cap }).moveTo(sx, sy).arc(0, 0, unit, s0, e);
  }

  // Inner ticks, turning the other way.
  const ti = m.ticks; ti.clear();
  const ri = unit * 0.82;
  for (const [s0, e] of dashes(4, 0.16)) {
    ti.lineStyle({ width: 6.5 * px, color: SHADOW, alpha: 0.5, ...cap }).moveTo(Math.cos(s0) * ri, Math.sin(s0) * ri).arc(0, 0, ri, s0, e);
    ti.lineStyle({ width: 4 * px, color: col, alpha: 0.95, ...cap }).moveTo(Math.cos(s0) * ri, Math.sin(s0) * ri).arc(0, 0, ri, s0, e);
  }

  // Chevrons: drawn with the tip at (0,0), pointing in; placed and pushed in and out each frame.
  const size = Math.max(0.3, Math.min(0.42, (40 * px) / unit));
  m.chevrons.forEach((g, i) => {
    const a = Math.PI / 4 + i * Math.PI / 2;
    const pts = chevron(a, 0, size).map(v => v * unit);
    g.clear().lineStyle({ width: 3.5 * px, color: SHADOW, alpha: 0.85, ...cap }).beginFill(col, 1).drawPolygon(pts).endFill();
    g.lineStyle({ width: 1.2 * px, color: 0xffffff, alpha: 0.7, ...cap }).drawPolygon(pts);
    g.angleRad = a;
  });

}

/* ---------------- each frame ---------------- */

function place(m, now) {
  const { token, box } = m;
  if (!token || token.destroyed || box.destroyed) return false;
  if (box.parent !== token) token.addChild(box);
  shape(m);
  const c = token.document.getCenterPoint({ x: 0, y: 0 });
  box.position.set(c.x, c.y);
  box.visible = !token.document.isSecret;
  const still = mode() === "still";
  const age = (now - m.born) / 1000;
  const lk = still ? { scale: 1, alpha: 1, burst: null } : lockOn(age);
  const time = still ? 0 : now / 1000;
  box.alpha = lk.alpha;
  box.scale.set(lk.scale);
  m.ring.rotation = ringAngle(time);
  m.ticks.rotation = -ringAngle(time) * 1.6;
  m.glow.alpha = still ? 1 : 0.75 + 0.25 * Math.sin((time / 1.6) * Math.PI * 2);
  const reach = chevronReach(time) * m.unit;
  for (const g of m.chevrons) g.position.set(Math.cos(g.angleRad) * reach, Math.sin(g.angleRad) * reach);
  const b = m.burst; b.clear();
  if (lk.burst != null) {
    const k = lk.burst;
    b.lineStyle({ width: (9 - 7 * k) * m.px, color: color(), alpha: 0.7 * (1 - k) }).drawCircle(0, 0, m.unit * (1 + 0.55 * k) / lk.scale);
  }
  return true;
}

function tick() {
  const now = performance.now();
  for (const [id, m] of marks) if (!place(m, now)) drop(id);
  const animating = mode() === "animated" || [...marks.values()].some(m => now - m.born < INTRO * 1600);
  if (!marks.size || !animating) stop();
}
function start() { if (!ticking && canvas?.app?.ticker) { ticking = true; canvas.app.ticker.add(tick); } }
function stop() { if (ticking) { ticking = false; canvas.app?.ticker?.remove(tick); } }

/** Foundry redraws its corner arrows every frame (TokenLayer), so they are taken out of rendering, not cleared. */
function hideArrows(token, hide) { if (token?.targetArrows && !token.targetArrows.destroyed) token.targetArrows.renderable = !hide; }

function drop(id) {
  const m = marks.get(id); if (!m) return;
  hideArrows(m.token, false);
  if (!m.box.destroyed) m.box.destroy({ children: true });
  marks.delete(id);
}

/* ---------------- keeping in step ---------------- */

/** Bring the marks in line with this user's targets on the canvas. `fresh` tokens replay the lock-on. */
export function syncMarkers({ fresh = [] } = {}) {
  if (!canvas?.ready || !globalThis.PIXI) return;
  const want = markersOn() ? (canvas.tokens?.placeables ?? []).filter(mine) : [];
  const ids = new Set(want.map(t => t.id));
  for (const id of [...marks.keys()]) if (!ids.has(id)) drop(id);
  const now = performance.now();
  for (const t of want) {
    let m = marks.get(t.id);
    if (!m || m.box.destroyed || m.token !== t) { if (m) drop(t.id); m = build(t); marks.set(t.id, m); }
    else if (fresh.includes(t)) m.born = now;
    hideArrows(t, true);
    place(m, now);
  }
  if (marks.size) start(); else stop();
}

export function clearMarkers() {
  stop();
  for (const id of [...marks.keys()]) drop(id);
}

/** Ask tokens to redraw their target arrows (after the setting changed). */
export function refreshAllArrows() {
  for (const t of canvas?.tokens?.placeables ?? []) t.renderFlags?.set?.({ refreshTarget: true });
}

export function onMarkerSettingChange() {
  clearMarkers();
  refreshAllArrows();
  syncMarkers();
}

export function registerMarkerHooks() {
  Hooks.on("canvasReady", () => { clearMarkers(); syncMarkers(); });
  Hooks.on("canvasTearDown", () => clearMarkers());
  Hooks.on("targetToken", (user, token, targeted) => {
    if (user === game.user) syncMarkers({ fresh: targeted ? [token] : [] });
  });
  Hooks.on("refreshToken", (token) => {
    // Foundry's corner arrows give way to the mark; everything else Foundry draws stays (other users' pips too).
    hideArrows(token, markersOn() && mine(token));
    const m = marks.get(token.id);
    if (m && !ticking) place(m, performance.now());
  });
  Hooks.on("drawToken", (token) => { if (mine(token)) queueMicrotask(() => syncMarkers()); });
  Hooks.on("deleteToken", () => queueMicrotask(() => syncMarkers()));
}
