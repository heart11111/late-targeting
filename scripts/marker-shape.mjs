// Target marker geometry and timing. Pure functions (no Foundry globals) so they can be unit-tested.
// Every size is in token-radius units or seconds; the drawing code scales them to the canvas.

/** How long the lock-on takes when a token becomes a target, in seconds. */
export const INTRO = 0.32;
/** One breath of the chevrons, in seconds. */
export const PULSE = 1.6;
/** Ring turn speed, in degrees per second. */
export const SPIN = 38;

const clamp01 = v => Math.min(1, Math.max(0, v));
const easeOutBack = t => { const c = 1.6; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };

/**
 * The marker's state `age` seconds after the token became a target.
 * scale: the whole marker (snaps in from 1.7x, overshoots a little); alpha: fade-in;
 * burst: 0..1 progress of the ring that flashes outward (null once it has finished).
 */
export function lockOn(age) {
  const t = clamp01(age / INTRO);
  const scale = 1.7 - 0.7 * easeOutBack(t);
  const alpha = clamp01(age / (INTRO * 0.6));
  const b = age / (INTRO * 1.6);
  return { scale, alpha, burst: b < 1 ? b : null, done: t >= 1 && b >= 1 };
}

/** Chevron distance from the centre, in radii: breathes between `near` and `far`. */
export function chevronReach(time, near = 1.22, far = 1.36) {
  const k = 0.5 - 0.5 * Math.cos((time / PULSE) * Math.PI * 2);
  return near + (far - near) * k;
}

/** Ring rotation in radians at `time` seconds. */
export function ringAngle(time, spin = SPIN) {
  return ((time * spin) % 360) * Math.PI / 180;
}

/**
 * The dashes of a ring as [startAngle, endAngle] pairs: `count` dashes filling `fill` of the circle.
 */
export function dashes(count = 12, fill = 0.55, offset = 0) {
  const step = (Math.PI * 2) / count, len = step * fill, out = [];
  for (let i = 0; i < count; i++) out.push([offset + i * step, offset + i * step + len]);
  return out;
}

/**
 * One inward-pointing chevron at `angle` (radians), its tip `reach` radii from the centre.
 * Returns flat [x, y, ...] points around (0,0) in radius units: tip, right wing, notch, left wing.
 */
export function chevron(angle, reach, size = 0.2) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const at = (along, side) => [c * along - s * side, s * along + c * side];
  const tip = at(reach, 0), back = reach + size, notch = reach + size * 0.45;
  const r = at(back, size * 0.62), n = at(notch, 0), l = at(back, -size * 0.62);
  return [...tip, ...r, ...n, ...l];
}
