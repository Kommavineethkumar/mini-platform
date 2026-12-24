// @vitest-environment happy-dom
// Work with a table on the page (Labs, `labsTableMath`) in the whole App, with a stand-in host: off, no page is read and nothing is
// asked; on, a column's figure is pencilled in the page by pointer and by keyboard, and the cells go to Tables through Files only
// on a press, with exactly what was shown. Reading figures and the check of totals are tablemath-figures and tablemath-columns.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { docOf, laid, modelOf, must } from "./labs-kit";

type Call = { action: string; input: Record<string, unknown>; opts: { context?: { workspace?: string }; onPending?: () => void; onAllowed?: () => void } };
const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  settings: {} as Record<string, unknown>,
  subs: new Map<string, Set<(v: unknown) => void>>(),
  workspace: "w1",
  caps: [] as [string, string, unknown][],
  actions: [] as unknown[],
  /** The workspace folder: a path and what is in it. */
  disk: new Map<string, string | null>(),
  fsFails: false,
  calls: [] as Call[],
  /** What the next call does instead of working. */
  next: null as ((c: Call) => unknown) | null,
  views: [] as unknown[],
  toasts: [] as string[],
  copied: [] as string[],
  kv: new Map<string, unknown>(),
  kvReads: [] as string[],
}));
const root = "$".concat("{workspace}/");

vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return { workspace: h.workspace }; },
    get settings() { return h.settings; },
    kv: { get: async (k: string) => { h.kvReads.push(k); return h.kv.get(k) ?? null; }, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } },
    on: (name: string, cb: (v: unknown) => void) => { const s = h.subs.get(name) ?? new Set(); h.subs.set(name, s); s.add(cb); return () => { s.delete(cb); }; },
    handle: () => () => {},
    cap: async (cap: string, op: string, args: { path?: string }) => {
      h.caps.push([cap, op, args]);
      if (cap === "actions.invoke") return { actions: h.actions };
      if (h.fsFails) throw Object.assign(new Error("no"), { code: "capability_not_granted" });
      const path = must(args.path).slice(root.length);
      if (op === "stat") return h.disk.has(path) ? { exists: true } : { exists: false };
      if (!h.disk.has(path)) throw Object.assign(new Error("folder not found"), { code: "not_found" });
      return { entries: [...h.disk.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => ({ name: p.slice(path.length + 1), kind: "file" })) };
    },
    call: async (action: string, input: Record<string, unknown>, opts: Call["opts"] = {}) => {
      const c = { action, input, opts };
      h.calls.push(c);
      const { next } = h;
      h.next = null;
      if (next) return next(c);
      return write(c);
    },
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, openView: (v: unknown) => { h.views.push(v); } },
    intents: { initial: () => null, send: async () => ({ ok: true }) },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
/** What Files does (its worker.ts): refuse a name that is there, and a folder that is not. */
const write = ({ action, input }: Call) => {
  const path = String(input.path);
  if (h.disk.has(path)) throw new Error(`"${path.split("/").at(-1)}" already exists in this folder.`);
  if (action === "files.create.v1" && !h.disk.has(path.slice(0, path.lastIndexOf("/")))) throw Object.assign(new Error("The folder does not exist."), { code: "not_found" });
  h.disk.set(path, action === "files.create.v1" ? String(input.content) : null);
  return { path };
};

vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  class ReadingSession extends m.ReaderSession {
    constructor() { super(); h.sessions.push(this); }
    override fileId() { return Promise.resolve("ab".repeat(16)); }
  }
  return { ...m, ReaderSession: ReadingSession };
});
vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return { ...m, api: { ...m.api, prefs: () => new Promise(() => {}), library: async () => ({ documents: [] }), savePrefs: async () => ({}), saveProgress: async () => ({}) } };
});
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, over, view }: Pick<PageScrollerProps, "handle" | "over" | "view">) => {
    useLayoutEffect(() => { handle({ scrollToPage: () => {} }); return () => handle(null); }, []);
    return <div class="pages" data-tool={view.tool}><p id="words">words</p>{over?.({ page: 1, row: 0, x: 0, y: 0, w: 600, h: 800, scale: 1 })}</div>;
  },
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const { App } = await import("../src/App");
await Promise.all([import("../src/labs/LabPanels"), import("../src/labs/PageTables"), import("../src/labs/TableDialog"), import("../src/tablemath/Pencil"), import("../src/tablemath/ColumnFigures")]);

