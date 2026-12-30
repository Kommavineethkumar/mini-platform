// @vitest-environment happy-dom
// The real view on the real worker: `mini.call` runs the action on the test host, as Mini would.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const VIEW = { actor: { kind: "app" as const, appId: "dev.mini.flashcards" } };
const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, titles: [] as string[], settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>,
  listeners: new Map<string, Set<(e: unknown) => void>>(), refuse: null as string | null, copied: "",
  sent: [] as unknown[], drafts: new Map<string, unknown>(), handoff: undefined as unknown, reply: { ok: true, status: "opened" } as unknown,
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { ...VIEW, settings: h.settings })));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    call, typed: () => ({ call }), on, get settings() { return h.settings; },
    onViewParams: (fn: (p: unknown, handoff?: unknown) => void) => { fn(h.params, h.handoff); return on("params", fn); },
    intents: { send: async (o: unknown) => { h.sent.push(o); return h.reply; } },
    kv: {
      get: async (key: string, ws?: string) => h.drafts.get(`${ws}/${key}`),
      set: async (key: string, value: unknown, ws?: string) => { h.drafts.set(`${ws}/${key}`, structuredClone(value)); },
      delete: async (key: string, ws?: string) => { h.drafts.delete(`${ws}/${key}`); },
    },
    updateSettings: async (patch: object) => { h.settings = { ...h.settings, ...patch }; return h.settings; },
    ui: { setTitle: (_name: string, state: string) => h.titles.push(state) },
  } };
});
import { App } from "../src/App";

const START = new Date(2026, 11, 24, 10).getTime();
const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 18)); }); };
async function open(params: Record<string, unknown> = {}) { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const emit = async (name: string, e: unknown) => { for (const fn of h.listeners.get(name) ?? []) fn(e); await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); await settle(); };
const add = (deck: string, words: string[], extra = {}) => h.host.run(worker, "flashcards.cards.add.v1", { deck, cards: words.map((w) => ({ front: w, back: `${w} back` })), ...extra });

beforeEach(() => {
  h.host = createTestHost({ manifest, now: START }); restore = h.host.clock.install();
  Object.assign(h, { titles: [], settings: {}, params: {}, refuse: null, copied: "", sent: [], handoff: undefined, reply: { ok: true, status: "opened" } }); h.listeners.clear(); h.drafts.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select")];
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string | RegExp) => controls().some((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
const press = async (name: string | RegExp) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string) => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** A key as the browser gives it: Enter and Space also press the button that has the focus. */
const key = async (k: string, init: KeyboardEventInit = {}) => {
  const at = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => { if (at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })) && at.tagName === "BUTTON" && (k === "Enter" || k === " ")) at.click(); });
  await settle();
};
const text = () => document.body.textContent ?? "";
const focused = () => nameOf(document.activeElement ?? document.body);
const deck = async (name: string) => (await h.host.run<{ cards: { front: string; back: string; paused?: boolean; plan: { reps: number } }[] }>(worker, "flashcards.deck.get.v1", { deck: name })).cards;

describe("the first time", () => {
  it("shows a card to try: two presses answer it, the example goes on, and one press removes it", async () => {
    await open();
    expect(document.querySelector("h1")?.textContent).toBe("Make your first deck");
    expect(h.titles.at(-1)).toBe("No decks yet");
    expect(text()).toContain("Japan"); expect(text()).not.toContain("Tokyo");
    await press("Show answer");
    expect(text()).toContain("Tokyo"); expect(text()).toContain("Your answer adds this example deck, with 10 cards.");
    await press("I knew it");
    expect((await deck("Countries and capitals (example)")).filter((c) => c.plan.reps).map((c) => c.front)).toEqual(["Japan"]);
    expect(has("Show answer")).toBe(true); expect(text()).not.toContain("Japan");
    await key("Escape");
    expect(text()).toContain("“Countries and capitals” is an example to try.");
    // A card of their own does not go into the example, and needs no name for its deck.
    await press("Add cards");
    expect(focused()).toBe("Front"); expect(find("Name of the deck")).toBeTruthy();
    await press("Go back");
    await press("Remove the example");
    expect(document.querySelector("h1")?.textContent).toBe("Make your first deck");
    await press("Undo");
    expect(has("Remove the example")).toBe(true);
  });
  it("asks for no name before the first card, and goes straight on to answering it", async () => {
    await open(); await press("Add deck");
    expect(focused()).toBe("Front");
    await write("Front", "el pan"); await key("Enter"); await write("Back", "bread"); await key("Enter");
    await press("Review now"); await press("Show answer");
    expect(text()).toContain("bread");
  });
  it("is ready for the keyboard when it is asked to start, and leaves decks as they are", async () => {
    await open({ startWith: "first" });
    expect(focused()).toBe("Show answer");
    await emit("params", { startWith: "first" });
    expect(await h.host.run(worker, "flashcards.decks.list.v1", {})).toMatchObject({ decks: [] });
    await add("Spanish", ["uno"]); await emit("storage.changed", { key: "deck:x" });
    await press("Add cards"); await write("Front", "dos"); await emit("params", { startWith: "first" });
    expect((find("Front") as HTMLTextAreaElement).value).toBe("dos");
    expect(has("Review now")).toBe(false);
  });
  it("adds cards with the keyboard alone: name, front, back, and again", async () => {
    await open();
    await press("Add deck");
    expect(focused()).toBe("Front");
    await write("Name of the deck", "Spanish");
    await key("Enter"); expect(focused()).toBe("Front");
    await write("Front", "el pan"); await key("Enter"); expect(focused()).toBe("Back");
    await write("Back", "bread"); await key("Enter");
    expect(focused()).toBe("Front");
    expect((find("Front") as HTMLTextAreaElement).value).toBe("");
    expect(text()).toContain("Added just now: 1 card");
    await write("Front", "la sal"); await key("Enter"); await write("Back", "salt"); await key("Enter");
    expect((await deck("Spanish")).map((c) => c.front)).toEqual(["el pan", "la sal"]);
    await press("Take la sal back out");
    // Taken out to put it right: its words are in the boxes again.
    expect(focused()).toBe("Front"); expect((find("Front") as HTMLTextAreaElement).value).toBe("la sal"); expect((find("Back") as HTMLTextAreaElement).value).toBe("salt");
    expect(await deck("Spanish")).toHaveLength(1);
    await key("Escape");
    expect(has("Review 1 card")).toBe(true); expect(focused()).toBe("Flashcards");
  });
  it("Enter while a word is being composed, and Shift and Enter, do not move on", async () => {
    await open(); await press("Add deck"); await press("Front"); await write("Front", "みず");
    await key("Enter", { isComposing: true }); expect(focused()).toBe("Front");
    await key("Enter", { shiftKey: true }); expect(focused()).toBe("Front");
    expect(find("Front").getAttribute("dir")).toBe("auto");
  });
  it("says what is missing next to its field, and that a card is there already", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press("Add cards");
    await press("Add card");
    expect(text()).toContain("Write the front of the card."); expect(focused()).toBe("Front");
    await write("Front", "uno"); await press("Add card");
    expect(text()).toContain("Write the back of the card."); expect(focused()).toBe("Back");
    await write("Back", "uno back"); await key("Enter");
    expect(text()).toContain("Spanish already has this card, so it was not added again.");
  });
});

