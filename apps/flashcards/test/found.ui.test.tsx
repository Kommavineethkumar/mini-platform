// @vitest-environment happy-dom
// A deck from its row, more of its new cards from the first screen, the words that were looked for, paused cards, and a card taken back.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { Found, foundParts } from "../src/found";
import worker from "../src/worker";

const VIEW = { actor: { kind: "app" as const, appId: "dev.mini.flashcards" } };
const h = vi.hoisted(() => ({ host: null as unknown as TestHost, settings: {} as Record<string, unknown>, kept: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => JSON.parse(JSON.stringify(await h.host.run(worker, action, input, VIEW)));
  return { mini: {
    call, typed: () => ({ call }), on: () => () => {}, get settings() { return h.settings; }, onViewParams: (fn: (p: unknown) => void) => { fn({}); return () => {}; },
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
const read = async (deck: string) => (await h.host.run<{ cards: { id: string; front: string; paused?: boolean }[] }>(worker, "flashcards.deck.get.v1", { deck })).cards;
const names = async () => (await h.host.run<{ decks: { name: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks.map((d) => d.name);
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select")];
const has = (name: string | RegExp) => controls().some((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
const find = (name: string | RegExp): HTMLElement => {
  const hit = controls().find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
};
const press = async (name: string | RegExp) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
/** A row of the open menu. */
const inMenu = async (name: string) => { const e = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => nameOf(m) === name); if (!e) throw new Error(`No ${name} in the menu.`); await act(async () => { e.click(); }); await settle(); };
const write = async (name: string, value: string) => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(60); };
const text = () => document.body.textContent ?? "";
const listed = (list: string) => [...document.querySelectorAll(`.${list} > li .mini-lr-title`)].map((t) => t.textContent);
const marked = () => [...document.querySelectorAll("mark")].map((m) => m.textContent);

beforeEach(() => { h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = h.host.clock.install(); h.settings = {}; h.kept.clear(); });
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

describe("a deck's row", () => {
  beforeEach(async () => { await add("Birds", ["wren", "robin"]); await add("Trees", ["oak"]); await open(); });

  it("has a menu that adds to that deck, renames it and deletes it with Undo", async () => {
    await press("More for Trees"); await inMenu("Add cards");
    expect((find("Deck") as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("Trees");
    await press("Go back");
    await press("More for Trees"); await press("Rename deck"); await write("Name", "Old trees"); await press("Rename deck");
    expect(listed("decks")).toEqual(["Birds", "Old trees"]); expect(text()).toContain("Renamed to Old trees.");
    await press("More for Birds"); await press("Delete deck");
    expect(await names()).toEqual(["Old trees"]); expect(text()).toContain("Deleted Birds and its 2 cards.");
    await press("Undo");
    expect(await names()).toEqual(["Birds", "Old trees"]); expect(await read("Birds")).toHaveLength(2);
  });
  it("opens it with a right click anywhere on the row, and goes through its cards", async () => {
    const row = document.querySelector(".decks > li"), e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 });
    await act(async () => { row?.querySelector(".mini-lr-title")?.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true); expect(has("Rename deck")).toBe(true);
    await press("Go through all cards");
    expect(text()).toContain("1 of 2");
  });
});

describe("done for today", () => {
  it("offers more new cards of the deck that has some, from the first screen", async () => {
    h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime(), settings: { newPerDay: 0 } });
    h.settings = { newPerDay: 0 };
    await add("Birds", ["wren", "robin", "crow"]);
    await open();
    expect(text()).toContain("Nothing to review now"); expect(text()).toContain("3 new cards left to begin in Birds.");
    await press("Learn 3 more now");
    expect(text()).toContain("wren"); expect(has("Show answer")).toBe(true);
  });
});

describe("the words that were looked for", () => {
  const show = (words: string, query: string) => { const at = document.createElement("div"); render(<Found query={query}>{words}</Found>, at); return at; };
  it("are found without accents and capitals, and marked as they are written", () => {
    expect(foundParts("Der Käse, das Käsebrot", "kase")).toEqual(["Der ", "Käse", ", das ", "Käse", "brot"]);
    expect(foundParts("Der Ka\u0308se", "kase")).toEqual(["Der ", "Ka\u0308se", ""]);
    expect(foundParts("oneone two", "one two")).toEqual(["", "oneone", " ", "two", ""]);
    expect(foundParts("ﬁsh", "f")).toEqual(["", "ﬁ", "sh"]);
    expect(foundParts("nothing here", "zzz")).toEqual(["nothing here"]);
    expect(foundParts("nothing asked", " ")).toEqual(["nothing asked"]);
    // The start of the next word marks nothing yet; alone it is what is looked for.
    expect(foundParts("a list of steps", "list s")).toEqual(["a ", "list", " of steps"]);
    expect(foundParts("abc", "b")).toEqual(["a", "b", "c"]);
  });
  it("are in sight in a long text, which begins shortly before them", () => {
    const at = show("It splits the list into the smaller and the larger items, then sorts each part.", "larger");
    expect(at.textContent).toBe("…and the larger items, then sorts each part.");
    expect(at.querySelector("mark")?.textContent).toBe("larger");
    expect(show("A short one with larger", "larger").textContent).toBe("A short one with larger");
  });
  it("are marked in a deck and in every deck", async () => {
    await add("Birds", ["wren", "robin", "crow", "gull", "owl", "duck", "swan", "tern"]);
    await add("Trees", ["oak", "wrench tree"]);
    await open(); await write("Find a card in every deck", "wren");
    expect(marked()).toEqual(["wren", "wren", "wren", "wren"]);
    await write("Find a card in every deck", ""); await press(/^Birds/); await write("Search this deck", "ow");
    expect(listed("cards")).toEqual(["crow", "owl"]); expect(marked()).toEqual(["ow", "ow", "ow", "ow"]);
  });
});

describe("paused cards", () => {
  it("are listed from the deck's menu, until none is left or all are asked for", async () => {
    await add("Birds", ["wren", "robin", "crow"]);
    const [wren, robin] = await read("Birds"), deck = (await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks[0]?.id;
    for (const c of [wren, robin]) await h.host.run(worker, "flashcards.cards.update.v1", { deck, card: c?.id, paused: true });
    await open(); await press(/^Birds/); await press("More"); await press("Show 2 paused cards");
    expect(listed("cards")).toEqual(["wren", "robin"]); expect(text()).toContain("2 cards of 3");
    await press("Show all cards"); expect(listed("cards")).toHaveLength(3);
    await press("More"); await press("Show 2 paused cards");
    for (const name of ["wren", "robin"]) { await press(`More for ${name}`); await press("Show again"); }
    expect(listed("cards")).toHaveLength(3); expect(text()).not.toContain("not shown in reviews.Show all");
    await press("More"); expect(has(/paused card/)).toBe(false);
  });
});

describe("a card taken back out", () => {
  it("leaves what is being written alone", async () => {
    await add("Birds", ["wren"]);
    await open(); await press("Add cards"); await write("Front", "robin"); await write("Back", "red"); await press("Add card");
    await write("Front", "crow"); await press("Take robin back out");
    expect((find("Front") as HTMLTextAreaElement).value).toBe("crow"); expect((find("Back") as HTMLTextAreaElement).value).toBe("");
    expect(await read("Birds")).toHaveLength(1);
  });
});
