// Line walls and the AI GM: what the board's text says of them, and a file's
// lights burning at the very point the file drew them.
import assert from "node:assert/strict";
import { openWorld } from "./lib/enforce-world.mjs";
import { suite } from "./lib/enforce-harness.mjs";

await openWorld();
const { test, finish } = suite("test-line-walls-gm");
const { serializeMapForPrompt } = await import("../src/lib/battlemap/serialize.ts");
const { distancesFrom } = await import("../src/lib/dm/token-rules.ts");
const { parseUvtt } = await import("../src/lib/battlemap/uvtt.ts");
const { lightCentre, normalizeLights } = await import("../src/lib/battlemap/lights.ts");
const { litTiles } = await import("../src/lib/battlemap/los.ts");

const at = (x, y) => ({ x, y });
const wall = (ax, ay, bx, by) => ({ a: at(ax, ay), b: at(bx, by), kind: "wall" });
const door = (ax, ay, bx, by, state) => ({ a: at(ax, ay), b: at(bx, by), kind: "door", ...(state ? { door: state } : {}) });
const token = (id, kind, x, y) => ({ id, refId: id, kind, name: id, x, y, movement: "walk", lightRadius: 0, lightDimRadius: 0 });

const tokens = [token("Brom", "pc", 3, 1), token("Goblin", "enemy", 4, 1), token("Wolf", "enemy", 1, 1)];
const map = (lineWalls) => ({ terrain: ".".repeat(48), width: 8, height: 6, ambient: "bright", lights: [], lineWalls });
const split = [wall(4, 0, 4, 3), door(4, 3, 4, 4), wall(4, 4, 4, 6)];

await test("the text of a map with no lines is what it always was", () => {
  const text = serializeMapForPrompt(map([]), tokens);
  assert.equal(text, serializeMapForPrompt(map(undefined), tokens));
  assert.doesNotMatch(text, /line/i);
});

await test("the GM is told that the walls are lines, and that a wall parts two who stand side by side", () => {
  const text = serializeMapForPrompt(map(split), tokens);
  assert.match(text, /walls of this map are lines between squares/);
  assert.match(text, /Goblin ADJACENT \(melee range, 5 ft\), WALL BETWEEN/);
  assert.doesNotMatch(text, /Wolf 10 ft, WALL/);
});

await test("each door is named by the two squares it joins and how it stands", () => {
  const text = serializeMapForPrompt(map([...split, door(6, 2, 7, 2, "locked"), door(6, 4, 7, 4, "secret"), door(1, 3, 2, 3, "open")]), tokens);
  assert.match(text, /\(3,3\)-\(4,3\) closed/);
  assert.match(text, /\(6,1\)-\(6,2\) locked/);
  assert.match(text, /\(6,3\)-\(6,4\) secret/);
  assert.match(text, /\(1,2\)-\(1,3\) open/);
});

await test("an opened door lets the two see each other", () => {
  const faced = [token("Brom", "pc", 3, 3), token("Goblin", "enemy", 4, 3)];
  const between = (state) => /ft\), WALL BETWEEN/.test(serializeMapForPrompt(map([split[0], door(4, 3, 4, 4, state), split[2]]), faced));
  assert.deepEqual([between("closed"), between("open")], [true, false]);
});

await test("the ranges after a move say who is behind a wall", () => {
  assert.match(distancesFrom(tokens, tokens[0], at(3, 2), map(split)).distancesNow, /Goblin .*WALL BETWEEN/);
  assert.doesNotMatch(distancesFrom(tokens, tokens[0], at(3, 2), map([])).distancesNow, /WALL/);
});

const file = {
  resolution: { map_size: at(8, 8) },
  line_of_sight: [[at(4, 0), at(4, 8)]],
  lights: [{ position: at(4.3, 7.8), range: 3 }],
};

await test("a light keeps the exact point its file gives, on a map whose walls stay lines", () => {
  const [light] = parseUvtt(file, { lineWalls: true }).map.lights;
  assert.deepEqual(light, { x: 4, y: 7, brightRadius: 3, dimRadius: 6, spot: at(4.3, 7.8) });
  assert.deepEqual(lightCentre(light), at(4.3, 7.8));
  assert.deepEqual(parseUvtt(file).map.lights, [{ x: 4, y: 7, brightRadius: 3, dimRadius: 6 }]);
  assert.deepEqual(lightCentre({ x: 4, y: 7 }), at(4.5, 7.5));
});

await test("a light's point is kept through a clean-up, and dropped once the light is moved off it", () => {
  const light = { x: 4, y: 7, brightRadius: 3, dimRadius: 6, spot: at(4.3, 7.8) };
  assert.deepEqual(normalizeLights([light], 8, 8), [light]);
  assert.equal("spot" in normalizeLights([{ ...light, x: 5 }], 8, 8)[0], false);
  assert.equal("spot" in normalizeLights([{ ...light, spot: { x: "4", y: null } }], 8, 8)[0], false);
});

await test("a light shines from its own point, not from the middle of its square", () => {
  // A wall cuts the light's square: its point lies on the west side.
  const cut = map([wall(4.5, 0, 4.5, 6)]);
  const lit = (spot) => litTiles(cut, [], [{ x: 4, y: 3, brightRadius: 2, dimRadius: 4, ...(spot ? { spot } : {}) }]);
  const square = (x, y) => y * 8 + x;
  assert.deepEqual([lit(at(4.2, 3.5)).has(square(2, 3)), lit(at(4.2, 3.5)).has(square(6, 3))], [true, false]);
  assert.deepEqual([lit(at(4.8, 3.5)).has(square(2, 3)), lit(at(4.8, 3.5)).has(square(6, 3))], [false, true]);
});

await test("a torch drawn on the wall itself still lights the room", () => {
  const lit = litTiles(map([wall(4, 0, 4, 6)]), [], [{ x: 4, y: 3, brightRadius: 2, dimRadius: 4, spot: at(4, 3.5) }]);
  assert.ok(lit.has(3 * 8 + 6));
});

await finish();
