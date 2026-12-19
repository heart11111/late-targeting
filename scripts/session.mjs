// One targeting session per midi-qol Target Confirmation dialog.
// midi keeps the logic (which targets are valid, the max count, range/cover checks, what
// happens on Roll); this session hides midi's window and drives it through its own
// Roll / Cancel buttons, while drawing the card, the range floor and the cursor reticle.
import { DIAGONALS, cellsBeyond, cellDistance, rangeBand, rangeOutline, rangeTiles, rangeToCells } from "./floor.mjs";
import { Reticle, COLORS } from "./reticle.mjs";
import { TargetCard, formatRange } from "./card.mjs";
import { casterToken, foreignAimActive, isTypingElement, releaseTypingFocus, setting, t } from "./util.mjs";

const FLOOR_LAYER = "late-targeting-floor";

/** Normal/long range of the activity for this caster, with midi's range bonuses when available. */
export function activityRange(activity, caster) {
  const r = activity?.range ?? {};
  const units = r.units ?? "ft";
  if (["self", "spec", "any", "", undefined].includes(r.units) && !(r.value || r.reach)) return null;
  let normal = Number(r.value || r.reach) || 0, long = Number(r.long) || 0;
  if (r.units === "touch") { normal = Number(activity?.item?.system?.range?.reach) || canvas.dimensions?.distance || 5; long = 0; }
  try {
    const res = caster && globalThis.MidiQOL?.checkActivityRange?.(activity, caster, new Set([caster]), false);
    if (res && Number.isFinite(res.range)) { normal = res.range; long = Number.isFinite(res.longRange) ? res.longRange : long; }
  } catch { /* fall back to the activity's own numbers */ }
  if (long < normal) long = 0;
  return { normal, long, units, touch: r.units === "touch" };
}

export class LateTargetingSession {
  constructor(app) {
    this.app = app;
    this.activity = app.data?.activity;
    this.actor = app.data?.actor ?? this.activity?.actor;
    this.caster = casterToken(this.actor);
    this.hasTemplate = !!this.activity?.target?.template?.type;
    this.listeners = [];
    this.hooks = [];
    this.hovered = null;
    this.hoverInfo = null;
    this.ended = false;
    // What other modules get with every lateTargeting.* hook (see README "Hooks for other modules").
    this.info = Object.freeze({
      id: foundry.utils.randomID(), user: game.user, actor: this.actor, item: this.activity?.item ?? null,
      activity: this.activity ?? null, caster: this.caster ?? null, hasTemplate: this.hasTemplate,
    });
  }

  get max() {
    const m = Number(this.app.data?.maxTargets);
    if (Number.isFinite(m) && m > 0) return m;
    // midi leaves an attack with no target count unlimited; one attack roll hits one creature.
    const a = this.activity, count = a?.target?.affects?.count;
    const isAttack = a?.type === "attack" || !!a?.attack;
    if (isAttack && !this.hasTemplate && (count === "" || count == null) && setting("attackSingleTarget") !== false) return 1;
    return Infinity;
  }

  get targets() { return [...(game.user.targets ?? [])].filter(tk => tk?.document); }

