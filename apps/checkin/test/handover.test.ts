import { COLLAB_LIMITS } from "@mini/types";
import { describe, expect, it } from "vitest";
import type { Need } from "../src/askHelp";
import { answerId, awaySoon, callsForMe, givenTo, handoverId, handoversOf, handProblem, isTaker, MOST, needsSomeone, openOf, outdated, owedSignoffs, readDraft, rowWords, standing, takersOf, TEXT_MAX, titleOf, waitsForMe, type AnswerValue, type HandEntry, type HandoverValue, type HandValue, type Line } from "../src/handover";
import type { OpenBlocker } from "../src/openBlockers";
import { saidKey, type SignEntry } from "../src/signoffs";

const TODAY = "2026-12-14"; // a Monday
const ben = { id: "u2", name: "Ben" }, cara = { id: "u3", name: "Cara" }, asha = { id: "u1", name: "Asha" };
const names = new Map([ben, cara, asha].map(p => [p.id, p.name])), nameOf = (id: string) => names.get(id);
const line = (id: string, to?: { id: string; name: string }, n = 1): Line => ({ id, text: `Thing ${id}`, ...(to ? { to } : {}), n });
const hand = (lines: Line[], more: Partial<HandoverValue> = {}): HandoverValue => ({ kind: "handover", name: "Asha", back: "2026-12-21", lines, ...more });
let seq = 0;
const entry = (id: string, value: HandValue, by: string, at = 1000): HandEntry => ({ id, value, by, at, seq: ++seq });
const from = (lines: Line[], more: Partial<HandoverValue> = {}) => entry(handoverId("u1"), hand(lines, more), "u1");
const said = (id: string, by: string, more: Partial<AnswerValue> = {}, put = by) => entry(answerId(id, by), { kind: "answer", who: "u1", line: id, n: 1, name: "x", say: "have", ...more }, put);
const see = (entries: HandEntry[], me: string, today = TODAY, people?: { id: string }[]) => handoversOf(entries, me, nameOf, today, people);
/** Fails the test, by name, when it is not there. */
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const one = (entries: HandEntry[], me: string, today = TODAY, people?: { id: string }[]) => { const [h] = see(entries, me, today, people); if (!h) throw new Error("no handover"); return h; };

describe("what may be in the room", () => {
  it("takes a handover and an answer, each only under its own id", () => {
    expect(handProblem("h:u1", hand([line("a", ben)]))).toBeNull();
    expect(handProblem("h:u1", hand([], { closed: true }))).toBeNull();
    expect(handProblem("a:a~u2", said("a", "u2", { came: "done", words: "sent" }).value)).toBeNull();
    expect(handProblem("a:b~u2", said("a", "u2").value)).not.toBeNull();
    expect(handProblem("a:a~", said("a", "u2").value)).not.toBeNull();
    expect(handProblem("x", hand([line("a")]))).not.toBeNull();
  });
  it("refuses what does not fit", () => {
    for (const v of [null, 3, {}, hand([]), hand([line("a"), line("a")]), hand([{ ...line("a"), text: " " }]), hand([{ ...line("a"), text: "x".repeat(TEXT_MAX + 1) }]), hand([{ ...line("a"), n: 0 }]),
      hand([line("a", { id: "", name: "" })]), hand(Array.from({ length: MOST + 1 }, (_, i) => line(`l${i}`))), hand([line("a")], { back: "2026-02-30" }), hand([line("a")], { back: "soon" })]) expect(handProblem("h:u1", v)).not.toBeNull();
    for (const more of [{ say: "maybe" }, { came: "lost" }, { say: "cant", came: "done" }, { words: "" }, { words: "x".repeat(201) }]) expect(handProblem("a:a~u2", said("a", "u2", more as never).value)).not.toBeNull();
  });
  it("keeps the longest handover inside one entry", () => {
    const v = hand(Array.from({ length: MOST }, (_, i) => ({ ...line(`${i}`.padStart(36, "0"), { id: "u".repeat(60), name: "名".repeat(80) }), text: "語".repeat(TEXT_MAX) })));
    expect(handProblem("h:u1", v)).toBeNull();
    expect(new TextEncoder().encode(JSON.stringify(v)).length).toBeLessThan(COLLAB_LIMITS.entryBytesMax);
  });
});

