// @vitest-environment happy-dom
// The Progress page on the real worker: how it is opened, read by keyboard, and what can be done with the cards it names.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { dayOf } from "../src/days";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ host: null as unknown as TestHost, params: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { actor: { kind: "app", appId: "dev.mini.flashcards" } })));
  return { mini: {
    call, typed: () => ({ call }), on: () => () => {}, settings: {}, onViewParams: (fn: (p: unknown) => void) => { fn(h.params); return () => {}; },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, ui: { setTitle: () => {} },
  } };
});
import { App } from "../src/App";

const START = new Date(2026, 11, 24, 10).getTime(), DAY = 86_400_000, TODAY = dayOf(START);
const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 18)); }); };
async function open(params: Record<string, unknown> = {}) { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const run = <T,>(action: string, input: unknown) => h.host.run<T>(worker, action, input);
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const find = (name: string | RegExp) => {
  const all = [...document.querySelectorAll<HTMLElement>("button, select")], hit = all.find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!hit) throw new Error(`No control named ${name}. There are: ${all.map(nameOf).join(" | ")}`);
  return hit;
};
const press = async (name: string | RegExp) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const focused = () => nameOf(document.activeElement ?? document.body);
const plan = (lapses: number, ivl = 10) => ({ k: "review", step: 0, due: TODAY + 2, ivl, ease: 2.5, reps: 9, lapses });
const learned = (deck: string, fronts: Record<string, number>) => run("flashcards.import.v1", { deck, cards: Object.entries(fronts).map(([front, lapses]) => ({ front, back: `${front} back`, plan: plan(lapses) })) });
const study = async (word: string) => {
  await run("flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: word, back: "one" }] });
  const { cards: [item] } = await run<{ cards: { deck: string; card: { id: string; plan: { reps: number } } }[] }>("flashcards.review.list.v1", { deck: "Spanish" });
  await run("flashcards.review.answer.v1", { deck: item?.deck, card: item?.card.id, answer: "easy", reps: item?.card.plan.reps });
};

beforeEach(() => { h.host = createTestHost({ manifest, now: START }); restore = h.host.clock.install(); });
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

describe("the Progress page", () => {
  it("offers one next step while there is nothing to show", async () => {
    await run("flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "uno", back: "one" }] });
    await open(); await press("More"); await press("Progress");
    expect(focused()).toBe("Progress"); expect(text()).toContain("Nothing to show yet"); expect(document.querySelector("table")).toBeNull();
    await press("Review 1 card");
    expect(find("Show answer")).toBeTruthy();
    // Back from the review it is this page again, and Escape goes on to the decks.
    await key("Escape"); expect(focused()).toBe("Progress"); await key("Escape"); expect(focused()).toBe("Flashcards");
  });

  it("says how things stand in words, and each day by the arrow keys", async () => {
    await study("uno"); h.host.clock.advance(DAY); await study("dos");
    await open({ progress: true });
    expect(document.querySelector("h2")?.textContent).toBe("2 days in a row"); expect(text()).toContain("1 answer today. This is your longest run."); expect(text()).toContain("Kept since Dec 24.");
    const grid = document.querySelector(".heat");
    expect(grid?.getAttribute("role")).toBe("grid"); expect(grid?.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    await act(async () => { grid?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(); });
    expect(focused()).toBe("Friday, December 25: 1 answer, 1 new card");
    await key("ArrowUp"); expect(focused()).toBe("Thursday, December 24: 1 answer, 1 new card"); expect(document.querySelector(".chart-line")?.textContent).toBe("Thu, Dec 24: 1 answer, 1 new card");
    await key("ArrowLeft"); expect(focused()).toBe("Thursday, December 17: not kept yet");
    await key("End"); await key("ArrowDown"); expect(focused()).toMatch(/^Friday, December 25/);
    // Not studied yet today: the run stands.
    await act(async () => { render(null, root); }); h.host.clock.advance(DAY); await open({ progress: true });
    expect(document.querySelector("h2")?.textContent).toBe("2 days in a row"); expect(text()).toContain("Not studied yet today.");
  });

  it("switches between all decks and one, and goes back to the deck it was opened from", async () => {
    await learned("Rivers", { Loire: 0 }); await learned("Spanish", { uno: 0, dos: 0 });
    const { decks } = await run<{ decks: { id: string; name: string }[] }>("flashcards.decks.list.v1", {}), rivers = decks.find((d) => d.name === "Rivers")?.id ?? "";
    await open({ deck: rivers }); await press("More"); await press("Progress");
    const select = find("Show the progress of") as HTMLSelectElement;
    expect(select.value).toBe(rivers); expect(text()).toContain("1 card known");
    await act(async () => { select.value = ""; select.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    expect(text()).toContain("3 cards known"); expect(text()).toContain("The days you study show here from your next review on.");
    await press("Go back"); expect(document.querySelector("h1")?.textContent).toBe("Rivers");
  });

  it("lets the cards that keep being forgotten be edited, paused and practised, and changes nothing by practising", async () => {
    await learned("Spanish", { uno: 5, dos: 3, tres: 1 });
    await open({ progress: true });
    const rows = () => [...document.querySelectorAll(".forgotten li")].map((e) => e.querySelector(".words")?.textContent);
    expect(rows()).toEqual(["uno", "dos"]); expect(text()).toContain("Forgotten 5 times");
    await press("More for uno"); await press("Pause card"); expect(rows()).toEqual(["dos"]); expect(text()).toContain("1 paused card is not counted.");
    await press("Undo"); expect(rows()).toEqual(["uno", "dos"]);
    await press("More for dos"); await press("Edit card"); expect(document.querySelector("[role=dialog]")?.textContent).toContain("Edit card"); await key("Escape");
    await press("Practise these 2");
    expect(text()).toContain("1 of 2"); expect(text()).toContain("This does not change when your cards come back.");
    await press(/^Show answer/); await press(/^I knew it/); await key("Escape");
    expect(text()).toContain("Stopped at card 2 of 2."); expect(document.querySelector("h1")?.textContent).toBe("Progress");
    const { cards } = await run<{ cards: { plan: object }[] }>("flashcards.deck.get.v1", { deck: "Spanish" });
    expect(cards.map((c) => c.plan)).toEqual([plan(5), plan(3), plan(1)]);
  });
});
