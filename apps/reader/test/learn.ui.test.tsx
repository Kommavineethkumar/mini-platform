// @vitest-environment happy-dom
// Learn a PDF's words (Labs) in the whole App, with Flashcards' own worker behind it: off, nothing is asked or drawn; on, the
// words the person ticks go to one deck and nothing else does, and the lines under them get shorter as Flashcards says they are
// known. Opening files and drawing pages are stand-ins (as in labs-ui).
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import flashManifest from "../../flashcards/manifest.json";
import flashcards from "../../flashcards/src/worker";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import type { DrawnPage } from "../src/view/PageView";
import { learnKey } from "../src/learn/steps";
import { modelOf, must } from "./labs-kit";

const ALL = ["flashcards.cards.add.v1", "flashcards.deck.get.v1", "flashcards.decks.list.v1"];
const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  settings: {} as Record<string, unknown>,
  hears: { settings: new Set<(v: unknown) => void>(), context: new Set<(v: unknown) => void>(), visibility: new Set<(v: unknown) => void>() } as Record<string, Set<(v: unknown) => void>>,
  toasts: [] as string[],
  opened: [] as unknown[],
  workspace: "w1",
  /** The Reader's own storage, by workspace. */
  kv: new Map<string, unknown>(),
  here: [] as string[],
  asked: 0,
  calls: [] as { id: string; input: unknown }[],
  /** Before an action runs: throws, waits, or gives another answer. */
  before: null as ((id: string, opts?: { onPending?(): void }) => unknown) | null,
  run: (async () => null) as (id: string, input: unknown) => Promise<unknown>,
}));

vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return { workspace: h.workspace }; },
    get settings() { return h.settings; },
    kv: {
      get: async (key: string, ws?: string) => { if (ws && ws !== h.workspace) throw new Error("another workspace"); return structuredClone(h.kv.get(`${h.workspace} ${key}`)) ?? null; },
      set: async (key: string, value: unknown, ws?: string) => { if (ws && ws !== h.workspace) throw new Error("another workspace"); h.kv.set(`${h.workspace} ${key}`, structuredClone(value)); },
    },
    on: (name: string, cb: (v: unknown) => void) => { h.hears[name]?.add(cb); return () => { h.hears[name]?.delete(cb); }; },
    handle: () => () => {},
    cap: async () => { h.asked++; return { actions: h.here.map((id) => ({ id })) }; },
    call: async (id: string, input: unknown, opts?: { onPending?(): void }) => {
      h.calls.push({ id, input: structuredClone(input) });
      const other = await h.before?.(id, opts);
      return other === undefined ? h.run(id, input) : other;
    },
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, openView: (t: unknown) => { h.opened.push(t); } },
    intents: { initial: () => null, send: async () => ({ ok: true }) },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  class ReadingSession extends m.ReaderSession { constructor() { super(); h.sessions.push(this); } }
  return { ...m, ReaderSession: ReadingSession };
});
vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: async () => ({ documents: [] }), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
/** One drawn page, page 2 of the PDF below: its words in spans, a line in two of them. */
const PAGE2 = { strs: ["The Service", "Fees are due monthly.", "Each SLA is reviewed."], eol: [true, true, true] };
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, overDrawn }: Pick<PageScrollerProps, "handle" | "overDrawn">) => {
    useLayoutEffect(() => { handle({ scrollToPage() {}, showMark() {}, where: () => ({ page: must(h.sessions[0]).state.page, y: 0 }) }); return () => handle(null); }, []);
    const page = drawnPage();
    return <div class="pages">{overDrawn?.(page)}</div>;
  },
}));
let drawn: DrawnPage | null = null;
function drawnPage(): DrawnPage {
  if (drawn) return drawn;
  const el = document.createElement("div"), divs = PAGE2.strs.map((s) => { const d = document.createElement("span"); d.textContent = s; el.append(d); return d; });
  document.body.append(el);
  el.getBoundingClientRect = () => box(0, 0, 600, 800);
  drawn = { page: 2, height: 800, el: () => el, text: { items: PAGE2, divs }, textless: false };
  return drawn;
}
const box = (x: number, y: number, w: number, hgt = 10): DOMRect => ({ left: x, top: y, width: w, height: hgt, right: x + w, bottom: y + hgt, x, y, toJSON: () => ({}) });

