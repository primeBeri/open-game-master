// Line walls in a fight: who reaches whom, what a push meets, how a foe comes
// through a door, and where a map with no spawn list sets people down.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-line-walls-fight");
const { indexLineWalls, stepClear } = await import("../src/lib/battlemap/line-walls.ts");
const { lineWallSpawns, nearestWalkable } = await import("../src/lib/battlemap/line-walls-spawn.ts");
const { bestFiringPosition } = await import("../src/lib/battlemap/tactics.ts");
const { pushedOnto } = await import("../src/lib/battlemap/drop-logic.ts");
const { planLongJump } = await import("../src/lib/srd/jump.ts");
const { tileIndex } = await import("../src/lib/battlemap/types.ts");
const { getActiveBoard, listEnemies } = await import("../src/lib/db/encounters.ts");
const { getBattleMapForEncounter, getTokenByRef, listTokens, placeToken, setBattleMapLineWalls } = await import("../src/lib/db/battle-maps.ts");
const { createPreparedMap } = await import("../src/lib/db/prepared-maps.ts");
const { deployPreparedMap } = await import("../src/lib/dm/map-library.ts");
const { pushTokenAway } = await import("../src/lib/dm/map-tools.ts");
const { reachWalled } = await import("../src/lib/dm/attack-spatial.ts");
const { placeArrivals } = await import("../src/lib/dm/place-arrivals.ts");

const at = (x, y) => ({ x, y });
const wall = (ax, ay, bx, by) => ({ a: at(ax, ay), b: at(bx, by), kind: "wall" });
const door = (ax, ay, bx, by, state) => ({ a: at(ax, ay), b: at(bx, by), kind: "door", ...(state ? { door: state } : {}) });

const W = 14;
const H = 8;
const FLOOR = ".".repeat(W * H);
// Two rooms four squares by four with a door between them, in solid ground.
const rooms = (state) => [
  wall(3, 2, 11, 2), wall(3, 6, 11, 6), wall(3, 2, 3, 6), wall(11, 2, 11, 6),
  wall(7, 2, 7, 3), door(7, 3, 7, 4, state), wall(7, 4, 7, 6),
];
const board = (lines) => ({ terrain: FLOOR, width: W, height: H, lineWalls: lines });
const inRooms = ({ x, y }) => x >= 3 && x < 11 && y >= 2 && y < 6;

await test("a party is set down together inside a room with a door, not in the rock round it", () => {
  const spots = lineWallSpawns(board(rooms()), 4);
  assert.equal(new Set(spots.map((spot) => tileIndex(W, spot.x, spot.y))).size, 4);
  assert.ok(spots.every((spot) => inRooms(spot) && spot.x < 7), JSON.stringify(spots));
});

await test("a map of walls with no door still puts the party in its room", () => {
  assert.ok(lineWallSpawns(board([wall(3, 2, 8, 2), wall(8, 2, 8, 6), wall(8, 6, 3, 6), wall(3, 6, 3, 2)]), 3).every((spot) => spot.x >= 3 && spot.x < 8 && spot.y >= 2 && spot.y < 6));
  assert.equal(lineWallSpawns(board([wall(0, 4, 14, 4)]), 3).length, 3);
});

await test("the nearest open square is the nearest one that can be walked to", () => {
  const sealed = board(rooms("locked"));
  assert.deepEqual(nearestWalkable(sealed, at(6, 5), new Set(), 1), at(6, 5));
  const taken = new Set([tileIndex(W, 6, 5), tileIndex(W, 5, 5), tileIndex(W, 6, 4), tileIndex(W, 5, 4)]);
  const spot = nearestWalkable(sealed, at(6, 5), taken, 1);
  assert.ok(inRooms(spot) && spot.x < 7, JSON.stringify(spot));
});

await test("an archer finds no shot through a wall, and walks to one round it", () => {
  const walls = indexLineWalls([wall(7, 0, 7, 6)], W, H);
  const spot = bestFiringPosition(FLOOR, W, H, new Set(), at(4, 3), at(9, 3), 8, 20, walls);
  assert.ok(spot && spot.cost > 0);
  assert.equal(bestFiringPosition(FLOOR, W, H, new Set(), at(4, 3), at(9, 3), 8, 20, indexLineWalls(rooms("locked"), W, H)), null);
});

await test("a push and a jump both stop at a line, shut door or not", () => {
  const walls = indexLineWalls(rooms(), W, H);
  assert.equal(pushedOnto(FLOOR, W, H, at(6, 4), at(7, 4), 1, walls), "wall");
  assert.equal(pushedOnto(FLOOR, W, H, at(6, 3), at(7, 3), 1, walls), "wall");
  assert.equal(pushedOnto(FLOOR, W, H, at(5, 4), at(6, 4), 1, walls), "on");
  const jump = (lines) => planLongJump({ terrain: FLOOR, width: W, height: H, lineWalls: lines, occupied: new Set(), from: at(5, 4), to: at(8, 4), strength: 18, runningStart: true, budgetTiles: 6, name: "Kara" });
  assert.equal(jump(null).ok, true);
  assert.equal(jump(walls).ok, false);
});

