import { lineWallsOf, stepClear, type LineWall, type LineWalls } from "@/lib/battlemap/line-walls";
import { reachableTiles } from "@/lib/battlemap/movement";
import { nearestOpenTile } from "@/lib/battlemap/paint";
import type { Footprint } from "@/lib/battlemap/footprint";
import { blocksMove, tileAt, tileIndex, type XY } from "@/lib/battlemap/types";

// Where people stand on a map whose walls are lines (line-walls.ts). Its ground
// is floor from edge to edge, the rock between the rooms included, so the first
// open square from the west is no longer the entrance and the nearest open one
// may be through a wall. Doors tell the rooms from the rock: a door has floor
// on both sides.
//
// Pure, so scripts/test-line-walls-fight.mjs drives it with no database.

type LinedMap = { terrain: string; width: number; height: number; lineWalls: readonly LineWall[] | undefined };

const BESIDE: ReadonlyArray<readonly [number, number]> = [[1, 0], [0, 1], [-1, 0], [0, -1]];

// The squares of the room a square lies in, nearest first: as far as a walk
// goes without opening a door.
function roomFrom(map: LinedMap, shut: LineWalls, from: XY): XY[] {
  const open = ({ x, y }: XY) => x >= 0 && y >= 0 && x < map.width && y < map.height && !blocksMove(tileAt(map.terrain, map.width, x, y));
  if (!open(from)) {
    return [];
  }
  const seen = new Set([tileIndex(map.width, from.x, from.y)]);
  const room = [from];
  for (let i = 0; i < room.length; i += 1) {
    for (const [dx, dy] of BESIDE) {
      const next = { x: room[i].x + dx, y: room[i].y + dy };
      const index = tileIndex(map.width, next.x, next.y);
      if (open(next) && !seen.has(index) && stepClear(shut, room[i], next)) {
        seen.add(index);
        room.push(next);
      }
    }
  }
  return room;
}

// The squares on the two sides of a door, by its middle.
function sidesOf(door: LineWall): XY[] {
  const middle = { x: (door.a.x + door.b.x) / 2, y: (door.a.y + door.b.y) / 2 };
  const length = Math.hypot(door.b.x - door.a.x, door.b.y - door.a.y) || 1;
  const off = { x: (-(door.b.y - door.a.y) / length) * 0.5, y: ((door.b.x - door.a.x) / length) * 0.5 };
  return [1, -1]
    .map((way) => ({ x: Math.floor(middle.x + off.x * way), y: Math.floor(middle.y + off.y * way) }))
    .sort((one, other) => one.x - other.x || one.y - other.y);
}

// Squares for a party of `count` on a map with line walls: together, in the
// westmost room a door opens into, as generate.ts partySpawnTiles starts from
// the west. A room the walls do not close is taken only when none is closed,
// since its floor runs on into the rock. With no door, any closed room; with
// none of those, the first open ground.
export function lineWallSpawns(map: LinedMap, count: number): XY[] {
  // Every door stands in the way here: a room ends at its doors.
  const shut = lineWallsOf({ ...map, lineWalls: (map.lineWalls ?? []).map((line) => ({ a: line.a, b: line.b, kind: "wall" as const })) });
  if (!shut || count <= 0) {
    return [];
  }
  const atEdge = (room: XY[]) => room.some(({ x, y }) => x === 0 || y === 0 || x === map.width - 1 || y === map.height - 1);
  const everywhere = Array.from({ length: map.width * map.height }, (_, i) => ({ x: Math.floor(i / map.height), y: i % map.height }));
  const besideDoors = (map.lineWalls ?? [])
    .filter((line) => line.kind === "door" && line.door !== "locked" && line.door !== "secret")
    .flatMap(sidesOf)
    .sort((one, other) => one.x - other.x || one.y - other.y);
  const tried = new Set<number>();
  let fallback: XY[] = [];
  for (const seed of [...besideDoors, ...everywhere]) {
    if (tried.has(tileIndex(map.width, seed.x, seed.y))) {
      continue;
    }
    const room = roomFrom(map, shut, seed);
    room.forEach(({ x, y }) => tried.add(tileIndex(map.width, x, y)));
    if (room.length >= count && !atEdge(room)) {
      return room.slice(0, count);
    }
    if (room.length >= count && !fallback.length) {
      fallback = room.slice(0, count);
    }
  }
  return fallback;
}

// The nearest square with room for a creature this wide: by the walk there on a
// map with line walls, a closed door being no bar, and as paint.ts
// nearestOpenTile finds it on every other.
export function nearestWalkable(map: LinedMap, from: XY, taken: Set<number>, footprint = 1): XY {
  const lineWalls = lineWallsOf(map);
  if (!lineWalls) {
    return nearestOpenTile(map.terrain, map.width, map.height, from, taken, footprint);
  }
  const wide = footprint as Footprint;
  const reached = reachableTiles(map.terrain, map.width, map.height, taken, from, Infinity, wide, false, { lineWalls, passable: taken });
  const squares = [...reached.entries()].sort((one, other) => one[1] - other[1]);
  const stands = nearestOpenTile(map.terrain, map.width, map.height, from, taken, footprint);
  if ((stands.x === from.x && stands.y === from.y) || !squares.length) {
    return stands;
  }
  return { x: squares[0][0] % map.width, y: Math.floor(squares[0][0] / map.width) };
}

// Everyone's square after a map with line walls is put under them: the heroes
// together where the party starts, and the rest where they stood if the party
// can walk there, or else a little way off from the party.
export function restandByLines<T extends XY & { kind: string }>(map: LinedMap, tokens: readonly T[]): Map<T, XY> {
  const heroes = tokens.filter((token) => token.kind === "pc");
  const spawns = lineWallSpawns(map, Math.max(1, heroes.length));
  const spots = new Map<T, XY>();
  const taken = new Set<number>();
  const settle = (token: T, spot: XY) => {
    spots.set(token, spot);
    taken.add(tileIndex(map.width, spot.x, spot.y));
  };
  const seed = spawns[0] ?? { x: 0, y: 0 };
  heroes.forEach((token, index) => settle(token, spawns[index] ?? nearestWalkable(map, seed, taken)));
  const walks = reachableTiles(map.terrain, map.width, map.height, new Set(), seed, Infinity, 1, false, { lineWalls: lineWallsOf(map) });
  const byGap = [...walks.entries()].sort((one, other) => Math.abs(one[1] - ROOM_BETWEEN) - Math.abs(other[1] - ROOM_BETWEEN)).map(([index]) => index);
  for (const token of tokens) {
    if (spots.has(token)) {
      continue;
    }
    const own = token.x < map.width && token.y < map.height ? tileIndex(map.width, token.x, token.y) : -1;
    const at = walks.has(own) && !taken.has(own) ? own : byGap.find((index) => !taken.has(index));
    settle(token, at === undefined ? seed : { x: at % map.width, y: Math.floor(at / map.width) });
  }
  return spots;
}

// Squares between the party and whoever is set down with it.
const ROOM_BETWEEN = 6;
