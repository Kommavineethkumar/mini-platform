// @vitest-environment happy-dom
// Practising a deck: a Match board and a test, by mouse and by keyboard. The real view on the real worker, as in ui.test.tsx.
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
const WORDS: [string, string][] = [["el pan", "bread"], ["la sal", "salt"], ["la leche", "milk"], ["el queso", "cheese"], ["el huevo", "egg"], ["el arroz", "rice"], ["el pescado", "fish"], ["la manzana", "apple"], ["la cebolla", "onion"], ["la uva", "grape"], ["el agua", "water"], ["el vino", "wine"]];
const spanish = async (n = WORDS.length) => (await h.host.run<{ deck: { id: string } }>(worker, "flashcards.cards.add.v1", { deck: "Spanish", cards: WORDS.slice(0, n).map(([front, back]) => ({ front, back })) })).deck.id;
const all = async (name = "Spanish") => (await h.host.run<{ cards: { id: string; front: string; back: string }[] }>(worker, "flashcards.deck.get.v1", { deck: name })).cards;
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await settle(); };
const h1 = () => document.querySelector("h1")?.textContent;
const said = () => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(" ");
const kept = (key: string) => h.drafts.get(`undefined/${key}`);

interface OnBoard { el: HTMLElement; side: string; word: string }
const tiles = (): OnBoard[] => [...document.querySelectorAll<HTMLElement>(".tile:not([data-gone])")].map((el) => ({ el, side: el.dataset.side ?? "", word: el.querySelector(".words")?.textContent ?? "" }));
const mateOf = (t: OnBoard) => tiles().find((x) => x.side !== t.side && WORDS.some(([f, b]) => (t.side === "front" ? f === t.word && b === x.word : b === t.word && f === x.word)));
const tap = async (t: OnBoard | undefined) => { await act(async () => { t?.el.focus(); t?.el.click(); }); await settle(); };
const pairUp = async () => { for (let t = tiles()[0]; t; t = tiles()[0]) { const mate = mateOf(t); await tap(t); await tap(mate); } await wait(480); };

describe("Match", () => {
  it("is played from the deck's menu with the keyboard alone, and leaves the cards as they were", async () => {
    await spanish(); const before = await all();
    await open(); await press(/^Spanish/); await press("More"); await press("Practise");
    expect(text()).toContain("Neither changes when your cards come back.");
    await press(/^Match/);
    expect(tiles()).toHaveLength(12); expect(text()).toContain("A wrong pair adds 2 seconds."); expect(h.titles.at(-1)).toBe("Match, 6 pairs left");
    // One stop for Tab, and the arrow keys go to every tile that is left.
    const here = () => tiles().find((t) => t.el === document.activeElement) as OnBoard;
    for (let left = 6; left; left--) {
      expect(document.querySelectorAll('.tile[tabindex="0"]')).toHaveLength(1);
      await key("Home");
      const from = here(), mate = mateOf(from) as OnBoard;
      await key("Enter"); expect(from.el.getAttribute("aria-pressed")).toBe("true");
      for (let i = 0; i < 12 && here().el !== mate.el; i++) await key("ArrowRight");
      await key(" ");
      if (left > 1) { expect(said()).toContain(`${left - 1} pair${left > 2 ? "s" : ""} left.`); expect(here()).toBeTruthy(); }
    }
    await wait(480);
    expect(h1()).toMatch(/^\d+\.\d seconds?$/); expect(document.activeElement).toBe(document.querySelector("h1"));
    expect(text()).toContain("Your first time with 6 pairs of this deck. This did not change when your cards come back.");
    expect(await all()).toEqual(before);
    const id = (await h.host.run<{ latest: string }>(worker, "flashcards.decks.list.v1", {})).latest;
    expect(kept("practice:marks")).toMatchObject({ decks: { [id]: { best: { 6: expect.any(Number) } } } });
  });
  it("says a wrong pair and adds two seconds, shows what was mixed up, and tells the best time before", async () => {
    const id = await spanish();
    h.drafts.set("undefined/practice:marks", { decks: { [id]: { best: { 6: 1000 } } } });
    await open({ deck: id, practise: "match" });
    const front = tiles().find((t) => t.side === "front") as OnBoard, wrong = tiles().find((t) => t.side === "back" && t.word !== mateOf(front)?.word) as OnBoard;
    await tap(front); await tap(wrong);
    expect(said()).toContain(`No pair: ${front.word}, ${wrong.word}. 2 seconds added.`); expect(document.querySelectorAll(".tile[data-off]")).toHaveLength(2);
    expect(tiles()).toHaveLength(12);
    const first = new Set(tiles().map((t) => t.word));
    await pairUp();
    expect(Number.parseFloat(h1() ?? "")).toBeGreaterThan(2);
    expect(text()).toContain("Best time1.0 s"); expect(text()).toContain("slower than your best."); expect(text()).toContain("You mixed these up");
    expect(document.querySelectorAll(".pairs li")).toHaveLength(2);
    expect(kept("practice:marks")).toMatchObject({ decks: { [id]: { best: { 6: 1000 } } } });
    await press("Play again");
    expect(tiles().some((t) => first.has(t.word))).toBe(false); expect(document.activeElement).toBe(tiles()[0]?.el);
    await key("Escape"); expect(h1()).toBe("Spanish");
  });
  it("tells a new best time, and goes through what was mixed up without changing when it comes back", async () => {
    const id = await spanish(2), before = await all();
    h.drafts.set("undefined/practice:marks", { decks: { [id]: { best: { 2: 60_000 } } } });
    await open({ deck: id, practise: "match" });
    const [front] = tiles().filter((t) => t.side === "front"), wrong = tiles().find((t) => t.side === "back" && t.word !== mateOf(front as OnBoard)?.word);
    await tap(front); await tap(wrong); await pairUp();
    expect(text()).toContain("New best time"); expect(text()).toContain("Best before1:00.0");
    await press("Go through these 2");
    expect(text()).toContain("1 of 2"); expect(text()).toContain("This does not change when your cards come back.");
    for (let i = 0; i < 2; i++) { await press("Show answer"); await key("2"); }
    expect(await all()).toEqual(before);
  });
  it("puts a picked tile back with Escape, and leaves with the next one", async () => {
    await open({ deck: await spanish(), practise: "match" });
    await tap(tiles()[0]); expect(document.querySelector('.tile[aria-pressed="true"]')).toBeTruthy();
    await key("Escape"); expect(document.querySelector('.tile[aria-pressed="true"]')).toBeNull(); expect(tiles()).toHaveLength(12);
    await key("Escape"); expect(h1()).toBe("Spanish");
  });
  it("stops its clock while the view is hidden", async () => {
    await open({ deck: await spanish(2), practise: "match" });
    await act(async () => { for (const fn of h.listeners.get("visibility") ?? []) fn(false); });
    await wait(1300);
    await act(async () => { for (const fn of h.listeners.get("visibility") ?? []) fn(true); });
    await pairUp();
    expect(Number.parseFloat(h1() ?? "9")).toBeLessThan(1.2);
  });
  it("leaves paused cards out, also those that are paused before the next board", async () => {
    const id = await spanish(3), one = (await all())[0];
    await open({ deck: id, practise: "match" }); expect(tiles()).toHaveLength(6);
    await pairUp();
    await h.host.run(worker, "flashcards.cards.update.v1", { deck: id, card: one?.id, paused: true });
    await press("Play again"); expect(tiles().map((t) => t.word).sort()).toEqual(["la leche", "la sal", "milk", "salt"]);
    await pairUp();
    await h.host.run(worker, "flashcards.deck.delete.v1", { deck: id });
    await press("Play again"); expect(text()).toContain("That deck is no longer here.");
  });
});

