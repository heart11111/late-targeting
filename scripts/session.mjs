// One targeting session per midi-qol Target Confirmation dialog.
// midi keeps the logic (which targets are valid, the max count, range/cover checks, what
// happens on Roll); this session hides midi's window and drives it through its own
// Roll / Cancel buttons, while drawing the card, the range floor and the cursor reticle.
import { DIAGONALS, cellsBeyond, cellDistance, cutRuns, rangeBand, rangeOutline, rangeRuns, rangeToCells } from "./floor.mjs";
import { paintArea, paintEdge, paintHexes, paintRuns } from "./floor-paint.mjs";
import { coverOf, coverOn } from "./cover.mjs";
import { Reticle, COLORS } from "./reticle.mjs";
import { SideMarks, sideOf, sidedTokens } from "./sides.mjs";
import { TargetCard, formatRange } from "./card.mjs";
import { hexLoops, hexRange, hexesAway } from "./hex.mjs";
import { colourless, colourLines, groundElevation, underTokens } from "./under.mjs";
import { choosesInside, leftOut } from "./review.mjs";
import { casterToken, foreignAimActive, isTypingElement, releaseButtonFocus, releaseTypingFocus, setting, t } from "./util.mjs";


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
  const weapon = foldedNormalRange(activity, normal);
  if (weapon) { long = normal; normal = weapon; }
  if (long < normal) long = 0;
  return { normal, long, units, touch: r.units === "touch", folded: !!weapon };
}

/**
 * The system overwrites an activity's normal range with the weapon's long range (30/60 becomes 60/60), and
 * midi for v13 reports it that way. Returns the weapon's own normal range when that happened, else 0.
 * Only an exact match counts: a range bonus or Sharpshooter also changes the number, and that is midi's call.
 */
