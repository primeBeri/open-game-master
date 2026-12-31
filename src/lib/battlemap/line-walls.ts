// Walls kept as the lines an imported map drew.
//
// The board's own wall is a square (types.ts), which is right for a map
// painted here and wrong for one drawn elsewhere: a published dungeon draws a
// wall as a thin line at any angle, and giving that line a row of squares
// closes the rooms beside it. These lines stand between creatures and take no
// ground. Creatures still stand on squares, and distance is still counted in
// them.
//
// Two questions, asked the way sight-lines.ts asks them of squares:
//   a step  is clear when the line between the two square centres meets nothing
//   a look  is clear when any line between a point near each corner of the one
//           square and a point near each corner of the other meets nothing
//
// The points stand a little inside the square because an imported wall often
// runs along the squares' own edges: a line from the corner itself would start
// on the wall, on neither side of it. A point the wall parts from its square's
// centre belongs to the far side, so nothing looks from it or is seen by it.
//
// Touching a line counts as meeting it. That is what keeps a step or a look
// from slipping between two walls that share a corner.
//
// Pure, so scripts/test-line-walls.mjs drives it with no database.

import type { XY } from "@/lib/battlemap/types";

export type LineDoor = "open" | "closed" | "locked" | "secret";

// Ends are in squares, on the board's own scale: (0, 0) is its top-left corner
// and the centre of the first square is (0.5, 0.5).
export type LineWall =
  | { a: XY; b: XY; kind: "wall" | "window" }
  // A door that does not say how it stands is closed.
  | { a: XY; b: XY; kind: "door"; door?: LineDoor };

export type LineWalls = {
  width: number;
  height: number;
  // The lines that may pass through each square, row by row, so a look asks
  // only the lines near it.
  near: LineWall[][];
  // Where a look from each square may start: the points near its corners that
  // no wall parts from its centre. Kept, since every look asks for them.
  looks: XY[][];
};

// As many lines as one map may hold: several times the busiest published
// dungeon on the largest board an import takes.
export const LINE_WALL_MAX = 8_000;

// How far inside its square a look starts and ends.
const INSET = 0.1;
// How near counts as touching, in squares. Far below anything drawn, and above
// the rounding in a file's own numbers.
const TOUCH = 1e-6;

const CORNERS: readonly XY[] = [
  { x: INSET, y: INSET },
  { x: 1 - INSET, y: INSET },
  { x: INSET, y: 1 - INSET },
  { x: 1 - INSET, y: 1 - INSET },
];

const centreOf = (square: XY): XY => ({ x: square.x + 0.5, y: square.y + 0.5 });

// Whether any square the line from a to b passes through or touches answers
// yes, asked in turn and stopping at the first that does.
function anySquareAlong(a: XY, b: XY, width: number, height: number, ask: (square: number) => boolean): boolean {
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y) - TOUCH));
  const bottom = Math.min(height - 1, Math.floor(Math.max(a.y, b.y) + TOUCH));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (let y = top; y <= bottom; y += 1) {
    // The stretch of the line inside this row, as fractions of the way along.
    let enter = 0;
    let leave = 1;
    if (Math.abs(dy) > TOUCH) {
      const first = (y - TOUCH - a.y) / dy;
      const last = (y + 1 + TOUCH - a.y) / dy;
      enter = Math.max(0, Math.min(first, last));
      leave = Math.min(1, Math.max(first, last));
    }
    const left = a.x + dx * enter;
    const right = a.x + dx * leave;
    const from = Math.max(0, Math.floor(Math.min(left, right) - TOUCH));
    const to = Math.min(width - 1, Math.floor(Math.max(left, right) + TOUCH));
    for (let x = from; x <= to; x += 1) {
      if (ask(y * width + x)) {
        return true;
      }
    }
  }
  return false;
}

export function indexLineWalls(lines: readonly LineWall[], width: number, height: number): LineWalls {
  const near: LineWall[][] = Array.from({ length: width * height }, () => []);
  for (const line of lines) {
    anySquareAlong(line.a, line.b, width, height, (square) => {
      near[square].push(line);
      return false;
    });
  }
  const walls: LineWalls = { width, height, near, looks: [] };
  walls.looks = near.map((_, square) => lookPoints(walls, { x: square % width, y: Math.floor(square / width) }));
  return walls;
}

