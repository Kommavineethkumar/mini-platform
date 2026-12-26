// @vitest-environment happy-dom
// Read aloud (Labs) in the whole App: off, nothing of it shows, is asked of the engine or is stored; on, it starts from More,
// marks the words being spoken in both views, and goes silent with whatever takes it away. Only drawing pages, opening files
// and the browser's speech are stand-ins. In every test, no word may have been given to an online voice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import type { ModelPage } from "../src/reading/model";
import { NO_VOICE, NO_WORDS } from "../src/aloud/engine";
import { PREFS_KEY } from "../src/aloud/prefs";
import { FakeSynth, FakeUtterance, LOCAL, ONLINE, voice } from "./aloud-kit";
import { modelOf, must } from "./labs-kit";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  settings: {} as Record<string, unknown>,
  on: new Map<string, Set<(v: never) => void>>(),
  shown: [] as unknown[],
  toasts: [] as string[],
  kv: new Map<string, unknown>(),
  kvCalls: [] as string[],
}));

vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "w1" },
    get settings() { return h.settings; },
    kv: { get: async (k: string) => { h.kvCalls.push(`get ${k}`); return h.kv.get(k) ?? null; }, set: async (k: string, v: unknown) => { h.kvCalls.push(`set ${k}`); h.kv.set(k, v); } },
    on: (name: string, cb: (v: never) => void) => { const all = h.on.get(name) ?? new Set(); h.on.set(name, all.add(cb)); return () => { all.delete(cb); }; },
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, openView: () => {} },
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

/** Page 1 as it is drawn: a line to a span, one word cut by a hyphen. */
const LINES = ["Fees", "The fee is small. The pay-", "ment is due in May."];
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, overDrawn, onPage }: PageScrollerProps) => {
    const page = useRef<HTMLDivElement>(null);
    const [text, setText] = useState<{ items: { strs: string[]; eol: boolean[] }; divs: HTMLElement[] } | null>(null);
    useLayoutEffect(() => {
      handle({ scrollToPage: (n) => { h.shown.push(n); }, showMark: (n, kind) => { h.shown.push([n, kind]); onPage(n); } });
      setText({ items: { strs: LINES, eol: LINES.map(() => true) }, divs: [...must(page.current).querySelectorAll<HTMLElement>("span[data-line]")] });
      return () => handle(null);
    }, []);
    return <div class="pages"><div class="page" data-page="1" ref={page}><div class="textLayer">{LINES.map((l) => <span key={l} data-line="">{l}</span>)}</div>
      {overDrawn?.({ page: 1, height: 900, el: () => page.current, text, textless: false })}</div></div>;
  },
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const { App } = await import("../src/App");
await import("../src/aloud/ReadAloud");

const host = document.createElement("div");
document.body.append(host);
let synth: FakeSynth;
const session = () => must(h.sessions[0]);
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (el: HTMLElement | null | undefined) => { await act(() => { must(el).click(); }); await settle(); };
const items = () => [...host.querySelectorAll<HTMLElement>("[role=menuitem]")];
const item = (text: string) => items().find((b) => b.textContent?.startsWith(text)) ?? null;
const byLabel = (label: string) => document.body.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const bar = () => host.querySelector<HTMLElement>(".aloud-bar");
const inBar = (text: string) => [...must(bar()).querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === text) ?? null;
const lines = () => host.querySelectorAll(".aloud-line").length;
const emit = (name: string, v: unknown) => act(() => { for (const fn of [...(h.on.get(name) ?? [])]) fn(v as never); });
const set = async (settings: Record<string, unknown>) => { h.settings = settings; await emit("settings", settings); await settle(); };
const ON = { labsReadAloud: true };
const start = async (row = "Read aloud") => { await press(byLabel("More")); await press(item(row)); await vi.waitFor(() => expect(bar()).toBeTruthy()); await settle(); };
const ends = async () => { await settle(60); await act(() => synth.end()); await settle(); };

