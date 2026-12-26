// @vitest-environment happy-dom
// Answers that are typed or picked before the card shows its own, on the real view and the real worker.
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
const deck = async (name: string) => (await h.host.run<{ cards: { front: string; back: string; paused?: boolean; plan: { reps: number } }[] }>(worker, "flashcards.deck.get.v1", { deck: name })).cards;

const CAPITALS = [["Japan", "Tokyo"], ["Peru", "Lima"], ["Norway", "Oslo"], ["Kenya", "Nairobi"], ["Iceland", "Reykjavík"]] as const;
const add = (deck: string, pairs: readonly (readonly [string, string])[]) => h.host.run<{ deck: { id: string } }>(worker, "flashcards.cards.add.v1", { deck, cards: pairs.map(([front, back]) => ({ front, back })) });
const how = (deck: string, way: string) => h.host.run<{ undo: { action: string; input: unknown } | null }>(worker, "flashcards.deck.how.v1", { deck, how: way });
const lit = () => [...document.querySelectorAll<HTMLElement>("[data-suggested]")].map((b) => b.dataset.answer ?? nameOf(b));
const front = () => document.querySelector("#card-front .words")?.textContent;
const type = async (words: string) => { await write("Your answer", words); await key("Enter"); };

describe("an answer that is typed", () => {
  it("is chosen on the deck's page, kept with the deck, and taken back by its undo", async () => {
    const { deck: d } = await add("Capitals", CAPITALS);
    await open({ deck: d.id });
    expect(find("Turn over").getAttribute("aria-checked")).toBe("true");
    await press("Type");
    expect(find("Type").getAttribute("aria-checked")).toBe("true");
    const { undo } = await how("Capitals", "pick");
    await h.host.run(worker, undo?.action ?? "", undo?.input);
    expect((await h.host.run<{ deck: { how?: string } }>(worker, "flashcards.deck.get.v1", { deck: d.id })).deck.how).toBe("type");
    await expect(h.host.run(worker, undo?.action ?? "", undo?.input)).rejects.toThrow("changed since");
    await expect(how("Capitals", "guess")).rejects.toThrow("flip, type, pick");
    await how("Capitals", "flip");
    expect((await h.host.run<{ deck: object }>(worker, "flashcards.deck.get.v1", { deck: d.id })).deck).not.toHaveProperty("how");
  });
  it("shows what matched, lights the answer it comes to, and Enter gives that one", async () => {
    const { deck: d } = await add("Capitals", CAPITALS); await how("Capitals", "type");
    await open({ review: true, deck: d.id });
    expect(document.activeElement?.tagName).toBe("TEXTAREA"); expect(document.activeElement?.getAttribute("spellcheck")).toBe("false");
    expect(has("Show answer")).toBe(true);
    await type("tokio");
    expect(text()).toContain("Right, with a small slip"); expect(lit()).toEqual(["good"]); expect(document.activeElement?.getAttribute("aria-label")).toBe("Right, with a small slip. Back: Tokyo");
    await new Promise((r) => setTimeout(r, 360));
    await key("Enter");
    expect(front()).toBe("Peru");
    await type("Oslo");
    expect(text()).toContain("That is the answer to “Norway”"); expect(lit()).toEqual(["again"]);
    // The person knows best: any of the four still counts.
    await key("3");
    expect((await deck("Capitals")).filter((c) => c.plan.reps).map((c) => c.front)).toEqual(["Japan", "Peru"]);
    await press("Undo the last answer");
    expect(front()).toBe("Peru"); expect(text()).toContain("Not this time"); expect(document.querySelector(".typed-text s")?.textContent).toBe("Oslo");
  });
  it("counts for less after a hint, and as not known when nothing was typed", async () => {
    const { deck: d } = await add("Capitals", CAPITALS); await how("Capitals", "type");
    await open({ review: true, deck: d.id });
    await press("Hint");
    expect(text()).toContain("T····"); expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await type("Tokyo"); expect(lit()).toEqual(["hard"]);
    await key("2");
    await key("Enter"); expect(text()).toContain("Lima"); expect(lit()).toEqual(["again"]);
  });
});

describe("an answer that is picked", () => {
  it("is one of four, by key or by press, and the end says how many were right", async () => {
    const { deck: d } = await add("Capitals", CAPITALS.slice(0, 4)); await how("Capitals", "pick");
    await open({ review: true, deck: d.id });
    for (let i = 0; i < 4; i++) {
      const options = [...document.querySelectorAll<HTMLElement>(".choices button")], want = CAPITALS.find(([f]) => f === front())?.[1] ?? "";
      expect(options).toHaveLength(4);
      const right = options.findIndex((o) => o.textContent?.includes(want)), n = i ? right : (right + 1) % 4;
      await key(String(n + 1));
      expect(document.querySelector("[data-right]")?.textContent).toContain(want); expect(lit()).toEqual([i ? "good" : "again"]);
      // The same key again at once is a double press, not an answer.
      await key("4"); expect(document.querySelector("[data-right]")).not.toBeNull();
      await press(/^Easy/);
    }
    expect(text()).toContain("You had 3 of 4 right.");
  });
  it("is typed instead when the deck has too few answers, and the card says why", async () => {
    const { deck: d } = await add("Small", [["a", "one"], ["b", "two"]]); await how("Small", "pick");
    await open({ review: true, deck: d.id });
    expect(text()).toContain("Nothing to choose from for this card, so type the answer."); expect(has("Your answer")).toBe(true);
  });
  it("can begin in the middle of a review, also while going through all cards", async () => {
    const { deck: d } = await add("Capitals", CAPITALS);
    await open({ deck: d.id });
    await press("More"); await press("Go through all cards");
    await press("More"); await press("Answer another way"); await press(/^Choose the answer/);
    expect(document.querySelectorAll(".choices button")).toHaveLength(4);
    await press("Show answer"); expect(lit()).toEqual(["Show again1, suggested"]);
    expect((await h.host.run<{ deck: { how?: string } }>(worker, "flashcards.deck.get.v1", { deck: d.id })).deck.how).toBe("pick");
  });
});