vi.stubGlobal("ResizeObserver", class { constructor(readonly cb: ResizeObserverCallback) {} observe(el: Element) { watchers.add({ cb: this.cb, el }); } unobserve() {} disconnect() { for (const w of watchers) if (w.cb === this.cb) watchers.delete(w); } });
const watchers = new Set<{ cb: ResizeObserverCallback; el: Element }>();
/** What waits to come into sight. */
const waiting = new Set<{ el: Element; cb: IntersectionObserverCallback }>();
class Sight {
  constructor(readonly cb: IntersectionObserverCallback) {}
  observe(el: Element) { waiting.add({ el, cb: this.cb }); }
  unobserve(el: Element) { for (const w of waiting) if (w.el === el) waiting.delete(w); }
  disconnect() { for (const w of waiting) if (w.cb === this.cb) waiting.delete(w); }
}
vi.stubGlobal("IntersectionObserver", Sight);

const { App } = await import("../src/App");
await Promise.all([import("../src/labs/LabPanels"), import("../src/labs/TermLayer"), import("../src/labs/terms"), import("../src/learn/LearnLayer")]);

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const byText = (text: string, root: ParentNode = host) => [...root.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim() === text) ?? null;
const byLabel = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = async (el: HTMLElement | null) => { await act(() => { must(el).click(); }); await settle(); };
const set = async (settings: Record<string, unknown>) => { await act(() => { h.settings = settings; for (const fn of must(h.hears.settings)) fn(settings); }); await settle(); };
const panel = () => host.querySelector<HTMLElement>("aside.side.labs");
const foot = () => panel()?.querySelector(".labs-foot")?.textContent ?? "";
const card = () => host.querySelector<HTMLElement>(".term-card");
const openTerms = async () => { await press(byLabel("More")); await press(byText("Terms in this PDF")); await vi.waitFor(() => expect(panel()?.querySelector("[data-row]")).toBeTruthy(), 10_000); await settle(); };
const wait = (fn: () => void) => vi.waitFor(async () => { await settle(10); fn(); }, { timeout: 8000, interval: 20 });
const back = async () => { await act(() => { for (const fn of must(h.hears.visibility)) fn(true); }); await settle(); };
const reading = async () => { await act(() => { for (const w of [...watchers]) if (w.el.classList.contains("reader")) w.cb([{ contentRect: { width: 360, height: 700 } } as ResizeObserverEntry], {} as ResizeObserver); }); await settle(60); };
const marks = () => Object.fromEntries([...host.querySelectorAll<HTMLElement>(".reflow [data-term][role=button]")].map((m) => [m.dataset.term, m.dataset.known]));
const lines = () => Object.fromEntries([...host.querySelectorAll<HTMLElement>(".learn-line")].map((m) => [m.dataset.term, m.dataset.known]));

const FEES = "“Service Fees” means the sums in schedule 2.", SLA = "The Service Level Agreement (SLA) sets targets.", PARTY = "“Party” means a party to this agreement.";
let mark = 0;
const read = (over: Record<string, unknown> = {}, first = [FEES, SLA, PARTY]) => act(() => {
  const s = must(h.sessions[0]), model = modelOf(first, ["The Service Fees are due monthly.", "Each SLA is reviewed with the Party."]);
  s.doc = {} as never;
  s.state = { ...s.state, status: "ready", name: "deal.pdf", title: "Master Services Agreement", path: "legal/deal.pdf", pages: 2, page: 1, rotation: 0, generation: s.state.generation + 1, model, extracted: 2, textless: false, textFailed: false, outline: [], view: undefined, ...over } as never;
  s.goto(1);
});

