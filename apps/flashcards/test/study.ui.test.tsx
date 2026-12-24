// @vitest-environment happy-dom
// Cards from a note: checking them, the way back to their words, and a time to review. The real view on the real worker, with Notes,
// Schedule and Focus played by a few lines each.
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
  asked: [] as [string, unknown][], others: {} as Record<string, (i: unknown) => unknown>, opened: [] as unknown[],
  sent: [] as unknown[], handoff: undefined as unknown, reply: { ok: true, status: "opened" } as unknown,
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (!action.startsWith("flashcards.")) { h.asked.push([action, input]); const out = h.others[action]; if (!out) throw new Error("No such app."); return out(input); }
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { ...VIEW, settings: h.settings })));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    call, typed: () => ({ call }), on, get settings() { return h.settings; },
    onViewParams: (fn: (p: unknown, handoff?: unknown) => void) => { fn(h.params, h.handoff); return on("params", fn); },
    intents: { send: async (o: unknown) => { h.sent.push(o); return h.reply; } },
    updateSettings: async (patch: object) => { h.settings = { ...h.settings, ...patch }; return h.settings; },
    cap: async () => Object.keys(h.others).map((id) => ({ id })),
    ui: { setTitle: (_name: string, state: string) => h.titles.push(state), openView: (o: unknown) => h.opened.push(o) },
  } };
});
import { App } from "../src/App";

const START = new Date(2026, 11, 24, 10).getTime();
const root = document.createElement("div");
document.body.append(root);
let restore: () => void, note = "";
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 18)); }); };
async function open(params: Record<string, unknown> = {}) { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const emit = async (name: string, e: unknown) => { for (const fn of h.listeners.get(name) ?? []) fn(e); await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); await settle(); };
const PROTEIN = { front: "What builds proteins?", back: "Ribosomes", quote: "Ribosomes build proteins." }, CHROM = { front: "How many chromosomes has a cell?", back: "46", quote: "A cell has 46 chromosomes." };
const suggest = (cards: object[]) => h.host.run<{ id: string }>(worker, "flashcards.cards.suggest.v1", { source: { kind: "note", id: "n1" }, cards }, { actor: { kind: "agent" } } as never);
const cards = async (deck: string) => (await h.host.run<{ cards: { id: string; front: string; back: string }[] }>(worker, "flashcards.deck.get.v1", { deck })).cards;
const ticks = () => [...document.querySelectorAll<HTMLInputElement>(".suggested input[type=checkbox]")].map((b) => b.checked);

