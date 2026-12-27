// Cursor reticle, aim line from the caster, and distance label. One Graphics and one Text on the controls layer.
// It redraws only when something changed (pointer moved, hover changed) or during the
// 200 ms lock-on tween, so an idle cursor costs nothing per frame. Local only: nothing is broadcast.

import { normalizeStyle } from "./style.mjs";
import { markersOn } from "./marker.mjs";

export const COLORS = Object.freeze({
  normal: 0x5fd4ff, dis: 0xffb347, fail: 0xff5a5a, deny: 0x8a8494, chosen: 0x9dffb0,
});
const INK = 0x05080d;                                   // the dark edge that keeps everything readable on bright maps
const SHIELD = Object.freeze({ half: [0.5, 0xffd27a], threeQuarters: [0.75, 0xff9a3c], total: [1, 0xff5a5a] });

/** White, clear at the left and solid at the right: lets one polygon fade along its length without seams. */
let fadeTexture = null;
function fade() {
  if (fadeTexture?.baseTexture && !fadeTexture.baseTexture.destroyed) return fadeTexture;
  const c = document.createElement("canvas"); c.width = 128; c.height = 4;
  const x = c.getContext("2d"), grad = x.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, "rgba(255,255,255,0.12)"); grad.addColorStop(0.6, "rgba(255,255,255,0.75)"); grad.addColorStop(0.9, "rgba(255,255,255,1)"); grad.addColorStop(1, "rgba(255,255,255,1)");
  x.fillStyle = grad; x.fillRect(0, 0, 128, 4);
  return fadeTexture = PIXI.Texture.from(c);
}

export class Reticle {
  constructor() {
    this.alive = !!(globalThis.PIXI && canvas?.ready);
    if (!this.alive) return;
    const root = this.root = new PIXI.Container();
    root.name = "late-targeting-reticle"; root.eventMode = "none"; root.zIndex = 10000;
    this.gfx = new PIXI.Graphics();
    this.label = new PIXI.Text("", {
      fontFamily: "Signika, sans-serif", fontSize: 15, fontWeight: "700", fill: 0xffffff,
      stroke: 0x0b0e14, strokeThickness: 4, align: "left",
    });
    this.label.resolution = Math.max(1, window.devicePixelRatio || 1);
    root.addChild(this.gfx, this.label);
    (canvas.controls ?? canvas.interface ?? canvas.stage).addChild(root);
    this.state = { point: null, token: null, band: "normal", text: "", deny: false, chosen: [], origin: null, cover: null };
    this.lockAt = 0;
    this.style = normalizeStyle(null);
    this.sprite = null;
    this.view = null;
    this.raf = 0;
    this.tick = this.tick.bind(this);
  }

  /**
   * For modules that show the canvas from another angle: `view` says where things are drawn (see README "Tilted views").
   * attach(root) may change the root's transform; point(p, token) and frame(token) answer in that root's coordinates.
   */
  setView(view) {
    if (!this.alive || !view) return;
    this.view = view;
    view.attach?.(this.root);
    this.request();
  }

  #point(p, token) { return this.view?.point?.(p, token) ?? p; }
  #frame(token) { return this.view?.frame?.(token) ?? token?.bounds; }

  /** Apply a per-use style (see style.mjs). An image reticle loads in the background. */
  setStyle(raw) {
    if (!this.alive) return;
    this.style = normalizeStyle(raw);
    const src = this.style.reticle.img;
    if (this.sprite) { this.sprite.destroy(); this.sprite = null; }
    if (src) {
      const load = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
      Promise.resolve(load?.(src)).then(tex => {
        if (!tex || !this.alive || this.root.destroyed || this.sprite || this.style.reticle.img !== src) return;
        const video = tex.baseTexture?.resource?.source;
        if (video instanceof HTMLVideoElement) { video.loop = true; video.muted = true; video.play?.().catch(() => {}); }
        this.sprite = new PIXI.Sprite(tex); this.sprite.anchor.set(0.5); this.sprite.eventMode = "none";
        this.root.addChildAt(this.sprite, 0);
        this.request();
      }).catch(err => console.warn("late-targeting | reticle image failed", src, err));
    }
    this.request();
  }

