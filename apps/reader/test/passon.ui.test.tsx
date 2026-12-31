// @vitest-environment happy-dom
// Turn words into a task, event or card (Labs: `labsPassOn`) in the whole Reader: the pill, the slip, exactly what leaves the
// Reader, and what the page then shows. A real PDF through the real engine; the drawn pages and the host are stand-ins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { passKey, readMarks, writeMarks, type Mark } from "../src/passon/model";
import { LATE_MS } from "../src/passon/Slip";
import type { PdfDocument } from "../src/pdf";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

type Heard = (data: never) => void;
type Opts = { signal?: AbortSignal; onPending?: (id: string) => void };
const fx = vi.hoisted(() => ({
  context: { workspace: "ws-a" } as Record<string, string>, settings: {} as Record<string, unknown>,
  on: new Map<string, Set<Heard>>(), disk: new Map<string, Uint8Array>(), kv: new Map<string, unknown>(), kvReads: [] as string[],
  here: [] as string[], lists: 0, calls: [] as { id: string; input: Record<string, unknown> }[], answers: {} as Record<string, (input: Record<string, unknown>, opts: Opts) => unknown>,
  collab: undefined as unknown, toasts: [] as { text: string; action?: string }[], opened: [] as unknown[], shown: [] as unknown[],
}));
vi.mock("@mini/sdk", async (load) => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const guard = (ws?: string) => { if (ws !== undefined && ws !== fx.context.workspace) throw new Error("another workspace"); };
  return {
    ...(await import("../../../sdk/js/src/source")), MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
    mini: {
      get context() { return fx.context; }, get collab() { return fx.collab; }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
      on: (name: string, cb: Heard) => { const all = fx.on.get(name) ?? new Set<Heard>(); fx.on.set(name, all.add(cb)); return () => { all.delete(cb); }; },
      handle: () => () => {}, ui: { setTitle: () => {}, toast: (text: string, action?: string) => { fx.toasts.push({ text, ...(action ? { action } : {}) }); }, openView: (o: unknown) => { fx.opened.push(o); } },
      cap: async (cap: string, op: string) => { if (cap === "actions.invoke" && op === "list") { fx.lists++; return { actions: fx.here.map((id) => ({ id })) }; } throw new Error("unknown"); },
      call: async (id: string, input: Record<string, unknown>, opts: Opts = {}) => { fx.calls.push({ id, input }); const a = fx.answers[id]; if (!a) throw gone(); return a(input, opts); },
      intents: { initial: () => null, send: async () => ({ ok: true }) }, typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: {} } : {}) }),
      fs: {
        stat: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", size: f.byteLength, mtime: 1 }; },
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv: {
        get: async (k: string, ws?: string) => { guard(ws); fx.kvReads.push(k); return structuredClone(fx.kv.get(k)); },
        set: async (k: string, v: unknown, ws?: string) => { guard(ws); fx.kv.set(k, structuredClone(v)); },
        getPrefix: async (prefix: string) => { fx.kvReads.push(prefix); return [...fx.kv].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })); },
      },
      sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
const PAGES = [["Escrow means money held by a third party.", "Send the report to Asha by 12 March 2099.", "Late reports cost extra."], ["Call the notary about the lease.", "Then rest."]];
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect, useRef, useState } = await import("preact/hooks");
  function Page({ n, over }: { n: number; over: PageScrollerProps["overDrawn"] }) {
    const page = useRef<HTMLDivElement>(null), lines = PAGES[n - 1] ?? [];
    const [text, setText] = useState<{ items: { strs: string[]; eol: boolean[] }; divs: HTMLElement[] } | null>(null);
    useLayoutEffect(() => { setText({ items: { strs: lines, eol: lines.map(() => true) }, divs: [...(page.current as HTMLElement).querySelectorAll<HTMLElement>("span[data-line]")] }); }, []);
    return <div class="page" data-page={n} ref={page}><div class="textLayer">{lines.map((l) => <span key={l} data-line="">{l}</span>)}</div>{over?.({ page: n, height: 800, el: () => page.current, text, textless: false })}</div>;
  }
  return { PageScroller: ({ overDrawn, handle, find }: PageScrollerProps) => {
    if (find?.passage) fx.shown.push(find.passage);
    useLayoutEffect(() => {
      handle({ scrollToPage: () => {}, showMark: () => {}, selectionEnd: () => ({ x: 100, y: 120, top: 100 }), excerpt: () => ({ page: 1, rects: [{ x: .1, y: .1, w: .2, h: .02 }], quote: String(getSelection()) }) });
      return () => handle(null);
    }, []);
    return <div class="pages">{PAGES.map((_, i) => <Page key={i} n={i + 1} over={overDrawn} />)}</div>;
  } };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const BOARD = ["teamboard.task.create.v1", "teamboard.tasks.list.v1"], SCHEDULE = ["schedule.event.create.v1", "schedule.event.undo.v1", "schedule.time.open.v1", "schedule.about.list.v1"], CARDS = ["flashcards.cards.add.v1", "flashcards.cards.delete.v1"];
