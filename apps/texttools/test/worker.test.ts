import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen } from "@mini/types/launcher";
import { beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { STEP_NAMES, type Step, TEXT_MAX } from "../src/core";
import worker, { type Actions } from "../src/worker";

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[] };
/** What is wrong with a value for a schema, strict about undeclared fields. */
function wrong(s: Schema, v: unknown, at = "output"): string | null {
  const is = Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if (s.type && s.type !== is) return `${at} is ${is}, not ${s.type}`;
  if (s.enum && !s.enum.includes(v)) return `${at} is not one of ${s.enum}`;
  if (Array.isArray(v)) return v.map((x, i) => (s.items ? wrong(s.items, x, `${at}[${i}]`) : null)).find(Boolean) ?? null;
  if (is !== "object" || !s.properties) return null;
  for (const k of s.required ?? []) if (!(k in (v as object))) return `${at}.${k} is missing`;
  for (const [k, x] of Object.entries(v as object)) { const p = s.properties[k], w = p ? wrong(p, x, `${at}.${k}`) : `${at}.${k} is not declared`; if (w) return w; }
  return null;
}
const VIEW = { actor: { kind: "app" as const, appId: "dev.mini.texttools" } };
let host: TestHost;
beforeEach(() => { host = createTestHost({ manifest }); });
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], caller?: Parameters<TestHost["run"]>[3]): Promise<Actions[K]["output"]> {
  const out = JSON.parse(JSON.stringify(await host.run(worker, action, input, caller)));
  expect(wrong(manifest.actions.find((a) => a.id === action)?.output as unknown as Schema, out)).toBeNull();
  return out;
}

describe("changing a text", () => {
  it("runs the steps in order and says them in words", async () => {
    expect(await run("texttools.change.v1", { text: "b \na\na", steps: [{ do: "sort" }, { do: "unique" }, { do: "replace", find: "a", with: "c" }] })).toEqual({ text: "c\nb ", changed: true, steps: ["Sort A to Z", "Remove repeated lines", "Replace “a” with “c”"] });
    expect(await run("texttools.change.v1", { text: "a", steps: [{ do: "lower" }] })).toMatchObject({ changed: false });
  });
  it("refuses what it cannot do, in a sentence", async () => {
    const bad = (input: unknown) => run("texttools.change.v1", input as Actions["texttools.change.v1"]["input"]);
    await expect(bad({ steps: [] })).rejects.toThrow("Give a text.");
    await expect(bad({ text: "a", steps: [] })).rejects.toThrow("Give at least one step.");
    await expect(bad({ text: "a", steps: [null] })).rejects.toThrow("There is no step called");
    await expect(bad({ text: "a", steps: [{ do: "keep" }] })).rejects.toThrow("Say which words the lines you keep should have.");
    await expect(bad({ text: "a", steps: Array(21).fill({ do: "sort" }) })).rejects.toThrow("Give at most 20 steps at a time.");
    await expect(bad({ text: "a".repeat(TEXT_MAX + 1), steps: [{ do: "sort" }] })).rejects.toThrow("longer than 200,000 characters");
  });
  it("offers every step the app has, and stores nothing", async () => {
    const steps = manifest.actions[0]?.input.properties.steps as unknown as { items: { properties: { do: { enum: string[] } } } };
    expect(steps.items.properties.do.enum).toEqual([...STEP_NAMES]);
    for (const name of STEP_NAMES) await run("texttools.change.v1", { text: "a, b", steps: [{ do: name, find: "a" }] });
    expect(host.kv.size).toBe(0);
  });
});

it("counts a text", async () => {
  expect(await run("texttools.count.v1", { text: "Hello there. 🙂" })).toEqual({ words: 2, characters: 14, sentences: 1, lines: 1, minutes: 0, longest: ["Hello", "there"], summary: "2 words, 14 characters, 1 sentence, under a minute to read" });
});

