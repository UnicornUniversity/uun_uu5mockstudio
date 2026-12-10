import test from "node:test";
import assert from "node:assert/strict";
import { unstack } from "../src/renderer/arrange.js";

const D = { w: 1440, h: 900 };

test("a screen saved on top of another one is moved to the right of all", () => {
  assert.deepEqual(unstack({ "a.html": { x: 0, y: 0, ...D }, "b.html": { x: -0.5, y: -0.6, ...D } }), [["b.html", 1560, -0.6]]);
});

test("screens side by side or barely touching stay where they are", () => {
  assert.deepEqual(unstack({ "a.html": { x: 0, y: 0, ...D }, "b.html": { x: 1560, y: 0, ...D }, "c.html": { x: 1300, y: 800, ...D } }), []);
});

test("a stack of three ends up in a row", () => {
  assert.deepEqual(unstack({ "a.html": { x: 0, y: 0, ...D }, "b.html": { x: 0, y: 0, ...D }, "c.html": { x: 0, y: 0, ...D } }), [["b.html", 1560, 0], ["c.html", 3120, 0]]);
});