export function foldedNormalRange(activity, normal) {
  const own = activity?.item?.system?.range, value = Number(own?.value) || 0, long = Number(own?.long) || 0;
  if (activity?.range?.override || !(value > 0 && long > value) || normal !== long) return 0;
  const flags = activity.actor?.flags, sharp = flags?.["midi-qol"]?.sharpShooter ?? flags?.dnd5e?.sharpShooter;
  return !sharp || sharp === "0" || sharp === "false" ? value : 0;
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
    this.leftover = new Set(this.targets.map(tk => tk.id));   // still targeted from an earlier use, not picked for this one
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
    this.spare();
    this.range = this.hasTemplate ? null : activityRange(this.activity, this.caster);
    const item = this.activity?.item;
    this.card = new TargetCard({
      title: item?.name ?? this.activity?.name ?? "",
      subtitle: this.activity?.name && this.activity.name !== item?.name ? this.activity.name : t("Card.Kicker"),
      img: item?.img ?? this.activity?.img,
      rangeText: formatRange({ ...(this.range ?? {}), template: this.hasTemplate }),
      ready: this.hasTemplate && this.targets.length > 0 && this.targets.length <= this.max,
      max: this.max,
      describe: tk => ({ name: this.canShowName(tk) ? tk.name : "", side: setting("showSides") && tk !== this.caster ? sideOf(this.disposition, tk.document.disposition) : "" }),
      onConfirm: () => this.confirm(),
      onCancel: () => this.cancel(),
      onRemove: id => { const tk = canvas.tokens?.get(id); if (tk) this.toggle(tk, false); },
    });
    // More left over than this use can take (everyone in the last fireball, say): none of it was meant for this one.
    // An area just placed is different: whoever stands in it is the choice to make, so they stay and the card asks for fewer.
    if (!this.hasTemplate && this.targets.length > this.max) for (const tk of this.targets) tk.setTarget(false, { releaseOthers: false });
    this.card.update(this.targets);
    releaseButtonFocus();                              // Enter is the card's now, not the sheet button's that was just clicked
    this.drawCanvas();
    this.#on(document, "pointerdown", ev => this.onPointerDown(ev), true);
    this.#on(document, "pointerup", ev => this.onPointerUp(ev), true);
    this.#on(document, "pointermove", ev => this.onPointerMove(ev), { passive: true });
    this.#on(window, "keydown", ev => this.onKey(ev), true);
    this.#hook("targetToken", (user, tk, on) => {
      if (user !== game.user) return;
      // midi may target everyone inside once more right after asking; whoever started out left out stays out until the player acts.
      if (on && this.spared?.has(tk)) queueMicrotask(() => { if (!this.ended && this.spared?.has(tk) && game.user.targets.has(tk)) tk.setTarget(false, { releaseOthers: false }); });
      this.syncTargets();
    });
    for (const type of ["pointerdown", "keydown"]) this.#on(window, type, () => { this.spared = null; }, true);
    this.#hook("hoverToken", (tk, hovered) => this.onHover(tk, hovered));
    this.#hook("canvasPan", () => this.reticle?.request());
    this.#hook("updateToken", (doc, changed) => {
      if (!this.reticle || !["x", "y", "width", "height", "elevation"].some(k => k in changed)) return;
      this.onMoved(doc);
      // Mid-animation the token still reports places along the way: measure again once it has arrived.
      Promise.resolve(doc.object?.movementAnimationPromise).then(() => { if (!this.ended && this.reticle) this.onMoved(doc); }, () => {});
    });
    this.#hook("deleteToken", doc => this.onDeleted(doc));
    for (const h of ["refreshToken", "sightRefresh", "deleteToken"]) this.#hook(h, () => this.queueSides());
    // Cover also changes when a door opens, a creature steps in between or a cover status is set.
    const forget = () => { if (!coverOn()) return; this.hoverCache?.clear(); if (this.hovered) { this.hoverInfo = null; this.refreshHover(); } };
    for (const h of ["createWall", "updateWall", "deleteWall", "createToken", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) this.#hook(h, forget);
    // Listeners may fill `style` (reticle / line look, see style.mjs) from their own item flags.
    const startData = { max: this.max, range: this.range ?? null, targets: this.targets, style: { reticle: {}, line: {} }, view: null };
    this.#emit("lateTargeting.start", startData);
    this.style = startData.style;
    this.reticle?.setStyle(this.style);
    this.view = startData.view;
    this.reticle?.setView(this.view);
  }

  /** Who an area of the caster's choice would never be meant for starts out untargeted (see review.mjs). */
  spare() {
    if (!choosesInside(this.activity)) return;
    const out = leftOut(this.activity, this.targets.map(token => ({ token, self: token === this.caster || (!!this.actor && token.actor === this.actor),
      side: sideOf(this.disposition, token.document.disposition) })));
    this.spared = new Set(out);
    for (const tk of out) tk.setTarget(false, { releaseOthers: false });
  }

  /** Reticle and range floor on the scene being viewed. */
  drawCanvas() {
    if (!canvas?.ready) return;
    this.reticle = new Reticle();
    this.reticle.set({ chosen: this.targets, origin: setting("showAimLine") && !this.hasTemplate ? this.caster : null });   // an area is already aimed
    if (this.style) this.reticle.setStyle(this.style);
    this.reticle.setView(this.view);
    if (setting("showSides")) this.sides = new SideMarks();
    this.drawSides();
    this.drawFloor();
  }

  /** The caster's own disposition decides who is friend and who is foe. */
  get disposition() { return this.caster?.document.disposition ?? this.actor?.prototypeToken?.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY; }

  /** Tokens move, appear and vanish while aiming: repaint at most once per frame, and only if one did. */
  queueSides() {
    if (this.sidesRaf || !this.sides) return;
    this.sidesRaf = requestAnimationFrame(() => { this.sidesRaf = 0; if (!this.ended && this.drawSides()) this.drawFloor(); });
  }

  drawSides() {
    if (!this.sides || !canvas?.ready) return false;
    this.sided = sidedTokens(canvas.tokens?.placeables ?? [], this.caster, this.disposition);
    return this.sides.draw(this.sided);
  }

  clearFloor() {
    for (const g of [this.floor, this.floorLines]) if (g && !g.destroyed) g.destroy();
    this.floor = this.floorLines = null;
  }

  clearSides() {
    if (this.sidesRaf) cancelAnimationFrame(this.sidesRaf);
    this.sidesRaf = 0;
    this.sides?.destroy();
    this.sides = this.sided = null;
  }

  /** The scene is going away: drop what is drawn on it and every token it held. The card stays. */
  suspend() {
    clearTimeout(this.autoTimer); this.autoTimer = 0;
    this.reticle?.destroy();
    this.clearSides();
    this.clearFloor();
    this.reticle = this.caster = this.hovered = this.hoverInfo = this.aimLast = this.aimNext = null;
    this.hoverCache?.clear(); this.leftover.clear(); this.cellKey = this.cellInfo = null;
    this.swallowUp = false;
  }

  /** A scene is up again (another one, or the same one redrawn): carry on from this actor's token there. */
  resume() {
    if (this.ended || this.reticle) return;
    this.caster = casterToken(this.actor);
    this.range = this.hasTemplate || !this.caster ? null : activityRange(this.activity, this.caster);
    this.drawCanvas();
    this.syncTargets();
  }

  onMoved(doc) {
    const mine = doc.id === this.caster?.id;
    if (mine || coverOn()) this.hoverCache?.clear();
    if (mine) { this.cellKey = null; this.range = this.hasTemplate ? null : activityRange(this.activity, this.caster); this.drawFloor(); }
    else this.hoverCache?.delete(doc.id);
    if (mine || coverOn() || doc.id === this.hovered?.id) { this.hoverInfo = null; this.refreshHover(); }
    this.reticle?.request();
  }

  /** Foundry sends no hover-out for a deleted token, and distances from a deleted caster mean nothing. */
  onDeleted(doc) {
    this.hoverCache?.delete(doc.id);
    if (doc.id === this.caster?.id) {
      this.caster = this.range = this.cellInfo = this.hoverInfo = null;
      this.hoverCache?.clear(); this.cellKey = null;
      this.reticle?.set({ origin: null });
      if (this.reticle) { this.drawFloor(); this.refreshHover(); }
    }
    if (doc.id === this.hovered?.id) {
      this.hovered = this.hoverInfo = null;
      this.reticle?.set({ token: null, deny: false, band: "normal", text: "", cover: null });
    }
    this.syncTargets();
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
    if (!this.reticle || ev.target !== canvas.app?.view) return;
    if (foreignAimActive()) { this.reticle.set({ point: null, token: null, text: "" }); return; }
    const p = this.worldPoint(ev);
    if (this.hovered) { this.reticle.set({ point: p }); this.#aim(p, this.hovered, this.hoverInfo?.band); return; }
    // An area is already placed: nothing to aim, so no crosshair follows the cursor over empty ground.
    if (this.hasTemplate) { this.reticle.set({ point: null, token: null, text: "" }); this.#aim(p, null, "normal"); return; }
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
    if (!tk || foreignAimActive()) { this.reticle.set({ token: null, deny: false, cover: null }); return; }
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
          if (band === "normal" && this.range.folded && d != null) band = rangeBand(d, this.range);
        }
      } catch { /* presentation only */ }
      // "Fail" for a creature well inside the range means something solid is in the way.
      const reach = Math.max(this.range?.normal ?? 0, this.range?.long ?? 0), blocked = band === "fail" && d != null && d <= reach;
      this.hoverInfo = { d, band, blocked, cover: this.caster && tk !== this.caster ? coverOf(this.activity, this.caster, tk) : null };
      this.hoverCache.set(tk.id, this.hoverInfo);
    }
    const { d, band, blocked, cover } = this.hoverInfo;
    const parts = [];
    const side = setting("showSides") && tk !== this.caster ? sideOf(this.disposition, tk.document.disposition) : null;
    if (side && side !== "unknown") parts.push(t(`Reticle.Side.${side}`));
    if (this.canShowName(tk)) parts.push(tk.name);
    if (setting("showDistance") && d != null) parts.push(this.distText(d));
    if (!ok) parts.push(t("Reticle.Invalid"));
    else {
      if (band === "dis") parts.push(t("Reticle.Long"));
      else if (band === "fail" && !blocked) parts.push(t("Reticle.OutOfRange"));
      if (cover) parts.push(t(`Reticle.Cover.${cover.level}`, { bonus: cover.bonus }));
      else if (blocked) parts.push(t("Reticle.Blocked"));
    }
    this.reticle.set({ token: tk, deny: !ok, band, text: parts.join(" · "), cover: ok ? cover : null });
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
    // Foundry's own hover knows the art of a token drawn taller than its cell; the cell alone would give whoever stands behind.
    const tk = (this.hovered && (this.hovered.hover || this.hovered.bounds?.contains?.(p.x, p.y)) ? this.hovered : null) ?? this.tokenAt(p);
    if (!tk) return;                                   // empty canvas: keep normal panning
    ev.stopImmediatePropagation(); ev.preventDefault();
    releaseTypingFocus();                              // the swallowed click no longer moves focus itself
    this.swallowUp = true;
    if (!this.eligible(tk)) { ui.notifications?.warn(t("Notify.Invalid")); return; }
    // The second half of a double-click, while the pick is about to confirm itself, is not "take it back".
    if (this.autoTimer && game.user.targets.has(tk)) return;
    // One target: clicking the enemy you hit last time means "this one again", not "take it back". The same
    // when something else (an area placed meanwhile) has targeted several: the click says which one.
    const again = this.max === 1 && (this.leftover.has(tk.id) || this.targets.length > 1);
    this.toggle(tk, again || !game.user.targets.has(tk));
  }

  onPointerUp(ev) {
    if (!this.swallowUp) return;
    this.swallowUp = false;
    ev.stopImmediatePropagation(); ev.preventDefault();
  }

  onKey(ev) {
    if (isTypingElement(document.activeElement) || (ev.key !== "Enter" && ev.key !== "Escape")) return;
    if (foreignAimActive()) return;                    // Esc / Enter belong to the area being placed
    ev.preventDefault(); ev.stopImmediatePropagation();
    if (ev.repeat) return;                             // a key still held from before the card came up
    if (ev.key === "Enter") this.confirm(); else this.cancel();
  }

  // ---------- targets ----------

  toggle(tk, on) {
    const max = this.max;
    if (on) {
      this.leftover.clear();
      if (max === 1) tk.setTarget(true, { releaseOthers: true });
      else if (this.targets.length >= max) { ui.notifications?.warn(t("Notify.Max", { max })); return; }
      else tk.setTarget(true, { releaseOthers: false });
      // Range is midi's call (its own range-check setting): the card never holds a click back.
      if (max === 1 && setting("autoConfirmSingle")) {
        clearTimeout(this.autoTimer);
        this.autoTimer = setTimeout(() => { this.autoTimer = 0; if (this.targets.length) this.confirm(); }, 180);   // let the lock-on flash first
      }
    } else {
      this.leftover.delete(tk.id);
      clearTimeout(this.autoTimer); this.autoTimer = 0;   // taken back before it confirmed itself
      tk.setTarget(false, { releaseOthers: false });
    }
  }

  syncTargets() {
    const chosen = this.targets;
    this.card?.update(chosen);
    this.reticle?.set({ chosen });
    this.#emit("lateTargeting.targets", { targets: chosen });
  }

  // ---------- floor ----------

  drawFloor() {
    if (!canvas?.ready) return;
    if (!this.floor || this.floor.destroyed) this.floor = underTokens("late-targeting-floor", 2);
    const hl = this.floor;
    if (!hl) return;
    hl.elevation = groundElevation((canvas.tokens?.placeables ?? []).filter(t => t.visible));
    if (this.floorLines && !this.floorLines.destroyed) this.floorLines.clear();
    if (setting("showFloor") && this.range && this.caster && colourless()) this.drawFloorLines();
    if (!setting("showFloor") || !this.range || !this.caster) { this.floorKey = null; hl.clear(); return; }
    const grid = canvas.grid, { normal, long } = this.range;
    if (!grid.isHexagonal) hl.clear();
    const outline = setting("floorStyle") === "outline";
    if (grid.isHexagonal) return this.drawHexFloor(hl, normal, long, outline);
    if (!outline && grid.isSquare) return paintRuns(hl, this.floorRuns(normal, long), grid.size);
    const bands = [];
    if (long > normal) bands.push(["long", this.floorPolygon(long)]);
    if (normal > 0) bands.push(["normal", this.floorPolygon(normal)]);
    for (const [band, shape] of bands) if (shape) paintArea(hl, shape, band);
    if (outline) for (const [band, shape] of bands) if (shape) paintEdge(hl, shape, band, grid.size);
  }

  /** Seen through darkvision the floor turns grey: the edges of both ranges are drawn once more, in colour. */
  drawFloorLines() {
    if (!this.floorLines || this.floorLines.destroyed) this.floorLines = colourLines("late-targeting-floor-lines");
    const g = this.floorLines, grid = canvas.grid, { normal, long } = this.range;
    if (!g) return;
    if (grid.isHexagonal) {
      const cells = hexRange(this.hexesUnder(this.caster), rangeToCells(normal, grid.distance), long > normal ? rangeToCells(long, grid.distance) : 0, o => grid.offsetToCube(o), this.sceneCells());
      for (const c of cells) c.points = grid.getVertices(c);
      for (const band of ["long", "normal"]) if (cells.some(c => c.band === band)) for (const points of hexLoops(cells.filter(c => band === "long" || c.band !== "long").map(c => c.points))) paintEdge(g, { points }, band, grid.size);
      return;
    }
    for (const [band, r] of [["long", long > normal ? long : 0], ["normal", normal]]) { const shape = r > 0 ? this.floorPolygon(r) : null; if (shape) paintEdge(g, shape, band, grid.size); }
  }

  /** Square grids: the cells in range, inside the scene, as pixel rows. */
  floorRuns(normal, long) {
    const grid = canvas.grid, s = grid.size, clip = this.sceneCells();
    const far = long > normal ? rangeToCells(long, grid.distance) : 0;
    // Cells painted by side are left out, so the range colour never mixes into them.
    const holes = new Set();
    for (const { token: { document: d } } of this.sided ?? []) {
      const { i, j } = grid.getOffset({ x: d.x + 1, y: d.y + 1 });
      for (let r = 0; r < Math.round(d.height); r++) for (let c = 0; c < Math.round(d.width); c++) holes.add(`${i + r},${j + c}`);
    }
    return cutRuns(rangeRuns(this.tokenBox(), rangeToCells(normal, grid.distance), far, grid.diagonals ?? DIAGONALS.EQUIDISTANT, clip), holes)
      .map(({ row, c0, c1, band }) => ({ ...grid.getTopLeftPoint({ i: row, j: c0 }), w: (c1 - c0 + 1) * s, band }));
  }

  tokenBox() {
    const doc = this.caster.document, grid = canvas.grid;
    const { i, j } = grid.getOffset({ x: doc.x + 1, y: doc.y + 1 });
    const w = Math.max(1, Math.round(doc.width)), h = Math.max(1, Math.round(doc.height));
    return { c0: j, r0: i, c1: j + w - 1, r1: i + h - 1 };
  }

  /** The scene's own cells, as inclusive rows and columns. */
  sceneCells() {
    const grid = canvas.grid, r = canvas.dimensions?.sceneRect;
    if (!r) return null;
    const a = grid.getOffset({ x: r.x + 1, y: r.y + 1 }), b = grid.getOffset({ x: r.x + r.width - 1, y: r.y + r.height - 1 });
    return { c0: a.j, r0: a.i, c1: b.j, r1: b.i };
  }

  /** The hexes a token stands on. */
  hexesUnder(token) {
    const cells = token.document.getOccupiedGridSpaceOffsets?.() ?? [];
    return cells.length ? cells : [canvas.grid.getOffset(token.center)];
  }

  /** Hexes are counted, not measured: the range is every hex few enough steps away, never a circle. */
  drawHexFloor(g, normal, long, outline) {
    const grid = canvas.grid, own = this.hexesUnder(this.caster), id = o => `${o.i},${o.j}`;
    // A side colour replaces the range colour only where it covers whole hexes: not under a token placed off the grid.
    const onGrid = ({ document: d }) => { const p = d.getSnappedPosition?.() ?? d; return Math.abs(p.x - d.x) < 2 && Math.abs(p.y - d.y) < 2; };
    const holes = new Set(outline ? [] : (this.sided ?? []).filter(m => onGrid(m.token)).flatMap(m => this.hexesUnder(m.token).map(id)));
    const key = JSON.stringify([normal, long, outline, own.map(id), [...holes]]);
    if (key === this.floorKey && g === this.floorOf) return;      // a token gliding across a hex changes nothing
    this.floorKey = key; this.floorOf = g;
    g.clear();
    const far = long > normal ? rangeToCells(long, grid.distance) : 0;
    const cells = hexRange(own, rangeToCells(normal, grid.distance), far, o => grid.offsetToCube(o), this.sceneCells());
    for (const c of cells) c.points = grid.getVertices(c);
    paintHexes(g, cells.filter(c => c.band !== "own" && !holes.has(id(c))), grid, outline);
    if (!outline) return;
    for (const band of ["long", "normal"]) {
      if (!cells.some(c => c.band === band)) continue;
      for (const points of hexLoops(cells.filter(c => band === "long" || c.band !== "long").map(c => c.points))) paintEdge(g, { points }, band, grid.size);
    }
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
    // Gridless: a circle from the token edge.
    const c = this.caster.center, half = Math.max(this.caster.w, this.caster.h) / 2;
    return { circle: { x: c.x, y: c.y, r: half + (range / grid.distance) * grid.size } };
  }

  distanceToPoint(p, cell) {
    if (!this.caster) return null;
    const grid = canvas.grid;
    if (cell && grid.isHexagonal) return hexesAway(this.hexesUnder(this.caster).map(o => grid.offsetToCube(o)), grid.offsetToCube(cell)) * grid.distance;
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
    clearTimeout(this.autoTimer); this.autoTimer = 0;
    // Something else may have added targets meanwhile. midi checks its own limit; the one-attack-one-target cap is ours.
    if (this.targets.length > this.max) { ui.notifications?.warn(t("Notify.Max", { max: this.max })); return; }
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

  /** Cancel at once, without midi's closing animation. Resolves when midi's window is gone. */
  async dismiss() {
    if (this.ended) return;
    clearTimeout(this.autoTimer);
    try { await this.app.close?.({ animate: false }); }   // midi's close() also answers "cancelled"
    catch (err) { console.warn("late-targeting | could not close the earlier targeting window", err); }
    this.end();
  }

  end(confirmed = false) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.autoTimer);
    if (this.aimRaf) cancelAnimationFrame(this.aimRaf);
    for (const [target, type, fn, opts] of this.listeners) target.removeEventListener(type, fn, opts);
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.reticle?.destroy();
    this.clearSides();
    this.clearFloor();
    this.card?.close();
    this.#emit("lateTargeting.end", { confirmed, targets: this.targets });
  }

  #on(target, type, fn, opts) { target.addEventListener(type, fn, opts); this.listeners.push([target, type, fn, opts]); }
  #hook(name, fn) { this.hooks.push([name, Hooks.on(name, fn)]); }
}
