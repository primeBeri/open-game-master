// Walls kept as the lines an imported map drew (src/lib/battlemap/line-walls.ts).
// Creatures still stand on squares; what these pin is that a line stops a step
// and a look at any angle, and that nothing slips past where lines meet, run
// along the grid, or stand beside a door.
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/register-alias.mjs", import.meta.url);

const { indexLineWalls, sightClear, stepClear } = await import("../src/lib/battlemap/line-walls.ts");

let passed = 0;
function test(name, fn) {
  try {
    fn();
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  }
  passed += 1;
}

const SIZE = 12;
const at = (x, y) => ({ x, y });
const line = (ax, ay, bx, by, kind = "wall", door) => ({ a: at(ax, ay), b: at(bx, by), kind, ...(door ? { door } : {}) });
const board = (lines, width = SIZE, height = SIZE) => indexLineWalls(lines, width, height);
const steps = (walls, a, b) => stepClear(walls, at(...a), at(...b));
const sees = (walls, a, b) => sightClear(walls, at(...a), at(...b));
// A closed outline, corner to corner.
const outline = (points, kind = "wall") => points.map((point, i) => ({ a: point, b: points[(i + 1) % points.length], kind }));

test("a board with no lines stops nothing", () => {
  const walls = board([]);
  assert.equal(steps(walls, [2, 2], [3, 3]), true);
  assert.equal(sees(walls, [0, 0], [11, 11]), true);
});

test("a wall between two squares stops the step and the look, and takes neither square", () => {
  const walls = board([line(5, 0, 5, 12)]);
  assert.equal(steps(walls, [4, 3], [5, 3]), false);
  assert.equal(steps(walls, [4, 3], [5, 4]), false, "nor on the diagonal");
  assert.equal(sees(walls, [4, 3], [5, 3]), false, "standing right against it");
  assert.equal(sees(walls, [0, 3], [11, 8]), false);
  assert.equal(steps(walls, [4, 3], [4, 4]), true, "along its near face");
  assert.equal(steps(walls, [5, 3], [5, 4]), true, "along its far face");
  assert.equal(sees(walls, [4, 0], [4, 11]), true, "down its face");
});

test("a slanted wall stops a step across it and leaves a passage one square wide beside it", () => {
  // Two walls either side of the diagonal the squares (1,1) to (9,9) run down.
  const walls = board([line(1, 0, 11, 10), line(0, 1, 10, 11)]);
  for (let i = 1; i < 9; i += 1) {
    assert.equal(steps(walls, [i, i], [i + 1, i + 1]), true, `down the passage from ${i}`);
    assert.equal(steps(walls, [i, i], [i + 1, i - 1]), false, `out through the upper wall at ${i}`);
    assert.equal(steps(walls, [i, i], [i - 1, i + 1]), false, `out through the lower wall at ${i}`);
  }
  assert.equal(sees(walls, [1, 1], [9, 9]), true);
  assert.equal(sees(walls, [5, 5], [8, 2]), false);
});

test("no step or look slips through where two walls meet at a corner", () => {
  const walls = board([line(5, 5, 5, 12), line(5, 5, 12, 5)]);
  assert.equal(steps(walls, [4, 4], [5, 5]), false);
  assert.equal(sees(walls, [4, 4], [5, 5]), false);
  assert.equal(sees(walls, [2, 2], [8, 8]), false);
});

test("a wall down the middle of a row is touched from both sides, so nobody crosses it there", () => {
  const walls = board([line(0, 5.5, 12, 5.5)]);
  assert.equal(steps(walls, [3, 4], [3, 5]), false);
  assert.equal(steps(walls, [3, 5], [3, 6]), false);
  assert.equal(sees(walls, [3, 4], [3, 6]), false);
});

test("a window is seen through, not walked through", () => {
  const walls = board([line(5, 0, 5, 12, "window")]);
  assert.equal(sees(walls, [4, 3], [5, 3]), true);
  assert.equal(steps(walls, [4, 3], [5, 3]), false);
});