  start() {
    // Clear our visuals the moment midi gets its answer, not after its close animation.
    const midiCallback = this.app.callback;
    if (typeof midiCallback === "function") {
      this.app.callback = (value) => { this.end(!!value); return midiCallback.call(this.app, value); };
    }
    this.range = this.hasTemplate ? null : activityRange(this.activity, this.caster);
    const item = this.activity?.item;
    this.card = new TargetCard({
      title: item?.name ?? this.activity?.name ?? "",
      subtitle: this.activity?.name && this.activity.name !== item?.name ? this.activity.name : t("Card.Kicker"),
      img: item?.img ?? this.activity?.img,
      rangeText: formatRange({ ...(this.range ?? {}), template: this.hasTemplate }),
      max: this.max,
      onConfirm: () => this.confirm(),
      onCancel: () => this.cancel(),
      onRemove: id => { const tk = canvas.tokens?.get(id); if (tk) this.toggle(tk, false); },
    });
    this.card.update(this.targets);
    if (canvas?.ready) {
      this.reticle = new Reticle();
      this.reticle.set({ chosen: this.targets, origin: setting("showAimLine") ? this.caster : null });
      this.drawFloor();
    }
    this.#on(document, "pointerdown", ev => this.onPointerDown(ev), true);
    this.#on(document, "pointerup", ev => this.onPointerUp(ev), true);
    this.#on(document, "pointermove", ev => this.onPointerMove(ev), { passive: true });
    this.#on(window, "keydown", ev => this.onKey(ev), true);
    this.#hook("targetToken", (user) => { if (user === game.user) this.syncTargets(); });
    this.#hook("hoverToken", (tk, hovered) => this.onHover(tk, hovered));
    this.#hook("canvasPan", () => this.reticle?.request());
    this.#hook("updateToken", (doc, changed) => {
      if (!("x" in changed || "y" in changed || "width" in changed || "height" in changed)) return;
      if (doc.id === this.caster?.id) { this.hoverCache?.clear(); this.cellKey = null; this.range = this.hasTemplate ? null : activityRange(this.activity, this.caster); this.drawFloor(); }
      else this.hoverCache?.delete(doc.id);
      if (doc.id === this.caster?.id || doc.id === this.hovered?.id) { this.hoverInfo = null; this.refreshHover(); }
      this.reticle?.request();
    });
    // Listeners may fill `style` (reticle / line look, see style.mjs) from their own item flags.
    const startData = { max: this.max, range: this.range ?? null, targets: this.targets, style: { reticle: {}, line: {} } };
    this.#emit("lateTargeting.start", startData);
    this.reticle?.setStyle(startData.style);
  }

  /** Local hooks for other modules. A failing listener never breaks targeting. */
  #emit(name, data) {
    try { Hooks.callAll(name, this.info, data); }
    catch (err) { console.error(`late-targeting | ${name} listener failed`, err); }
  }

  /** lateTargeting.aim at most once per frame, and only when the aimed point/token/band changed. */
  #aim(point, token, band) {
    this.aimNext = { point, token, band };
    if (this.aimRaf) return;
    this.aimRaf = requestAnimationFrame(() => {
      this.aimRaf = 0;
      const a = this.aimNext, b = this.aimLast;
      if (this.ended || !a) return;
      const same = b && a.token === b.token && a.band === b.band && Math.round(a.point?.x ?? -1) === Math.round(b.point?.x ?? -1) && Math.round(a.point?.y ?? -1) === Math.round(b.point?.y ?? -1);
      if (same) return;
      this.aimLast = a;
      this.#emit("lateTargeting.aim", { point: a.point ? { x: a.point.x, y: a.point.y } : null, token: a.token ?? null, band: a.band ?? "normal" });
    });
  }

  // ---------- input ----------

  eligible(tk) {
    if (!tk?.document || !tk.actor || !tk.visible) return false;
    if (tk.document.hidden && !game.user.isGM) return false;
    try { return this.app.isTargetSelectable?.(tk) ?? true; } catch { return true; }
  }

  worldPoint(ev) {
    return canvas.canvasCoordinatesFromClient?.({ x: ev.clientX, y: ev.clientY })
      ?? canvas.stage.worldTransform.applyInverse({ x: ev.clientX, y: ev.clientY });
  }

  onPointerMove(ev) {
    this.card?.setNear(ev.clientX, ev.clientY);
    if (!this.reticle || ev.target !== canvas.app?.view) return;
    if (foreignAimActive()) { this.reticle.set({ point: null, token: null, text: "" }); return; }
    const p = this.worldPoint(ev);
    if (this.hovered) { this.reticle.set({ point: p }); this.#aim(p, this.hovered, this.hoverInfo?.band); return; }
    // Empty space: snap to the cell under the cursor and only recompute when the cell changes.
    const grid = canvas.grid;
    const cell = grid?.isGridless ? null : grid.getOffset(p);
    const key = cell ? `${cell.i},${cell.j}` : `${Math.round(p.x / 10)},${Math.round(p.y / 10)}`;
    if (key !== this.cellKey) {
      this.cellKey = key;
      const d = this.distanceToPoint(p, cell);
      this.cellInfo = d == null ? null : { d, band: rangeBand(d, this.range ?? {}) };
    }
    const info = setting("showDistance") ? this.cellInfo : null;
    this.reticle.set({ point: p, token: null, deny: false, band: info?.band ?? "normal", text: info ? this.distText(info.d) : "" });
    this.#aim(p, null, this.cellInfo?.band);
  }

  onHover(tk, hovered) {
    if (hovered) this.hovered = tk;
    else if (this.hovered === tk) this.hovered = null;
    this.hoverInfo = null;
    this.refreshHover();
  }

  /** Distance/band for the hovered token, through midi's own range check (once per hover). */
  refreshHover() {
    if (!this.reticle) return;
    const tk = this.hovered;
    if (!tk || foreignAimActive()) { this.reticle.set({ token: null, deny: false }); return; }
    const ok = this.eligible(tk);
    // midi's range check also tests walls/cover: run it once per token per session (moves invalidate).
    this.hoverCache ??= new Map();
    if (!this.hoverInfo) this.hoverInfo = this.hoverCache.get(tk.id) ?? null;
    if (!this.hoverInfo) {
      let d = null, band = "normal";
      try {
        if (this.caster && tk !== this.caster) {
          const md = globalThis.MidiQOL?.computeDistance?.(this.caster, tk, { wallsBlock: false, includeCover: false });
          if (Number.isFinite(md) && md >= 0) d = md;
        }
        if (this.range && this.caster) {
          const res = globalThis.MidiQOL?.checkActivityRange?.(this.activity, this.caster, new Set([tk]), false);
          band = res?.result ?? (d == null ? "normal" : rangeBand(d, this.range));
        }
      } catch { /* presentation only */ }
      this.hoverInfo = { d, band };
      this.hoverCache.set(tk.id, this.hoverInfo);
    }
    const { d, band } = this.hoverInfo;
    const parts = [];
    if (this.canShowName(tk)) parts.push(tk.name);
    if (setting("showDistance") && d != null) parts.push(this.distText(d));
    if (!ok) parts.push(t("Reticle.Invalid"));
    else if (band === "dis") parts.push(t("Reticle.Long"));
    else if (band === "fail") parts.push(t("Reticle.OutOfRange"));
    this.reticle.set({ token: tk, deny: !ok, band, text: parts.join(" · ") });
    this.#aim(tk.center, tk, band);
  }

  /** The top visible token under a canvas point. Hover state alone is not enough: a second click on
   *  the same spot with no mouse move in between can arrive after Foundry has dropped the hover. */
  tokenAt(p) {
    let best = null;
    for (const t of canvas.tokens?.placeables ?? []) {
      if (!t.visible || !t.bounds?.contains?.(p.x, p.y)) continue;
      const e = t.document.elevation ?? 0, be = best?.document.elevation ?? 0;
      if (!best || e > be || (e === be && (t.document.sort ?? 0) >= (best.document.sort ?? 0))) best = t;
    }
    return best;
  }

  onPointerDown(ev) {
    if (ev.button !== 0 || ev.target !== canvas.app?.view || foreignAimActive()) return;
    const p = this.worldPoint(ev);
    const tk = (this.hovered?.bounds?.contains?.(p.x, p.y) ? this.hovered : null) ?? this.tokenAt(p);
    if (!tk) return;                                   // empty canvas: keep normal panning
    ev.stopImmediatePropagation(); ev.preventDefault();
    releaseTypingFocus();                              // the swallowed click no longer moves focus itself
    this.swallowUp = true;
    if (!this.eligible(tk)) { ui.notifications?.warn(t("Notify.Invalid")); return; }
    this.toggle(tk, !game.user.targets.has(tk));
  }

  onPointerUp(ev) {
    if (!this.swallowUp) return;
    this.swallowUp = false;
    ev.stopImmediatePropagation(); ev.preventDefault();
  }

  onKey(ev) {
    if (isTypingElement(document.activeElement)) return;
    if (ev.key === "Enter") { ev.preventDefault(); ev.stopImmediatePropagation(); this.confirm(); }
    else if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); this.cancel(); }
  }

  // ---------- targets ----------

  toggle(tk, on) {
    const max = this.max;
    if (on) {
      if (max === 1) tk.setTarget(true, { releaseOthers: true });
      else if (this.targets.length >= max) { ui.notifications?.warn(t("Notify.Max", { max })); return; }
      else tk.setTarget(true, { releaseOthers: false });
      // Range is midi's call (its own range-check setting): the card never holds a click back.
      if (max === 1 && setting("autoConfirmSingle")) {
        clearTimeout(this.autoTimer);
        this.autoTimer = setTimeout(() => this.confirm(), 180);   // let the lock-on flash first
      }
    } else tk.setTarget(false, { releaseOthers: false });
  }

  syncTargets() {
    const chosen = this.targets;
    this.card?.update(chosen);
    this.reticle?.set({ chosen });
    this.#emit("lateTargeting.targets", { targets: chosen });
  }

  // ---------- floor ----------

  drawFloor() {
    const gl = canvas.interface?.grid;
    if (!gl?.addHighlightLayer) return;
    const hl = gl.getHighlightLayer?.(FLOOR_LAYER) ?? gl.addHighlightLayer(FLOOR_LAYER);
    hl.clear();
    this.floorDrawn = true;
    if (!setting("showFloor") || !this.range || !this.caster) return;
    const grid = canvas.grid, { normal, long } = this.range;
    if (setting("floorStyle") !== "outline" && grid.isSquare && this.drawTiles(hl, normal, long)) return;
    const bands = [];
    if (long > normal) bands.push({ range: long, color: COLORS.dis, fill: 0.08, line: 0.8 });
    bands.push({ range: normal, color: COLORS.normal, fill: 0.13, line: 0.9 });
    const lw = Math.max(2, grid.size / 30);
    for (const b of bands) {
      const poly = this.floorPolygon(b.range);
      if (!poly) continue;
      hl.lineStyle(lw * 3, b.color, b.line * 0.25).beginFill(b.color, b.fill);
      if (poly.circle) hl.drawCircle(poly.circle.x, poly.circle.y, poly.circle.r); else hl.drawPolygon(poly.points);
      hl.endFill();
      hl.lineStyle(lw, b.color, b.line);
      if (poly.circle) hl.drawCircle(poly.circle.x, poly.circle.y, poly.circle.r); else hl.drawPolygon(poly.points);
    }
  }

  /** Square grids: one rounded tile per cell in range (normal cyan, long amber). False → use the outline. */
  drawTiles(hl, normal, long) {
    const grid = canvas.grid, diag = grid.diagonals ?? DIAGONALS.EQUIDISTANT;
    const n = rangeToCells(normal, grid.distance), l = long > normal ? rangeToCells(long, grid.distance) : 0;
    const r = canvas.dimensions?.sceneRect;
    let clip = null;
    if (r) {
      const a = grid.getOffset({ x: r.x + 1, y: r.y + 1 }), b = grid.getOffset({ x: r.x + r.width - 1, y: r.y + r.height - 1 });
      clip = { c0: a.j, r0: a.i, c1: b.j, r1: b.i };
    }
    const tiles = rangeTiles(this.tokenBox(), n, l, diag, clip);
    if (!tiles) return false;
    const s = grid.size, inset = s * 0.07, size = s - inset * 2, round = s * 0.12, lw = Math.max(1.5, s / 45);
    const look = { normal: [COLORS.normal, 0.09, 0.4], long: [COLORS.dis, 0.04, 0.22] };
    for (const band of ["long", "normal"]) {
      const [color, fill, line] = look[band];
      hl.lineStyle(lw, color, line).beginFill(color, fill);
      for (const t of tiles) {
        if (t.band !== band) continue;
        const p = grid.getTopLeftPoint({ i: t.row, j: t.col });
        hl.drawRoundedRect(p.x + inset, p.y + inset, size, size, round);
      }
      hl.endFill();
    }
    // A crisp edge around each band, so where the range ends reads at a glance.
    for (const [range, color] of [[long > normal ? long : 0, COLORS.dis], [normal, COLORS.normal]]) {
      const poly = range > 0 ? this.floorPolygon(range) : null;
      if (poly?.points) hl.lineStyle(Math.max(2, s / 30), color, 0.85).drawPolygon(poly.points);
    }
    return true;
  }

  tokenBox() {
    const doc = this.caster.document, grid = canvas.grid;
    const { i, j } = grid.getOffset({ x: doc.x + 1, y: doc.y + 1 });
    const w = Math.max(1, Math.round(doc.width)), h = Math.max(1, Math.round(doc.height));
    return { c0: j, r0: i, c1: j + w - 1, r1: i + h - 1 };
  }

  floorPolygon(range) {
    const grid = canvas.grid;
    if (grid.isSquare) {
      const cells = rangeToCells(range, grid.distance);
      const corners = rangeOutline(this.tokenBox(), cells, grid.diagonals ?? DIAGONALS.EQUIDISTANT);
      const points = [];
      for (const [col, row] of corners) {
        const p = grid.getTopLeftPoint({ i: row, j: col });
        points.push(p.x, p.y);
      }
      return points.length >= 6 ? { points } : null;
    }
    // Gridless / hex: a circle from the token edge.
    const c = this.caster.center, half = Math.max(this.caster.w, this.caster.h) / 2;
    return { circle: { x: c.x, y: c.y, r: half + (range / grid.distance) * grid.size } };
  }

  distanceToPoint(p, cell) {
    if (!this.caster) return null;
    const grid = canvas.grid;
    if (cell && grid.isSquare) {
      const { dx, dy } = cellsBeyond(cell.j, cell.i, this.tokenBox());
      return cellDistance(dx, dy, grid.diagonals ?? DIAGONALS.EQUIDISTANT) * grid.distance;
    }
    try {
      const d = grid.measurePath([this.caster.center, p]).distance;
      const half = (Math.max(this.caster.w, this.caster.h) / 2 / grid.size) * grid.distance;
      return Math.max(0, d - half);
    } catch { return null; }
  }

  distText(d) {
    const units = canvas.scene?.grid?.units || this.range?.units || "ft";
    return `${Math.round(d * 10) / 10} ${units}`;
  }

  canShowName(tk) {
    if (game.user.isGM || tk.isOwner) return true;
    const M = CONST.TOKEN_DISPLAY_MODES;              // non-owners see a name only on HOVER / ALWAYS
    return [M.HOVER, M.ALWAYS].includes(tk.document.displayName);
  }

  // ---------- finish ----------

  /** Press midi's own button so its validation (max targets) and callback run unchanged. */
  confirm() {
    if (this.ended) return;
    clearTimeout(this.autoTimer);
    const btn = this.app.element?.querySelector?.('[data-action="roll"]');
    if (btn) btn.click();
    else { this.app.doCallback?.(true); this.app.close?.(); }
  }

  cancel() {
    if (this.ended) return;
    clearTimeout(this.autoTimer);
    const btn = this.app.element?.querySelector?.('[data-action="cancel"]');
    if (btn) btn.click();
    else this.app.close?.();
  }

  end(confirmed = false) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.autoTimer);
    if (this.aimRaf) cancelAnimationFrame(this.aimRaf);
    for (const [target, type, fn, opts] of this.listeners) target.removeEventListener(type, fn, opts);
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.reticle?.destroy();
    if (this.floorDrawn) {
      try { canvas.interface?.grid?.destroyHighlightLayer?.(FLOOR_LAYER) ?? canvas.interface?.grid?.clearHighlightLayer?.(FLOOR_LAYER); }
      catch { /* canvas already torn down */ }
    }
    this.card?.close();
    this.#emit("lateTargeting.end", { confirmed, targets: this.targets });
  }

  #on(target, type, fn, opts) { target.addEventListener(type, fn, opts); this.listeners.push([target, type, fn, opts]); }
  #hook(name, fn) { this.hooks.push([name, Hooks.on(name, fn)]); }
}