describe("who says what", () => {
  const lines = [line("a", ben), line("b", cara), line("c")];
  it("goes by who wrote each entry, not by what it says", () => {
    const h = one([from(lines), said("a", "u2", {}, "u3"), said("b", "u2")], "u1");
    expect(h.rows.map(r => r.state)).toEqual(["waits", "waits", "nobody"]);
    expect(see([entry(handoverId("u1"), hand(lines), "u3")], "u2")).toEqual([]);
    expect(one([from(lines), said("a", "u2", { who: "u9" })], "u1").rows[0]?.state).toBe("waits");
  });
  it("counts an answer only to the line as it stands", () => {
    const h = one([from([line("a", ben, 2)]), said("a", "u2")], "u2");
    expect(h.rows[0]).toMatchObject({ state: "waits", changed: true });
    expect(rowWords(h, must(h.rows[0]))).toBe("Asha changed this after you answered");
  });
  it("puts it in words for each side", () => {
    const room = [from([line("a", ben), line("b", ben), line("c", ben), line("d", cara), line("e")]), said("a", "u2"), said("d", "u3", { say: "cant", words: "Away too" })];
    const mine = one(room, "u1"), bens = one(room, "u2"), caras = one(room, "u3"), vics = one(room, "u4");
    expect(titleOf(mine, "2026-12-16")).toBe("You hand over 5 things until Monday");
    // A week ahead or more it is a date: "Monday" would be the wrong one.
    expect(titleOf(mine, TODAY)).not.toContain("Monday");
    expect(standing(mine)).toBe("1 taken, 2 wait for an answer, 2 with nobody");
    expect(titleOf(bens, "2026-12-16")).toBe("Asha hands you 3 things until Monday");
    expect(titleOf(bens, "2026-12-20")).toBe("Asha hands you 3 things until tomorrow");
    expect([isTaker(bens), isTaker(caras), isTaker(vics), isTaker(mine)]).toEqual([true, false, false, false]);
    expect(waitsForMe(bens).map(r => r.id)).toEqual(["b", "c"]);
    expect(titleOf(caras, "2026-12-16")).toBe("Asha hands over 5 things until Monday");
    expect(mine.rows.map(r => rowWords(mine, r))).toEqual(["Ben has it", "Ben has not answered yet", "Ben has not answered yet", "Cara cannot take it", "Nobody has this yet"]);
    expect(mine.rows.filter(r => needsSomeone(mine, r)).map(r => r.id)).toEqual(["d", "e"]);
    expect([callsForMe(mine), callsForMe(bens), callsForMe(vics)]).toEqual([true, true, false]);
  });
  it("says what happened once the writer is back", () => {
    const room = [from([line("a", ben), line("b", ben), line("c", cara), line("d")]), said("a", "u2", { came: "done", words: "Sent on Friday" }), said("b", "u2", { came: "left" }), said("c", "u3")];
    const mine = one(room, "u1", "2026-12-21"), bens = one(room, "u2", "2026-12-21"), caras = one(room, "u3", "2026-12-22");
    expect(titleOf(mine, "2026-12-21")).toBe("You are back: 1 done, 1 left for you, 2 with no word");
    expect(standing(mine)).toBe("");
    expect(mine.rows.map(r => rowWords(mine, r))).toEqual(["Ben marked it done", "Ben left it for you", "Cara had this, and has not said what came of it", "Nobody had this"]);
    expect(mine.rows.some(r => needsSomeone(mine, r))).toBe(false);
    expect(titleOf(bens, "2026-12-21")).toBe("Asha is back, and sees what you did");
    expect(titleOf(caras, "2026-12-22")).toBe("Asha is back. Say what came of 1 thing");
    // Never closed, it still leaves the others alone after two weeks; the writer keeps it.
    expect(see(room, "u2", "2027-01-04")).toEqual([]);
    expect(see(room, "u1", "2027-01-04")).toHaveLength(1);
  });
  it("sees that a taker has left, only once the people are known", () => {
    const room = [from([line("a", ben), line("b", ben), line("c", ben)]), said("b", "u2"), said("c", "u2", { came: "done" })];
    expect(one(room, "u1").rows.some(r => r.to?.gone)).toBe(false);
    const h = one(room, "u1", TODAY, [cara]);
    expect(h.rows.map(r => rowWords(h, r))).toEqual(["Ben can no longer answer here", "Ben had this, and can no longer answer here", "Ben marked it done"]);
    expect(h.rows.map(r => needsSomeone(h, r))).toEqual([true, true, false]);
  });
  it("keeps two handovers apart, the first to end on top, and leaves out a closed one", () => {
    const other = entry(handoverId("u3"), { kind: "handover", name: "Cara", back: "2026-12-16", lines: [line("z", ben)] }, "u3");
    expect(see([from([line("a", ben)]), other], "u2").map(h => h.name)).toEqual(["Cara", "Asha"]);
    expect(see([from([], { closed: true }), other], "u2").map(h => h.name)).toEqual(["Cara"]);
  });
});

