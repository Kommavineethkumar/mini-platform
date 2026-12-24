// @vitest-environment happy-dom
// A deck shared with a workspace, as a person uses it: the real view on the real worker, with a team room in memory.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, shown: undefined as unknown, open: (_key: string): unknown => undefined, collab: undefined as unknown, workspace: "w1", calls: [] as string[],
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = async (action: string, input: unknown) => { h.calls.push(action); return JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { actor: { kind: "app", appId: "dev.mini.flashcards" } }))); };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { ...(await orig<object>()), mini: {
    call, typed: () => ({ call }), on, settings: {}, get context() { return { workspace: h.workspace }; }, get collab() { return h.collab; },
    onViewParams: () => () => {}, updateSettings: async () => ({}), ui: { setTitle: () => {} },
    shared: { show: (item: unknown) => { h.shown = item; }, onOpen: (fn: (key: string) => unknown) => { h.open = fn; return () => {}; } },
  } };
});
import { App } from "../src/App";
import { team } from "./teamRoom";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const emit = async (name: string, e: unknown = {}) => { await act(async () => { for (const fn of [...(h.listeners.get(name) ?? [])]) fn(e); await new Promise((r) => setTimeout(r, 160)); }); await settle(); };
/** What storage tells every page after a write, and the pages then do. */
const heard = async () => { for (let i = 0; i < 2; i++) await emit("storage.changed", { key: "deck:x" }); };
const open = async () => { await act(async () => { render(<App />, root); }); await settle(); };
const run = <T,>(action: string, input: object) => h.host.run<T>(worker, action, input, { actor: { kind: "app", appId: "dev.mini.flashcards" } });
const add = (deck: string, words: string[]) => run("flashcards.cards.add.v1", { deck, cards: words.map((w) => ({ front: w, back: `${w} back` })) });
const deck = async (name: string) => (await run<{ cards: { id: string; front: string; paused?: boolean }[] }>("flashcards.deck.get.v1", { deck: name })).cards;
const fronts = async (name: string) => (await deck(name)).map((c) => c.front).sort();
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button, input, textarea")];
const has = (name: string) => controls().some((e) => nameOf(e) === name);
const find = (name: string) => { const e = controls().find((x) => nameOf(x) === name) ?? controls().find((x) => nameOf(x).startsWith(name)); if (!e) throw new Error(`There is no ${name}. There is: ${controls().map(nameOf).join(" | ")}`); return e; };
const press = async (name: string) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string) => { const e = find(name) as HTMLInputElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const inDialog = async (name: string) => { const e = [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((b) => nameOf(b) === name); if (!e) throw new Error(`no ${name} in the dialog`); await act(async () => e.click()); await settle(); };
const text = () => document.body.textContent ?? "";
const title = () => document.querySelector("h1")?.textContent;

const S = "asha00000001", ROOM = `deck-${S}`;
/** A deck that Asha shares in Studio. */
const ashas = (words = ["uno", "dos"], name = "Spanish") => {
  const head = { name, from: "asha", who: "Asha" };
  team.put("decks", `d:${S}`, { ...head, cards: words.length }); team.put(ROOM, "deck", head);
  for (const [i, w] of words.entries()) team.put(ROOM, `c:card0${i}`, { front: w, back: `${w} back`, who: "Asha" });
};
const change = async (work: () => void) => { await act(async () => work()); await settle(); await heard(); };
const cards = (room = ROOM) => team.entries(room).filter((e) => e.id.startsWith("c:")).map((e) => (e.value as { front: string }).front).sort();
const mineIs = () => team.entries("decks")[0]?.id.slice(2) ?? "";

beforeEach(() => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime(), context: { workspace: "w1" } }); restore = h.host.clock.install();
  h.listeners.clear(); h.shown = undefined; h.calls = []; team.reset(); h.collab = team.collab; team.state.scope = team.team();
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

describe("in a personal workspace", () => {
  it("has no word of any of this, and opens nothing", async () => {
    team.state.scope = { ...team.team(), kind: "personal" };
    await add("Spanish", ["uno"]); await open(); await press("Spanish"); await press("More");
    expect(text()).not.toMatch(/share|studio/i); expect(team.state.opened).toBe(0);
  });
});

describe("sharing a deck", () => {
  it("says first what others will see and what they will not, and writes nothing before that", async () => {
    await add("Spanish", ["uno", "dos"]); await add("Private", ["secret"]);
    await run("flashcards.cards.update.v1", { deck: "Spanish", card: (await deck("Spanish"))[0]?.id ?? "", paused: true });
    await open(); await press("Spanish"); await press("More"); await press("Share with Studio");
    expect(text()).toContain("Your reviews, the cards you pause and how well you know them stay yours.");
    expect(team.state.writes).toEqual([]); expect(h.shown).toBeNull();
    await inDialog("Share deck"); await heard();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(text()).toContain("Shared with Studio. The cards are everyone's, and your reviews are only yours.");
    expect(cards(`deck-${mineIs()}`)).toEqual(["dos", "uno"]);
    expect(team.entries("decks").map((e) => e.value)).toEqual([{ name: "Spanish", from: "me1", who: "Ben", cards: 2 }]);
    expect(JSON.stringify(team.state.writes)).not.toMatch(/secret|Private|paused|plan|reps/);
    expect(h.shown).toEqual({ key: mineIs(), title: "Spanish" });
    // Its own row says so, and it is not offered a second time.
    await press("All decks"); expect(text()).toContain("2 cards · 1 paused · With Studio"); expect(text()).not.toContain("In Studio"); expect(h.shown).toBeNull();
  });
  it("sends what is added, changed, deleted and brought back, and nothing for a review or a pause", async () => {
    await add("Spanish", ["uno", "dos"]); await open(); await press("Spanish"); await press("More"); await press("Share with Studio"); await inDialog("Share deck"); await heard();
    const room = `deck-${mineIs()}`;
    await press("More for uno"); await press("Delete card"); await heard();
    expect(text()).toContain("Card deleted for everyone in Studio."); expect(cards(room)).toEqual(["dos"]);
    await press("Undo"); await heard();
    expect(cards(room)).toEqual(["dos", "uno"]);
    await press("More for uno"); await press("Edit card"); expect(text()).toContain("Changes for everyone in Studio."); await write("Front", "uno, una"); await inDialog("Save card"); await heard();
    expect(cards(room)).toEqual(["dos", "uno, una"]);
    await add("Spanish", ["tres"]); await heard();
    expect(cards(room)).toEqual(["dos", "tres", "uno, una"]); expect(team.entries("decks")[0]?.value).toMatchObject({ cards: 3 });
    const writes = team.state.writes.length, syncs = h.calls.filter((c) => c.includes("sync")).length;
    await press("More for dos"); await press("Pause card"); await heard();
    const tres = (await deck("Spanish")).find((c) => c.front === "tres")?.id ?? "", { decks: [own] } = await run<{ decks: { id: string }[] }>("flashcards.decks.list.v1", {});
    await run("flashcards.review.answer.v1", { deck: own?.id, card: tres, answer: "good", reps: 0 }); await heard();
    expect(team.state.writes).toHaveLength(writes); expect(h.calls.filter((c) => c.includes("sync"))).toHaveLength(syncs);
  });
  it("can be stopped by who shared it: the list loses it first, and the cards stay the person's", async () => {
    await add("Spanish", ["uno"]); await open(); await press("Spanish"); await press("More"); await press("Share with Studio"); await inDialog("Share deck"); await heard();
    const room = `deck-${mineIs()}`, before = team.state.writes.length;
    await press("More"); expect(has("Keep my own copy")).toBe(false); await press("Stop sharing");
    expect(text()).toContain("Everyone who added it keeps the copy they have"); await inDialog("Stop sharing"); await heard();
    expect(team.state.writes[before]).toEqual({ op: "del", id: "deck" });
    expect(team.entries(room)).toEqual([]); expect(team.entries("decks")).toEqual([]);
    expect(await fronts("Spanish")).toEqual(["uno"]); expect(text()).not.toContain("Shared with"); expect(text()).toContain("Spanish is no longer shared."); expect(h.shown).toBeNull();
  });
  it("says so when the workspace refuses, and shares nothing", async () => {
    await add("Spanish", ["uno"]); await open(); team.state.refuse = new Error("There is no room here.");
    await press("Spanish"); await press("More"); await press("Share with Studio"); await inDialog("Share deck");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("There is no room here."); expect(text()).not.toContain("Shared with Studio.");
  });
});

describe("a deck that somebody else shares", () => {
  it("is offered on the first screen too, and becomes a deck of one's own, with a way back", async () => {
    ashas(); await open();
    expect(title()).toBe("Make your first deck"); expect(text()).toContain("In Studio"); expect(text()).toContain("2 cards · Shared by Asha");
    await press("Add Spanish to my decks"); await heard();
    expect(title()).toBe("Spanish"); expect(await fronts("Spanish")).toEqual(["dos", "uno"]); expect(has("Review 2 cards")).toBe(true);
    // Read, not written: Asha's cards are hers still.
    expect(team.state.writes).toEqual([]);
    await press("Undo"); await heard();
    expect(title()).toBe("Make your first deck"); expect(has("Add Spanish to my decks")).toBe(true); expect(cards()).toEqual(["dos", "uno"]);
  });
  it("is told apart from the person's own of that name, and does not touch it", async () => {
    await add("Spanish", ["mine"]); ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    expect(title()).toBe("Spanish (Studio)"); expect(await fronts("Spanish")).toEqual(["mine"]); expect(cards()).toEqual(["dos", "uno"]);
  });
  it("follows what others do while it is open, and says who wrote a card last", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await change(() => { team.put(ROOM, "c:card00", { front: "uno, una", back: "one", who: "Asha" }); team.put(ROOM, "c:cardnew", { front: "tres", back: "three", who: "Asha" }); team.drop(ROOM, "c:card01"); });
    expect(await fronts("Spanish")).toEqual(["tres", "uno, una"]); expect(text()).toContain("uno, una");
    await press("More for tres"); await press("Edit card"); expect(text()).toContain("Changes for everyone in Studio. Asha wrote it last."); await inDialog("Cancel");
    await change(() => team.put(ROOM, "deck", { name: "Spanish A1", from: "asha", who: "Asha" }));
    expect(title()).toBe("Spanish A1");
  });
  it("can be kept as a copy, and joined again with Undo", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await press("More"); expect(has("Stop sharing")).toBe(false); await press("Keep my own copy"); await heard();
    expect(text()).toContain("Spanish is only yours now."); expect(text()).not.toContain("The cards are everyone's");
    await change(() => team.put(ROOM, "c:cardnew", { front: "tres", back: "three", who: "Asha" }));
    expect(await fronts("Spanish")).toEqual(["dos", "uno"]);
    await press("Undo"); await heard();
    expect(await fronts("Spanish")).toEqual(["dos", "tres", "uno"]); expect(cards()).toEqual(["dos", "tres", "uno"]);
  });
  it("stays with its cards when it is not shared any more, even when its cards go first", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await change(() => { team.drop(ROOM, "deck"); team.drop(ROOM, "c:card00"); team.drop(ROOM, "c:card01"); team.drop("decks", `d:${S}`); });
    expect(await fronts("Spanish")).toEqual(["dos", "uno"]); expect(text()).toContain("Spanish is no longer shared with Studio. The cards you have stay yours."); expect(text()).not.toContain("The cards are everyone's");
  });
  it("deleted here, is only deleted here", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await press("More"); await press("Delete deck"); await heard();
    expect(text()).toContain("Deleted Spanish from your decks. Studio still has it."); expect(cards()).toEqual(["dos", "uno"]); expect(has("Add Spanish to my decks")).toBe(true);
  });
  it("says so when it is gone by the time it is added, and leaves the list", async () => {
    ashas(); team.drop(ROOM, "deck"); await open(); await press("Add Spanish to my decks");
    expect(await run<{ decks: unknown[] }>("flashcards.decks.list.v1", {})).toMatchObject({ decks: [] }); expect(team.entries("decks")).toEqual([]);
  });
  it("cannot be spoiled by what somebody writes into the room", async () => {
    ashas(); team.put(ROOM, "c:bad001", { front: "<b>", back: 4, who: "x" }); team.put(ROOM, "junk", 1); team.put("decks", "d:zzzzzz", { name: "x" });
    await open(); expect(text()).not.toContain("Add x"); await press("Add Spanish to my decks"); await heard();
    expect(await fronts("Spanish")).toEqual(["dos", "uno"]);
  });
});

