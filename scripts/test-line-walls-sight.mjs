// Line walls and sight: what a look, a light and cover may cross, what fog
// remembers, and which lines a player's board is ever sent.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-line-walls-sight");
const { indexLineWalls, lineWallsSeen } = await import("../src/lib/battlemap/line-walls.ts");
const { computeFov, coverBetween, hasLineOfSight, hasLineOfSightBetween } = await import("../src/lib/battlemap/los.ts");
const { templateTiles } = await import("../src/lib/battlemap/template.ts");
const { tileIndex } = await import("../src/lib/battlemap/types.ts");
const { buildPlayerMapView } = await import("../src/lib/battlemap/view.ts");
const { getActiveBoard } = await import("../src/lib/db/encounters.ts");
const { getBattleMapForEncounter, getTokenByRef, placeToken, setBattleMapLineWalls } = await import("../src/lib/db/battle-maps.ts");
const { createPreparedMap } = await import("../src/lib/db/prepared-maps.ts");
const { openSceneOnPreparedMap } = await import("../src/lib/dm/map-library.ts");
const { squareLight } = await import("../src/lib/dm/square-light.ts");

const at = (x, y) => ({ x, y });
const wall = (ax, ay, bx, by) => ({ a: at(ax, ay), b: at(bx, by), kind: "wall" });
const door = (ax, ay, bx, by, state) => ({ a: at(ax, ay), b: at(bx, by), kind: "door", ...(state ? { door: state } : {}) });
const windowed = (ax, ay, bx, by) => ({ a: at(ax, ay), b: at(bx, by), kind: "window" });

const W = 10;
const H = 6;
const FLOOR = ".".repeat(W * H);
const cell = (x, y) => tileIndex(W, x, y);
const index = (...lines) => indexLineWalls(lines, W, H);
const split = (opening) => [wall(5, 0, 5, 2), opening, wall(5, 3, 5, 6)];
const looks = (walls, from, to) => hasLineOfSight(FLOOR, W, from.x, from.y, to.x, to.y, walls);

await test("sight stops at a wall and a shut door, and passes a window and an open one", () => {
  const through = (opening) => looks(index(...split(opening)), at(2, 2), at(7, 2));
  assert.equal(through(door(5, 2, 5, 3)), false);
  assert.equal(through(door(5, 2, 5, 3, "locked")), false);
  assert.equal(through(door(5, 2, 5, 3, "secret")), false);
  assert.equal(through(door(5, 2, 5, 3, "open")), true);
  assert.equal(through(windowed(5, 2, 5, 3)), true);
});

await test("whoever is seen sees back, whatever the walls", () => {
  const walls = index(wall(3, 0, 6, 4), wall(7, 6, 5, 3), wall(2, 5, 4, 3.5), wall(8, 1, 8, 4));
  for (let a = 0; a < W * H; a += 1) {
    for (let b = a + 1; b < W * H; b += 1) {
      const p = at(a % W, Math.floor(a / W));
      const q = at(b % W, Math.floor(b / W));
      assert.equal(looks(walls, p, q), looks(walls, q, p), `${JSON.stringify(p)} and ${JSON.stringify(q)}`);
    }
  }
});

await test("the fog opens to what is in sight and no farther", () => {
  const seen = computeFov(FLOOR, W, H, 2, 2, 10, index(...split(door(5, 2, 5, 3))));
  assert.ok(seen.has(cell(4, 0)) && seen.has(cell(4, 5)));
  for (let y = 0; y < H; y += 1) {
    assert.ok(!seen.has(cell(5, y)), `(5,${y})`);
  }
});

await test("a wall end between two creatures is cover, and a window is none", () => {
  const cover = (walls, from, to) => coverBetween(FLOOR, W, H, from.x, from.y, to.x, to.y, walls);
  assert.equal(cover(null, at(2, 2), at(7, 2)), 0);
  assert.ok(cover(index(wall(5, 0, 5, 2.5)), at(2, 2), at(7, 2)) > 0);
  assert.equal(cover(index(...split(windowed(5, 0, 5, 6)).slice(1, 2)), at(2, 2), at(7, 2)), 0);
});

await test("a wide creature squeezed along a wall is not there past it", () => {
  const walls = index(wall(0, 3, 10, 3));
  const space = [at(4, 2), at(5, 2), at(4, 3), at(5, 3)];
  assert.equal(hasLineOfSightBetween(FLOOR, W, space, [at(4, 5)], walls), false);
  assert.equal(hasLineOfSightBetween(FLOOR, W, space, [at(4, 0)], walls), true);
});

