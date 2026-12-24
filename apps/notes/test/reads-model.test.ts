// Who has read a note, and whether it is still the note they read (src/reads/model.ts).
import { describe, expect, it } from "vitest";
import type { Entry } from "../src/comments/model";
import { OLD_MS, askKey, askedWords, clearable, countWords, dayWords, problemWith, readAll, readKey, readingOf, sameText, sketchOf, withPeople, type AskValue, type ReadValue, type Value } from "../src/reads/model";

const A = { id: "usr_asha", name: "Asha" }, P = { id: "usr_priya", name: "Priya" }, B = { id: "usr_ben", name: "Ben" };
const TEXT = "# Launch plan\n\nWe leave on Friday at 9:30, and nobody pays more than 40 euros.\n\n- [ ] bread and cheese\n- [ ] the red balloon";
const ask = (by: typeof A, to: (typeof A)[], at: number, more: Partial<AskValue> = {}): Entry => ({ id: askKey("n_a", by.id), by: by.id, at, value: { t: "ask", v: 1, note: "n_a", to: to.map((p) => ({ ...p, at })), by, at, ...more } satisfies AskValue });
const read = (by: typeof A, at: number, text = TEXT): Entry => ({ id: readKey("n_a", by.id), by: by.id, at, value: { t: "read", v: 1, note: "n_a", text: sketchOf(text), by, at } satisfies ReadValue });
const now = (entries: Entry[], me = A.id, text = TEXT) => readingOf(readAll(entries).get("n_a"), sketchOf(text), me);
const states = (entries: Entry[], text = TEXT) => Object.fromEntries((now(entries, A.id, text)?.people ?? []).map((p) => [p.name, p.state]));

describe("the same text or another", () => {
  const same = (change: (t: string) => string) => sameText(sketchOf(TEXT), sketchOf(change(TEXT)));
  it.each<[string, (t: string) => string]>([
    ["a typo put right", (t) => t.replace("cheese", "cheeses")],
    ["a ticked to-do", (t) => t.replace("- [ ] bread", "- [x] bread")],
    ["bold words, capitals and commas", (t) => t.replace("Friday", "**FRIDAY**,").replace("\n\n- ", "\n\n\n* ")],
    ["two words added", (t) => `${t} please thanks`],
  ])("%s is the same", (_what, change) => { expect(same(change)).toBe(true); });
  it.each<[string, (t: string) => string]>([
    ["another time", (t) => t.replace("9:30", "8:15")],
    ["another price", (t) => t.replace("40", "60")],
    ["a sentence turned round", (t) => t.replace("We leave", "We do not leave")],
    ["a sentence added", (t) => `${t}\n\nEveryone brings their own blanket this time.`],
    ["a line taken out", (t) => t.replace("We leave on Friday at 9:30, and nobody pays more than 40 euros.", "")],
  ])("%s is another version", (_what, change) => { expect(same(change)).toBe(false); });
  it("works for a long note and other scripts, and is always as long", () => {
    const long = "word ".repeat(20_000);
    expect(sketchOf(long)).toHaveLength(128);
    expect(sameText(sketchOf(long), sketchOf(`${long} one more sentence with several new words`))).toBe(false);
    expect(sameText(sketchOf("சனிக்கிழமை காலை"), sketchOf("சனிக்கிழமை காலை"))).toBe(true);
    expect(sketchOf("")).toHaveLength(128);
  });
});

