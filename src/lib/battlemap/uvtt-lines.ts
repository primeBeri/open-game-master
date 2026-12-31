// The walls of a Universal VTT file kept as the lines it drew (line-walls.ts),
// for an import that asks for them. uvtt-walls.ts is the other way: the squares
// those lines describe.
//
// Little has to change, since a line needs no square to stand in. Two habits of
// the programs that draw these files are tidied here. A wall drawn straight
// through a door would leave the door in front of a wall, so it is opened there.
// And an end that stops a hair short of the wall it was meant to meet leaves a
// crack to see through, so a short piece of wall joins the two.
//
// Pure, like uvtt.ts, so scripts/test-line-walls-import.mjs drives both.

import { indexLineWalls, overBoard, type LineWall } from "@/lib/battlemap/line-walls";
import type { LinePoint, Portal } from "@/lib/battlemap/uvtt-walls";

export type WallSegment = readonly [LinePoint, LinePoint];

export type KeptLines = {
  lines: LineWall[];
  // Openings the file gives a place for but no ends, so there is no line to keep.
  openingsLost: number;
};

// How far apart, in squares, two lines still count as meant to meet: half a
// foot, which nothing on this board walks through.
const JOIN = 0.1;
// How many pairs of lines one file may have compared. The busiest real dungeon
// takes some tens of thousands; a file whose lines all lie on one spot would
// otherwise hold up the server's one event loop.
const MAX_COMPARED = 5_000_000;
// Nearer than this and they already do.
const MET = 1e-6;

const between = (a: LinePoint, b: LinePoint, along: number): LinePoint => ({ x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along });
const gap = (a: LinePoint, b: LinePoint) => Math.hypot(a.x - b.x, a.y - b.y);

// How far along a-b, as a fraction, the point stands; past an end is outside 0 to 1.
function alongOf(a: LinePoint, b: LinePoint, point: LinePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy);
}

// What is left of the wall once the opening is cut out of it: the wall itself
// when the opening is not in it.
function cutOpening(wall: WallSegment, [start, end]: WallSegment): WallSegment[] {
  const [a, b] = wall;
  const one = alongOf(a, b, start);
  const other = alongOf(a, b, end);
  if (gap(between(a, b, one), start) > JOIN || gap(between(a, b, other), end) > JOIN) {
    return [wall];
  }
  const from = Math.max(0, Math.min(one, other));
  const to = Math.min(1, Math.max(one, other));
  if ((to - from) * gap(a, b) <= JOIN) {
    return [wall];
  }
  const left: WallSegment[] = [
    [a, between(a, b, from)],
    [between(a, b, to), b],
  ];
  return left.filter(([p, q]) => gap(p, q) > MET);
}

// The pieces of wall that close the cracks: one from each end that touches no
// other line to the nearest point of one it all but reaches.
// Null when that would take more comparing than is left.
function closeCracks(lines: LineWall[], width: number, height: number, budget: number): LineWall[] | null {
  const { near } = indexLineWalls(lines, width, height);
  const around = (point: LinePoint): LineWall[] => {
    const found = new Set<LineWall>();
    for (let y = Math.max(0, Math.floor(point.y - JOIN)); y <= Math.min(height - 1, Math.floor(point.y + JOIN)); y += 1) {
      for (let x = Math.max(0, Math.floor(point.x - JOIN)); x <= Math.min(width - 1, Math.floor(point.x + JOIN)); x += 1) {
        near[y * width + x].forEach((line) => found.add(line));
      }
    }
    return [...found];
  };
  let compared = 0;
  const joins: LineWall[] = [];
  const joined = new Set<string>();
  for (const line of lines) {
    for (const end of [line.a, line.b]) {
      let nearest: LinePoint | null = null;
      let distance = Infinity;
      const others = around(end);
      compared += others.length;
      if (compared > budget) {
        return null;
      }
      for (const other of others) {
        if (other === line) {
          continue;
        }
        const point = between(other.a, other.b, Math.min(1, Math.max(0, alongOf(other.a, other.b, end))));
        if (gap(point, end) < distance) {
          nearest = point;
          distance = gap(point, end);
        }
      }
      // Two ends that reach for each other are one crack.
      const crack = nearest ? [end, nearest].map((point) => `${point.x},${point.y}`).sort().join(" ") : "";
      if (nearest && distance > MET && distance <= JOIN && !joined.has(crack)) {
        joined.add(crack);
        joins.push({ a: end, b: nearest, kind: "wall" });
      }
    }
  }
  return joins;
}

// Null when the file has far more wall geometry than a map can hold.
export function keepLines(walls: readonly WallSegment[], portals: readonly Portal[], width: number, height: number): KeptLines | null {
  const shown = ([a, b]: WallSegment) => gap(a, b) > MET && overBoard(a, b, width, height);
  const openings = portals.flatMap((portal) => (portal.ends && shown(portal.ends) ? [{ ends: portal.ends, door: portal.door }] : []));
  let compared = 0;
  let cut = walls.filter(shown);
  for (const { ends } of openings) {
    compared += cut.length;
    if (compared > MAX_COMPARED) {
      return null;
    }
    cut = cut.flatMap((wall) => cutOpening(wall, ends));
  }
  const lines: LineWall[] = [
    ...cut.map(([a, b]) => ({ a, b, kind: "wall" as const })),
    ...openings.map(({ ends: [a, b], door }) => ({ a, b, kind: door ? ("door" as const) : ("window" as const) })),
  ];
  const joins = closeCracks(lines, width, height, MAX_COMPARED - compared);
  return joins && { lines: [...lines, ...joins], openingsLost: portals.filter((portal) => !portal.ends).length };
}
