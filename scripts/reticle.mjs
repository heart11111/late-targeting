// Cursor reticle, aim line from the caster, and distance label. One Graphics and one Text on the controls layer.
// It redraws only when something changed (pointer moved, hover changed) or during the
// 200 ms lock-on tween, so an idle cursor costs nothing per frame. Local only: nothing is broadcast.

import { normalizeStyle } from "./style.mjs";
import { markersOn } from "./marker.mjs";

export const COLORS = Object.freeze({
  normal: 0x5fd4ff, dis: 0xffb347, fail: 0xff5a5a, deny: 0x8a8494, chosen: 0x9dffb0,
});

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
    this.state = { point: null, token: null, band: "normal", text: "", deny: false, chosen: [], origin: null };
    this.lockAt = 0;
    this.style = normalizeStyle(null);
    this.sprite = null;
    this.raf = 0;
    this.tick = this.tick.bind(this);
  }

  /** Apply a per-use style (see style.mjs). An image reticle loads in the background. */
  setStyle(raw) {
    if (!this.alive) return;
    this.style = normalizeStyle(raw);
    const src = this.style.reticle.img;
    if (this.sprite) { this.sprite.destroy(); this.sprite = null; }
    if (src) {
      const load = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
      Promise.resolve(load?.(src)).then(tex => {
        if (!tex || !this.alive || this.root.destroyed || this.style.reticle.img !== src) return;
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
    const { point, token, band, text, deny, chosen, origin } = this.state;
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
      const faint = { ...LS, arrow: false, width: Math.max(1, LS.width * 0.6) };
      for (const tk of chosen) {
        if (!tk?.center || tk === from) continue;
        if (LS.shape === "beam") this.#beam(g, from, tk.center, Reticle.#radius(tk), LS.color ?? COLORS.chosen, 0.45, faint, px);
        else this.#link(g, from, tk.center, Reticle.#radius(tk), LS.color ?? COLORS.chosen, 0.5, faint, px);
      }
      if (LS.shape === "beam") {
        // The beam stays on the cursor, over a token too; the brackets show what it locks onto.
        const end = point ?? (token && token !== from ? token.center : null);
        if (end && !(token === from && !point)) this.#beam(g, from, end, point ? 0 : Reticle.#radius(token) + 6 * px, lineColor, 0.95, LS, px);
      }
      else if (token && token !== from) this.#link(g, from, token.center, Reticle.#radius(token) + 6 * px, lineColor, 0.95, LS, px);
      else if (!token && point) this.#link(g, from, point, (RS.size + 4) * px, lineColor, 0.8, { ...LS, width: LS.width * 0.92 }, px);
    }

    // Chosen targets keep a small green corner bracket, unless the target marker already shows them.
    if (!markersOn()) for (const tk of chosen) if (tk?.bounds) this.#brackets(g, tk.bounds, 4 * px, COLORS.chosen, 0.85, 2 * px);

    let at = point;
    if (token?.bounds) {
      const pad = (14 - 10 * ease) * px;
      this.#brackets(g, token.bounds, pad, color, 0.95, 3 * px);
      g.lineStyle(0).beginFill(color, 0.10 * ease).drawRect(token.bounds.x, token.bounds.y, token.bounds.width, token.bounds.height).endFill();
      at = { x: token.bounds.right, y: token.center.y, side: true };   // beside the token: clear of nameplates/HP labels above and below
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
      const r = 8 * px, cx = token ? token.center.x : at.x, cy = token ? token.center.y : at.y;
      g.lineStyle(3 * px, COLORS.fail, 0.9).moveTo(cx - r, cy - r).lineTo(cx + r, cy + r).moveTo(cx + r, cy - r).lineTo(cx - r, cy + r);
    }

    if (this.label.text !== text) this.label.text = text;   // re-rasterises only on change
    this.label.visible = !!(text && at);
    if (at) {
      this.label.scale.set(px);
      this.label.style.fill = color;
      if (at.side) this.label.position.set(at.x + 14 * px, at.y - (this.label.height / 2));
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
  #link(g, from, to, endGap, color, alpha, LS, px) {
    const width = LS.width * px, arrow = LS.arrow;
    const a = from.center, dx = to.x - a.x, dy = to.y - a.y, len = Math.hypot(dx, dy);
    const r0 = Reticle.#radius(from);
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
   * Plain straight line from the caster's edge to `to`: a faint shadow for bright maps, a layered glow
   * in the range colour and a white core that swells and brightens toward the end. Nothing moves, so
   * it redraws only with the pointer.
   */
  #beam(g, from, to, endGap, color, alpha, LS, px) {
    const a = from.center, dx = to.x - a.x, dy = to.y - a.y, len = Math.hypot(dx, dy);
    const r0 = Reticle.#radius(from);
    const span = len - r0 - endGap;
    if (span < 6 * px) return;
    const ux = dx / len, uy = dy / len;
    const sx = a.x + ux * r0, sy = a.y + uy * r0;
    const P = d => ({ x: sx + ux * d, y: sy + uy * d });
    const end = P(span), w = LS.width * px;
    const cap = { cap: PIXI.LINE_CAP?.ROUND ?? "round", join: PIXI.LINE_JOIN?.ROUND ?? "round" };
    const core = LS.color ?? 0xffffff;
    const seg = (d0, d1, width, col, al) => {
      if (d1 <= d0 || al <= 0.005) return;
      const p0 = P(d0), p1 = P(d1);
      g.lineStyle({ width, color: col, alpha: al, ...cap }).moveTo(p0.x, p0.y).lineTo(p1.x, p1.y);
    };
    // Tapered in steps: thin and faint at the caster, full at the end.
    const N = 14;
    const step = (fn) => { for (let i = 1; i <= N; i++) { if (LS.dash && i % 2 === 0) continue; fn((i - 1) / N * span, i / N * span, i / N); } };
    step((d0, d1, t) => seg(d0, d1, w * (1.2 + 1.2 * t), 0x05070c, alpha * 0.22 * t));
    if (LS.glow) {
      step((d0, d1, t) => seg(d0, d1, w * (3.5 + 4 * t), color, alpha * 0.09 * (0.45 + 0.55 * t)));
      step((d0, d1, t) => seg(d0, d1, w * (1.8 + 1.8 * t), color, alpha * 0.26 * (0.45 + 0.55 * t)));
    }
    const ease = t => 0.4 + 0.6 * t * t * (3 - 2 * t);
    step((d0, d1, t) => seg(d0, d1, w * (0.6 + 0.4 * t), core, alpha * ease(t)));

    // Soft anchor at the caster and a small bloom where the beam meets the cursor.
    g.lineStyle(0).beginFill(core, alpha * 0.35).drawCircle(sx, sy, 2 * px).endFill();
    g.lineStyle(0).beginFill(color, alpha * 0.18).drawCircle(end.x, end.y, w * 3.2).endFill()
      .beginFill(core, alpha * 0.9).drawCircle(end.x, end.y, w * 0.9).endFill();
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