  /** Merge new state and schedule at most one redraw for the next frame. */
  set(partial) {
    if (!this.alive) return;
    if (partial.token !== undefined && partial.token !== this.state.token) this.lockAt = performance.now();
    Object.assign(this.state, partial);
    this.request();
  }

  request() {
    if (this.raf || !this.alive) return;
    this.raf = requestAnimationFrame(this.tick);
  }

  tick() {
    this.raf = 0;
    if (!this.alive || this.root.destroyed) return;
    const animating = this.draw();
    if (animating) this.request();
  }

  draw() {
    const { token, text, deny, chosen, origin, cover } = this.state, point = this.state.point && this.#point(this.state.point);
    const band = cover?.level === "total" ? "fail" : this.state.band;
    const g = this.gfx; g.clear();
    const px = 1 / (canvas.stage.scale.x || 1);           // constant on-screen thickness
    const now = performance.now();
    const k = token ? Math.min(1, (now - this.lockAt) / 200) : 1;
    const ease = 1 - (1 - k) ** 3;

    const bandColor = deny ? COLORS.deny : COLORS[band] ?? COLORS.normal;
    const RS = this.style.reticle, LS = this.style.line;
    const color = deny ? bandColor : RS.color ?? bandColor;
    const lineColor = deny ? bandColor : LS.color ?? bandColor;

    // Aim lines from the caster: faint lines to chosen targets and a brighter one to what is aimed at now.
    const from = origin?.center && !origin.destroyed ? origin : null;
    if (from && LS.shape !== "none") {
      const a = this.#point(from.center, from), to = tk => this.#point(tk.center, tk), r0 = Reticle.#radius(from);
      const faint = { ...LS, arrow: false, width: Math.max(1, LS.width * 0.6) };
      for (const tk of chosen) {
        if (!tk?.center || tk === from) continue;
        if (LS.shape === "beam") this.#beam(g, a, r0, to(tk), Reticle.#radius(tk), LS.color ?? COLORS.chosen, 0.45, faint, px);
        else this.#link(g, a, r0, to(tk), Reticle.#radius(tk), LS.color ?? COLORS.chosen, 0.5, faint, px);
      }
      if (LS.shape === "beam") {
        // The beam stays on the cursor, over a token too; the brackets show what it locks onto. Over empty
        // space its tip touches the ring around the cursor.
        const end = point ?? (token && token !== from ? to(token) : null);
        if (end && !(token === from && !point)) this.#beam(g, a, r0, end, !point ? Reticle.#radius(token) + 6 * px : token || RS.shape === "none" ? 0 : (RS.size + 3) * px, lineColor, 1, LS, px);
      }
      else if (token && token !== from) this.#link(g, a, r0, to(token), Reticle.#radius(token) + 6 * px, lineColor, 0.95, LS, px);
      else if (!token && point) this.#link(g, a, r0, point, (RS.size + 4) * px, lineColor, 0.8, { ...LS, width: LS.width * 0.92 }, px);
    }

    // Chosen targets keep a small green corner bracket, unless the target marker already shows them.
    if (!markersOn()) for (const tk of chosen) if (tk?.bounds) this.#brackets(g, this.#frame(tk), 4 * px, COLORS.chosen, 0.85, 2 * px);

    let at = point;
    const box = token ? this.#frame(token) : null;
    if (box) {
      const pad = (14 - 10 * ease) * px;
      this.#brackets(g, box, pad, color, 0.95, 3 * px);
      g.lineStyle(0).beginFill(color, 0.10 * ease).drawRect(box.x, box.y, box.width, box.height).endFill();
      at = { x: box.x + box.width, y: box.y + box.height / 2, side: true };   // beside the token: clear of nameplates/HP labels above and below
    } else if (point) {
      this.#cursorMark(g, point, RS, color, px, now);
    }
    if (this.sprite) {
      this.sprite.visible = !!(point && !token);
      if (this.sprite.visible) {
        const d = RS.size * 2.6 * px;
        this.sprite.position.set(point.x, point.y);
        this.sprite.width = d; this.sprite.height = d;
        this.sprite.rotation = RS.spin ? (now / 1000) * RS.spin * Math.PI / 180 : 0;
      }
    }
    if (deny && at) {
      const r = 8 * px, cx = box ? box.x + box.width / 2 : at.x, cy = at.y;
      g.lineStyle(3 * px, COLORS.fail, 0.9).moveTo(cx - r, cy - r).lineTo(cx + r, cy + r).moveTo(cx + r, cy - r).lineTo(cx - r, cy + r);
    }

    if (this.label.text !== text) this.label.text = text;   // re-rasterises only on change
    this.label.visible = !!(text && at);
    if (at) {
      this.label.scale.set(px);
      this.label.style.fill = color;
      const shield = cover && at.side ? 22 * px : 0;
      if (shield) this.#shield(g, at.x + 14 * px, at.y - 9 * px, cover.level, px);
      if (at.side) this.label.position.set(at.x + 14 * px + shield, at.y - (this.label.height / 2));
      else this.label.position.set(at.x + 18 * px, at.y - 30 * px);
    }
    return (token && k < 1) || (!!RS.spin && !!point && !token);
  }

