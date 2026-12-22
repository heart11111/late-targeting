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
  - the range drawn on the floor (normal range cyan, long range amber), following the scene's diagonal rule: on a square grid, a rounded box on every cell in range (client setting *Range floor style*: boxes / outline; very large ranges, hex and gridless scenes use the outline);
  - a reticle at the cursor with the distance, and the name, distance and range state of the hovered token (long range: disadvantage / out of range / not a valid target).
  - an aim beam from the caster that stays on the cursor: a plain straight line that swells and brightens toward the cursor, with a soft glow in the range colour, and faint lines to targets already chosen (client setting *Show aim line*). It is local drawing only and ends with the targeting, before any roll or animation starts.
- **Click to target.** Click a token to target it and click again to remove it. Multi-target abilities keep adding targets up to their limit. Enter confirms, Esc cancels.
  A single-target ability, and any attack with no target count, rolls as soon as you click.
- **Range self uses no card.** A use whose range is *self* (most 2024 potions: drink it yourself) skips the card and targets the user's own token, so a target left over from an earlier attack never gets it. Touch range still asks, since you may hand a potion to someone. Smites are the exception: a range *self* use that attacks, forces a save or deals damage asks for the creature you hit, never yourself.
- **Areas stay as they are.** An ability that places a template (sphere, cone, line, ...) is left to midi: placing the template after use already picks the targets. If midi's own Target Confirmation setting asks to review an area, the card shows that review.
  Range is only shown, never enforced: an out-of-range click goes to midi like any other, and midi's own range setting decides.
- **A clearer target marker.** Every token you target gets a glowing crosshair reticle on the ground under it (drawn under the token art, over the map). It closes in for a moment when you target, then holds still. It replaces Foundry's small corner arrows on your screen. This works for every way of targeting (the T key, a double right-click, macros, this module's card), not only Late Targeting. Other players' target pips are left as they are.
  Client settings: *Target marker* (lock-on / still / off for Foundry's arrows) and *Target marker colour*. With the system's reduced-motion setting on, the marker stays still.

## Design rules
- midi keeps all the logic: valid targets, the maximum count, range and cover checks, and what Roll does. The card presses midi's own Roll and Cancel buttons.
- All drawing is local. There are no sockets, no broadcast animations and no document writes. The only network traffic is choosing a target, which is Foundry's normal target sync.
- It stays light. The floor is drawn once per targeting: boxes only inside the scene and capped in number, or one or two outline polygons. The reticle redraws only when something changes (about 0.04 ms per draw). The card animates only opacity and transform. The target marker is drawn once per token and only redrawn during the short lock-on; its line widths follow the grid, so zooming costs nothing. It is code-drawn: no image or video files.
- It doesn't depend on any one automation module. The rule is about who started a use, not which module:
  - a person's use carries the input event that started it (`activity.use({ event })`); only that use gets `workflowOptions.targetConfirmation: "always"`;
  - a use that code starts (extra attacks, reactions, follow-ups and automation macros) names its targets, sets its own `targetConfirmation`, has no event, or re-sends an event another use already claimed. It goes to midi untouched, as if this module were not installed;
  - whenever midi does show its Target Confirmation window, for whatever reason, the card replaces it.
  While a template preview is up, or while another module has the `late-targeting-yield` class on `<body>` for its own crosshair, the module stands down.

## Hooks for other modules
Late Targeting itself sends nothing over the network. It fires local hooks on the aiming user's client, so another module can add its own effects or restyle the aim. If Late Targeting is off, these hooks never fire and that module's settings are simply unused.

Every hook gets `(info, data)`. `info` is the same frozen object for the whole aim: `{ id, user, actor, item, activity, caster, hasTemplate }`.

| Hook | `data` |
|---|---|
| `lateTargeting.start` | `{ max, range, targets, style }`. Fill `style.reticle` / `style.line` (see below) synchronously; they apply right away. |
| `lateTargeting.aim` | `{ point, token, band }`. Sent at most once per frame, and only when something changed. `band` is `normal` / `dis` / `fail`. |
| `lateTargeting.targets` | `{ targets }`, the chosen tokens. |
| `lateTargeting.end` | `{ confirmed, targets }` |

### Style
Anything you leave out keeps the default. Colours are `"#rrggbb"`; when a colour is left out, the range colour is used (cyan, amber or red).

- `reticle` (the cursor mark):
  - `shape`: `ring` / `cross` / `diamond` / `dot` / `none`
  - `color`
  - `size`: px, default 16
  - `img`: an image or webm path drawn instead of the shape
  - `spin`: degrees per second; this is the only option that redraws every frame
- `line` (the caster→target line):
  - `shape`: `beam` (default, plain line on the cursor) / `arc` / `straight` / `none`
  - `color`
  - `width`: px, default 2.2
  - `dash`, `glow`, `arrow`: booleans (`arrow` is for `arc` / `straight`)
  - `curve`: 0–0.5, default 0.16 (`arc` only)

A module can, for example, read a style from a flag on the item or activity being used and copy it into `data.style` in its `lateTargeting.start` listener.

## License
[MIT](LICENSE)