const DOC = () => modelOf(["# Fees", "The fee is small. The payment is due in May."], ["The laws of England govern this."]);
const open = (over: Record<string, unknown> = {}) => act(() => {
  const s = session(), model = DOC();
  s.doc = { getMetadata: async () => ({ info: { Language: "en-US" } }) } as never;
  s.state = { ...s.state, status: "ready", name: "deal.pdf", title: "Deal", path: "", pages: 2, page: 1, rotation: 0, generation: s.state.generation + 1, model, preview: null, extracted: 2, textless: false, textFailed: false, outline: [], error: "", ...over };
  s.goto(s.state.page);
});
const speech = (s: FakeSynth | null) => {
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: s ?? undefined });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: s ? FakeUtterance : undefined });
};

beforeEach(async () => {
  h.settings = {}; h.shown.length = 0; h.toasts.length = 0; h.kv.clear(); h.kvCalls.length = 0;
  synth = new FakeSynth([ONLINE, LOCAL]);
  speech(synth);
  // Nothing is laid out here, so the page and every stretch of its words are given a box.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return (this.matches(".page") ? new DOMRect(0, 0, 600, 900) : new DOMRect(0, 0, 0, 0)); });
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) { return [new DOMRect(60, 100, 200, 12)] as unknown as DOMRectList; });
  await act(async () => { render(<App />, host); });
  await open();
  await settle();
});
afterEach(async () => {
  await act(async () => { render(null, host); });
  expect(synth.leaked).toEqual([]);
  expect(synth.speaking).toBe(false);
  vi.restoreAllMocks();
});

describe("off", () => {
  it("adds nothing to More, asks nothing of the engine, marks nothing and stores nothing, also for a value that is not true", async () => {
    const asked = vi.spyOn(synth, "getVoices");
    await press(byLabel("More"));
    const before = items().map((e) => e.textContent);
    // The one row that is there hands the words to Voice (#1585) and has nothing to do with this switch.
    expect(before.filter((words) => /aloud/i.test(words ?? ""))).toEqual(["Read aloud from the start"]);
    await set({ labsReadAloud: "true" });
    expect(items().map((e) => e.textContent)).toEqual(before);
    expect(bar()).toBeNull();
    expect(host.querySelector(".aloud-marks")).toBeNull();
    expect(asked).not.toHaveBeenCalled();
    expect(synth.cancels).toBe(0);
    expect(h.kvCalls.filter((c) => c.includes("aloud"))).toEqual([]);
  });
  it("on, it waits for a press: nothing starts by itself", async () => {
    await set(ON);
    await open();
    await settle(100);
    expect(bar()).toBeNull();
    expect(synth.handed).toEqual([]);
    expect(h.kvCalls.filter((c) => c.includes("aloud"))).toEqual([]);
  });
});

