// Areas that let the caster choose ("each creature of your choice"): midi targets everyone inside and asks.
// Nobody means to blast themselves or their friends, or to heal the enemy, so those start out left out.
// The player can still click any token to add it, and midi rolls for whoever is targeted when they confirm.
import { harms } from "./initiation.mjs";

/** An area whose rules let the user pick who inside is affected. */
export const choosesInside = activity => !!activity?.target?.affects?.choice && !!activity?.target?.template?.type;

/**
 * Which of the targeted tokens to leave out at first.
 * @param {object} activity
 * @param {Array<{token: object, side: string, self: boolean}>} targets  side: see sides.mjs sideOf
 * @returns {object[]} tokens to untarget
 */
export function leftOut(activity, targets) {
  if (!choosesInside(activity)) return [];
  if (activity.type === "heal") return some(targets, x => x.side === "enemy" && !x.self);
  if (!harms(activity)) return [];
  const self = targets.filter(x => x.self), friends = targets.filter(x => x.side === "ally" && !x.self);
  // Only friends inside (a sparring match, a charmed ally): they are who this is for.
  const others = targets.length - self.length - friends.length;
  return (others > 0 ? [...self, ...friends] : self).map(x => x.token);
}

/** Everyone the test finds, unless that would leave nobody. */
function some(targets, test) {
  const out = targets.filter(test);
  return out.length < targets.length ? out.map(x => x.token) : [];
}
