// Late Targeting: use first, pick targets after.
// 1. Asks for targets on the uses a person starts (see initiation.mjs); code-started uses go to midi untouched.
// 2. Replaces midi's confirmation window with a card + range floor + cursor reticle.
// 3. Marks every token this user targets with an animated lock-on (marker.mjs), any time, not only here.
//    midi still decides everything (valid targets, max count, range, what Roll does).
// Everything drawn here is local to each screen: no sockets, no broadcast animations, no document writes.
import { MODULE_ID, casterToken, rememberSettings, setting, t } from "./util.mjs";
import { LateTargetingSession } from "./session.mjs";
import { choosesTargets, claim, personEvent, selfTargets, shouldAsk } from "./initiation.mjs";
import { keepTargets, restoreTargets } from "./kept.mjs";
import { onMarkerSettingChange, registerMarkerHooks, syncMarkers } from "./marker.mjs";

const sessions = new WeakMap();
let active = null;
/** Read-only handle for macros and tests: the targeting session on screen, if any. */
globalThis.LateTargeting = { get session() { return active; }, shouldAsk, choosesTargets };

/**
 * One card at a time: a new use cancels the one still waiting for targets. Two at once would share the
 * same clicks and keys, and the older one, hidden behind the new card, would be the one to roll.
 */
function dismissEarlier(app = null) {
  const s = active;
  if (!s || s.ended || s.app === app) return undefined;
  return s.dismiss();
}

Hooks.once("init", () => registerSettings());
registerMarkerHooks();

/** Exported so a test harness can load the module into an already-running client. */
export function registerSettings() {
  if (game.settings.settings.has(`${MODULE_ID}.forceMode`)) return;
  // Every change, here or from the GM, forgets the remembered values first.
  const register = (key, data) => game.settings.register(MODULE_ID, key, { ...data, onChange: v => { rememberSettings(); data.onChange?.(v); } });
  register("forceMode", {
    name: "LATETARGETING.Settings.ForceMode.Name", hint: "LATETARGETING.Settings.ForceMode.Hint",
    scope: "world", config: true, type: String, default: "always",
    choices: {
      always: "LATETARGETING.Settings.ForceMode.Always",
      noneTargeted: "LATETARGETING.Settings.ForceMode.NoneTargeted",
      off: "LATETARGETING.Settings.ForceMode.Off",
    },
  });
  register("takeover", {
    name: "LATETARGETING.Settings.Takeover.Name", hint: "LATETARGETING.Settings.Takeover.Hint",
    scope: "world", config: true, type: Boolean, default: true,
  });
  register("autoConfirmSingle", {
    name: "LATETARGETING.Settings.AutoConfirm.Name", hint: "LATETARGETING.Settings.AutoConfirm.Hint",
    scope: "world", config: true, type: Boolean, default: true,
  });
  register("attackSingleTarget", {
    name: "LATETARGETING.Settings.AttackSingle.Name", hint: "LATETARGETING.Settings.AttackSingle.Hint",
    scope: "world", config: true, type: Boolean, default: true,
  });
  register("showFloor", {
    name: "LATETARGETING.Settings.ShowFloor.Name", hint: "LATETARGETING.Settings.ShowFloor.Hint",
    scope: "client", config: true, type: Boolean, default: true,
  });
  register("floorStyle", {
    name: "LATETARGETING.Settings.FloorStyle.Name", hint: "LATETARGETING.Settings.FloorStyle.Hint",
    scope: "client", config: true, type: String, default: "tiles",
    choices: { tiles: "LATETARGETING.Settings.FloorStyle.Tiles", outline: "LATETARGETING.Settings.FloorStyle.Outline" },
  });
  register("showSides", {
    name: "LATETARGETING.Settings.ShowSides.Name", hint: "LATETARGETING.Settings.ShowSides.Hint",
    scope: "client", config: true, type: Boolean, default: true,
  });
  register("showDistance", {
    name: "LATETARGETING.Settings.ShowDistance.Name", hint: "LATETARGETING.Settings.ShowDistance.Hint",
    scope: "client", config: true, type: Boolean, default: true,
  });
  register("showAimLine", {
    name: "LATETARGETING.Settings.ShowAimLine.Name", hint: "LATETARGETING.Settings.ShowAimLine.Hint",
    scope: "client", config: true, type: Boolean, default: true,
  });
  register("targetMarker", {
    name: "LATETARGETING.Settings.TargetMarker.Name", hint: "LATETARGETING.Settings.TargetMarker.Hint",
    scope: "client", config: true, type: String, default: "animated",
    choices: {
      animated: "LATETARGETING.Settings.TargetMarker.Animated",
      still: "LATETARGETING.Settings.TargetMarker.Still",
      off: "LATETARGETING.Settings.TargetMarker.Off",
    },
    onChange: () => onMarkerSettingChange(),
  });
  register("targetMarkerColor", {
    name: "LATETARGETING.Settings.TargetMarkerColor.Name", hint: "LATETARGETING.Settings.TargetMarkerColor.Hint",
    scope: "client", config: true, type: String, default: "#3a8dff",
    onChange: () => onMarkerSettingChange(),
  });
  rememberSettings();
}

