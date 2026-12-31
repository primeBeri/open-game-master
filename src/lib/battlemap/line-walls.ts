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

import type { Footprint } from "@/lib/battlemap/footprint";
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

const indexed = new WeakMap<readonly LineWall[], LineWalls>();

// A map's lines ready to be asked, or null for a map that has none, which is
// how every rule knows to answer from the squares alone. The lines of one map
// are read far more often than they change, so the index is kept with them.
export function lineWallsOf(map: { lineWalls: readonly LineWall[] | undefined; width: number; height: number }): LineWalls | null {
  const lines = map.lineWalls;
  if (!lines?.length) {
    return null;
  }
  const kept = indexed.get(lines);
  if (kept && kept.width === map.width && kept.height === map.height) {
    return kept;
  }
  const walls = indexLineWalls(lines, map.width, map.height);
  indexed.set(lines, walls);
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

// Whether nothing at all stands on the step: what a push, a leap or a thrown
// thing needs, since none of them opens a door.
export function flungClear(walls: LineWalls, from: XY, to: XY, footprint: Footprint = 1): boolean {
  return offsets(footprint).every((by) => clear(walls, centreOf(plus(from, by)), centreOf(plus(to, by)), (line) => doorOf(line) !== "open"));
}

// Whether a creature this many squares wide may take the step with its whole
// space, and stand whole where it lands: no line runs between its own squares.
export function spaceStepClear(walls: LineWalls, from: XY, to: XY, footprint: Footprint): boolean {
  return (
    offsets(footprint).every((by) => stepClear(walls, plus(from, by), plus(to, by))) && spaceWhole(walls, to, footprint)
  );
}

// Whether no line runs between the squares a creature covers.
export function spaceWhole(walls: LineWalls, at: XY, footprint: Footprint): boolean {
  return offsets(footprint).every((by) => {
    const square = plus(at, by);
    return (
      (by.x + 1 >= footprint || stepClear(walls, square, { x: square.x + 1, y: square.y })) &&
      (by.y + 1 >= footprint || stepClear(walls, square, { x: square.x, y: square.y + 1 }))
    );
  });
}

const plus = (a: XY, b: XY): XY => ({ x: a.x + b.x, y: a.y + b.y });

const offsets = (footprint: Footprint): XY[] =>
  Array.from({ length: footprint * footprint }, (_, i) => ({ x: i % footprint, y: Math.floor(i / footprint) }));

function lookPoints(walls: LineWalls, square: XY): XY[] {
  const centre = centreOf(square);
  return CORNERS.map((corner) => ({ x: square.x + corner.x, y: square.y + corner.y })).filter((point) =>
    clear(walls, centre, point, stopsSight),
  );
}

// Whether anything standing on one square sees the other. The same answer
// whichever square asks. `spot`: a light's exact point in its square, which it
// shines from alone. One drawn on a wall shines as its square looks.
export function sightClear(walls: LineWalls, from: XY, to: XY, spot?: XY): boolean {
  if (from.x === to.x && from.y === to.y) {
    return true;
  }
  const looksOf = (square: XY) => walls.looks[square.y * walls.width + square.x] ?? [];
  const ends = looksOf(to);
  const starts = spot && clear(walls, spot, spot, stopsSight) ? [spot] : looksOf(from);
  return starts.some((start) => ends.some((end) => clear(walls, start, end, stopsSight)));
}

// Every door, by the two squares it joins and how it stands, as the GM is told
// of it.
export function doorsOfLines(lines: readonly LineWall[]): Array<{ sides: [XY, XY]; state: LineDoor }> {
  return lines.flatMap((line) => {
    const state = doorOf(line);
    return state ? [{ sides: sidesOfLine(line), state }] : [];
  });
}

// The squares on the two sides of a line's middle, westmost first.
export function sidesOfLine(line: LineWall): [XY, XY] {
  const length = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) || 1;
  const off = { x: (line.a.y - line.b.y) / length / 2, y: (line.b.x - line.a.x) / length / 2 };
  const on = (way: number): XY => ({
    x: Math.floor((line.a.x + line.b.x) / 2 + off.x * way),
    y: Math.floor((line.a.y + line.b.y) / 2 + off.y * way),
  });
  const [one, other] = [on(1), on(-1)];
  return one.x < other.x || (one.x === other.x && one.y <= other.y) ? [one, other] : [other, one];
}

