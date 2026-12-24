// @vitest-environment happy-dom
// The Reader's Labs tools in the whole App: off, nothing of them shows or runs; on, each opens from More beside the page, one
// at a time and never with Study or a review; a switch turned off while it is open puts it away. The session is already
// reading a PDF; only opening files and drawing pages are stand-ins (as in app-keys).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";
import type { PageScrollerHandle, ScrollerFind } from "../src/view/PageScroller";
import { modelOf, must } from "./labs-kit";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  settings: {} as Record<string, unknown>,
  onSettings: new Set<(v: unknown) => void>(),
  /** What the page view was last asked to mark. */
  find: null as ScrollerFind | null,
  shown: [] as number[],
  jumps: [] as unknown[],
  toasts: [] as string[],
  sent: [] as { intent: string; data: Record<string, unknown> }[],
  answer: { ok: true } as { ok: boolean; status?: string },
  copied: [] as string[],
  library: [] as unknown[],
  kvReads: 0,
  workspace: "w1",
  onContext: new Set<() => void>(),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return { workspace: h.workspace }; },
    get settings() { return h.settings; },
    kv: { get: async () => { h.kvReads++; return null; }, set: async () => {} },
    on: (name: string, cb: (v: unknown) => void) => {
      if (name === "context") { h.onContext.add(cb as () => void); return () => { h.onContext.delete(cb as () => void); }; }
      if (name !== "settings") return () => {};
      h.onSettings.add(cb);
      return () => { h.onSettings.delete(cb); };
    },
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, openView: () => {} },
    intents: { initial: () => null, send: async (x: { intent: string; data: Record<string, unknown> }) => { h.sent.push(x); return h.answer; } },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));

vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  class ReadingSession extends m.ReaderSession {
    constructor() { super(); h.sessions.push(this); }
  }
  return { ...m, ReaderSession: ReadingSession };
});

vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: async () => ({ documents: h.library }), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});

vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, find }: { handle(h: PageScrollerHandle | null): void; find: ScrollerFind | null }) => {
    h.find = find;
    useLayoutEffect(() => {
      handle({ scrollToPage: (n, pos) => { h.jumps.push([n, pos]); }, showMark: (n) => { h.shown.push(n); }, where: () => ({ page: session().state.page, y: 0.4 }) });
      return () => handle(null);
    }, []);
    return <div class="pages"><div class="textLayer"><span>pay the </span><span>Service</span><br /><span>Fees when</span></div></div>;
  },
}));

/** The pane's size, as the App's own observer hears it: happy-dom lays nothing out. */
const watchers = new Set<{ cb: ResizeObserverCallback; el: Element }>();
class PaneObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(el: Element) { watchers.add({ cb: this.cb, el }); }
  unobserve() {}
  disconnect() { for (const w of watchers) if (w.cb === this.cb) watchers.delete(w); }
}
vi.stubGlobal("ResizeObserver", PaneObserver);
const { App } = await import("../src/App");
// The panels are fetched when one first opens; on a busy machine that first fetch alone can outlast a wait below.
await Promise.all([import("../src/labs/LabPanels"), import("../src/labs/TermLayer"), import("../src/labs/terms")]);

const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (el: HTMLElement | null | undefined) => { await act(() => { must(el).click(); }); await settle(); };
const byText = (text: string, root: ParentNode = host) => [...root.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim() === text) ?? null;
const byLabel = (label: string, root: ParentNode = host) => root.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const panel = () => host.querySelector<HTMLElement>("aside.side.labs");
const status = () => panel()?.querySelector(".labs-status")?.textContent;
const rows = () => [...(panel()?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
const set = async (settings: Record<string, unknown>) => { await act(() => { h.settings = settings; for (const fn of h.onSettings) fn(settings); }); await settle(); };
const openMore = async (row: string) => { await press(byLabel("More")); await press(byText(row)); await vi.waitFor(() => expect(panel()).toBeTruthy()); await settle(); };
const resize = async (width: number) => {
  await act(() => { for (const w of [...watchers]) if (w.el.classList.contains("reader")) w.cb([{ contentRect: { width, height: 700 } } as ResizeObserverEntry], {} as ResizeObserver); });
  await settle(60);
};
const COMPARE = "Compare with another version…";

const PAY = "The customer shall pay a fee of $500 within 30 days of each invoice.";
const LAW = "The laws of England govern this agreement and any dispute about it.";
const read = (...pages: string[][]) => act(() => {
  const s = session(), model = modelOf(...pages);
  s.doc = {} as never;
  s.state = { ...s.state, status: "ready", name: "deal.pdf", title: "Deal", path: "deal.pdf", pages: pages.length, page: 1, generation: s.state.generation + 1, model, extracted: pages.length, textless: false, textFailed: false, outline: [], view: undefined } as never;
  s.goto(1);
});

beforeEach(async () => {
  h.settings = {}; h.workspace = "w1"; h.find = null; h.shown.length = 0; h.jumps.length = 0; h.toasts.length = 0; h.sent.length = 0; h.copied.length = 0; h.library = []; h.answer = { ok: true };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied.push(t); } } });
  await act(async () => { render(<App />, host); });
  await read([PAY], [LAW]);
  await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.restoreAllMocks(); });