describe("pasting a list", () => {
  it("shows the cards before adding them, the lines left out and those it could not read", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press("More"); await press("Paste a list");
    await write("Your list, one card on each line", "uno - uno back\ndos - two\ntres - three\nLesson 4");
    expect(text()).toContain("2 cards to add. 1 line left out: the deck or the list already has it. 1 line could not be read.");
    expect(document.querySelector(".unread")?.textContent).toContain("Line 4Lesson 4");
    expect(document.querySelectorAll("table tbody tr")).toHaveLength(3);
    await act(async () => { (document.querySelector("input[type=checkbox]") as HTMLElement).click(); }); await settle();
    // "uno back → uno" is new when learned both ways.
    expect(has("Add 5 cards")).toBe(true);
    await press("Add 5 cards");
    expect(document.querySelector("h1")?.textContent).toBe("Spanish");
    expect(await deck("Spanish")).toHaveLength(6);
    expect(text()).toContain("1 line could not be read and is still under Paste a list.");
    await press("Undo");
    expect(await deck("Spanish")).toHaveLength(1);
    await press("More"); await press("Paste a list");
    expect((find("Your list, one card on each line") as HTMLTextAreaElement).value).toBe("Lesson 4");
  });
  it("keeps what was pasted when the person looks at a deck and comes back", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press("Add cards"); await press("Paste a list");
    await write("Your list, one card on each line", "a: b");
    await press("Go back"); await press("Add cards"); await press("Paste a list");
    expect((find("Your list, one card on each line") as HTMLTextAreaElement).value).toBe("a: b");
  });
  it("adds a long list in parts", async () => {
    await open(); await press("Paste a list"); await write("Name of the deck", "Long");
    await write("Your list, one card on each line", Array.from({ length: 450 }, (_, i) => `w${i}; m${i}`).join("\n"));
    expect(text()).toContain("And 350 more.");
    await press("Add 450 cards");
    expect(await deck("Long")).toHaveLength(450);
  });
  it("does not call the cards of a long list there already while it is still being added", async () => {
    await add("Long", ["old"]);
    await open(); await press("Add cards"); await press("Paste a list");
    await write("Your list, one card on each line", ["old; old back", ...Array.from({ length: 450 }, (_, i) => `w${i}; m${i}`)].join("\n"));
    const there = () => document.querySelectorAll(".tag").length;
    expect(there()).toBe(1);
    let most = 0, parts = 0;
    const run = h.host.run.bind(h.host);
    vi.spyOn(h.host, "run").mockImplementation(async (...x: Parameters<typeof run>) => {
      const r = await run(...x);
      // Each part is told to the view, as Mini does, and the view has time to show it.
      if (x[1] === "flashcards.cards.add.v1") { parts++; for (const fn of h.listeners.get("storage.changed") ?? []) fn({ type: "storage.changed", key: "deck:x" }); await new Promise((done) => setTimeout(done, 200)); most = Math.max(most, there()); }
      return r;
    });
    await press("Add 450 cards");
    for (let i = 0; i < 80 && parts < 3; i++) await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    await settle(); await settle();
    expect(parts).toBe(3);
    expect(most).toBe(1);
    expect(await deck("Long")).toHaveLength(451);
  });
});