const world = await openWorld();
const { campaignId } = world;
const hero = world.addHero({ class: "fighter", level: 5 });
const map = createPreparedMap({ campaignId, name: "Rooms", width: W, height: H, terrain: FLOOR, ambient: "bright", theme: "dungeon", lineWalls: rooms("locked") });
await world.beginFight([{ monster: "goblin", count: 2 }]);
const onTable = () => getBattleMapForEncounter(getActiveBoard(campaignId).id);
const encounterId = getActiveBoard(campaignId).id;
const [goblin, other] = listEnemies(encounterId);
const piece = (ref) => getTokenByRef(onTable().id, ref);
const stand = (ref, x, y) => placeToken(piece(ref).id, x, y);
const doorState = () => onTable().lineWalls.find((line) => line.kind === "door").door ?? "closed";
const setDoor = (state) => setBattleMapLineWalls(onTable().id, rooms(state));

await test("a map put under a running fight stands everyone where the party could walk", () => {
  assert.ok(deployPreparedMap(world.campaign(), map.id).ok);
  const spots = listTokens(onTable().id).map(({ x, y }) => ({ x, y }));
  assert.ok(spots.every((spot) => inRooms(spot) && spot.x < 7), JSON.stringify(spots));
  assert.equal(new Set(spots.map((spot) => `${spot.x},${spot.y}`)).size, spots.length);
});

await test("an arrival is set down on the party's side of the walls", () => {
  placeArrivals(world.campaign(), encounterId, [other], at(6, 5));
  assert.ok(piece(other.id).x < 7 && inRooms(piece(other.id)));
});

stand(other.id, 10, 5);

await test("a sword does not reach through a wall to the next square", async () => {
  stand(hero.id, 6, 4);
  stand(goblin.id, 7, 4);
  const out = await world.invoke("pc_attack", { characterId: hero.id, enemyId: goblin.id, weapon: "unarmed strike" });
  assert.match(String(out.error), /wall/i);
  assert.equal(reachWalled(encounterId, goblin.id, hero.id, at(6, 4)), true);
});

await test("a push into the wall leaves the goblin where it stands", () => {
  stand(hero.id, 5, 4);
  stand(goblin.id, 6, 4);
  assert.equal(pushTokenAway(world.campaign(), encounterId, hero.id, goblin.id).moved, false);
  assert.deepEqual([piece(goblin.id).x, piece(goblin.id).y], [6, 4]);
});

const { approachTarget } = await import("../src/lib/dm/enemy-approach.ts");
const melee = { melee: true, ranged: false, reachTiles: 1, rangeTiles: 0, longRangeTiles: 0 };
const bow = { melee: false, ranged: true, reachTiles: 1, rangeTiles: 16, longRangeTiles: 64 };
const approach = (profile, options) => approachTarget(world.campaign(), encounterId, listEnemies(encounterId).find((entry) => entry.id === goblin.id), hero.id, profile, null, options);

await test("a goblin sealed in a room neither comes out nor strikes or shoots through the wall", () => {
  setDoor("locked");
  stand(hero.id, 6, 4);
  stand(goblin.id, 7, 4);
  assert.ok(approach(melee).blocked);
  assert.ok(approach(bow).blocked);
  assert.ok(piece(goblin.id).x >= 7);
});

await test("a closed door is opened by the goblin that comes through it", () => {
  setDoor("closed");
  stand(hero.id, 4, 3);
  stand(goblin.id, 9, 3);
  const dry = approach(melee, { dryRun: true });
  assert.ok(!dry.blocked, JSON.stringify(dry));
  assert.equal(doorState(), "closed");
  const came = approach(melee);
  assert.ok(!came.blocked, JSON.stringify(came));
  assert.equal(doorState(), "open");
  assert.ok(piece(goblin.id).x <= 5);
});

await test("a goblin at a closed door opens it on the hero behind it", () => {
  setDoor("closed");
  stand(hero.id, 6, 3);
  stand(goblin.id, 7, 3);
  assert.ok(!approach(melee, { dryRun: true }).blocked);
  assert.equal(doorState(), "closed");
  assert.ok(!approach(melee).blocked);
  assert.equal(doorState(), "open");
  assert.ok(stepClear(indexLineWalls(onTable().lineWalls, W, H), at(6, 3), at(7, 3)));
});

await finish();