const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const emit = async (name: string, v: unknown) => { await act(() => { for (const fn of [...h.subs.get(name) ?? []]) fn(v); }); await settle(); };
const set = (settings: Record<string, unknown>) => { h.settings = settings; return emit("settings", settings); };
const press = async (el: Element | null | undefined) => { await act(() => { (must(el) as HTMLElement).click(); }); await settle(); };
const byText = (text: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim().startsWith(text)) ?? null;
const pencil = () => host.querySelector<HTMLElement>(".tm-pencil");
const written = () => (pencil() ? `${pencil()?.querySelector(".tm-figure")?.textContent ?? ""} | ${pencil()?.querySelector(".tm-note")?.textContent}` : null);
const cols = () => [...host.querySelectorAll<HTMLElement>(".tm-col")];
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");

const BILL = [["Item", "Qty", "Amount"], ["Rent", "4", "1,200.00"], ["Heat", "2", "64.50"], ["=Water", "7", "10.00"], ["Total", "", "1,274.50"]];
const LIMITS = [["Limit", "Value"], ["Storage", "large"], ["Users", "25"], ["Seats", "12"]];
const XS = [60, 300, 420];
const page = (rows: string[][]) => laid({ rows, xs: XS, right: [1, 2], top: 300, step: 20 });
const give = async (...pages: string[][][]) => {
  const { doc, reads } = docOf(...pages.map(page));
  await act(() => {
    const s = session();
    s.doc = doc;
    s.state = { ...s.state, status: "ready", name: "deal.pdf", title: "Deal", path: "clients/secret/deal.pdf", pages: pages.length, page: 1, rotation: 0, generation: s.state.generation + 1, model: modelOf(...pages.map(() => ["Text."])), extracted: pages.length, textless: false, textFailed: false, outline: [], view: undefined } as never;
    s.goto(1);
  });
  await settle();
  return reads;
};
const ready = async () => { await vi.waitFor(async () => { await settle(10); expect(cols().length).toBeGreaterThan(0); }, 10_000); await settle(); };
/** The page is drawn at its own size from the window's corner, so a point on it is a point in the window. */
const sheet = () => vi.spyOn(must(host.querySelector<HTMLElement>(".tm-frame")), "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 800, right: 600, bottom: 800 } as DOMRect);
const pointer = (type: string, x: number, y: number, o: { buttons?: number; pointerType?: string; target?: Element; shiftKey?: boolean } = {}) => act(() => {
  must(o.target ?? host.querySelector("#words")).dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: o.buttons ?? 0, button: 0, shiftKey: !!o.shiftKey }), { pointerType: o.pointerType ?? "mouse", pointerId: 1 }));
});
const key = async (el: Element | null, k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(() => { must(el).dispatchEvent(e); }); return e; };
/** Middle of the Amount column, and the lines its rows stand on. */
const AMOUNT = 400, ROW = [0, 316, 336, 356, 376];
const HERE = ["files.create.v1", "files.folder.create.v1", "tables.open.v1"].map((id) => ({ id }));
const ON = { labsTableMath: true };
const FOLDER = "Tables from PDFs", NAME = `${FOLDER}/Deal, p 1.csv`;
const CSV = "\uFEFFItem,Qty,Amount\r\nRent,4,\"1,200.00\"\r\nHeat,2,64.50\r\n'=Water,7,10.00\r\nTotal,,\"1,274.50\"\r\n";

beforeEach(async () => {
  Object.assign(h, { settings: {}, workspace: "w1", actions: HERE, fsFails: false, next: null });
  for (const list of [h.caps, h.calls, h.views, h.toasts, h.copied, h.kvReads]) list.length = 0;
  h.disk.clear(); h.kv.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied.push(t); } } });
  await act(async () => { render(<App />, host); });
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.useRealTimers(); vi.restoreAllMocks(); });

const mine = () => h.kvReads.filter((k) => k.startsWith("mini.reader.tables.v1"));

describe("off", () => {
  it("reads no page, draws nothing and asks nothing, also with a switch that is not true", async () => {
    await set({ labsTableMath: "true" });
    const reads = await give(BILL);
    await settle(350);
    expect(reads).toEqual([]);
    expect(host.querySelector("[class^=tm-], .tbl-page")).toBeNull();
    expect(h.caps.filter(([c]) => c === "actions.invoke")).toEqual([]);
    expect(mine()).toEqual([]);
  });
  it("with only Copy a table on, tables are found as before and nothing more is there", async () => {
    await set({ labsCopyTable: true });
    await give(BILL);
    await vi.waitFor(() => expect(byText("Copy table", host)).toBeTruthy(), 10_000);
    await settle(50);
    expect(cols()).toEqual([]);
    expect(h.caps.filter(([c]) => c === "actions.invoke")).toEqual([]);
    expect(mine()).toEqual([]);
    await press(byText("Copy table", host));
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    expect(dialog()?.querySelector(".tm-figures")).toBeNull();
  });
});

