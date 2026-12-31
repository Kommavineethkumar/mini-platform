// @vitest-environment happy-dom
// Sorting cards: finding one in every deck, several at once, a new deck for them, another order, and a list with the answer first.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { NEW_PLAN } from "../src/schedule";
import { ordered } from "../src/Several";
import worker from "../src/worker";

const VIEW = { actor: { kind: "app" as const, appId: "dev.mini.flashcards" } };
const h = vi.hoisted(() => ({ host: null as unknown as TestHost, kept: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => JSON.parse(JSON.stringify(await h.host.run(worker, action, input, VIEW)));
  return { mini: {
    call, typed: () => ({ call }), on: () => () => {}, settings: {}, onViewParams: (fn: (p: unknown) => void) => { fn({}); return () => {}; },
    kv: { get: async (k: string) => h.kept.get(k), set: async (k: string, v: unknown) => { h.kept.set(k, v); }, delete: async (k: string) => { h.kept.delete(k); } },
    ui: { setTitle: () => {} },
  } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async (ms = 18) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open() { await act(async () => { render(<App />, root); }); await settle(); }
const add = (deck: string, words: string[]) => h.host.run(worker, "flashcards.cards.add.v1", { deck, cards: words.map((w) => ({ front: w, back: `${w} back` })) });
const decks = async () => (await h.host.run<{ decks: { id: string; name: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks;
const fronts = async (deck: string) => (await h.host.run<{ cards: { front: string; paused?: boolean }[] }>(worker, "flashcards.deck.get.v1", { deck })).cards.map((c) => (c.paused ? `${c.front} paused` : c.front));
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select")];
const find = (name: string | RegExp): HTMLElement => {
  const hit = controls().find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
};
const has = (name: string | RegExp) => controls().some((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
const press = async (name: string | RegExp, keys: MouseEventInit = {}) => { const e = find(name); await act(async () => { e.focus(); e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...keys })); }); await settle(); };
const write = async (name: string, value: string) => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(60); };
const choose = async (name: string, value: string) => { const e = find(name) as HTMLSelectElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => document.body.textContent ?? "";
const listed = () => [...document.querySelectorAll(".cards > li .mini-lr-title")].map((t) => t.textContent);
const WORDS = ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho"];

beforeEach(() => { h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = h.host.clock.install(); h.kept.clear(); });
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

describe("several cards at once", () => {
  beforeEach(async () => { await add("Spanish", WORDS); await open(); await press(/^Spanish/); });
  const start = async () => { await press("More"); await press("Choose several cards"); };

  it("are chosen by a press, a run of them with Shift, and moved to a deck that is made for them, and back", async () => {
    await start();
    expect(text()).toContain("Press the cards you want."); expect((find("Move") as HTMLButtonElement).disabled).toBe(true);
    await press(/^dos/); await press(/^cinco/, { shiftKey: true }); await press(/^tres/);
    expect(text()).toContain("3 cards chosen");
    expect(find(/^dos/).getAttribute("aria-pressed")).toBe("true"); expect(find(/^tres/).getAttribute("aria-pressed")).toBe("false");
    await press("Move"); await press("Move 3 cards");
    expect(document.querySelector("[role=dialog]")).toBeTruthy();
    await write("Name of the new deck", "spanish"); await press("Move 3 cards");
    expect(text()).toContain("You already have a deck called “spanish”.");
    await write("Name of the new deck", "Numbers"); await press("Move 3 cards");
    expect(text()).toContain("Moved 3 cards to Numbers."); expect(has("Done")).toBe(false);
    expect(await fronts("Numbers")).toEqual(["dos", "cuatro", "cinco"]); expect(await fronts("Spanish")).toHaveLength(5);
    await press("Undo");
    expect((await fronts("Spanish")).sort()).toEqual([...WORDS].sort()); expect((await decks()).map((d) => d.name)).toEqual(["Spanish"]);
  });
  it("are paused and shown again, and deleted, each with one Undo", async () => {
    await press(/^uno/, { ctrlKey: true }); await press(/^dos/);
    await press("Pause");
    expect(text()).toContain("2 cards paused."); expect((await fronts("Spanish")).slice(0, 3)).toEqual(["uno paused", "dos paused", "tres"]);
    await start(); await press(/^uno/); await press(/^dos/); expect(has("Show again")).toBe(true);
    await press(/^tres/); await press("Delete");
    expect(text()).toContain("3 cards deleted."); expect(await fronts("Spanish")).toHaveLength(5);
    await press("Undo"); expect((await fronts("Spanish")).slice(0, 3)).toEqual(["uno paused", "dos paused", "tres"]);
  });
  it("say what was deleted when it stops half way, and bring that back, going on after an Undo that failed", async () => {
    const real = h.host.run.bind(h.host);
    let broken = true;
    h.host.run = (async (w: never, action: string, input: { cards?: string[] }, by: never) => {
      if (action === "flashcards.cards.delete.v1") return { ...await real<object>(w, action, { ...input, cards: input.cards?.slice(0, 2) }, by), stopped: "The disk is full." };
      if (action === "flashcards.cards.restore.v1" && broken) { broken = false; throw new Error("Not now."); }
      return real(w, action, input, by);
    }) as typeof h.host.run;
    await start(); await press(/^uno/); await press(/^dos/); await press(/^tres/); await press("Delete");
    expect(text()).toContain("2 cards deleted, then it stopped. The disk is full."); expect(await fronts("Spanish")).toHaveLength(6);
    await press("Undo"); expect(text()).toContain("Not now.");
    await press("Undo"); expect(await fronts("Spanish")).toEqual(WORDS);
  });
  it("can be all of those a search finds, and Escape ends the choosing before it leaves the deck", async () => {
    await start(); await write("Search this deck", "ci"); await press("Choose all 1"); await write("Search this deck", "");
    expect(text()).toContain("1 card chosen");
    find(/^uno/).focus(); await key("Escape");
    expect(has("Move")).toBe(false); expect(document.querySelector("h1")?.textContent).toBe("Spanish");
    await key("Escape"); expect(document.querySelector("h1")?.textContent).toBe("Flashcards");
  });
  it("one card can go to a new deck too, when there is no other", async () => {
    await press("More for uno"); await press("Move to another deck"); await write("Name of the new deck", "Ones"); await press("Move card");
    expect(await fronts("Ones")).toEqual(["uno"]);
  });
});

describe("finding and ordering", () => {
  it("finds a card in every deck, opens it to be changed, and comes back to what was found", async () => {
    await add("Spanish", WORDS); await add("Latin", ["unus", "duo"]);
    await open(); await write("Find a card in every deck", "un");
    expect([...document.querySelectorAll(".found > li")].map((l) => l.textContent)).toEqual(["unusunus backLatin", "unouno backSpanish"]);
    await press(/^uno/);
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Edit card");
    await write("Back", "one"); await press("Save card");
    expect(document.querySelector("h1")?.textContent).toBe("Spanish");
    await press("All decks");
    expect((find("Find a card in every deck") as HTMLInputElement).value).toBe("un"); expect(text()).toContain("uno");
    await write("Find a card in every deck", "zzz"); expect(text()).toContain("No card has those words");
    await press("Clear search"); expect(document.querySelectorAll(".decks > li")).toHaveLength(2);
  });
  it("orders the cards of a deck, and keeps the order for the next time", async () => {
    await add("Spanish", WORDS);
    await open(); await press(/^Spanish/); await choose("Order of the cards", "az");
    expect(listed()).toEqual([...WORDS].sort());
    await act(async () => { render(null, root); }); await open(); await press(/^Spanish/);
    expect(listed()[0]).toBe("cinco");
  });
  it("puts the ones forgotten most often first, then the ones that were hard", () => {
    const card = (id: string, lapses: number, ease: number) => ({ id, front: id, back: "b", plan: { ...NEW_PLAN, lapses, ease } });
    expect(ordered([card("a", 0, 2.5), card("b", 2, 2.5), card("c", 0, 1.9), card("d", 2, 1.7)], "hard").map((c) => c.id)).toEqual(["d", "b", "c", "a"]);
  });
  it("puts them A to Z by their number and without looking at capitals, and asks no language anew for every two", () => {
    const card = (front: string) => ({ id: front, front, back: "b", plan: NEW_PLAN }), asked = vi.spyOn(String.prototype, "localeCompare");
    try {
      expect(ordered(["word 10", "Word 2", "étage", "apple"].map(card), "az").map((c) => c.id)).toEqual(["apple", "étage", "Word 2", "word 10"]);
      expect(asked).not.toHaveBeenCalled();
    } finally { asked.mockRestore(); }
  });
});

describe("a list with the answer first", () => {
  it("is added the right way round", async () => {
    await add("Spanish", ["uno"]);
    await open(); await press(/^Spanish/); await press("More"); await press("Paste a list");
    await write("Your list, one card on each line", "bread - el pan\nsalt - la sal");
    await press(/^Swap front and back/);
    expect(document.querySelector(".preview tbody")?.textContent).toContain("el panbread");
    await press("Add 2 cards");
    expect(await fronts("Spanish")).toEqual(["uno", "el pan", "la sal"]);
  });
});
