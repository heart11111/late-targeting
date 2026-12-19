// Target marker geometry and timing. Pure functions (no Foundry globals) so they can be unit-tested.
// Every size is in token-radius units or seconds; the drawing code scales them to the canvas.

/** How long the lock-on takes when a token becomes a target, in seconds. */
export const INTRO = 0.32;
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