// The lines after a walk, square by square from where it began: every closed
// door it went through stands open. Null when it went through none.
export function openCrossedDoors(lines: readonly LineWall[], way: readonly XY[]): { lines: LineWall[]; opened: LineWall[] } | null {
  const opened: LineWall[] = [];
  const after = lines.map((line): LineWall => {
    const crossed =
      line.kind === "door" &&
      doorOf(line) === "closed" &&
      way.some((square, index) => index > 0 && meets(centreOf(way[index - 1]), centreOf(square), line.a, line.b));
    if (!crossed) {
      return line;
    }
    const open: LineWall = { ...line, kind: "door", door: "open" };
    opened.push(open);
    return open;
  });
  return opened.length ? { lines: after, opened } : null;
}

// How far from the middle of a tapped square its door may run: the square's
// own edges, and a little over for one drawn just outside them.
const TAP_REACH = 0.75;

function distanceTo(point: XY, line: LineWall): number {
  const dx = line.b.x - line.a.x;
  const dy = line.b.y - line.a.y;
  const along = ((point.x - line.a.x) * dx + (point.y - line.a.y) * dy) / (dx * dx + dy * dy);
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(point.x - (line.a.x + dx * t), point.y - (line.a.y + dy * t));
}

// The door that runs by a square, the nearest to its middle, or null.
export function lineDoorBy(lines: readonly LineWall[], square: XY, wanted: (door: LineDoor) => boolean = () => true): LineWall | null {
  const centre = centreOf(square);
  let nearest: { line: LineWall; apart: number } | null = null;
  for (const line of lines) {
    const door = doorOf(line);
    const apart = door && wanted(door) ? distanceTo(centre, line) : Infinity;
    if (apart <= TAP_REACH && (!nearest || apart < nearest.apart)) {
      nearest = { line, apart };
    }
  }
  return nearest?.line ?? null;
}

const NEXT_DOOR: Record<LineDoor, LineDoor> = { closed: "open", open: "locked", locked: "secret", secret: "closed" };

// One tap by a door walks it round, as a tap on a painted one does
// (scene.ts toggleDoor): closed, open, locked, secret. Null with no door there.
export function turnLineDoor(lines: readonly LineWall[], square: XY): { lines: LineWall[]; state: LineDoor } | null {
  const door = lineDoorBy(lines, square);
  if (!door) {
    return null;
  }
  const state = NEXT_DOOR[doorOf(door) ?? "closed"];
  return { lines: withDoor(lines, door, state), state };
}

function withDoor(lines: readonly LineWall[], door: LineWall, state: LineDoor): LineWall[] {
  return lines.map((line) => (line === door ? { a: line.a, b: line.b, kind: "door", door: state } : line));
}

// A square to name a line by: the one its middle lies in.
export function squareOfLine(line: LineWall): XY {
  return { x: Math.floor((line.a.x + line.b.x) / 2), y: Math.floor((line.a.y + line.b.y) / 2) };
}

// The squares of a creature's space on its own side of the lines. One squeezed
// along a wall counts the squares past it as its space on the grid, and is not
// there to be seen or struck.
function held(walls: LineWalls, space: readonly XY[]): XY[] {
  return space.filter((square, i) => i === 0 || clear(walls, centreOf(space[0]), centreOf(square), (line) => stopsStep(line) || stopsSight(line)));
}

// Whether any square of one space sees any of the other.
export function spacesInSight(walls: LineWalls, from: readonly XY[], to: readonly XY[]): boolean {
  const ends = held(walls, to);
  return held(walls, from).some((a) => ends.some((b) => sightClear(walls, a, b)));
}

// How many of a target square's four corners the lines keep from the viewer,
// at the corner and the square that suit the viewer best: 0 to 4, counted as
// sight-lines.ts blockedLines counts them.
export function blockedByLines(walls: LineWalls, from: readonly XY[], to: readonly XY[]): number {
  const looks = (square: XY) => walls.looks[square.y * walls.width + square.x] ?? [];
  const starts = held(walls, from).flatMap(looks);
  let best = 4;
  for (const square of held(walls, to)) {
    const ends = looks(square);
    for (const start of starts) {
      best = Math.min(best, 4 - ends.filter((end) => clear(walls, start, end, stopsSight)).length);
    }
  }
  return best;
}