const front = () => document.querySelector("#question-front .words")?.textContent ?? "";
const answerTo = (f: string) => WORDS.find(([x]) => x === f)?.[1] ?? "";
/** Answers what is on screen with the keyboard, right or wrong. */
const answer = async (right = true) => {
  const want = answerTo(front());
  if (document.querySelector(".truths")) { const is = document.querySelector(".stage .answer .words")?.textContent === want; await key(is === right ? "1" : "2"); }
  else if (document.querySelector(".choices")) { const at = [...document.querySelectorAll(".choices .words")].findIndex((w) => w.textContent === want); await key(String((right ? at : at ? 0 : 1) + 1)); }
  else { await write("Your answer", right ? want : "zebra"); await key("Enter"); return; }
  await wait(300);
};

describe("a test", () => {
  it("says nothing until the end, then each answer beside the right one, and goes through what was missed", async () => {
    const id = await spanish(), before = await all();
    await open({ deck: id, practise: "test" });
    expect(text()).toContain("It does not change when your cards come back.");
    await press("All 12"); await press("Start with 12 cards");
    const missed: string[] = [];
    for (let n = 0; n < 12; n++) {
      expect(text()).toContain(`Question ${n + 1} of 12.`); expect(text()).not.toMatch(/Right|Not this time/);
      if (n < 3) missed.push(front());
      await answer(n >= 3);
      if (n === 11 && has("See my score")) await press("See my score");
    }
    expect(h1()).toBe("You had 9 of 12"); expect(document.activeElement).toBe(document.querySelector("h1"));
    const rows = [...document.querySelectorAll('[aria-label="Cards to look at again"] > li')];
    expect(rows.map((r) => r.querySelector(".mark-front")?.textContent)).toEqual(missed);
    for (const [i, r] of rows.entries()) expect(r.textContent).toContain(answerTo(missed[i] ?? ""));
    await press("Go through the 3 missed cards");
    expect(text()).toContain("1 of 3"); expect(missed).toContain(document.querySelector("#card-front .words")?.textContent);
    expect(await all()).toEqual(before);
    await key("Escape"); await press("More"); await press("Practise");
    expect(text()).toContain("Last 9 of 12");
  });
  it("lets an answer be changed, and asks before questions without one are counted", async () => {
    await open({ deck: await spanish(4), practise: "test" });
    await press(/^Choose the answer/); await press(/^Type the answer/); // only true or false is left
    await press("Start with 4 cards");
    await answer(false); await answer(); await key("ArrowRight");
    expect(find("See my score")).toBeTruthy();
    await answer(); await press("See my score");
    expect(text()).toContain("1 question has no answer yet");
    await press("Answer it"); expect(text()).toContain("Question 3 of 4.");
    await press("Back"); await press("Back"); expect(document.querySelector("[data-own]")).toBeTruthy();
    await answer(); expect(text()).toContain("Question 2 of 4.");
    await key("ArrowRight"); await key("ArrowRight"); await press("See my score");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => nameOf(b) === "See my score")?.click(); }); await settle();
    expect(h1()).toBe("You had 3 of 4"); expect(text()).toContain("You gave no answer.");
  });
  it("marks what was off in a typed answer, and takes the person's word that it was right", async () => {
    await open({ deck: await spanish(1), practise: "test" });
    expect(text()).toContain("Needs two cards with different, short answers.");
    await press("Start with 1 card");
    expect(focused()).toBe("Your answer");
    await write("Your answer", "loaf"); await key("Enter");
    expect(h1()).toBe("You had 0 of 1"); expect(document.querySelector(".typed s")?.textContent).toBe("loaf"); expect(document.querySelector(".mark-answer")?.textContent).toBe("Answer: bread");
    await press("Count as right: el pan");
    expect(h1()).toBe("You had 1 of 1"); expect(text()).toContain("Every answer was right."); expect(has(/missed card/)).toBe(false);
    await press("Count as right: el pan"); expect(h1()).toBe("You had 0 of 1");
  });
  it("is kept when it is left halfway, also when the app opens again", async () => {
    const id = await spanish();
    await open({ deck: id, practise: "test" }); await press("Start with 10 cards");
    await answer(); await answer(false);
    const at = front();
    await key("Escape");
    expect(h1()).toBe("Spanish"); expect(text()).toContain("Your test is kept, with 2 of 10 answered.");
    await press("Go on"); expect([front(), text().includes("Question 3 of 10.")]).toEqual([at, true]);
    await act(async () => { render(null, root); });
    await open({ deck: id, practise: true });
    expect(text()).toContain("Go on with your test: 2 of 10 answered.");
    await press(/^Test/); await press("Go on"); expect(front()).toBe(at);
    for (let n = 2; n < 10; n++) await answer();
    if (has("See my score")) await press("See my score");
    expect(h1()).toBe("You had 9 of 10"); expect(kept(`practice:test:${id}`)).toBeUndefined();
  });
  it("is not kept when nothing was answered", async () => {
    const id = await spanish();
    await open({ deck: id, practise: "test" }); await press("Start with 10 cards"); await key("Escape");
    expect(text()).not.toContain("Your test is kept"); expect(kept(`practice:test:${id}`)).toBeUndefined();
  });
  it("goes on with the words it began with when a card is changed, and leaves out one that is gone", async () => {
    const id = await spanish(2);
    await open({ deck: id, practise: "test" }); await press(/^True or false/); await press("Start with 2 cards");
    const [first, second] = await all();
    await h.host.run(worker, "flashcards.cards.update.v1", { deck: id, card: first?.id, front: "EL PAN", back: "loaf" });
    await h.host.run(worker, "flashcards.cards.delete.v1", { deck: id, cards: [second?.id] });
    await emit("storage.changed", { key: `deck:${id}` });
    await answer(front() !== "la sal"); await answer(front() !== "la sal");
    expect(h1()).toBe("You had 1 of 2");
    await press("Go through the missed card"); expect(text()).toContain("That card is no longer in this deck, or it is paused.");
  });
});