// ---- Flashcards itself ---------------------------------------------------------------------------------------------------
let flash: TestHost, restore = () => {};
const CODES = new Set(["not_found", "conflict", "invalid_input", "forbidden"]);
const inFlash = <T,>(id: string, input: unknown, caller?: Parameters<TestHost["run"]>[3]): Promise<T> => flash.run<T>(flashcards, id, input, caller);
type Got = { deck: { id: string; name: string }; cards: { id: string; front: string; back: string; plan: { reps: number; due: number; k: string } }[] };
const decks = async () => (await inFlash<{ decks: { id: string; name: string }[] }>("flashcards.decks.list.v1", {})).decks;
const theDeck = async () => inFlash<Got>("flashcards.deck.get.v1", { deck: must((await decks())[0]).id });
/** The person answers a card well, `times` over, each on the day it comes back. */
const review = async (front: string, times: number, answer = "good") => {
  for (let i = 0; i < times; i++) {
    const { deck, cards } = await theDeck(), c = must(cards.find((x) => x.front === front));
    const due = c.plan.k === "review" ? new Date(1970, 0, 1 + c.plan.due, 10).getTime() : c.plan.due;
    flash.clock.advance(Math.max(0, due - Date.now()));
    await inFlash("flashcards.review.answer.v1", { deck: deck.id, card: c.id, answer, reps: c.plan.reps });
  }
};
const kept = (path = "legal/deal.pdf", ws = "w1") => h.kv.get(`${ws} ${learnKey(ws, path)}`) as { deck: string; cards: { t: string; id?: string; s: number }[] } | undefined;
const sent = () => h.calls.filter((c) => c.id === "flashcards.cards.add.v1").map((c) => c.input);
const addAll = async () => { await openTerms(); await wait(() => expect(byText("Learn these 3 words")).toBeTruthy()); await press(byText("Learn these 3 words")); await press(byText("Add 3 words to Flashcards")); await wait(() => expect(kept()?.cards.every((c) => c.id)).toBe(true)); await settle(); };
const FULL = {
  deck: "Master Services Agreement",
  cards: [{ front: "Service Fees", back: FEES }, { front: "SLA", back: "Service Level Agreement" }, { front: "Party", back: PARTY }],
};

const ranges = document.createRange;
beforeEach(async () => {
  Object.assign(h, { settings: {}, workspace: "w1", here: [...ALL], asked: 0, before: null });
  h.toasts.length = 0; h.opened.length = 0; h.calls.length = 0; h.kv.clear(); waiting.clear(); drawn = null; mark = 0;
  flash = createTestHost({ manifest: flashManifest as never, now: new Date(2026, 11, 24, 10) });
  restore = flash.clock.install();
  h.run = async (id, input) => {
    try { return await inFlash(id, input, { actor: { kind: "app", appId: "dev.mini.reader" } as never }); }
    // The host passes on the codes it knows and calls any other a worker's error (mini-runtime).
    catch (e) { const { code, message } = e as { code: string; message: string }; throw Object.assign(new Error(message), { code: CODES.has(code) ? code : "worker_error" }); }
  };
  Object.assign(document, { createRange: () => ({ setStart() {}, setEnd() {}, selectNodeContents() {}, getClientRects: () => [box(60, 100 + 20 * mark++, 60)] }) });
  await act(async () => { render(<App />, host); });
  await read();
  await settle();
});
afterEach(async () => { await act(() => render(null, host)); restore(); Object.assign(document, { createRange: ranges }); document.documentElement.removeAttribute("data-motion"); });