describe("a figure pencilled under a column", () => {
  beforeEach(async () => { await set(ON); await give(BILL); await ready(); sheet(); });
  const rest = async () => { await pointer("pointermove", AMOUNT, ROW[2] as number); await settle(170); };

  it("comes when the pointer rests on the column, with the check of the PDF's own total, and goes after it", async () => {
    await pointer("pointermove", AMOUNT, ROW[1] as number);
    expect(pencil()).toBeNull(); // not while it only passes
    await settle(170);
    expect(written()).toBe("= 1,274.50 | 3 figures, adds up");
    expect(host.querySelectorAll(".tm-run")).toHaveLength(1);
    expect(host.querySelector(".tm-own svg")).toBeTruthy();
    await pointer("pointermove", 288, ROW[1] as number); // beside a single digit is near enough
    await settle(20);
    expect(written()).toBe("= 13 | 3 figures");
    expect(host.querySelector(".tm-own")).toBeNull();
    // On to the figure itself, which stands off the column: it stays.
    await pointer("pointermove", 30, 700);
    await pointer("pointermove", 420, 390, { target: must(pencil()) });
    await settle(400);
    expect(pencil()).toBeTruthy();
    await pointer("pointermove", 30, 700);
    await settle(400);
    expect(pencil()).toBeNull();
  });
  it("adds up only the cells a drag runs over, keeps them until the next press, and leaves other drags to the words", async () => {
    const clear = vi.fn();
    vi.spyOn(document, "getSelection").mockReturnValue({ removeAllRanges: clear, rangeCount: 0, toString: () => "" } as never);
    await pointer("pointerdown", AMOUNT, ROW[1] as number, { buttons: 1 });
    await pointer("pointermove", AMOUNT + 5, ROW[1] as number, { buttons: 1 });
    expect(clear).not.toHaveBeenCalled(); // inside one cell the words are selected, as ever
    await pointer("pointermove", AMOUNT, ROW[2] as number, { buttons: 1 });
    expect(written()).toBe("= 1,264.50 | 2 figures");
    expect(clear).toHaveBeenCalled();
    expect(host.querySelector<HTMLElement>(".pages")?.dataset.adding).toBe("");
    await pointer("pointermove", AMOUNT - 100, ROW[4] as number, { buttons: 1 });
    expect(written()).toBe("= 1,274.50 | 3 figures");
    await pointer("pointermove", AMOUNT, ROW[2] as number, { buttons: 1 });
    await pointer("pointerup", AMOUNT, ROW[2] as number);
    expect(host.querySelector<HTMLElement>(".pages")?.dataset.adding).toBeUndefined();
    await pointer("pointermove", 30, 700);
    await settle(400);
    expect(written()).toBe("= 1,264.50 | 2 figures");
    await pointer("pointerdown", 30, 700, { buttons: 1 });
    expect(pencil()).toBeNull();
    // Sideways out of the column first: a selection of words.
    clear.mockClear();
    await pointer("pointerdown", AMOUNT, ROW[1] as number, { buttons: 1 });
    await pointer("pointermove", 200, ROW[1] as number, { buttons: 1 });
    await pointer("pointermove", AMOUNT, ROW[3] as number, { buttons: 1 });
    expect(clear).not.toHaveBeenCalled();
    expect(pencil()).toBeNull();
  });
  it("turns at a press, copies the bare figure, and lets the cells be looked over", async () => {
    await rest();
    await press(pencil()?.querySelector(".tm-figure"));
    expect(written()).toBe("≈ 424.83 | average of 3 figures, total row left out");
    await press(pencil()?.querySelector("[aria-label^=Copy]"));
    expect(h.copied).toEqual(["424.83"]);
    expect(h.toasts).toEqual(["Copied 424.83"]);
    for (const want of ["= 1,200.00", "= 10.00", "3", "= 1,274.50"]) { await press(pencil()?.querySelector(".tm-figure")); expect(pencil()?.querySelector(".tm-figure")?.textContent).toBe(want); }
    await press(pencil()?.querySelector("[aria-haspopup=menu]"));
    await press(byText("Look over the cells"));
    await vi.waitFor(() => expect(dialog()).toBeTruthy(), 10_000);
    await settle(50);
    expect([...must(dialog()).querySelectorAll(".tm-figures dl > div")].map((d) => d.textContent)).toEqual(["Qtytotal 13, average about 4.33, 3 figures", "Amounttotal 1,274.50, average about 424.83, 3 figures, adds up"]);
  });
  it("does all of it from the keyboard, with one stop in the tab order for a table", async () => {
    expect(cols().map((c) => c.tabIndex)).toEqual([0, -1]);
    expect(cols()[0]?.getAttribute("aria-label")).toBe("Qty. Total 13, 3 figures.");
    expect(cols()[0]?.parentElement?.getAttribute("aria-label")).toBe("Columns of figures in the table on page 1");
    await act(() => { cols()[0]?.focus(); });
    expect(written()).toBe("= 13 | 3 figures");
    await key(document.activeElement, "ArrowRight");
    expect(document.activeElement).toBe(cols()[1]);
    expect(cols().map((c) => c.tabIndex)).toEqual([-1, 0]);
    expect(written()).toBe("= 1,274.50 | 3 figures, adds up");
    const down = await key(document.activeElement, "ArrowDown");
    expect(down.defaultPrevented).toBe(true);
    expect(written()).toBe("= 1,200.00 | 1 figure");
    await key(document.activeElement, "ArrowDown");
    await key(document.activeElement, "ArrowDown", { shiftKey: true });
    expect(written()).toBe("= 74.50 | 2 figures");
    expect(cols()[1]?.getAttribute("aria-label")).toBe("Amount. Total 74.50, 2 figures.");
    await key(document.activeElement, "ArrowUp", { shiftKey: true });
    await key(document.activeElement, "ArrowUp", { shiftKey: true });
    expect(written()).toBe("= 1,264.50 | 2 figures");
    await press(document.activeElement);
    expect(written()).toBe("= 632.25 | average of 2 figures");
    await key(document.activeElement, "Escape");
    expect(written()).toBe("≈ 424.83 | average of 3 figures, total row left out");
    // The Reader's own keys work on from here.
    expect((await key(document.activeElement, "PageDown")).defaultPrevented || session().state.page === 1).toBe(true);
    const out = document.createElement("button");
    host.append(out);
    await act(() => { out.focus(); });
    out.remove();
    expect(pencil()).toBeNull();
  });
  it("comes at a tap, and leaves the hand tool and a second finger alone", async () => {
    const tap = async (x: number, y: number) => { await pointer("pointerdown", x, y, { pointerType: "touch" }); await pointer("pointerup", x, y, { pointerType: "touch" }); };
    await tap(AMOUNT, ROW[2] as number);
    expect(written()).toBe("= 1,274.50 | 3 figures, adds up");
    await tap(30, 700);
    expect(pencil()).toBeNull();
    await pointer("pointerdown", AMOUNT, ROW[1] as number, { pointerType: "touch" });
    await pointer("pointerup", AMOUNT, 600, { pointerType: "touch" }); // a scroll
    expect(pencil()).toBeNull();
    must(host.querySelector<HTMLElement>(".pages")).dataset.tool = "hand";
    await pointer("pointerdown", AMOUNT, ROW[1] as number, { buttons: 1 });
    await pointer("pointermove", AMOUNT, ROW[3] as number, { buttons: 1 });
    expect(pencil()).toBeNull();
  });
  it("is laid out as the page is meant to be seen, and turned with it", async () => {
    await act(() => { const s = session(); s.state = { ...s.state, rotation: 90 } as never; s.goto(1); });
    await settle();
    const s = must(host.querySelector<HTMLElement>(".tm-sheet"));
    expect(s.dataset.turned).toBe("90");
    expect(s.style.transform).toContain("rotate(90deg)");
    expect([s.style.width, s.style.height]).toEqual(["800px", "600px"]);
    // The point (400, 336) of the straight page, on the turned one.
    await pointer("pointermove", (1 - 336 / 800) * 600, (400 / 600) * 800);
    await settle(170);
    expect(written()).toBe("= 1,274.50 | 3 figures, adds up");
  });
  it("goes with its switch, and with the PDF", async () => {
    await rest();
    await give(LIMITS);
    expect(pencil()).toBeNull();
    await set({});
    expect(host.querySelector("[class^=tm-]")).toBeNull();
  });
});