// Where along a line, from 0 to 1, it passes from one square to the next.
function squareCuts(line: LineWall): number[] {
  const cuts = [0, 1];
  for (const axis of ["x", "y"] as const) {
    const from = line.a[axis];
    const length = line.b[axis] - from;
    for (let grid = Math.ceil(Math.min(from, line.b[axis])); grid <= Math.max(from, line.b[axis]); grid += 1) {
      const t = (grid - from) / length;
      if (t > 0 && t < 1) {
        cuts.push(t);
      }
    }
  }
  return cuts.sort((one, other) => one - other);
}

// The stretches of a line that run through or along squares `known` answers for.
function stretchesBy(line: LineWall, known: (square: XY) => boolean): LineWall[] {
  const point = (t: number): XY =>
    t === 0 ? line.a : t === 1 ? line.b : { x: line.a.x + (line.b.x - line.a.x) * t, y: line.a.y + (line.b.y - line.a.y) * t };
  const cuts = squareCuts(line);
  const kept: Array<[number, number]> = [];
  for (let i = 1; i < cuts.length; i += 1) {
    const middle = point((cuts[i - 1] + cuts[i]) / 2);
    const beside = [-TOUCH, TOUCH].some((dy) => [-TOUCH, TOUCH].some((dx) => known({ x: Math.floor(middle.x + dx), y: Math.floor(middle.y + dy) })));
    const last = kept.at(-1);
    if (beside && last && last[1] === cuts[i - 1]) {
      last[1] = cuts[i];
    } else if (beside) {
      kept.push([cuts[i - 1], cuts[i]]);
    }
  }
  return kept.map(([from, to]) => ({ ...line, a: point(from), b: point(to) }));
}

const same = (p: XY, q: XY) => Math.abs(p.x - q.x) <= TOUCH && Math.abs(p.y - q.y) <= TOUCH;

// A wall and a secret door that carries straight on from it, as one wall. Null
// when they do not meet end to end on one line.
function joined(wall: LineWall, door: LineWall): LineWall | null {
  for (const [far, near] of [[wall.a, wall.b], [wall.b, wall.a]]) {
    for (const [start, end] of [[door.a, door.b], [door.b, door.a]]) {
      const onward = (near.x - far.x) * (end.x - start.x) + (near.y - far.y) * (end.y - start.y) > 0;
      if (same(near, start) && onward && Math.abs(side(far, near, end)) <= TOUCH) {
        return { a: far, b: end, kind: "wall" };
      }
    }
  }
  return null;
}

const DRAWN_ORDER = { wall: 0, window: 1, door: 2 } as const;

// The lines as a player may be told them: only the stretches beside squares
// they have explored, a secret door as part of the wall it is hidden in, and a
// locked one as a closed one, since a lock shows when the handle is tried. In
// an order that says nothing of which wall was a door.
export function lineWallsSeen(lines: readonly LineWall[], explored: ReadonlySet<number>, width: number, height: number): LineWall[] {
  const walls = lines.filter((line) => line.kind === "wall");
  const told: LineWall[] = [];
  for (const line of lines) {
    const door = doorOf(line);
    if (door === "secret") {
      const at = walls.findIndex((wall) => joined(wall, line));
      if (at >= 0) {
        walls[at] = joined(walls[at], line)!;
      } else {
        walls.push({ a: line.a, b: line.b, kind: "wall" });
      }
    } else if (line.kind !== "wall") {
      told.push(door === "locked" ? { a: line.a, b: line.b, kind: "door", door: "closed" } : line);
    }
  }
  const known = ({ x, y }: XY) => x >= 0 && y >= 0 && x < width && y < height && explored.has(y * width + x);
  return [...walls, ...told]
    .sort((one, other) => DRAWN_ORDER[one.kind] - DRAWN_ORDER[other.kind])
    .flatMap((line) => stretchesBy(line, known));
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
