// Cover of an aimed-at creature, for display only. midi-qol does the measuring and applies the bonus;
// nothing here runs unless its "Calculate Cover" rule is on, and then once per hovered token.

const rule = () => { try { return globalThis.MidiQOL?.configSettings?.()?.optionalRules?.coverCalculation; } catch { return null; } };

/** Is midi's "Calculate Cover" rule set to anything but none? */
export function coverOn() { const r = rule(); return !!r && r !== "none"; }

const flagOn = v => !!v && v !== "0" && v !== "false";

/** Half and three-quarters cover only matter against attack rolls and Dexterity saves. */
function bonusCounts(activity) {
  if (activity?.type === "attack" || activity?.attack) return true;
  const ability = activity?.save?.ability;
  return ability === "dex" || !!ability?.has?.("dex") || (Array.isArray(ability) && ability.includes("dex"));
}

/** `{ level: "half" | "threeQuarters" | "total", bonus }`, or null when there is none worth showing. */
export function coverOf(activity, caster, target) {
  if (!coverOn() || !caster || !target) return null;
  const actor = target.actor;
  let bonus = actor?.statuses?.has?.("coverTotal") ? Infinity : Number(actor?.system?.attributes?.ac?.cover) || 0;
  try { bonus = Math.max(bonus, Number(globalThis.MidiQOL.computeCoverBonus?.(caster, target, activity)) || 0); }
  catch { /* a cover calculator that fails must not stop the aim */ }
  // The same exceptions midi makes when it adds the bonus.
  if (activity?.midiProperties?.ignoreFullCover) bonus = activity.item?.type === "spell" ? 0 : Math.min(bonus, 5);
  const flags = activity?.actor?.flags, type = activity?.actionType;
  const ignores = (type === "rwak" && (flagOn(flags?.["midi-qol"]?.sharpShooter) || flagOn(flags?.dnd5e?.sharpShooter)))
    || (type === "rsak" && flagOn(flags?.dnd5e?.spellSniper));
  if (bonus === Infinity) return { level: "total", bonus };
  if (!(bonus > 0) || ignores || !bonusCounts(activity)) return null;
  const threeQuarters = globalThis.CONFIG?.DND5E?.statusEffects?.coverThreeQuarters?.coverBonus ?? 5;
  return { level: bonus >= threeQuarters ? "threeQuarters" : "half", bonus };
}
