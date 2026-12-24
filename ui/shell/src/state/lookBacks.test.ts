// The rules of a look back: whose it is, which notes and "Me too" count, when it ends, and what goes when somebody starts the next one.
import { describe, expect, it } from "vitest";
import type { CoreEntry } from "@mini/types/coreRoom";
import { LOOKS_KEPT, LOOK_OPEN_MS, NOTES_MAX, lastTime, linesOf, lookKey, lookValue, looksOf, nextKey, nextValue, noteKey, noteValue, parseLook, tidyLooks, tooKey, tooRefs, tooValue, type Part } from "@mini/types/lookBacks";
import { tidyPolls } from "@mini/types/teamPolls";

const T = 1_800_000_000_000, DAY = 86_400_000;
let seq = 0;
const entry = (id: string, by: string, value: unknown, at = T): CoreEntry => ({ id, by, value, at, seq: ++seq });
const look = (id: string, by = "u_asha", more: object = {}, at = T): CoreEntry => entry(lookKey(id, by), by, lookValue({ about: `Launch ${id}`, byName: "Asha", asked: at, ...more }), at);
const note = (l: string, by: string, id: string, text = "Good plan", part: Part = "well", at = T): CoreEntry => entry(noteKey(l, by, id), by, noteValue({ part, text, byName: by.slice(2), asked: at }), at);
const one = (all: CoreEntry[], now = T + 1) => { const l = looksOf(all, now); return l.open[0] ?? l.over[0]; };

describe("whose it is", () => {
  it("reads a look back only from the person its id names", () => {
    const e = look("a");
    expect(parseLook(e)).toMatchObject({ id: "a", by: "u_asha", byName: "Asha", about: "Launch a" });
    expect(parseLook({ ...e, by: "u_ben" })).toBeNull();
    for (const v of [null, 1, {}, { v: 2, about: "x" }, { v: 1, about: "  " }]) expect(parseLook(entry(lookKey("a", "u_asha"), "u_asha", v))).toBeNull();
  });
  it("counts no note, no Me too and no next step that somebody wrote for another", () => {
    const l = one([look("a"), note("a", "u_ben", "1"), { ...note("a", "u_cy", "1", "Forged"), by: "u_ben" },
      { ...entry(tooKey("a", "u_cy"), "u_cy", tooValue(["u_ben:1"])), by: "u_ben" }, { ...entry(nextKey("a", "u_cy", "1"), "u_cy", nextValue({ task: "t1", title: "Forged" })), by: "u_ben" }]);
    expect(l.notes.map((n) => n.text)).toEqual(["Good plan"]);
    expect([l.notes[0].too, l.next, l.people]).toEqual([[], [], ["u_ben"]]);
  });
  it("counts Me too once for each person, and never for one's own note", () => {
    const l = one([look("a"), note("a", "u_ben", "1"), entry(tooKey("a", "u_cy"), "u_cy", tooValue(["u_ben:1", "u_ben:1", "u_ben:9"])), entry(tooKey("a", "u_ben"), "u_ben", tooValue(["u_ben:1"]))]);
    expect(l.notes[0].too).toEqual(["u_cy"]);
  });
  it("leaves out words that are none, and what one person writes past the most there may be", () => {
    const many = Array.from({ length: NOTES_MAX + 4 }, (_, i) => note("a", "u_ben", `n${i}`, `Line ${i}`, "hard", T + i));
    const l = one([look("a"), ...many, entry(noteKey("a", "u_cy", "1"), "u_cy", { v: 1, part: "other", text: "x" }), entry(noteKey("a", "u_cy", "2"), "u_cy", { v: 1, part: "well", text: "  " }), note("b", "u_cy", "3")], T + DAY);
    expect([l.notes.length, l.notes.at(-1)?.text, l.people]).toEqual([NOTES_MAX, `Line ${NOTES_MAX - 1}`, ["u_ben"]]);
  });
  it("keeps a task once, whoever added it", () => {
    const l = one([look("a"), entry(nextKey("a", "u_ben", "1"), "u_ben", nextValue({ task: "t1", title: "Agree first", ref: "u_ben:1" })), entry(nextKey("a", "u_cy", "1"), "u_cy", nextValue({ task: "t1", title: "Again" }), T + 5)]);
    expect(l.next).toMatchObject([{ task: "t1", title: "Agree first", ref: "u_ben:1", by: "u_ben" }]);
  });
});