describe("writing one", () => {
  const was = hand([line("a", ben), line("b", cara, 3)]);
  it("asks again only about what changed", () => {
    const read = readDraft("2026-12-21", [{ id: "a", text: " Thing  a ", to: ben }, { id: "b", text: "Thing b", to: ben }, { id: "c", text: "New" }, { id: "d", text: "  " }], was, TODAY);
    expect(read).toEqual({ back: "2026-12-21", lines: [line("a", ben), line("b", ben, 4), { id: "c", text: "New", n: 1 }] });
  });
  it("says what to put right", () => {
    const say = (back: string, text = "x", many = 1) => { const r = readDraft(back, Array.from({ length: many }, (_, i) => ({ id: `l${i}`, text })), undefined, TODAY); return "problem" in r ? r.problem : null; };
    expect(say("2026-12-15")).toBeNull();
    expect(say("")).toBe("Choose the day you are back.");
    expect(say(TODAY)).toContain("after today");
    expect(say("2029-01-01")).toContain("within a year");
    expect(say("2026-12-15", " ")).toContain("at least one thing");
    expect(say("2026-12-15", "x".repeat(301))).toContain("has 301");
    expect(say("2026-12-15", "x", MOST + 2)).toBe("30 lines at most. Take out 2.");
  });
  it("gives one line to somebody else, who has said nothing about it", () => {
    const next = givenTo(was, "a", cara);
    expect(next?.lines).toEqual([line("a", cara, 2), line("b", cara, 3)]);
    expect(givenTo(was, "gone", cara)).toBeNull();
    // Given back to the first person, their old answer does not stand for them.
    expect(one([from(must(givenTo(must(next), "a", ben)).lines), said("a", "u2")], "u1").rows[0]?.state).toBe("waits");
    expect(takersOf([...was.lines, { text: " ", to: asha }]).map(p => p.name)).toEqual(["Ben", "Cara"]);
  });
});

it("starts from what is mine and open", () => {
  const b = (key: string, text: string, more: Partial<OpenBlocker> = {}): OpenBlocker => ({ key, text, name: "Ben", who: "u2", mine: false, helpers: [], ...more } as OpenBlocker);
  const mine = b("k1", "Legal review", { mine: true }), asked = b("k2", "API keys"), helping = b("k3", "The logo", { helpers: [{ id: "me", name: "Me", mine: true }] as never }), other = b("k4", "Nothing to do with me");
  const theirs = see([from([line("a", ben), line("b", ben)]), said("a", "u2")], "u2");
  const found = openOf([mine, asked, helping, other], [{ b: asked } as Need], theirs);
  expect(found.map(o => o.text)).toEqual(["In my way: Legal review", "Answer Ben about “API keys”", "Help Ben with “The logo”", "From Asha: Thing a"]);
  expect(new Set(found.map(o => o.key)).size).toBe(4);
  expect(openOf([b("k", "x".repeat(900), { mine: true })], [], [])[0]?.text).toHaveLength(TEXT_MAX);
});

