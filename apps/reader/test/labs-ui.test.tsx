// @vitest-environment happy-dom
// The Reader's Labs tools in the whole App: off, nothing of them shows or runs; on, each opens from More beside the page, one
// at a time and never with Study or a review; a switch turned off while it is open puts it away. The session is already
// reading a PDF; only opening files and drawing pages are stand-ins (as in app-keys).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { WORKSPACE } from "../src/policy";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps, ScrollerFind } from "../src/view/PageScroller";
import type { PageViewProps } from "../src/view/PageView";
import { buildModel } from "../src/reading/model";
import { docOf, laid, modelOf, must } from "./labs-kit";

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
  files: [] as string[],
  listed: [] as string[],
}));

vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return { workspace: h.workspace }; },
    get settings() { return h.settings; },
    kv: { get: async () => { h.kvReads++; return null; }, set: async () => {} },
    fs: { list: async (folder: string) => { h.listed.push(folder); return h.files.map((name) => ({ name, kind: "file", size: 1, mtime: 1 })); } },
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

/** The page a Labs panel draws, as it asks for it; drawing itself is pageView.test's. */
vi.mock("../src/view/PageView", () => ({
  PageView: (p: PageViewProps) => {
    useLayoutEffect(() => { p.onSize(p.box.page, { w: 600, h: 900 }); }, []);
    return <div class="page" data-page={p.box.page} data-slot={p.slot} data-scale={p.box.scale} data-rotation={p.rotation}><div class="textLayer">Kept words</div></div>;
  },
}));

vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, find, over }: Pick<PageScrollerProps, "handle" | "find" | "over">) => {
    h.find = find ?? null;
    useLayoutEffect(() => {
      handle({ scrollToPage: (n, pos) => { h.jumps.push([n, pos]); }, showMark: (n) => { h.shown.push(n); }, where: () => ({ page: session().state.page, y: 0.4 }) });
      return () => handle(null);
    }, []);
    return <div class="pages"><div class="textLayer"><span>pay the </span><span>Service</span><br /><span>Fees when</span></div>{over?.({ page: 1, row: 0, x: 10, y: 20, w: 600, h: 800, scale: 1 })}</div>;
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
await Promise.all([import("../src/labs/LabPanels"), import("../src/labs/TermLayer"), import("../src/labs/terms"), import("../src/labs/references")]);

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
const openMore = async (row: string) => { await press(byLabel("More")); await press(byText(row)); await vi.waitFor(() => expect(panel()).toBeTruthy(), 10_000); await settle(); };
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
  s.state = { ...s.state, status: "ready", name: "deal.pdf", title: "Deal", path: "deal.pdf", pages: pages.length, page: 1, rotation: 0, generation: s.state.generation + 1, model, extracted: pages.length, textless: false, textFailed: false, outline: [], view: undefined } as never;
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

  it("Escape on the page closes Study", async () => {
    await set({ labsStudy: true });
    await press(byLabel("More")); await press(byText("Start studying this PDF"));
    const pressEscape = () => act(async () => { host.querySelector("main")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(host.querySelector("aside.side.study")).toBeTruthy();
    await pressEscape();
    expect(host.querySelector("aside.side.study")).toBeNull();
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

  it("offers the other versions in the same folder first, named by their files", async () => {
    const read = other([PAY], [LAW]);
    vi.spyOn(session(), "inThisWorkspace").mockReturnValue(true);
    h.files = ["deal.pdf", "Deal 2026 (final).pdf", "Dealer list.pdf", "deal.csv"];
    h.library = [{ path: "Deal 2026 (final).pdf", title: "Deal" }, { path: "old/a.pdf", title: "First" }];
    try {
      await set({ labsCompare: true });
      expect(h.listed).toEqual([]);
      await openMore(COMPARE);
      await vi.waitFor(() => expect([...must(panel()).querySelectorAll("h3")].map((e) => e.textContent)).toEqual(["In the same folder", "Or a recent PDF"]));
      expect(h.listed).toEqual([WORKSPACE]);
      expect(rows().map((r) => r.querySelector(".cmp-doc")?.textContent)).toEqual(["Deal 2026 (final)", "First"]);
      await press(rows()[0]);
      expect(read).toHaveBeenCalledWith({ path: "Deal 2026 (final).pdf" }, expect.anything());
    } finally { h.files = []; h.listed.length = 0; }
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
    expect(h.sent).toEqual([{ intent: "share.text", to: "dev.mini.notes", data: { text: `## Amounts\n\n- **$500**: ${PAY} (page 1)`, title: "Deal: amounts", sourceTitle: "Deal", app: "Reader", path: "deal.pdf", page: 1 } }]);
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

describe("keep a page beside", () => {
  const KEEP = "Keep this page beside";
  const kept = () => panel()?.querySelector<HTMLElement>(".page");
  const divider = () => must(panel()?.querySelector<HTMLElement>("[role=separator]"));
  const frame = () => must(host.querySelector<HTMLElement>(".reader"));
  const key = async (el: Element, k: string) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  const on = async () => { await set({ labsPageBeside: true }); await read([PAY], [LAW], ["Third page."], ["Fourth page."]); };
  const readOn = async (page: number) => { await act(() => { session().goto(page); }); await settle(); };
  let wide: { get?(): number } | undefined;
  beforeEach(() => { wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"); Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 324 }); });
  afterEach(() => { if (wide) Object.defineProperty(HTMLElement.prototype, "clientWidth", wide); else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth"); });

  it("holds the page being read while the pages move on, fitted to its width in a draw of its own", async () => {
    await on();
    await readOn(2);
    await openMore(KEEP);
    expect(kept()?.dataset).toMatchObject({ page: "2", slot: "beside", scale: "0.5", rotation: "0" });
    expect(panel()?.contains(document.activeElement)).toBe(true);
    expect(frame().style.getPropertyValue("--beside-share")).toBe("44%");
    expect(byText("Swap")?.hasAttribute("disabled")).toBe(true);
    await readOn(4);
    expect(kept()?.dataset.page).toBe("2");
    expect(session().state.page).toBe(4);
    await act(() => { session().setRotation(90); });
    await settle();
    expect(kept()?.dataset).toMatchObject({ rotation: "90", scale: String(300 / 900) });
  });

  it("swaps the two, each at the place it was left", async () => {
    await on();
    await openMore(KEEP);
    await readOn(3);
    must(panel()?.querySelector(".beside-body")).scrollTop = 12 + 450 * 0.5;
    await press(byText("Swap"));
    expect(session().state.page).toBe(1);
    expect(h.jumps.at(-1)).toEqual([1, { y: 0.5 }]);
    expect(kept()?.dataset.page).toBe("3");
    expect(panel()?.querySelector(".beside-body")?.scrollTop).toBeCloseTo(12 + 0.4 * 450);
    await press(byText("Swap"));
    expect(session().state.page).toBe(3);
    expect(kept()?.dataset.page).toBe("1");
  });

  it("turns only the kept page from its own buttons, field and keys, and never past the ends", async () => {
    await on();
    await openMore(KEEP);
    expect(byLabel("Previous page, kept page")?.hasAttribute("disabled")).toBe(true);
    await press(byLabel("Next page, kept page"));
    expect(kept()?.dataset.page).toBe("2");
    const field = must(panel()?.querySelector("input"));
    const type = async (v: string) => { field.value = v; await key(field, "Enter"); };
    await type("99");
    expect([kept()?.dataset.page, field.value]).toEqual(["4", "4"]);
    for (const bad of ["", "two", "-1", "0", "1.5"]) { await type(bad); expect([kept()?.dataset.page, field.value]).toEqual(["4", "4"]); }
    const body = must(panel()?.querySelector(".beside-body"));
    await key(body, "ArrowRight");
    await key(body, "ArrowLeft");
    await key(body, "End");
    expect(kept()?.dataset.page).toBe("3");
    expect(session().state.page).toBe(1);
  });

  it("names the kept page, not the one being read, for words selected in it and sent to the Agent", async () => {
    await on();
    await openMore(KEEP);
    await readOn(3);
    await act(() => { must(window.getSelection()).selectAllChildren(must(kept()?.querySelector(".textLayer"))); });
    await press(byLabel("More"));
    await press(byText("Ask the Agent about this selection"));
    expect(h.sent.at(-1)?.data).toMatchObject({ prompt: "Explain this passage from “Deal” (page 1).", attachments: [{ title: "Deal, p. 1", text: "Kept words" }] });
    await act(() => { window.getSelection()?.removeAllRanges(); });
    await press(byLabel("More"));
    await press(byText("Ask the Agent about this page"));
    expect(h.sent.at(-1)?.data.prompt).toBe("Summarize page 3 of “Deal”.");
  });

  it("drops a page number half typed when Escape closes it", async () => {
    await on();
    await openMore(KEEP);
    const field = must(panel()?.querySelector("input"));
    await act(() => { field.focus(); });
    field.value = "3";
    await key(field, "Escape");
    expect(panel()).toBeNull();
    await settle(300);
    expect(host.textContent).not.toContain("is kept beside");
  });

  it("is resized from the keyboard within its limits, sideways or up and down", async () => {
    await on();
    await openMore(KEEP);
    expect(divider().getAttribute("aria-orientation")).toBe("vertical");
    await key(divider(), "ArrowLeft");
    expect(divider().getAttribute("aria-valuenow")).toBe("49");
    await key(divider(), "End");
    await key(divider(), "ArrowLeft");
    expect(frame().style.getPropertyValue("--beside-share")).toBe("70%");
    expect(session().state.page).toBe(1);
    await resize(360);
    expect(divider().getAttribute("aria-orientation")).toBe("horizontal");
    await key(divider(), "Home");
    await key(divider(), "ArrowDown");
    expect(divider().getAttribute("aria-valuenow")).toBe("25");
  });

  it("swaps in the reading view too", async () => {
    await on();
    await resize(360);
    await openMore(KEEP);
    await readOn(2);
    const seq = session().gotoSeq;
    await press(byText("Swap"));
    expect([session().state.page, kept()?.dataset.page, session().gotoSeq]).toEqual([1, "2", seq + 1]);
  });

  it("goes with Escape, another panel, its switch and the PDF, and leaves no room behind it", async () => {
    await on();
    const gone = () => { expect(panel()?.classList.contains("beside") ?? false).toBe(false); expect(frame().style.getPropertyValue("--beside-share")).toBe(""); };
    await openMore(KEEP);
    await key(must(panel()), "Escape");
    gone();
    expect(document.activeElement?.classList.contains("stage")).toBe(true);
    await set({ labsPageBeside: true, labsTerms: true });
    await openMore(KEEP);
    await openMore("Terms in this PDF");
    expect(host.querySelectorAll("aside.side")).toHaveLength(1);
    gone();
    await press(byLabel("Close terms in this pdf"));
    await openMore(KEEP);
    await set({});
    gone();
    await press(byLabel("More"));
    expect(byText(KEEP)).toBeNull();
    await press(byLabel("More"));
    await set({ labsPageBeside: true });
    expect(panel()).toBeNull();
    await openMore(KEEP);
    await read([LAW]);
    await settle();
    gone();
  });
});

describe("copy a table as cells", () => {
  const TABLES = "Tables in this PDF";
  const PRICES = [["Item", "Qty", "Price"], ["Alpha", "16", "$1,315.00"], ["Beta", "2", "=HYPER"], ["Gamma", "140", "$0.07"], ["Delta", "9", "$8.00"]];
  const LIMITS = [["Limit", "Value"], ["Storage", "40 GB"], ["Users", "25"], ["Seats", "12"]];
  const page = (rows: string[][]) => laid({ rows, xs: [60, 300, 420] });
  const dialog = () => host.querySelector<HTMLElement>(".mini-dialog");
  const grid = () => [...must(dialog()).querySelectorAll("tr")].map((r) => [...r.children].map((c) => c.textContent));
  const buttons = () => [...host.querySelectorAll<HTMLElement>(".tbl-page button")];
  const give = async (...pages: string[][][]) => {
    const { doc, reads } = docOf(...pages.map(page));
    await read(...pages.map((_, i) => [`Page ${i + 1} of the text.`]));
    await act(() => { session().doc = doc; session().goto(1); });
    await settle();
    return reads;
  };
  const written: Record<string, string>[] = [];
  beforeEach(() => { written.length = 0; });
  afterEach(() => { vi.unstubAllGlobals(); vi.stubGlobal("ResizeObserver", PaneObserver); });

  it("reads no page and draws nothing while it is off", async () => {
    const reads = await give(PRICES, LIMITS);
    await settle(350);
    expect(reads).toEqual([]);
    expect(host.querySelector(".tbl-page, .tbl-under")).toBeNull();
    await press(byLabel("More"));
    expect(byText(TABLES)).toBeNull();
    await press(byLabel("More"));
    await resize(360);
    expect(host.querySelector(".tbl-under")).toBeNull();
  });

  it("puts a button by a table on its page, shown while the pointer is on it, and opens its cells", async () => {
    await set({ labsCopyTable: true });
    const reads = await give(PRICES, LIMITS);
    await vi.waitFor(() => expect(buttons()).toHaveLength(1), 10_000);
    await settle();
    expect(reads).toEqual([1]); // only the page near the view
    expect(buttons()[0]?.getAttribute("aria-label")).toBe("Copy table on page 1");
    const spot = must(host.querySelector<HTMLElement>(".tbl-spot")), pages = must(host.querySelector(".pages"));
    vi.spyOn(spot, "getBoundingClientRect").mockReturnValue({ left: 100, right: 300, top: 200, bottom: 280 } as DOMRect);
    const at = async (x: number, y: number) => { await act(() => { pages.dispatchEvent(Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y }), { pointerType: "mouse" })); }); };
    await at(150, 100);
    expect(spot.hasAttribute("data-on")).toBe(false);
    await at(150, 180);
    expect(spot.hasAttribute("data-on")).toBe(true);
    await act(() => { pages.dispatchEvent(new Event("pointerleave")); });
    expect(spot.hasAttribute("data-on")).toBe(false);
    await press(buttons()[0]);
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    expect(grid()).toEqual(PRICES);
    expect(dialog()?.querySelectorAll("th")).toHaveLength(3);
    expect(dialog()?.textContent).toContain("Page 1. 5 rows, 3 columns.");
    expect(dialog()?.textContent).toContain("stay as text");
    // The Reader's own keys rest while the cells are open.
    await act(() => { must(dialog()).dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true })); });
    expect(session().state.page).toBe(1);
  });

  it("copies the cells as text and as a table, with the heading the person chose", async () => {
    vi.stubGlobal("ClipboardItem", class { constructor(readonly parts: Record<string, Blob>) {} });
    let refuse = false;
    Object.assign(navigator.clipboard, { write: async ([item]: { parts: Record<string, Blob> }[]) => { if (refuse) throw new Error("no"); const { parts } = must(item); written.push({ text: await must(parts["text/plain"]).text(), html: await must(parts["text/html"]).text() }); } });
    await set({ labsCopyTable: true });
    await give(PRICES);
    await vi.waitFor(() => expect(buttons()).toHaveLength(1), 10_000);
    const open = async () => { await press(buttons()[0]); await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000); await settle(); };
    await open();
    await press(byLabel("First row is a heading"));
    expect(dialog()?.querySelector("th")).toBeNull();
    await press(byText("Copy cells"));
    const text = "Item\tQty\tPrice\nAlpha\t16\t$1,315.00\nBeta\t2\t'=HYPER\nGamma\t140\t$0.07\nDelta\t9\t$8.00";
    expect(written[0]?.text).toBe(text);
    expect(written[0]?.html).not.toContain("<th>");
    expect(h.toasts).toEqual(["Copied 5 rows. Paste into a spreadsheet."]);
    expect(dialog()).toBeNull();
    // Where only text may be copied, the text is.
    refuse = true;
    await open();
    await press(byText("Copy cells"));
    expect(h.copied).toEqual([text]);
    // Where nothing may, it says so and stays open.
    Object.assign(navigator.clipboard, { writeText: async () => { throw new Error("no"); } });
    await open();
    await press(byText("Copy cells"));
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("Could not copy.");
  });

  it("saves a CSV file named for the PDF and the table's place", async () => {
    const blobs: Blob[] = [], names: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:x"; });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    await set({ labsCopyTable: true });
    await give(LIMITS);
    await vi.waitFor(() => expect(buttons()).toHaveLength(1), 10_000);
    await press(buttons()[0]);
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    await press(byText("Save as CSV"));
    expect(names).toEqual(["deal, page 1, table 1.csv"]);
    expect(blobs[0]?.type).toBe("text/csv");
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(await must(blobs[0]).arrayBuffer())).toBe("\uFEFFLimit,Value\r\nStorage,40 GB\r\nUsers,25\r\nSeats,12\r\n");
  });

  it("lists every table, goes to the one pressed with its cells open, and says when there is none", async () => {
    await set({ labsCopyTable: true });
    await give([["Just words here"]], PRICES, LIMITS);
    await openMore(TABLES);
    await vi.waitFor(() => expect(status()).toBe("2 tables"), 10_000);
    expect(rows().map((r) => r.textContent)).toEqual(["Item, Qty, Pricep. 25 rows, 3 columns", "Limit, Valuep. 34 rows, 2 columns"]);
    await press(rows()[1]);
    expect(h.jumps.at(-1)).toEqual([3, { y: expect.closeTo(90 / 800 - 0.06) }]);
    expect(session().state.page).toBe(3);
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    expect(grid()[0]).toEqual(["Limit", "Value"]);
    await press(byLabel("Close", must(dialog())));
    expect(dialog()).toBeNull();
    await give([["Just words here"]]);
    await openMore(TABLES);
    await vi.waitFor(() => expect(panel()?.textContent).toContain("No tables found in this PDF."), 10_000);
  });

  it("always has a button under a table of the reading view, for the whole table on the page", async () => {
    await set({ labsCopyTable: true });
    const { doc } = docOf(page(PRICES));
    await act(() => {
      const s = session(), model = buildModel([{ pageNumber: 1, width: 600, height: 800, items: page(PRICES).slice(0, 9).map((p) => ({ str: p.text, transform: [p.h, 0, 0, p.h, p.x0, 800 - p.y], width: p.x1 - p.x0 })) }]);
      s.doc = doc;
      s.state = { ...s.state, status: "ready", generation: s.state.generation + 1, model, pages: 1, page: 1, rotation: 0 } as never;
      s.goto(1);
    });
    await resize(360);
    const under = () => host.querySelector<HTMLElement>(".tbl-under button");
    await vi.waitFor(() => expect(under()).toBeTruthy());
    expect(host.querySelectorAll(".reflow tr")).toHaveLength(3);
    await press(under());
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    expect(grid()).toEqual(PRICES);
    // Turned off while its cells are open: they go, and so does the button.
    await set({});
    expect(dialog()).toBeNull();
    expect(under()).toBeNull();
    // Where the page itself shows no such table, the cells are the reading view's, and it says they are a guess.
    await set({ labsCopyTable: true });
    await act(() => { session().doc = docOf([]).doc; });
    await press(under());
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    expect(grid()).toEqual(PRICES.slice(0, 3));
    expect(dialog()?.textContent).toContain("a best guess");
  });

  it("keeps Escape working while presenting when a table asked for before turns up late", async () => {
    await set({ labsCopyTable: true });
    const { doc } = docOf(page(PRICES)), real = (doc as { getPage(n: number): Promise<unknown> }).getPage;
    let give!: () => void;
    const held = new Promise<void>((r) => { give = r; });
    Object.assign(doc, { getPage: async (n: number) => { await held; return real(n); } });
    await act(() => {
      const s = session(), model = buildModel([{ pageNumber: 1, width: 600, height: 800, items: page(PRICES).map((p) => ({ str: p.text, transform: [p.h, 0, 0, p.h, p.x0, 800 - p.y], width: p.x1 - p.x0 })) }]);
      s.doc = doc;
      s.state = { ...s.state, status: "ready", generation: s.state.generation + 1, model, pages: 1, page: 1, rotation: 0 } as never;
      s.goto(1);
    });
    await resize(360);
    await press(host.querySelector<HTMLElement>(".tbl-under button"));
    await resize(1000);
    const key = (k: string, shiftKey = false) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); });
    const presenting = () => !byLabel("More");
    await key("P", true);
    await settle();
    expect(presenting()).toBe(true);
    give();
    await settle(100);
    expect(dialog()).toBeNull();
    await key("Escape");
    await settle();
    expect(presenting()).toBe(false);
  });
});

