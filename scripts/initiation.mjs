// Which uses Late Targeting asks the player to confirm targets for.
//
// The rule is about who started the use, not about which module did what:
// - A person's use reaches the activity carrying the input event that started it: the character
//   sheet, action bars and hotbar macros pass `{ event }`.
// - Uses that code starts on the side (extra attacks, reactions, follow-ups, automation macros)
//   either name their targets, set their own targetConfirmation, carry no event, or
//   carry the event of the use they hang off, which that use has already claimed.
// Areas are left alone too: placing the template after use already is late targeting.
// Only the first kind gets a per-use `workflowOptions.targetConfirmation = "always"`. Every other use
// goes to midi exactly as if this module were not installed. midi's own Target Confirmation setting
// is never touched, so whatever a table set there keeps working on top.

const claimed = new WeakSet();

const has = v => (v instanceof Set || v instanceof Map) ? v.size > 0 : Array.isArray(v) ? v.length > 0 : !!v?.size;

/** midi's own test for "this activity has targets to choose" (requiresTargetConfirmation's early outs). */
export function choosesTargets(activity) {
  if (!activity) return false;
  if (["enchant", "summon"].includes(activity.type)) return false;
  const affects = activity.target?.affects?.type;
  if (affects === "self") return false;
  if (["", undefined, null].includes(affects) && ["", undefined, null, "self"].includes(activity.range?.units) && !activity.attack) return false;
  const confirm = activity.forcedTargetConfirmation ?? activity.midiProperties?.confirmTargets;
  if (confirm === "never") return false;
  if (activity.item?.type === "tool" && !affects) return false;
  return true;
}

/** Range "self" (most potions in the 2024 rules): the user is the one it is for, unless it harms or is meant for someone else. */
export function selfRange(activity) { return activity?.range?.units === "self" && !harms(activity) && !forSomeoneElse(activity); }

/**
 * "self" is also the system's default range, so features and kits written without one carry it although they
 * name another creature (laying on hands, stabilizing, a rider on the creature you hit). By what kind of item it is:
 * potions, food, worn or carried equipment and plain self spells stay on the user; features, other supplies,
 * weapon cantrips and spell parts that set their own range ask.
 */
export function forSomeoneElse(activity) {
  const { type, count } = activity?.target?.affects ?? {}, item = activity?.item, sys = item?.system;
  if (!["creature", "ally", "enemy", "willing"].includes(type)) return false;
  if (item?.type === "feat") return !!count || activity.type === "heal";
  if (item?.type === "consumable") return !["potion", "food"].includes(sys?.type?.value);
  if (item?.type === "spell") return !!count && (sys?.level === 0 || !!activity.range?.override);
  return false;
}

/** Attacks, saves and damage: range "self" there (smites) means the creature you just hit, so the player picks it. */
export function harms(activity) {
  if (activity?.type === "attack" || activity?.type === "save") return true;
  if (activity?.type !== "damage") return false;
  const types = (activity.damage?.parts ?? []).flatMap(p => [...(p.types ?? [])]);
  return !types.length || types.some(t => t !== "healing" && t !== "temphp");
}

/** An area the player places after use (sphere, cone, line...): that placement is the late targeting. */
export function placesTemplate(activity) {
  return !!activity?.target?.template?.type;
}

/** A real input event from this browser that no other use has started from yet. */
export function personEvent(ev) {
  return !!ev && typeof ev === "object" && ev.isTrusted === true && !claimed.has(ev);
}

/**
 * Should this use stop for the player to pick targets?
 * @param {object} p
 * @param {object} p.activity  the activity being used
 * @param {object} p.usage     dnd5e usage config as midi passes it to its preTargeting hook
 * @param {string} p.mode      world setting: "always" | "noneTargeted" | "off"
 * @param {number} p.targetCount how many tokens the user has targeted right now
 */
export function shouldAsk({ activity, usage, mode, targetCount = 0 }) {
  if (!mode || mode === "off") return false;
  const mo = usage?.midiOptions ?? {}, wo = mo.workflowOptions ?? {};
  if (wo.targetConfirmation) return false;                     // the caller decided for itself
  if (has(mo.targetUuids) || has(mo.targetsToUse)) return false; // the caller named the targets
  if (wo.forceCompletion || wo.attackPerTarget) return false;
  if (!personEvent(usage?.event)) return false;
  if (!choosesTargets(activity)) return false;
  if (placesTemplate(activity)) return false;                  // placing the area already picks the targets
  if (selfRange(activity)) return false;                       // used on yourself: see selfTargets
  if (mode === "noneTargeted" && targetCount > 0) return false;
  return true;
}

/** Mark the event as used up, so code that re-sends it with a follow-up use is not taken for the player. */
export function claim(ev) { if (ev && typeof ev === "object") claimed.add(ev); }

/**
 * A person's own use of a range-"self" activity that still names a creature target (a potion you drink):
 * no card, and the caster becomes the target, so a target left over from an earlier attack never gets it.
 * Returns true when the caller should hand the caster to midi as `midiOptions.targetsToUse`.
 */
export function selfTargets({ activity, usage, mode }) {
  if (!mode || mode === "off") return false;
  const mo = usage?.midiOptions ?? {}, wo = mo.workflowOptions ?? {};
  if (wo.targetConfirmation || has(mo.targetUuids) || has(mo.targetsToUse)) return false;
  if (!personEvent(usage?.event)) return false;
  return choosesTargets(activity) && !placesTemplate(activity) && selfRange(activity);
}