describe("days off on Schedule", () => {
  const day = (start: string, end: string, more: object = {}) => ({ start: `${start}T00:00`, end: `${end}T00:00`, title: "Lisbon", mine: true, ...more });
  const soon = (...events: unknown[]) => awaySoon({ events }, TODAY);
  it("offers whole days that begin today or tomorrow, two or more in a row", () => {
    expect(soon(day("2026-12-15", "2026-12-19"))).toEqual({ from: "2026-12-15", end: "2026-12-19" });
    expect(soon(day(TODAY, "2026-12-16"))).toMatchObject({ from: TODAY });
    expect(soon(day("2026-12-15", "2026-12-16"), day("2026-12-16", "2026-12-18", {}))).toEqual({ from: "2026-12-15", end: "2026-12-18" });
    expect(soon(day("2026-12-15", "2026-12-18", { mine: false, busy: true }))).toEqual({ from: "2026-12-15", end: "2026-12-18" });
  });
  it("leaves alone what is not the person’s own, one day, later, or not whole days", () => {
    for (const e of [day("2026-12-15", "2026-12-16"), day("2026-12-16", "2026-12-20"), day("2026-12-01", "2026-12-20"), day("2026-12-15", "2026-12-19", { mine: false }), { ...day("2026-12-15", "2026-12-19"), start: "2026-12-15T09:00" }, null, 4]) expect(soon(e)).toBeNull();
    for (const out of [null, "x", {}, { events: [], problem: "Closed" }, { events: 3 }]) expect(awaySoon(out, TODAY)).toBeNull();
  });
});

it("tidies only its own old entries", () => {
  const DAY = 86_400_000, now = 100 * DAY, old = now - 8 * DAY;
  const at = (e: HandEntry, when: number) => ({ ...e, at: when });
  const room = [at(from([], { closed: true }), old), at(said("a", "u2"), old), at(said("a", "u3"), old)];
  expect(outdated(room, "u1", TODAY, now, 500).map(o => o.id)).toEqual(["h:u1"]);
  expect(outdated(room, "u2", TODAY, now, 500).map(o => o.id)).toEqual(["a:a~u2"]);
  const on = [at(from([line("a", ben)]), old), at(said("a", "u2"), old), at(said("b", "u2"), old)];
  expect(outdated(on, "u1", TODAY, now, 500)).toEqual([]);
  expect(outdated(on, "u2", TODAY, now, 500).map(o => o.id)).toEqual(["a:b~u2"]);
  // Closed a moment ago, it can still be put back; a room that is nearly full waits a day.
  const fresh = [at(from([], { closed: true }), now - 2 * DAY), at(said("a", "u2"), old)];
  expect(outdated(fresh, "u2", TODAY, now, 500)).toEqual([]);
  expect(outdated(fresh, "u1", TODAY, now, 2).map(o => o.id)).toEqual(["h:u1"]);
  expect(outdated(on, "u1", "2027-03-14", now, 500).map(o => o.id)).toEqual(["h:u1"]);
});

it("owes only the sign-offs its own word is on, and that nobody signed since", () => {
  const add = (id: string, title: string): SignEntry => ({ id: `l:m1:${id}`, value: { kind: "line", on: "m1", title, name: "Ben" }, seq: ++seq, by: "u2", at: 1 });
  const says = (id: string, by: string, say: "signed" | "not_ready", words: string): SignEntry => ({ id: saidKey(`l:m1:${id}`, by), value: { kind: "said", on: "m1", line: `l:m1:${id}`, words, name: "x", say }, seq: ++seq, by, at: 2 });
  const room = [add("1", "Legal"), says("1", "u1", "not_ready", "Legal"), add("2", "Copy, second draft"), says("2", "u1", "signed", "Copy"), add("3", "Tests"), says("3", "u1", "signed", "Tests"),
    add("4", "Docs"), says("4", "u2", "not_ready", "Docs"), add("5", "Icons, new"), says("5", "u1", "signed", "Icons"), says("5", "u2", "signed", "Icons, new")];
  expect(owedSignoffs(room, [{ id: "m1", title: "Spring" }], "u1", 10).map(o => o.text)).toEqual(["Sign off “Legal” for Spring", "Sign off “Copy, second draft” for Spring"]);
  expect(owedSignoffs(room, [], "u1", 10)).toEqual([]);
});