describe("off", () => {
  it("adds nothing to More, marks nothing, and takes no call for a switch that is not true", async () => {
    await press(byLabel("More"));
    const before = [...host.querySelectorAll("[role=menuitem]")].map((e) => e.textContent);
    expect(before.join("|")).not.toMatch(/Compare/);
    await set({ labsCompare: "true" });
    expect([...host.querySelectorAll("[role=menuitem]")].map((e) => e.textContent)).toEqual(before);
    expect(panel()).toBeNull();
    expect(h.find).toBeNull();
  });
});

describe("what changed between two PDFs", () => {
  const other = (...pages: string[][]) => vi.spyOn(session(), "readAside").mockImplementation(async (_from, o) => { o?.onProgress?.(pages.length, pages.length); return modelOf(...pages); });
  const compared = async () => { h.library = [{ path: "deal.pdf", title: "Deal" }, { path: "old/deal-1.pdf", title: "Deal, first draft" }]; await set({ labsCompare: true }); await openMore(COMPARE); await press(byText("Deal, first draftold/deal-1.pdf")); await compareEnds(); };
  /** The comparison gives way to the pane as it works, so a busy machine takes more than one turn over it. */
  const compareEnds = () => vi.waitFor(async () => { await settle(5); expect(panel()?.textContent).not.toMatch(/Comparing|Opening/); }, { timeout: 5000, interval: 20 });

  it("offers recent PDFs but the open one, compares, and lists the changes with their words named", async () => {
    const read = other([PAY.replace("$500", "$400"), "Notices must be in writing and sent by post."], [LAW]);
    await compared();
    expect(read).toHaveBeenCalledWith({ path: "old/deal-1.pdf" }, expect.anything());
    expect(status()).toBe("2 changes on 1 page");
    expect(rows().map((r) => r.dataset.change)).toEqual(["changed", "removed"]);
    expect(rows()[0]?.querySelector("del")?.textContent).toBe("$400");
    expect(rows()[0]?.querySelector("ins")?.textContent).toBe("$500");
    expect(rows()[0]?.textContent).toContain("removed: $400");
    expect(rows()[1]?.textContent).toContain("p. 1 of the earlier version");
    expect([...must(panel()).querySelectorAll("dt, dd")].map((e) => e.textContent)).toEqual(["Earlier", "Deal, first draft", "Later", "Deal (open here)"]);
    expect(session().state).toMatchObject({ path: "deal.pdf", status: "ready" });
  });

  it("goes to a change and lights it on the page, steps through them, and says so", async () => {
    other([PAY.replace("$500", "$400"), "Notices must be in writing and sent by post."], [LAW.replace("England", "Wales")]);
    await compared();
    await press(rows()[0]);
    expect(h.shown).toEqual([1]);
    expect(h.find?.passage).toMatchObject({ page: 1, text: PAY, nth: 0 });
    expect(h.find?.passage?.marks?.map(([a, b]) => PAY.slice(a, b))).toEqual(["$500"]);
    expect(rows()[0]?.getAttribute("aria-current")).toBe("true");
    await press(byLabel("Next change"));
    // The removed passage is not in this PDF: the one before it is lit, and the row says so.
    expect(h.find?.passage).toMatchObject({ page: 1, text: PAY, marks: [] });
    expect(rows()[1]?.textContent).toContain("The passage before it is lit.");
    await press(byLabel("Next change"));
    expect(h.shown.at(-1)).toBe(2);
    expect(session().state.page).toBe(2);
    await press(byLabel("Next change"));
    expect(rows()[0]?.getAttribute("aria-current")).toBe("true");
    await press(byLabel("Close what changed"));
    expect(panel()).toBeNull();
    expect(h.find).toBeNull();
    // Opened again, the comparison and the place in it are still there, with no second read.
    await openMore(COMPARE);
    expect(rows()).toHaveLength(3);
    expect(h.find?.passage).toMatchObject({ page: 1 });
    expect(session().readAside).toHaveBeenCalledTimes(1);
  });

  it("swaps which one is the later version with one press", async () => {
    other([PAY.replace("$500", "$400"), "Notices must be in writing and sent by post."], [LAW]);
    await compared();
    await press(byText("Swap"));
    expect(rows().map((r) => r.dataset.change)).toEqual(["changed", "added"]);
    expect([rows()[0]?.querySelector("del")?.textContent, rows()[0]?.querySelector("ins")?.textContent]).toEqual(["$500", "$400"]);
    expect(rows()[1]?.textContent).toContain("p. 1 of the later version");
    await press(byText("Copy the list"));
    expect(h.copied[0]).toContain("What changed from “Deal” to “Deal, first draft”");
    expect(h.toasts).toEqual(["List of changes copied"]);
  });

  it("says when the words are the same, when the other is a scan, and why a file could not be read", async () => {
    const spy = other([PAY], [LAW]);
    await compared();
    expect(status()).toBe("No changes to the words");
    expect(panel()?.textContent).toContain("Both PDFs say the same thing.");
    await press(byText("Compare another"));
    spy.mockResolvedValueOnce(null);
    await press(rows()[0]);
    expect(panel()?.querySelector("[role=alert]")?.textContent).toBe("Deal, first draft has no text to compare. It looks like a scan.");
    spy.mockRejectedValueOnce(Object.assign(new Error("file not found"), { code: "not_found" }));
    await press(rows()[0]);
    expect(panel()?.querySelector("[role=alert]")?.textContent).toBe("That PDF is not in the workspace any more. It may have been moved or deleted.");
  });

  it("takes a file from the computer, and refuses one that is not a PDF", async () => {
    const spy = other([PAY], [LAW]);
    await set({ labsCompare: true });
    await openMore(COMPARE);
    const input = must(panel()?.querySelector<HTMLInputElement>("[data-compare-file]"));
    const pick = async (name: string, type = "") => { Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], name, { type })] }); await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
    await pick("notes.txt");
    expect(panel()?.querySelector("[role=alert]")?.textContent).toBe("notes.txt is not a PDF.");
    expect(spy).not.toHaveBeenCalled();
    await pick("v1.pdf");
    await compareEnds();
    expect(spy.mock.calls[0]?.[0]).toMatchObject({ file: { name: "v1.pdf" } });
    expect(status()).toBe("No changes to the words");
  });

  it("can be cancelled while it reads, and is put away by its switch or another PDF", async () => {
    let cancelled = () => false;
    vi.spyOn(session(), "readAside").mockImplementation((_f, o) => { cancelled = must(o?.isCancelled); o?.onProgress?.(3, 9); return new Promise(() => {}); });
    await compared();
    expect(panel()?.textContent).toContain("Reading Deal, first draft: 3 of 9 pages");
    await press(byText("Cancel"));
    expect(cancelled()).toBe(true);
    expect(byText("Choose a file…")).toBeTruthy();
    await press(rows()[0]);
    expect(cancelled()).toBe(false);
    await set({});
    expect(panel()).toBeNull();
    expect(cancelled()).toBe(true);
    // On again, it does not come back by itself.
    await set({ labsCompare: true });
    expect(panel()).toBeNull();
    await openMore(COMPARE);
    await read([PAY]);
    await settle();
    expect(panel()).toBeNull();
  });

  it("closes with Escape, and never stands beside Study or a review", async () => {
    await set({ labsCompare: true, labsStudy: true });
    await press(byLabel("More")); await press(byText("Start studying this PDF"));
    expect(host.querySelector("aside.side.study")).toBeTruthy();
    await openMore(COMPARE);
    expect(host.querySelectorAll("aside.side")).toHaveLength(1);
    await press(byLabel("More")); await press(byText("Start studying this PDF"));
    expect(panel()).toBeNull();
    expect(host.querySelectorAll("aside.side")).toHaveLength(1);
    await openMore(COMPARE);
    expect(document.activeElement).toBe(panel());
    await press(byLabel("More")); await press(byText("Share for review…"));
    await vi.waitFor(() => expect(host.querySelector("aside.side.review")).toBeTruthy());
    expect(panel()).toBeNull();
    await openMore(COMPARE);
    expect(host.querySelector("aside.side.review")).toBeNull();
    await act(() => { must(panel()).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(panel()).toBeNull();
  });

  it("puts Find away when it lights a change, and gives way when the person searches", async () => {
    other([PAY.replace("$500", "$400")], [LAW]);
    await compared();
    const type = async (t: string) => { const f = must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]')); await act(() => { f.value = t; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(250); };
    await press(byLabel("Find in PDF"));
    await type("fee");
    expect(h.find?.query).toBe("fee");
    await press(rows()[0]);
    expect(h.find?.passage).toBeTruthy();
    expect(host.querySelector(".findbar")).toBeNull();
    await press(byLabel("Find in PDF"));
    await type("invoice");
    expect(h.find).toMatchObject({ query: "invoice" });
    expect(h.find?.passage).toBeUndefined();
  });

  it("in a narrow pane folds down to the change it went to, lit in the reading view, and opens again", async () => {
    other([PAY], [LAW.replace("England", "Wales"), "A last word on this."]);
    await resize(360);
    expect(host.querySelector(".reader")?.getAttribute("data-view")).toBe("reflow");
    await compared();
    await press(rows()[0]);
    expect(panel()?.hasAttribute("data-folded")).toBe(true);
    expect(rows()).toHaveLength(0);
    expect(status()).toContain("Changed p. 2");
    expect(host.querySelector("[data-lit]")?.textContent).toBe(LAW);
    expect(session().state.page).toBe(2);
    await press(byLabel("Next change"));
    expect(status()).toContain("Removed");
    await press(byText("Show the list"));
    expect(rows()).toHaveLength(2);
    expect(rows()[1]?.getAttribute("aria-current")).toBe("true");
    await press(byLabel("Close what changed"));
    expect(host.querySelector("[data-lit]")).toBeNull();
  });

  it("keeps focus in the panel when a press puts its own control away, and hands it to the page on closing", async () => {
    other([PAY.replace("$500", "$400")], [LAW]);
    await resize(360);
    await compared();
    const hit = async (el: HTMLElement | null | undefined) => { must(el).focus(); await press(el); };
    expect(panel()?.contains(document.activeElement)).toBe(true);
    await hit(rows()[0]);
    expect(panel()?.hasAttribute("data-folded")).toBe(true);
    expect(document.activeElement).toBe(panel());
    await hit(byText("Show the list"));
    expect(document.activeElement).toBe(panel());
    await hit(byText("Compare another"));
    expect(document.activeElement).toBe(panel());
    await hit(byLabel("Close what changed"));
    expect(panel()).toBeNull();
    expect((document.activeElement as HTMLElement).classList.contains("stage")).toBe(true);
  });

  it("opens the list again when a narrow pane is made wide", async () => {
    other([PAY.replace("$500", "$400")], [LAW]);
    await resize(360);
    await compared();
    await press(rows()[0]);
    expect(rows()).toHaveLength(0);
    await resize(1200);
    expect(panel()?.hasAttribute("data-folded")).toBe(false);
    expect(rows()).toHaveLength(1);
  });

  it("does not claim two PDFs say the same thing when some pages had no text", async () => {
    other([PAY], [LAW], []);
    await compared();
    expect(status()).toBe("No changes to the words");
    expect(panel()?.textContent).toContain("No changes were found in the text that was compared.");
    expect(panel()?.textContent).toContain("No text was found on 1 page of the earlier version, so nothing on it was compared.");
    expect(panel()?.textContent).not.toContain("say the same thing");
  });

  it("asks again for recent PDFs in another workspace, and does not wait for ever on one put away", async () => {
    const spy = other([PAY], [LAW]);
    h.library = [{ path: "old/a.pdf", title: "First" }];
    await set({ labsCompare: true });
    await openMore(COMPARE);
    h.workspace = "w2"; h.library = [{ path: "old/a.pdf", title: "Second" }];
    // Before the news has arrived, the row still names the other workspace's file.
    await press(rows()[0]);
    expect(spy).not.toHaveBeenCalled();
    await act(() => { for (const fn of h.onContext) fn(); });
    await settle();
    expect(rows().map((r) => r.querySelector(".cmp-doc")?.textContent)).toEqual(["Second"]);
    spy.mockRejectedValueOnce(Object.assign(new Error("The PDF was put away."), { name: "AbortError" }));
    await press(rows()[0]);
    expect(panel()?.querySelector("[role=alert]")?.textContent).toBe("Second was put away before it was read. Choose it again.");
  });

  it("says a scan has no text instead of asking for another file", async () => {
    await set({ labsCompare: true });
    await act(() => { session().state = { ...session().state, model: null, textless: true }; session().goto(1); });
    await openMore(COMPARE);
    expect(panel()?.textContent).toContain("This PDF has no text to read. It looks like a scan.");
    expect(byText("Choose a file…")).toBeNull();
  });
});

