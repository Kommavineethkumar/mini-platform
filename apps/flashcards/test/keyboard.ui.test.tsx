// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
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

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  boxes();
  h.host = createTestHost({ manifest, now: START }); restore = h.host.clock.install();
  Object.assign(h, { titles: [], settings: {}, params: {}, refuse: null, copied: "", sent: [], handoff: undefined, reply: { ok: true, status: "opened" } }); h.listeners.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); vi.restoreAllMocks(); });

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = () => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select")];
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string | RegExp) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
/** A key as the browser gives it: Enter and Space also press the button that has the focus. */
const key = async (k: string, init: KeyboardEventInit = {}) => {
  const at = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => { if (at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })) && at.tagName === "BUTTON" && (k === "Enter" || k === " ")) at.click(); });
  await settle();
};

describe("a deck's cards", () => {
  it("are one stop for Tab; the arrows, Home and End go from card to card on the same button", async () => {
    await add("German", ["eins", "zwei", "drei"]);
    await open({ deck: (await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks[0]?.id });
    const rows = [...document.querySelectorAll<HTMLElement>(".cards li")].map((li) => [...li.querySelectorAll<HTMLElement>("button")]);
    expect(rows.map((r) => r.map((b) => b.tabIndex))).toEqual([[0, 0], [-1, -1], [-1, -1]]);
    rows[0]?.[1]?.focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(rows[1]?.[1]);
    expect(rows.map((r) => r.map((b) => b.tabIndex))).toEqual([[-1, -1], [0, 0], [-1, -1]]);
    await key("End");
    expect(document.activeElement).toBe(rows[2]?.[1]);
    await key("Home");
    expect(document.activeElement).toBe(rows[0]?.[1]);
  });
});

it("goes from deck to deck with the arrows, with one stop for Tab", async () => {
  for (const d of ["German", "Maths", "Music"]) await add(d, ["one"]);
  await open();
  const decks = [...document.querySelectorAll<HTMLElement>("[data-deck]")];
  expect(decks.map((d) => d.tabIndex)).toEqual([0, -1, -1]);
  decks[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(decks[1]);
});

it("saves the number of new cards a day with Enter", async () => {
  await add("German", ["eins"]);
  await open();
  await press("More");
  const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.includes("New cards a day"));
  await act(async () => { item?.click(); });
  await settle();
  const box = document.querySelector<HTMLInputElement>('[role=dialog] input[type="number"]');
  await act(async () => { if (box) { box.focus(); box.value = "7"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  await key("Enter");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(h.settings.newPerDay).toBe(7);
});