const PATH = "legal/secret plans/lease.pdf", KEY = passKey("ws-a", PATH);
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const host = document.createElement("div");
const must = <T,>(x: T | null | undefined, what = "a value"): T => { if (x == null) throw new Error(`expected ${what}`); return x; };
const flush = async (ms = 10) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const tell = (name: string, data: unknown) => act(async () => { for (const cb of [...fx.on.get(name) ?? []]) cb(data as never); });
const ready = async () => { await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 }); await flush(); };
const open = async (path = PATH) => { await tell("params", { path }); await ready(); };
const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const buttons = (within: string) => [...document.querySelectorAll<HTMLElement>(`${within} button`)];
const byText = (within: string, text: string) => must(buttons(within).find((b) => words(b).startsWith(text)), `the button “${text}”`);
const press = async (el: Element | null | undefined) => { await act(async () => { must(el as HTMLElement).click(); }); await flush(); };
/** Select from `from` to `to` in one line of the page, as a person does, and wait for the pill. */
const select = async (line: string, from = 0, to = line.length, within = ".page") => {
  const el = must([...host.querySelectorAll<HTMLElement>(`${within} span[data-line], ${within} p`)].find((s) => s.textContent?.includes(line)), line), node = must(el.firstChild), at = (node.textContent ?? "").indexOf(line);
  const r = document.createRange();
  r.setStart(node, at + from); r.setEnd(node, at + to);
  await act(async () => { const s = must(getSelection()); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("selectionchange")); });
  await flush(45);
};
const pill = () => buttons(".pass-pill").map(words);
const slip = () => host.querySelector<HTMLFormElement>(".pass-slip");
const field = (name: string) => must(slip()?.querySelector<HTMLInputElement>(`[name="${name}"], textarea`), name);
const type = (name: string, value: string) => act(async () => { const f = field(name); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async () => { await act(async () => { must(slip()).requestSubmit(); }); await flush(); };
const notes = (within = ".stage") => [...host.querySelectorAll<HTMLElement>(`${within} .pass-note`)].map(words);
const rings = () => host.querySelectorAll(".pass-pen g:not([data-draft]) path:not(.pass-tick)").length;
const made = (id: string) => fx.calls.filter((c) => c.id === id);
const kept = () => readMarks(fx.kv.get(KEY));
const say = () => words(must(slip()?.querySelector(".pass-said")));
const mark = (over: Partial<Mark>): Mark => ({ id: "p00000000a1", kind: "task", page: 1, quote: PAGES[0]?.[1] as string, nth: 0, title: "Send the report", item: "tsk_1", board: "", at: 1, ...over });
const keep = (...marks: Mark[]) => { fx.kv.set(KEY, writeMarks(marks)); };

beforeAll(async () => {
  await import("../src/passon/PassOn");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.context = { workspace: "ws-a" }; fx.settings = { labsPassOn: true }; fx.kv.clear(); fx.disk.clear(); fx.on.clear();
  fx.here = [...BOARD, ...SCHEDULE, ...CARDS]; fx.lists = 0; fx.answers = {
    "teamboard.task.create.v1": () => ({ task: { id: "tsk_1", column: "To do" } }), "teamboard.tasks.list.v1": () => ({ board: { columns: COLUMNS }, tasks: [{ id: "tsk_1", title: "Send it", column: "Doing", columnId: "doing" }] }),
    "schedule.event.create.v1": (i) => ({ created: true, id: "ev1", start: `${i.date}T${i.time}`, end: `${i.date}T23:59`, version: 3 }), "schedule.event.undo.v1": () => ({ removed: true }),
    "schedule.time.open.v1": () => ({ times: [{ start: "2099-01-08T10:00", end: "2099-01-08T10:30" }, { start: "2099-01-08T14:00", end: "2099-01-08T14:30" }], now: "x" }), "schedule.about.list.v1": () => ({ events: [] }),
    "flashcards.cards.add.v1": () => ({ deck: { id: "d1", name: "Law", created: false }, added: 1, skipped: [], undo: { action: "flashcards.cards.delete.v1", input: { deck: "d1", cards: ["c1"] }, title: "x" } }), "flashcards.cards.delete.v1": () => ({ removed: [] }),
  };
  for (const list of [fx.calls, fx.toasts, fx.opened, fx.shown, fx.kvReads]) list.length = 0;
  fx.disk.set(PATH, synthPdf(PAGES.map((lines) => ({ lines }))));
  // Lines 20 px apart from 100 px down, in a page of 600 by 800 in a pane as wide.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches(".page, .rpage, .reader")) return new DOMRect(0, 0, 600, 800);
    return this.matches("span[data-line]") ? new DOMRect(100, 100, 400, 16) : new DOMRect(0, 0, 0, 0);
  });
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const line = Math.max(0, PAGES.flat().findIndex((l) => this.startContainer.textContent?.includes(l)));
    return [new DOMRect(100 + this.startOffset * 6, 100 + line * 20, Math.max(0, this.endOffset - this.startOffset) * 6, 16)] as unknown as DOMRectList;
  });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