describe("dates, amounts and duties", () => {
  const FACTS = "Dates, amounts and duties";
  const tab = (name: string) => [...(panel()?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])].find((t) => t.textContent?.startsWith(name));

  it("is not in More until it is on, and looks at nothing before it is opened", async () => {
    await press(byLabel("More"));
    expect(byText(FACTS)).toBeNull();
    await set({ labsKeyFacts: true });
    expect(byText(FACTS)).toBeTruthy();
    expect(panel()).toBeNull();
    expect(h.find).toBeNull();
  });

  it("lists each group with its count, hides empty ones, and goes to a row with its value marked", async () => {
    await set({ labsKeyFacts: true });
    await read([PAY, "Send it by 1 January 2099."], [LAW, "A late fee of $500 applies."]);
    await openMore(FACTS);
    expect([...must(panel()).querySelectorAll("[role=tab]")].map((t) => t.textContent)).toEqual(["Dates 2", "Amounts 1", "Duties 1"]);
    expect(rows()[0]?.textContent).toContain("1 January 2099Deadlinep. 1");
    await press(tab("Amounts"));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.querySelector(".fact-sentence b")?.textContent).toBe("$500");
    await press(rows()[0]);
    expect(h.find?.passage?.marks?.map(([a, b]) => h.find?.passage?.text.slice(a, b))).toEqual(["$500"]);
    await press(byLabel("Go to page 2 for $500"));
    expect(h.find?.passage).toMatchObject({ page: 2, text: "A late fee of $500 applies." });
    expect(session().state.page).toBe(2);
    await press(tab("Duties"));
    expect(rows()[0]?.textContent).toContain("The customerMustp. 1");
    await press(rows()[0]);
    // A duty is its whole sentence.
    expect(h.find?.passage).toMatchObject({ text: PAY, marks: [] });
  });

  it("shows every page of a value, moving focus on to the ones it brings", async () => {
    await set({ labsKeyFacts: true });
    await read(...Array.from({ length: 10 }, (_, i) => [`${["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"][i]} fee of $500 applies.`]));
    await openMore(FACTS);
    const more = must(byText("3 more"));
    more.focus();
    await press(more);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Go to page 8 for $500");
  });

  it("copies the rows as a table and hands them to Notes with the PDF as their source", async () => {
    await set({ labsKeyFacts: true });
    await openMore(FACTS);
    await press(tab("Amounts"));
    await press(byText("Copy as table"));
    expect(h.copied).toEqual([`Amount\tSentence\tPages\n$500\t${PAY}\t1`]);
    expect(h.toasts).toEqual(["Copied 1 row. Paste into a spreadsheet."]);
    await press(byText("Save to Notes"));
    expect(h.sent).toEqual([{ intent: "share.text", data: { text: `## Amounts\n\n- **$500**: ${PAY} (page 1)`, title: "Deal: amounts", sourceTitle: "Deal", app: "Reader", path: "deal.pdf", page: 1 } }]);
    h.answer = { ok: false, status: "none" };
    await press(byText("Save to Notes"));
    expect(host.querySelector(".notice")?.textContent).toContain("No Notes app is installed to save this to.");
  });

  it("says so when nothing is found, and that duties are found in English only", async () => {
    await set({ labsKeyFacts: true });
    await read(["El cliente pagará la factura.", "Gracias."]);
    await openMore(FACTS);
    expect(panel()?.textContent).toContain("Nothing found in this PDF.");
    expect(panel()?.textContent).toContain("Duties are found in English only.");
    expect(byText("Copy as table")).toBeNull();
  });

  it("waits for the text, shares the place beside the page with Compare, and goes when its switch does", async () => {
    await set({ labsKeyFacts: true, labsCompare: true });
    const { model } = session().state;
    await act(() => { session().state = { ...session().state, model: null, extracted: 1 }; session().goto(1); });
    await openMore(FACTS);
    expect(panel()?.textContent).toContain("Reading the text… 1 of 2 pages");
    await act(() => { session().state = { ...session().state, model, extracted: 2 }; session().goto(1); });
    await settle();
    expect(rows().length).toBeGreaterThan(0);
    await openMore(COMPARE);
    expect(host.querySelectorAll("aside.side")).toHaveLength(1);
    expect(panel()?.getAttribute("aria-label")).toBe("What changed");
    await openMore(FACTS);
    await press(rows()[0]);
    await set({ labsCompare: true });
    expect(panel()).toBeNull();
    expect(h.find).toBeNull();
  });
});

