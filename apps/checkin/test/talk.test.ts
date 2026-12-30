import { expect, it } from "vitest";
import { abandoned, blockersOf, isNew, MAKING_MS, nameToKeep, outdated, readSeen, REPLY_MAX, seenTo, talkProblem, taskInput, taskKey, threads, withSeen, type TalkEntry, type TalkValue } from "../src/replies";

const body = (done: string, next: string, blockers: string) => `## Completed\n${done || "None"}\n\n## Up next\n${next || "None"}\n\n## Blockers\n${blockers || "None"}`;
const DAY = 86_400_000, NOW = 100 * DAY;
const reply = (id: string, on: string, at: number, by = "u1", more: Partial<TalkEntry> & { was?: number } = {}): TalkEntry => {
  const { was, ...rest } = more;
  return { id: `r:${id}`, value: { kind: "reply", on, text: `text ${id}`, name: "Kept", ...(was === undefined ? {} : { at: was }) }, seq: 1, by, at, ...rest };
};
const task = (on: string, words: string, at: number, made?: string): TalkEntry =>
  ({ id: taskKey(on, words), seq: 1, by: "u1", at, value: made ? { kind: "task", on, words, name: "Kept", state: "made", task: made, title: words } : { kind: "task", on, words, name: "Kept", state: "making" } });

it("keeps only values that make sense, whatever another copy of the app writes", () => {
  const ok: TalkValue = { kind: "reply", on: "c1", text: "Hello", name: "" };
  expect(talkProblem("r:1", ok)).toBeNull();
  for (const [id, v] of [["r:1", null], ["r:1", 4], ["r:1", {}], ["x", ok], ["r:1", { ...ok, on: 3 }], ["r:1", { ...ok, text: "  " }], ["r:1", { ...ok, text: "x".repeat(REPLY_MAX + 1) }], ["r:1", { ...ok, name: "x".repeat(81) }],
    ["r:1", { ...ok, at: "yesterday" }], ["r:1", { ...ok, kind: "other" }]] as [string, unknown][]) expect(talkProblem(id, v), JSON.stringify(v)?.slice(0, 80)).toBeTruthy();
  const made = task("c1", "api keys", 0, "t1");
  expect(talkProblem(made.id, made.value)).toBeNull();
  // A task under another blocker's id would hide that blocker's button.
  expect(talkProblem(taskKey("c1", "other"), made.value)).toBeTruthy();
  expect(talkProblem(made.id, { ...made.value, task: "" })).toBeTruthy();
  expect(talkProblem(made.id, { ...made.value, state: "done" })).toBeTruthy();
});

it("names a blocker the same for everyone, and keeps two blockers and two check-ins apart", () => {
  const list = blockersOf({ id: "c1", body: body("", "", "- Waiting on API keys\n  - from Dana\n- Legal review") });
  expect(list.map(b => b.text)).toEqual(["Waiting on API keys", "Legal review"]);
  expect(list[0]?.more).toHaveLength(1);
  expect(new Set([...list, ...blockersOf({ id: "c2", body: body("", "", "- Legal review") })].map(b => b.key)).size).toBe(3);
  expect(blockersOf({ id: "c1", body: body("- Done", "", "") })).toEqual([]);
  expect(blockersOf({ id: "c1", body: "Just a note" })).toEqual([]);
});

it("gives the Board a title that fits, and the rest as notes", () => {
  expect(taskInput({ text: "Legal review", more: [] }, "Asha", "3 March")).toEqual({ title: "Legal review", notes: "A blocker from Asha’s check-in on 3 March." });
  const long = taskInput({ text: "word ".repeat(80), more: ["- from Dana"] }, "", "3 March");
  expect(long.title.length).toBeLessThanOrEqual(200);
  expect(long.title.endsWith("…")).toBe(true);
  expect(long.notes).toContain("- from Dana\n\nA blocker from a check-in on 3 March.");
  expect(long.notes.length).toBeGreaterThan(400);
});

it("lists replies oldest first under their check-in, by the id the Portal recorded", () => {
  const all = threads([reply("b", "c1", 30, "u2"), reply("a", "c1", 10), reply("back", "c1", 50, "u1", { was: 5 }), reply("lies", "c1", 60, "u9", { was: 999 }), reply("x", "c2", 20)], "u1", id => id === "u2" ? "Ben" : undefined, NOW);
  expect(all.get("c1")?.replies.map(r => [r.id, r.name, r.mine, r.at])).toEqual([["r:back", "Kept", true, 5], ["r:a", "Kept", true, 10], ["r:b", "Ben", false, 30], ["r:lies", "Kept", false, 60]]);
  expect(all.get("c2")?.replies).toHaveLength(1);
});

it("frees a blocker whose task never came", () => {
  const old = task("c1", "a", NOW - MAKING_MS), fresh = task("c1", "b", NOW - 1000), made = task("c1", "c", 0, "t");
  expect([old, fresh, made].map(e => abandoned(e, NOW))).toEqual([true, false, false]);
  expect(threads([old, fresh, made], "u2", () => undefined, NOW).get("c1")?.tasks.map(t => t.state)).toEqual(["making", "made"]);
});

it("remembers what was read, across two windows and broken storage", () => {
  const first = readSeen(null, NOW);
  expect(first).toEqual({ from: NOW - 7 * DAY, at: {} });
  expect(readSeen({ from: "x", at: [1] }, NOW)).toEqual(first);
  expect(readSeen({ from: 5, at: { c1: 9, c2: "no" } }, NOW)).toEqual({ from: 5, at: { c1: 9 } });
  const seen = withSeen({ from: 5, at: { c1: 9, c2: 20 } }, { from: 7, at: { c1: 30 } }, "c2", 10);
  expect(seen).toEqual({ from: 5, at: { c1: 30, c2: 20 } });
  let many = first;
  for (let i = 0; i < 260; i++) many = withSeen(many, many, `c${i}`, NOW + i);
  expect(Object.keys(many.at)).toHaveLength(200);
  // One that was let go does not turn new again.
  expect(seenTo(many, "c0")).toBeGreaterThanOrEqual(NOW);
  const r = threads([reply("a", "c1", 10, "u2"), reply("m", "c1", 10)], "u1", () => undefined, NOW).get("c1")?.replies ?? [];
  expect(r.map(x => isNew(x, 9))).toEqual(r.map(x => !x.mine));
  expect(r.some(x => isNew(x, 10))).toBe(false);
});

it("keeps what the calendar still shows while there is room, then tidies only my own old entries, sooner when it is nearly full", () => {
  const all = [reply("gone", "old", NOW - 31 * DAY), reply("week", "old", NOW - 7 * DAY), reply("now", "old", NOW - 1000), reply("listed", "c1", NOW - 90 * DAY), reply("theirs", "old", NOW - 90 * DAY, "u2"), reply("wait", "old", NOW - 90 * DAY, "u1", { pending: true })];
  expect(outdated(all, "u1", [{ id: "c1" }], NOW, 2000)).toEqual([]);
  expect(outdated(all, "u1", [{ id: "c1" }], NOW, 12)).toEqual(["r:gone"]);
  expect(outdated(all, "u1", [{ id: "c1" }], NOW, 6)).toEqual(["r:gone", "r:week"]);
});

it("keeps a name short and whole", () => {
  expect(nameToKeep(undefined)).toBe("");
  expect(nameToKeep("  Asha \n Rao ")).toBe("Asha Rao");
  expect(nameToKeep(`${"a".repeat(79)}😀`)).toBe("a".repeat(79));
});