await test("a blast stays in the room it is set off in", () => {
  const tiles = templateTiles({ terrain: FLOOR, width: W, height: H, lineWalls: split(door(5, 2, 5, 3)) }, { shape: "sphere", origin: at(4, 2), target: at(4, 2), sizeFeet: 20 });
  assert.ok(tiles.includes(cell(2, 2)) && !tiles.some((tile) => tile % W >= 5));
});

await test("a player is sent only the stretches of line beside squares they have explored", () => {
  const long = [wall(0, 3, 10, 3)];
  const explored = new Set([cell(2, 2), cell(3, 2)]);
  assert.deepEqual(lineWallsSeen(long, explored, W, H), [wall(2, 3, 4, 3)]);
  assert.deepEqual(lineWallsSeen(long, new Set([cell(2, 0)]), W, H), []);
  const slant = lineWallsSeen([wall(0, 0, 6, 6)], new Set([cell(2, 2)]), W, H);
  assert.deepEqual(slant, [wall(2, 2, 3, 3)]);
});

await test("a secret door is sent as the wall it seems to be, with nothing to tell it by", () => {
  const all = new Set(Array.from({ length: W * H }, (_, i) => i));
  const sent = lineWallsSeen(split(door(5, 2, 5, 3, "secret")), all, W, H);
  assert.deepEqual(sent, [wall(5, 0, 5, 3), wall(5, 3, 5, 6)]);
  assert.deepEqual(lineWallsSeen([door(5, 2, 5, 3, "secret"), door(1, 1, 2, 1), wall(8, 0, 8, 2)], all, W, H).map((line) => line.kind), ["wall", "wall", "door"]);
  assert.deepEqual(lineWallsSeen([door(5, 2, 5, 3, "locked")], all, W, H), [door(5, 2, 5, 3, "closed")]);
});

const world = await openWorld({ gameSettings: { dmMode: "human" } });
const { campaignId, owner } = world;
const player = world.addUser("player");
const hero = world.addHero({ user: player });
const second = world.addUser("second");
world.addHero({ user: second, name: "Brakk" });
const moveRoute = await world.route("campaigns/[campaignId]/battle-map/move");
const rooms = split(door(5, 2, 5, 3));
const prepared = createPreparedMap({ campaignId, name: "Two rooms", width: W, height: H, terrain: FLOOR, ambient: "dark", theme: "interior", lights: [{ x: 7, y: 2, brightRadius: 4, dimRadius: 8 }], lineWalls: rooms });
assert.ok(openSceneOnPreparedMap(world.campaign(), prepared.id, "Two rooms").ok);
const onTable = () => getBattleMapForEncounter(getActiveBoard(campaignId).id);
const token = () => getTokenByRef(onTable().id, hero.id);
const view = () => buildPlayerMapView(campaignId, player.id);
placeToken(token().id, 4, 2);

await test("a lamp in the next room lights nothing here until the door is open", () => {
  assert.equal(squareLight(onTable(), at(4, 2)), "dark");
  assert.equal(squareLight(onTable(), at(5, 2)), "bright");
});

await test("the room beyond stays unknown until the hero walks through its door", async () => {
  const before = view();
  assert.ok([...Array(H).keys()].every((y) => before.terrain[cell(7, y)] === " "));
  assert.ok(before.lineWalls.length > 0);
  assert.ok(before.lineWalls.every((line) => line.a.x === 5 && line.b.x === 5), JSON.stringify(before.lineWalls));
  world.signIn({ id: player.id });
  const response = await moveRoute.POST(
    new Request("http://local/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x: 5, y: 2 }) }),
    { params: Promise.resolve({ campaignId }) },
  );
  assert.equal(response.status, 200, await response.clone().text());
  const after = view();
  assert.ok(after.terrain[cell(7, 2)] !== " ");
  assert.equal(after.lineWalls.find((line) => line.kind === "door").door, "open");
});

await test("the light is worked out afresh when a door shuts", () => {
  placeToken(token().id, 2, 2);
  assert.equal(squareLight(onTable(), at(4, 2)), "bright");
  assert.ok(view().visible.includes(cell(4, 2)));
  setBattleMapLineWalls(onTable().id, rooms);
  const shut = view().visible;
  assert.ok(!shut.includes(cell(7, 2)));
});

await test("the GM still has every line as it is drawn", () => {
  setBattleMapLineWalls(onTable().id, split(door(5, 2, 5, 3, "secret")));
  assert.equal(buildPlayerMapView(campaignId, owner.id, { fullVision: true }).lineWalls[1].door, "secret");
  assert.ok(view().lineWalls.every((line) => line.kind === "wall"));
});

await finish();