describe("reviewing", () => {
  it("by keyboard: show, answer, undo, and to the end", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards");
    expect(h.titles.at(-1)).toBe("1 of 2");
    expect(focused()).toBe("Show answer");
    expect(text()).not.toContain("uno back");
    await act(async () => { (document.activeElement as HTMLElement).blur(); });
    await key(" ");
    expect(document.activeElement?.textContent).toBe("uno back");
    for (const [w, when] of [["Again", "in 1 min"], ["Hard", "in 6 min"], ["Good", "in 10 min"]]) expect(nameOf(find(new RegExp(`^${w}`)))).toContain(when);
    await key("1");
    expect(text()).toContain("2 of 2"); expect(text()).toContain("1 to see again");
    expect(await deck("Spanish")).toMatchObject([{ plan: { reps: 1 } }, { plan: { reps: 0 } }]);
    await key("u");
    expect(text()).toContain("1 of 2");
    expect((await deck("Spanish"))[0]?.plan.reps).toBe(0);
    // The answer still shows after an undo, so the right key can be pressed at once.
    await key("1"); await key("Enter"); await key(" "); await key("4");
    await key(" "); await key("4");
    expect(document.querySelector("h1")?.textContent).toBe("2 cards reviewed");
    expect(document.activeElement).toBe(document.querySelector("h1"));
    expect(text()).toContain("1 card needed another look.");
    expect(document.querySelector(".pairs")?.textContent).toContain("uno back");
    await press("Done");
    expect(text()).toContain("Nothing to review now");
  });
  it("leaving halfway keeps what was answered", async () => {
    await add("Spanish", ["uno", "dos", "tres"]);
    await open(); await press("Review 3 cards"); await press("Show answer"); await key("4"); await key("Escape");
    expect(has("Review 2 cards")).toBe(true);
  });
  it("a press on the card shows the answer, and keys held down do not run through the cards", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards");
    await act(async () => { (document.querySelector(".stage") as HTMLElement).click(); }); await settle();
    expect(text()).toContain("uno back");
    await key("4", { repeat: true });
    expect(text()).toContain("uno back");
  });
  it("opens from the launcher and the widget, for all decks or one", async () => {
    await add("Spanish", ["uno"]); await add("French", ["un"]);
    await open({ review: true });
    expect(text()).toContain("1 of 2");
    await act(async () => { render(null, root); });
    const { decks } = await h.host.run<{ decks: { id: string; name: string }[] }>(worker, "flashcards.decks.list.v1");
    await open({ review: true, deck: decks.find((d) => d.name === "Spanish")?.id });
    expect(text()).toContain("1 of 1"); expect(text()).toContain("uno");
  });
  it("says so when nothing is ready", async () => {
    await open({ review: true });
    expect(text()).toContain("Nothing to review now");
  });
  it("edits and pauses the card on screen", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards");
    await key("e"); await write("Back", "one"); await press("Save card");
    await press("Show answer"); expect(text()).toContain("one");
    await press("More"); await press("Pause card");
    expect(text()).toContain("dos"); expect(text()).toContain("1 of 1");
    expect((await deck("Spanish"))[0]).toMatchObject({ back: "one", paused: true });
  });
  it("goes on when a card was answered in another window", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards");
    const { cards } = await h.host.run<{ cards: { deck: string; card: { id: string } }[] }>(worker, "flashcards.review.list.v1");
    await h.host.run(worker, "flashcards.review.answer.v1", { deck: cards[0]?.deck, card: cards[0]?.card.id, answer: "easy", reps: 0 });
    await press("Show answer"); await key("3");
    expect(text()).toContain("That card was answered somewhere else just now.");
    expect(document.querySelector(".stage")?.textContent).toContain("dos");
  });
  it("keeps the card when an answer could not be saved", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press("Review 1 card"); await press("Show answer");
    h.refuse = "answer"; await key("3");
    expect(text()).toContain("Mini is not answering. Try again in a moment."); expect(text()).toContain("uno back");
    h.refuse = null; await key("4");
    expect(document.querySelector("h1")?.textContent).toBe("1 card reviewed");
  });
  it("goes back from a deck with Escape, which empties the search and closes a dialog first", async () => {
    await add("Spanish", ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho"]);
    const title = () => document.querySelector("h1")?.textContent;
    await open(); await press(/^Spanish/);
    await write("Search this deck", "uno"); expect(text()).toContain("1 card found");
    await key("Escape"); expect([title(), text().includes("8 cards")]).toEqual(["Spanish", true]);
    await press("More"); await press("Rename deck"); expect(document.querySelector("[role=dialog]")).toBeTruthy();
    await key("Escape"); expect([title(), document.querySelector("[role=dialog]")]).toEqual(["Spanish", null]);
    await key("Escape"); expect(title()).toBe("Flashcards");
  });
  it("says why the last card is there again at once, and only then", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards");
    const early = "Back early, because nothing else is left.";
    await press("Show answer"); await key("3");
    expect([text().includes("dos"), text().includes(early)]).toEqual([true, false]);
    await press("Show answer"); await key("4");
    expect([text().includes("uno"), text().includes(early)]).toEqual([true, true]);
  });
  it("goes through every card on wish, and leaves their days alone", async () => {
    await add("Spanish", ["uno", "dos", "tres"]);
    h.settings = { newPerDay: 1 };
    await open(); await press(/^Spanish/); await press("More"); await press("Go through all cards");
    const before = await deck("Spanish");
    expect(text()).toContain("1 of 3");
    await press("Show answer"); await key("1"); // comes again at the end
    await press("Show answer"); await press("I knew it2"); await press("Show answer"); await key("2");
    expect(text()).toContain("1 to see again");
    await key("u"); expect(has("I knew it2")).toBe(true); await key("2");
    await press("Show answer"); await key("2");
    expect(document.querySelector("h1")?.textContent).toBe("You went through 3 cards");
    expect(text()).toContain("1 card needed another look. This did not change when your cards come back.");
    expect(await deck("Spanish")).toEqual(before);
    await press("Done");
    expect(document.querySelector("h1")?.textContent).toBe("Spanish");
  });
  it("offers to go through all cards when nothing is left to learn or review", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press(/^Spanish/); await press("Review 1 card"); await press("Show answer"); await key("4"); await press("Done");
    expect(text()).toContain("Nothing to review now");
    await press("Go through all cards");
    expect(text()).toContain("1 of 1");
  });
  it("goes through the missed cards once more at the end, and saves nothing of that", async () => {
    await add("Spanish", ["uno", "dos", "tres"]);
    await open(); await press("Review 3 cards");
    for (const k of ["1", "1", "4", "4", "4"]) { await press("Show answer"); await key(k); }
    expect(document.querySelector("h1")?.textContent).toBe("3 cards reviewed");
    const before = await deck("Spanish");
    await press("Go through these 2 again");
    expect(text()).toContain("1 of 2"); expect(text()).toContain("This does not change when your cards come back.");
    await press("Show answer"); await press("Show again1");
    expect(text()).not.toContain("This does not change");
    for (let i = 0; i < 2; i++) { await press("Show answer"); await press("I knew it2"); }
    expect(document.querySelector("h1")?.textContent).toBe("You went through 2 cards");
    expect(await deck("Spanish")).toEqual(before);
    await press("Go through this one again");
    expect(text()).toContain("1 of 1");
  });
  it("keeps its place when going through all cards is stopped halfway", async () => {
    await add("Spanish", ["uno", "dos", "tres"]);
    await open(); await press(/^Spanish/); await press("More"); await press("Go through all cards");
    await key("Escape");
    expect(has("Go on")).toBe(false);
    await press("More"); await press("Go through all cards");
    await press("Show answer"); await press("I knew it2");
    const next = document.querySelector(".stage #card-front")?.textContent;
    await key("Escape");
    expect(text()).toContain("Stopped at card 2 of 3.");
    await press("Go on");
    expect(text()).toContain("2 of 3"); expect(document.querySelector(".stage #card-front")?.textContent).toBe(next);
    await key("u"); expect(text()).toContain("1 of 3");
  });
  it("takes Space for the usual answer once it could be read, and Enter for what comes after the last card", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press("Review 1 card");
    await key(" "); await key(" ");
    expect((await deck("Spanish"))[0]?.plan.reps).toBe(0);
    const later = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 380)); }); };
    await later(); await key(" ");
    expect((await deck("Spanish"))[0]?.plan).toMatchObject({ k: "learn", step: 1, reps: 1 });
    await key(" "); await later(); await key("Enter");
    expect(document.querySelector("h1")?.textContent).toBe("1 card reviewed");
    await key("Enter");
    expect(document.querySelector("h1")?.textContent).toBe("Flashcards");
  });
  it("deletes the card on screen, with a way back, and goes on to the next", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards"); await press("More"); await press("Delete card");
    expect(document.querySelector(".stage")?.textContent).toContain("dos"); expect(text()).toContain("1 of 1"); expect(text()).toContain("Card deleted.");
    expect((await deck("Spanish")).map((c) => c.front)).toEqual(["dos"]);
    await press("Undo");
    expect((await deck("Spanish")).map((c) => c.front).sort()).toEqual(["dos", "uno"]);
  });
  it("shows every card that needed another look", async () => {
    await add("Spanish", Array.from({ length: 12 }, (_, i) => `w${i}`));
    h.settings = { newPerDay: 20 };
    await open(); await press("Review 12 cards");
    for (let i = 0; i < 24; i++) { await press("Show answer"); await key(i < 12 ? "1" : "4"); }
    expect(document.querySelectorAll(".pairs > li")).toHaveLength(9);
    await press("Show 4 more");
    expect(document.querySelectorAll(".pairs > li")).toHaveLength(12); expect(has(/^Show 4 more/)).toBe(false);
  });
  it("brings an answer under the edge into sight, and starts the next card at its top", async () => {
    await add("Spanish", ["uno", "dos"]);
    await open(); await press("Review 2 cards");
    const by = vi.spyOn(window, "scrollBy").mockImplementation(() => {}), to = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const box = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return this.matches(".answers-bar") ? box(500, 600) : this.matches(".answer") ? box(480, 560) : box(0, 0); });
    await press("Show answer");
    expect(by.mock.calls[0]?.[0]).toMatchObject({ top: 76 });
    vi.stubGlobal("scrollY", 300); to.mockClear();
    await key("4");
    expect(to).toHaveBeenCalledWith(0, 0);
    vi.unstubAllGlobals(); for (const m of [by, to, rect]) m.mockRestore();
  });
  it("learns more new cards the same day", async () => {
    await add("Spanish", Array.from({ length: 14 }, (_, i) => `w${i}`));
    h.settings = { newPerDay: 2 };
    await open(); await press(/^Spanish/); await press("Review 2 cards");
    for (let i = 0; i < 2; i++) { await press("Show answer"); await key("4"); }
    await press("Learn 10 more now");
    expect(text()).toContain("1 of 10");
  });
});