describe("someone who may only look", () => {
  it("can add a deck and follow it, sends nothing and is told so", async () => {
    team.state.scope = team.team({ role: "viewer" }); ashas(); await add("Mine", ["x"]);
    await open(); await press("Mine"); await press("More"); expect(has("Share with Studio")).toBe(false); await press("More"); await press("All decks");
    await press("Add Spanish to my decks"); await heard();
    expect(text()).toContain("You can look there, so what you change stays in your copy.");
    await press("More for uno"); await press("Delete card"); await heard();
    expect(text()).toContain("Card deleted."); expect(await fronts("Spanish")).toEqual(["dos"]);
    await change(() => team.put(ROOM, "c:cardnew", { front: "tres", back: "three", who: "Asha" }));
    expect(await fronts("Spanish")).toEqual(["dos", "tres"]); expect(team.state.writes).toEqual([]);
  });
});

describe("without a connection", () => {
  it("works on, says that it may be behind, and sends it all once it is back", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await act(async () => team.setStatus("offline")); await settle();
    expect(text()).toContain("Studio cannot be reached right now, so this may be behind.");
    await add("Spanish", ["tres"]); await heard(); expect(cards()).toEqual(["dos", "uno"]);
    await act(async () => team.setStatus("live")); await settle();
    expect(cards()).toEqual(["dos", "tres", "uno"]); expect(text()).not.toContain("may be behind");
  });
  it("tries once more when a write was refused and the person comes back, not over and over", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    team.state.refuse = new Error("no"); await add("Spanish", ["tres"]); await heard();
    expect(text()).toContain("may be behind");
    const syncs = h.calls.filter((c) => c.includes("sync")).length; await settle(); expect(h.calls.filter((c) => c.includes("sync"))).toHaveLength(syncs);
    team.state.refuse = undefined; await emit("visibility", true); await heard();
    expect(cards()).toEqual(["dos", "tres", "uno"]); expect(text()).not.toContain("may be behind");
  });
  it("in another workspace the deck is still the person's, and says where it is shared", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await act(async () => team.say({ ...team.team({ project: "p1" }) })); await settle(); await heard();
    expect(text()).toContain("Shared with Studio. Changes go both ways while you are there."); expect(h.shown).toBeNull();
  });
});

describe("a teammate's link", () => {
  it("opens the person's own copy, or leads to its line in the list, or says it is gone", async () => {
    await add("Mine", ["x"]); ashas(); await open();
    await act(async () => { h.open(S); }); await settle();
    expect(document.activeElement && nameOf(document.activeElement)).toBe("Add Spanish to my decks"); expect(title()).toBe("Flashcards");
    await press("Add Spanish to my decks"); await heard(); await press("All decks");
    await act(async () => { h.open(S); }); await settle(); expect(title()).toBe("Spanish");
    await act(async () => { h.open("somethingelse"); }); await settle(); expect(text()).toContain("That deck is not shared with Studio any more.");
  });
});