it("compares two texts and lists the changes, 200 at most", async () => {
  expect(await run("texttools.compare.v1", { before: "tea and milk", after: "tea and cake" })).toEqual({ summary: "1 word added, 1 taken away", same: false, added: 1, removed: 1, changes: [{ kind: "removed", text: "milk" }, { kind: "added", text: "cake" }], more: 0 });
  expect(await run("texttools.compare.v1", { before: "a", after: "a" })).toMatchObject({ same: true, changes: [] });
  const many = await run("texttools.compare.v1", { before: "x a ".repeat(150), after: "x b ".repeat(150) });
  expect([many.changes.length, many.more]).toEqual([200, 100]);
  await expect(run("texttools.compare.v1", { before: "a" } as never)).rejects.toThrow("Give the text after.");
});

describe("saved steps", () => {
  const steps: Step[] = [{ do: "sort" }, { do: "replace", find: "a", with: "b" }];
  const undo = (u: { action: string; input: unknown }) => host.run(worker, u.action, u.input);
  it("saves them, runs them by name, changes them and takes each change back", async () => {
    const one = await run("texttools.sets.save.v1", { name: " Guest  list ", steps });
    expect(one.set).toMatchObject({ name: "Guest list", steps });
    expect(await run("texttools.change.v1", { text: "c\na", saved: "guest" })).toMatchObject({ text: "b\nc", steps: ["Sort A to Z", "Replace “a” with “b”"] });
    const two = await run("texttools.sets.save.v1", { id: one.set.id, name: "Guests" });
    expect(two.set).toEqual({ ...one.set, name: "Guests" });
    await undo(two.undo); expect((await run("texttools.sets.list.v1", {})).sets).toEqual([one.set]);
    const gone = await run("texttools.sets.delete.v1", { name: "GUEST LIST" });
    expect(await run("texttools.sets.list.v1", {})).toEqual({ summary: "No saved steps yet", sets: [] });
    await undo(gone.undo); expect((await run("texttools.sets.list.v1", { query: "replace" })).sets).toMatchObject([{ id: one.set.id, name: "Guest list" }]);
    await undo(one.undo); expect(host.kv.size).toBe(0);
  });
  it("does not write old steps over ones that were changed since", async () => {
    const { set } = await run("texttools.sets.save.v1", { name: "Guest list", steps }), one = await run("texttools.sets.save.v1", { id: set.id, steps: [{ do: "sort" }] });
    await run("texttools.sets.save.v1", { id: set.id, steps: [...steps, { do: "sort" }] });
    await expect(undo(one.undo)).rejects.toThrow("“Guest list” was changed again since, so it was left as it is.");
    expect((await run("texttools.sets.list.v1", {})).sets[0]?.steps).toHaveLength(3);
  });
  it("says that they are gone when they were deleted in another window before a new name or new steps came", async () => {
    const { set } = await run("texttools.sets.save.v1", { name: "Guest list", steps });
    await run("texttools.sets.delete.v1", { id: set.id });
    await expect(run("texttools.sets.save.v1", { id: set.id, name: "Guests" })).rejects.toMatchObject({ code: "not_found", message: "These steps are not saved any more." });
    await expect(run("texttools.sets.save.v1", { id: set.id, steps })).rejects.toMatchObject({ code: "not_found", message: "These steps are not saved any more." });
    expect(host.kv.size).toBe(0);
  });
  it("keeps both a new name and new steps that two windows give at the same moment", async () => {
    const { set } = await run("texttools.sets.save.v1", { name: "Guest list", steps });
    await Promise.all([run("texttools.sets.save.v1", { id: set.id, name: "Guests" }), run("texttools.sets.save.v1", { id: set.id, steps: [{ do: "sort" }] })]);
    expect((await run("texttools.sets.list.v1", {})).sets).toEqual([{ ...set, name: "Guests", steps: [{ do: "sort" }] }]);
  });
  it("keeps a step that only a newer Text tools knows, through a new name and its Undo", async () => {
    const { set } = await run("texttools.sets.save.v1", { name: "Guest list", steps }), key = `set:${set.id}`, newer = { v: 1, ...set, steps: [steps[0], { do: "translate", to: "fr" }, ...steps.slice(1)], colour: "blue" };
    host.kv.set(key, structuredClone(newer));
    const { undo: back } = await run("texttools.sets.save.v1", { id: set.id, name: "Guests" });
    expect(host.kv.get(key)).toEqual({ ...newer, name: "Guests" });
    await undo(back);
    expect(host.kv.get(key)).toEqual(newer);
    // New steps are the person's choice.
    await run("texttools.sets.save.v1", { id: set.id, steps: [{ do: "sort" }] });
    expect(host.kv.get(key)).toEqual({ ...newer, steps: [{ do: "sort" }] });
  });
  it("says what is wrong", async () => {
    await run("texttools.sets.save.v1", { name: "One", steps }); await run("texttools.sets.save.v1", { name: "One more", steps });
    await expect(run("texttools.sets.save.v1", { name: "ONE", steps })).rejects.toThrow("You already have steps called “One”.");
    await expect(run("texttools.sets.save.v1", { name: "", steps })).rejects.toThrow("Give the steps a name.");
    await expect(run("texttools.sets.save.v1", { name: "Empty", steps: [] })).rejects.toThrow("Give at least one step to save.");
    await expect(run("texttools.sets.save.v1", { id: "../kept", name: "x", steps })).rejects.toMatchObject({ code: "not_found" });
    await expect(run("texttools.change.v1", { text: "a", saved: "on" })).rejects.toThrow("Several fit: “One");
    await expect(run("texttools.change.v1", { text: "a", saved: "Three" })).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("There are: “One") });
  });
  it("says when there is no room for more, in a way the Agent can act on", async () => {
    for (let n = 0; n < 60; n++) host.kv.set(`set:s${n}00`, { v: 1, id: `s${n}00`, name: `Set ${n}`, steps, at: n });
    await expect(run("texttools.sets.save.v1", { name: "One more", steps })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("There is room for 60") });
  });
  it("shows them in the command bar, also when there are none", async () => {
    expect(checkLauncherScreen(await host.run(worker, "texttools.launcher.sets.v1", {}))).toBeNull();
    const { set } = await run("texttools.sets.save.v1", { name: "One", steps }), screen = await host.run(worker, "texttools.launcher.sets.v1", { query: "one" });
    expect(checkLauncherScreen(screen)).toBeNull(); expect(screen).toMatchObject({ items: [{ title: "One", actions: [{ do: "open", params: { set: set.id } }] }] });
  });
});