describe("a deck's page", () => {
  beforeEach(async () => { await add("Spanish", ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho"]); await add("Numbers", ["one"]); await open(); await press(/^Spanish/); });
  it("finds, edits and pauses a card", async () => {
    await write("Search this deck", "DOS");
    expect(text()).toContain("1 card found");
    await press(/^dos/); await write("Back", "two"); await key("Enter");
    expect((await deck("Spanish"))[1]?.back).toBe("two");
    await press("More for dos"); await press("Pause card");
    expect(text()).toContain("Paused");
    await write("Search this deck", "nothing like it"); await press("Clear search");
    expect(focused()).toBe("Search this deck");
  });
  it("deletes a card with a way back, and the focus stays in the list", async () => {
    await press("More for dos"); await press("Delete card");
    expect(await deck("Spanish")).toHaveLength(7);
    expect(focused()).toBe("More for tres");
    await press("Undo");
    expect((await deck("Spanish"))[1]?.front).toBe("dos");
  });
  it("moves a card to another deck and back", async () => {
    await press("More for uno"); await press("Move to another deck"); await press("Move card");
    expect((await deck("Numbers")).map((c) => c.front)).toEqual(["one", "uno"]);
    await press("Undo");
    expect(await deck("Numbers")).toHaveLength(1);
  });
  it("renames, copies and deletes the deck", async () => {
    await press("More"); await press("Rename deck"); await write("Name", "numbers"); await press("Rename deck");
    expect(text()).toContain("You already have a deck called “numbers”.");
    await write("Name", "Español"); await key("Enter");
    expect(document.querySelector("h1")?.textContent).toBe("Español");
    await press("More"); await press("Copy as text"); await press("Copy text");
    expect(h.copied.split("\n")[0]).toBe("uno\tuno back");
    await press("More"); await press("Delete deck");
    expect(document.querySelector("h1")?.textContent).toBe("Flashcards"); expect(has(/^Español/)).toBe(false);
    await press("Undo");
    expect(has(/^Español/)).toBe(true);
  });
  it("counts no cards when an empty deck is deleted", async () => {
    await press("All decks"); await press(/^Numbers/); await press("More for one"); await press("Delete card"); await press("More"); await press("Delete deck");
    expect(text()).toContain("Deleted Numbers.");
    expect(text()).not.toContain("0 cards");
  });
});

describe("what changes elsewhere", () => {
  it("shows cards the Agent added, and leaves alone what is being typed", async () => {
    await add("Spanish", ["uno"]);
    await open();
    await add("Spanish", ["dos"]);
    await emit("storage.changed", { type: "storage.changed", key: "deck:x" });
    expect(has("Review 2 cards")).toBe(true);
    await press("Add cards"); await write("Front", "half a wo");
    await add("Spanish", ["tres"]);
    await emit("storage.changed", { type: "storage.changed", key: "deck:x" });
    expect((find("Front") as HTMLTextAreaElement).value).toBe("half a wo"); expect(focused()).toBe("Front");
  });
  it("shows tomorrow's cards when the day turns", async () => {
    await add("Spanish", Array.from({ length: 12 }, (_, i) => `w${i}`));
    await open(); expect(text()).toContain("After that, 2 cards tomorrow.");
    for (const { deck: d, card } of (await h.host.run<{ cards: { deck: string; card: { id: string } }[] }>(worker, "flashcards.review.list.v1")).cards) await h.host.run(worker, "flashcards.review.answer.v1", { deck: d, card: card.id, answer: "easy", reps: 0 });
    h.host.clock.set(new Date(2026, 11, 25, 0, 0, 1));
    await emit("visibility", true);
    expect(has("Review 2 cards")).toBe(true);
  });
  it("another workspace shows its own decks", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press(/^Spanish/);
    h.host.kv.clear();
    await emit("context", { workspace: "local:other" });
    expect(document.querySelector("h1")?.textContent).toBe("Make your first deck");
  });
  it("a card half written is still there after Mini closed, in its own workspace, until it is added", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press("Add cards");
    await write("Front", "dos"); await write("Back", "tw");
    await emit("lifecycle", { state: "discarding" });
    await act(async () => { render(null, root); });
    expect([...h.drafts.keys()]).toEqual(["undefined/draft:adding"]);

    await open();
    expect(text()).toContain("The card you were writing is still here, under Add cards.");
    await emit("context", { workspace: "local:other" });
    await press("Add cards");
    expect((find("Front") as HTMLInputElement).value).toBe("");
    await emit("context", { workspace: undefined });
    await press("Add cards");
    expect([(find("Front") as HTMLInputElement).value, (find("Back") as HTMLInputElement).value]).toEqual(["dos", "tw"]);
    await write("Back", "two"); await press("Add card");
    expect((await deck("Spanish")).map((c) => c.back)).toContain("two");
    await emit("lifecycle", { state: "discarding" });
    expect(h.drafts.size).toBe(0);
  });
  it("a list not added yet comes back too", async () => {
    await add("Spanish", ["uno"]);
    h.drafts.set("undefined/draft:adding", { list: "dos - two", both: true, front: 7 });
    await open();
    expect(text()).toContain("The list you had not added yet is still here");
    await press("Add cards"); await press("Paste a list");
    expect((find("Your list, one card on each line") as HTMLInputElement).value).toBe("dos - two");
  });
  it("a deck deleted elsewhere says so, with the way back", async () => {
    await add("Spanish", ["uno"]); await add("French", ["un"]);
    await open(); await press(/^Spanish/);
    await h.host.run(worker, "flashcards.deck.delete.v1", { deck: "Spanish" });
    await emit("storage.changed", { type: "storage.changed", key: "deck:x" });
    expect(text()).toContain("That deck is no longer here.");
    await press("Go to your decks"); expect(has(/^French/)).toBe(true);
  });
  it("the number of new cards a day can be changed here", async () => {
    await add("Spanish", Array.from({ length: 12 }, (_, i) => `w${i}`));
    await open(); await press("More"); await press("New cards a day: 10");
    await write("New cards a day, in each deck", "4"); await press("Save");
    expect(h.settings).toEqual({ newPerDay: 4 }); expect(has("Review 4 cards")).toBe(true);
  });
});

describe("handed over by another app", () => {
  const given = (words: string) => ({ intent: "share.text", from: "dev.mini.browser", data: { text: words } });
  const value = (name: string) => (find(name) as HTMLInputElement).value;
  it("a text goes on the back, in the deck used last, and nothing is added until the person does", async () => {
    await add("Biology", ["cell"]); h.host.clock.advance(1000); await add("Zoology", ["bee"]); h.host.clock.advance(1000); await add("Biology", ["gene"]);
    await open(given("Makes energy for the cell."));
    expect(value("Back")).toBe("Makes energy for the cell."); expect(focused()).toBe("Front"); expect(text()).toContain("The text you sent is on the back.");
    expect((find("Deck") as HTMLSelectElement).selectedOptions[0]?.textContent ?? nameOf(find("Deck"))).toContain("Biology");
    await write("Front", "Mitochondrion"); await press("Add card");
    expect(text()).toContain("Added just now: 1 card"); expect(text()).not.toContain("The text you sent");
    const found = await h.host.run<{ cards: object[] }>(worker, "flashcards.cards.search.v1", { query: "Mitochondrion" });
    expect(found.cards).toMatchObject([{ deckName: "Biology", back: "Makes energy for the cell." }]);
  });
  it("a passage of a PDF makes a card that leads back to its page, until other words take its place", async () => {
    const passage = { intent: "share.text", from: "dev.mini.reader", data: { text: "> Recall rose to 74 percent, the best of all.\n\n[Memory, p. 2]", title: "Memory, p. 2", back: { view: "main", params: { path: "memory.pdf", page: 2 } } } };
    await open(passage);
    expect(value("Back")).toBe("Recall rose to 74 percent, the best of all."); expect(text()).toContain("The card leads back to the PDF.");
    await write("Front", "Testing over four days"); await press("Add card");
    const [card] = await deck("My cards");
    expect(card).toMatchObject({ source: { kind: "document", path: "memory.pdf", page: 2, quote: "Recall rose to 74 percent, the best of all." } });
    await emit("params", { ...passage, data: { ...passage.data, text: "> Another passage." } });
    await write("Back", ""); await write("Back", "My own words"); await write("Front", "Mine"); await press("Add card");
    expect((await deck("My cards")).find((c) => c.front === "Mine")).not.toHaveProperty("source");
  });
  it("a list opens where a list is pasted, with its cards in sight", async () => {
    await open(given("das Brot - bread\nder Käse - cheese"));
    expect(text()).toContain("2 cards to add."); expect(value("Your list, one card on each line")).toContain("das Brot");
  });
  it("says that a long text must be cut down", async () => {
    await open(given("x".repeat(1500)));
    expect(text()).toContain("It is long for a card: keep the part to learn, up to 1,000 characters.");
  });
  it("asks before it takes the place of a card that is half written", async () => {
    await open(); await press("Add deck"); await write("Front", "uno");
    await emit("params", given("Makes energy."));
    expect(text()).toContain("Use the new text?"); await press("Keep mine");
    expect(value("Front")).toBe("uno");
    await emit("params", given("Makes energy.")); await press("Use the new text");
    expect([value("Front"), value("Back")]).toEqual(["", "Makes energy."]);
    // Nothing was typed since, so the next text comes without a question.
    await emit("params", given("Water moves through a membrane."));
    expect(value("Back")).toBe("Water moves through a membrane.");
  });
  it("opens as usual with something else, and once only when its pane is drawn again", async () => {
    await open(given(" "));
    expect(document.querySelector("h1")?.textContent).toBe("Make your first deck");
    await act(async () => { render(null, root); }); h.handoff = { resume: true };
    await open(given("Makes energy."));
    expect(document.querySelector("h1")?.textContent).toBe("Make your first deck");
  });
});

describe("asking the Agent", () => {
  const ASK = "Ask the Agent to make cards from your notes";
  it("says so when the Agent is not installed", async () => {
    h.reply = { ok: false, status: "none" };
    await open(); await press(ASK);
    expect(text()).toContain("The Agent is not installed. You can add it from the Library.");
  });
  it("opens the Agent with the question filled in, and says when it could not", async () => {
    await open(); await press(ASK);
    expect(h.sent).toEqual([{ intent: "ask.agent", data: { prompt: expect.stringContaining("Read my note about …") } }]);
    h.reply = { ok: false, status: "denied", error: { message: "Mini did not allow it." } }; await press(ASK);
    expect(text()).toContain("Mini did not allow it.");
  });
  it("names the deck when it is one without cards", async () => {
    await add("Spanish", ["uno"]);
    const { decks } = await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {});
    const { cards } = await h.host.run<{ cards: { id: string }[] }>(worker, "flashcards.deck.get.v1", { deck: "Spanish" });
    await h.host.run(worker, "flashcards.cards.delete.v1", { deck: "Spanish", cards: cards.map((c) => c.id) });
    await open({ deck: decks[0]?.id }); await press(ASK);
    expect(JSON.stringify(h.sent)).toContain("in the deck “Spanish”");
  });
});

