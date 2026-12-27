# Late Targeting

Use the ability first, then choose targets.

![Late Targeting in play](docs/demo.gif)

*Hand Crossbow: use it, aim, click a creature to lock on and roll. Magic Missile: click to pick, click again to drop, then Confirm.*

Requires: Foundry 13–14, the dnd5e system (5–6) and midi-qol (13–14).

## Install
In Foundry: **Add-on Modules → Install Module**, paste this manifest URL and install:

```
https://github.com/heart11111/late-targeting/releases/latest/download/module.json
```

## Tested with
Late Targeting needs only dnd5e and midi-qol. These are the versions it was checked on, including next to Cauldron of Plentiful Resources (CPR) and Coven's Automation Toolkit (CAT).

| | Foundry 14 | Foundry 13 |
|---|---|---|
| Foundry | 14.371 | 13.351 |
| dnd5e system | 6.1.1 | 5.3.3 |
| midi-qol | 14.7.0 | 13.0.74 |
| Dynamic Active Effects (DAE) | 14.6.10 | 13.0.34 |
| libWrapper | 1.13.5.1 | 1.13.5.1 |
| socketlib | 1.1.4 | 1.1.4 |
| Cauldron of Plentiful Resources (CPR) | 2.1.8 | 1.5.55 |
| Coven's Automation Toolkit (CAT) | 0.1.10 | — (CPR 1.x doesn't use it) |
| Times Up | 13.1.9 | 13.1.9 |

midi-qol needs DAE, libWrapper and socketlib. CPR 2 needs CAT; CPR 1 needs Times Up.

## What it does
- **Late targeting for the uses a person starts.** midi-qol renamed its old "Late Targeting" to *Target Confirmation* in 11.2.2.
  When a player uses an activity from the character sheet, an action bar or a hotbar macro, this module asks midi to confirm targets for that one use (world setting *Force late targeting*: always / only when nothing is targeted / off).
  midi's own Target Confirmation setting is left alone. Version 0.2.5 and older wrote it to "always" on every client; 0.3.0 hands that value back once per client, and only if it is still exactly what the old version wrote.
- **Card-style targeting.** midi's confirmation window is hidden and replaced with:
  - a card above the hotbar showing the item art, its name, its range, the chosen targets and a count (e.g. 2 / 3);
  - the range drawn on the floor, over the map and under every token (normal range blue, long range amber), following the scene's diagonal rule: a softly filled plate on every square or hex in range (a circle only without a grid), inside the scene (client setting *Range floor style*: cells / outline, a light wash with one line around the range);
  - a reticle at the cursor with the distance, and the name, distance and range state of the hovered token (long range: disadvantage / out of range / blocked / not a valid target).
  - friend or foe: the cell under every token you can see is painted by how it stands to the caster (enemy red, ally green, neutral yellow), on the ground and under the token art, with a clear rim that lifts out tokens lost in the map; the hovered token's side is named too (client setting *Paint enemies and allies*). Hidden and out-of-sight tokens are never painted;
  - the target's cover, when midi's *Calculate Cover* rule is on: a small shield that fills with the cover, and the bonus next to the distance (half +2 / three-quarters +5 / total). It is midi's own number, shown only for uses it counts for (attack rolls and Dexterity saves; total cover always). With the rule off, nothing is shown or measured;
  - an aim line from the caster that stays on the cursor: a slim, straight blade that starts as a hair and widens into an arrowhead, in the range colour with a dark edge so it reads on any map, and faint lines to targets already chosen (client setting *Show aim line*). It is local drawing only and ends with the targeting, before any roll or animation starts.
- **Click to target.** Click a token to target it and click again to remove it. Multi-target abilities keep adding targets up to their limit. Enter confirms, Esc cancels.
  A single-target ability, and any attack with no target count, rolls as soon as you click. A target left over from your last attack never needs clicking twice: click the same creature to attack it again, or another one to switch.
- **One use at a time.** Using something else, whether an attack, an area or a potion, cancels the card still waiting.
- **Range self uses no card.** A use whose range is *self* (most 2024 potions: drink it yourself) skips the card and targets the user's own token, so a target left over from an earlier attack never gets it. When the use is over (or right before your next one, if it was refused or cancelled), whoever you had targeted before is targeted again. Touch range still asks, since you may hand a potion to someone. Two kinds of range *self* still ask: a use that attacks, forces a save or deals damage (smites) asks for the creature you hit, and a feature or kit that names a creature (laying on hands, stabilizing, a rider on your hit) asks who it is for, since *self* is often only the default range there.
- **Areas stay as they are.** An ability that places a template (sphere, cone, line, ...) is left to midi: placing the template after use already picks the targets. If midi's own Target Confirmation setting asks to review an area, the card shows that review.
- **Areas that let you choose come ready to use.** For *each creature of your choice* midi targets everyone inside the area and asks. The card leaves you and your allies out of anything harmful, and enemies out of healing, so one press of **Use now** (or Enter) is enough. Click a token to put it back in or take it out. If only allies are inside, they stay targeted. If the area also has a target limit, it cannot be confirmed with more than that many targeted.
  Range is only shown, never enforced: an out-of-range click goes to midi like any other, and midi's own range setting decides.
