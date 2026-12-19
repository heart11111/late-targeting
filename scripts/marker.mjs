// Target markers: a clear square mark (corner brackets, four arrows pointing in) on every token this user targets, in place of Foundry's small
// corner arrows (other users' target pips stay). Drawn by code on this screen only: no image or video
// files, no sockets, no document writes.
// Each mark is a child of its token, so it follows movement and hides with the token. Shapes are built
// once (and again only when the token's size or the zoom changes a lot).
// It moves only for a moment when the token is targeted (it closes in and settles), then holds still:
// the ticker runs only during that lock-on.
import { setting } from "./util.mjs";
import { INTRO, chevron, lockOn } from "./marker-shape.mjs";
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
  const chevrons = [0, 1, 2, 3].map(() => box.addChild(new PIXI.Graphics()));
  const m = { token, box, burst, glow, ring, chevrons, born: performance.now(), key: "" };
  token.addChild(box);
  shape(m);
  return m;
}

/** (Re)draw the static shapes for the token's current size, the zoom and the colour. */
function shape(m) {
  const { token } = m;
  const px = 1 / zoom(), col = color();
  const pad = Math.min(token.w, token.h) * 0.08;
  const hw = token.w / 2 + pad, hh = token.h / 2 + pad, rad = Math.min(hw, hh) * 0.18;
  const key = `${token.w}|${token.h}|${px.toFixed(2)}|${col}`;
  if (key === m.key) return;
  m.key = key; m.hw = hw; m.hh = hh; m.rad = rad; m.px = px;
  const cap = { cap: PIXI.LINE_CAP?.ROUND ?? "round", join: PIXI.LINE_JOIN?.ROUND ?? "round" };
  const frame = g => g.drawRoundedRect(-hw, -hh, hw * 2, hh * 2, rad);

  // Glow: a soft tinted square with three soft strokes, so the mark reads on bright and dark maps alike.
  const gl = m.glow; gl.clear();
  gl.lineStyle(0).beginFill(col, 0.1); frame(gl); gl.endFill();
  for (const [w, al] of [[18, 0.1], [11, 0.18], [6, 0.28]]) { gl.lineStyle({ width: w * px, color: col, alpha: al }); frame(gl); }

  // Frame: dark under-stroke and a thin square, then thick corner brackets with a white core.
  const r = m.ring; r.clear();
  r.lineStyle({ width: 8 * px, color: SHADOW, alpha: 0.35, ...cap }); frame(r);
  r.lineStyle({ width: 2 * px, color: col, alpha: 0.65, ...cap }); frame(r);
  const arm = Math.min(hw, hh) * 0.5;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = sx * hw, y = sy * hh;
    for (const [w, c, al] of [[10 * px, SHADOW, 0.55], [6.5 * px, col, 1], [2 * px, 0xffffff, 0.8]]) {
      r.lineStyle({ width: w, color: c, alpha: al, ...cap }).moveTo(x, y - sy * arm).lineTo(x, y).lineTo(x - sx * arm, y);
    }
  }

  // Chevrons: four arrows just off the corners, pointing in.
  const unit = Math.min(hw, hh);
  const size = Math.max(0.3, Math.min(0.42, (38 * px) / unit));
  const off = unit * 0.16;
  m.chevrons.forEach((g, i) => {
    const [sx, sy] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][i];
    const a = Math.atan2(sy, sx);
    const pts = chevron(a, 0, size).map(v => v * unit);
    g.clear().lineStyle({ width: 3.5 * px, color: SHADOW, alpha: 0.85, ...cap }).beginFill(col, 1).drawPolygon(pts).endFill();
    g.lineStyle({ width: 1.2 * px, color: 0xffffff, alpha: 0.7, ...cap }).drawPolygon(pts);
    g.position.set(sx * (hw + off), sy * (hh + off));
  });
}

/* ---------------- lock-on ---------------- */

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
  box.alpha = lk.alpha;
  box.scale.set(lk.scale);
  const b = m.burst; b.clear();
  if (lk.burst != null) {
    const k = lk.burst;
    const f = (1 + 0.45 * k) / lk.scale;
    b.lineStyle({ width: (8 - 6 * k) * m.px, color: color(), alpha: 0.7 * (1 - k) }).drawRoundedRect(-m.hw * f, -m.hh * f, m.hw * 2 * f, m.hh * 2 * f, m.rad);
  }
  return true;
}

function tick() {
  const now = performance.now();
  for (const [id, m] of marks) if (!place(m, now)) drop(id);
  if (![...marks.values()].some(m => now - m.born < INTRO * 1700)) stop();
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