describe("a day to know a deck of one's own by", () => {
  it("is set from More, gives as many new cards a day as it takes, and can be changed and taken back", async () => {
    await add("Exam", Array.from({ length: 40 }, (_, i) => `w${i}`));
    await open({ deck: (await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks[0]?.id });
    expect(has("Review 10 cards")).toBe(true);
    await press("More"); await press("Set a day to know it by");
    await write("Know it by", "2026-12-25"); await press("Set the day");
    expect(text()).toContain("Know it by tomorrow: 20 new cards a day."); expect(text()).toContain("Know it by tomorrow. 40 cards left to begin, 20 a day.");
    expect(has("Review 20 cards")).toBe(true);
    await press("More for this day"); await press("Change the day"); await write("Know it by", "2027-01-20"); await press("Save the day");
    expect(text()).toContain("40 cards left to begin: your 10 a day get you there."); expect(has("Review 10 cards")).toBe(true);
    await press("All decks"); expect(text()).toMatch(/40 cards · ,? ?Know it by Wed, Jan 20/); await press(/^Exam/);
    await press("More for this day"); await press("Take the day back"); expect(text()).not.toContain("left to begin");
    await press("Undo"); expect(text()).toContain("Know it by Wed, Jan 20");
  });
  it("is not asked for in the past, and is gone once it is over", async () => {
    await add("Exam", ["a", "b"]);
    const { decks: [d] } = await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {});
    await expect(h.host.run(worker, "flashcards.deck.day.v1", { deck: "Exam", day: "2026-12-23" })).rejects.toThrow("still to come");
    await expect(h.host.run(worker, "flashcards.deck.day.v1", { deck: "Exam", day: "2026-02-30" })).rejects.toThrow("Choose a day");
    await h.host.run(worker, "flashcards.deck.day.v1", { deck: "Exam", day: "2026-12-26" }); h.host.clock.advance(3 * 86_400_000);
    await open({ deck: d?.id }); expect(text()).not.toContain("Know it by");
    await press("More"); expect(has("Set a day to know it by")).toBe(true);
  });
});

