// @vitest-environment happy-dom
// Keep a PDF's dates (Labs: `labsKeepDates`) in the whole Reader: a day circled in the list, its ring on the page, the start
// screen's line, the way back from Schedule, and a duty made a task. A real PDF through the real engine; the drawn pages and the
// host are stand-ins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { datesKey, readDates, writeDates, type KeptDate } from "../src/dates/model";
import { passKey, readMarks } from "../src/passon/model";
import type { PdfDocument } from "../src/pdf";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

type Heard = (data: never) => void;
type Opts = { signal?: AbortSignal; onPending?: (id: string) => void };
const fx = vi.hoisted(() => ({
  context: { workspace: "ws-a" } as Record<string, string>, settings: {} as Record<string, unknown>,
  on: new Map<string, Set<Heard>>(), disk: new Map<string, Uint8Array>(), kv: new Map<string, unknown>(), kvReads: [] as string[],
  here: [] as string[], lists: 0, calls: [] as { id: string; input: Record<string, unknown> }[], answers: {} as Record<string, (input: Record<string, unknown>, opts: Opts) => unknown>,
  toasts: [] as { text: string; action?: string }[], opened: [] as unknown[], shown: [] as unknown[], refuse: false,
}));
vi.mock("@mini/sdk", async (load) => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const guard = (ws?: string) => { if (ws !== undefined && ws !== fx.context.workspace) throw new Error("another workspace"); };
  return {
    ...(await import("../../../sdk/js/src/source")), MiniApiError: (await load<typeof import("@mini/sdk")>()).MiniApiError,
    mini: {
      get context() { return fx.context; }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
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
        set: async (k: string, v: unknown, ws?: string) => { guard(ws); if (fx.refuse) throw new Error("disk full"); fx.kv.set(k, structuredClone(v)); },
        getPrefix: async (prefix: string) => { fx.kvReads.push(prefix); return [...fx.kv].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })); },
      },
      sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
const PAGES = [["The notice period ends on 31 March 2099.", "The Tenant must keep the garden tidy.", "Signed on 1 May 2020."], ["Rent is reviewed in June 2098.", "Then rest."]];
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

const BOARD = ["teamboard.task.create.v1", "teamboard.tasks.list.v1"], SCHEDULE = ["schedule.event.create.v1", "schedule.about.list.v1"];
const PATH = "legal/secret plans/lease.pdf", KEY = datesKey("ws-a"), ENDS = "The notice period ends on 31 March 2099.", DUTY = "The Tenant must keep the garden tidy.";
const host = document.createElement("div");
const must = <T,>(x: T | null | undefined, what = "a value"): T => { if (x == null) throw new Error(`expected ${what}`); return x; };
const flush = async (ms = 10) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const tell = (name: string, data: unknown) => act(async () => { for (const cb of [...fx.on.get(name) ?? []]) cb(data as never); });
const ready = async () => { await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 }); await flush(); };
const open = async (path = PATH) => { await tell("params", { path }); await ready(); };
const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: Element | null | undefined) => { await act(async () => { must(el as HTMLElement).click(); }); await flush(); };
const menu = async () => { if (!document.querySelector('[role="menuitem"]')) await press(host.querySelector('button[aria-label="More"]')); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]; };
const row = (all: HTMLElement[], name: string) => all.find((b) => words(b) === name);
/** The list of dates, opened from More. */
const list = async () => { await press(must(row(await menu(), "Dates, amounts and duties"), "the row in More")); await vi.waitFor(() => expect(host.querySelector(".fact")).not.toBeNull()); };
const tab = (name: string) => press([...host.querySelectorAll(".side.labs [role='tab'], .side.labs .labs-top button")].find((b) => words(b).startsWith(name)));
const leaves = () => [...host.querySelectorAll<HTMLElement>(".date-leaf")];
const leaf = () => must(leaves()[0], "a day to circle");
const chip = (name: string) => must([...host.querySelectorAll<HTMLElement>(".date-more .chip")].find((b) => words(b) === name), name);
const label = () => must(host.querySelector<HTMLInputElement>(".date-label"), "the words for it");
const kept = () => readDates(fx.kv.get(KEY)).items;
const keep = (...items: KeptDate[]) => { fx.kv.set(KEY, writeDates({ told: true, items })); };
const day = (inDays: number) => { const t = new Date(); return new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate() + inDays)).toISOString().slice(0, 10); };
const date = (over: Partial<KeptDate> = {}): KeptDate => ({ id: "d0000000001", path: PATH, pdf: "Tenancy agreement", page: 1, quote: ENDS, mark: [26, 39], nth: 0, day: "2099-03-31", label: "Notice period ends", at: 1, ...over });
const rings = () => [...host.querySelectorAll('.stage .pass-pen g[data-kind="event"]')].filter((g) => g.querySelector("path"));
const duty = () => host.querySelector<HTMLElement>(".fact .fact-also .fact-page");
const slip = () => host.querySelector<HTMLFormElement>(".pass-slip");
const restart = async (settings: Record<string, unknown>) => { await act(async () => { render(null, host); }); fx.settings = settings; fx.kvReads.length = 0; fx.lists = 0; await act(async () => { render(<App />, host); }); await flush(); };

