import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadQueue, saveQueue, mayContinue, canEdit, isFull } from "../src/renderer/chatQueue.js";

const item = (o = {}) => ({ id: "1", chatId: "c", prompt: "x", imgs: [], docs: [], pages: null, chips: [], brief: null, plan: false, ...o });

test("the queue is remembered without the data of the pictures", () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  try {
    const q = item({ imgs: [{ name: "a.png", thumb: "t", data: "AAAA" }], chips: [{ ref: 1, shot: { data: "BBBB" }, shotPath: "p.png" }] });
    assert.equal(canEdit({ ...q, chips: [] }), true);
    saveQueue([q]);
    const [back] = loadQueue();
    assert.ok(!mem.get("uu5studio.queue").includes("AAAA") && !mem.get("uu5studio.queue").includes("BBBB"));
    assert.equal(back.chips[0].shotPath, "p.png");
    assert.equal(canEdit({ ...back, chips: [] }), false);
    mem.set("uu5studio.queue", "{broken"); assert.deepEqual(loadQueue(), []);
  } finally { delete globalThis.localStorage; }
});

test("the next message goes by itself unless a plan waits or the request failed", () => {
  const go = (last, next = item()) => mayContinue([{ kind: "user" }, last, { kind: "usage" }], next);
  assert.equal(go({ kind: "ai" }), true);
  assert.equal(go({ kind: "ai" }, null), false);
  assert.equal(go({ kind: "err" }), false);
  assert.equal(mayContinue([], item()), false);
  assert.equal(go({ kind: "plan", state: "proposed" }), false);
  assert.equal(go({ kind: "plan", state: "proposed" }, item({ plan: true })), true);
  assert.equal(go({ kind: "plan", state: "approved" }), true);
});

test("the queue has a limit for each conversation", () => {
  const list = Array.from({ length: 20 }, () => item());
  assert.deepEqual([isFull(list, "c"), isFull(list, "d")], [true, false]);
});

test("the next message waits until the agent is free, not only for its last event", async () => {
  const src = await readFile(new URL("../src/renderer/renderer.js", import.meta.url), "utf8");
  assert.match(src, /async function continueQueue\(\) \{[\s\S]{0,200}await window\.studio\.sendDone\(\)/);
});