/** One Reader's document outlives its view here, as it does in Mini: the next test starts with none. */
const close = async () => {
  if (host.querySelector(".reader")?.getAttribute("data-status") !== "ready") return;
  if (!document.querySelector('[role="menuitem"]')) await press(host.querySelector('button[aria-label="More"]'));
  await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => words(b) === "Close PDF"));
};
afterEach(async () => { vi.useRealTimers(); getSelection()?.removeAllRanges(); if (!host.firstChild) await act(async () => { render(<App />, host); }); await close(); await act(async () => { render(null, host); }); host.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

const SEND = "Send the report to Asha by 12 March 2099.", CALL = "Call the notary about the lease.";

describe("the switch and the other apps", () => {
  it("off: nothing is read, asked or drawn, whatever was kept, and turning it on shows it", async () => {
    await act(async () => { render(null, host); });
    fx.settings = {}; fx.kvReads.length = 0; fx.lists = 0;
    keep(mark({}));
    await act(async () => { render(<App />, host); });
    await open();
    await select(SEND);
    expect(host.querySelector("[class^='pass-'], [class*=' pass-']")).toBeNull();
    expect(fx.lists).toBe(0);
    expect(fx.calls).toEqual([]);
    expect(fx.kvReads.filter((k) => k.includes("passon"))).toEqual([]);
    fx.settings = { labsPassOn: true };
    await tell("settings", fx.settings);
    await vi.waitFor(() => expect(notes()).toEqual(["Task · Doing"]));
  });
  it("offers only what is here, and nothing with none of them", async () => {
    await open();
    await select(SEND);
    expect(pill()).toEqual(["Task", "Event", "Card"]);
    fx.here = [...CARDS, "teamboard.tasks.list.v1"];
    await tell("visibility", true);
    await flush();
    expect(pill()).toEqual(["Card"]);
    fx.here = [];
    await tell("visibility", true);
    await flush();
    expect(host.querySelector(".pass-pill")).toBeNull();
    expect(fx.calls).toEqual([]); // selecting words and looking at the pill send nothing
  });
  it("offers no task to somebody whose access to the team's board is view only, and keeps the rest", async () => {
    fx.collab = { teamScope: () => ({ role: "viewer", capabilities: { canWrite: false } }) };
    try {
      await open();
      await select(SEND);
      expect(pill()).toEqual(["Event", "Card"]);
    } finally { fx.collab = undefined; }
  });
  it("goes when the words are let go of", async () => {
    await open();
    await select(SEND);
    await act(async () => { getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); });
    await flush(45);
    expect(host.querySelector(".pass-pill")).toBeNull();
  });
  it("is not offered for a PDF picked from the computer", async () => {
    const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
    Object.defineProperty(input, "files", { configurable: true, value: [new File([must(fx.disk.get(PATH)) as Uint8Array<ArrayBuffer>], "mine.pdf", { type: "application/pdf" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await ready();
    await select(SEND);
    expect(host.querySelector(".pass-pill")).toBeNull();
  });
  it("holds Study's Excerpt button too, so only one thing floats, and E still excerpts", async () => {
    fx.settings = { labsPassOn: true, labsStudy: true };
    await tell("settings", fx.settings);
    await open();
    await select(SEND);
    expect(pill()).toEqual(["ExcerptE", "Task", "Event", "Card"]);
    expect(host.querySelector(".excerpt-chip")).toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true })); });
    await flush();
    expect(host.querySelector(".side.study")).not.toBeNull();
    // With none of the three apps here, Excerpt stands alone as before.
    fx.here = [];
    await tell("visibility", true);
    await select(CALL);
    expect(host.querySelector(".pass-pill")).toBeNull();
    expect(host.querySelector(".excerpt-chip")).not.toBeNull();
  });
});

describe("beside the other tools", () => {
  it("one thing floats by the words, and the ribbon of Read to here stands back while a slip or a mark's card is open", async () => {
    await import("../src/sitting/Sitting");
    fx.disk.set(PATH, synthPdf([...PAGES, ...Array.from({ length: 6 }, (_, i) => [`More about part ${i + 3}.`])].map((lines) => ({ lines }))));
    fx.settings = Object.fromEntries(["PassOn", "Study", "ReadTo", "PaperTag", "ReviewMarks", "TeamMarks", "PhonePresent", "Terms", "References", "CopyTable"].map((k) => [`labs${k}`, true]));
    await tell("settings", fx.settings);
    keep(mark({}));
    await open();
    const ribbon = () => host.querySelector(".sit-ribbon");
    await vi.waitFor(() => expect(ribbon()).not.toBeNull());
    await select(SEND);
    expect([host.querySelectorAll(".pass-pill").length, host.querySelectorAll(".excerpt-chip").length]).toEqual([1, 0]);
    expect(ribbon()).not.toBeNull();
    await press(byText(".pass-pill", "Task"));
    expect([!!slip(), !!host.querySelector(".pass-pill"), ribbon()]).toEqual([true, false, null]);
    await press(host.querySelector('[aria-label="Close without adding"]'));
    expect(ribbon()).not.toBeNull();
    await press(host.querySelector(".pass-note"));
    expect([!!document.querySelector(".pass-card"), ribbon()]).toEqual([true, null]);
    await press(byText('[role="dialog"]', "Take this mark off the page"));
    expect(ribbon()).not.toBeNull();
    // Notes is asked whether it can compare in a table, with nothing of the PDF in the question (src/notebook/readingTable.tsx).
    expect(fx.calls.filter((c) => !c.id.endsWith("list.v1"))).toEqual([{ id: "notes.beside.find.v1", input: {} }]);
  });
  it("all of it waits while a form is filled in, whose pages are for writing on", async () => {
    await import("../src/sitting/Sitting");
    fx.disk.set(PATH, synthPdf([...PAGES, ...Array.from({ length: 6 }, (_, i) => [`More about part ${i + 3}.`])].map((lines) => ({ lines }))));
    fx.settings = { labsPassOn: true, labsReadTo: true, labsFillSign: true };
    await tell("settings", fx.settings);
    keep(mark({}));
    await open();
    await vi.waitFor(() => expect([notes().length, !!host.querySelector(".sit-ribbon")]).toEqual([1, true]));
    await press(host.querySelector('button[aria-label="More"]'));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => words(b) === "Fill in and sign"));
    await vi.waitFor(() => expect(host.querySelector(".fill-bar")).not.toBeNull(), { timeout: 8000 });
    await select(SEND);
    expect([notes().length, host.querySelector(".sit"), host.querySelector(".pass-pill")]).toEqual([0, null, null]);
    fx.settings = { labsPassOn: true, labsReadTo: true };
    await tell("settings", fx.settings);
    await vi.waitFor(() => expect([notes().length, !!host.querySelector(".sit-ribbon")]).toEqual([1, true]));
  });
});