beforeAll(async () => {
  await Promise.all([import("../src/passon/PassOn"), import("../src/dates/KeptDates"), import("../src/labs/LabPanels")]);
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.context = { workspace: "ws-a" }; fx.settings = { labsKeepDates: true }; fx.kv.clear(); fx.disk.clear(); fx.on.clear(); fx.refuse = false;
  fx.here = [...BOARD, ...SCHEDULE]; fx.lists = 0;
  fx.answers = { "teamboard.task.create.v1": () => ({ task: { id: "tsk_1", column: "To do" } }), "teamboard.tasks.list.v1": () => ({ board: { columns: [{ id: "todo", name: "To do" }] }, tasks: [] }) };
  for (const some of [fx.calls, fx.toasts, fx.opened, fx.shown, fx.kvReads]) some.length = 0;
  fx.disk.set(PATH, synthPdf(PAGES.map((lines) => ({ lines }))));
  // Lines 20 px apart from 100 px down and 6 px a letter, in a page of 600 by 800.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.matches(".page, .rpage, .reader") ? new DOMRect(0, 0, 600, 800) : this.matches("span[data-line]") ? new DOMRect(100, 100, 400, 16) : new DOMRect(0, 0, 0, 0); });
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const line = Math.max(0, PAGES.flat().findIndex((l) => this.startContainer.textContent?.includes(l)));
    return [new DOMRect(100 + this.startOffset * 6, 100 + line * 20, Math.max(0, this.endOffset - this.startOffset) * 6, 16)] as unknown as DOMRectList;
  });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => {
  fx.context = { workspace: "ws-a" };
  if (host.querySelector(".reader")?.getAttribute("data-status") === "ready") await press(row(await menu(), "Close PDF"));
  await act(async () => { render(null, host); });
  host.remove(); vi.restoreAllMocks();
});

describe("the switch", () => {
  it("off: nothing is read, asked or drawn, whatever was kept", async () => {
    await restart({ labsKeyFacts: true });
    keep(date(), date({ id: "d0000000002", day: day(2) }));
    await open();
    await list();
    expect(host.querySelector("[class^='date-'], [class*=' date-'], .stage .pass-pen")).toBeNull();
    expect(fx.kvReads.filter((k) => /dates|passon/.test(k))).toEqual([]);
    expect([fx.lists, fx.calls]).toEqual([0, []]);
    await tell("params", { task: "date:d0000000001" });
    expect(fx.toasts.at(-1)?.text).toContain("which is off");
  });
  it("brings the list of dates along, and goes with all it drew when it is turned off", async () => {
    keep(date());
    await open();
    await vi.waitFor(() => expect(rings()).toHaveLength(1));
    fx.settings = {};
    await tell("settings", fx.settings);
    await flush();
    expect(rings()).toHaveLength(0);
    expect(row(await menu(), "Dates, amounts and duties")).toBeUndefined();
  });
});

