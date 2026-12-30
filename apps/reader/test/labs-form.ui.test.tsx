// @vitest-environment happy-dom
// Blanks in a form (Labs) in the whole App: off, no row and no reading of fields; on, the list from More, going to a field and
// its light, in the pages and from the reading view, and what goes when the switch, the panel or the PDF does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { modelOf, must } from "./labs-kit";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[], settings: {} as Record<string, unknown>, onSettings: new Set<(v: unknown) => void>(), jumps: [] as unknown[],
  asked: [] as number[], hold: null as Promise<void> | null,
}));
vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, context: { workspace: "w1" }, get settings() { return h.settings; },
    kv: { get: async () => null, set: async () => {} },
    on: (name: string, cb: (v: unknown) => void) => { if (name !== "settings") return () => {}; h.onSettings.add(cb); return () => { h.onSettings.delete(cb); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: () => {} },
    intents: { initial: () => null }, typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  return { ...m, ReaderSession: class extends m.ReaderSession { constructor() { super(); h.sessions.push(this); } } };
});
vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: async () => ({ documents: [] }), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, over }: Pick<PageScrollerProps, "handle" | "over">) => {
    useLayoutEffect(() => { handle({ scrollToPage: (n, pos) => { h.jumps.push([n, pos]); } }); return () => handle(null); }, []);
    return <div class="pages">{[1, 2, 3].map((page) => over?.({ page, row: page, x: 10, y: page * 1000, w: 600, h: 800, scale: 1 }))}</div>;
  },
}));
const watchers = new Set<{ cb: ResizeObserverCallback; el: Element }>();
vi.stubGlobal("ResizeObserver", class {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(el: Element) { watchers.add({ cb: this.cb, el }); }
  unobserve() {}
  disconnect() { for (const w of watchers) if (w.cb === this.cb) watchers.delete(w); }
});
const { App } = await import("../src/App");
const { useReaderLabs } = await import("../src/labs/useReaderLabs");
await import("../src/labs/LabPanels");