// Up to 0.2.5 this module wrote midi's (client-scope) Target Confirmation setting to "always" on every
// client, which also stopped every use that other modules start from code. Hand it back once per client,
// and only when it still holds exactly what we wrote; anything a person set there themselves stays.
const RELEASED = `${MODULE_ID}.midiSettingReleased`;
const MIDI_TRIGGERS = ["hasAttack", "hasCreatureTarget", "targetSelf", "allies", "mixedDisposition", "longRange", "inCover", "hasAoE", "hasRangedAoE"];
export async function releaseForcedMidiSetting() {
  try { if (globalThis.localStorage?.getItem(RELEASED)) return; } catch { return; }
  let current;
  try { current = game.settings.get("midi-qol", "TargetConfirmation"); } catch { return; }
  const ours = current && typeof current === "object" && current.enabled && current.noneTargeted && !MIDI_TRIGGERS.some(k => current[k]);
  if (ours) {
    try { await game.settings.set("midi-qol", "TargetConfirmation", { ...current, enabled: false, always: false, noneTargeted: false }); }
    catch (err) { console.warn(`${MODULE_ID} | could not hand back midi-qol Target Confirmation`, err); return; }
  }
  try { globalThis.localStorage?.setItem(RELEASED, "1"); } catch { /* private mode: try again next load */ }
}

Hooks.once("ready", () => {
  syncMarkers();
  if (!game.modules.get("midi-qol")?.active) {
    if (game.user.isGM) ui.notifications.warn(t("Notify.NoMidi"));
    return;
  }
  releaseForcedMidiSetting();
});

// A use on oneself is over, or broken off: whoever was targeted before comes back (see kept.mjs).
// A card on screen owns the targets by then.
for (const h of ["midi-qol.RollComplete", "midi-qol.preAbort"]) Hooks.on(h, workflow => { if (!active || active.ended) restoreTargets(workflow); });

// midi calls this for every use before it picks targets, with the usage config it reads them from.
Hooks.on("midi-qol.preTargeting", (data) => {
  const activity = data?.activity, usage = data?.config;
  if (!activity || !usage) return;
  const ev = usage.event;
  const mode = setting("forceMode");
  // Anything else the player presses drops the card still waiting, whether or not it needs a card itself
  // (areas, potions). Code that asks midi for its window by name takes turns too; other code leaves it.
  const next = personEvent(ev) || (usage.midiOptions?.workflowOptions?.targetConfirmation === "always" && choosesTargets(activity));
  const self = selfTargets({ activity, usage, mode });
  if (next && !self) restoreTargets();                 // before anything counts or shows the targets
  const ask = !self && shouldAsk({ activity, usage, mode, targetCount: game.user?.targets?.size ?? 0 });
  if (personEvent(ev) && choosesTargets(activity)) claim(ev);
  if (self) {
    const me = casterToken(activity.actor) ?? data.token?.object ?? data.token;
    if (me?.id) {
      usage.midiOptions ??= {}; usage.midiOptions.targetsToUse = new Set([me]);
      keepTargets(usage.workflow, me.id);
    }
    return dismissEarlier();
  }
  if (!ask) return next ? dismissEarlier() : undefined;
  usage.midiOptions ??= {};
  usage.midiOptions.workflowOptions ??= {};
  usage.midiOptions.workflowOptions.targetConfirmation = "always";
  // midi copied the options into the workflow before this hook; activities whose target count scales
  // with the slot confirm later, from that copy.
  if (usage.workflow?.workflowOptions) usage.workflow.workflowOptions.targetConfirmation = "always";
  // midi waits for this hook, so the earlier window is gone before the new one (same element id) opens.
  return dismissEarlier();
});

// midi's dialog class registers as "TargetConfirmationDialog", so ApplicationV2 fires these hooks.
Hooks.on("renderTargetConfirmationDialog", (app, element) => {
  if (!setting("takeover")) return;
  let session = sessions.get(app);
  if (session) { element?.classList?.add("lt-midi-hidden"); session.syncTargets(); return; }
  dismissEarlier(app);                                 // windows midi opens without asking us first
  try {
    session = new LateTargetingSession(app);
    session.start();
    sessions.set(app, session);
    active = session;
    element?.classList?.add("lt-midi-hidden");
  } catch (err) {
    // Never leave the player stuck: fall back to midi's own window.
    console.error(`${MODULE_ID} | targeting card failed, showing midi's dialog`, err);
    session?.end();
    element?.classList?.remove("lt-midi-hidden");
  }
});

Hooks.on("closeTargetConfirmationDialog", (app) => {
  const s = sessions.get(app);
  s?.end();
  if (active === s) active = null;
  sessions.delete(app);
});

// Scene change mid-targeting: midi's dialog and our card stay, the drawings move to the new scene.
Hooks.on("canvasTearDown", () => active?.suspend());
Hooks.on("canvasReady", () => active?.resume());