describe("reading", () => {
  beforeEach(() => set(ON));

  it("starts from the page being read, marks the sentence on it, and goes on by itself to the end", async () => {
    await start();
    expect(synth.said).toEqual(["Fees"]);
    expect(bar()?.textContent).toContain("Page 1");
    expect(document.activeElement).toBe(byLabel("Pause"));
    await ends();
    expect(synth.said.at(-1)).toBe("The fee is small.");
    expect(lines()).toBe(1);
    await ends();
    // The word the page cuts in two is one word to the voice, and marked on both lines.
    expect(synth.said.at(-1)).toBe("The payment is due in May.");
    await ends();
    expect(synth.said.at(-1)).toBe("The laws of England govern this.");
    expect(bar()?.textContent).toContain("Page 2");
    expect(lines()).toBe(0);
    await ends();
    expect(bar()).toBeNull();
    expect(h.toasts).toEqual(["That was the end of the PDF."]);
  });

  it("starts at the words that are selected", async () => {
    const node = must([...host.querySelectorAll("span[data-line]")][1]?.firstChild), r = document.createRange();
    r.setStart(node, LINES[1]?.indexOf("The pay") ?? 0); r.setEnd(node, LINES[1]?.length ?? 0);
    must(window.getSelection()).removeAllRanges();
    must(window.getSelection()).addRange(r);
    await start("Read aloud from the selection");
    expect(synth.said).toEqual(["The payment is due in May."]);
    must(window.getSelection()).removeAllRanges();
  });

  it("pauses, resumes, and goes back and forward from the bar, each a named button for the keyboard", async () => {
    await start();
    await press(byLabel("Pause"));
    expect(synth.speaking).toBe(false);
    await press(byLabel("Forward one sentence"));
    expect(byLabel("Resume")).toBeTruthy();
    expect(synth.said).toEqual(["Fees"]);
    await press(byLabel("Resume"));
    expect(synth.said.at(-1)).toBe("The fee is small.");
    await press(byLabel("Back one sentence"));
    expect(synth.said.at(-1)).toBe("Fees");
    for (const b of must(bar()).querySelectorAll("button")) { expect(b.tagName).toBe("BUTTON"); expect(b.getAttribute("aria-label") ?? b.textContent).toBeTruthy(); expect(b.tabIndex).toBe(0); }
    expect(must(bar()).querySelectorAll("button").length).toBeLessThanOrEqual(6);
  });

  it("stops from the bar and with Escape, and the keyboard goes back to the pages", async () => {
    await start();
    await press(inBar("Stop"));
    expect(bar()).toBeNull();
    expect(synth.speaking).toBe(false);
    expect(document.activeElement).toBe(host.querySelector("main.stage"));
    await start();
    await act(() => { must(byLabel("Pause")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(bar()).toBeNull();
    expect(synth.speaking).toBe(false);
  });

  it("pressed again, begins cleanly from the page being read now", async () => {
    await start();
    await act(() => session().goto(2));
    await start();
    expect(host.querySelectorAll(".aloud-bar")).toHaveLength(1);
    expect(synth.said).toEqual(["Fees", "The laws of England govern this."]);
    await ends();
    expect(synth.said).toHaveLength(2);
  });

  it("never announces what it says, and no page turn over it", async () => {
    await start();
    await ends(); await ends(); await ends();
    expect(session().state.page).toBe(2);
    await settle(400);
    for (const live of host.querySelectorAll("[aria-live], [role=status], [role=alert]")) expect(live.textContent ?? "").not.toMatch(/fee|payment|England|Page 2/);
    expect(host.querySelector(".aloud-marks")?.getAttribute("aria-hidden") ?? "true").toBe("true");
  });

  it("marks the same sentence in the reading view, goes on through the change of view, and leaves the article alone", async () => {
    await start();
    await ends();
    const said = synth.said.length;
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true })); });
    await settle();
    expect(host.querySelector(".reflow")).toBeTruthy();
    expect(host.querySelectorAll(".aloud-marks.in-flow .aloud-line")).toHaveLength(1);
    expect(host.querySelector(".reflow .aloud-line")).toBeNull();
    expect(synth.said).toHaveLength(said);
    expect(synth.speaking).toBe(true);
  });
});

describe("where it cannot read", () => {
  beforeEach(() => set(ON));
  const refused = async (why: string, notice: string) => {
    await press(byLabel("More"));
    const row = must(item("Read aloud"));
    expect(row.textContent).toBe(`Read aloud${why}`);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    await press(row);
    expect(bar()).toBeNull();
    expect(host.querySelector(".notice[role=alert]")?.textContent).toContain(notice);
    expect(synth.handed).toEqual([]);
  };
  it("with online voices only, the row says so in place of starting", async () => { synth.voices = [ONLINE]; await refused("No voice on this computer", NO_VOICE); });
  it("with no speech in the window, too", async () => { speech(null); await refused("No voice on this computer", NO_VOICE); });
  it("in a scan it says there are no words", async () => { await open({ model: null, textless: true }); await refused("No words in this PDF", NO_WORDS); });
  it("voices that turn out to be online after it started are not used either", async () => {
    synth.voices = [];
    await start();
    expect(bar()?.textContent).toContain("Getting ready…");
    await act(() => synth.arrive([ONLINE]));
    expect(must(bar()).querySelector("[role=alert]")?.textContent).toBe(NO_VOICE);
    expect(byLabel("Play")).toBeTruthy();
  });
});

