// Line walls and movement: what a step may cross, on the pure searches and at
// the table, and the doors a walk or the GM's tap changes. What the lines do to
// sight is test-line-walls-sight.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-line-walls-move");
const { indexLineWalls, lineWallsOf, openCrossedDoors, turnLineDoor } = await import("../src/lib/battlemap/line-walls.ts");
const { findPath, reachableTiles, squeezedAt } = await import("../src/lib/battlemap/movement.ts");
const { tileIndex } = await import("../src/lib/battlemap/types.ts");
const { rulerFor } = await import("../src/lib/battlemap/board-move.ts");
const { buildPlayerMapView } = await import("../src/lib/battlemap/view.ts");
const { getActiveBoard } = await import("../src/lib/db/encounters.ts");
const { getBattleMapForEncounter, getTokenByRef, placeToken, setBattleMapLineWalls } = await import("../src/lib/db/battle-maps.ts");
const { createPreparedMap, getPreparedMap } = await import("../src/lib/db/prepared-maps.ts");
const { openSceneOnPreparedMap } = await import("../src/lib/dm/map-library.ts");

const at = (x, y) => ({ x, y });
const wall = (ax, ay, bx, by) => ({ a: at(ax, ay), b: at(bx, by), kind: "wall" });
const door = (ax, ay, bx, by, state) => ({ a: at(ax, ay), b: at(bx, by), kind: "door", ...(state ? { door: state } : {}) });

const W = 10;
const H = 6;
const FLOOR = ".".repeat(W * H);
const NOBODY = new Set();
const reach = (lines, from, footprint = 1, extra = {}) =>
  reachableTiles(FLOOR, W, H, NOBODY, from, 40, footprint, false, { ...extra, lineWalls: indexLineWalls(lines, W, H) });
const has = (map, x, y) => map.has(tileIndex(W, x, y));

// Down the middle at x = 5, with a one-square opening on row 2.
const split = (opening = []) => [wall(5, 0, 5, 2), ...opening, wall(5, 3, 5, 6)];

await test("a wall drawn between squares stops a walk, and the gap in it lets one through", () => {
  const shut = reach([wall(5, 0, 5, 6)], at(1, 2));
  assert.ok(has(shut, 4, 2) && !has(shut, 5, 2));
  assert.ok(has(reach(split(), at(1, 2)), 8, 2));
});

await test("a slanted wall cannot be crossed anywhere, corner to corner included", () => {
  const slant = reach([wall(2, 0, 8, 6)], at(1, 4));
  for (let y = 0; y < H; y += 1) {
    assert.ok(!has(slant, y + 4, y), `(${y + 4},${y}) is beyond the slant`);
  }
  assert.ok(has(slant, 4, 5));
});

await test("a one-square passage between two walls is walkable end to end", () => {
  const path = findPath(FLOOR, W, H, NOBODY, at(0, 2), at(9, 2), 1, false, { lineWalls: indexLineWalls([wall(0, 2, 10, 2), wall(0, 3, 10, 3)], W, H) });
  assert.equal(path.length, 9);
  assert.ok(path.every((step) => step.y === 2));
});

await test("a closed door is walked through; a locked or secret one and a window are not", () => {
  const through = (line) => has(reach(split([line]), at(1, 2)), 8, 2);
  assert.ok(through(door(5, 2, 5, 3)));
  assert.ok(through(door(5, 2, 5, 3, "open")));
  assert.ok(!through(door(5, 2, 5, 3, "locked")));
  assert.ok(!through(door(5, 2, 5, 3, "secret")));
  assert.ok(!through({ a: at(5, 2), b: at(5, 3), kind: "window" }));
});

await test("a creature two squares wide needs the room, or squeezes at double cost", () => {
  assert.ok(!has(reach(split(), at(1, 2), 2), 6, 2));
  const squeezing = reach(split(), at(1, 2), 2, { squeeze: true });
  assert.ok(has(squeezing, 6, 2));
  const wide = [wall(5, 0, 5, 1), wall(5, 3, 5, 6)];
  assert.ok(has(reach(wide, at(1, 1), 2), 6, 1));
  assert.equal(squeezedAt(FLOOR, W, H, NOBODY, at(4, 2), 2, indexLineWalls(split(), W, H)), true);
  assert.equal(squeezedAt(FLOOR, W, H, NOBODY, at(1, 2), 2, indexLineWalls(split(), W, H)), false);
});

await test("a map with no lines has none to ask", () => {
  assert.equal(lineWallsOf({ lineWalls: [], width: W, height: H }), null);
  assert.deepEqual([...reachableTiles(FLOOR, W, H, NOBODY, at(1, 2), 3, 1, false, { lineWalls: null })], [...reachableTiles(FLOOR, W, H, NOBODY, at(1, 2), 3)]);
});

