// Friend or foe at a glance: while aiming, the cell under every token the user can see is painted by how it
// stands to the caster. All of it lies on the ground, under the token art. This screen only.

import { groundElevation, underTokens } from "./under.mjs";

const INK = 0x05080d;
export const SIDE = Object.freeze({ enemy: 0xff4848, ally: 0x3fd47c, neutral: 0xffd54a, unknown: 0xc9d2e3 });
const SECRET = -2;

/** How a token stands to the caster, from Foundry's dispositions (-1 hostile, 0 neutral, 1 friendly). */
export function sideOf(mine, theirs) {
  if (theirs === SECRET || mine === SECRET) return "unknown";
  if (mine === theirs) return "ally";
  return mine * theirs < 0 ? "enemy" : "neutral";
}

/** The tokens to paint: [{ token, side, x, y, w, h }]. Only what this user already sees; never the caster. */
export function sidedTokens(tokens, caster, mine) {
  const out = [];
  for (const token of tokens) {
    if (token === caster || !token.visible || !token.bounds || token.destroyed) continue;
    const b = token.bounds;
    out.push({ token, side: sideOf(mine, token.document.disposition), x: b.x, y: b.y, w: b.width, h: b.height });
  }
  return out;
}

/** The shape a token stands in: its cells on a grid, an ellipse without one. */
function outlineOf(m, grid, s) {
  if (grid.isSquare) return g => g.drawRoundedRect(m.x, m.y, m.w, m.h, s * 0.09);
  const points = grid.isHexagonal ? m.token.shape?.points : null;
  if (points) return g => g.drawPolygon(points.map((v, k) => v + (k % 2 ? m.y : m.x)));
  return g => g.drawEllipse(m.x + m.w / 2, m.y + m.h / 2, m.w / 2, m.h / 2);
}

export class SideMarks {
  constructor() {
    this.key = "";
    this.under = underTokens("late-targeting-sides", 1);
  }

  /** Redraw if anything changed. Returns whether it did. */
  draw(list) {
    const key = list.map(m => `${m.token.id}:${m.side}:${m.x | 0},${m.y | 0},${m.w | 0},${m.h | 0},${m.token.document.elevation}`).join("|");
    if (key === this.key) return false;
    this.key = key;
    const g = this.under;
    if (!g || g.destroyed) return true;
    const grid = canvas.grid, s = grid.size, line = Math.max(2, s / 26);
    g.clear();
    g.elevation = groundElevation(list.map(m => m.token));
    for (const m of list) {
      const color = SIDE[m.side], draw = outlineOf(m, grid, s);
      // The rim runs along the edge of the cell, so art that fills its cell still leaves half of it showing.
      draw(g.lineStyle({ width: line * 2.4, color: INK, alpha: 0.6 }));
      draw(g.lineStyle({ width: line, color, alpha: 1 }).beginFill(color, 0.68)).endFill();
    }
    g.lineStyle(0);
    return true;
  }

  destroy() {
    if (this.under && !this.under.destroyed) this.under.destroy();
    this.under = null;
  }
}