const host = document.createElement("div");
document.body.append(host);
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (el: HTMLElement | null | undefined) => { await act(() => { must(el).click(); }); await settle(); };
const byText = (text: string) => [...host.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim() === text) ?? null;
const panel = () => host.querySelector<HTMLElement>("aside.side.labs");
const status = () => panel()?.querySelector(".labs-status")?.textContent;
const rows = () => [...(panel()?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
const light = () => host.querySelector<HTMLElement>(".field-lit");
const set = async (settings: Record<string, unknown>) => { await act(() => { h.settings = settings; for (const fn of h.onSettings) fn(settings); }); await settle(); };
const more = () => press(host.querySelector<HTMLElement>('[aria-label="More"]'));
const ROW = "Blanks in this form", ON = { labsFormBlanks: true };
const FILL = "Fill in and sign";
const open = async () => { await more(); await press(byText(ROW)); await vi.waitFor(() => expect(panel()).toBeTruthy(), 10_000); await settle(60); };
const resize = async (width: number) => { await act(() => { for (const w of [...watchers]) if (w.el.classList.contains("reader")) w.cb([{ contentRect: { width, height: 700 } } as ResizeObserverEntry], {} as ResizeObserver); }); await settle(60); };

const field = (name: string, x: number, y: number, over: object = {}) => ({ subtype: "Widget", fieldType: "Tx", fieldName: name, fieldValue: "", alternativeText: name, rect: [x, y, x + 120, y + 20], ...over });
const FORM = [[field("Full name", 60, 700, { fieldValue: "Ann Lee" }), field("Date of birth", 60, 600)], [field("Signed by", 300, 80, { fieldType: "Sig", required: true, fieldValue: null })], [field("Stamp", 60, 80, { fieldType: "Sig", hasAppearance: true })]];
const read = (pages: object[][], info: object = {}) => act(() => {
  const s = must(h.sessions[0]), model = modelOf(...pages.map((_, i) => [`This is what page ${i + 1} says in its own words.`]));
  s.doc = {
    numPages: pages.length, getMetadata: async () => ({ info }), destroy: async () => {},
    getPage: async (n: number) => ({
      getViewport: () => ({ width: 600, height: 800, scale: 1, rotation: 0, convertToViewportRectangle: ([a, b, c, d]: number[]) => [a, 800 - (b ?? 0), c, 800 - (d ?? 0)] }),
      getAnnotations: async () => { h.asked.push(n); await h.hold; return pages[n - 1]; }, getTextContent: async () => ({ items: [], styles: {} }), cleanup() {},
    }),
  } as never;
  s.state = { ...s.state, status: "ready", name: "form.pdf", title: "Form", path: "form.pdf", pages: pages.length, page: 1, rotation: 0, generation: s.state.generation + 1, model, extracted: pages.length, textless: false, textFailed: false, outline: [] } as never;
  s.goto(1);
});

beforeEach(async () => {
  h.settings = {}; h.jumps.length = 0; h.asked.length = 0; h.hold = null;
  await act(async () => { render(<App />, host); });
  await read(FORM);
  await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); });

describe("off", () => {
  it("adds no row to More, reads no field and lights nothing, for anything but true", async () => {
    await more();
    expect(byText(ROW)).toBeNull();
    await set({ labsFormBlanks: "true" });
    expect(byText(ROW)).toBeNull();
    expect([h.asked, light()]).toEqual([[], null]);
    await set(ON);
    expect(byText(ROW)).toBeTruthy();
    // On, nothing is read before the panel is asked for.
    expect(h.asked).toEqual([]);
  });
});

describe("on", () => {
  beforeEach(() => set(ON));
  it("lists the blanks, required first, and never what a field holds", async () => {
    await open();
    expect(status()).toBe("2 of 4 still blank, 1 required");
    expect(rows().map((r) => r.textContent)).toEqual(["Signed byRequiredp. 2Signature", "Date of birthp. 1", "Stampp. 3Signature"]);
    expect(panel()?.textContent).toContain("Signatures to check");
    expect(panel()?.textContent).toContain("This goes by what is saved in the file.");
    expect(host.innerHTML).not.toContain("Ann Lee");
  });
  it("goes to a field and lights it, turned with the page, until the panel closes", async () => {
    await open();
    await press(rows()[0]);
    expect(h.jumps.at(-1)).toEqual([2, { x: 0.4, y: expect.closeTo(0.735, 5) }]);
    expect(light()?.style).toMatchObject({ left: "310px", top: "2700px", width: "120px", height: "20px" });
    expect(rows()[0]?.getAttribute("aria-current")).toBe("true");
    await settle(300);
    expect(host.querySelector('.sr[aria-live="polite"]')?.textContent).toBe("Signed by, page 2");
    await act(() => { must(h.sessions[0]).setRotation(180); });
    expect(light()?.style.left).toBe("190px");
    await press(rows()[1]);
    expect(host.querySelectorAll(".field-lit")).toHaveLength(1);
    await press(panel()?.querySelector<HTMLElement>(`[aria-label="Close ${ROW.toLowerCase()}"]`));
    expect([panel(), light()]).toEqual([null, null]);
    // Opened again it starts dark.
    await open();
    expect(light()).toBeNull();
  });
  it("puts the panel and the light away when the switch goes off, and with another PDF", async () => {
    await open();
    await press(rows()[0]);
    await set({});
    expect([panel(), light()]).toEqual([null, null]);
    await set(ON);
    expect([panel(), light()]).toEqual([null, null]);
    await open();
    await press(rows()[0]);
    await read([[field("Other", 60, 700)]]);
    await settle();
    expect([panel(), light()]).toEqual([null, null]);
  });
  it("shows the pages for a field gone to from the reading view, and folds to one row in a narrow pane", async () => {
    await resize(360);
    expect(host.querySelector(".pages")).toBeNull();
    await open();
    expect(panel()?.textContent).toContain("The reading view has no fields, so going to one shows the pages.");
    await press(rows()[0]);
    await settle(60);
    expect(host.querySelector(".pages")).toBeTruthy();
    expect(h.jumps.at(-1)).toEqual([2, { x: 0.4, y: expect.closeTo(0.735, 5) }]);
    expect(light()).toBeTruthy();
    expect(rows()).toHaveLength(0);
    expect(status()).toBe("Signed by p. 2");
    await press(byText("Show the list"));
    expect(rows()).toHaveLength(3);
  });
  it("stops reading when the PDF changes, and shows nothing of the old one", async () => {
    let let_go = () => {};
    h.hold = new Promise((r) => { let_go = r; });
    await open();
    expect(panel()?.textContent).toContain("Looking for fields… 0 of 3 pages");
    await read([[]]);
    let_go();
    await settle(60);
    expect(h.asked).toEqual([1]);
    expect(panel()).toBeNull();
  });
  it("leads on to filling it in where that switch is on, also when the PDF has no fields to type in", async () => {
    await open();
    expect(byText(FILL)).toBeNull();
    await set({ ...ON, labsFillSign: true });
    expect(byText(FILL)?.closest("aside")).toBe(panel());
    await press(byText(FILL));
    expect(panel()).toBeNull();
    await read([[], []]);
    await settle();
    await open();
    expect(panel()?.textContent).toContain("Fill in and sign writes on those too.");
    expect(byText(FILL)?.closest("aside")).toBe(panel());
  });
  it("says plainly when there is no form, when it cannot be read, and when nothing is blank", async () => {
    await read([[]]);
    await open();
    expect(panel()?.textContent).toContain("This PDF has no form fields.");
    await read([[]], { IsXFAPresent: true });
    await open();
    expect(panel()?.textContent).toContain("Reader can’t read this kind of form.");
    await read([[field("Name", 60, 700, { fieldValue: "x" })]]);
    await open();
    expect(status()).toBe("0 of 1 still blank");
    expect(panel()?.textContent).toContain("No field is blank.");
  });
  it("does not speak for the whole form when a page was not read or there are too many fields", async () => {
    const broken = () => { const doc = must(h.sessions[0]).doc as unknown as { getPage(n: number): Promise<object> }, get = doc.getPage; doc.getPage = async (n) => { if (n === 2) throw new Error("no"); return get(n); }; };
    await read([[field("Name", 60, 700, { fieldValue: "x" })], []]);
    broken();
    await open();
    expect(status()).toBe("0 of 1 still blank. Some may be missing");
    expect(panel()?.textContent).toContain("No blank field was found.");
    expect(panel()?.textContent).toContain("One page could not be read.");
    await read([[], []]);
    broken();
    await open();
    expect(panel()?.textContent).toContain("No form fields were found.");
    await read([Array.from({ length: 2001 }, (_, i) => field(`Name ${i}x`, 60, 700))]);
    await open();
    expect(status()).toBe("2000 of 2000 still blank. Some may be missing");
    expect(panel()?.textContent).toContain("more fields than Reader can list");
  });
  it("sets apart answers that are the form's own default", async () => {
    await read([[field("Country", 60, 700, { fieldValue: "India", defaultFieldValue: "India" })]]);
    await open();
    expect(status()).toBe("0 of 1 still blank");
    expect(panel()?.textContent).toContain("Only the fields below may be blank.");
    expect(panel()?.querySelector("h3")?.textContent).toBe("Answers to check");
    expect(rows().map((r) => r.textContent)).toEqual(["Countryp. 1"]);
    expect(host.innerHTML).not.toContain("India");
  });
  it("moves along the rows with the arrow keys and closes with Escape", async () => {
    await open();
    const key = (k: string) => act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    must(rows()[0]).focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    await key("Escape");
    expect(panel()).toBeNull();
  });
});

it("lights one thing at a time: a field or a passage gone to from the page", async () => {
  await set({ ...ON, labsReferences: true });
  const s = must(h.sessions[0]), root = document.createElement("div");
  let api = null as ReturnType<typeof useReaderLabs> | null;
  const deps = { session: s, pages: { current: { scrollToPage: () => {} } }, queue: {}, block: { current: null }, view: () => "page", observe() {}, tell() {}, say() {}, problem() {}, closeFind() {}, showPages() {}, focusPage() {} } as never;
  const View = () => { api = useReaderLabs(deps, s.state, { open: false, close() {} }); return null; };
  const lit = () => [!!api?.blanks.lit, !!api?.find];
  await act(() => { render(<View />, root); });
  await act(() => { api?.open("blanks"); });
  await act(() => { api?.blanks.go({ page: 2, box: { x: 0, y: 0, w: 0.1, h: 0.1 } }); });
  expect(lit()).toEqual([true, false]);
  await act(() => { api?.visit({ page: 1, blockId: "", text: "page 1" }, "references"); });
  expect(lit()).toEqual([false, true]);
  await act(() => { api?.blanks.go({ page: 2, box: { x: 0, y: 0, w: 0.1, h: 0.1 } }); });
  expect(lit()).toEqual([true, false]);
  await act(() => { render(null, root); });
});