await test("only a closed door the walk crosses opens", () => {
  const lines = split([door(5, 2, 5, 3)]);
  assert.equal(openCrossedDoors(lines, [at(2, 2), at(3, 2), at(4, 2)]), null);
  const opened = openCrossedDoors(lines, [at(4, 2), at(5, 2)]);
  assert.deepEqual(opened.lines[1], door(5, 2, 5, 3, "open"));
  assert.deepEqual(opened.opened, [door(5, 2, 5, 3, "open")]);
  assert.equal(openCrossedDoors(opened.lines, [at(4, 2), at(5, 2)]), null);
  assert.equal(openCrossedDoors(split([door(5, 2, 5, 3, "locked")]), [at(4, 2), at(5, 2)]), null);
});

await test("a tap beside a door walks it round, and one nowhere near a door says so", () => {
  let lines = split([door(5, 2, 5, 3)]);
  const states = [];
  for (let i = 0; i < 4; i += 1) {
    const turned = turnLineDoor(lines, i % 2 ? at(5, 2) : at(4, 2));
    states.push(turned.state);
    lines = turned.lines;
  }
  assert.deepEqual(states, ["open", "locked", "secret", "closed"]);
  assert.equal(turnLineDoor(lines, at(1, 1)), null);
});

const world = await openWorld({ gameSettings: { dmMode: "human" } });
const { campaignId, owner } = world;
const player = world.addUser("player");
const hero = world.addHero({ user: player });
const second = world.addUser("second");
world.addHero({ user: second, name: "Brakk" });
const post = async (route, user, body, extra = {}) => {
  world.signIn({ id: user.id });
  const response = await route(
    new Request("http://local/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ campaignId, ...extra }) },
  );
  return { status: response.status, body: await response.json() };
};
const moveRoute = await world.route("campaigns/[campaignId]/battle-map/move");
const paintRoute = await world.route("campaigns/[campaignId]/dm/map-studio/paint");
const libraryRoute = await world.route("campaigns/[campaignId]/dm/maps/[mapId]");

const prepared = createPreparedMap({
  campaignId, name: "Two rooms", width: W, height: H, terrain: FLOOR, ambient: "bright", theme: "interior",
  lineWalls: [...split([door(5, 2, 5, 3)]), wall(8, 0, 8, 2), door(8, 2, 8, 3, "locked"), wall(8, 3, 8, 6)],
});
assert.ok(openSceneOnPreparedMap(world.campaign(), prepared.id, "Two rooms").ok);
const onTable = () => getBattleMapForEncounter(getActiveBoard(campaignId).id);
const token = () => getTokenByRef(onTable().id, hero.id);
const doorAt = (x) => onTable().lineWalls.find((line) => line.kind === "door" && line.a.x === x);
const stand = (x, y) => placeToken(token().id, x, y);
const walk = (x, y) => post(moveRoute.POST, player, { x, y });
const tap = (x, y) => post(paintRoute.PATCH ?? paintRoute.POST, owner, { door: { x, y } });

await test("the board lights no square past a locked door, and the walk there is refused", async () => {
  stand(6, 2);
  const view = buildPlayerMapView(campaignId, player.id);
  assert.ok(view.reachable.includes(tileIndex(W, 7, 2)) && !view.reachable.includes(tileIndex(W, 8, 2)));
  const refused = await walk(8, 2);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /locked/);
  assert.deepEqual([token().x, token().y], [6, 2]);
});

await test("walking through a closed door opens it for good", async () => {
  stand(3, 2);
  assert.equal(doorAt(5).door ?? "closed", "closed");
  const made = await walk(6, 2);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(doorAt(5).door, "open");
  assert.equal(doorAt(8).door, "locked");
  assert.deepEqual(getPreparedMap(campaignId, prepared.id).lineWalls[1], door(5, 2, 5, 3), "the drawer's copy is untouched");
});

await test("the GM's tap opens, locks, hides and closes a door on the live board", async () => {
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    const answer = await tap(7, 2);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    seen.push(answer.body.door);
  }
  assert.deepEqual(seen, ["secret", "closed", "open", "locked"]);
  assert.equal(doorAt(8).door, "locked");
  await tap(7, 2);
  await tap(7, 2);
  await tap(7, 2);
  stand(6, 2);
  assert.equal((await walk(8, 2)).status, 200);
});

await test("a tap away from every door is refused, as it is on a painted map", async () => {
  assert.equal((await tap(1, 0)).status >= 400, true);
});

await test("a door is set the same way on the map in the drawer", async () => {
  world.signIn({ id: owner.id });
  const response = await libraryRoute.PATCH(
    new Request("http://local/", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ door: { x: 4, y: 2 } }) }),
    { params: Promise.resolve({ campaignId, mapId: prepared.id }) },
  );
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(getPreparedMap(campaignId, prepared.id).lineWalls[1].door, "open");
});

await test("the ruler on the GM's board goes round a wall, not through it", () => {
  setBattleMapLineWalls(onTable().id, [wall(5, 0, 5, 5)]);
  stand(4, 0);
  const view = buildPlayerMapView(campaignId, owner.id, { fullVision: true });
  const ruler = rulerFor(view, view.tokens.find((entry) => entry.refId === hero.id).id, at(5, 0), false);
  assert.ok(ruler.path.length > 8, JSON.stringify(ruler));
});

await finish();