describe("what leaves the Reader", () => {
  it("a task: only on the press, with its title, day, the PDF's name and page, and never the path", async () => {
    await open();
    await select(SEND);
    await press(byText(".pass-pill", "Task"));
    expect(host.querySelector(".pass-pill")).toBeNull();
    expect(field("title").value).toBe("Send the report to Asha by 12 March 2099");
    expect(field("due").value).toBe("2099-03-12");
    expect(words(must(slip()))).toContain("Add to your board");
    expect(words(must(slip()))).toContain("Only you see it");
    // The words it is about keep a pencil line while the slip is open.
    expect(host.querySelectorAll(".pass-pen g[data-draft] path")).toHaveLength(1);
    expect(fx.calls).toEqual([]);
    await type("title", "Send Asha the report");
    await submit();
    expect(fx.calls).toEqual([{ id: "teamboard.task.create.v1", input: { title: "Send Asha the report", notes: expect.stringMatching(/^From “[^”]+”, page 1\n\nSend the report to Asha by 12 March 2099\.$/), due: "2099-03-12" } }]);
    expect(JSON.stringify(fx.calls)).not.toMatch(/secret plans|legal/);
    expect(slip()).toBeNull();
    // The page shows it: a loop round the words, and where it stands, from Board's own answer.
    await vi.waitFor(() => expect(notes()).toEqual(["Task · To do"]));
    expect(rings()).toBe(1);
    expect(kept()).toEqual([expect.objectContaining({ kind: "task", page: 1, quote: SEND, title: "Send Asha the report", item: "tsk_1", board: "" })]);
    expect(fx.toasts).toEqual([{ text: "Added to Board", action: "Open" }]); // Board has no safe way back, so none is offered
  });
  it("on a team's board it says that everyone there can see it", async () => {
    fx.context = { account: "acme", org: "acme/o", workspace: "acme/w", project: "p1" };
    await tell("context", fx.context);
    await open();
    await select(CALL);
    await press(byText(".pass-pill", "Task"));
    expect(words(must(slip()))).toContain("Add to the team board");
    expect(words(must(slip()))).toContain("Everyone there can see it");
    expect(field("due").value).toBe("");
    await submit();
    expect(must(made("teamboard.task.create.v1")[0]).input).toEqual({ title: "Call the notary about the lease", notes: expect.stringMatching(/^From “[^”]+”, page 2\n\nCall the notary about the lease\.$/) });
    expect(readMarks(fx.kv.get(passKey("acme/w", PATH)))[0]).toMatchObject({ board: "p1", page: 2 });
  });
  it("an event: the day from the words, for this mark, with a way back that Schedule offers", async () => {
    await open();
    await select(SEND);
    await press(byText(".pass-pill", "Event"));
    expect([field("day").value, field("time").value]).toEqual(["2099-03-12", "09:00"]);
    expect(made("schedule.time.open.v1")).toEqual([]); // the words gave the day, so nothing is asked
    await submit();
    const [mine] = kept();
    expect(fx.calls).toEqual([{ id: "schedule.event.create.v1", input: {
      title: "Send the report to Asha by 12 March 2099", date: "2099-03-12", time: "09:00", minutes: 30, notes: expect.stringMatching(/^Send the report to Asha by 12 March 2099\.\n\n“[^”]+”, page 1$/),
      about: { app: "dev.mini.reader", task: `pass:${must(mine).id}`, title: "Send the report to Asha by 12 March 2099" },
    } }]);
    expect(notes()).toEqual(["Event · Thu, Mar 12, 9:00 AM"]);
    expect(fx.toasts).toEqual([{ text: "Added to Schedule, Thu, Mar 12, 9:00 AM", action: "Undo" }]);
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    await flush();
    expect(made("schedule.event.undo.v1").map((c) => c.input)).toEqual([{ id: "ev1", version: 3 }]);
    expect(kept()).toEqual([]);
    expect(notes()).toEqual([]);
    expect(fx.toasts.at(-1)).toEqual({ text: "Taken off your schedule" });
    // Once only.
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    expect(made("schedule.event.undo.v1")).toHaveLength(1);
  });
  it("an event with no day in its words: Schedule's next open times to choose from, and no adding without one", async () => {
    await open();
    await select(CALL);
    await press(byText(".pass-pill", "Event"));
    expect(fx.calls).toEqual([{ id: "schedule.time.open.v1", input: { minutes: 30, limit: 3 } }]);
    await submit();
    expect(say()).toBe("Pick a day and a time.");
    expect(made("schedule.event.create.v1")).toEqual([]);
    const chips = buttons(".pass-times");
    expect(chips.map(words)).toEqual(["Thu, Jan 8, 10:00 AM", "Thu, Jan 8, 2:00 PM"]);
    await press(chips[1]);
    expect([field("day").value, field("time").value]).toEqual(["2099-01-08", "14:00"]);
    await submit();
    expect(must(made("schedule.event.create.v1")[0]).input).toMatchObject({ date: "2099-01-08", time: "14:00" });
  });
  it("a card: its two sides and nothing else, with a way to its deck and none that deletes it", async () => {
    await open();
    await select("Escrow means money held by a third party.");
    await press(byText(".pass-pill", "Card"));
    expect(field("front").value).toBe("Escrow");
    await submit();
    expect(fx.calls).toEqual([{ id: "flashcards.cards.add.v1", input: { front: "Escrow", back: "Escrow means money held by a third party." } }]);
    expect(notes()).toEqual(["Card"]);
    expect(fx.toasts).toEqual([{ text: "Added to Law", action: "Open" }]);
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    expect(fx.opened).toEqual([]);
    await tell("command", { name: "toast.action", args: { action: "Open" } });
    expect(fx.opened).toEqual([{ app: "dev.mini.flashcards", view: "main", params: { deck: "d1" } }]);
    expect(fx.calls).toHaveLength(1);
    expect(kept()).toHaveLength(1);
  });
  it("a card with no term asks for its front", async () => {
    await open();
    await select(CALL);
    await press(byText(".pass-pill", "Card"));
    await submit();
    expect(say()).toBe("Write a question or a word for the front.");
    expect(fx.calls).toEqual([]);
  });
  it("the title takes the keyboard once the slip can be seen: a browser gives none to what is hidden", async () => {
    const seen: string[] = [], focus = HTMLElement.prototype.focus;
    const spy = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, o?: FocusOptions) { if (this.getAttribute("name") === "title") seen.push(slip()?.style.visibility ?? ""); focus.call(this, o); });
    await open();
    await select(PAGES[0]?.[1] as string);
    await press(byText(".pass-pill", "Task"));
    spy.mockRestore();
    expect(seen).toEqual([""]);
    expect(document.activeElement).toBe(field("title"));
  });
  it("Escape puts the slip away, and nothing was sent or kept", async () => {
    await open();
    await select(SEND);
    await press(byText(".pass-pill", "Task"));
    expect(document.activeElement).toBe(field("title"));
    await act(async () => { field("title").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(slip()).toBeNull();
    expect(fx.calls).toEqual([]);
    expect(kept()).toEqual([]);
    expect(host.querySelector(".pass-pens path")).toBeNull();
    // Also with the keyboard back on the page.
    await select(SEND);
    await press(byText(".pass-pill", "Task"));
    await act(async () => { must(host.querySelector("main")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(slip()).toBeNull();
  });
});

describe("when the other app does not do it", () => {
  const start = async (answer: (input: Record<string, unknown>, opts: Opts) => unknown) => {
    fx.answers["teamboard.task.create.v1"] = answer;
    await open();
    await select(SEND);
    await press(byText(".pass-pill", "Task"));
    await submit();
  };
  it("says why in one sentence, keeps the slip, and can be tried again", async () => {
    await start(() => { throw Object.assign(new Error("You can only look at this board."), { code: "forbidden" }); });
    expect(say()).toBe("Board did not add it. You can only look at this board.");
    expect(kept()).toEqual([]);
    fx.answers["teamboard.task.create.v1"] = () => { throw Object.assign(new Error("no"), { code: "denied" }); };
    await submit();
    expect(say()).toBe("Reader was not allowed to add this to Board. Nothing was added.");
    fx.answers["teamboard.task.create.v1"] = () => "<b>ok</b>";
    await submit();
    expect(say()).toBe("Board answered something Reader could not read. Look there before you add it again.");
    fx.answers["teamboard.task.create.v1"] = () => ({ task: { id: "tsk_1", column: "To do" } });
    await submit();
    expect(slip()).toBeNull();
    expect(kept()).toHaveLength(1);
  });
  it("waits for an approval in Mini, and closing the slip gives it up", async () => {
    let signal: AbortSignal | undefined;
    await start((_, opts) => { opts.onPending?.("r1"); signal = opts.signal; return new Promise((_r, no) => { opts.signal?.addEventListener("abort", () => no(Object.assign(new Error("Cancelled"), { code: "timeout" }))); }); });
    expect(say()).toBe("Waiting for your approval in Mini.");
    await press(host.querySelector('.pass-slip [aria-label="Close without adding"]'));
    expect(signal?.aborted).toBe(true);
    expect(kept()).toEqual([]);
    expect(notes()).toEqual([]);
  });
  it("says so after a long wait, and still shows what a late answer made", async () => {
    let answer: (v: unknown) => void = () => {};
    fx.answers["teamboard.task.create.v1"] = () => new Promise((r) => { answer = r; });
    await open();
    await select(SEND);
    await press(byText(".pass-pill", "Task"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => { must(slip()).requestSubmit(); });
    await act(async () => { vi.advanceTimersByTime(LATE_MS + 10); });
    vi.useRealTimers();
    expect(say()).toBe("Board has not answered yet. Look there before you add it again.");
    await act(async () => { answer({ task: { id: "tsk_1", column: "To do" } }); });
    await flush();
    expect(slip()).toBeNull();
    expect(notes()).toEqual(["Task · To do"]);
  });
  it("another workspace meanwhile: the slip goes, and the mark waits there for the person", async () => {
    let answer: (v: unknown) => void = () => {};
    await start(() => new Promise((r) => { answer = r; }));
    fx.context = { workspace: "ws-b" };
    await tell("context", fx.context);
    await flush();
    expect(slip()).toBeNull();
    await act(async () => { answer({ task: { id: "tsk_1", column: "To do" } }); });
    await flush();
    expect([...fx.kv.keys()].filter((k) => k.includes("passon"))).toEqual([]);
    expect(notes()).toEqual([]);
    expect(fx.toasts).toEqual([]);
    fx.context = { workspace: "ws-a" };
    await tell("context", fx.context);
    await flush();
    expect(kept()).toHaveLength(1);
  });
});

describe("what the page shows of what was made", () => {
  const EVENT = { id: "p00000000b1", kind: "event" as const, page: 2, quote: CALL, title: "Call the notary", item: "ev1", board: undefined, start: "2099-01-08T10:00", end: "2099-01-08T10:30" };
  it("asks each app once, only about these marks, and says where they stand now", async () => {
    keep(mark({}), mark({ id: "p00000000a2", item: "tsk_other", board: "p9", quote: "Late reports cost extra." }), mark(EVENT));
    fx.answers["teamboard.tasks.list.v1"] = () => ({ board: { columns: COLUMNS }, tasks: [{ id: "tsk_1", title: "Send it", column: "Done", columnId: "done" }] });
    fx.answers["schedule.about.list.v1"] = () => ({ events: [{ task: "pass:p00000000b1", eventId: "ev1", start: "2099-01-09T14:00", end: "2099-01-09T14:30" }] });
    await open();
    await vi.waitFor(() => expect(notes()).toEqual(["Task · Done", "Task", "Event · Fri, Jan 9, 2:00 PM"]));
    expect(fx.calls).toEqual([{ id: "teamboard.tasks.list.v1", input: { limit: 500 } }, { id: "schedule.about.list.v1", input: { app: "dev.mini.reader", tasks: ["pass:p00000000b1"] } }]);
    // Done: the loop ends with a tick.
    expect(host.querySelectorAll(".pass-pen .pass-tick")).toHaveLength(1);
    // Nothing is drawn on again: these were not just made.
    expect(host.querySelector("[data-fresh]")).toBeNull();
  });
  it("asks again when the Reader comes back into sight, and leaves the kind's word alone without an answer", async () => {
    keep(mark({}));
    await open();
    await vi.waitFor(() => expect(notes()).toEqual(["Task · Doing"]));
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    fx.answers["teamboard.tasks.list.v1"] = () => ({ board: { columns: COLUMNS }, tasks: [] });
    await tell("visibility", true);
    await flush();
    expect(notes()).toEqual(["Task · no longer on the board"]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    fx.answers["teamboard.tasks.list.v1"] = () => { throw new Error("off"); };
    await tell("visibility", true);
    await flush();
    expect(notes()).toEqual(["Task"]);
    expect(made("teamboard.tasks.list.v1")).toHaveLength(3);
  });
  it("asks again when the Reader takes the keyboard back from a pane beside it, where the task may have been moved", async () => {
    keep(mark({}));
    await open();
    expect(notes()).toEqual(["Task · Doing"]);
    const asked = made("teamboard.tasks.list.v1").length, focus = () => act(async () => { window.dispatchEvent(new Event("focus")); });
    fx.answers["teamboard.tasks.list.v1"] = () => ({ board: { columns: COLUMNS }, tasks: [{ id: "tsk_1", title: "Send it", column: "Done", columnId: "done", status: "done" }] });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await focus(); await focus(); await flush();
    expect(notes()).toEqual(["Task · Done"]);
    expect(made("teamboard.tasks.list.v1")).toHaveLength(asked + 1);
  });
  it("words that are gone have their note at the top of the page and no stroke, and words that moved are found", async () => {
    keep(mark({ quote: "Nobody wrote these words anywhere at all" }), mark({ ...EVENT, page: 1 }));
    await open();
    await vi.waitFor(() => expect(notes('.page[data-page="1"]')).toEqual(["Task · Doing"]));
    await vi.waitFor(() => expect(notes('.page[data-page="2"]')).toHaveLength(1));
    expect(host.querySelectorAll('.page[data-page="1"] .pass-pen path')).toHaveLength(0);
    expect(host.querySelectorAll('.page[data-page="2"] .pass-pen path')).toHaveLength(1);
    expect(host.querySelector<HTMLElement>('.page[data-page="1"] .pass-note')?.style.top).toBe("0.5%");
  });
  it("a note opens a card: its title now, where it stands, its app, and taking the mark off with a way back", async () => {
    keep(mark({}), mark({ id: "p00000000a2", quote: "Late reports cost extra.", item: "tsk_2" }));
    fx.answers["teamboard.tasks.list.v1"] = () => ({ board: { columns: COLUMNS }, tasks: ["tsk_1", "tsk_2"].map((id) => ({ id, title: "Send it", column: "Doing", columnId: "doing" })) });
    await open();
    await vi.waitFor(() => expect(notes()).toHaveLength(2));
    const first = must(host.querySelector<HTMLElement>(".pass-note"));
    expect(first.getAttribute("aria-label")).toBe("Task · Doing: “Send it”");
    await press(first);
    const card = () => document.querySelector<HTMLElement>(".pass-card")?.closest<HTMLElement>('[role="dialog"]');
    expect(words(must(card()))).toContain("Send itTask · Doing");
    expect(words(must(card()))).toContain("The task itself stays in Board.");
    await press([...must(card()).querySelectorAll("button")].find((b) => words(b) === "Open in Board"));
    expect(fx.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } }]);
    // A plain click on the ringed words opens it as well.
    await act(async () => { must(host.querySelector(".page span")).dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 130, clientY: 125 })); });
    await flush();
    await press([...must(card()).querySelectorAll("button")].find((b) => words(b) === "Take this mark off the page"));
    expect(kept().map((m) => m.id)).toEqual(["p00000000a2"]);
    expect(notes()).toHaveLength(1);
    expect(fx.toasts.at(-1)).toEqual({ text: "Mark taken off the page. The task stays in Board", action: "Undo" });
    expect(fx.calls.filter((c) => !c.id.endsWith("list.v1"))).toEqual([]); // nothing was told to Board
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    await flush();
    expect(kept().map((m) => m.id)).toEqual(["p00000000a1", "p00000000a2"]);
  });
  it("shows the same in the reading view, before the paragraph, and offers the pill there", async () => {
    keep(mark({}));
    await open();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(host.querySelector(".reflow")).not.toBeNull(), { timeout: 8000 });
    await vi.waitFor(() => expect(notes(".reflow")).toEqual(["Task · Doing"]));
    expect(host.querySelector(".pass-side")?.nextElementSibling?.textContent).toContain("Send the report");
    expect(host.querySelectorAll(".rpage > .pass-pens .pass-pen path").length).toBeGreaterThan(0);
    await select(CALL, 0, 15, ".reflow");
    expect(pill()).toEqual(["Task", "Event", "Card"]);
    await press(byText(".pass-pill", "Task"));
    await submit();
    expect(kept().at(-1)).toMatchObject({ page: 2, quote: "Call the notary" });
    await vi.waitFor(() => expect(notes(".reflow")).toHaveLength(2));
  });
  it("More has one row for them, which goes from one to the next", async () => {
    await open();
    await press(host.querySelector('button[aria-label="More"]'));
    const row = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => words(b) === "Made from this PDF");
    expect(row()).toBeUndefined();
    await act(async () => { render(null, host); });
    keep(mark(EVENT), mark({}));
    await act(async () => { render(<App />, host); });
    await open();
    for (const text of [SEND, CALL, SEND]) {
      await press(host.querySelector('button[aria-label="More"]'));
      await press(row());
      expect(fx.shown.at(-1)).toMatchObject({ text });
    }
  });
});