// Which side of the line a-b the point is on, as its distance from it.
function side(a: XY, b: XY, point: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  return length < TOUCH ? 0 : (dx * (point.y - a.y) - dy * (point.x - a.x)) / length;
}

const parted = (one: number, other: number) => (one > TOUCH && other > TOUCH) || (one < -TOUCH && other < -TOUCH);

const apart = (a: number, b: number, c: number, d: number) =>
  Math.max(a, b) < Math.min(c, d) - TOUCH || Math.max(c, d) < Math.min(a, b) - TOUCH;

// Whether two stretches of line cross or touch: neither lies wholly to one
// side of the other. The boxes settle two that lie along one line.
function meets(p: XY, q: XY, a: XY, b: XY): boolean {
  if (apart(p.x, q.x, a.x, b.x) || apart(p.y, q.y, a.y, b.y)) {
    return false;
  }
  return !parted(side(a, b, p), side(a, b, q)) && !parted(side(p, q, a), side(p, q, b));
}

function clear(walls: LineWalls, from: XY, to: XY, stops: (line: LineWall) => boolean): boolean {
  // Always walked the same way, so rounding cannot answer two creatures
  // looking at each other differently.
  const [p, q] = from.x < to.x || (from.x === to.x && from.y <= to.y) ? [from, to] : [to, from];
  return !anySquareAlong(p, q, walls.width, walls.height, (square) =>
    walls.near[square].some((line) => stops(line) && meets(p, q, line.a, line.b)),
  );
}

const doorOf = (line: LineWall): LineDoor | null => (line.kind === "door" ? (line.door ?? "closed") : null);

// A closed door that is not locked is opened by walking into it, so it stops
// no step.
function stopsStep(line: LineWall): boolean {
  const door = doorOf(line);
  return door === null || door === "locked" || door === "secret";
}

function stopsSight(line: LineWall): boolean {
  return line.kind !== "window" && doorOf(line) !== "open";
}

// Whether a creature may step from one square to one beside it.
export function stepClear(walls: LineWalls, from: XY, to: XY): boolean {
  return clear(walls, centreOf(from), centreOf(to), stopsStep);
}

function lookPoints(walls: LineWalls, square: XY): XY[] {
  const centre = centreOf(square);
  return CORNERS.map((corner) => ({ x: square.x + corner.x, y: square.y + corner.y })).filter((point) =>
    clear(walls, centre, point, stopsSight),
  );
}

// Whether anything standing on one square sees the other. The same answer
// whichever square asks.
export function sightClear(walls: LineWalls, from: XY, to: XY): boolean {
  if (from.x === to.x && from.y === to.y) {
    return true;
  }
  const looksOf = (square: XY) => walls.looks[square.y * walls.width + square.x] ?? [];
  const ends = looksOf(to);
  return looksOf(from).some((start) => ends.some((end) => clear(walls, start, end, stopsSight)));
}

const DOOR_STATES: readonly unknown[] = ["open", "closed", "locked", "secret"] satisfies LineDoor[];

function pointOf(value: unknown): XY | null {
  const point = value as Partial<XY> | null | undefined;
  return typeof point?.x === "number" && typeof point.y === "number" && Number.isFinite(point.x) && Number.isFinite(point.y)
    ? { x: point.x, y: point.y }
    : null;
}

// Whether any of the line could lie over the board.
export function overBoard(a: XY, b: XY, width: number, height: number): boolean {
  return Math.max(a.x, b.x) >= 0 && Math.max(a.y, b.y) >= 0 && Math.min(a.x, b.x) <= width && Math.min(a.y, b.y) <= height;
}

// Lines read back from storage, or handed in by a caller: anything that is not
// a line over this board is dropped, and a door in no known state is closed.
export function normalizeLineWalls(raw: unknown, width: number, height: number): LineWall[] {
  const lines: LineWall[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const line = entry as Partial<LineWall & { door: unknown }> | null;
    const a = pointOf(line?.a);
    const b = pointOf(line?.b);
    if (!line || !a || !b || (a.x === b.x && a.y === b.y) || !overBoard(a, b, width, height)) {
      continue;
    }
    if (line.kind === "wall" || line.kind === "window") {
      lines.push({ a, b, kind: line.kind });
    } else if (line.kind === "door") {
      lines.push({ a, b, kind: "door", ...(DOOR_STATES.includes(line.door) ? { door: line.door as LineDoor } : {}) });
    }
    if (lines.length >= LINE_WALL_MAX) {
      break;
    }
  }
  return lines;
}
