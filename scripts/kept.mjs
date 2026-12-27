// A use on oneself (a potion you drink) leaves its user targeted, because midi and the chat card read the
// user's targets until it is over. This remembers who was targeted before and puts them back, so the next
// use never starts out aimed at its own user. One memory for the whole client: whichever self use came last.
let kept = null;                                       // { workflow, me, ids }

const targeted = () => [...(game.user?.targets ?? [])].map(tk => tk.id);
const onlyMe = ids => !!kept && ids.length === 1 && ids[0] === kept.me;

/** Before a use on oneself. Still on the last one's user? Then that was not the player's pick: keep what came before it. */
export function keepTargets(workflow, me) {
  const ids = targeted();
  kept = { workflow, me, ids: onlyMe(ids) ? kept.ids : ids };
}

/**
 * Put them back: when that use ends (pass its workflow), or, without one, before the player's next use, which also
 * covers a use that never finished (refused, or cancelled in a dialog). Targets changed meanwhile are the player's own.
 */
export function restoreTargets(workflow) {
  if (!kept || (workflow && workflow !== kept.workflow)) return;
  const { me, ids } = kept, mine = onlyMe(targeted());
  kept = null;
  if (!mine || !canvas?.ready || (ids.length === 1 && ids[0] === me)) return;
  canvas.tokens?.setTargets?.(ids.filter(id => canvas.tokens.get(id)));
}