describe("a card that changes elsewhere while it is being edited", () => {
  const agent = (input: object) => h.host.run(worker, "flashcards.cards.update.v1", input);
  it("keeps what the Agent wrote on the side the person did not touch, from the deck and in a review", async () => {
    await add("Italian", ["il pane"]);
    const id = (await deck("Italian") as unknown as { id: string }[])[0]?.id;
    await open(); await press(/^Italian/); await press(/^il pane/); await write("Front", "il pane fresco");
    await agent({ deck: "Italian", card: id, back: "the bread" });
    await press("Save card");
    expect(await deck("Italian")).toMatchObject([{ front: "il pane fresco", back: "the bread" }]);
    await press(/^Review 1 card/); await press("Show answer"); await key("e"); await write("Back", "fresh bread");
    await agent({ deck: "Italian", card: id, front: "Il pane fresco!" });
    await press("Save card");
    expect(await deck("Italian")).toMatchObject([{ front: "Il pane fresco!", back: "fresh bread" }]);
  });
  it("takes a card that was opened from Add cards back only as far as the person changed it", async () => {
    await add("Italian", ["il pane"]);
    const id = (await deck("Italian") as unknown as { id: string }[])[0]?.id;
    await open(); await press(/^Italian/); await press("Add cards"); await write("Front", "Il pane"); await write("Back", "a loaf"); await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
    await press("Open the card: il pane back"); await press("Put both on it");
    await agent({ deck: "Italian", card: id, front: "il pane!" });
    await press("Save card");
    expect(await deck("Italian")).toMatchObject([{ front: "il pane!", back: "il pane back\na loaf" }]);
    await agent({ deck: "Italian", card: id, front: "il pane, m." });
    await press("Undo");
    expect(await deck("Italian")).toMatchObject([{ front: "il pane, m.", back: "il pane back" }]);
  });
});

