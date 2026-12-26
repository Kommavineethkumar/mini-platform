// @vitest-environment happy-dom
// What a screen reader is told in the view: which side of a card is up, what the answer is, when the card comes back, and one short
// line for what happens without the focus moving. The real view on the real worker, as in ui.test.tsx.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const VIEW = { actor: { kind: "app" as const, appId: "dev.mini.flashcards" } };
const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, titles: [] as string[], settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>,
  listeners: new Map<string, Set<(e: unknown) => void>>(), refuse: null as string | null, copied: "",
  sent: [] as unknown[], handoff: undefined as unknown, reply: { ok: true, status: "opened" } as unknown,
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
const add = (deck: string, words: string[], extra = {}) => h.host.run(worker, "flashcards.cards.add.v1", { deck, cards: words.map((w) => ({ front: w, back: `${w} back` })), ...extra });

beforeEach(() => {
  h.host = createTestHost({ manifest, now: START }); restore = h.host.clock.install();
  Object.assign(h, { titles: [], settings: {}, params: {}, refuse: null, copied: "", sent: [], handoff: undefined, reply: { ok: true, status: "opened" } }); h.listeners.clear();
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
const press = async (name: string | RegExp) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string) => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** What is read out: nothing that is hidden from a screen reader. */
const heard = (e: Element | null | undefined): string => {
  if (!e) return "";
  const c = e.cloneNode(true) as HTMLElement;
  for (const x of c.querySelectorAll("[aria-hidden=true]")) x.remove();
  return (c.getAttribute("aria-label") ?? c.textContent ?? "").replace(/\s+/g, " ").trim();
};
const described = (e: Element | null) => (e?.getAttribute("aria-describedby") ?? "").split(" ").map((id) => heard(document.getElementById(id))).join(" ");
const said = () => [...document.querySelectorAll('[role="status"]')].map(heard).filter(Boolean);

it("a card says which side is up: the question with Show answer, and the answer when it is turned", async () => {
  await add("Italian", ["the bread", "the milk"]);
  await open({ review: true, deck: undefined });
  expect(document.querySelectorAll("h1")).toHaveLength(1);
  expect(heard(document.activeElement)).toBe("Show answer");
  expect(described(document.activeElement)).toBe("Card 1 of 2. Front: the bread");
  await press("Show answer");
  expect(heard(document.activeElement)).toBe("Back: the bread back");
  expect(document.activeElement?.getAttribute("role")).toBe("group");
  expect([...document.querySelectorAll(".answers button")].map(heard)).toEqual(["Again, comes back in 1 minute", "Hard, comes back in 6 minutes", "Good, comes back in 10 minutes", "Easy, comes back in 3 days"]);
  await press(/^Easy/);
  expect(described(document.activeElement)).toBe("Card 2 of 2. Front: the milk");
});

it("the decks, the cards and the cards just added are lists; a deck's facts have a comma for the dot", async () => {
  await add("Italian", ["the bread", "the milk"]);
  await h.host.run(worker, "flashcards.cards.update.v1", { deck: "Italian", card: (await h.host.run<{ cards: { id: string }[] }>(worker, "flashcards.deck.get.v1", { deck: "Italian" })).cards[0]?.id, paused: true });
  await open();
  expect(document.querySelector('[aria-label="Decks"]')?.getAttribute("role")).toBe("list");
  expect(heard(document.querySelector("[data-deck]"))).toBe("Italian2 cards, 1 paused");
  await press(/^Italian/);
  expect(document.querySelector('[aria-label="Cards in Italian"]')?.getAttribute("role")).toBe("list");
  await press("Add cards");
  expect(said()).toEqual([]);
  await write("Front", "the egg");
  await write("Back", "l'uovo");
  await press("Add card");
  expect(said()).toEqual(["Added: the egg"]);
  expect(document.querySelector("ul.pairs")?.getAttribute("role")).toBe("list");
});

it("a card saved is said, what is missing belongs to its field, and a search says how many it found", async () => {
  await add("Italian", ["the bread", "the milk", "c", "d", "e", "f", "g", "h"]);
  await open({ deck: (await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks[0]?.id });
  await press(/^the bread/);
  await write("Front", "");
  await press("Save card");
  expect(find("Front").getAttribute("aria-invalid")).toBe("true");
  expect(described(find("Front"))).toBe("Write the front of the card.");
  expect(find("Back").getAttribute("aria-invalid")).toBeNull();
  await write("Front", "bread");
  await press("Save card");
  expect(said()).toEqual(["Saved: bread"]);
  await write("Search this deck", "bread");
  expect(said()).toEqual(["1 card found"]);
});

it("a front that the deck has is said while it is typed, also after something else was said", async () => {
  await add("Italian", ["the bread"]);
  await open();
  await press(/^Italian/);
  await press("Add cards");
  await write("Front", "the bread");
  await write("Back", "the bread back");
  await press("Add card");
  expect(said()).toEqual(["Italian already has this card, so it was not added again."]);
  await write("Front", "the bread");
  await act(async () => { await new Promise((r) => setTimeout(r, 320)); });
  expect(said()).toHaveLength(1);
  expect(said()[0]).toContain("the bread back");
});