  /** The cursor mark over empty space, in the style's shape (an image reticle replaces it). */
  #cursorMark(g, p, RS, color, px, now) {
    if (RS.shape === "none" || this.sprite) return;
    const r = RS.size * px, rot = RS.spin ? (now / 1000) * RS.spin * Math.PI / 180 : 0;
    const spoke = (a, r0, r1) => { const c = Math.cos(a + rot), s = Math.sin(a + rot); g.moveTo(p.x + c * r0, p.y + s * r0).lineTo(p.x + c * r1, p.y + s * r1); };
    g.lineStyle(2 * px, color, 0.95);
    if (RS.shape === "ring") { g.drawCircle(p.x, p.y, r); for (let i = 0; i < 4; i++) spoke((Math.PI / 2) * i, r * 0.55, r * 1.4); }
    else if (RS.shape === "cross") { for (let i = 0; i < 4; i++) spoke((Math.PI / 2) * i, r * 0.3, r * 1.2); g.lineStyle(0).beginFill(color, 0.95).drawCircle(p.x, p.y, 2 * px).endFill(); }
    else if (RS.shape === "diamond") {
      const pts = [0, 1, 2, 3].map(i => { const a = (Math.PI / 2) * i + rot; return [p.x + Math.cos(a) * r, p.y + Math.sin(a) * r]; });
      g.moveTo(...pts[0]); for (const q of [pts[1], pts[2], pts[3], pts[0]]) g.lineTo(...q);
      g.lineStyle(0).beginFill(color, 0.95).drawCircle(p.x, p.y, 2 * px).endFill();
    } else if (RS.shape === "dot") { g.lineStyle(0).beginFill(color, 0.2).drawCircle(p.x, p.y, r * 0.8).endFill().beginFill(color, 0.95).drawCircle(p.x, p.y, r * 0.3).endFill(); }
  }

  static #radius(tk) {
    const b = tk.bounds;
    return b ? Math.min(b.width, b.height) * 0.42 : 0;
  }

  /**
   * Curved aim line from the caster's edge to `to`, stopping `endGap` short.
   * A quadratic arc bowed toward the top of the screen, a soft glow under it, a core that fades in
   * from the caster, round caps and (when `arrow`) a small arrowhead at the target end.
   */
  #link(g, a, r0, to, endGap, color, alpha, LS, px) {
    const width = LS.width * px, arrow = LS.arrow;
    const dx = to.x - a.x, dy = to.y - a.y, len = Math.hypot(dx, dy);
    if (len - r0 - endGap < 6 * px) return;
    // Control point: perpendicular to the chord, on the side that points up on screen.
    let nx = -dy / len, ny = dx / len;
    if (ny > 0) { nx = -nx; ny = -ny; }
    const bow = LS.shape === "straight" ? 0 : Math.min(len * LS.curve, 90 * px);
    const cx = (a.x + to.x) / 2 + nx * bow, cy = (a.y + to.y) / 2 + ny * bow;
    const at = t => { const u = 1 - t; return { x: u * u * a.x + 2 * u * t * cx + t * t * to.x, y: u * u * a.y + 2 * u * t * cy + t * t * to.y }; };
    // Trim both ends by arc length (approximated on the chord; the bow is small).
    const t0 = r0 / len, t1 = 1 - endGap / len, N = LS.dash ? 40 : 28;
    const pts = [];
    for (let i = 0; i <= N; i++) pts.push(at(t0 + (t1 - t0) * (i / N)));
    const cap = { cap: PIXI.LINE_CAP?.ROUND ?? "round", join: PIXI.LINE_JOIN?.ROUND ?? "round" };
    // Glow.
    if (LS.glow) {
      g.lineStyle({ width: width * 3.2, color, alpha: alpha * 0.16, ...cap }).moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i <= N; i++) g.lineTo(pts[i].x, pts[i].y);
    }
    // Core: fades in along the arc (every other segment when dashed).
    for (let i = 1; i <= N; i++) {
      if (LS.dash && i % 2 === 0) continue;
      const k = i / N;
      g.lineStyle({ width: width * (0.7 + 0.3 * k), color, alpha: alpha * (0.2 + 0.8 * k), ...cap })
        .moveTo(pts[i - 1].x, pts[i - 1].y).lineTo(pts[i].x, pts[i].y);
    }
    const end = pts[N], prev = pts[N - 2];
    if (arrow) {
      const ux = end.x - prev.x, uy = end.y - prev.y, ul = Math.hypot(ux, uy) || 1, fx = ux / ul, fy = uy / ul;
      const L = 11 * px, W = 6 * px;
      g.lineStyle({ width: 1.5 * px, color: 0x0b0e14, alpha: 0.6, ...cap }).beginFill(color, alpha)
        .moveTo(end.x + fx * L * 0.35, end.y + fy * L * 0.35)
        .lineTo(end.x - fx * L * 0.65 - fy * W, end.y - fy * L * 0.65 + fx * W)
        .lineTo(end.x - fx * L * 0.35, end.y - fy * L * 0.35)
        .lineTo(end.x - fx * L * 0.65 + fy * W, end.y - fy * L * 0.65 - fx * W)
        .closePath().endFill();
    } else {
      g.lineStyle(0).beginFill(color, alpha).drawCircle(end.x, end.y, 2.5 * px).endFill();
    }
    // Small anchor on the caster's edge.
    g.lineStyle(0).beginFill(color, alpha * 0.5).drawCircle(pts[0].x, pts[0].y, 2.5 * px).endFill();
  }

  /**
   * Aim line from the caster's edge to `to`: a slim blade that starts as a hair and widens into a notched
   * arrowhead, dead straight, with a dark edge and a light spine.
   * Each layer is one polygon, so nothing overlaps itself. Nothing moves: it redraws only with the pointer.
   */
  #beam(g, a, r0, to, endGap, color, alpha, LS, px) {
    const dx = to.x - a.x, dy = to.y - a.y, len = Math.hypot(dx, dy);
    const span = len - r0 - endGap;
    if (span < 6 * px) return;
    const ux = dx / len, uy = dy / len, at = t => [a.x + dx * t, a.y + dy * t];
    const w = LS.width * px, k = Math.min(1, span / (60 * px));                      // a short line gets a smaller head
    const L = LS.arrow ? w * 9 * k : 0, W = w * 3.8 * k, t0 = r0 / len, t1 = 1 - endGap / len, tb = t1 - (L * 0.72) / len;
    const matrix = new PIXI.Matrix().scale(len / 126, 1).rotate(Math.atan2(dy, dx)).translate(a.x, a.y);
    const blade = (w0, w1, col, al) => {
      const M = LS.dash ? 12 : 1;
      g.lineStyle(0).beginTextureFill({ texture: fade(), color: col, alpha: al, matrix });
      for (let m = 0; m < M; m++) {
        const s0 = m / M, s1 = LS.dash ? (m + 0.62) / M : 1, h0 = (w0 + (w1 - w0) * s0) / 2, h1 = (w0 + (w1 - w0) * s1) / 2;
        const [x0, y0] = at(t0 + (tb - t0) * s0), [x1, y1] = at(t0 + (tb - t0) * s1);
        g.drawPolygon([x0 - uy * h0, y0 + ux * h0, x1 - uy * h1, y1 + ux * h1, x1 + uy * h1, y1 - ux * h1, x0 + uy * h0, y0 - ux * h0]);
      }
      g.endFill();
    };
    const [ex, ey] = at(t1);
    const head = (grow, col, al) => {
      const l = L + grow * 2.6, h = W + grow * 1.4, tip = grow * 1.6, p = (f, s) => [ex + ux * (tip - l * f) - uy * h * s, ey + uy * (tip - l * f) + ux * h * s];
      g.lineStyle(0).beginFill(col, al).drawPolygon([...p(0, 0), ...p(1, 1), ...p(0.74, 0), ...p(1, -1)]).endFill();
    };
    if (LS.glow) blade(w * 2, w * 5.4, color, alpha * 0.16);
    blade(w * 1.2, w * 3.5, INK, alpha * 0.5);
    if (L) head(w * 0.7, INK, alpha * 0.6);
    // Never thinner than a pixel: a level line would otherwise pop in halfway. The fade makes it start as a hair.
    blade(Math.max(w * 0.6, 1.3 * px), w * 2.2, color, alpha);
    blade(1.2 * px, Math.max(w * 0.7, 1.2 * px), 0xffffff, alpha * 0.85);
    if (L) head(0, color, alpha);
  }

  /** A small shield that fills up with the cover: half, three quarters, all of it. */
  #shield(g, x, y, level, px) {
    const [fill, color] = SHIELD[level] ?? SHIELD.half, W = 8 * px, H = 18 * px;
    const half = v => (v < 0.45 ? 1 : Math.cos(((v - 0.45) / 0.55) * Math.PI / 2) ** 0.75);
    const shape = (from, o = 0) => {
      const l = [], r = [], N = 12;
      for (let i = 0; i <= N; i++) { const v = from + (1 - from) * (i / N), h = W * half(v) + o, yy = y + H * v + (i === 0 ? -o : i === N ? o : 0); l.push(x + W - h, yy); r.unshift(x + W + h, yy); }
      return [...l, ...r];
    };
    g.lineStyle(0).beginFill(INK, 0.75).drawPolygon(shape(0, 2 * px)).endFill()
      .beginFill(color, 0.25).drawPolygon(shape(0)).endFill()
      .beginFill(color, 1).drawPolygon(shape(1 - fill)).endFill()
      .lineStyle({ width: 1.5 * px, color, alpha: 1, join: PIXI.LINE_JOIN?.ROUND ?? "round" }).drawPolygon(shape(0)).lineStyle(0);
  }

  #brackets(g, b, pad, color, alpha, width) {
    const len = Math.min(b.width, b.height) * 0.26;
    const x0 = b.x - pad, y0 = b.y - pad, x1 = b.x + b.width + pad, y1 = b.y + b.height + pad;
    g.lineStyle(width, color, alpha);
    g.moveTo(x0, y0 + len).lineTo(x0, y0).lineTo(x0 + len, y0);
    g.moveTo(x1 - len, y0).lineTo(x1, y0).lineTo(x1, y0 + len);
    g.moveTo(x1, y1 - len).lineTo(x1, y1).lineTo(x1 - len, y1);
    g.moveTo(x0 + len, y1).lineTo(x0, y1).lineTo(x0, y1 - len);
  }

  destroy() {
    if (!this.alive) return;
    this.alive = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (!this.root.destroyed) this.root.destroy({ children: true });   // the sprite is a child; its texture stays in Foundry's cache
  }
}
