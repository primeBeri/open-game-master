// Walls kept as lines, from the file to the GM's board: a Universal VTT import
// that asks for them (src/lib/battlemap/uvtt-lines.ts), the column they are
// stored in on both map tables, and every way a map travels between the
// drawer and the table. The geometry itself is test-line-walls.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

const { test, finish } = suite("test-line-walls-import");
const { parseUvtt } = await import("../src/lib/battlemap/uvtt.ts");
const { LINE_WALL_MAX, normalizeLineWalls } = await import("../src/lib/battlemap/line-walls.ts");
const { buildPlayerMapView } = await import("../src/lib/battlemap/view.ts");
const { getActiveBoard } = await import("../src/lib/db/encounters.ts");
const { getBattleMapForEncounter } = await import("../src/lib/db/battle-maps.ts");
const { copyPreparedMaps, createPreparedMap, getPreparedMap, listPreparedMaps, updatePreparedMap } = await import("../src/lib/db/prepared-maps.ts");
const { captureBoardIntoLibrary, createLibraryMap, deployPreparedMap, openSceneOnPreparedMap } = await import("../src/lib/dm/map-library.ts");
const { fightOnSceneBoard } = await import("../src/lib/dm/moving-parts-fight.ts");
const { exportWorkshopBundle } = await import("../src/lib/db/workshop-bundle.ts");
const { createWorkshop } = await import("../src/lib/db/workshops.ts");

const at = (x, y) => ({ x, y });

// A house with one slanted wall, a door and a window, drawn the way exporters
// write one: the wall stops at each opening, which is listed on its own.
const house = () => ({
  resolution: { map_origin: at(10, 20), map_size: at(12, 10) },
  line_of_sight: [
    [at(14, 22), at(12, 22), at(12, 28), at(15, 28)],
    [at(16, 28), at(20, 28), at(17, 22), at(15, 22)],
  ],
  portals: [
    { position: at(14.5, 22), bounds: [at(14, 22), at(15, 22)], closed: true },
    { position: at(15.5, 28), bounds: [at(15, 28), at(16, 28)], closed: false },
  ],
});
const keep = (file) => parseUvtt(file, { lineWalls: true });
const kinds = (lines) => lines.reduce((sum, line) => ({ ...sum, [line.kind]: (sum[line.kind] ?? 0) + 1 }), {});

await test("the lines are kept as drawn, moved onto the board, and fill no square", () => {
  const { map } = keep(house());
  assert.deepEqual(kinds(map.lineWalls), { wall: 6, door: 1, window: 1 });
  assert.equal(map.terrain, ".".repeat(120));
  assert.ok(map.lineWalls.some((line) => line.a.x === 10 && line.a.y === 8 && line.b.x === 7 && line.b.y === 2), "the slanted wall");
  const door = map.lineWalls.find((line) => line.kind === "door");
  assert.deepEqual([door.a, door.b], [at(4, 2), at(5, 2)]);
});

await test("an import that does not ask converts as it always did", () => {
  const { map } = parseUvtt(house());
  assert.equal(map.lineWalls, undefined);
  assert.ok(map.terrain.includes("#") && map.terrain.includes("+"));
});

await test("a line end that nearly meets another is joined to it, and one well short is not", () => {
  const drawn = (gap) => ({ resolution: { map_size: at(8, 8) }, line_of_sight: [[at(1, 1), at(4 - gap, 1)], [at(4, 0), at(4, 6)]] });
  const joined = keep(drawn(0.05)).map.lineWalls;
  assert.equal(joined.length, 3);
  assert.deepEqual(joined[2], { a: at(3.95, 1), b: at(4, 1), kind: "wall" });
  assert.equal(keep(drawn(0.4)).map.lineWalls.length, 2);
  // Two ends that nearly meet each other are joined once, not twice.
  const corner = { resolution: { map_size: at(8, 8) }, line_of_sight: [[at(1, 1), at(3.95, 1)], [at(4, 1), at(4, 6)]] };
  assert.equal(keep(corner).map.lineWalls.length, 3);
});

await test("a wall drawn straight through a door is opened there", () => {
  const { map } = keep({
    resolution: { map_size: at(8, 8) },
    line_of_sight: [[at(1, 3), at(7, 3)], [at(4, 0), at(4, 3)]],
    portals: [{ bounds: [at(3, 3), at(4, 3)], closed: true }],
  });
  const along = map.lineWalls.filter((line) => line.kind === "wall" && line.a.y === 3 && line.b.y === 3);
  assert.deepEqual(along.map((line) => [line.a.x, line.b.x]), [[1, 3], [4, 7]]);
  assert.deepEqual(kinds(map.lineWalls), { wall: 3, door: 1 });
});

await test("an opening that names no ends is left out and said so", () => {
  const file = house();
  file.portals.push({ position: at(12, 25), closed: true });
  const { map } = keep(file);
  assert.equal(kinds(map.lineWalls).door, 1);
  assert.ok(map.notes.some((note) => /1 door or window/.test(note)), map.notes.join("\n"));
});

await test("lines off the board are dropped, and more than a map can hold are refused", () => {
  const file = house();
  file.line_of_sight.push([at(100, 100), at(105, 100)]);
  assert.equal(keep(file).map.lineWalls.length, 8);
  const scribble = Array.from({ length: LINE_WALL_MAX + 2 }, (_, i) => at(1 + (i % 2), 1));
  assert.match(keep({ resolution: { map_size: at(8, 8) }, line_of_sight: [scribble] }).error, /far more wall geometry/);
});