describe("keeping the text", () => {
  it("keeps nothing until it is asked to, and deletes it all when that is turned off", async () => {
    expect(await run("texttools.kept.get.v1", {}, VIEW)).toEqual({ keep: false, text: "", steps: [] });
    const steps: Step[] = [{ do: "keep", find: "a", wholeWords: true }];
    await run("texttools.kept.set.v1", { keep: true, text: "mine", steps }, VIEW);
    expect(await run("texttools.kept.get.v1", {}, VIEW)).toEqual({ keep: true, text: "mine", steps });
    await run("texttools.kept.set.v1", { keep: false }, VIEW);
    expect(host.kv.size).toBe(0);
  });
  it("is for the app's own screen alone", async () => {
    for (const actor of [{ kind: "agent" as const, agentId: "a", runId: "r" }, { kind: "app" as const, appId: "dev.other" }]) await expect(run("texttools.kept.get.v1", {}, { actor } as never)).rejects.toThrow("Only the person can open the text they keep");
  });
  it("leaves out a stored step it does not know and a text that is too long", async () => {
    host.kv.set("kept", { v: 1, text: "t", steps: [{ do: "dance" }, null, { do: "sort" }] });
    expect(await run("texttools.kept.get.v1", {}, VIEW)).toEqual({ keep: true, text: "t", steps: [{ do: "sort" }] });
    await expect(run("texttools.kept.set.v1", { keep: true, text: "a".repeat(TEXT_MAX + 1) }, VIEW)).rejects.toThrow("Only a text under 200,000 characters can be kept here.");
  });
});

it("shows the launcher a count it can draw, for no text, a short one and a long one", async () => {
  for (const text of ["", "One two.", "word ".repeat(5000)]) {
    const screen = await host.run(worker, "texttools.launcher.count.v1", { text });
    expect(checkLauncherScreen(screen)).toBeNull();
    expect(screen).toMatchObject({ heading: text ? (text.length > 100 ? "5,000 words" : "2 words") : "0 words" });
  }
});