describe("back from Schedule", () => {
  it("opens the PDF at the words, says calmly when there is no mark, and leaves other ids alone", async () => {
    keep(mark({}), mark({ id: "p00000000b1", kind: "event", page: 2, quote: CALL }));
    await tell("params", { task: "pass:p00000000b1" });
    await ready();
    await vi.waitFor(() => expect(fx.shown.at(-1)).toMatchObject({ page: 2, text: CALL }));
    expect(notes()).toHaveLength(2);
    const last = fx.shown.at(-1);
    await tell("params", { task: "pass:pzzzzzzzzzz" });
    await flush();
    expect(fx.toasts.at(-1)?.text).toBe("Reader has no mark for these words on this computer any more. Open the PDF to look for them.");
    const said = fx.toasts.length;
    await tell("params", { task: "other:1" });
    await flush();
    expect(fx.toasts).toHaveLength(said);
    expect(fx.shown.at(-1)).toEqual(last);
  });
  it("with the switch off it reads nothing and says where to turn it on", async () => {
    fx.settings = {};
    await tell("settings", fx.settings);
    keep(mark({}));
    fx.kvReads.length = 0;
    await tell("params", { task: "pass:p00000000a1" });
    await flush();
    expect(fx.toasts.at(-1)?.text).toMatch(/Turn on “Turn words into a task, event or card” in Settings › Advanced › Labs/);
    expect(fx.kvReads).toEqual([]);
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("idle");
  });
});

it("draws hostile words and answers as words", async () => {
  keep(mark({ title: "<img src=x onerror=alert(1)>" }));
  fx.answers["teamboard.tasks.list.v1"] = () => ({ board: { columns: COLUMNS }, tasks: [{ id: "tsk_1", title: "<img src=x>", column: "<svg onload=1>", columnId: "doing" }] });
  await open();
  await vi.waitFor(() => expect(notes()).toEqual(["Task · <svg onload=1>"]));
  await press(host.querySelector(".pass-note"));
  expect(document.querySelector("img, svg[onload]")).toBeNull();
});
