// Target markers: a glowing crosshair reticle on the ground under every token this user targets, in place
// of Foundry's small corner arrows (other users' target pips stay). Drawn by code on this screen only:
// no image or video files, no sockets, no document writes.
// The reticle lives in the primary canvas group, sorted under the tokens at the token's elevation, so it
// reads as painted on the floor. Line widths follow the grid size, so zooming needs no redraw. It moves
// only for a moment when the token is targeted (it closes in and settles), then holds still: the ticker
// runs only during that lock-on.
import { setting } from "./util.mjs";
import { INTRO, lockOn } from "./marker-shape.mjs";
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
function mine(token) { return !!token?.targeted?.has?.(game.user); }

/* ---------------- building ---------------- */

function build(token) {
  const Primary = foundry.canvas?.primary?.PrimaryGraphics;
  if (!Primary || !canvas.primary) return null;     // no primary group: Foundry's arrows stay
  const g = new Primary({ name: "late-targeting-marker" });
  g.sortLayer = foundry.canvas.groups?.PrimaryCanvasGroup?.SORT_LAYERS?.TOKENS ?? 700;
  g.sort = -1e9;                                     // under every token at this elevation, over tiles and the background
  g.eventMode = "none";
  canvas.primary.addChild(g);
  return { token, g, born: performance.now(), key: "", drawnAt: -1 };
}

/**
 * Draw the reticle around (0,0). `k` is the lock-on burst progress (0..1) or null once settled.
 * Sizes are in scene pixels, from the token size and the grid size.
 */
function draw(m, k) {
  const { token, g } = m;
  const s = canvas.grid?.size || 100, col = color();
  const R = Math.max(token.w, token.h) / 2 * 0.98;
  const u = s / 100;                                  // one "point" on a 100 px grid
  const cap = { cap: PIXI.LINE_CAP?.ROUND ?? "round", join: PIXI.LINE_JOIN?.ROUND ?? "round" };
  g.clear();

  // Soft light pooled on the floor.
  for (const [r, a] of [[1.05, 0.07], [0.8, 0.07], [0.55, 0.08]]) g.lineStyle(0).beginFill(col, a).drawCircle(0, 0, R * r).endFill();
  // Glow around the outer ring.
  for (const [w, a] of [[16, 0.08], [10, 0.14], [6, 0.22]]) g.lineStyle({ width: w * u, color: col, alpha: a }).drawCircle(0, 0, R);

  // Outer ring: dark under-stroke for contrast, bright ring, white core.
  g.lineStyle({ width: 6 * u, color: SHADOW, alpha: 0.35 }).drawCircle(0, 0, R);
  g.lineStyle({ width: 3.6 * u, color: col, alpha: 1 }).drawCircle(0, 0, R);
  g.lineStyle({ width: 1.1 * u, color: 0xffffff, alpha: 0.55 }).drawCircle(0, 0, R);
  // Inner ring.
  g.lineStyle({ width: 2.2 * u, color: col, alpha: 0.9 }).drawCircle(0, 0, R * 0.52);

  // Crosshair: four bars that cross the outer ring, with a gap round the centre.
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const a0 = R * 0.26, a1 = R * 1.24;
    g.lineStyle({ width: 4.6 * u, color: SHADOW, alpha: 0.35, ...cap }).moveTo(dx * a0, dy * a0).lineTo(dx * a1, dy * a1);
    g.lineStyle({ width: 2.8 * u, color: col, alpha: 1, ...cap }).moveTo(dx * a0, dy * a0).lineTo(dx * a1, dy * a1);
  }
  // Centre dot.
  g.lineStyle(0).beginFill(col, 1).drawCircle(0, 0, Math.max(2.5 * u, R * 0.07)).endFill();

  // Lock-on: one ring that flashes outward as it lands.
  if (k != null) g.lineStyle({ width: (7 - 5 * k) * u, color: col, alpha: 0.7 * (1 - k) }).drawCircle(0, 0, R * (1 + 0.6 * k));
}

/* ---------------- placing ---------------- */

function place(m, now) {
  const { token, g } = m;
  if (!token || token.destroyed || !g || g.destroyed) return false;
  const off = token.document.getCenterPoint({ x: 0, y: 0 });
  g.position.set(token.position.x + off.x, token.position.y + off.y);
  g.elevation = token.document.elevation ?? 0;
  g.visible = !!token.visible && !token.document.isSecret;
  const still = mode() === "still";
  const lk = still ? { scale: 1, alpha: 1, burst: null } : lockOn((now - m.born) / 1000);
  g.alpha = lk.alpha;
  g.scale.set(lk.scale);
  const key = `${token.w}|${token.h}|${canvas.grid?.size}|${color()}`;
  if (lk.burst != null || key !== m.key || m.drawnAt !== null) {
    draw(m, lk.burst);
    m.key = key; m.drawnAt = lk.burst;              // null once settled: no more redraws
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
  if (m.g && !m.g.destroyed) m.g.destroy();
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
    if (!m || m.g.destroyed || m.token !== t) {
      if (m) drop(t.id);
      m = build(t);
      if (!m) continue;
      marks.set(t.id, m);
    } else if (fresh.includes(t)) { m.born = now; m.drawnAt = -1; }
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
    const m = marks.get(token.id);
    hideArrows(token, markersOn() && mine(token) && !!m);
    if (m && !ticking) place(m, performance.now());   // follows movement, size and visibility changes
  });
  Hooks.on("drawToken", (token) => { if (mine(token)) queueMicrotask(() => syncMarkers()); });
  Hooks.on("deleteToken", () => queueMicrotask(() => syncMarkers()));
}