describe("it goes silent", () => {
  beforeEach(async () => { await set(ON); await start(); expect(synth.speaking).toBe(true); });
  const gone = async () => { expect(synth.speaking).toBe(false); await settle(); expect(bar()).toBeNull(); expect(host.querySelector(".aloud-marks")).toBeNull(); const n = synth.said.length; await settle(100); expect(synth.said).toHaveLength(n); };
  it("when the switch is turned off, and does not begin again when it is turned on", async () => { await set({}); await gone(); await set(ON); await gone(); });
  it("when another PDF opens", async () => { await open(); await gone(); });
  it("the moment the PDF is closed, before the view draws again", async () => { let after = true; await act(() => { session().close(); after = synth.speaking; }); expect(after).toBe(false); await gone(); });
  it("for a presentation, and does not begin again after it", async () => {
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", shiftKey: true, bubbles: true })); });
    await gone();
  });
  it("when the view goes away", async () => { await act(async () => { render(null, host); }); expect(synth.speaking).toBe(false); const n = synth.said.length; await settle(100); expect(synth.said).toHaveLength(n); });
  it("when the page is let go by the shell or the browser", async () => {
    await emit("lifecycle", { state: "hidden" });
    // Hidden is not gone: listening while doing something else is what it is for.
    expect(synth.speaking).toBe(true);
    await emit("lifecycle", { state: "discarding" });
    expect(synth.speaking).toBe(false);
    // A view that is kept after all has no bar left that answers to nothing, and can start again.
    await gone();
    await start();
    expect(synth.speaking).toBe(true);
  });
});

it("what stands at the foot is told how tall the bar is, and told nothing once it has gone", async () => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(96);
  await set(ON);
  const tall = () => must(host.querySelector<HTMLElement>(".reader")).style.getPropertyValue("--aloud-bar-h");
  expect(tall()).toBe("");
  await start();
  expect(tall()).toBe("96px");
  await press(inBar("Stop"));
  expect(tall()).toBe("");
});

describe("speed and voice", () => {
  beforeEach(() => set(ON));
  it("offers only voices of this device, and keeps what is chosen", async () => {
    synth.voices = [ONLINE, LOCAL, voice("Daniel", "en-GB"), voice("Thomas", "fr-FR")];
    await start();
    await press(byLabel("1× speed, and voice"));
    const options = [...must(document.body.querySelector("select")).options].map((o) => o.textContent);
    expect(options).toHaveLength(3);
    expect(options.join("|")).toMatch(/^Samantha .*\|Daniel .*\|Thomas /);
    expect(options.join("|")).not.toContain("Online");
    await press([...document.body.querySelectorAll<HTMLElement>("[role=radio]")].find((b) => b.textContent === "1.5×"));
    expect(synth.handed.at(-1)).toMatchObject({ text: "Fees", rate: 1.5 });
    const choose = async (name: string) => { await act(() => { const el = must(document.body.querySelector("select")); el.value = `urn:${name}`; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
    await choose("Daniel");
    expect(synth.handed.at(-1)?.voice?.name).toBe("Daniel");
    await choose("Thomas");
    expect(synth.handed.at(-1)?.voice?.name).toBe("Thomas");
    // A French voice tried on an English PDF is not kept as the English one.
    expect(h.kv.get(PREFS_KEY)).toEqual({ rate: 1.5, voices: { en: "urn:Daniel" } });
    await press(inBar("Stop"));
    await start();
    expect(synth.handed.at(-1)).toMatchObject({ text: "Fees", rate: 1.5, voice: { name: "Daniel" } });
  });
  it("a kept voice that is online now is not used", async () => {
    h.kv.set(PREFS_KEY, { rate: 9, voices: { en: ONLINE.voiceURI, "../x": 3 } });
    await start();
    expect(synth.handed.at(-1)).toMatchObject({ voice: LOCAL, rate: 1 });
  });
});

it("while the text is still coming it says so, and reads as soon as the page's words are in", async () => {
  await set(ON);
  await open({ model: null, preview: null, extracted: 1, pages: 40 });
  await start();
  expect(bar()?.textContent).toContain("Reading the text… 1 of 40 pages");
  expect(synth.handed).toEqual([]);
  const whole = DOC(), pending = (n: number): ModelPage => ({ pageNumber: n, label: String(n), hasImages: false, blocks: [], text: "", pending: true });
  await act(() => { const s = session(); s.state = { ...s.state, preview: { ...whole, pages: [must(whole.pages[0]), ...Array.from({ length: 39 }, (_, i) => pending(i + 2))], partial: true } }; s.observe(1); s.goto(1); });
  await settle();
  expect(synth.said).toEqual(["Fees"]);
});
