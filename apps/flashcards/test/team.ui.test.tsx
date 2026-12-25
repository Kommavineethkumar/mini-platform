// @vitest-environment happy-dom
// A deck shared with a workspace, as a person uses it: the real view on the real worker, with a team room in memory.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ discussed: 0, sent: [] as unknown[], hand: undefined as undefined | ((params: object) => void), did: [] as { words: string; item: unknown }[],
  host: null as unknown as TestHost, shown: undefined as unknown, linkable: undefined as unknown, open: (_key: string): unknown => undefined, collab: undefined as unknown, workspace: "w1", calls: [] as string[], apps: [] as object[], events: [] as object[], there: false,
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = async (action: string, input: unknown) => { h.calls.push(action); return JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { actor: { kind: "app", appId: "dev.mini.flashcards" } }))); };
  const across = async (action: string, input: object) => { if (action !== "schedule.event.create.v1") return call(action, input); h.events.push(input); if (h.there) return { created: false, id: "e1", message: "That is already on your schedule." }; return h.events.length > 1 ? { created: false, message: "Schedule is full." } : { created: true }; };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { ...(await orig<object>()), mini: {
    call: across, request: async () => h.apps, typed: () => ({ call }), on, settings: {}, get context() { return { workspace: h.workspace }; }, get collab() { return h.collab; },
    onViewParams: (fn: (params: object) => void) => { h.hand = fn; return () => {}; }, intents: { send: async (o: unknown) => { h.sent.push(o); return { ok: true, status: "opened" }; } }, updateSettings: async () => ({}), ui: { setTitle: () => {} },
    shared: { show: (item: unknown) => { h.shown = item; }, linkable: (item: unknown) => { h.linkable = item; }, onOpen: (fn: (key: string) => unknown) => { h.open = fn; return () => {}; }, onInfo: (fn: (info: { available: boolean }) => void) => { fn({ available: true }); return () => {}; }, discuss: () => { h.discussed += 1; }, did: (words: string, item: unknown) => { h.did.push({ words, item }); }, gone: (item: string) => { h.did.push({ words: "gone", item }); } },
  } };
});
import { App } from "../src/App";
import { dayOf } from "../src/days";
import { ownKey, roundKey } from "../src/round";
import { saying } from "../src/team";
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
const names = () => controls().map(nameOf);
const text = () => (document.body.textContent ?? "").replaceAll(" · , ", " · ");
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
  h.listeners.clear(); h.shown = undefined; h.calls = []; h.did = []; h.sent = []; h.apps = [{ id: "dev.mini.schedule", enabled: true }]; h.events = []; h.there = false; team.reset(); h.collab = team.collab; team.state.scope = team.team();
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
    const deck = mineIs(), room = `deck-${deck}`, round = `round-${deck}`;
    // A round somebody closed Mini on.
    await change(() => team.put(round, "q:0", { tag: "stopped01", card: "card00", front: "uno", choices: ["one", "two"], right: 0 }));
    const before = team.state.writes.length;
    await press("More"); expect(has("Keep my own copy")).toBe(false); await press("Stop sharing");
    expect(text()).toContain("Everyone who added it keeps the copy they have"); await inDialog("Stop sharing"); await heard(); await heard();
    expect(team.state.writes[before]).toEqual({ op: "del", id: "deck" });
    expect(team.entries(room)).toEqual([]); expect(team.entries("decks")).toEqual([]); expect(team.entries(round)).toEqual([]);
    // Nothing the team keeps of it holds its name: not the deck, nor its practice and its race.
    expect(h.did.filter((d) => d.words === "gone").map((d) => d.item)).toEqual([deck, roundKey(deck), ownKey(deck)]);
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
    expect(title()).toBe("Make your first deck"); expect(text()).toContain("In Studio"); expect(text()).toContain("2 cards · Shared by Asha"); expect(document.querySelector("ul.decks")?.getAttribute("role")).toBe("list");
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
  it("says what others added and changed since the person last looked, once, and lists only that on wish", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    expect(text()).not.toContain("since you");
    await press("All decks"); await change(() => { team.put(ROOM, "c:card00", { front: "uno, una", back: "one", who: "Cy" }, "cy"); for (const w of ["tres", "cuatro"]) team.put(ROOM, `c:card${w}`, { front: w, back: `${w} back`, who: "Asha" }); });
    expect(text()).toContain("4 cards · With Studio · 2 added, 1 changed since you looked");
    await press("Spanish"); await heard();
    expect(text()).toMatch(/(Asha and Cy|Cy and Asha) added 2 cards and changed 1 since you last looked\./);
    await press("Show them"); expect(document.querySelectorAll(".cards > li")).toHaveLength(3); expect(text()).toContain("3 cards of 4"); expect(text()).toContain("Changed by Cy"); expect(text()).toContain("Added by Asha");
    await press("Show all cards"); expect(document.querySelectorAll(".cards > li")).toHaveLength(4);
    // One that comes in while the person is there joins them.
    await change(() => team.put(ROOM, "c:cardnew", { front: "cinco", back: "five", who: "Asha" })); expect(text()).toContain("added 3 cards and changed 1");
    await press("All decks"); await heard(); expect(text()).not.toContain("since you looked");
    await press("Spanish"); await heard(); expect(text()).not.toContain("since you last looked");
    // Nobody hears that they looked: only the list was told how many cards there are.
    expect(team.state.writes.filter((w) => !JSON.stringify(w).includes(`"d:${S}"`))).toEqual([]);
  });
  it("does not take a page that nobody sees for a look", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard(); await emit("visibility", false);
    await change(() => team.put(ROOM, "c:cardnew", { front: "tres", back: "three", who: "Asha" }));
    expect((await run<{ decks: { team?: object }[] }>("flashcards.decks.list.v1", {})).decks[0]?.team).toMatchObject({ news: { added: 1, changed: 0 } });
    await emit("visibility", true); await heard(); expect(text()).toContain("Asha added 1 card since you last looked.");
    expect((await run<{ decks: { team?: object }[] }>("flashcards.decks.list.v1", {})).decks[0]?.team).not.toHaveProperty("news");
  });
  it("can have a day to know it by: each sees what it takes them, and gets more cards only when they say so", async () => {
    const words = Array.from({ length: 28 }, (_, i) => `w${String(i).padStart(2, "0")}`);
    ashas(words); const today = Math.round(Date.UTC(2026, 11, 24) / 86_400_000);
    team.put("decks", `b:${S}`, { name: "Spanish", from: "asha", who: "Asha", day: today + 1 });
    await open(); expect(text()).toContain("28 cards · Shared by Asha · Know it by tomorrow");
    await press("Add Spanish to my decks"); await heard();
    expect(text()).toContain("Know it by tomorrow, set by Asha. 28 cards left to begin: that takes 14 a day."); expect(has("Review 10 cards")).toBe(true);
    const row = async () => (await run<{ decks: { ready: number; team?: { by?: number; fresh: number; begun: number } }[] }>("flashcards.decks.list.v1", {})).decks[0];
    await press("Learn 14 a day"); await heard();
    expect(text()).toContain("28 cards left to begin, 14 a day."); expect(text()).toContain("You get 14 new cards a day until tomorrow."); expect(has("Review 14 cards")).toBe(true);
    await press("Undo"); await heard(); expect(has("Review 10 cards")).toBe(true); await press("Learn 14 a day"); await heard();
    // Halfway through today's, it is still 14 a day.
    const { deck: { id: own }, cards: [first] } = await run<{ deck: { id: string }; cards: { id: string }[] }>("flashcards.deck.get.v1", { deck: "Spanish" }); await run("flashcards.review.answer.v1", { deck: own, card: first?.id, answer: "good", reps: 0 }); await heard();
    expect(await row()).toMatchObject({ team: { fresh: 27, begun: 1, by: today + 1 } }); expect(text()).toContain("27 cards left to begin, 14 a day.");
    expect(team.state.writes).toEqual([]);
    // Asha moves the day: what the person said yes to was the other one.
    await change(() => team.put("decks", `b:${S}`, { name: "Spanish", from: "asha", who: "Asha", day: today + 3 })); await heard();
    expect((await row())?.team).not.toHaveProperty("by"); expect(text()).toContain("Know it by Sunday, set by Asha. 27 cards left to begin: your 10 a day get you there.");
    await press("More for this day"); await press("Take the day back"); await heard(); expect(text()).not.toContain("Know it by"); expect(team.entries("decks").some((e) => e.id.startsWith("b:"))).toBe(false);
    await press("Undo"); await heard(); expect(text()).toContain("Know it by Sunday, set by Ben.");
    await press("All decks"); expect(text()).toContain("28 cards · With Studio · Know it by Sunday");
  });
  describe("who knows it by its day", () => {
    const today = Math.round(Date.UTC(2026, 11, 24) / 86_400_000), by = () => team.entries("decks").find((e) => e.id === `b:${S}`)?.value as { day: number; known?: { who: string }[] } | undefined, who = () => by()?.known?.map((k) => k.who);
    const day = (known?: string[], on = today + 3) => ({ name: "Spanish", from: "asha", who: "Asha", day: on, ...(known ? { known: known.map((w) => ({ from: w.toLowerCase(), who: w })) } : {}) });
    beforeEach(async () => { ashas(); team.put("decks", `b:${S}`, day()); await open(); await press("Add Spanish to my decks"); await heard(); });
    it("is said once they say so themselves, and nothing of anyone else", async () => {
    expect(text()).not.toContain("know it."); expect(has("I know it")).toBe(false);
    await change(() => team.put("decks", `b:${S}`, day(["Asha"]))); expect(text()).toContain("Asha knows it.");
    // Somebody who knew it before Flashcards can say so too, and take it back.
    await press("More for this day"); await press("I know it"); await heard(); expect(who()).toEqual(["Asha", "Ben"]); expect(text()).toContain("You and Asha know it."); expect(text()).toContain("Studio sees that you know it.");
    await press("Undo"); await heard(); expect(who()).toEqual(["Asha"]); await press("More for this day"); await press("I know it"); await heard(); await press("More for this day"); expect(has("I know it")).toBe(false); await press("I do not know it yet"); await heard(); expect(who()).toEqual(["Asha"]);
    });
    it("is asked on the line with every card begun, and names a few", async () => {
    await change(() => team.put("decks", `b:${S}`, day(["Asha"])));
    // With every card begun it is the button on the line.
    const { cards } = await run<{ cards: { id: string }[] }>("flashcards.deck.get.v1", { deck: "Spanish" }); const { decks: [mine] } = await run<{ decks: { id: string }[] }>("flashcards.decks.list.v1", {});
    for (const c of cards) await run("flashcards.review.answer.v1", { deck: mine?.id, card: c.id, answer: "good", reps: 0 }); await heard();
    expect(text()).toContain("You have begun every card. Asha knows it."); await press("I know it"); await heard(); expect(who()).toEqual(["Asha", "Ben"]);
    await change(() => team.put("decks", `b:${S}`, day(["Asha", "Cy", "Dee", "Eli", "Fay"]))); expect(text()).toContain("Asha, Cy, Dee and 2 others know it.");
    });
    it("stays when the day moves, and goes with the day", async () => {
    await change(() => team.put("decks", `b:${S}`, day(["Asha", "Ben"])));
    // Another day keeps it; taking the day back takes it along, and Undo brings both.
    await press("More for this day"); await press("Change the day"); await write("Know it by", "2026-12-30"); await inDialog("Save the day"); await heard(); expect([by()?.day, who()]).toEqual([today + 6, ["Asha", "Ben"]]);
    await press("More for this day"); await press("Take the day back"); await heard(); expect(by()).toBeUndefined(); await press("Undo"); await heard(); expect([by()?.day, who()]).toEqual([today + 6, ["Asha", "Ben"]]);
    });
    it("has an Undo that keeps what others said since", async () => {
    await change(() => team.put("decks", `b:${S}`, day(["Asha", "Ben"], today + 6)));
    await press("More for this day"); await press("Change the day"); await write("Know it by", "2026-12-28"); await inDialog("Save the day"); await heard();
    await change(() => team.put("decks", `b:${S}`, day(["Asha", "Ben", "Cy"], today + 4))); await press("Undo"); await heard(); expect([by()?.day, who()]).toEqual([today + 6, ["Asha", "Ben", "Cy"]]);
    });
    it("lets a newer day be on Undo, and is gone when the day is over", async () => {
    await change(() => team.put("decks", `b:${S}`, day(["Asha", "Ben"], today + 6)));
    await press("More for this day"); await press("Change the day"); await write("Know it by", "2026-12-28"); await inDialog("Save the day"); await heard();
    await change(() => team.put("decks", `b:${S}`, day(["Asha"], today + 9))); await press("Undo"); await heard(); expect([by()?.day, who()]).toEqual([today + 9, ["Asha"]]); expect(text()).toContain("The day was changed since, so it stays.");
    // A day that is over took it along.
    await change(() => team.put("decks", `b:${S}`, day(["Asha"], today - 1))); await press("More"); await press("Set a day to know it by"); await inDialog("Set the day"); await heard(); expect(who()).toBeUndefined();
    });
  });
  it("gets its day from anyone who may write there, a week away at first, and none that is over", async () => {
    ashas(); await open(); await press("Add Spanish to my decks"); await heard();
    await press("More"); await press("Set a day to know it by"); const day = find("Know it by") as HTMLInputElement; expect(day.value).toBe("2026-12-31");
    await write("Know it by", "2026-12-20"); await inDialog("Set the day"); expect(text()).toContain("Choose a day that is still to come."); expect(team.entries("decks").some((e) => e.id.startsWith("b:"))).toBe(false);
    await write("Know it by", "2026-12-26"); await inDialog("Set the day"); await heard();
    expect(text()).toContain("Know it by Saturday, set by Ben. 2 cards left to begin: your 10 a day get you there."); await press("More"); expect(has("Set a day to know it by")).toBe(false);
    team.put("decks", `b:${S}`, { name: "Spanish", from: "asha", who: "Asha", day: 20_000 }); await heard(); expect(text()).not.toContain("set by");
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

describe("linked to something in another app", () => {
  it("opens the person's own deck by its key, also without a team, and names it to Mini alone", async () => {
    team.state.scope = { ...team.team(), kind: "personal" };
    await add("Spanish", ["uno"]); const { decks: [own] } = await run<{ decks: { id: string }[] }>("flashcards.decks.list.v1", {});
    await open(); expect(h.linkable).toBeNull();
    await act(async () => { h.open(`mine:${own?.id}`); }); await settle(); expect(title()).toBe("Spanish");
    expect(h.linkable).toEqual({ key: `mine:${own?.id}`, title: "Spanish" }); expect(h.shown).toBeNull();
    await press("All decks"); expect(h.linkable).toBeNull();
    await act(async () => { h.open("mine:nope"); }); await settle(); expect(text()).toContain("That deck is no longer here.");
  });
  const BUSY = "Finish or close what is open in Flashcards first.", follow = async (key: string) => { await act(async () => { h.open(key); }); await settle(); };
  it("takes nothing half done away: a card being changed, and cards being checked with a tick or new words", async () => {
    ashas(); await add("Mine", ["x"]);
    const { decks: [own] } = await run<{ decks: { id: string }[] }>("flashcards.decks.list.v1", {}), links = [`mine:${own?.id}`, S];
    await open(); await press("Add Spanish to my decks"); await heard(); await press("More for uno"); await press("Edit card"); await write("Back", "one");
    for (const key of links) { await follow(key); expect(text()).toContain(BUSY); expect((find("Back") as HTMLInputElement).value).toBe("one"); }
    await inDialog("Cancel"); await follow(`mine:${own?.id}`); expect(title()).toBe("Mine");
    const { id } = await h.host.run<{ id: string }>(worker, "flashcards.cards.suggest.v1", { source: { kind: "note", id: "n1", title: "Cells" }, cards: [{ front: "A cell", back: "Small", quote: "A cell is small." }] }, { actor: { kind: "agent" } } as never);
    const check = async () => { await act(async () => { h.hand?.({ check: id }); }); await settle(); expect(title()).toBe("Check these cards"); };
    // Only looked at, nothing is lost.
    await check(); await follow(`mine:${own?.id}`); expect(title()).toBe("Mine");
    const tick = async () => { await act(async () => document.querySelector<HTMLInputElement>(".suggested input")?.click()); await settle(); };
    await check(); await tick();
    for (const key of links) { await follow(key); expect(text()).toContain(BUSY); expect(title()).toBe("Check these cards"); }
    await tick(); await press("Edit A cell"); await write("Back", "Very small"); await inDialog("Save card");
    for (const key of links) { await follow(key); expect(text()).toContain(BUSY); expect(text()).toContain("Very small"); }
  });
  it("never opens a team's deck for a key of the person's own", async () => {
    ashas(); await open(); await act(async () => { h.open(`mine:${S}`); }); await settle();
    expect(text()).toContain("That deck is no longer here."); expect(title()).not.toBe("Spanish");
  });
});

describe("ways to remember a card", () => {
  const WAYS = `ways-${S}`, key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  const start = async () => { ashas(["uno"]); await open(); await press("Add Spanish to my decks"); await heard(); };
  it("are there with the answer and not before it, and one's own is left, changed and taken back", async () => {
    await start(); team.put(WAYS, "w:card00:asha", { text: "One finger up.", who: "Asha" });
    await press("Review 1 card"); expect(text()).not.toContain("One finger up."); await key("w"); expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Show answer"); expect(text()).toContain("One finger up. Asha");
    await key("w"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("Everyone in Studio who has this deck sees it with the answer, and your name.");
    await inDialog("Save"); expect(text()).toContain("Write a way to remember it.");
    await write("Yours", "  Like the card\n game. "); await inDialog("Save");
    expect(team.entries(WAYS).map((e) => [e.id, e.value])).toContainEqual(["w:card00:me1", { text: "Like the card game.", who: "Ben" }]);
    expect(text()).toContain("Like the card game. You");
    await press("Change yours"); await write("Yours", ""); await inDialog("Remove");
    expect(team.entries(WAYS)).toHaveLength(1); expect(text()).not.toContain("Like the card game."); expect(has("Add yours")).toBe(true);
    // The review itself went on as it was.
    await key("4"); expect(text()).toContain("1 card reviewed");
  });
  it("can be left from the deck, with a way back, and go when the deck is not shared any more", async () => {
    await add("Mine", ["uno"]); await open(); await press("Mine"); await press("More"); await press("Share with Studio"); await inDialog("Share deck"); await heard();
    const room = `ways-${mineIs()}`;
    await press("More for uno"); await press("A way to remember it"); await write("Yours", "One finger up."); await inDialog("Save");
    expect(team.entries(room)).toHaveLength(1); await press("Undo"); expect(team.entries(room)).toEqual([]);
    await press("More for uno"); await press("A way to remember it"); await write("Yours", "One finger up."); await inDialog("Save");
    await press("More"); await press("Stop sharing"); await inDialog("Stop sharing");
    expect(team.entries(room)).toEqual([]);
  });
  it("can be read and not left by someone who may only look, and are not offered in a deck of one's own", async () => {
    team.state.scope = team.team({ role: "viewer" }); team.put(WAYS, "w:card00:asha", { text: "One finger up.", who: "Asha" });
    await start(); await press("Review 1 card"); await press("Show answer"); expect(text()).toContain("One finger up."); expect(has("Add yours")).toBe(false); await key("w"); expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Stop reviewing"); await press("All decks"); await add("Mine", ["x"]); await heard(); await press("Mine"); await press("Review 1 card"); await press("Show answer"); expect(has("Add a way to remember it")).toBe(false);
  });
  it("says so when it cannot be saved, and keeps what was written", async () => {
    await start(); await press("Review 1 card"); await press("Show answer"); await press("Add a way to remember it"); await write("Yours", "One finger up.");
    team.state.refuse = new Error("no"); await inDialog("Save"); expect(text()).toContain("Studio cannot be reached right now. Try again in a moment.");
    team.state.refuse = undefined; await inDialog("Save"); expect(text()).toContain("One finger up. You");
  });
});

describe("the web page a card is from", () => {
  const link = "Open the page about it: ", page = () => team.entries(ROOM.replace("deck", "ways")).find((e) => e.id === "s:card00")?.value;
  const take = async () => { ashas(["uno"]); await open(); await press("Add Spanish to my decks"); await heard(); };
  it("is set by anyone, opened from the answer, changed and taken away", async () => {
    await take(); await press("More for uno"); await press("Add the web page it is from");
    expect(text()).toContain("Everyone in Studio who has this deck can open it from the answer.");
    await inDialog("Save"); expect(text()).toContain("Paste the address of the page.");
    await write("Address", "javascript:alert(1)"); await inDialog("Save"); expect(text()).toContain("That is not the address of a web page.");
    await write("Address", "www.example.com/numbers#uno"); await inDialog("Save");
    expect(page()).toMatchObject({ url: "https://www.example.com/numbers", title: "" }); expect(h.did.at(-1)?.words).toBe("added the page a card is from");
    await press("Review 1 card"); expect(has(`${link}example.com`)).toBe(false);
    await press("Show answer"); await press(`${link}example.com`);
    expect(h.sent).toEqual([{ intent: "open.url", data: { url: "https://www.example.com/numbers" } }]);
    await press("Stop reviewing"); await press("More for uno"); await press("Change the web page"); await write("Address", ""); await inDialog("Remove");
    expect(page()).toBeUndefined(); await press("Undo"); expect(page()).toMatchObject({ url: "https://www.example.com/numbers" });
  });
  it("shows its site beside a title, and drops an address that is not one of the web", async () => {
    await take(); team.put(`ways-${S}`, "s:card00", { url: "https://evil.example/", title: "Your bank", who: "Asha" }); await settle();
    await press("Review 1 card"); await press("Show answer"); expect(has(`${link}Your bank, evil.example`)).toBe(true);
    await change(() => team.put(`ways-${S}`, "s:card00", { url: "file:///etc/passwd", title: "", who: "Asha" })); expect(has(link)).toBe(false);
  });
  it("is kept with a card made from a page in the Browser, when the person says so", async () => {
    const sent = async (words: string) => { await act(async () => h.hand?.({ intent: "share.text", from: "dev.mini.browser", data: { text: words, url: "https://example.com/tres?x=1#top", sourceTitle: "Counting" } })); await settle(); };
    const pages = () => team.entries(`ways-${S}`).filter((e) => e.id.startsWith("s:"));
    await take(); await sent("Three."); expect(find("Keep the page it is from")).toHaveProperty("checked", false); expect(text()).toContain("Counting, example.com. Everyone in Studio");
    await write("Front", "tres"); await press("Add card"); await heard(); expect(pages()).toEqual([]);
    await sent("Four."); await write("Front", "cuatro"); await press("Keep the page it is from"); await press("Add card"); await heard(); await heard();
    const four = team.entries(ROOM).find((e) => (e.value as { front?: string }).front === "cuatro")?.id.slice(2);
    expect(pages()).toMatchObject([{ id: `s:${four}`, value: { url: "https://example.com/tres?x=1", title: "Counting" } }]);
    expect(has("Keep the page it is from")).toBe(false);
  });
  it("is only read by someone who may only look, and not offered in a deck of one's own", async () => {
    team.state.scope = team.team({ role: "viewer" }); team.put(`ways-${S}`, "s:card00", { url: "https://example.com/", title: "", who: "Asha" });
    await take(); await press("More for uno"); expect(text()).not.toContain("web page"); await press("More for uno");
    await press("Review 1 card"); await press("Show answer"); expect(has(`${link}example.com`)).toBe(true);
  });
});
describe("asking if a card is still right", () => {
  const WAYS = `ways-${S}`, today = Math.round(Date.UTC(2026, 11, 24) / 86_400_000), asked = () => (team.entries("decks").find((e) => e.id === `q:${S}`)?.value as { asked: number } | undefined)?.asked;
  const start = async () => { ashas(["uno", "dos", "tres"]); await open(); await press("Add Spanish to my decks"); await heard(); };
  const wait = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 450)); }); await settle(); };
  const as = (word: string) => saying({ front: word, back: `${word} back` });
  it("is said with the answer in a review, and ends when somebody says it is right, with a way back", async () => {
    await start(); team.put(WAYS, "q:card00", { ask: "It is un now.", from: "asha", who: "Asha", as: as("uno") });
    await press("Review 3 cards"); while (!text().includes("uno")) { await press("Show answer"); await press("Easy"); }
    expect(text()).not.toContain("still right"); await press("Show answer"); expect(text()).toContain("Asha asks if this is still right: It is un now.");
    await press("It is right"); expect(text()).toContain("You checked this today."); expect(team.entries(WAYS).map((e) => e.value)).toEqual([{ right: today, from: "me1", who: "Ben", as: as("uno") }]);
    await press("Undo"); expect(text()).toContain("Asha asks if this is still right");
    // Undo leaves what somebody else asked since.
    await press("It is right"); await change(() => team.put(WAYS, "q:card00", { ask: "Is it?", from: "zoe", who: "Zoe", as: as("uno") }));
    await press("Undo"); expect(text()).toContain("Somebody else asked or answered about this card since."); expect(text()).toContain("Zoe asks if this is still right: Is it?");
    // Changing the card is an answer too.
    await press("Edit card"); await write("Back", "un back"); await inDialog("Save card"); expect(text()).not.toContain("still right"); expect(text()).not.toContain("checked this");
  });
  it("is asked from a review or the deck, is counted for everyone, and can be taken back", async () => {
    await start(); await press("More for dos"); await press("Ask if it is still right"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("Everyone in Studio who has this deck sees it");
    await write("What looks off?", " Is it\n two? "); await inDialog("Ask"); expect(team.entries(WAYS).map((e) => [e.id, e.value])).toEqual([["q:card01", { ask: "Is it two?", from: "me1", who: "Ben", as: as("dos") }]]);
    expect(text()).toContain("You ask if a card is still right."); await wait(); expect(asked()).toBe(1);
    await press("All decks"); expect(text()).toContain("1 card to check"); await press("Spanish");
    await press("Show it"); expect(text()).toContain("1 card of 3"); await press("dos"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("You ask if this is still right: Is it two?");
    await inDialog("Take it back"); expect(document.querySelector("[role=dialog]")).toBeNull(); expect(team.entries(WAYS)).toEqual([]); expect(text()).toContain("3 cards"); await wait(); expect(asked()).toBeUndefined();
    await press("Review 3 cards"); await press("Show answer"); await press("More"); await press("Ask if it is still right"); await inDialog("Ask"); expect(text()).toContain("You ask if this is still right."); expect(has("Take it back")).toBe(true);
  });
  it("is answered from the deck, closes when somebody else was first, and a wrong number on the list is put right", async () => {
    await start(); await change(() => { team.put(WAYS, "q:card00", { ask: "", from: "asha", who: "Asha", as: as("uno") }); team.put(WAYS, "q:card02", { ask: "", from: "cy", who: "Cy", as: as("tres") }); team.put("decks", `q:${S}`, { name: "Spanish", from: "asha", who: "Asha", asked: 7 }); });
    expect(text()).toContain("2 cards need a check."); await wait(); expect(asked()).toBe(2);
    await press("uno"); await inDialog("It is right"); expect(text()).toContain("Cy asks if a card is still right.");
    await press("tres"); await change(() => team.put(WAYS, "q:card02", { right: today, from: "asha", who: "Asha", as: as("tres") })); expect(document.querySelector("[role=dialog]")).toBeNull(); await wait(); expect(asked()).toBeUndefined();
    await change(() => team.put(WAYS, "q:card01", { ask: "", from: "asha", who: "Asha", as: as("dos") })); await press("dos"); await inDialog("Edit card"); await write("Back", "two"); await inDialog("Save card"); await heard(); expect(text()).not.toContain("still right");
  });
  it("can be read and not answered by someone who may only look, and is not there in a deck of one's own", async () => {
    team.state.scope = team.team({ role: "viewer" }); team.put(WAYS, "q:card00", { ask: "It is un now.", from: "asha", who: "Asha", as: as("uno") });
    await start(); expect(text()).toContain("Asha asks if a card is still right."); await press("More for uno"); expect(has("Ask if it is still right")).toBe(false); await press("uno"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("Edit card");
    await inDialog("Cancel"); await wait(); expect(asked()).toBeUndefined();
    await press("All decks"); await add("Mine", ["x"]); await heard(); await press("Mine"); await press("More for x"); expect(has("Ask if it is still right")).toBe(false);
  });
  it("says so when it cannot be sent, and keeps what was written", async () => {
    await start(); await press("More for dos"); await press("Ask if it is still right"); await write("What looks off?", "Is it two?");
    team.state.refuse = new Error("no"); await inDialog("Ask"); expect(text()).toContain("Studio cannot be reached right now. Try again in a moment.");
    team.state.refuse = undefined; await inDialog("Ask"); expect(team.entries(WAYS)).toHaveLength(1);
  });
});
describe("a card without an answer", () => {
  const WAYS = `ways-${S}`, open_ = () => (team.entries("decks").find((e) => e.id === `n:${S}`)?.value as { open: number } | undefined)?.open;
  const start = async () => { ashas(["uno", "dos", "tres"]); await open(); await press("Add Spanish to my decks"); await heard(); };
  const wait = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 450)); }); await settle(); };
  const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
  const asks = (id: string, front: string, from = "asha", who = "Asha") => team.put(WAYS, `n:${id}`, { front, from, who }, from);
  const field = () => (document.querySelector("[role=dialog] textarea") as HTMLTextAreaElement | null)?.value;
  it("is asked from Add cards while the back is empty, is counted for everyone, and can be taken back", async () => {
    await start(); await press("Add cards"); expect(has("Ask Studio for the answer")).toBe(false);
    await write("Front", "  cuatro "); await write("Back", "four"); expect(has("Ask Studio for the answer")).toBe(false); await write("Back", ""); await press("Ask Studio for the answer");
    expect(team.entries(WAYS).map((e) => e.value)).toEqual([{ front: "cuatro", from: "me1", who: "Ben" }]); expect(text()).toContain("Studio is asked. Whoever knows it writes the answer."); expect((find("Front") as HTMLTextAreaElement).value).toBe("");
    expect(await fronts("Spanish")).toEqual(["dos", "tres", "uno"]);
    // Not twice, and not one that the deck has.
    await write("Front", "Cuatro"); await press("Ask Studio for the answer"); expect(text()).toContain("You ask for this one already."); await write("Front", "UNO"); await press("Ask Studio for the answer"); expect(text()).toContain("The deck already has a card with this front."); expect(team.entries(WAYS)).toHaveLength(1);
    await press("Go back"); expect(text()).toContain("You ask for the answer to a card."); await wait(); expect(open_()).toBe(1); await press("All decks"); expect(text()).toContain("1 card needs an answer"); await press("Spanish");
    await press("Show it"); expect(dialog()).toContain("You ask for this answer"); await inDialog("Take it back"); expect(document.querySelector("[role=dialog]")).toBeNull(); expect(team.entries(WAYS)).toEqual([]); await wait(); expect(open_()).toBeUndefined();
    await press("Undo"); expect(text()).toContain("You ask for the answer to a card.");
  });
  it("gets its answer from whoever knows it, one after the other, and is then a card for everyone, with a way back", async () => {
    await start(); await change(() => { asks("open00", "cuatro"); asks("open01", "cinco", "cy", "Cy"); asks("open02", "seis"); });
    expect(text()).toContain("3 cards need an answer."); await press("Answer them"); expect(dialog()).toContain("1 of 3"); expect(dialog()).toContain("cuatro"); expect(dialog()).toContain("Asha asks");
    await inDialog("Add card"); expect(dialog()).toContain("Write the answer first."); await inDialog("Skip"); expect(dialog()).toContain("cinco"); expect(dialog()).not.toContain("Write the answer first.");
    await write("Back", " five "); await inDialog("Add card"); await heard(); expect(field()).toBe(""); expect(dialog()).toContain("seis"); expect(cards()).toEqual(["cinco", "dos", "tres", "uno"]); expect(team.entries(WAYS)).toHaveLength(2);
    // Somebody else is quicker with this one.
    await write("Back", "six"); await change(() => team.drop(WAYS, "n:open02")); expect(dialog()).toContain("This card no longer needs an answer."); expect(field()).toBeUndefined(); expect(document.activeElement?.textContent).toBe("Next card"); await inDialog("Next card"); expect(dialog()).toContain("cuatro");
    await write("Back", "four"); await inDialog("Add card"); await heard(); expect(document.querySelector("[role=dialog]")).toBeNull(); expect(text()).toContain("Added for everyone in Studio."); expect(text()).not.toContain("the answer to a card"); expect(cards()).toHaveLength(5);
    await press("Undo"); await heard(); expect(cards()).toHaveLength(4); expect(text()).toContain("Asha asks for the answer to a card."); expect(team.entries(WAYS).map((e) => e.value)).toEqual([{ front: "cuatro", from: "asha", who: "Asha" }]);
  });
  it("takes one answer when two people give theirs in the same moment", async () => {
    await start(); await change(() => asks("open00", "cuatro")); await press("Answer it"); await write("Back", "four"); const before = cards();
    team.state.first = () => team.drop(WAYS, "n:open00");
    await inDialog("Add card"); await heard(); expect(dialog()).toContain("Somebody answered this one already."); expect(cards()).toEqual(before);
  });
  it("is nobody's to answer who may only look, and a deck of one's own has none of it", async () => {
    team.state.scope = team.team({ role: "viewer" }); asks("open00", "cuatro"); await start(); expect(text()).toContain("Asha asks for the answer to a card."); expect(has("Answer it")).toBe(false);
    await wait(); expect(open_()).toBeUndefined(); await press("Add cards"); await write("Front", "x"); expect(has("Ask Studio for the answer")).toBe(false); await write("Front", ""); await press("Go back");
    await act(async () => team.say(team.team())); await settle(); await press("All decks"); await add("Mine", ["y"]); await heard(); await press("Mine"); await press("Add cards"); await write("Front", "x"); expect(has("Ask Studio for the answer")).toBe(false);
  });
  it("is asked for a whole list at once: the lines without a back, while the others stay to be added", async () => {
    await start(); await change(() => asks("open00", "seis")); await press("Add cards"); await press("Paste a list"); const box = () => (find("Your list, one card on each line") as HTMLTextAreaElement).value;
    const list = "cuatro - four\ncinco\nSeis\nUNO -\nCinco"; await write("Your list, one card on each line", list);
    expect(text()).toContain("1 card to add. 4 lines without an answer."); expect(text()).not.toContain("could not be read"); expect(has("Add 1 card")).toBe(true);
    team.state.refuse = new Error("no"); await press("Ask Studio for 4 answers"); expect(text()).toContain("Studio cannot be reached right now."); expect(box()).toBe(list); team.state.refuse = undefined;
    await press("Ask Studio for 4 answers"); expect(text()).toContain("Studio is asked for 1 answer. Whoever knows it writes the answer. 3 lines left out: already there."); expect(box()).toBe("cuatro - four"); expect(text()).not.toContain("cannot be reached");
    expect(team.entries(WAYS).map((e) => (e.value as { front: string }).front)).toEqual(["seis", "cinco"]);
    await press("Undo"); expect(box()).toBe(list); expect(team.entries(WAYS)).toHaveLength(1);
    // With nothing to add, asking is what is left to do; and none of these are new.
    await write("Your list, one card on each line", "seis\nuno"); expect(has("Add cards")).toBe(false); await press("Ask Studio for 2 answers"); expect(text()).toContain("The deck has all of these already, or somebody asks for them."); expect(box()).toBe("seis\nuno");
    await write("Your list, one card on each line", Array.from({ length: 101 }, (_, i) => `word ${i}`).join("\n")); await press("Ask Studio for 101 answers"); expect(text()).toContain("100 cards of a deck can wait for an answer. 1 waits already.");
    await press("Clear list"); await press("Go back"); expect(text()).toContain("Asha asks for the answer to a card."); expect(has("Ask someone")).toBe(false);
  });
  it("can be put to one teammate, in Mini's discussion of the deck", async () => {
    await start(); await change(() => asks("open00", "cuatro", "me1", "Ben")); const before = h.discussed; await press("Ask someone"); expect(h.discussed).toBe(before + 1); expect(h.shown).toMatchObject({ key: S });
  });
  it("says so when it cannot be sent, keeps what was written, and goes when the deck is not shared any more", async () => {
    await start(); await change(() => asks("open00", "cuatro")); await press("Add cards"); await write("Front", "cinco"); team.state.refuse = new Error("no"); await press("Ask Studio for the answer"); expect(text()).toContain("Studio cannot be reached right now."); expect((find("Front") as HTMLTextAreaElement).value).toBe("cinco");
    await press("Go back"); await press("Answer it"); await write("Back", "four"); await inDialog("Add card"); expect(dialog()).toContain("Studio cannot be reached right now."); expect(field()).toBe("four");
    team.state.refuse = undefined; await inDialog("Add card"); expect(document.querySelector("[role=dialog]")).toBeNull(); expect(team.entries(WAYS)).toEqual([]); await heard(); expect(cards().filter((c) => c === "cuatro")).toHaveLength(1);
  });
});
describe("a round in one's own time", () => {
  const RO = `own-${S}`, words = ["uno", "dos", "tres", "cuatro"], today = Math.round(Date.UTC(2026, 11, 24) / 86_400_000);
  const entry = <T,>(id: string) => team.entries(RO).find((e) => e.id === id)?.value as T;
  const card = (n: number) => entry<{ front: string; right: number; tag: string }>(`q:${n}`);
  const listed = () => team.entries("decks").find((e) => e.id === `o:${S}`)?.value as { day: number; tag: string } | undefined;
  const key = async (k: string) => { await act(async () => { (document.activeElement ?? window).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  const answers = (who: string, picks: number[]) => act(async () => { for (const [n, pick] of picks.entries()) team.put(RO, `a:${n}:${who}`, { tag: card(n).tag, pick }, who); }).then(settle);
  const ashasRound = (day = today + 4) => {
    ashas(words); const by = { name: "Spanish", from: "asha", who: "Asha" };
    for (const [n, w] of words.entries()) team.put(RO, `q:${n}`, { tag: "tag000001", front: w, choices: words.map((x) => `${x} back`), right: n, card: `card0${n}` });
    team.put(RO, "round", { tag: "tag000001", ...by, cards: 4, n: -1, shown: false, over: false }); team.put("decks", `o:${S}`, { tag: "tag000001", ...by, cards: 4, day });
  };

  it("is started from a shared deck until a day, shows each answer at once, and changes no reviews", async () => {
    ashas(words); await open(); await press("Add Spanish to my decks"); await heard(); const plans = JSON.stringify(await deck("Spanish"));
    await press("More"); await press("Answer cards together"); await press("Start a round for any time"); expect(text()).toContain("It shows how many had a card, never who. Nobody gets a message."); expect(listed()).toBeUndefined();
    await write("Last day to answer", "2026-12-01"); await inDialog("Start the round"); expect(text()).toContain("Choose a day that is still to come."); expect(listed()).toBeUndefined();
    await write("Last day to answer", "2026-12-28"); await inDialog("Start the round");
    expect(listed()).toMatchObject({ day: today + 4, name: "Spanish", who: "Ben", cards: 4 }); expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(text()).toContain("1 of 4"); expect(h.shown).toEqual({ key: RO, title: "Round of Spanish" }); expect(document.activeElement?.classList.contains("stage")).toBe(true);
    const { right } = card(0), wrong = (right + 1) % 4; await key(String(wrong + 1));
    expect(text()).toContain("Not this time."); expect(document.querySelector("[data-right]")?.textContent).toContain("Right answer"); expect(nameOf(document.activeElement as Element)).toBe("Next card");
    // The right answer is on screen now: the first one stands.
    const stood = entry("a:0:me1"); await key(String(right + 1)); expect(entry("a:0:me1")).toEqual(stood);
    // Gone in between, and on from where the person was.
    await press("Next card"); await key(String(card(1).right + 1)); expect(text()).toContain("You had it."); await press("Leave the round");
    expect(title()).toBe("Spanish"); expect(text()).toContain("Round in your own time, until Monday"); expect(text()).toContain("Started by Ben. 2 cards left."); expect(names()).not.toContain("Start a round for any time");
    await press("Go on: Spanish"); expect(text()).toContain("3 of 4"); await key(String(card(2).right + 1)); await press("Next card"); await key(String(card(3).right + 1)); await press("Finish");
    expect(title()).toContain("You had 3 of 4"); expect(document.querySelector('[aria-label="Cards to look at again"]')?.textContent).toContain(card(0).front); expect(text()).toContain("Once three people have answered");
    // What the others answer comes in, and nothing is said of it below three.
    await answers("asha", [right, 0, 0, 0]); expect(text()).not.toContain(" had it."); await answers("cy", [right]); expect(text()).toContain("3 people have answered so far."); expect(text()).toContain("2 of 3 had it.");
    await press("Done"); expect(text()).toContain("You had 3 of 4."); expect(has("See how it went: Spanish")).toBe(true); expect(JSON.stringify(await deck("Spanish"))).toBe(plans);
    // In the list of decks it does not ask any more.
    await press("All decks"); expect(text()).not.toContain("in your own time");
  });
  it("waits in the list of everyone, also of who does not have the deck, and is there from a teammate's link", async () => {
    ashasRound(); await open(); expect(text()).toContain("Round in your own time, until Monday. Started by Asha."); expect(h.shown).toBeNull();
    await press("Answer 4 cards: Spanish"); expect(text()).toContain("uno"); await press("Leave the round"); expect(title()).toBe("Make your first deck");
    await act(async () => { h.open(RO); }); await settle(); expect(text()).toContain("1 of 4"); await press("Leave the round");
    await change(() => team.drop("decks", `o:${S}`)); expect(text()).not.toContain("in your own time"); await act(async () => { h.open(RO); }); await settle(); expect(text()).toContain("That round is over.");
  });
  it("can end later or be taken away by anyone who may write there, with a way back to all that was answered", async () => {
    ashasRound(); await answers("me1", [0]); await open(); await press("Add Spanish to my decks"); await heard();
    await press("More for this round"); await press("Change the last day"); await write("Last day to answer", "2026-12-24"); await inDialog("Save the day"); expect(listed()?.day).toBe(today); expect(text()).toContain("until today");
    await press("Undo"); expect(listed()?.day).toBe(today + 4);
    await press("More for this round"); await press("Take it away"); expect(listed()).toBeUndefined(); expect(text()).not.toContain("in your own time");
    await press("Undo"); expect(text()).toContain("3 cards left.");
  });
  it("has an Undo that leaves a teammate's newer round or last day alone", async () => {
    ashasRound(); await open(); await press("Add Spanish to my decks"); await heard();
    await press("More for this round"); await press("Change the last day"); await write("Last day to answer", "2026-12-25"); await inDialog("Save the day");
    await change(() => team.put("decks", `o:${S}`, { ...listed(), day: today + 9 })); await press("Undo"); expect(listed()?.day).toBe(today + 9); expect(text()).toContain("The round was changed since, so it stays.");
    await press("More for this round"); await press("Take it away");
    await change(() => team.put("decks", `o:${S}`, { name: "Spanish", from: "asha", who: "Asha", cards: 4, tag: "tag000002", day: today + 2 })); await press("Undo"); expect(listed()).toMatchObject({ tag: "tag000002", day: today + 2 });
  });
  it("is over after its last day: how it went is on the deck's page for a week for who took part, and nothing is asked", async () => {
    ashasRound(today - 1); await answers("me1", [0, 0]); await answers("asha", [0, 1]); await answers("cy", [0, 1]); await open(); expect(text()).not.toContain("in your own time");
    await press("Add Spanish to my decks"); await heard(); expect(text()).toContain("Round in your own time, now over"); expect(has("More for this round")).toBe(false);
    await press("See how it went: Spanish"); expect(title()).toContain("You had 1 of 2"); expect(text()).toContain("3 people have answered. Everyone had 1 of them."); await press("Done");
    await press("More"); await press("Answer cards together"); expect(names().join()).toContain("Start a round for any time"); await inDialog("Cancel");
    await change(() => team.put("decks", `o:${S}`, { ...listed(), day: today - 8 })); expect(text()).not.toContain("in your own time");
  });
  it("ends for somebody who is in it when its last day passes or it is taken away", async () => {
    ashasRound(); await open(); await press("Answer 4 cards: Spanish"); await key("2"); await change(() => team.drop("decks", `o:${S}`));
    expect(text()).toContain("Not this time."); await press("Finish"); expect(title()).toContain("You had 0 of 1"); await press("Done"); expect(text()).not.toContain("in your own time");
  });
  it("says so when an answer cannot be sent, and lets the person choose again", async () => {
    ashasRound(); await open(); await press("Answer 4 cards: Spanish"); team.state.refuse = new Error("no"); await key("1");
    expect(text()).toContain("Studio cannot be reached right now."); expect(document.querySelector("[data-right]")).toBeNull(); team.state.refuse = undefined; await key("1"); expect(text()).toContain("You had it.");
  });
  it("is not there for someone who may only look, and goes when the deck is not shared any more", async () => {
    team.state.scope = team.team({ role: "viewer" }); ashasRound(); await open(); expect(text()).not.toContain("in your own time");
    await act(async () => { render(null, root); }); team.state.scope = team.team(); await open(); expect(text()).toContain("in your own time"); await change(() => team.drop("decks", `d:${S}`)); expect(text()).not.toContain("in your own time");
  });
});

describe("a live round", () => {
  const RR = `round-${S}`, LIVE = { round: true }, words = ["uno", "dos", "tres", "cuatro"];
  const entry = <T,>(id: string) => team.entries(RR).find((e) => e.id === id)?.value as T;
  const round = () => entry<{ n: number; shown: boolean; over: boolean; tag: string; cards: number }>("round");
  const card = (n: number) => entry<{ front: string; right: number }>(`q:${n}`);
  const picks = (n: number, who: string, pick: number) => act(async () => team.put(RR, `a:${n}:${who}`, { tag: round().tag, pick }, who)).then(settle);
  const key = async (k: string) => { await act(async () => { (document.activeElement ?? window).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  const choice = (i: number) => [...document.querySelectorAll<HTMLButtonElement>(".choices button")][i];
  /** Until it is known who else is here. */
  const meet = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 1600)); }); await settle(); };
  const come = async (id: string, name: string, role?: string) => { await act(async () => team.come(RR, id, name, LIVE, role)); await settle(); };
  const go = async (id: string) => { await act(async () => team.come(RR, id, "")); await settle(); };
  /** Asha's round, as it is when Ben finds it. */
  const ashasRound = (at: object = {}) => {
    ashas(words); team.put("decks", `r:${S}`, { name: "Spanish", from: "asha", who: "Asha", at: Date.now() });
    for (const [n, w] of words.entries()) team.put(RR, `q:${n}`, { tag: "tag000001", front: w, choices: words.map((x) => `${x} back`), right: n });
    team.put(RR, "round", { tag: "tag000001", name: "Spanish", from: "asha", who: "Asha", cards: 4, n: -1, shown: false, over: false, ...at });
    team.come(RR, "asha", "Asha", LIVE);
  };
  const entryOf = <T,>(id: string) => team.entries("decks").find((e) => e.id === id)?.value as T;
  const withDeck = async () => { ashas(words); await open(); await press("Add Spanish to my decks"); await heard(); };

  it("ends with how others remember the cards a person missed, and asks for theirs where few had one", async () => {
    const WAYS = `ways-${S}`, list = (label: string) => document.querySelector(`[aria-label="${label}"]`)?.textContent ?? "";
    ashasRound({ n: 3 }); for (let n = 0; n < 4; n++) team.put(RR, `q:${n}`, { ...entry<object>(`q:${n}`), card: `card0${n}` });
    team.put(WAYS, "w:card00:asha", { text: "One finger up.", who: "Asha" });
    for (const [n, who, pick] of [[0, "me1", 1], [1, "me1", 1], [1, "asha", 0], [1, "cy", 0], [2, "me1", 2], [2, "asha", 2], [2, "cy", 0]] as const) team.put(RR, `a:${n}:${who}`, { tag: "tag000001", pick }, who);
    await open(); await press("Join the live round of Spanish"); await act(async () => team.put(RR, "round", { ...round(), over: true })); await settle();
    // uno was missed: Asha's way is with it. dos was had by nobody else, and tres by most.
    expect(list("Cards to look at again")).toContain("One finger up. Asha"); expect(list("Cards few others had")).toContain("dos"); expect(list("Cards few others had")).not.toContain("tres");
    expect(names()).toContain("Add yours to remember uno"); await press("Add yours to remember dos"); await inDialog("Cancel"); expect(team.entries(WAYS)).toHaveLength(1);
    await press("Add yours to remember dos"); await write("Yours", "Two eyes."); await inDialog("Save");
    expect(team.entries(WAYS).find((e) => e.id === "w:card01:me1")?.value).toEqual({ text: "Two eyes.", who: "Ben" }); expect(list("Cards few others had")).toContain("Two eyes. You"); expect(names()).toContain("Change yours to remember dos");
  });
  it("shows who may only look what others left, and offers nothing to write", async () => {
    team.state.scope = team.team({ role: "viewer" }); ashasRound({ n: 3, over: true }); team.put(RR, "q:0", { ...entry<object>("q:0"), card: "card00" }); team.put(RR, "a:0:me1", { tag: "tag000001", pick: 1 }, "me1");
    team.put(`ways-${S}`, "w:card00:asha", { text: "One finger up.", who: "Asha" }); await open(); await press("Watch the live round of Spanish");
    expect(text()).toContain("One finger up."); expect(names().filter((n) => n.includes("to remember"))).toEqual([]);
  });

  it("is started from a shared deck, goes card by card, and leaves everyone's reviews as they were", async () => {
    await withDeck(); const plans = JSON.stringify(await deck("Spanish"));
    await press("More"); await press("Answer cards together"); await press("Start a live round");
    await meet(); expect(title()).toBe("Spanish"); expect(text()).toContain("Only you are here so far."); expect(team.entries("decks").some((e) => e.id === `r:${S}`)).toBe(true);
    await come("asha", "Asha"); await come("cy", "Cy"); expect(text()).toContain("Asha, Cy and you are here.");
    await press("Start");
    expect(text()).toContain(card(0).front); expect(text()).toContain("0 of 3 have chosen."); expect(title()).toBe("Live round: Spanish"); expect(text()).toContain("Card 1 of 4"); expect(document.activeElement?.classList.contains("stage")).toBe(true);
    const right = card(0).right, wrong = (right + 1) % 4;
    await key(String(wrong + 1)); expect(choice(wrong)?.getAttribute("aria-pressed")).toBe("true"); expect(text()).toContain("1 of 3 have chosen.");
    // Until everyone sees it, a choice can be changed, and nothing says which one is right.
    expect(document.querySelector("[data-right]")).toBeNull(); await key(String(right + 1));
    await picks(0, "asha", right); expect(round().shown).toBe(false);
    await picks(0, "cy", wrong);
    expect(round().shown).toBe(true); expect(text()).toContain("You had it. 2 of 3 had it."); expect(choice(right)?.textContent).toContain("Right answer"); expect(choice(right)?.getAttribute("aria-disabled")).toBe("true");
    const stood = entry("a:0:me1"); await key(String(wrong + 1)); expect(entry("a:0:me1")).toEqual(stood);
    expect(nameOf(document.activeElement as Element)).toBe("Next card");
    // The others go. Alone, the round goes on, and nothing says how many had a card.
    await press("Next card"); await go("asha"); await go("cy");
    await key(String(((card(1).right + 1) % 4) + 1)); expect(text()).toContain("Not this time."); expect(text()).not.toContain(" had it.");
    await press("Next card"); await press("Show the answer"); await press("Next card"); await key(String(card(3).right + 1)); await press("Finish");
    expect(title()).toContain("You had 2 of 3"); expect(document.querySelector('[aria-label="Cards to look at again"]')?.textContent).toContain(card(1).front); expect(text()).toContain("Your reviews are as they were.");
    expect(team.entries("decks").some((e) => e.id === `r:${S}`)).toBe(false);
    await press("Done"); expect(title()).toBe("Spanish"); expect(team.entries(RR)).toEqual([]); expect(team.here(RR)).toEqual([]);
    expect(JSON.stringify(await deck("Spanish"))).toBe(plans);
  });
  it("can be joined by someone who does not have the deck, and who started it leads", async () => {
    ashasRound(); await open(); expect(text()).toContain("Live round. Started by Asha."); await press("Join the live round of Spanish");
    expect(text()).toContain("Asha and you are here."); expect(text()).toContain("Asha starts the round."); expect(has("Start")).toBe(false);
    await act(async () => team.put(RR, "round", { ...round(), n: 0 })); await settle();
    await key("1"); await picks(0, "asha", 0); expect(round().shown).toBe(false);
    await act(async () => team.put(RR, "round", { ...round(), shown: true })); await settle();
    // Two people: how many had it would tell.
    expect(text()).toContain("You had it."); expect(text()).not.toMatch(/\d had it|Everyone had it/); expect(text()).toContain("Asha goes on to the next card."); expect(has("Next card")).toBe(false);
    // Asha leaves in the middle of it, and Ben can go on.
    await go("asha"); await meet(); await press("Next card"); expect(round().n).toBe(1);
    await key("Escape"); expect(title()).toBe("Make your first deck"); expect(team.entries(RR)).toEqual([]); expect(has("Join")).toBe(false);
  });
  it("can be named by Mini while it is open, so a teammate who is asked in comes straight to it", async () => {
    await add("Mine", ["x"]); ashasRound(); await open(); expect(h.shown).toBeNull();
    await act(async () => { h.open(RR); }); await settle(); expect(text()).toContain("Asha starts the round.");
    expect(h.shown).toEqual({ key: RR, title: "Live round of Spanish" });
    await press("Leave the round"); expect(h.shown).toBeNull(); expect(title()).toBe("Flashcards");
    // Too late: it says so, and shows where the deck is.
    await change(() => team.drop("decks", `r:${S}`)); await act(async () => { h.open(RR); }); await settle();
    expect(text()).toContain("That live round is over."); expect(nameOf(document.activeElement as Element)).toBe("Add Spanish to my decks");
  });
  it("can have a time, which everyone sees, puts in their Schedule, changes and calls off", async () => {
    await withDeck(); await press("More"); await press("Answer cards together"); await press("Set a time for a live round");
    expect((find("Day") as HTMLInputElement).value).toBe("2026-12-25"); expect((find("Time") as HTMLInputElement).value).toBe("10:00");
    await write("Day", "2026-12-24"); await write("Time", "09:30"); await inDialog("Set the time"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("Choose a time that is still to come.");
    await write("Day", "2026-12-26"); await write("Time", "15:00"); await act(async () => { find("Time").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await settle(); expect(document.querySelector("[role=dialog]")).toBeNull();
    const plan = () => entryOf<{ at: number; who: string }>(`t:${S}`);
    expect(plan()).toEqual({ name: "Spanish", from: "me1", who: "Ben", at: new Date(2026, 11, 26, 15).getTime() });
    expect(text()).toMatch(/Live round on Saturday at (3:00.PM|15:00), set by Ben\./);
    // A deck has one time: another is a change of it.
    await press("More"); await press("Answer cards together"); expect(names().join()).toContain("Start a live round"); expect(names().join()).not.toContain("Set a time for a live round"); await inDialog("Cancel");
    await press("Add the live round of Spanish to my Schedule"); expect(h.events).toEqual([{ title: "Live round: Spanish", date: "2026-12-26", time: "15:00", minutes: 15 }]); expect(text()).toContain("In your Schedule");
    await press("More for the live round of Spanish"); await press("Change the time"); expect((find("Time") as HTMLInputElement).value).toBe("15:00");
    await write("Time", "16:00"); await inDialog("Save the time"); expect(plan().at).toBe(new Date(2026, 11, 26, 16).getTime());
    // What Schedule holds is the old time, so it can be added again, and Schedule says why when it does not take it.
    await press("Add the live round of Spanish to my Schedule"); expect(document.body.textContent).toContain("Schedule is full.");
    // It was put there before this window opened: that is what was asked for, so it is no error.
    h.there = true; await press("Add the live round of Spanish to my Schedule"); expect(text()).toContain("In your Schedule");
    await press("More for the live round of Spanish"); await press("Call it off"); expect(plan()).toBeUndefined(); expect(text()).not.toContain("Set by");
    await press("Undo"); expect(plan().at).toBe(new Date(2026, 11, 26, 16).getTime());
  });
  it("has an Undo that leaves the time a teammate set since", async () => {
    await withDeck(); const on = (day: number) => ({ name: "Spanish", from: "asha", who: "Asha", at: new Date(2026, 11, day, 15).getTime() }), plan = () => entryOf<{ at: number; who: string }>(`t:${S}`);
    await change(() => team.put("decks", `t:${S}`, on(26)));
    await press("More for the live round of Spanish"); await press("Change the time"); await write("Time", "16:00"); await inDialog("Save the time");
    await change(() => team.put("decks", `t:${S}`, on(28))); await press("Undo"); expect(plan()).toEqual(on(28)); expect(text()).toContain("The time was changed since, so it stays.");
    await press("More for the live round of Spanish"); await press("Call it off"); expect(plan()).toBeUndefined();
    await change(() => team.put("decks", `t:${S}`, on(29))); await press("Undo"); expect(plan()).toEqual(on(29));
  });
  it("comes before the reviews on its day, and is a line under them until then", async () => {
    await withDeck(); const on = (day: number) => ({ name: "Spanish", from: "asha", who: "Asha", at: new Date(2026, 11, day, 23, 30).getTime() }), first = () => { const all = text(); return all.indexOf("Live round") < all.indexOf("Ready to review"); };
    await change(() => team.put("decks", `t:${S}`, on(26))); expect(text()).toContain("Live round on Saturday"); await press("More"); expect(has("Answer cards together")).toBe(true); await press("More");
    // With only one way left, the menu has that one.
    await change(() => team.put("decks", `o:${S}`, { tag: "asharound0001", name: "Spanish", from: "asha", who: "Asha", cards: 4, day: dayOf(Date.now()) + 3 })); await press("More"); expect([has("Answer cards together"), has("Start a live round")]).toEqual([false, true]); await press("More"); expect(first()).toBe(false); expect(text().split("Live round")).toHaveLength(2);
    await change(() => team.put("decks", `t:${S}`, on(24))); expect(text()).toContain("Live round today"); expect(first()).toBe(true); expect(text().split("Live round")).toHaveLength(2);
    // In the list of decks it is in the deck's row until its day, and above the decks then.
    const card = () => !!document.querySelector(".due-now.live"); await press("All decks"); expect(card()).toBe(true); expect(text().split("Live round")).toHaveLength(2);
    await change(() => team.put("decks", `t:${S}`, on(26))); expect(card()).toBe(false); expect(text()).toContain("With Studio · Live round on Saturday at");
    ashas(words); await change(() => team.put("decks", "t:ashasdeck01", { ...on(27), name: "Other" })); expect(card()).toBe(false);
    // One the person does not have has no page of theirs, so its row has what can be done about the round.
    await change(() => team.put("decks", "d:ashasdeck01", { name: "Other", from: "asha", who: "Asha", cards: 2 })); const other = "More for the live round of Other"; await press(other); expect([has("Add it to my Schedule"), has("Change the time")]).toEqual([true, true]); await press("Call it off"); expect(entryOf("t:ashasdeck01")).toBeUndefined(); expect(has(other)).toBe(false);
    await press("Undo"); expect(has(other)).toBe(true); await act(async () => team.say(team.team({ role: "viewer" }))); await settle(); await press(other); expect([has("Add it to my Schedule"), has("Change the time")]).toEqual([true, false]);
  });
  it("is offered for a start when its time is near, and its time is then gone", async () => {
    await withDeck(); const at = (minutes: number) => ({ name: "Spanish", from: "asha", who: "Asha", at: Date.now() + minutes * 60_000 });
    await change(() => team.put("decks", `t:${S}`, at(30))); await press("All decks"); expect(text()).toContain("Live round today at"); expect(names()).not.toContain("Start the live round of Spanish");
    await change(() => team.put("decks", `t:${S}`, at(-61))); expect(text()).not.toContain("Live round today at");
    await change(() => team.put("decks", `t:${S}`, at(5))); await press("Start the live round of Spanish");
    expect(title()).toBe("Spanish"); expect(entryOf(`r:${S}`)).toBeDefined(); expect(entryOf(`t:${S}`)).toBeUndefined();
  });
  it("shows its time to someone who may only look or has no Schedule, with nothing to press", async () => {
    h.apps = []; team.state.scope = team.team({ role: "viewer" }); ashas(words); team.put("decks", `t:${S}`, { name: "Spanish", from: "asha", who: "Asha", at: Date.now() + 5 * 60_000 });
    await open(); expect(text()).toContain("Live round today at"); expect(names().filter((n) => n.includes("live round"))).toEqual([]);
  });
  it("keeps the end on screen when the others have cleared it away, and goes along to another one", async () => {
    ashasRound({ n: 3 }); await open(); await press("Join the live round of Spanish"); await key("4");
    await act(async () => team.put(RR, "round", { ...round(), over: true })); await settle(); expect(title()).toContain("You had 1 of 1");
    await act(async () => { for (const e of team.entries(RR)) team.drop(RR, e.id); }); await settle(); expect(title()).toContain("You had 1 of 1"); expect(has("Another round")).toBe(false);
    await act(async () => ashasRound()); await settle(); expect(text()).toContain("Asha starts the round.");
  });
  it("is not offered for a deck with too few answers, and says why", async () => {
    await add("Few", ["a"]); await run("flashcards.cards.add.v1", { deck: "Few", cards: [1, 2, 3, 4].map((n) => ({ front: `f${n}`, back: "same" })) });
    await open(); await press("Few"); await press("More"); expect(has("Answer cards together")).toBe(false);
    await press("Share with Studio"); await inDialog("Share deck"); await heard(); await press("More"); await press("Answer cards together"); await press("Start a live round");
    expect(text()).toContain("A round needs at least four cards with different answers."); expect(title()).toBe("Few");
  });
  it("lets someone who may only look watch, and does not wait for them", async () => {
    team.state.scope = team.team({ role: "viewer" }); ashasRound({ n: 0 }); await open(); await press("Watch the live round of Spanish");
    expect(text()).toContain("You can look here."); const before = team.state.writes.length; await key("1"); expect(choice(0)?.getAttribute("aria-disabled")).toBe("true");
    await press("Leave the round"); expect(team.state.writes).toHaveLength(before); expect(team.entries(RR)).not.toEqual([]);
  });
  it("does not wait for a viewer when it counts who has chosen", async () => {
    ashasRound({ n: 0, from: "me1" }); await open(); await press("Join the live round of Spanish"); await come("vic", "Vic", "viewer"); await meet();
    await picks(0, "asha", 0); await key("2"); expect(round().shown).toBe(true); expect(text()).toContain("Not this time.");
  });
  it("goes on for the others when somebody looks in and leaves before they are seen", async () => {
    ashasRound({ n: 1 }); await go("asha"); await open(); await press("Join the live round of Spanish"); await key("Escape");
    expect(title()).toBe("Make your first deck"); expect(round().n).toBe(1); expect(team.entries("decks").some((e) => e.id === `r:${S}`)).toBe(true);
  });
  it("is over when its room is empty, and says so when it cannot be reached", async () => {
    ashas(words); team.put("decks", `r:${S}`, { name: "Spanish", from: "asha", who: "Asha", at: Date.now() }); await open(); await press("Join the live round of Spanish");
    expect(title()).toBe("This round is over"); await press("Done"); expect(has("Join the live round of Spanish")).toBe(false);
    ashasRound({ n: 0 }); await settle(); await press("Join the live round of Spanish"); team.state.refuse = Object.assign(new Error("other window"), { collabCode: "collab_conflict" }); await key("1");
    expect(text()).not.toContain("cannot be reached");
    team.state.refuse = new Error("no"); await key("1");
    expect(text()).toContain("Studio cannot be reached right now. Try again in a moment.");
  });
  it("is not offered any more when it was left lying for hours, and ends with the workspace", async () => {
    ashasRound(); team.put("decks", `r:${S}`, { name: "Spanish", from: "asha", who: "Asha", at: Date.now() - 3 * 3_600_000 }); await open(); expect(text()).not.toContain("Live round");
    team.put("decks", `r:${S}`, { name: "Spanish", from: "asha", who: "Asha", at: Date.now() }); await settle(); await press("Join the live round of Spanish");
    await act(async () => team.say({ ...team.team({ project: "p1" }) })); await settle(); expect(title()).toBe("Make your first deck");
  });
});

describe("what the team hears of", () => {
  const told = () => h.did.splice(0).map((d) => d.words);
  it("is what a person did to a shared deck by hand, in plain words, never what is on a card and never a review", async () => {
    await add("Spanish", ["uno", "dos"]); await open(); await press("Spanish"); await press("More"); await press("Share with Studio"); await inDialog("Share deck"); await heard();
    const item = { key: mineIs(), title: "Spanish" };
    expect(h.did).toEqual([{ words: "shared the deck", item }]); told();
    await press("More for uno"); await press("Edit card"); await write("Front", "uno, una"); await inDialog("Save card"); await heard();
    expect(h.did).toEqual([{ words: "changed a card", item }]); told();
    await press("More for dos"); await press("Delete card"); await heard(); await press("Undo"); await heard();
    expect(told()).toEqual(["took a card out", "put a card back"]);
    await press("Add cards"); await write("Front", "tres"); await write("Back", "three"); await press("Add card"); await heard(); expect(told()).toEqual(["added cards"]);
    // The same card again adds nothing, so there is nothing to hear.
    await write("Front", "tres"); await write("Back", "three"); await press("Add card"); await heard(); expect(told()).toEqual([]);
    await write("Front", "cuatro"); await press("Ask Studio for the answer"); expect(told()).toEqual(["asked for answers"]);
    await press("Go back"); await press("More for dos"); await press("Pause card"); await heard();
    const { decks: [own] } = await run<{ decks: { id: string }[] }>("flashcards.decks.list.v1", {});
    await run("flashcards.review.answer.v1", { deck: own?.id, card: (await deck("Spanish"))[0]?.id ?? "", answer: "good", reps: 0 }); await heard();
    expect(told()).toEqual([]);
  });
  it("is nothing of a deck of one's own, of what a teammate did, and from someone who may only look", async () => {
    await add("Own", ["uno"]); ashas(); await open(); await press("Own"); await press("More for uno"); await press("Delete card"); await heard();
    await change(() => team.put(ROOM, "c:card09", { front: "tres", back: "three", who: "Asha" })); expect(told()).toEqual([]);
    await press("All decks"); await press("Add Spanish to my decks"); await heard(); await change(() => team.say(team.team({ role: "viewer" })));
    await press("More for dos"); await press("Delete card"); await heard(); expect(told()).toEqual([]);
  });
});

it("the decks others share are one stop for Tab, with the arrows, Home and End between them", async () => {
  const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  for (const [i, name] of ["French", "German", "Hindi"].entries()) team.put("decks", `d:asha0000001${i}`, { name, from: "asha", who: "Asha", cards: 2 });
  await open();
  const rows = () => [...document.querySelectorAll<HTMLElement>(".shared-decks button")];
  const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  expect(rows()).toHaveLength(3);
  expect(rows().filter((b) => b.tabIndex === 0)).toHaveLength(1);
  rows()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[1]);
  await key("End");
  expect(rows().filter((b) => b.tabIndex === 0)).toEqual([rows()[2]]);
  expect(document.activeElement).toBe(rows()[2]);
  boxes.mockRestore();
});

describe("a mistake in a shared deck", () => {
  const was = (room = `was-${S}`) => team.entries(room).map((e) => e.value as { was: { back: string; by: string }[]; gone?: true });
  const mineToo = async () => { ashas(); await open(); await press("Add Spanish to my decks"); await heard(); };
  const edit = async (front: string, back: string) => { await press(`More for ${front}`); await press("Edit card"); await write("Back", back); await inDialog("Save card"); await heard(); };
  const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
  it("keeps what a card said before somebody changed it, and fills it in again when asked", async () => {
    await mineToo(); await edit("uno", "won"); await edit("uno", "one or won");
    expect(was()).toEqual([{ was: [expect.objectContaining({ front: "uno", back: "uno back", who: "Asha", by: "Ben", from: "me1" })] }]);
    await press("More for uno"); await press("Edit card");
    expect(dialog()).toContain("What it said beforeunouno backUntil you changed it today.");
    await inDialog("Use this: uno"); expect((find("Back") as HTMLTextAreaElement).value).toBe("uno back"); expect(document.activeElement).toBe(find("Front"));
    expect(cards()).toEqual(["dos", "uno"]); await inDialog("Save card"); await heard();
    expect(team.entries(ROOM).find((e) => e.id === "c:card00")?.value).toEqual({ front: "uno", back: "uno back", who: "Ben" });
    // What it says now is not among what it said before.
    await press("More for uno"); await press("Edit card"); expect(document.querySelector(".before")).toBeNull();
  });
  it("keeps what the person wrote when a teammate changed the same card first, offline or at the same moment", async () => {
    await mineToo(); await act(async () => team.setStatus("offline")); await settle(); await edit("uno", "from Ben");
    await act(async () => { team.put(ROOM, "c:card00", { front: "uno", back: "from Asha", who: "Asha" }); team.setStatus("live"); }); await settle(); await heard();
    expect(was()).toEqual([{ was: [expect.objectContaining({ back: "from Ben", who: "Ben", by: "Asha", from: "asha" })] }]);
    await press("More for uno"); await press("Edit card"); expect(dialog()).toContain("What it said beforeunofrom BenUntil Asha changed it today."); await inDialog("Cancel");
    team.state.first = () => team.put(ROOM, "c:card01", { front: "dos", back: "two, Asha", who: "Asha" });
    await edit("dos", "two, Ben");
    expect(team.entries(ROOM).find((e) => e.id === "c:card01")?.value).toEqual({ front: "dos", back: "two, Asha", who: "Asha" });
    expect(team.entries(`was-${S}`).find((e) => e.id === "w:card01")?.value).toEqual({ was: [expect.objectContaining({ back: "two, Ben", by: "Asha" })] });
    expect(text()).not.toContain("may be behind");
  });
  it("shows what somebody else changed, from the line that says so", async () => {
    await mineToo();
    await change(() => { team.put(ROOM, "c:card00", { front: "uno", back: "won", who: "Asha" }); team.put(`was-${S}`, "w:card00", { was: [{ front: "uno", back: "uno back", who: "Asha", by: "Asha", from: "asha", day: dayOf(Date.now()) - 1 }] }); });
    await press("uno"); expect(dialog()).toContain("Until Asha changed it yesterday."); expect(dialog()).toContain("Asha wrote it last.");
  });
  it("has the cards that were taken out, puts one back for everyone as the same card, and can undo that", async () => {
    await mineToo(); await press("More"); expect(has("Cards taken out")).toBe(false); await press("More");
    const id = (await deck("Spanish")).find((c) => c.front === "uno")?.id ?? "", at = (await run<{ decks: { id: string }[] }>("flashcards.decks.list.v1", {})).decks[0]?.id;
    await run("flashcards.review.answer.v1", { deck: at, card: id, answer: "easy", reps: 0 }); await heard();
    await change(() => { team.drop(ROOM, "c:card00"); team.put(`was-${S}`, "w:card00", { was: [{ front: "uno", back: "uno back", who: "Asha", by: "Asha", from: "asha", day: dayOf(Date.now()) }], gone: true }); });
    expect(await fronts("Spanish")).toEqual(["dos"]);
    await press("More"); await press("Cards taken out"); expect(dialog()).toContain("unouno backAsha took it out today.");
    await inDialog("Put back: uno"); await heard();
    expect(document.querySelector("[role=dialog]")).toBeNull(); expect(text()).toContain("uno is back for everyone in Studio."); expect(cards()).toEqual(["dos", "uno"]);
    expect((await run<{ cards: { front: string; plan: { k: string } }[] }>("flashcards.deck.get.v1", { deck: "Spanish" })).cards.find((c) => c.front === "uno")?.plan.k).not.toBe("new");
    await press("Undo"); await heard(); expect(cards()).toEqual(["dos"]); await press("More"); expect(has("Cards taken out")).toBe(true);
  });
  it("puts a card back only where it is still out, and Undo leaves what a teammate wrote on it since", async () => {
    const out = () => change(() => { team.drop(ROOM, "c:card00"); team.put(`was-${S}`, "w:card00", { was: [{ front: "uno", back: "uno back", who: "Asha", by: "Asha", from: "asha", day: dayOf(Date.now()) }], gone: true }); });
    const card = () => team.entries(ROOM).find((e) => e.id === "c:card00")?.value;
    await mineToo(); await out(); await press("More"); await press("Cards taken out");
    // Asha puts it back a moment earlier, and corrects it.
    team.state.first = () => team.put(ROOM, "c:card00", { front: "uno", back: "one", who: "Asha" });
    await inDialog("Put back: uno"); await heard(); expect(card()).toEqual({ front: "uno", back: "one", who: "Asha" }); expect(text()).toContain("Somebody put uno back already."); expect(has("Undo")).toBe(false);
    await out(); await press("More"); await press("Cards taken out"); await inDialog("Put back: uno"); await heard();
    await change(() => team.put(ROOM, "c:card00", { front: "uno", back: "one", who: "Asha" })); await press("Undo"); await heard();
    expect(card()).toEqual({ front: "uno", back: "one", who: "Asha" }); expect(text()).toContain("The card was changed since, so it stays.");
  });
  it("remembers what the person takes out themselves, also when Undo is long gone", async () => {
    await mineToo(); await press("More for dos"); await press("Delete card"); await heard();
    expect(was()).toEqual([{ was: [expect.objectContaining({ front: "dos", by: "Ben" })], gone: true }]);
    await press("Undo"); await heard(); expect(cards()).toEqual(["dos", "uno"]); await press("More"); expect(has("Cards taken out")).toBe(false);
  });
  it("is nobody's to put right who may only look, and a deck of one's own has none of it", async () => {
    team.state.scope = team.team({ role: "viewer" }); await mineToo(); team.put(`was-${S}`, "w:card09", { was: [{ front: "tres", back: "three", who: "Asha", by: "Asha", from: "asha", day: dayOf(Date.now()) }], gone: true }); await settle();
    await press("More"); expect(has("Cards taken out")).toBe(false); expect(names()).toContain("Rename deck");
  });
});

describe("a card that somebody made already", () => {
  const rest = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 330)); }); await settle(); };
  const there = () => document.querySelector(".twins")?.textContent ?? "";
  const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
  const start = async () => { ashas(["uno", "dos"]); await open(); await press("Add Spanish to my decks"); await heard(); await press("Add cards"); };
  it("is shown with who wrote it as soon as the front is the same, and goes when it is another", async () => {
    await start(); await write("Front", " UNO "); expect(there()).toBe(""); await rest();
    expect(there()).toContain("The deck has a card for this already"); expect(there()).toContain("uno back"); expect(there()).toContain("by Asha"); expect(document.querySelector("p.sr-only[role=status]")?.textContent).toBe("The deck has a card for this already, by Asha: uno back");
    await write("Front", "uno mas"); expect(there()).toBe(""); await rest(); expect(there()).toBe("");
  });
  it("can be made better right there, for everyone, with a way back, and leaves nothing typed twice", async () => {
    await start(); await write("Front", "uno"); await write("Back", "one"); await rest(); await press("Open the card: uno back");
    expect(dialog()).toContain("Changes for everyone in Studio. Asha wrote it last."); expect(dialog()).toContain("What you wrote"); await inDialog("Put both on it"); await inDialog("Save card"); await heard();
    expect(document.querySelector("[role=dialog]")).toBeNull(); expect(text()).toContain("Saved for everyone in Studio."); expect((find("Front") as HTMLTextAreaElement).value).toBe(""); expect((find("Back") as HTMLTextAreaElement).value).toBe(""); expect(document.activeElement).toBe(find("Front"));
    const said = () => team.entries(ROOM).filter((e) => e.id.startsWith("c:")).map((e) => (e.value as { back: string }).back).sort(); expect(said()).toEqual(["dos back", "uno back\none"]); expect(await fronts("Spanish")).toEqual(["dos", "uno"]);
    await press("Undo"); await heard(); expect(said()).toEqual(["dos back", "uno back"]);
  });
  it("keeps what was typed when the other card was only corrected, and a second meaning can still be added", async () => {
    await start(); await write("Front", "uno"); await write("Back", "a person"); await rest(); await press("Open the card: uno back"); await act(async () => { const e = document.querySelectorAll<HTMLTextAreaElement>("[role=dialog] textarea")[1]; if (e) { e.value = "one"; e.dispatchEvent(new Event("input", { bubbles: true })); } }); await inDialog("Save card"); await heard();
    expect((find("Back") as HTMLTextAreaElement).value).toBe("a person"); await press("Add card"); expect(await fronts("Spanish")).toEqual(["dos", "uno", "uno"]); await write("Front", "uno"); await rest(); expect(there()).toContain("The deck has 2 cards for this already");
  });
  it("is marked in a list, and those can be left out together", async () => {
    await start(); await press("Paste a list"); await write("Your list, one card on each line", "uno - one\ndos - dos back\ntres - three");
    expect(text()).toContain("2 cards to add. 1 line left out: the deck or the list already has it."); expect(text()).toContain("The deck says: uno back"); await press("Leave out the card that is there with another answer");
    expect(text()).toContain("1 card to add."); expect(text()).toContain("1 line left out: there with another answer."); await press("Add 1 card"); expect(await fronts("Spanish")).toEqual(["dos", "tres", "uno"]);
  });
  it("is said in a deck of one's own too, with nobody's name", async () => {
    await add("Mine", ["y"]); await open(); await press("Mine"); await press("Add cards"); await write("Front", "Y"); await rest(); expect(there()).toContain("y back"); expect(there()).not.toContain("by "); await press("Open the card: y back"); expect(dialog()).not.toContain("everyone"); await inDialog("Save card"); await heard(); expect(text()).toContain("Card saved.");
  });
});
