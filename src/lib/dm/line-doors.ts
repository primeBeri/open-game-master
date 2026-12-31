import { openCrossedDoors, squareOfLine, type LineWall } from "@/lib/battlemap/line-walls";
import type { XY } from "@/lib/battlemap/types";
import { getBattleMap, setBattleMapLineWalls } from "@/lib/db/battle-maps";

// A closed door kept as a line opens to whoever walks through it, and stays
// open: the walk is over the threshold, so the room beyond shows. `way` is the
// walk from the square it began on. Returns the square of each door opened.
export function openDoorsWalked(map: { id: string; lineWalls: readonly LineWall[] }, way: readonly XY[]): XY[] {
  if (!map.lineWalls.length) {
    return [];
  }
  // Read again: the walk may have been answered by something that changed it.
  const crossed = openCrossedDoors(getBattleMap(map.id)?.lineWalls ?? [], way);
  if (!crossed) {
    return [];
  }
  setBattleMapLineWalls(map.id, crossed.lines);
  return crossed.opened.map(squareOfLine);
}

// The squares of a walk up to where it ended.
export function walkedPart(path: readonly XY[], landing: XY): XY[] {
  const at = path.findIndex((step) => step.x === landing.x && step.y === landing.y);
  return at >= 0 ? path.slice(0, at + 1) : [...path];
}
