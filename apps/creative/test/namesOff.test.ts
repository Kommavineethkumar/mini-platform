// Names off (Labs): the rules as pure functions. What an anonymous card and the names entry may hold, which anonymous
// cards are yours on this device, and how the writing round, catch-up, arrivals and the helper count a card with no name.
import { describe, expect, it } from "vitest";
import { catchUpOf, catchUpText } from "../src/catchUp";
import { sumText } from "../src/helper";
import { boardOf, itemProblem, newCards, validEntry, writerOf, type Entry, type Item } from "../src/model";
import {
  anonCard, anonPlaceholder, justSigned, loadMine, MINE_MAX, mineKey, namesLab, namesOffIn, NAMES_ID, rememberMine, signedTitle,
  signPatch, smallRoomText, UNMASK_MS, wroteIt,
} from "../src/namesOff";
import { countText, downOf, roundCount, type Round } from "../src/round";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const named = (id: string, by: typeof me, at: number): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by, at } });
const anon = (id: string, at: number): Entry<Item> => ({ id, value: anonCard(`Card ${id}`, "ideas", at) });
const off: Entry<Item> = { id: NAMES_ID, value: { t: "names", off: true, by: me, at: 1 } };

class MemoryStore {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
}

describe("names off", () => {
  it("is offered only when the setting is exactly true", () => {
    expect(namesLab({ labsNamesOff: true })).toBe(true);
    expect(namesLab({ labsNamesOff: "true" })).toBe(false);
    expect(namesLab(undefined)).toBe(false);
  });

  it("is read from the session, and a session without the entry has names on", () => {
    expect(namesOffIn([])).toBe(false);
    expect(namesOffIn([off])).toBe(true);
    expect(namesOffIn([{ ...off, value: { t: "names", off: false, by: ben, at: 2 } }])).toBe(false);
  });

  it("keeps the names entry under its own id, with its own keys only", () => {
    expect(validEntry(NAMES_ID, off.value)).toBeNull();
    expect(validEntry("c1", off.value)).not.toBeNull();
    expect(validEntry(NAMES_ID, named("c1", me, 5).value)).not.toBeNull();
    expect(itemProblem({ t: "names", off: "yes", by: me, at: 1 })).not.toBeNull();
    expect(itemProblem({ t: "names", off: true, by: me, at: 1, who: "x" })).not.toBeNull();
  });

  it("saves an anonymous card with no name at all, and only its writer's name once they sign it", () => {
    const c = anonCard("Ship it", "ideas", 10);
    expect(c).not.toHaveProperty("by");
    expect(c.anon).toBe(true);
    expect(itemProblem(c)).toBeNull();
    expect(itemProblem({ ...c, named: 20 })).not.toBeNull();
    expect(itemProblem({ ...c, ...signPatch(me, 20) })).toBeNull();
    expect(itemProblem({ ...c, by: me })).not.toBeNull();
    expect(itemProblem({ ...c, fromApp: { app: "builder", at: 10 } })).not.toBeNull();
    expect(itemProblem({ t: "card", text: "x", lane: "ideas", at: 1 })).not.toBeNull();
    expect(writerOf(c)).toBe("Anonymous");
    expect(writerOf({ ...c, by: me })).toBe("Rico");
  });

  it("lifts the mask for a few seconds after a card is signed", () => {
    const c = { ...anonCard("x", "ideas", 1), named: 1000 };
    expect(justSigned(c, 1000)).toBe(true);
    expect(justSigned(c, 1000 + UNMASK_MS)).toBe(false);
    expect(justSigned({ anon: undefined, named: 1000 }, 1000)).toBe(false);
    expect(signedTitle("Ben")).toBe("Written without a name. Ben put their name on it later.");
  });

  it("knows which anonymous cards are yours on this device only, and keeps a bounded list", () => {
    const store = new MemoryStore();
    expect(loadMine("s1", store)).toEqual([]);
    rememberMine("s1", "a", store);
    expect(rememberMine("s1", "b", store)).toEqual(["a", "b"]);
    expect(loadMine("s2", store)).toEqual([]);
    store.setItem(mineKey("s3"), "not json");
    expect(loadMine("s3", store)).toEqual([]);
    for (let i = 0; i < MINE_MAX + 5; i++) rememberMine("s4", `c${i}`, store);
    const kept = loadMine("s4", store);
    expect(kept).toHaveLength(MINE_MAX);
    expect(kept[0]).toBe("c5");
    expect(rememberMine("s5", "x", null)).toEqual(["x"]);
    const mine = new Set(["a"]);
    expect(wroteIt("a", { anon: true }, "me", mine)).toBe(true);
    expect(wroteIt("b", { anon: true }, "me", mine)).toBe(false);
    expect(wroteIt("c", { by: me }, "me", mine)).toBe(true);
  });

  it("counts a writing round's anonymous cards without saying how many people wrote", () => {
    const round: Round = { t: "round", starts: 100, ends: 1000, by: me, at: 100 };
    const entries = [named("n1", ben, 200), anon("a1", 300), anon("a2", 400)];
    const count = roundCount(entries, round);
    expect(count).toEqual({ cards: 3, people: 1, unnamed: 2 });
    expect(countText(count)).toBe("3 cards");
    // Your own anonymous card stays face up for you; someone else's waits face down, and the pile names nobody for it.
    const down = downOf(entries, round, "me", 500, new Set(["a1"]));
    expect(down.map((d) => d.id)).toEqual(["n1", "a2"]);
    expect(down.find((d) => d.id === "a2")?.by).toBe("");
  });

  it("catches up on anonymous cards without names, and leaves out your own", () => {
    const entries = [named("n1", ben, 200), anon("a1", 300), anon("a2", 400)];
    const board = boardOf(entries, "brainstorm", "me", false);
    const caught = catchUpOf(entries, board, "me", 100, false, new Set(["a2"]));
    expect(caught?.cards).toEqual(new Set(["n1", "a1"]));
    expect(caught?.unnamed).toBe(true);
    if (!caught) throw new Error("nothing caught");
    expect(catchUpText(caught)).toMatch(/from Ben and some without a name/);
    const onlyAnon = catchUpOf([anon("a1", 300)], boardOf([anon("a1", 300)], "brainstorm", "me", false), "me", 100, false);
    if (!onlyAnon) throw new Error("nothing caught");
    expect(catchUpText(onlyAnon)).toMatch(/without names/);
    expect(catchUpText(onlyAnon)).not.toMatch(/from/);
  });

  it("does not mark your own anonymous card as new for you", () => {
    const entries = [anon("a1", 300), anon("a2", 400)];
    const board = boardOf(entries, "brainstorm", "me", false);
    expect(newCards(new Set(), board, "me", new Set(["a1"]))).toEqual(["a2"]);
  });

  it("has the helper count only cards when any has no name", () => {
    const entries = [named("n1", ben, 200), named("n2", me, 250), anon("a1", 300)];
    const line = sumText({ board: boardOf(entries, "brainstorm", "me", false), kind: "brainstorm", veiled: false, groups: [] });
    expect(line).toMatch(/^3 cards/);
    expect(line).not.toMatch(/people|person/);
  });

  it("speaks plainly", () => {
    expect(anonPlaceholder("Add an idea")).toBe("Add an idea without your name");
    expect(smallRoomText(0)).toBeNull();
    expect(smallRoomText(1)).toMatch(/only one here/);
    expect(smallRoomText(2)).toBe("With 2 people here, people can still guess who wrote what.");
    expect(smallRoomText(3)).toBeNull();
  });
});
