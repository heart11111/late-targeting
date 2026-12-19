export const MODULE_ID = "late-targeting";

/** Localize `LATETARGETING.<key>`, with {placeholders}. */
export function t(key, data) {
  const full = `LATETARGETING.${key}`;
  return data ? game.i18n.format(full, data) : game.i18n.localize(full);
}

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** True for a text field or other element that takes typed keys. */
export function isTypingElement(el) {
  return !!el && (TYPING_TAGS.has(el.tagName) || el.isContentEditable === true);
}

/**
 * Take focus off a text field (the chat box, say). A map click that the session swallows
 * (preventDefault on pointerdown) also stops the browser from moving focus off that field,
 * and Enter / Esc would then go to it instead of the card. Returns true when it blurred one.
 */
export function releaseTypingFocus(doc = globalThis.document) {
  const el = doc?.activeElement;
  if (!isTypingElement(el)) return false;
  el.blur?.();
  return true;
}

export function setting(key) {
  try { return game.settings.get(MODULE_ID, key); } catch { return undefined; }
}

/** The token that is using the activity: a controlled one first, else any active one on this scene. */
export function casterToken(actor) {
  if (!actor || !globalThis.canvas?.ready) return null;
  const controlled = canvas.tokens.controlled.find(tk => tk.actor === actor);
  if (controlled) return controlled;
  const viaMidi = globalThis.MidiQOL?.tokenForActor?.(actor);
  const placeable = viaMidi?.object ?? viaMidi;
  if (placeable?.document && placeable.scene?.id === canvas.scene?.id) return placeable;
  return actor.getActiveTokens?.(true)?.[0] ?? null;
}

/** True while something else is aiming: a template preview is up, or any module has put the
 *  `late-targeting-yield` class on <body> while its own crosshair runs. */
export function foreignAimActive() {
  if (document.body.classList.contains("late-targeting-yield")) return true;
  if ((canvas.templates?.preview?.children?.length ?? 0) > 0) return true;
  return false;
}