it("keeps the words of the next card that are typed while the last one is being added", async () => {
  await add("Italian", ["il pane"]);
  await open(); await press(/^Italian/); await press("Add cards");
  await write("Front", "uno"); await write("Back", "one");
  const box = (name: string) => find(name) as HTMLTextAreaElement;
  const type = (name: string, value: string) => { box(name).value = value; box(name).dispatchEvent(new Event("input", { bubbles: true })); };
  await act(async () => { find("Add card").click(); });
  await act(async () => { type("Front", "due"); });
  await settle();
  expect((await deck("Italian")).map((c) => c.front)).toEqual(["il pane", "uno"]);
  expect([box("Front").value, box("Back").value]).toEqual(["due", ""]);
});

describe("a sentence with gaps", () => {
  const select = async (from: number, to = from) => { const box = find("Front") as HTMLTextAreaElement; await act(async () => { box.focus(); box.setSelectionRange(from, to); }); };
  it("is made while writing: one press hides a word, and one card comes for each", async () => {
    await add("Capitals", ["uno"]); await open(); await press("Add cards");
    await write("Front", "Paris");
    expect(has("Hide a word")).toBe(false);
    await write("Front", "The capital of France is Paris");
    await select(15, 21); await press("Hide a word");
    expect((find("Front") as HTMLTextAreaElement).value).toBe("The capital of {{c1::France}} is Paris");
    expect(text()).toContain("This makes one card"); expect(focused()).toBe("Front");
    await select(38); await key("g", { ctrlKey: true });
    expect((find("Front") as HTMLTextAreaElement).value).toBe("The capital of {{c1::France}} is {{c2::Paris}}");
    expect(has(/^Both ways/)).toBe(false);
    await press("Add 2 cards");
    expect((await deck("Capitals")).slice(1).map((c) => c.front)).toEqual(["The capital of [...] is Paris", "The capital of France is [...]"]);
    expect((find("Front") as HTMLTextAreaElement).value).toBe("");
    await press(/^Take The capital/);
    expect(await deck("Capitals")).toHaveLength(1);
    expect((find("Front") as HTMLTextAreaElement).value).toBe("The capital of {{c1::France}} is {{c2::Paris}}");
  });
  it("can come of a card that is there: it becomes the first, the others are new, and Undo takes all of it back", async () => {
    await add("Capitals", ["The capital of France is Paris"]); await open(); await press(/^Capitals/); await press(/^The capital of France is Paris/);
    await write("Front", "The capital of {{c1::France}} is {{c2::Paris}}"); await write("Back", "France");
    await press("Save card");
    expect((await deck("Capitals")).map((c) => c.front)).toEqual(["The capital of [...] is Paris", "The capital of France is [...]"]);
    expect(text()).toContain("Card saved, and one more card made for the other gap.");
    await press("Undo");
    expect((await deck("Capitals")).map((c) => c.front)).toEqual(["The capital of France is Paris"]);
  });
});