describe("the way in", () => {
  it("says why a deck of one card has no Match, and still has a test", async () => {
    await spanish(1); await open({ practise: true });
    expect(text()).toContain("Match needs two cards or more."); expect((find(/^Match/) as HTMLButtonElement).disabled).toBe(true);
    await press(/^Test/); expect(has("Start with 1 card")).toBe(true);
  });
  it("is not there when every card is paused, and the screens say so when they are asked for", async () => {
    const id = await spanish(1);
    await h.host.run(worker, "flashcards.cards.update.v1", { deck: id, card: (await all())[0]?.id, paused: true });
    await open({ deck: id, practise: true }); expect(document.querySelector('[role="dialog"]')).toBeNull();
    await press("More"); expect(has("Practise")).toBe(false); await key("Escape");
    await emit("params", { deck: id, practise: "test" }); expect(text()).toContain("This deck has no cards to ask.");
    await emit("params", { deck: id, practise: "match" }); expect(text()).toContain("Match needs two cards or more.");
  });
  it("takes the deck used last from the command bar, and the list of decks when there is none", async () => {
    await open({ practise: true }); expect(h1()).toBe("Make your first deck");
    await spanish(); await emit("storage.changed", { key: "deck:x" }); await emit("params", { practise: true });
    expect(text()).toContain("Pair fronts with backs against the clock.");
    expect(manifest.launcher.commands.find((c) => c.id === "practise")).toMatchObject({ view: "main", input: { practise: true } });
  });
});