await test("a scribble that would hold the server up is refused, not worked through", () => {
  const spot = (i) => at(1 + ((i * 7919) % 1000) / 1000, 1 + ((i * 104729) % 997) / 997);
  const tangle = {
    resolution: { map_size: at(8, 8) },
    line_of_sight: Array.from({ length: 3900 }, (_, i) => [spot(i), spot(i + 4000)]),
    portals: Array.from({ length: 4000 }, (_, i) => ({ bounds: [spot(i + 9000), spot(i + 13000)] })),
  };
  assert.match(keep(tangle).error, /far more wall geometry/);
});

await test("what is read back from storage is only ever lines on the board", () => {
  const good = { a: at(1, 1), b: at(4.25, 3.5), kind: "wall" };
  const locked = { a: at(1, 1), b: at(1, 2), kind: "door", door: "locked" };
  const read = normalizeLineWalls(
    [good, locked, { ...locked, door: "ajar" }, { a: at(1, 1), b: at(1, 1), kind: "wall" }, { a: at(1, 1), b: at(NaN, 1), kind: "wall" }, { a: at(90, 1), b: at(95, 1), kind: "wall" }, { ...good, kind: "moat" }, null, "x"],
    10,
    10,
  );
  assert.deepEqual(read, [good, locked, { a: at(1, 1), b: at(1, 2), kind: "door" }]);
  assert.deepEqual(normalizeLineWalls({}, 10, 10), []);
});

const world = await openWorld({ gameSettings: { dmMode: "human" } });
const { campaignId, owner } = world;
const campaign = () => world.campaign();
const player = world.addUser("player");
world.addHero({ user: player });
const mapsRoute = await world.route("campaigns/[campaignId]/dm/maps");
async function importMap(name, extra) {
  world.signIn({ id: owner.id });
  const response = await mapsRoute.POST(
    new Request("http://local/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "import-uvtt", name, file: house(), ...extra }) }),
    { params: Promise.resolve({ campaignId }) },
  );
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return getPreparedMap(campaignId, body.map.id);
}
const onTable = () => getBattleMapForEncounter(getActiveBoard(campaignId).id);

const lined = await importMap("Lined", { lineWalls: true });
const squared = await importMap("Squared", {});
const lines = lined.lineWalls;

await test("the import keeps the lines in the drawer only when asked", () => {
  assert.equal(lines.length, 8);
  assert.deepEqual(squared.lineWalls, []);
});

await test("painting and renaming a map leaves its lines alone", () => {
  updatePreparedMap(campaignId, lined.id, { name: "Lined house", terrain: `#${lined.terrain.slice(1)}` });
  assert.deepEqual(getPreparedMap(campaignId, lined.id).lineWalls, lines);
});

await test("a scene opened on the map has its lines, and saving the board keeps them", () => {
  assert.ok(openSceneOnPreparedMap(campaign(), lined.id, "The house").ok);
  assert.deepEqual(onTable().lineWalls, lines);
  const saved = captureBoardIntoLibrary(campaign(), "Saved house");
  assert.deepEqual(saved.map.lineWalls, lines);
});

await test("the GM's board carries the lines; a player's, only those beside what they explored", () => {
  assert.deepEqual(buildPlayerMapView(campaignId, owner.id, { fullVision: true }).lineWalls, lines);
  const seen = buildPlayerMapView(campaignId, player.id);
  assert.ok(seen.lineWalls.length < lines.length + 1);
  assert.ok(seen.lineWalls.every((line) => line.kind !== "door" || ["open", "closed", undefined].includes(line.door)));
});

await test("a fight that breaks out on the scene keeps its lines", () => {
  const started = fightOnSceneBoard(campaign(), { monster: "goblin", at: at(6, 5), without: null, summary: "A goblin" });
  assert.ok(!("error" in started), JSON.stringify(started));
  assert.equal(getActiveBoard(campaignId).kind, "fight");
  assert.deepEqual(onTable().lineWalls, lines);
});

await test("putting another map on the table takes the old lines with it, and back again", () => {
  const blank = createLibraryMap(campaign(), { name: "Field", width: 12, height: 10, blank: "ground" }).map;
  assert.ok(deployPreparedMap(campaign(), blank.id).ok);
  assert.deepEqual(onTable().lineWalls, []);
  assert.ok(!("lineWalls" in buildPlayerMapView(campaignId, owner.id, { fullVision: true })));
  assert.ok(deployPreparedMap(campaign(), lined.id).ok);
  assert.deepEqual(onTable().lineWalls, lines);
});

await test("a library copied into another campaign brings the lines", async () => {
  const other = await openWorld({ gameSettings: { dmMode: "human" } });
  copyPreparedMaps(campaignId, other.campaignId);
  const copy = listPreparedMaps(other.campaignId).find((map) => map.name === "Lined house");
  assert.deepEqual(copy.lineWalls, lines);
});

await test("a shared workshop file cannot carry the lines yet, and the map's notes say so", () => {
  const workshop = createWorkshop(owner.id, { title: "Shelf" });
  const kept = createPreparedMap({ campaignId: workshop.id, name: "Lined", width: 12, height: 10, terrain: lined.terrain, ambient: "bright", theme: "interior", lineWalls: lines });
  createPreparedMap({ campaignId: workshop.id, name: "Plain", notes: "Mine.", width: 12, height: 10, terrain: lined.terrain, ambient: "bright", theme: "interior" });
  assert.equal(kept.lineWalls.length, 8);
  const { maps } = exportWorkshopBundle(workshop.id, { name: "Shelf", blurb: "x", inspiredBy: "x" }).bundle;
  assert.match(maps.find((map) => map.name === "Lined").notes, /walls.*lines.*not in this file/i);
  assert.equal(maps.find((map) => map.name === "Plain").notes, "Mine.");
});

await finish();
