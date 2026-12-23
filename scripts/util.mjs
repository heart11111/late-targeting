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

/** Take focus off a button or link, so Enter / Space do not press it again behind the card. */
export function releaseButtonFocus(doc = globalThis.document) {
  const el = doc?.activeElement;
  if (!el || el === doc.body || isTypingElement(el)) return false;
  el.blur?.();
  return true;
}

// Foundry builds and cleans a whole Setting document on every read; some of ours are read per token
// redraw and per pointer move, so remember them until one of them changes (see registerSettings).
let known = null;
export function rememberSettings() { known = new Map(); }

export function setting(key) {
  if (known?.has(key)) return known.get(key);
  let value;
  try { value = game.settings.get(MODULE_ID, key); } catch { return undefined; }
  known?.set(key, value);
  return value;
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

/** True while something else is aiming: an area is being placed (v13 template, v14 region), or any module has put the
 *  `late-targeting-yield` class on <body> while its own crosshair runs. */
export function foreignAimActive() {
  if (document.body.classList.contains("late-targeting-yield")) return true;
  if ((canvas.templates?.preview?.children?.length ?? 0) > 0) return true;
  if ((canvas.regions?.preview?.children?.length ?? 0) > 0) return true;
  return false;
}