- **A clearer target marker.** Every token you target gets a glowing crosshair reticle on the ground under it (drawn under the token art, over the map). It closes in for a moment when you target, then holds still. It replaces Foundry's small corner arrows on your screen. This works for every way of targeting (the T key, a double right-click, macros, this module's card), not only Late Targeting. Other players' target pips are left as they are.
  Client settings: *Target marker* (lock-on / still / off for Foundry's arrows) and *Target marker colour*. With the system's reduced-motion setting on, the marker stays still.

## Design rules
- midi keeps all the logic: valid targets, the maximum count, range and cover checks, and what Roll does. The card presses midi's own Roll and Cancel buttons.
- All drawing is local. There are no sockets, no broadcast animations and no document writes. The only network traffic is choosing a target, which is Foundry's normal target sync.
- It stays light. The floor is drawn once per targeting, one rectangle per row of cells and only inside the scene, so a very long range costs little more than a short one. The reticle redraws only when something changes (about 0.04 ms per draw). The card animates only opacity and transform. The target marker is drawn once per token and only redrawn during the short lock-on; its line widths follow the grid, so zooming costs nothing. It is code-drawn: no image or video files.
- It doesn't depend on any one automation module. The rule is about who started a use, not which module:
  - a person's use carries the input event that started it (`activity.use({ event })`); only that use gets `workflowOptions.targetConfirmation: "always"`;
  - a use that code starts (extra attacks, reactions, follow-ups and automation macros) names its targets, sets its own `targetConfirmation`, has no event, or re-sends an event another use already claimed. It goes to midi untouched, as if this module were not installed;
  - whenever midi does show its Target Confirmation window, for whatever reason, the card replaces it.
  While an area is being placed (a template, or a region on v14), or while another module has the `late-targeting-yield` class on `<body>` for its own crosshair, the module stands down.

## Hooks for other modules
Late Targeting itself sends nothing over the network. It fires local hooks on the aiming user's client, so another module can add its own effects or restyle the aim. If Late Targeting is off, these hooks never fire and that module's settings are simply unused.

Every hook gets `(info, data)`. `info` is the same frozen object for the whole aim: `{ id, user, actor, item, activity, caster, hasTemplate }`.

| Hook | `data` |
|---|---|
| `lateTargeting.start` | `{ max, range, targets, style, view }`. Fill `style.reticle` / `style.line` or set `view` (see below) synchronously; they apply right away. |
| `lateTargeting.aim` | `{ point, token, band }`. Sent at most once per frame, and only when something changed. `band` is `normal` / `dis` / `fail`. |
| `lateTargeting.targets` | `{ targets }`, the chosen tokens. |
| `lateTargeting.end` | `{ confirmed, targets }` |

### Tilted views
A module that shows the canvas from another angle can say where the aiming marks go. Set `data.view` in a `lateTargeting.start` listener; every part is optional.

| Key | What it does |
|---|---|
| `attach(root)` | Called once with the PIXI container of the marks. It may change the container's transform. |
| `point(point, token)` | Where a canvas point, or the centre of `token`, is drawn. |
| `frame(token)` | The `{ x, y, width, height }` the brackets go around. |

`point` and `frame` answer in the container's own coordinates. When they return nothing, the usual place is used. Only the drawing changes: ranges, cover and the chosen targets are still measured on the scene.

### Style
Anything you leave out keeps the default. Colours are `"#rrggbb"`; when a colour is left out, the range colour is used (cyan, amber or red).

- `reticle` (the cursor mark):
  - `shape`: `ring` / `cross` / `diamond` / `dot` / `none`
  - `color`
  - `size`: px, default 16
  - `img`: an image or webm path drawn instead of the shape
  - `spin`: degrees per second; this is the only option that redraws every frame
- `line` (the caster→target line):
  - `shape`: `beam` (default, the tapered arrow on the cursor) / `arc` / `straight` / `none`
  - `color`
  - `width`: px, default 2.2
  - `dash`, `glow`, `arrow`: booleans
  - `curve`: 0–0.5, default 0.16 (`arc` only)

A module can, for example, read a style from a flag on the item or activity being used and copy it into `data.style` in its `lateTargeting.start` listener.

## License
[MIT](LICENSE)
