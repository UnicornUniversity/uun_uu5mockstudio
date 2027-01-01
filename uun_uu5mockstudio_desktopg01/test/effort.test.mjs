import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { codexArgs } from "../src/main/codexService.mjs";
import { claudeModelOptions, codexModelOptions } from "../src/main/agents.mjs";
import { effortFor, effortOf, rememberEffort } from "../src/renderer/effort.js";

test("the models carry the levels of effort they have and the one used without a choice", () => {
  assert.deepEqual(claudeModelOptions([{ value: "opus", supportedEffortLevels: ["low", "max"] }, { value: "old" }]).map((m) => m.efforts), [["low", "max"], []]);
  const cache = { models: [{ slug: "a", visibility: "list", default_reasoning_level: "low", supported_reasoning_levels: ["ultra", "low", "medium"].map((effort) => ({ effort })) }, { slug: "b", visibility: "list" }] };
  const own = codexModelOptions(cache, 'model = "a"\n[profiles.x]\nmodel_reasoning_effort = "high"\n').models;
  assert.deepEqual(own.map((m) => [m.id, m.efforts, m.defaultEffort]), [["codex", ["low", "medium"], "low"], ["codex:a", ["low", "medium"], "low"], ["codex:b", [], null]]);
  assert.equal(codexModelOptions(cache, 'model_reasoning_effort = "medium"\n').models[1].defaultEffort, "medium");
});

test("what is sent: the chosen level, Economy is low, an unknown one is not sent", () => {
  assert.deepEqual([{ effort: "high" }, { effort: "high", economy: true }, { effort: "ultra" }, { effort: "" }].map(effortFor), ["high", "low", undefined, undefined]);
  const level = (o) => codexArgs(o).filter((x) => x.startsWith("model_reasoning_effort"));
  assert.deepEqual([level({ effort: "xhigh" }), level({ effort: 'x" y' })], [['model_reasoning_effort="xhigh"'], []]);
});

test("the effort is remembered for each model; a level the model does not have is its default", () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  try {
    rememberEffort("opus", "max"); rememberEffort("", "high");
    assert.deepEqual([effortOf("opus"), effortOf(""), effortOf("x"), effortOf("opus", ["low"])], ["max", "high", "", ""]);
    rememberEffort("opus", ""); assert.equal(effortOf("opus"), "");
  } finally { delete globalThis.localStorage; }
});

test("drawing the bars is ready before Eco is set when the window loads (a const there broke the whole window)", async () => {
  const src = await readFile(new URL("../src/renderer/renderer.js", import.meta.url), "utf8");
  for (const fn of ["modelRow", "effortNow", "paintEffort", "showEffort"]) assert.match(src, new RegExp(`^function ${fn}\\(`, "m"), fn);
});


test("every request of the window carries the effort", async () => {
  const src = await readFile(new URL("../src/renderer/renderer.js", import.meta.url), "utf8");
  const sends = src.split("\n").filter((l) => l.includes("window.studio.send("));
  assert.ok(sends.length > 10);
  for (const l of sends) assert.match(l, /effort: effortNow\(\)/, l.trim().slice(0, 120));
});
