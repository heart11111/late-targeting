// Graphics painted on the ground: over the map, under every token.

/** A graphics object in the primary canvas group. `depth` 1 lies just under the target marker, 2 under that. */
export function underTokens(name, depth) {
  const Primary = foundry.canvas?.primary?.PrimaryGraphics;
  if (!Primary || !canvas.primary) return null;
  const g = new Primary({ name });
  g.sortLayer = foundry.canvas.groups?.PrimaryCanvasGroup?.SORT_LAYERS?.TOKENS ?? 700;
  g.sort = -1e9 - depth;
  g.eventMode = "none";
  canvas.primary.addChild(g);
  return g;
}

/**
 * Low enough for every one of these tokens to stand on, but never below the ground of the level being viewed:
 * down there the map picture itself would hide it.
 */
export function groundElevation(tokens, ground = canvas.level?.elevation?.bottom) {
  const height = Math.max(Math.min(...tokens.map(t => t.document.elevation ?? 0)), ground ?? 0);
  return Number.isFinite(height) ? height : 0;
}

/** Darkvision takes the colour out of the map and everything painted on it, for the player looking through it. */
export function colourless() { return (canvas.visibility?.visionModeData?.source?.visionMode?.canvas?.uniforms?.saturation ?? 0) < 0; }

/** For that case only: a graphics object on the interface layer, which keeps its colours. Thin lines, nothing filled. */
export function colourLines(name) {
  const layer = canvas.interface?.grid;
  if (!layer) return null;
  const g = new PIXI.Graphics();
  g.name = name; g.eventMode = "none";
  layer.addChild(g);
  return g;
}