describe("a day in the list", () => {
  it("is circled with one press: kept on this device, ringed on the page, and asked of no app", async () => {
    await open();
    await list();
    // One day is certain and ahead: a month and a day long past have no leaf.
    expect(leaves().map(words)).toEqual(["Mar31"]);
    expect([leaf().getAttribute("aria-label"), leaf().getAttribute("aria-pressed")]).toEqual(["Keep 31 March 2099", "false"]);
    expect(words(must(host.querySelector(".side.labs")))).toContain("Circle a day to keep it.");
    await press(leaf());
    expect(leaf().getAttribute("aria-pressed")).toBe("true");
    expect(kept()).toEqual([{ ...date(), id: expect.stringMatching(/^d[a-z0-9]{10}$/), pdf: "lease", at: expect.any(Number) }]);
    expect(label().value).toBe("Notice period ends");
    // Round the date's own words, not the whole sentence: 13 letters of 6 px, from the 26th.
    const d = must(rings()[0]?.querySelector("path")?.getAttribute("d")), xs = [...d.matchAll(/([\d.]+) [\d.]+(?=C|$)/g)].map((m) => Number(m[1]));
    expect([Math.round(Math.min(...xs) / 10), Math.round(Math.max(...xs) / 10)]).toEqual([25, 34]);
    // No note in the margin, and nothing left the Reader.
    expect(host.querySelector(".stage .pass-note")).toBeNull();
    expect(fx.calls).toEqual([]);
  });
  it("says once where it can show, with a way to Schedule when that is here", async () => {
    await open();
    await list();
    await press(leaf());
    expect(fx.toasts).toEqual([{ text: "Kept. Schedule can show this: More › Dates from your apps (Labs)", action: "Open Schedule" }]);
    await tell("command", { name: "toast.action", args: { action: "Open Schedule" } });
    expect(fx.opened).toEqual([{ app: "dev.mini.schedule", view: "main" }]);
    await press(leaf());
    await press(leaf());
    expect(fx.toasts.filter((t) => t.text.startsWith("Kept"))).toHaveLength(1);
  });
  it("names no app that is not here", async () => {
    fx.here = [];
    await open();
    await list();
    await press(leaf());
    expect(fx.toasts).toEqual([{ text: "Kept. In its last week it shows on Reader’s start screen." }]);
  });
  it("is let go of with a second press, and Undo brings the person's words back", async () => {
    keep(date({ label: "Tell the landlord", week: true }));
    await open();
    await list();
    await press(leaf());
    expect([kept(), rings(), host.querySelector(".date-label")]).toEqual([[], [], null]);
    const said = must(fx.toasts.at(-1));
    expect(said).toEqual({ text: "Not kept any more: Tell the landlord", action: "Undo" });
    await tell("command", { name: "toast.action", args: { action: said.action } });
    await flush();
    expect(kept()).toEqual([date({ label: "Tell the landlord", week: true })]);
    expect(label().value).toBe("Tell the landlord");
  });
  it("has its words changed in place: Enter keeps them, Escape and an empty line do not", async () => {
    keep(date());
    await open();
    await list();
    const type = (v: string, key: string) => act(async () => { const f = label(); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }).then(() => act(async () => { label().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); })).then(() => flush());
    await type("Give notice", "Enter");
    expect(kept()[0]?.label).toBe("Give notice");
    await type("Something else", "Escape");
    expect([label().value, kept()[0]?.label, !!host.querySelector(".side.labs")]).toEqual(["Give notice", "Give notice", true]);
    await type("  ", "Enter");
    expect([label().value, kept()[0]?.label]).toEqual(["Give notice", "Give notice"]);
  });
  it("takes a day a week before, and a tick that the page shows too", async () => {
    keep(date());
    await open();
    await list();
    await press(chip("Also a week before"));
    expect(kept()[0]?.week).toBe(true);
    await press(chip("Done"));
    expect(kept()[0]?.done).toBe(true);
    await vi.waitFor(() => expect(rings()[0]?.querySelector(".pass-tick")).not.toBeNull());
    expect(leaf().querySelector(".date-tick")).not.toBeNull();
  });
  it("stays as passed once its day is over, and one whose words are gone can still be let go of", async () => {
    keep(date({ id: "d0000000003", day: "2020-05-01", quote: "Signed on 1 May 2020.", mark: [10, 20], label: "Signed" }), date({ id: "d0000000004", day: "2090-01-02", quote: "Gone from here on 2 January 2090.", mark: [18, 32], label: "Old clause" }));
    await open();
    await list();
    expect(leaves().map((l) => [words(l), l.dataset.past === ""])).toEqual([["Mar31", false], ["May1", true], ["Jan2", false]]);
    expect(words(must(host.querySelector(".date-missing")))).toContain("not in this PDF any more");
    await vi.waitFor(() => expect(rings()).toHaveLength(1));
    await press(leaves()[2]);
    expect(kept().map((d) => d.label)).toEqual(["Signed"]);
  });
  it("is not kept when storage refuses, which is said", async () => {
    await open();
    await list();
    fx.refuse = true;
    await press(leaf());
    expect(leaf().getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain("Couldn’t save that on this computer. Try again.");
  });
  it("is not offered for a PDF from the computer, and the list says why", async () => {
    const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
    Object.defineProperty(input, "files", { configurable: true, value: [new File([must(fx.disk.get(PATH)) as Uint8Array<ArrayBuffer>], "mine.pdf", { type: "application/pdf" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await ready();
    await list();
    expect(leaves()).toEqual([]);
    expect(host.textContent).toContain("Dates can be kept from PDFs in your workspace.");
    await tab("Duties");
    expect(duty()).toBeNull();
  });
  it("belongs to its workspace: another one in front shows none, and an Undo from the first is left alone", async () => {
    keep(date());
    await open();
    await list();
    await press(leaf());
    fx.context = { workspace: "ws-b" };
    await tell("context", fx.context);
    await flush();
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    await flush();
    expect(fx.toasts.at(-1)?.text).toBe("That was in another workspace, so it was left as it is.");
    expect(fx.kv.has(datesKey("ws-b"))).toBe(false);
    expect(leaves()).toEqual([]);
  });
});

describe("outside its PDF", () => {
  it("one line on the start screen for the next date of the week ahead, which opens it at the words", async () => {
    keep(date({ day: day(3) }), date({ id: "d0000000002", day: day(5), label: "Later" }), date({ id: "d0000000003", day: day(1), label: "Seen to", done: true }));
    await restart({ labsKeepDates: true });
    await vi.waitFor(() => expect([...host.querySelectorAll(".date-coming")].map((b) => words(must(b.lastElementChild)))).toEqual(["Tenancy agreement: notice period ends in 3 days"]));
    await press(host.querySelector(".date-coming"));
    await ready();
    await vi.waitFor(() => expect(fx.shown.at(-1)).toMatchObject({ page: 1, text: ENDS }));
  });
  it("no line for what is further off or past", async () => {
    keep(date({ day: day(8) }), date({ id: "d0000000002", day: day(-1) }));
    await restart({ labsKeepDates: true });
    expect(host.querySelector(".date-coming")).toBeNull();
  });
  it("Schedule opens it by its id alone, and an id that is not kept is one sentence", async () => {
    keep(date());
    await tell("params", { task: "date:d0000000001" });
    await ready();
    await vi.waitFor(() => expect(fx.shown.at(-1)).toMatchObject({ page: 1, text: ENDS }));
    await tell("params", { task: "date:d0000000009" });
    await flush();
    expect(fx.toasts.at(-1)?.text).toContain("does not keep that date");
  });
  it("what Schedule ticked off shows when the Reader comes back into sight", async () => {
    keep(date());
    await open();
    await list();
    keep(date({ done: true }));
    await tell("visibility", true);
    await flush();
    expect(chip("Done").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("a duty made a task", () => {
  it("goes to Board from the same slip, with this switch alone, and then says where it stands", async () => {
    await open();
    await list();
    await tab("Duties");
    expect(words(must(duty()))).toBe("Make it a task");
    await press(duty());
    expect(fx.calls).toEqual([]);
    expect(must(slip()?.querySelector<HTMLInputElement>('[name="title"]')).value).toBe("The Tenant must keep the garden tidy");
    await act(async () => { must(slip()).requestSubmit(); });
    await flush();
    // All that leaves the Reader: the words, the PDF's name and the page.
    expect(fx.calls).toEqual([{ id: "teamboard.task.create.v1", input: { title: "The Tenant must keep the garden tidy", notes: `From “lease”, page 1\n\n${DUTY}` } }]);
    expect(JSON.stringify(fx.calls)).not.toContain("secret");
    expect(readMarks(fx.kv.get(passKey("ws-a", PATH)))).toMatchObject([{ kind: "task", page: 1, quote: DUTY, item: "tsk_1" }]);
    expect(words(must(duty()))).toBe("Task · To do");
    expect(words(must(host.querySelector(".stage .pass-note")))).toBe("Task · To do");
    await press(duty());
    expect(document.querySelector(".pass-card")).not.toBeNull();
  });
  it("closes with Escape, sends nothing, and gives the focus back to its row", async () => {
    await open();
    await list();
    await tab("Duties");
    await press(duty());
    await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect([slip(), fx.calls, document.activeElement === duty(), !!host.querySelector(".side.labs")]).toEqual([null, [], true, true]);
  });
  it("is not offered without Board, and selected words raise no pill with this switch alone", async () => {
    fx.here = SCHEDULE;
    await tell("visibility", true);
    await open();
    await list();
    await tab("Duties");
    expect(duty()).toBeNull();
    fx.here = [...BOARD, ...SCHEDULE];
    await tell("visibility", true);
    await flush();
    expect(duty()).not.toBeNull();
    const line = must(host.querySelector("span[data-line]")?.firstChild), r = document.createRange();
    r.selectNodeContents(line);
    await act(async () => { const s = must(getSelection()); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("selectionchange")); });
    await flush(45);
    expect(host.querySelector(".pass-pill")).toBeNull();
    getSelection()?.removeAllRanges();
  });
  it("a refusal is one sentence in the slip, and the row still offers it", async () => {
    fx.answers["teamboard.task.create.v1"] = () => { throw Object.assign(new Error("no"), { code: "denied" }); };
    await open();
    await list();
    await tab("Duties");
    await press(duty());
    await act(async () => { must(slip()).requestSubmit(); });
    await flush();
    expect(words(must(slip()))).toContain("Reader was not allowed to add this to Board. Nothing was added.");
    expect(words(must(duty()))).toBe("Make it a task");
  });
});

it("the reading view has the ring too, and no note", async () => {
  keep(date());
  await open();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(host.querySelector(".rpage")).not.toBeNull(), { timeout: 8000 });
  await vi.waitFor(() => expect(host.querySelectorAll('.rpage .pass-pen g[data-kind="event"] path').length).toBe(1));
  expect(host.querySelector(".rpage .pass-note")).toBeNull();
});