describe("terms explained", () => {
  const TERMS = "Terms in this PDF";
  const DEF = "“Service Fees” means the sums in schedule 2.", SLA = "The Service Level Agreement (SLA) sets targets.";
  const card = () => host.querySelector<HTMLElement>(".term-card");
  const doc = () => read([DEF, SLA], ["The Service Fees are due monthly. Service Fees are fixed.", "Each SLA is reviewed."], ["A last page about the SLA."]);
  const box = (x: number, y: number, w = 40): DOMRect => ({ left: x, top: y, width: w, height: 10, right: x + w, bottom: y + 10, x, y, toJSON: () => ({}) });
  /** happy-dom lays nothing out: every range is a box at 100,100 and the caret is where the test puts it. */
  let caret: { node: Node | null; offset: number } = { node: null, offset: 0 };
  const originals = { range: document.createRange, caret: (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint };
  beforeEach(() => {
    caret = { node: null, offset: 0 };
    Object.assign(document, {
      createRange: () => ({ setStart() {}, setEnd() {}, selectNodeContents() {}, getClientRects: () => [box(100, 100)] }),
      caretPositionFromPoint: () => (caret.node ? { offsetNode: caret.node, offset: caret.offset } : null),
    });
  });
  afterEach(() => { Object.assign(document, { createRange: originals.range, caretPositionFromPoint: originals.caret }); });
  const point = async (type: string, x: number, y: number, over: object = {}) => {
    const el = must(host.querySelector(".textLayer span, .reflow p"));
    await act(() => { el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, ...over }), { pointerType: "mouse" })); });
    await settle(40);
  };
  const span = (i: number) => must(host.querySelectorAll(".textLayer span")[i]?.firstChild);

  it("marks nothing and hears nothing while it is off", async () => {
    await doc();
    await resize(360);
    await settle();
    expect(host.querySelector("[data-term], .term-card, .term-under, .term-run")).toBeNull();
    caret = { node: must(host.querySelector(".reflow p")?.firstChild), offset: 3 };
    await point("click", 101, 101);
    expect(card()).toBeNull();
  });

  it("shows the PDF's own words when the pointer rests on a term, over a line break too, and goes when it leaves", async () => {
    await set({ labsTerms: true });
    await doc();
    await settle(60);
    caret = { node: span(1), offset: 2 };
    // The terms are looked for in the background, so the first move may come before they are in.
    await vi.waitFor(async () => { await point("pointermove", 110, 105); expect(host.querySelectorAll(".term-under").length).toBeGreaterThan(0); }, { timeout: 5000, interval: 20 });
    expect(card()).toBeNull();
    await settle(400);
    expect(card()?.getAttribute("aria-label")).toBe("Service Fees, as this PDF defines it");
    expect(card()?.textContent).toContain(DEF);
    expect(card()?.textContent).toContain("Page 1");
    // Off the words, though the browser still answers with the nearest text.
    await point("pointermove", 400, 300);
    await settle(300);
    expect(card()).toBeNull();
    expect(host.querySelector(".term-under")).toBeNull();
    // Not while something is being selected.
    await point("pointermove", 110, 105, { buttons: 1 });
    await settle(400);
    expect(card()).toBeNull();
  });

  it("goes to the definition from a pressed term, and back to the very spot", async () => {
    await set({ labsTerms: true });
    await doc();
    await act(() => { session().goto(3); });
    await settle(60);
    caret = { node: span(2), offset: 1 };
    await point("click", 110, 105);
    await press(byText("Go to definition", must(card())));
    expect(card()).toBeNull();
    expect(h.find?.passage).toMatchObject({ page: 1, text: DEF });
    expect(h.find?.passage?.marks?.map(([a, b]) => DEF.slice(a, b))).toEqual(["Service Fees"]);
    expect(session().state.page).toBe(1);
    await press(byText("Back to page 3"));
    expect(h.jumps.at(-1)).toEqual([3, { x: undefined, y: 0.4 }]);
    expect(session().state.page).toBe(3);
    expect(h.find).toBeNull();
    expect(host.querySelector(".term-back")).toBeNull();
  });

  it("marks each term's first use on a page of the reading view, for the keyboard too", async () => {
    await set({ labsTerms: true });
    await doc();
    await resize(360);
    await settle(60);
    const marked = [...host.querySelectorAll<HTMLElement>("[data-term]")];
    expect(marked.map((m) => [m.closest<HTMLElement>("[data-page]")?.dataset.page, m.textContent])).toEqual([["2", "Service Fees"], ["2", "SLA"], ["3", "SLA"]]);
    expect(host.querySelector('.rpage[data-page="2"] p')?.textContent).toBe("The Service Fees are due monthly. Service Fees are fixed.");
    const term = must(marked[1]);
    await act(() => { term.focus(); });
    expect(card()?.textContent).toContain("Service Level Agreement");
    await act(() => { term.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle(60);
    expect(card()?.contains(document.activeElement)).toBe(true);
    await act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(term);
    // Searching takes the marks over; turning it off takes them away.
    await set({});
    expect(host.querySelector("[data-term]")).toBeNull();
    expect(host.querySelector('.rpage[data-page="2"] p')?.innerHTML).toBe("The Service Fees are due monthly. Service Fees are fixed.");
  });

  it("lists every term with a search, shows both when one is defined twice, and goes there with a way back", async () => {
    await set({ labsTerms: true });
    await read([DEF, SLA, "Acme (the “Supplier”) and Beta (“Buyer”) and Gamma (“Agent”) and Delta (“Broker”) agree."], ["In this part, “Service Fees” means the monthly charge."]);
    await openMore(TERMS);
    expect(status()).toBe("6 terms");
    expect(rows().filter((r) => r.textContent?.startsWith("Service Fees")).map((r) => r.querySelector(".labs-page")?.textContent)).toEqual(["p. 1", "p. 2"]);
    const field = must(panel()?.querySelector<HTMLInputElement>('input[aria-label="Search terms"]'));
    const type = async (t: string) => { await act(() => { field.value = t; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
    await type("zebra");
    expect(status()).toBe("No terms match “zebra”.");
    await type("fees");
    expect(status()).toBe("1 of 6 terms");
    await press(rows()[1]);
    expect(h.find?.passage).toMatchObject({ page: 2, text: "“Service Fees” means the monthly charge." });
    expect(byText("Back to page 1")).toBeTruthy();
    await press(byLabel("Stay here"));
    expect(host.querySelector(".term-back")).toBeNull();
    expect(session().state.page).toBe(2);
    await set({});
    expect(panel()).toBeNull();
  });

  it("says when a PDF defines nothing", async () => {
    await set({ labsTerms: true });
    await openMore(TERMS);
    expect(panel()?.textContent).toContain("This PDF does not define any terms.");
  });
});