describe("open in Tables", () => {
  const menu = async () => {
    await pointer("pointermove", AMOUNT, ROW[2] as number); await settle(170);
    await press(pencil()?.querySelector("[aria-haspopup=menu]"));
    await settle(30);
    return document.querySelector<HTMLElement>("[role=menu]");
  };
  const start = async () => { await set(ON); await give(BILL); await ready(); sheet(); };
  const row = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((m) => /Tables/.test(m.textContent ?? "")) ?? null;
  const mark = () => host.querySelector<HTMLButtonElement>(".tm-in");

  it("shows the name and the folder, writes nothing before the press, and sends exactly the cells", async () => {
    await start();
    expect(mark()).toBeNull();
    await menu();
    expect(row()?.textContent).toContain(`Open in Tables, Saves Deal, p 1.csv in ${FOLDER}`);
    expect(h.calls).toEqual([]);
    expect(h.disk.size).toBe(0);
    await press(row());
    expect(h.calls.map((c) => [c.action, c.input])).toEqual([["files.folder.create.v1", { path: FOLDER }], ["files.create.v1", { path: NAME, content: CSV }]]);
    expect(h.calls.every((c) => c.opts.context?.workspace === "w1")).toBe(true);
    expect(h.views).toEqual([{ app: "dev.mini.tables", view: "main", params: { path: NAME } }]);
    expect(h.toasts).toEqual([`Saved as Deal, p 1.csv in ${FOLDER}.`]);
    // Neither the PDF's folder nor its bytes are anywhere in what left, or in what is kept.
    expect(JSON.stringify([h.calls, h.views, [...h.kv]])).not.toMatch(/clients|secret|deal\.pdf/);
    // Now it has its mark, which opens the same file and makes no second one.
    expect(mark()?.textContent).toBe("In Tables");
    await press(mark());
    expect(h.calls).toHaveLength(2);
    expect(h.views).toHaveLength(2);
    expect(h.views[1]).toEqual(h.views[0]);
    await menu();
    expect(row()?.textContent).toContain("The file made before");
  });
  it("knows the file again when the PDF is opened another time, and offers to make it again when it is gone", async () => {
    await start();
    await menu(); await press(row());
    await give(LIMITS);
    expect(mark()).toBeNull();
    await give(BILL); await ready();
    await vi.waitFor(async () => { await settle(10); expect(mark()?.textContent).toBe("In Tables"); });
    h.disk.delete(NAME);
    h.views.length = 0; h.calls.length = 0;
    await press(mark());
    expect(h.views).toEqual([]);
    expect(host.textContent).toContain(`Deal, p 1.csv is not in ${FOLDER} any more. You can make it again.`);
    expect(mark()?.textContent).toBe("Make it again");
    await settle();
    expect(mark()?.title).toBe(`Saves Deal, p 1.csv in ${FOLDER}`);
    await press(mark());
    expect(h.calls.map((c) => c.action)).toEqual(["files.create.v1"]);
    expect(h.disk.get(NAME)).toBe(CSV);
    expect(mark()?.textContent).toBe("In Tables");
  });
  it("never writes over a file: a name that is taken gets a number, also when it is taken at the last moment", async () => {
    h.disk.set(FOLDER, null); h.disk.set(NAME, "mine");
    await start();
    await menu();
    expect(row()?.textContent).toContain("Saves Deal, p 1 (2).csv");
    h.disk.set(`${FOLDER}/Deal, p 1 (2).csv`, "also mine");
    await press(row());
    expect(h.calls.map((c) => c.input.path)).toEqual([`${FOLDER}/Deal, p 1 (2).csv`, `${FOLDER}/Deal, p 1 (3).csv`]);
    expect([h.disk.get(NAME), h.disk.get(`${FOLDER}/Deal, p 1 (2).csv`), h.disk.get(`${FOLDER}/Deal, p 1 (3).csv`)]).toEqual(["mine", "also mine", CSV]);
    expect(h.toasts).toEqual([`Saved as Deal, p 1 (3).csv in ${FOLDER}.`]);
    expect(h.views).toEqual([{ app: "dev.mini.tables", view: "main", params: { path: `${FOLDER}/Deal, p 1 (3).csv` } }]);
  });
  it.each([["Tables", 2], ["Files", 0]])("is not there without %s, and the figures are", async (_app, out) => {
    h.actions = HERE.filter((_, i) => i !== out);
    await start();
    await menu();
    expect(row()).toBeNull();
    expect(byText("Look over the cells")).toBeTruthy();
    expect(written()).toBe("= 1,274.50 | 3 figures, adds up");
    expect(h.calls).toEqual([]);
  });
  it("comes when Tables is added, once the Reader is in sight again", async () => {
    h.actions = [];
    await start();
    h.actions = HERE;
    await emit("visibility", true);
    await menu();
    expect(row()).toBeTruthy();
  });
  it("waits calmly for an approval, and says so", async () => {
    h.disk.set(FOLDER, null);
    await start();
    await menu();
    let allow = () => {};
    h.next = (c) => new Promise((done) => { c.opts.onPending?.(); allow = () => { c.opts.onAllowed?.(); done(write(c)); }; });
    await press(row());
    expect(h.views).toEqual([]);
    await menu();
    expect(row()?.textContent).toContain("Waiting for your answer in Requests.");
    expect((row() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { allow(); });
    await settle();
    expect(h.calls).toHaveLength(1);
    expect(h.views).toHaveLength(1);
    expect(h.disk.get(NAME)).toBe(CSV);
  });
  it.each([
    [{ code: "request_denied" }, "Not saved: the request was declined."],
    [{ code: "denied_by_rule" }, "Not saved: Reader may not make files here."],
    [{ code: "internal", message: "disk full" }, "Could not save the file. Try again, or use Save as CSV."],
  ])("says so when Files refuses with %j, once, and leaves no mark", async (error, words) => {
    h.disk.set(FOLDER, null);
    await start();
    await menu();
    h.next = () => { throw Object.assign(new Error("no"), error); };
    await press(row());
    expect(host.textContent).toContain(words);
    expect(h.calls).toHaveLength(1);
    expect(h.views).toEqual([]);
    expect(mark()).toBeNull();
    expect(h.kv.size).toBe(0);
  });
  it("opens nothing in another workspace, and does not carry the mark there", async () => {
    h.disk.set(FOLDER, null);
    await start();
    await menu();
    let done = () => {};
    h.next = (c) => new Promise((r) => { done = () => r(write(c)); });
    await press(row());
    h.workspace = "w2";
    await emit("context", { workspace: "w2" });
    await act(async () => { done(); });
    await settle();
    expect(h.calls[0]?.opts.context?.workspace).toBe("w1");
    expect(h.views).toEqual([]);
    expect(h.toasts).toEqual([]);
    expect(mark()).toBeNull();
    expect([...h.kv.keys()]).toEqual(["mini.reader.tables.v1:w1"]);
  });
  it("is offered in the dialog with its name, closes it when saved, and in the list only after a first press", async () => {
    await set(ON); await give(LIMITS, BILL);
    await press(host.querySelector('[aria-label="More"]'));
    await press(byText("Tables in this PDF"));
    const panel = () => must(host.querySelector<HTMLElement>("aside.side.labs"));
    await vi.waitFor(async () => { await settle(10); expect(panel().querySelectorAll(".tm-open")).toHaveLength(2); }, 10_000);
    const item = must(panel().querySelectorAll<HTMLElement>("li")[1]);
    expect(item.textContent).toContain("Column figures: Qty, total 13; Amount, total 1,274.50");
    await press(byText("Open in Tables", item));
    expect(h.calls).toEqual([]);
    expect(item.textContent).toContain(`Saves Deal, p 2.csv in ${FOLDER}, a folder in this workspace.`);
    await press(byText("Save and open", item));
    expect(h.disk.get(`${FOLDER}/Deal, p 2.csv`)).toBe(CSV);
    expect(item.textContent).toContain(`Saved as Deal, p 2.csv in ${FOLDER}.`);
    expect(byText("Open in Tables", item)).toBeTruthy();
    // The dialog of the other table.
    await press(panel().querySelector("[data-row]"));
    await vi.waitFor(async () => { await settle(10); expect(dialog()?.textContent).toContain(`Saves Deal, p 1.csv in ${FOLDER}, a folder in this workspace.`); }, 10_000);
    await press(byText("Open in Tables", must(dialog())));
    expect(dialog()).toBeNull();
    expect(h.disk.get(NAME)).toContain("Storage,large");
    expect(h.views).toHaveLength(2);
  });
  it("still offers the file when the folder cannot be looked into", async () => {
    h.fsFails = true;
    h.disk.set(FOLDER, null);
    await start();
    await menu();
    await press(row());
    expect(h.disk.get(NAME)).toBe(CSV);
    expect(h.views).toHaveLength(1);
  });
});