describe("reading aloud", () => {
  let said: string[] = [];
  const speak = (voices: { lang: string; localService: boolean; default: boolean }[]) => {
    said = [];
    vi.stubGlobal("SpeechSynthesisUtterance", class { voice?: { lang: string }; constructor(public text: string) {} });
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { getVoices: () => voices, speak: (u: { text: string; voice: { lang: string } }) => { said.push(`${u.voice.lang}: ${u.text}`); }, cancel: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined } });
  };
  afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(window, "speechSynthesis"); });
  const start = async () => { await h.host.run(worker, "flashcards.cards.add.v1", { deck: "Spanish", front: "casa", back: "house" }); await open({ review: true }); };

  it("shows nothing of it on a device without a voice", async () => {
    await add("Spanish", ["uno"]); await open({ review: true });
    expect(has(/aloud/)).toBe(false); await press("More"); expect(text()).not.toContain("aloud");
  });
  it("reads on a press or with R, never by itself until it is asked to, in the language chosen for each side", async () => {
    speak([{ lang: "en-US", localService: true, default: true }, { lang: "es-ES", localService: true, default: false }]);
    await start();
    await press("Read the front aloud"); expect(said).toEqual(["en-US: casa"]); expect(has(/^Show answer/)).toBe(true);
    await press("More"); await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Read cards aloud"))?.click(); }); await settle();
    const fronts = find("Language of the fronts") as HTMLSelectElement;
    await act(async () => { fronts.value = "es"; fronts.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    await press("Hear the front"); await press(/^Read each card as it comes/); await press("Done");
    expect(said.splice(0)).toEqual(["en-US: casa", "es-ES: casa"]);
    await press(/^Show answer/); expect(said.splice(0)).toEqual(["en-US: house"]);
    await key("r"); expect(said.splice(0)).toEqual(["en-US: house"]);
    await act(async () => { render(null, root); }); await open({ review: true });
    expect(said).toEqual(["es-ES: casa"]);
  });
});
