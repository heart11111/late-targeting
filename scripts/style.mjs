// Per-use look of the cursor reticle (조준선) and the caster→target line (조준 라인).
// Other modules fill `data.style` in their lateTargeting.start listener (from their own item flags);
// anything left out keeps the default. No Foundry APIs here, so tests can import it.

export const DEFAULT_STYLE = Object.freeze({
  reticle: Object.freeze({ shape: "ring", color: null, size: 16, img: null, spin: 0 }),
  line: Object.freeze({ shape: "beam", color: null, width: 2.2, dash: false, glow: true, arrow: true, curve: 0.16 }),
});

const RETICLE_SHAPES = new Set(["ring", "cross", "diamond", "dot", "none"]);
const LINE_SHAPES = new Set(["beam", "arc", "straight", "none"]);

const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const bool = (v, d) => (typeof v === "boolean" ? v : d);
const path = v => (typeof v === "string" && v.trim() ? v.trim() : null);

/** "#ff8800", "ff8800", "#f80" or a number → 0xRRGGBB; anything else → null (use the range colour). */
export function parseColor(v) {
  if (Number.isInteger(v) && v >= 0 && v <= 0xffffff) return v;
  if (typeof v !== "string") return null;
  let h = v.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split("").map(c => c + c).join("");
  return /^[0-9a-f]{6}$/i.test(h) ? parseInt(h, 16) : null;
}

/** Merge a partial style over the defaults, clamping every value to something drawable. */
export function normalizeStyle(raw) {
  const r = raw?.reticle ?? {}, l = raw?.line ?? {}, R = DEFAULT_STYLE.reticle, L = DEFAULT_STYLE.line;
  return {
    reticle: {
      shape: RETICLE_SHAPES.has(r.shape) ? r.shape : R.shape,
      color: parseColor(r.color),
      size: clamp(r.size, 6, 64, R.size),
      img: path(r.img),
      spin: clamp(r.spin, -720, 720, R.spin),
    },
    line: {
      shape: LINE_SHAPES.has(l.shape) ? l.shape : L.shape,
      color: parseColor(l.color),
      width: clamp(l.width, 0.5, 12, L.width),
      dash: bool(l.dash, L.dash),
      glow: bool(l.glow, L.glow),
      arrow: bool(l.arrow, L.arrow),
      curve: clamp(l.curve, 0, 0.5, L.curve),
    },
  };
}