test("a door: open lets both by, closed lets a walker by and no look, locked and secret stop both", () => {
  const withDoor = (door) => board([line(5, 0, 5, 3), line(5, 3, 5, 4, "door", door), line(5, 4, 5, 12)]);
  const answers = (door) => [steps(withDoor(door), [4, 3], [5, 3]), sees(withDoor(door), [4, 3], [5, 3])];
  assert.deepEqual(answers("open"), [true, true]);
  assert.deepEqual(answers("closed"), [true, false]);
  assert.deepEqual(answers("locked"), [false, false]);
  assert.deepEqual(answers("secret"), [false, false]);
  assert.deepEqual(answers(undefined), [true, false], "a door that says nothing is closed");
  assert.equal(steps(withDoor("open"), [4, 2], [5, 3]), false, "the frame still stops a step that clips it");
});

test("lines that run off the board, or lie wholly off it, are read without fault", () => {
  const walls = board([line(5, -40, 5, 900), line(-9, -9, -3, -3), line(20, 20, 90, 20)]);
  assert.equal(steps(walls, [4, 0], [5, 0]), false);
  assert.equal(sees(walls, [4, 11], [5, 11]), false);
  assert.equal(steps(walls, [0, 0], [1, 1]), true);
});

// A repeatable run of numbers, so a failure can be run again.
function dice(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function inside(points, x, y) {
  let within = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) within = !within;
  }
  return within;
}

test("300 closed houses at any angle: no step in or out, nothing inside seen from outside, and a look is the same both ways", () => {
  const roll = dice(20261231);
  let across = 0;
  let within = 0;
  for (let house = 0; house < 300; house += 1) {
    const corners = 3 + Math.floor(roll() * 6);
    const centre = at(4 + roll() * 4, 4 + roll() * 4);
    const turn = roll() * Math.PI;
    // Every third house sits on whole and half squares, where a wall runs
    // through the very points a look is measured between.
    const round = house % 3 === 0 ? (value) => Math.round(value * 2) / 2 : (value) => value;
    const points = Array.from({ length: corners }, (_, i) => {
      const angle = turn + (i / corners) * Math.PI * 2;
      const reach = 1.5 + roll() * 3;
      return at(round(centre.x + Math.cos(angle) * reach), round(centre.y + Math.sin(angle) * reach));
    });
    const walls = board(outline(points));
    const isIn = (x, y) => inside(points, x + 0.5, y + 0.5);
    for (let look = 0; look < 200; look += 1) {
      const a = at(Math.floor(roll() * SIZE), Math.floor(roll() * SIZE));
      const b = at(Math.floor(roll() * SIZE), Math.floor(roll() * SIZE));
      const seen = sightClear(walls, a, b);
      assert.equal(seen, sightClear(walls, b, a), `house ${house}: ${JSON.stringify([a, b])} both ways`);
      if (isIn(a.x, a.y) !== isIn(b.x, b.y)) {
        across += 1;
        assert.equal(seen, false, `house ${house}: ${JSON.stringify([a, b])} through ${JSON.stringify(points)}`);
      } else if (seen) {
        within += 1;
      }
    }
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE - 1; x += 1) {
        for (const dy of [-1, 0, 1]) {
          if (y + dy < 0 || y + dy >= SIZE || isIn(x, y) === isIn(x + 1, y + dy)) continue;
          assert.equal(stepClear(walls, at(x, y), at(x + 1, y + dy)), false, `house ${house}: step ${x},${y} to ${x + 1},${y + dy}`);
        }
      }
    }
  }
  // So the check cannot pass by blocking everything, or by never crossing.
  assert.ok(across > 3000, `${across} looks across a wall`);
  assert.ok(within > 10000, `${within} looks that met none`);
});

test("asking only the lines near a look gives the answer asking all of them would", () => {
  const roll = dice(7);
  const spot = () => at(roll() * 60, roll() * 40);
  const lines = Array.from({ length: 80 }, () => {
    const a = spot();
    return { a, b: at(a.x + roll() * 8 - 4, a.y + roll() * 8 - 4), kind: "wall" };
  });
  const all = board(lines, 60, 40);
  const each = lines.map((entry) => board([entry], 60, 40));
  let clear = 0;
  for (let i = 0; i < 3000; i += 1) {
    const from = at(Math.floor(roll() * 59), Math.floor(roll() * 39));
    const to = at(from.x + 1, from.y + Math.floor(roll() * 2));
    const answer = stepClear(all, from, to);
    assert.equal(answer, each.every((one) => stepClear(one, from, to)), JSON.stringify([from, to]));
    if (answer) clear += 1;
  }
  assert.ok(clear > 1000 && clear < 3000, `${clear} clear of 3000`);
});

console.log(`line walls: ${passed} passed`);
