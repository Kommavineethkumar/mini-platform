// Who may reach someone during a block, and which notes come up then: the rules alone.
import { expect, it } from "vitest";
import { answerId, asking, newNote, notesFor, notesFrom, notesProblem, outdated, sorted, upNow, type NotesValue } from "../src/focusNotes";
import { chosenIn, focusRows, laterIn, nextSpot, parseSharing, reachIn, reachNow, REACH_MAX, shareIn, spotProblem, type Sharing } from "../src/inFocus";

const NOW = new Date(2026, 5, 3, 14, 0).getTime(), MIN = 60_000, A = { id: "a", name: "Asha" }, B = { id: "b", name: "Bo" };
const on = (s: Sharing = parseSharing(undefined)) => shareIn(s, "w", true, "pc");
const spot = (sharing: Sharing, o: object = {}) => nextSpot({ sharing, place: "w", until: NOW + 30 * MIN, block: "t1", name: "Ben", mine: undefined, now: NOW, ...o });

it("nobody at first; a choice belongs to one place, has a limit and goes again", () => {
  expect(reachNow(on(), "w", "t1")).toEqual([]);
  const one = reachIn(on(), "w", A, true);
  expect(chosenIn(one, "w")).toEqual([A]);
  expect(chosenIn(one, "other")).toEqual([]);
  expect(reachIn(one, "w", A, true)).toBe(one);
  expect(reachIn(one, "w", B, false)).toBe(one);
  expect(chosenIn(reachIn(one, "w", A, false), "w")).toEqual([]);
  let many = on();
  for (let i = 0; i < REACH_MAX + 2; i++) many = reachIn(many, "w", { id: `p${i}`, name: "" }, true);
  expect(chosenIn(many, "w")).toHaveLength(REACH_MAX);
  // Kept as it is, also through the switch; while that is off nobody is let through.
  expect(parseSharing(JSON.parse(JSON.stringify(one)))).toEqual(one);
  const off = shareIn(one, "w", false, "x");
  expect(reachNow(off, "w", "t1")).toEqual([]);
  expect(reachNow(shareIn(off, "w", true, "x"), "w", "t1")).toEqual(["a"]);
  expect(chosenIn(parseSharing({ from: "pc", places: ["w"], reach: { w: [null, { id: 3 }, { id: "", name: "x" }, A], v: "all" }, later: { who: 1 } }), "w")).toEqual([A]);
});

it("the entry says who may reach the person, follows each change, and leaves out who was told to wait in this block", () => {
  const s = reachIn(reachIn(on(), "w", A, true), "w", B, true), first = spot(s);
  expect(spot(on())).not.toHaveProperty("reach");
  expect(first).toMatchObject({ reach: ["a", "b"] });
  expect(spot(s, { mine: first })).toBeNull();
  expect(spot(reachIn(s, "w", A, false), { mine: first })).toMatchObject({ reach: ["b"] });
  const later = laterIn(s, "t1", "a");
  expect(laterIn(later, "t1", "a")).toBe(later);
  expect(spot(later, { mine: first })).toMatchObject({ reach: ["b"] });
  expect(spot(later, { block: "t2" })).toMatchObject({ reach: ["a", "b"] });
  expect(spotProblem("b", first)).toBeNull();
  for (const reach of ["a", [1], [""], Array(51).fill("a")]) expect(spotProblem("b", { ...(first as object), reach })).toBe("reach");
});

it("only the one who was chosen reads that they were, and only from the person's own entry", () => {
  const value = { name: "Bo", until: NOW + 30 * MIN, from: "pc", reach: ["me"] };
  expect(focusRows([{ id: "b", by: "b", value }], "me", NOW)[0]?.others).toEqual([{ id: "b", name: "Bo", reach: true }]);
  expect(focusRows([{ id: "b", by: "b", value }], "c", NOW)[0]?.others).toEqual([{ id: "b", name: "Bo" }]);
  expect(focusRows([{ id: "b", by: "x", value }], "me", NOW)).toEqual([]);
});

it("a note comes up only for someone chosen, in this block, one at a time and until it is answered", () => {
  let seq = 0;
  const note = (by: string, tag: string, at: number, now = true) => ({ id: `${by}:${tag}`, by, at, seq: ++seq, value: newNote(by, by, { id: "me", name: "Me" }, tag, tag, now)?.value as NotesValue });
  const say = (by: string, to: string, of: string, answer: "seen" | "after" | "coming") => ({ id: answerId(of), by, at: NOW, seq: ++seq, value: { answer, to, name: "" } as NotesValue });
  const up = (all: ReturnType<typeof note>[], reach = ["a", "b"]) => { const s = sorted(all); return upNow(notesFor(s.notes, "me", NOW, s.answers), reach, NOW - 10 * MIN).map((n) => n.id); };
  const all = [note("a", "one", NOW - 3 * MIN), note("a", "two", NOW - 2 * MIN), note("b", "three", NOW - MIN), note("b", "calm", NOW - 2 * MIN, false), note("c", "four", NOW), note("b", "old", NOW - 40 * MIN)];
  expect(up(all)).toEqual(["a:one", "b:three"]);
  expect(up(all, ["b"])).toEqual(["b:three"]);
  expect(up(all, [])).toEqual([]);
  expect(up([...all, say("me", "a", "a:one", "seen")])).toEqual(["a:one", "b:three"]);
  expect(up([...all, say("me", "a", "a:one", "coming")])).toEqual(["a:two", "b:three"]);
  // Someone else cannot answer for the person.
  expect(up([...all, say("c", "a", "a:one", "coming")])).toEqual(["a:one", "b:three"]);
  const mine = (extra: ReturnType<typeof note>[] = []) => { const s = sorted([all[0] as ReturnType<typeof note>, ...extra]); return notesFrom(s.notes, "a", NOW, s.answers); };
  expect([asking(mine(), "me"), asking(mine(), "b")]).toEqual([true, false]);
  expect(asking(mine([say("me", "a", "a:one", "seen")]), "me")).toBe(true);
  expect(asking(mine([say("me", "a", "a:one", "after")]), "me")).toBe(false);
  expect(mine([say("c", "a", "a:one", "coming")])[0]).not.toHaveProperty("answer");
});

it("bad marks and answers are dropped, and an old answer goes with either of the two", () => {
  const note = { to: "b", toName: "", name: "", text: "x" };
  expect([notesProblem("a:1", { ...note, now: true }), notesProblem("a:1", { ...note, now: "yes" })]).toEqual([null, "now"]);
  expect(notesProblem("now:a:1", { answer: "after", to: "a", name: "" })).toBeNull();
  for (const v of [null, {}, { answer: "no", to: "a", name: "" }, { answer: "seen", name: "" }, { answer: "seen", to: "a" }, note]) expect(notesProblem("now:a:1", v)).not.toBeNull();
  const old = [{ id: "now:a:1", by: "b", at: NOW - 8 * 86_400_000, value: { answer: "seen" as const, to: "a", name: "" } }];
  expect([outdated(old, "a", NOW), outdated(old, "b", NOW), outdated(old, "c", NOW)]).toEqual([["now:a:1"], ["now:a:1"], []]);
});