describe("who has read it", () => {
  it("is everyone asked by anybody, each once, those who have not read it first", () => {
    const got = now([ask(A, [P, B], 10), ask(P, [B, A], 20), read(B, 30)]);
    expect(got?.people.map((p) => [p.name, p.state])).toEqual([["Asha", "waiting"], ["Priya", "waiting"], ["Ben", "read"]]);
    expect(countWords(got?.people ?? [])).toBe("1 of 3 have read it");
    expect(got?.waiting.map((a) => a.by.name)).toEqual(["Priya"]);
  });
  it("is an earlier version once the text really changed, and nobody is asked again by that", () => {
    const entries = [ask(A, [P, B], 10), read(P, 30)], later = `${TEXT}\n\nEveryone brings their own blanket this time.`;
    expect(states(entries, later)).toEqual({ Priya: "earlier", Ben: "waiting" });
    expect(now(entries, P.id, later)?.waiting).toEqual([]);
    expect(now([ask(A, [P, B], 40), read(P, 30)], P.id, later)?.waiting).toHaveLength(1);
    expect(now([ask(A, [P, B], 40), read(P, 30)], P.id)?.waiting).toEqual([]);
  });
  it("does not count what somebody else wrote in a person's name, or what cannot be read", () => {
    expect(states([ask(A, [P], 10), { ...read(P, 20), by: "usr_ben" }])).toEqual({ Priya: "waiting" });
    expect(now([{ ...ask(A, [P], 10), by: "usr_ben" }])).toBeNull();
    expect(now([{ ...ask(A, [P], 10), id: askKey("n_b", A.id) }])).toBeNull();
  });
  it("answers without anyone asking say nothing", () => { expect(now([read(P, 20)])).toBeNull(); });
  it("asking again adds people, moves the time of those asked anew, and leaves the others", () => {
    const was = now([ask(A, [P], 10)])?.asks[0];
    expect(withPeople(was, [B], 50)).toEqual([{ ...P, at: 10 }, { ...B, at: 50 }]);
    expect(withPeople(was, [P], 50)).toEqual([{ ...P, at: 50 }]);
  });
});

describe("a value from a teammate", () => {
  const good = ask(A, [P], 10);
  it("is taken when it is whole", () => { expect([problemWith(good.id, good.value), problemWith(read(P, 5).id, read(P, 5).value)]).toEqual([null, null]); });
  it.each<[string, Record<string, unknown>]>([
    ["nobody asked", { to: [] }], ["somebody without a name", { to: [{ id: "x", at: 1 }] }], ["too many", { to: Array.from({ length: 101 }, (_, i) => ({ id: `u${i}`, name: "x", at: 1 })) }],
    ["a day that is none", { day: "2026-02-31" }], ["no note", { note: "" }], ["another kind", { t: "read" }], ["a newer kind", { v: 2 }],
  ])("%s is refused", (_what, over) => { expect(problemWith(good.id, { ...(good.value as Value), ...over })).not.toBeNull(); });
});

describe("words", () => {
  const today = "2026-12-24";
  it("says the day as a person would", () => {
    expect([undefined, today, "2026-12-25", "2026-12-28", "2026-12-31", "2026-12-20", "2027-01-09"].map((d) => dayWords(d, today)))
      .toEqual(["", "today", "by tomorrow", "by Monday", expect.stringContaining("31"), expect.stringContaining("20"), expect.stringContaining("2027")]);
  });
  it("says who asks, with the first day of several", () => {
    const a = (by: typeof A, day?: string) => ({ by, mine: false, to: [], at: 1, pending: false, ...(day ? { day } : {}) });
    expect(askedWords([a(P, "2026-12-28")], today)).toBe("Priya asked you to read this by Monday");
    expect(askedWords([a(P, "2026-12-28"), a(B, today)], today)).toBe("Priya and Ben asked you to read this today");
    expect(askedWords([a(P), a(B), a(A)], today)).toBe("3 teammates asked you to read this");
  });
  it("counts one person by name, and all as all", () => {
    expect(countWords(now([ask(A, [P], 10)])?.people ?? [])).toBe("Priya has not read it yet");
    expect(countWords(now([ask(A, [P], 10), read(P, 20)])?.people ?? [])).toBe("Priya has read it");
    expect(countWords(now([ask(A, [P, B], 10), read(P, 20), read(B, 20)])?.people ?? [])).toBe("All 2 have read it");
  });
});

it("clears what belongs to notes that are gone, and old answers nobody asks for", () => {
  const entries = [ask(A, [P], 10), read(P, 10), { ...read(B, 10), id: readKey("n_b", B.id), value: { ...(read(B, 10).value as ReadValue), note: "n_b" } }];
  expect(clearable(entries, () => true, OLD_MS)).toEqual([]);
  expect(clearable(entries, () => true, OLD_MS + 20)).toEqual([readKey("n_b", B.id)]);
  expect(clearable(entries, (id) => id === "n_b", 20)).toEqual([askKey("n_a", A.id), readKey("n_a", P.id)]);
});