describe("what a reference points to", () => {
  const CAPTION = "Table 3: Income by region", TEXT = "As Table 3 shows, income grew. The Service Fees of Table 3 are fixed.", DEF = "“Service Fees” means the sums in schedule 2.";
  const card = () => host.querySelector<HTMLElement>(".term-card");
  const marks = () => [...host.querySelectorAll<HTMLElement>("[data-term]")].map((m) => m.textContent);
  /** The marks are drawn with the page, and the layer that hears them a turn later. */
  const marked = async (...want: string[]) => { await vi.waitFor(() => expect(marks()).toEqual(want), { timeout: 5000, interval: 20 }); await settle(80); };
  const doc = () => read([CAPTION, DEF], [TEXT, "See Table 9, and section 12 of the Act."]);
  const originals = { range: document.createRange, under: document.elementsFromPoint };
  afterEach(() => { Object.assign(document, { createRange: originals.range, elementsFromPoint: originals.under }); });
  const key = (el: Element | null, k: string) => act(async () => { must(el).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 40)); });

  it("marks nothing and adds no row to More while it is off, and turns on and off with the PDF open", async () => {
    await doc();
    await resize(360);
    const plain = host.querySelector('.rpage[data-page="2"]')?.innerHTML;
    expect(marks()).toEqual([]);
    await set({ labsReferences: "true" });
    expect(marks()).toEqual([]);
    await set({ labsReferences: true });
    await marked("Table 3");
    await press(host.querySelector<HTMLElement>("[data-term]"));
    expect(card()).toBeTruthy();
    await set({});
    expect(card()).toBeNull();
    expect(host.querySelector('.rpage[data-page="2"]')?.innerHTML).toBe(plain);
    await press(byLabel("More"));
    expect(byText("Terms in this PDF")).toBeNull();
  });

  it("shows the caption on focus, goes there from the keyboard, and comes back", async () => {
    await set({ labsReferences: true });
    await doc();
    await resize(360);
    await marked("Table 3");
    await act(() => { session().goto(2); });
    const mark = must(host.querySelector<HTMLElement>("[data-term]"));
    await act(() => { mark.focus(); });
    expect(card()?.getAttribute("aria-label")).toBe("What Table 3 points to");
    expect(card()?.textContent).toContain(CAPTION);
    expect(card()?.textContent).toContain("Page 1");
    await key(mark, "Enter");
    expect(document.activeElement?.textContent).toBe("Go there");
    await press(document.activeElement as HTMLElement);
    expect(card()).toBeNull();
    expect(host.querySelector("[data-lit]")?.textContent).toBe(CAPTION);
    expect(session().state.page).toBe(1);
    await press(byText("Back to page 2"));
    expect(session().state.page).toBe(2);
    expect(host.querySelector(".term-back")).toBeNull();
    // Turned off after going there, it leaves no light behind that nothing could put out.
    await press(host.querySelector<HTMLElement>("[data-term]"));
    await press(byText("Go there"));
    expect(host.querySelector("[data-lit]")).toBeTruthy();
    await set({});
    expect(host.querySelector(".term-back")).toBeNull();
    expect(host.querySelector("[data-lit]")).toBeNull();
  });

  it("with Terms explained on too, opens one card at a time, and keeps the terms when it is turned off", async () => {
    await set({ labsReferences: true, labsTerms: true });
    await doc();
    await resize(360);
    await marked("Table 3", "Service Fees");
    const [table, fees] = [...host.querySelectorAll<HTMLElement>("[data-term]")];
    await press(table);
    expect(card()?.textContent).toContain("Go there");
    await press(fees);
    expect(host.querySelectorAll(".term-card")).toHaveLength(1);
    expect(card()?.textContent).toContain("Go to definition");
    // The list of terms holds terms alone.
    await openMore("Terms in this PDF");
    expect(status()).toBe("1 term");
    await set({ labsTerms: true });
    await marked("Service Fees");
  });

  it("turned off after going to a definition, puts out its own light and leaves the other tool's", async () => {
    const BOTH = { labsReferences: true, labsTerms: true };
    const lit = () => host.querySelector("[data-lit]")?.textContent, wayBack = () => host.querySelector(".term-back") !== null;
    const goTo = async (mark: string, button: string) => { await press([...host.querySelectorAll<HTMLElement>("[data-term]")].find((m) => m.textContent === mark)); await press(byText(button)); };
    await set(BOTH);
    await doc();
    await resize(360);
    await marked("Table 3", "Service Fees");
    await goTo("Service Fees", "Go to definition");
    expect([lit(), wayBack()]).toEqual([DEF, true]);
    // The other one going off is no business of this light.
    await set({ labsTerms: true });
    expect([lit(), wayBack()]).toEqual([DEF, true]);
    await set({});
    expect([lit(), wayBack()]).toEqual([undefined, false]);
    // And the other way round, with the list of terms open when it goes.
    await set(BOTH);
    await marked("Table 3", "Service Fees");
    await openMore("Terms in this PDF");
    await goTo("Table 3", "Go there");
    expect(lit()).toBe(CAPTION);
    await set({ labsReferences: true });
    expect(panel()).toBeNull();
    expect([lit(), wayBack()]).toEqual([CAPTION, true]);
    await set({});
    expect([lit(), wayBack()]).toEqual([undefined, false]);
  });

  it("shows the card over a link the PDF put on the reference, and leaves the press to the link", async () => {
    await set({ labsReferences: true });
    await doc();
    await settle(60);
    const layer = must(host.querySelector(".textLayer"));
    const words = must(layer.querySelector("span")), link = document.createElement("a"), over = document.createElement("div");
    words.textContent = "as Table 3 shows";
    over.className = "linkLayer";
    over.append(link);
    must(layer.parentElement).append(over);
    const box = { left: 100, top: 100, width: 40, height: 10, right: 140, bottom: 110, x: 100, y: 100 };
    Object.assign(document, { createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [box] }), elementsFromPoint: () => [link, layer, words] });
    const at = (type: string, x: number) => act(async () => { link.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 105 }), { pointerType: "mouse" })); await new Promise((r) => setTimeout(r, 420)); });
    await vi.waitFor(async () => { await at("pointermove", 110); expect(card()?.textContent).toContain(CAPTION); }, { timeout: 5000, interval: 20 });
    await at("pointermove", 300);
    expect(card()).toBeNull();
    await at("click", 110);
    expect(card()).toBeNull();
    over.remove();
  });
});