describe("learn a PDF's words", () => {
  it("asks for nothing, draws nothing and offers nothing while it is off, with Terms explained on or off", async () => {
    h.kv.set(`w1 ${learnKey("w1", "legal/deal.pdf")}`, { v: 1, deck: "d_1", name: "Deal", cards: [{ t: "Party", id: "c1", s: 1 }] });
    await read(); await reading();
    expect(host.querySelector("[data-term]")).toBeNull();
    await set({ labsTerms: true });
    await wait(() => expect(marks()).toEqual({ "Service Fees": undefined, SLA: undefined, Party: undefined }));
    await openTerms();
    expect(foot()).toBe("");
    expect([h.asked, h.calls.length]).toEqual([0, 0]);
    expect(host.querySelector("[data-known], .learn-lines")).toBeNull();
  });

  it("brings the terms with it, and asks Flashcards about no deck before there is one", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    expect(panel()?.querySelector(".learn-tally")).toBeNull();
    await back();
    expect(h.calls).toEqual([]);
  });

  it("sends the ticked words to one new deck, and only the word and its meaning", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    // Looking is not sending: the list is the question, with each word as it would go.
    expect(h.calls).toEqual([]);
    expect(foot()).toContain("Goes to a new deck “Master Services Agreement” in Flashcards: each word, and what this PDF says it means.");
    const boxes = [...must(panel()).querySelectorAll<HTMLInputElement>(".learn-picks input[type=checkbox]")];
    expect(boxes.map((b) => [b.checked, b.closest("label")?.textContent])).toEqual([[true, `Party${PARTY}`], [true, `Service Fees${FEES}`], [true, "SLAService Level Agreement"]]);
    await press(must(boxes[0]));
    expect(byText("Add 2 words to Flashcards")).toBeTruthy();
    await press(byText("Add 2 words to Flashcards"));
    await wait(() => expect(foot()).toContain("2 words are in “Master Services Agreement” now."));
    expect(sent()).toEqual([{ ...FULL, cards: FULL.cards.slice(0, 2) }]);
    expect(JSON.stringify(h.calls)).not.toContain("legal");
    expect((await theDeck()).cards.map((c) => c.front)).toEqual(["Service Fees", "SLA"]);
    // The list is a list again, with how each stands, and the last word can still go.
    expect(panel()?.querySelector(".learn-picks")).toBeNull();
    expect(panel()?.textContent).toContain("New in Flashcards");
    expect(panel()?.querySelector(".learn-tally")?.textContent).toBe("You know none of 2 yet.");
    expect(byText("Learn 1 more")).toBeTruthy();
    await press(byText("Learn 1 more"));
    expect(foot()).toContain("Goes to the deck “Master Services Agreement” in Flashcards");
    await press(byText("Add 1 word to Flashcards"));
    await wait(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toEqual({ deck: must((await decks())[0]).id, cards: [FULL.cards[2]] });
    await wait(() => expect(foot()).not.toContain("more"));
    await press(byText("Review 3 in Flashcards"));
    expect(h.opened.at(-1)).toEqual({ app: "dev.mini.flashcards", view: "main", slot: "pane", params: { review: true, deck: must((await decks())[0]).id } });
  });

  it("sends nothing on Cancel, with nothing ticked, or by closing the list", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    for (const b of [...must(panel()).querySelectorAll<HTMLElement>(".learn-picks input")]) await press(b);
    expect((byText("Add words to Flashcards") as HTMLButtonElement).disabled).toBe(true);
    await press(byText("Cancel"));
    await press(byText("Learn these 3 words"));
    await press(byLabel("Close terms in this pdf"));
    await openTerms();
    expect(panel()?.querySelector(".learn-picks")).toBeNull();
    expect(h.calls).toEqual([]);
  });

  it("learns one word from its card, which then says how it stands", async () => {
    await set({ labsLearnWords: true });
    await reading();
    await wait(() => expect(host.querySelector(".reflow [data-term=Party]")).toBeTruthy());
    await act(() => { must(host.querySelector<HTMLElement>(".reflow [data-term=Party]")).focus(); });
    await wait(() => expect(byText("Learn it", must(card()))).toBeTruthy());
    expect(byText("Learn it")?.title).toContain("a new deck “Master Services Agreement” in Flashcards");
    await press(byText("Learn it"));
    await wait(() => expect(card()?.querySelector(".learn-card")?.textContent).toBe("New in Flashcards"));
    expect(sent()).toEqual([{ ...FULL, cards: [FULL.cards[2]] }]);
    expect(marks()).toEqual({ "Service Fees": undefined, SLA: undefined, Party: "0" });
  });

  it("shortens a word's line as it is learned, takes it away once it is known, and still opens its card", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    expect(lines()).toEqual({ "Service Fees": "0", SLA: "0" });
    await review("Service Fees", 5);
    await review("SLA", 1);
    const asked = h.calls.length;
    flash.clock.advance(2000);
    await back();
    // One look: the deck, by its id, read only.
    expect(h.calls.slice(asked)).toEqual([{ id: "flashcards.deck.get.v1", input: { deck: kept()?.deck } }]);
    expect(lines()).toEqual({ "Service Fees": "3", SLA: "1" });
    expect(panel()?.querySelector(".learn-tally")?.textContent).toBe("You know 1 of 3.");
    expect(panel()?.textContent).toMatch(/Known, back in \d+ days/);
    await press(byLabel("Close terms in this pdf"));
    await reading();
    expect(marks()).toEqual({ "Service Fees": "3", SLA: "1", Party: "0" });
    await act(() => { must(host.querySelector<HTMLElement>('.reflow [data-term="Service Fees"]')).focus(); });
    expect(card()?.textContent).toContain(FEES);
    expect(card()?.querySelector(".learn-card")?.textContent).toMatch(/^Known, back in \d+ days$/);
  });

  it("rubs a line that moved on once it is in sight, once, and not at all with reduced motion", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    await review("SLA", 1);
    flash.clock.advance(2000);
    await back();
    const line = () => must(host.querySelector<HTMLElement>(".learn-line[data-term=SLA]"));
    expect([line().dataset.rub, line().dataset.rubbing, line().dataset.known]).toEqual(["0", undefined, "1"]);
    await act(() => { for (const w of [...waiting]) w.cb([{ isIntersecting: true, target: w.el } as IntersectionObserverEntry], {} as IntersectionObserver); });
    expect(line().dataset.rubbing).toBe("");
    await settle(1100);
    expect(line().dataset.rub).toBeUndefined();
    flash.clock.advance(2000);
    await back();
    expect(line().dataset.rub).toBeUndefined();
    document.documentElement.setAttribute("data-motion", "reduced");
    await review("Service Fees", 1);
    flash.clock.advance(2000);
    await back();
    expect(lines()).toMatchObject({ "Service Fees": "1" });
    expect(host.querySelector("[data-rub]")).toBeNull();
  });

  it("keeps a word's card through a change of its text and of the deck's name, and opens a page as it was left", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    await review("SLA", 4);
    const { deck, cards } = await theDeck();
    await inFlash("flashcards.cards.update.v1", { deck: deck.id, card: must(cards.find((c) => c.front === "SLA")).id, front: "What is an SLA?" });
    await inFlash("flashcards.deck.rename.v1", { deck: deck.id, name: "Contract words" });
    flash.clock.advance(2000);
    await back();
    expect(lines()).toMatchObject({ SLA: "2" });
    // Flashcards does not answer: the lines stand as they were.
    h.before = () => { throw new Error("off"); };
    await read(); await settle(60);
    await wait(() => expect(lines()).toMatchObject({ SLA: "2" }));
    h.before = null;
    flash.clock.advance(2000);
    await back();
    await openTerms();
    expect(foot()).toContain("in Flashcards");
    expect(sent()).toHaveLength(1);
    // The changed card is still the term's: there is nothing more to learn.
    expect(foot()).not.toContain("more");
  });

  it("says plainly that the deck is gone, shows the words as before, and makes it again on a press", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    const was = kept()?.deck;
    await inFlash("flashcards.deck.delete.v1", { deck: was });
    flash.clock.advance(2000);
    await back();
    await wait(() => expect(foot()).toContain("The deck for this PDF is no longer in Flashcards."));
    expect(lines()).toEqual({});
    await press(byText("Make it again"));
    await press(byText("Add 3 words to Flashcards"));
    await wait(() => expect(kept()?.deck).not.toBe(was));
    expect(sent().at(-1)).toEqual(FULL);
    expect(lines()).toEqual({ "Service Fees": "0", SLA: "0" });
  });

  it("leaves a deck of the same name alone when it is someone's own or shared, and goes on with this PDF's own", async () => {
    await inFlash("flashcards.cards.add.v1", { deck: "master services agreement", cards: [{ front: "Party", back: "Fiesta" }] });
    await set({ labsLearnWords: true });
    await addAll();
    expect(sent()).toEqual([{ ...FULL, deck: "Master Services Agreement (2)" }]);
    // The PDF is renamed: its deck is found by its words, and nothing is sent twice.
    await read({ path: "legal/deal-final.pdf" });
    await settle(80);
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    await press(byText("Add 3 words to Flashcards"));
    await wait(() => expect(foot()).toContain("These words were in “Master Services Agreement (2)” already."));
    expect(sent()).toHaveLength(1);
    expect(kept("legal/deal-final.pdf")?.deck).toBe(kept()?.deck);
  });

  it("says who gets the words before any go to a deck that was shared meanwhile", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    await press(must(panel()).querySelector<HTMLElement>(".learn-picks input"));
    await press(byText("Add 2 words to Flashcards"));
    await wait(() => expect(byText("Learn 1 more")).toBeTruthy());
    const deck = must((await decks())[0]);
    await inFlash("flashcards.team.link.v1", { deck: deck.id, name: deck.name, place: "w:1", where: "Acme", id: "abc123" });
    await press(byText("Learn 1 more"));
    await press(byText("Add 1 word to Flashcards"));
    await wait(() => expect(foot()).toContain("is shared with Acme. Everyone there gets the words you add. Press again to add them."));
    expect(sent()).toHaveLength(1);
    expect(foot()).toContain("shared with Acme: everyone there gets the words.");
    await press(byText("Add 1 word to Flashcards"));
    await wait(() => expect(sent()).toHaveLength(2));
  });

  it("offers nothing without Flashcards, or with one too old to say how the cards stand", async () => {
    h.here = ["flashcards.cards.add.v1"];
    await set({ labsLearnWords: true });
    await openTerms();
    await settle(80);
    expect(foot()).toBe("");
    expect(h.calls).toEqual([]);
    h.here = [...ALL];
    await back();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
  });

  it("says so when Flashcards refuses, answers oddly or does not say which decks there are, and sends again on another press", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    const go = () => press(byText("Add 3 words to Flashcards"));
    h.before = (id) => { if (id === "flashcards.decks.list.v1") return { odd: true }; };
    await go();
    expect(foot()).toContain("Flashcards did not answer. Nothing was added. Try again.");
    expect(sent()).toHaveLength(0);
    h.before = (id) => { if (id === "flashcards.cards.add.v1") throw Object.assign(new Error("no"), { code: "request_denied" }); };
    await go();
    expect(foot()).toContain("Reader was not allowed to add words to Flashcards. Nothing was added.");
    h.before = (id) => { if (id === "flashcards.cards.add.v1") return "<b>odd</b>"; };
    await go();
    expect(foot()).toContain("Flashcards answered something Reader could not read.");
    expect(kept()).toBeUndefined();
    h.before = null;
    await go();
    await wait(() => expect(kept()?.cards).toHaveLength(3));
  });

  it("gives up on an answer that does not come, and a late one changes nothing", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    let late = () => {};
    h.before = (id) => (id === "flashcards.deck.get.v1" ? new Promise((r) => { late = () => r({ deck: { id: kept()?.deck, name: "Late", ready: 0 }, cards: [] }); }) : undefined);
    await review("SLA", 1);
    flash.clock.advance(2000);
    await back();
    await settle(2600);
    // Its deck is still among Flashcards' decks, so it is not said to be gone.
    expect(foot()).not.toContain("no longer");
    await act(async () => { late(); });
    await settle(80);
    expect(lines()).toEqual({ "Service Fees": "0", SLA: "0" });
    expect(kept()?.cards).toHaveLength(3);
  });

  it("does not lose a word added while an older look at the deck was on its way", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    await press(must(panel()).querySelector<HTMLElement>(".learn-picks input"));
    await press(byText("Add 2 words to Flashcards"));
    await wait(() => expect(byText("Learn 1 more")).toBeTruthy());
    const old = await theDeck();
    let late = () => {}, first = true;
    h.before = (id) => { if (id !== "flashcards.deck.get.v1" || !first) return undefined; first = false; return new Promise((r) => { late = () => r(old); }); };
    flash.clock.advance(2000);
    await back();
    await press(byText("Learn 1 more"));
    await press(byText("Add 1 word to Flashcards"));
    await wait(() => expect(kept()?.cards.filter((c) => c.id)).toHaveLength(3));
    await act(async () => { late(); });
    await settle(80);
    expect(kept()?.cards).toHaveLength(3);
    expect(foot()).not.toContain("more");
  });

  it("keeps no note in the wrong workspace when the person leaves while the words go, and finds them again there", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    let go = () => {};
    h.before = (id) => (id === "flashcards.cards.add.v1" ? new Promise((r) => { go = () => r(undefined); }) : undefined);
    await press(byText("Add 3 words to Flashcards"));
    const to = async (ws: string) => { h.workspace = ws; await act(async () => { for (const fn of [...must(h.hears.context)]) fn({ workspace: ws }); }); };
    await to("w2");
    await act(async () => { go(); });
    await settle(80);
    expect([...h.kv.keys()].filter((k) => k.includes("learn"))).toEqual([]);
    h.before = null;
    await to("w1");
    await read(); await settle(80);
    if (!panel()) await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    await press(byText("Add 3 words to Flashcards"));
    await wait(() => expect(kept()?.cards).toHaveLength(3));
    expect(sent()).toHaveLength(1);
  });

  it("says that it waits while the person is asked, and sends once however often it is pressed", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    let allow = () => {};
    h.before = (id, opts) => { if (id !== "flashcards.cards.add.v1") return undefined; opts?.onPending?.(); return new Promise((r) => { allow = () => r(undefined); }); };
    await press(byText("Add 3 words to Flashcards"));
    await wait(() => expect(byText("Waiting for your answer…")).toBeTruthy());
    await press(byText("Waiting for your answer…"));
    await act(async () => { allow(); });
    await wait(() => expect(foot()).toContain("3 words are in"));
    expect(sent()).toHaveLength(1);
  });

  it("sends nothing after the workspace changed, and shows none of the last one's words", async () => {
    await set({ labsLearnWords: true });
    await openTerms();
    await wait(() => expect(byText("Learn these 3 words")).toBeTruthy());
    await press(byText("Learn these 3 words"));
    let go = () => {};
    h.before = (id) => (id === "flashcards.decks.list.v1" ? new Promise((r) => { go = () => r(undefined); }) : undefined);
    await press(byText("Add 3 words to Flashcards"));
    h.workspace = "w2";
    await act(async () => { for (const fn of [...must(h.hears.context)]) fn({ workspace: "w2" }); });
    await act(async () => { go(); });
    await settle(80);
    expect(sent()).toHaveLength(0);
    expect([...h.kv.keys()].filter((k) => k.includes("learn"))).toEqual([]);
  });

  it("keeps no words of a PDF that is not in the workspace, and says where to put it", async () => {
    await set({ labsLearnWords: true });
    await read({ path: "" });
    await openTerms();
    await wait(() => expect(foot()).toBe("Save this PDF in your workspace to learn its words with Flashcards."));
  });

  it("says once, quietly, that every word is known", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    for (const w of ["Service Fees", "SLA", "Party"]) await review(w, 6);
    flash.clock.advance(2000);
    await back();
    expect(h.toasts).toEqual(["You know all 3 words you chose from this PDF."]);
    expect(panel()?.querySelector(".learn-tally")?.textContent).toBe("You know all 3.");
    flash.clock.advance(2000);
    await back();
    await read(); await settle(80);
    expect(h.toasts).toHaveLength(1);
  });

  it("goes with its switch, lines and all", async () => {
    await set({ labsLearnWords: true });
    await addAll();
    await set({ labsTerms: true });
    expect(host.querySelector(".learn-line, [data-known]")).toBeNull();
    expect(foot()).toBe("");
    const asked = h.calls.length;
    flash.clock.advance(2000);
    await back();
    expect(h.calls).toHaveLength(asked);
  });
});
