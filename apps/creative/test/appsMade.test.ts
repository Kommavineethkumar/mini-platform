// The apps a session led to (appsMade.ts): what the room may hold, what is read of an answer, which apps show and what a press on one
// does, and who puts one in the room, once.
import { describe, expect, it } from "vitest";
import { aboutApp, appsOf, keptMade, madeWrites, readMade, type HeardApp } from "../src/appsMade";
import { madeId, type MadeItem } from "../src/madeItems";
import { boardOf, removalOf, validItem, type Entry, type Item } from "../src/model";
import { takenUp } from "../src/sessionInStep";

const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben" }, NOW = 100;
const made = (over: Partial<MadeItem> = {}): MadeItem => ({ t: "made", project: "p1", name: "Tally", by: ben, at: 1, ...over });
const card = (): Item => ({ t: "card", text: "Count tea", lane: "decided", by: ben, at: 1 });
const answer = (over: object = {}) => ({ id: "p1", name: "Tally", version: 2, params: { session: "s1" }, ...over });
const all = () => true;

describe("in the room", () => {
  it("keeps one app at its own place, with its name, its ids and nothing else", () => {
    expect(validItem("made:p1", made())).toBeNull();
    expect(validItem("made:p1", made({ app: "com.acme.tally", card: "c1" }))).toBeNull();
    const bad: [string, unknown][] = [
      ["made:p2", made()], ["p1", made()], ["made:c1", card()], ["made:p1", { ...made(), ask: "x" }], ["made:p1", made({ name: " " })], ["made:p1", made({ name: "x".repeat(121) })], ["made:", made({ project: "" })],
      ["made:../x", made({ project: "../x" })], ["made:p1", made({ app: "Not an id" })], ["made:p1", made({ card: "a b" })], ["made:p1", made({ card: "" })], ["made:p1", { ...made(), by: undefined }], ["made:p1", { ...made(), at: "now" }],
    ];
    for (const [id, value] of bad) expect(validItem(id, value), JSON.stringify([id, value])).toBeTypeOf("string");
  });

  it("goes with its card, and is no card, vote or count; a card with one is somebody's", () => {
    const entries: Entry<Item>[] = [{ id: "c1", value: card() }, { id: madeId("p1"), value: made({ card: "c1" }) }, { id: madeId("p2"), value: made({ project: "p2" }) }];
    expect(removalOf(entries, "c1").map((o) => o.id)).toEqual(["c1", "made:p1"]);
    expect(removalOf(new Set(entries), "c1").map((o) => o.id)).toEqual(["c1", "made:p1"]);
    expect(boardOf(entries, "brainstorm", "me")).toMatchObject({ cards: 1, votes: 0 });
    expect([takenUp(entries, "c1"), takenUp(entries, "c2"), keptMade(entries).length]).toEqual([true, false, 2]);
  });
});

it("an answer is read strictly, and what is from another session or from no card is not this one's", () => {
  for (const no of [null, "x", {}, { apps: "x" }]) expect(readMade(no, "s1")).toBeNull();
  expect(readMade({ apps: [
    answer({ published: true, appId: "com.acme.tally" }), answer({ id: "p2", params: { session: "s1", card: "c1" }, appId: "../x" }), answer({ params: { session: "s2" } }), answer({ params: { session: "s1", card: "../x" } }),
    answer({ params: undefined }), answer({ id: "" }), answer({ name: "  " }), null,
  ] }, "s1")).toEqual([{ project: "p1", name: "Tally", app: "com.acme.tally" }, { project: "p2", name: "Tally", card: "c1" }]);
});

describe("what shows", () => {
  const said: HeardApp[] = [{ project: "p2", name: "Rota", card: "c1" }, { project: "p1", name: "Tally 2" }];

  it("is this person's own first, as their Builder says, then the others', without those whose card is gone", () => {
    const kept = [made({ by: asha }), made({ project: "p3", name: "Old", at: 3 }), made({ project: "p4", name: "New", at: 4, card: "c1" }), made({ project: "p5", card: "gone" })];
    expect(appsOf(kept, said, null, "me", (c) => c === "c1")).toEqual([
      { project: "p2", name: "Rota", card: "c1", opens: "builder" }, { project: "p1", name: "Tally 2", opens: "builder" },
      { project: "p4", name: "New", card: "c1", whose: "Ben" }, { project: "p3", name: "Old", whose: "Ben" },
    ]);
  });

  it("a teammate's opens the app itself where it is, else says whose Builder it is in", () => {
    const one = (kept: MadeItem, here: string[] | null, heard: HeardApp[] | null = []) => { const [a] = appsOf([kept], heard, here && new Set(here), "me", all); return a && [a.opens, aboutApp(a)]; };
    expect(one(made({ app: "com.acme.tally" }), ["com.acme.tally"])).toEqual(["app", "Open it"]);
    expect(one(made({ app: "com.acme.tally" }), [])).toEqual([undefined, "In Ben's Builder"]);
    expect(one(made(), ["com.acme.tally"])).toEqual([undefined, "In Ben's Builder"]);
    // One's own opens Builder, until Builder says that it does not have it here.
    expect(one(made({ by: asha }), null, null)).toEqual(["builder", "Open it in Builder"]);
    expect(one(made({ by: asha }), [])).toEqual([undefined, "Not in your Builder here"]);
    expect(one(made({ by: asha, app: "com.acme.tally" }), ["com.acme.tally"])).toEqual(["app", "Open it"]);
  });
});

describe("what goes into the room", () => {
  const writes = (said: HeardApp[], rows: Record<string, { value: Item; seq: number; pending?: boolean }> = {}) => madeWrites(said, (id) => rows[id], asha, NOW);
  const heard: HeardApp = { project: "p1", name: "Tally" };

  it("is an app of this person's own, once, and none whose card is gone", () => {
    expect(writes([heard])).toEqual([{ id: "made:p1", value: made({ by: asha, at: NOW }), ifSeq: 0 }]);
    expect(writes([{ ...heard, card: "c1", app: "com.acme.tally" }], { c1: { value: card(), seq: 1 } })[0]?.value).toEqual(made({ by: asha, at: NOW, card: "c1", app: "com.acme.tally" }));
    for (const w of writes([heard])) expect(validItem(w.id, w.value)).toBeNull();
    expect(writes([{ ...heard, card: "c1" }])).toEqual([]);
  });

  it("is written again only by who wrote it, and only when its name or its id in Mini is another", () => {
    const mine = (over: Partial<MadeItem> = {}, more: object = {}) => ({ "made:p1": { value: made({ by: asha, ...over }), seq: 7, ...more } });
    expect(writes([heard], mine())).toEqual([]);
    expect(writes([{ ...heard, name: "Tea" }], mine({ app: "com.acme.tally" }))).toEqual([{ id: "made:p1", value: made({ by: asha, name: "Tea", app: "com.acme.tally" }), ifSeq: 7 }]);
    expect(writes([{ ...heard, app: "com.acme.tally" }], mine())[0]?.value).toEqual(made({ by: asha, app: "com.acme.tally" }));
    expect(writes([heard], mine({ app: "com.acme.tally" }))).toEqual([]);
    expect(writes([{ ...heard, name: "Tea" }], mine({}, { pending: true }))).toEqual([]);
    expect(writes([{ ...heard, name: "Tea" }], { "made:p1": { value: made(), seq: 7 } })).toEqual([]);
  });
});