describe("when it ends", () => {
  it("closes at its time, by hand, or after 30 days", () => {
    const until = [look("a", "u_asha", { until: T + DAY })], hand = [look("b", "u_asha", { closed: T })], none = [look("c")];
    expect([one(until).open, one(until, T + DAY).open, one(until, T + DAY).ended]).toEqual([true, false, T + DAY]);
    expect([one(hand).open, one(hand).ended]).toEqual([false, T]);
    expect([one(none, T + LOOK_OPEN_MS - 1).open, one(none, T + LOOK_OPEN_MS).open]).toEqual([true, false]);
  });
  it("finds the last one before it that has next steps", () => {
    const step = (l: string) => entry(nextKey(l, "u_ben", "1"), "u_ben", nextValue({ task: `t-${l}`, title: "Do it" }));
    const all = looksOf([look("a", "u_asha", { closed: T }, T - 9 * DAY), step("a"), look("b", "u_asha", { closed: T }, T - 5 * DAY), step("b"), look("c", "u_asha", { closed: T }, T - 2 * DAY), look("d")], T + 1);
    expect(lastTime(all, all.open[0])?.look.id).toBe("b");
    const b = all.over.find((l) => l.look.id === "b");
    expect(b && lastTime(all, b)?.look.id).toBe("a");
  });
});

describe("what goes", () => {
  it("clears what nobody can read any more, and nothing of a poll", () => {
    const old = Array.from({ length: LOOKS_KEPT + 2 }, (_, i) => look(`o${i}`, "u_asha", { closed: T - i * DAY }, T - i * DAY));
    const last = `o${LOOKS_KEPT + 1}`, all = [look("a"), note("a", "u_ben", "1"), ...old, note(last, "u_ben", "1"), note("gone", "u_ben", "1", "Good plan", "well", T - LOOK_OPEN_MS), entry("poll:x:u_asha", "u_asha", { v: 1 }), entry("pick:x:u_ben", "u_ben", { v: 1 })];
    expect(tidyLooks(all, T + 1, "u_asha").map((o) => o.id).sort()).toEqual([lookKey(`o${LOOKS_KEPT}`, "u_asha"), lookKey(last, "u_asha"), noteKey(last, "u_ben", "1"), noteKey("gone", "u_ben", "1")].sort());
    // Those of others wait until they are old.
    expect(tidyLooks(all, T + 1, "u_ben").map((o) => o.id)).toEqual([noteKey("gone", "u_ben", "1")]);
    expect(tidyLooks(all, T - (LOOKS_KEPT + 1) * DAY + LOOK_OPEN_MS, "u_ben").map((o) => o.id)).toContain(noteKey(last, "u_ben", "1"));
    expect(tidyPolls(all, T + 1, "u_asha").some((o) => /^(look|note)/.test(o.id))).toBe(false);
  });
  it("leaves what people wrote in one that was just taken out, so that it can be put back", () => {
    const of = [note("out", "u_ben", "1"), entry(tooKey("out", "u_cy"), "u_cy", tooValue(["u_ben:1"])), entry(nextKey("out", "u_cy", "1"), "u_cy", nextValue({ task: "t1", title: "Do it" }))];
    expect(tidyLooks([look("a"), ...of], T + 1, "u_asha")).toEqual([]);
    expect(tidyLooks([look("a"), ...of], T + LOOK_OPEN_MS, "u_asha").map((o) => o.id).sort()).toEqual([...of.map((e) => e.id)].sort());
  });
});

it("takes a line for each thing, with or without a mark in front", () => {
  expect(linesOf("- One\n\n  * Two  words\n• Three\n-4 degrees")).toEqual(["One", "Two words", "Three", "-4 degrees"]);
  const e = entry(tooKey("a", "u_cy"), "u_cy", tooValue(["u_ben:1"]));
  expect(tooRefs(new Map([[e.id, e]]), "a", "u_cy")).toEqual(["u_ben:1"]);
  expect(tooRefs(new Map([[e.id, { ...e, by: "u_ben" }]]), "a", "u_cy")).toEqual([]);
});