beforeEach(() => {
  note = "Ribosomes build proteins. A cell has 46 chromosomes.";
  h.host = createTestHost({ manifest, now: START, actions: { "notes.get.v1": () => ({ note: { id: "n1", title: "Cells", text: note } }) } }); restore = h.host.clock.install();
  Object.assign(h, { asked: [], others: {}, opened: [], titles: [], settings: {}, params: {}, refuse: null, copied: "", sent: [], handoff: undefined, reply: { ok: true, status: "opened" } }); h.listeners.clear();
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
const text = () => document.body.textContent ?? "";

describe("cards that wait to be checked", () => {
  it("are said on the first screen, shown with their words, and are cards once kept, with a way back", async () => {
    await open();
    expect(has("Check cards")).toBe(false);
    await suggest([PROTEIN, CHROM]);
    await emit("storage.changed", { key: "suggest:x" });
    expect(text()).toContain("2 new cards from “Cells” to check.");
    await press("Check cards");
    expect(text()).toContain("From the note “Cells”. Tick the ones to keep.");
    expect([...document.querySelectorAll("blockquote .words")].map((q) => q.textContent)).toEqual([PROTEIN.quote, CHROM.quote]);
    await press("See it in the note: What builds proteins?");
    expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n1" } }]);
    // Mini opens another app's view only for an app that says it does.
    expect(manifest.capabilities.map((c) => c.id)).toContain("shell.views");
    await press("Edit What builds proteins?");
    await write("Back", "The ribosomes");
    await press("Save card");
    await press(/^Keep: How many chromosomes/);
    await press("Keep 1 card");
    expect(text()).toContain("Added 1 card to Cells.");
    expect((await cards("Cells")).map((c) => c.back)).toEqual(["The ribosomes"]);
    await press("Undo");
    expect(ticks()).toEqual([true, true]);
    await press(/^All decks/);
    expect(text()).toContain("2 new cards from “Cells” to check.");
    expect(text()).toContain("Make your first deck");
  });
  it("leave a card alone that has a number the note does not have, or that is in the person's own words, until it is ticked", async () => {
    await h.host.run(worker, "flashcards.cards.add.v1", { deck: "Cells", front: PROTEIN.front, back: "Mine" });
    const { id } = await suggest([PROTEIN, { ...CHROM, back: "48" }]);
    await open({ check: id });
    expect(ticks()).toEqual([false, false]);
    expect(text()).toContain("“48” is not in the note."); expect(text()).toContain("Now: Mine"); expect(text()).toContain("You wrote or changed this card yourself.");
    expect((find(/^Keep 0 cards/) as HTMLButtonElement).disabled).toBe(true);
    await press("Discard all");
    expect(text()).toContain("None of these cards was added.");
    expect((await cards("Cells")).map((c) => c.back)).toEqual(["Mine"]);
  });
  it("change and go when the note changed, and the deck says that it did", async () => {
    const { id } = await suggest([PROTEIN, CHROM]);
    await h.host.run(worker, "flashcards.suggested.keep.v1", { id, items: [{ n: 1 }, { n: 2 }] }, VIEW);
    note = "A cell has 47 chromosomes.";
    const deck = (await h.host.run<{ decks: { id: string }[] }>(worker, "flashcards.decks.list.v1", {})).decks[0]?.id;
    await open({ deck });
    expect(text()).toContain("“Cells” changed. 2 cards may be out of date.");
    await press("Ask the Agent to update");
    expect(h.sent).toMatchObject([{ intent: "ask.agent", data: { prompt: expect.stringContaining("“Cells” changed") } }]);
    await suggest([{ ...CHROM, back: "47", quote: "A cell has 47 chromosomes." }]);
    await emit("storage.changed", { key: "suggest:x" });
    expect(text()).toContain("1 changed card and 1 no longer in it from “Cells” to check.");
    expect(has("Ask the Agent to update")).toBe(false);
    await press("Check cards");
    expect(ticks()).toEqual([true, false]);
    await press(/^Take out: What builds/);
    await press("Keep 1 card, take out 1");
    expect((await cards("Cells")).map((c) => c.back)).toEqual(["47"]);
    expect(text()).not.toContain("may be out of date");
  });
});

describe("the way back from a card", () => {
  it("is under its answer in a review, and in its menu", async () => {
    const { id } = await suggest([PROTEIN]);
    await h.host.run(worker, "flashcards.suggested.keep.v1", { id, items: [{ n: 1 }] }, VIEW);
    await open({ task: "review" });
    expect(has("See it in the note")).toBe(false);
    await press("Show answer");
    await press("See it in the note");
    expect(h.opened).toHaveLength(1);
  });
});

describe("a time to review", () => {
  const near = () => { h.others = {
    "schedule.time.open.v1": () => ({ times: [{ start: "2026-12-25T09:00", end: "2026-12-25T09:05" }, { start: "2026-12-25T14:00", end: "2026-12-25T14:05" }], now: "2026-12-24T10:00" }),
    "schedule.event.create.v1": () => ({ created: true, id: "e1", version: 3 }), "schedule.event.undo.v1": () => ({ undone: true }), "schedule.about.list.v1": () => ({ events: [] }), "focus.session.start.v1": () => ({}),
  }; };
  it("is offered once cards are kept, goes on the Schedule, and can be taken back", async () => {
    near();
    const { id } = await suggest([PROTEIN, CHROM]);
    await open({ check: id });
    await press("Keep 2 cards");
    expect(text()).toContain("Do you want a time to review these cards?");
    await press("Set a time");
    expect(text()).toContain("Tomorrow 9:00 – 9:05 AM");
    await press("Add to Schedule");
    const [, made] = h.asked.find(([a]) => a === "schedule.event.create.v1") ?? [];
    expect(made).toMatchObject({ title: "Review flashcards: Cells", date: "2026-12-25", time: "09:00", minutes: 5, about: { app: "dev.mini.flashcards" } });
    expect(text()).toContain("Review set for tomorrow 9:00 – 9:05 AM.");
    await press("Undo");
    expect(h.asked.at(-2)?.[0] === "schedule.event.undo.v1" || h.asked.at(-1)?.[0] === "schedule.event.undo.v1").toBe(true);
  });
  it("can be now, with a focus block, and starts without one when another runs", async () => {
    near(); h.others["focus.session.start.v1"] = () => { throw Object.assign(new Error("A block is already active."), { code: "conflict" }); };
    await h.host.run(worker, "flashcards.cards.add.v1", { deck: "Cells", front: "a", back: "b" });
    await open();
    await press("More"); await press(/^Set a time to review/);
    await press(/^Now, with a focus timer/);
    await press("Start now");
    expect(h.asked.at(-1)).toEqual(["focus.session.start.v1", { title: "Review flashcards", minutes: 10, back: { view: "main", params: { review: true } } }]);
    expect(text()).toContain("A focus block is running already"); expect(has("Show answer")).toBe(true);
  });
  it("is not offered where there is no Schedule", async () => {
    await h.host.run(worker, "flashcards.cards.add.v1", { deck: "Cells", front: "a", back: "b" });
    await open(); await press("More");
    expect(text()).toContain("Make cards from a note"); expect(text()).not.toContain("Set a time to review");
  });
});
