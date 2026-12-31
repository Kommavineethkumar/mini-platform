// @vitest-environment happy-dom
// The library and the reading log in the whole Reader: the way in, the shelf, the changes and their Undo, working on several at once, and a
// PDF that is read, counted and finished. Real PDFs through the real engine and the real worker rules; the drawn pages and the host are stand-ins.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localDay } from "@mini/sdk/days";
import { App } from "../src/App";
import { docKey, KEPT_KEY, RECENT_KEY, type DocRecord } from "../src/core";
import { homeKey } from "../src/home/home";
import { coverKey } from "../src/library/covers";
import { libraryKey, readLibrary, type Library } from "../src/library/model";
import { VIEW_KEY } from "../src/library/store";
import { logPrefix, logSettingsKey, readMonth } from "../src/log/model";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({ listeners: new Map<string, Set<(d: never) => void>>(), disk: new Map<string, Uint8Array>(), kv: new Map<string, unknown>(), toasts: [] as { text: string; action?: string }[], refuse: "" }));
vi.mock("@mini/sdk", async () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\/?/, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const kv = {
    get: async (k: string) => { if (fx.refuse && k.startsWith(fx.refuse)) throw new Error("busy"); return structuredClone(fx.kv.get(k)); },
    set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); },
    delete: async (k: string) => { fx.kv.delete(k); },
    list: async (p = "") => [...fx.kv.keys()].filter((k) => k.startsWith(p)),
    getMany: async (keys: string[]) => Object.fromEntries(keys.filter((k) => fx.kv.has(k)).map((k) => [k, structuredClone(fx.kv.get(k))])),
    getPrefix: async (p: string) => [...fx.kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })),
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(fx.kv.get(k)) !== JSON.stringify(was)) return false; fx.kv.set(k, structuredClone(next)); return true; },
  };
  const cap = async (_c: string, op: string, a: { key: string; keys: string[]; value: unknown; checks: Record<string, unknown>; entries: Record<string, unknown>; deleteKeys?: string[] }) => {
    if (op === "get") return { value: await kv.get(a.key) };
    if (op === "getMany") return { values: await kv.getMany(a.keys) };
    if (op === "compareExchangeMany") { for (const [k, v] of Object.entries(a.entries)) fx.kv.set(k, structuredClone(v)); for (const k of a.deleteKeys ?? []) fx.kv.delete(k); return { swapped: true }; }
    throw new Error(`unexpected ${op}`);
  };
  const ctx = { actor: { kind: "user", id: "me" }, context: { workspace: "ws-a" }, settings: {}, cap };
  return {
    ...(await import("../../../sdk/js/src/source")),
    mini: {
      context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" }, settings: {},
      on: (name: string, cb: (d: never) => void) => { const all = fx.listeners.get(name) ?? new Set(); all.add(cb); fx.listeners.set(name, all); return () => { all.delete(cb); }; },
      handle: () => () => {},
      ui: { setTitle: () => {}, toast: (text: string, action?: string) => { fx.toasts.push({ text, action }); } },
      intents: { initial: () => null, send: async () => ({ ok: true }) },
      typed: () => ({ call: async (id: string, input: unknown) => ((await import("../src/worker")).default as unknown as { actions?: Record<string, (i: unknown, c: unknown) => unknown> } & Record<string, (i: unknown, c: unknown) => unknown>)[id]?.(input, ctx) }),
      cap: async (_c: string, _o: string, a: { path: string; offset: number; length: number }) => { const f = fx.disk.get(strip(a.path)); if (!f) throw gone(); return { content: Buffer.from(f.slice(a.offset, a.offset + a.length)).toString("base64") }; },
      fs: {
        stat: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", exists: true, size: f.byteLength, mtime: 1 }; },
        list: async (p: string) => (strip(p) ? [] : [...fx.disk].map(([name, f]) => ({ name, kind: "file", size: f.byteLength, mtime: 1 }))),
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv, sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return { PageScroller: (props: PageScrollerProps) => {
    useLayoutEffect(() => { const h = { scrollToPage: () => {}, showMark: () => {}, where: () => ({ page: 1, y: 0 }), light: () => {} } as unknown as PageScrollerHandle; props.handle(h); return () => props.handle(null); }, []);
    return <div class="pages" />;
  } };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});


const host = document.createElement("div");
const must = <T,>(x: T | null | undefined, what = "a value"): T => { if (x == null) throw new Error(`expected ${what}`); return x; };
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 8)); }); };
const all = (q: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(q)];
const button = (t: string | RegExp) => all('button, [role="menuitem"]').find((b) => (typeof t === "string" ? b.textContent?.trim() === t || b.getAttribute("aria-label") === t : t.test(b.textContent ?? "")));
const press = async (t: string | RegExp | HTMLElement) => { await act(async () => { must(t instanceof HTMLElement ? t : button(t), `a button ${t}`).click(); }); await flush(); };
const key = async (k: string, more = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(1); };
const emit = async (name: string, d: unknown) => { await act(async () => { for (const f of fx.listeners.get(name) ?? []) f(d as never); }); await flush(); };
const undo = async () => { const last = must(fx.toasts.at(-1)); await emit("command", { name: "toast.action", args: { action: last.action } }); await flush(); };
const books = () => all(".book-open").map((b) => b.dataset.path);
const kept = (): Library => readLibrary(fx.kv.get(libraryKey("ws-a")));
const DAY = 86_400_000, NOW = Date.now();
const rec = (path: string, page: number, pages: number, days = 0, title = path.replace(".pdf", "")): DocRecord => ({ path, title, page, pages, progress: pages > 1 ? (page - 1) / (pages - 1) : 1, updatedAt: NOW - days * DAY });
const have = (...docs: DocRecord[]) => { fx.kv.set(RECENT_KEY, docs.map((d) => d.path)); for (const d of docs) fx.kv.set(docKey(d.path), d); };
const start = async () => { await act(async () => { render(<App />, host); }); await flush(8); };
const library = async () => { await start(); await press(/^Library · /); await vi.waitFor(() => must(document.querySelector(".lib"))); await flush(); };

beforeAll(async () => { const { openPdf } = await import("../src/pdf"); await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy(); await import("../src/worker"); await import("../src/library/Library"); await import("../src/log/Log"); }, 30_000);
beforeEach(() => { fx.kv.clear(); fx.disk.clear(); fx.toasts.length = 0; fx.refuse = ""; document.body.append(host); });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); vi.restoreAllMocks(); });
// A stand-in page has no size, so nothing would ever come into sight.
vi.stubGlobal("IntersectionObserver", undefined);

describe("the way in", () => {
  it("is a quiet button under Continue reading, and the start screen stays as it was until it is pressed", async () => {
    have(rec("lease.pdf", 3, 10), rec("map.pdf", 4, 4, 1));
    await start();
    expect(all(".recent .rt").map((e) => e.textContent)).toEqual(["lease", "map"]);
    expect(document.querySelector(".lib")).toBeNull();
    expect(button(/^Reading log/)).toBeUndefined();
    await press("Library · 2 PDFs");
    expect(books()).toEqual(["lease.pdf", "map.pdf"]);
    expect(document.querySelector(".recent")).toBeNull();
    expect((fx.kv.get(VIEW_KEY) as { open: boolean }).open).toBe(true);
    await press("Back to the start screen");
    expect(all(".recent .rt")).toHaveLength(2);
  });
  it("shows no trace with nothing read yet", async () => {
    await start();
    expect(document.querySelector(".lib-ways")).toBeNull();
  });
  it("opens where it was left, and says so when it could not be read", async () => {
    have(rec("lease.pdf", 3, 10));
    fx.kv.set(VIEW_KEY, { open: true, list: true, sort: "title" });
    fx.refuse = libraryKey("ws-a");
    await start();
    expect(document.body.textContent).toContain("Couldn’t read your library");
    fx.refuse = "";
    await press("Try again");
    expect(document.querySelector('.books[data-as="list"]')).not.toBeNull();
  });
});

describe("the shelf", () => {
  beforeEach(() => have(rec("lease.pdf", 3, 10, 0, "Lease"), rec("map.pdf", 4, 4, 1, "Map"), rec("thesis.pdf", 90, 100, 2, "Thesis"), rec("visa.pdf", 1, 2, 3, "Visa")));
  it("offers the one to go on with, and shows a tab for what there is", async () => {
    await library();
    expect(document.querySelector(".carry-on-title")?.textContent).toBe("Lease");
    expect(all('.lib [role="tab"]').map((t) => t.textContent)).toEqual(["All 4", "Reading 3", "Finished 1"]);
    await press(/^Finished 1/);
    expect(books()).toEqual(["map.pdf"]);
    expect(document.querySelector(".carry-on")).toBeNull();
  });
  it("walks with the arrows as one stop of the Tab key", async () => {
    await library();
    expect(all(".book-open").map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);
    must(all(".book-open")[0]).focus();
    await key("ArrowRight");
    expect((document.activeElement as HTMLElement).dataset.path).toBe("map.pdf");
    await key("End");
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toMatch(/^Visa, Page 1 of 2, read /);
  });
  it("marks one from its menu, and Undo takes it back", async () => {
    await library();
    await press("More for Lease");
    await press("To read");
    expect(kept().items).toMatchObject([{ path: "lease.pdf", status: "next", from: 3 }]);
    expect(fx.toasts.at(-1)).toEqual({ text: "Lease: to read", action: "Undo" });
    expect(document.querySelector('.book[data-flip-key="lease.pdf"]')?.getAttribute("data-status")).toBe("next");
    await undo();
    expect(kept().items).toEqual([]);
    expect(document.querySelector('.book[data-flip-key="lease.pdf"]')?.getAttribute("data-status")).toBe("reading");
  });
  it("puts finished on the person's word in the log too, and takes it out with Undo", async () => {
    await library();
    await press("More for Lease");
    await press("Finished");
    const month = () => readMonth(fx.kv.get(logPrefix("ws-a") + localDay(Date.now()).slice(0, 7)));
    expect(month().done).toMatchObject([{ p: "lease.pdf", t: "Lease", n: 10 }]);
    await undo();
    expect(month().done).toEqual([]);
  });
  it("works on several at once: a new collection for two, then out of the library and back", async () => {
    await library();
    await press("Select");
    await press(must(all(".book-open")[0]));
    await act(async () => { must(all(".book-open")[2]).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    expect(document.querySelector(".pick-count")?.textContent).toBe("3 selected");
    await press(must(all(".book-open")[1]));
    await press("Collection");
    await press("New collection…");
    const field = must(document.querySelector<HTMLInputElement>('[role="dialog"] input'));
    await act(async () => { field.value = "House"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    await press("Make collection");
    expect(kept().collections).toMatchObject([{ name: "House", paths: ["lease.pdf", "thesis.pdf"] }]);
    expect(document.querySelector(".pick-bar")).toBeNull();
    await press("House, 2 PDFs");
    expect(books()).toEqual(["lease.pdf", "thesis.pdf"]);
    await press("Select");
    await press("Select all 2");
    await press("Remove");
    expect(kept().collections[0]?.paths).toEqual([]);
    expect(fx.kv.get(RECENT_KEY)).toEqual(["map.pdf", "visa.pdf"]);
    await undo();
    expect(kept().collections[0]?.paths).toEqual(["lease.pdf", "thesis.pdf"]);
    expect(fx.kv.get(RECENT_KEY)).toEqual(["lease.pdf", "map.pdf", "thesis.pdf", "visa.pdf"]);
    expect((fx.kv.get(docKey("thesis.pdf")) as DocRecord).page).toBe(90);
  });
  it("leaves Select with Escape, back at a book", async () => {
    await library();
    await press("Select");
    must(all(".book-open")[1]).focus();
    await key("a", { ctrlKey: true });
    expect(document.querySelector(".pick-count")?.textContent).toBe("4 selected");
    await key("Escape");
    await flush();
    expect(document.querySelector(".pick-bar")).toBeNull();
    expect((document.activeElement as HTMLElement).className).toContain("book-open");
  });
  it("says when there is no room for another collection, and makes none", async () => {
    fx.kv.set(libraryKey("ws-a"), { v: 1, items: [], collections: Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, name: `Shelf ${i}`, hue: "green", paths: [] })) });
    await library();
    await press("Select"); await press(must(all(".book-open")[0])); await press("Collection"); await press("New collection…");
    const box = must(document.querySelector<HTMLInputElement>('[role="dialog"] input'));
    await act(async () => { box.value = "House"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Make collection");
    expect(document.body.textContent).toContain("You have 60 collections, which is the most.");
    expect(fx.toasts.some((t) => t.text.includes("House"))).toBe(false);
    expect(kept().collections).toHaveLength(60);
  });
  it("removes a collection and leaves its PDFs", async () => {
    fx.kv.set(libraryKey("ws-a"), { v: 1, items: [], collections: [{ id: "c1", name: "House", hue: "green", paths: ["map.pdf"] }] });
    await library();
    await press("House, 1 PDF");
    await press("More for House");
    await press("Remove this collection");
    expect(kept().collections).toEqual([]);
    expect(books()).toHaveLength(4);
    await undo();
    expect(kept().collections).toMatchObject([{ id: "c1", paths: ["map.pdf"] }]);
  });
  it("puts PDFs of the folder aside to read", async () => {
    fx.disk.set("lease.pdf", synthPdf([{ lines: ["Lease."] }]));
    fx.disk.set("later.pdf", synthPdf([{ lines: ["Later."] }]));
    await library();
    await press("More for your library");
    await press("Add PDFs to read…");
    expect(all('[role="dialog"] .mini-check').map((c) => c.textContent)).toEqual(["later"]);
    await press(must(document.querySelector<HTMLElement>('[role="dialog"] input[type="checkbox"]')));
    await press("Add 1 PDF");
    expect(kept().items).toMatchObject([{ path: "later.pdf", title: "later", status: "next" }]);
    expect(books()).toContain("later.pdf");
  });
  it("keeps what was said of a PDF that has another name now", async () => {
    fx.kv.set(libraryKey("ws-a"), { v: 1, items: [], collections: [{ id: "c1", name: "House", hue: "green", paths: ["old.pdf"] }] });
    fx.kv.set(homeKey("ws-a"), { v: 1, pdfs: [], moved: [{ from: "old.pdf", to: "lease.pdf" }], apart: [] });
    await library();
    await press("House, 1 PDF");
    expect(books()).toEqual(["lease.pdf"]);
  });
});

describe("a PDF that is read", () => {
  const words = (n: number) => Array.from({ length: 12 }, (_, i) => `Line ${i} of page ${n} has ten words of its own here.`);
  const PAPER = synthPdf([1, 2, 3].map((n) => ({ lines: words(n) })));
  const openIt = async () => {
    await emit("params", { path: "paper.pdf" });
    await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
    await flush(10);
  };
  const closeIt = async () => { await press("More"); await press(must(all('[role="menuitem"]').find((b) => /Close/.test(b.textContent ?? "")), "Close PDF")); await flush(8); };
  it("is counted page by page, finished at its end, and shows in the log and on the shelf", async () => {
    fx.disk.set("paper.pdf", PAPER);
    await start();
    await openIt();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const read = async (seconds: number) => { now += seconds * 1000; await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); }); await flush(); };
    await read(40);
    await read(40);
    now += 40_000;
    await closeIt();
    const month = readMonth(fx.kv.get(logPrefix("ws-a") + localDay(now).slice(0, 7)));
    expect(month.days[localDay(now).slice(8)]).toMatchObject([{ p: "paper.pdf", n: 3, r: [1, 3] }]);
    expect(must(month.days[localDay(now).slice(8)]?.[0]).ms).toBeGreaterThanOrEqual(110_000);
    expect(month.done).toMatchObject([{ p: "paper.pdf", n: 3 }]);
    expect(fx.kv.get(KEPT_KEY)).toEqual(["paper.pdf"]);
    await press("Reading log · 2 min today");
    expect(document.querySelector(".log-sum")?.textContent).toBe("2 min3 pages");
    expect(all(".log-bar").find((b) => b.getAttribute("aria-label")?.startsWith("Today"))?.getAttribute("aria-label")).toBe("Today, 2 minutes, 3 pages");
    expect(document.querySelector(".log-done .log-title")?.textContent).toBeTruthy();
    await press("Back to the start screen");
  });
  it("is finished once, with what was read of it under the name it had before", async () => {
    fx.disk.set("paper.pdf", PAPER);
    const today = localDay(Date.now()), month = logPrefix("ws-a") + today.slice(0, 7), at = Date.now() + 60_000;
    const row = (p: string, r: number[]) => ({ p, t: "Paper", n: 3, ms: 60_000, r });
    const readTheEnd = async (stored: object) => {
      vi.restoreAllMocks();
      fx.kv.set(month, { v: 1, done: [], ...stored });
      await start();
      have(rec("paper.pdf", 3, 3));
      await openIt();
      vi.spyOn(Date, "now").mockImplementation(() => at);
      await closeIt();
      return readMonth(fx.kv.get(month)).done.map((d) => d.p);
    };
    fx.kv.set(homeKey("ws-a"), { v: 1, pdfs: [], moved: [{ from: "draft.pdf", to: "paper.pdf" }], apart: [] });
    expect(await readTheEnd({ days: { [today.slice(8)]: [row("draft.pdf", [1, 2])] } })).toEqual(["paper.pdf"]);
    await act(async () => { render(null, host); });
    expect(await readTheEnd({ days: { [today.slice(8)]: [row("draft.pdf", [1, 3])] }, done: [{ p: "draft.pdf", t: "Paper", n: 3, at: at - 3 * DAY }] })).toEqual(["draft.pdf"]);
  });
  it.each([["leafed through", {}, 2], ["read with the log off", { off: true }, 60]])("is not counted when it is %s", async (_name, set, seconds) => {
    fx.disk.set("paper.pdf", PAPER);
    fx.kv.set(logSettingsKey("ws-a"), set);
    await start();
    await openIt();
    const at = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => at + seconds * 1000);
    await closeIt();
    expect([...fx.kv.keys()].filter((k) => k.startsWith(logPrefix("ws-a")))).toEqual([]);
  });
});

describe("the log", () => {
  const today = localDay(NOW), key7 = logPrefix("ws-a") + today.slice(0, 7);
  beforeEach(() => { have(rec("lease.pdf", 3, 10, 0, "Lease")); fx.kv.set(key7, { v: 1, days: { [today.slice(8)]: [{ p: "lease.pdf", t: "Lease", n: 10, ms: 720_000, r: [1, 3] }] }, done: [] }); });
  const log = async () => { await start(); await press(/^Reading log/); await vi.waitFor(() => must(document.querySelector(".log-card"))); };
  it("says nothing about a goal until one is set, then how far today is", async () => {
    await log();
    expect(document.querySelector(".log-aim")).toBeNull();
    expect(document.querySelector(".log")?.textContent).not.toMatch(/streak|in a row|keep it up/i);
    await press("Set a daily goal…");
    await press("Set goal");
    expect(fx.kv.get(logSettingsKey("ws-a"))).toEqual({ goal: { kind: "minutes", n: 20 } });
    expect(document.querySelector(".log-goal-now")?.textContent).toBe("12 of 20 minutes today");
    expect(document.querySelector(".log-aim")).not.toBeNull();
  });
  it("is cleared, and comes back with Undo", async () => {
    await log();
    await press("More for your reading log");
    await press("Clear the log");
    expect(fx.kv.has(key7)).toBe(false);
    expect(document.body.textContent).toContain("Nothing here yet");
    await undo();
    expect(readMonth(fx.kv.get(key7)).days[today.slice(8)]).toHaveLength(1);
  });
  it("goes on with the keyboard at the first row that Show all brought, in both lists", async () => {
    const names = Array.from({ length: 9 }, (_, i) => `book-${i}.pdf`);
    fx.kv.set(key7, { v: 1, days: { [today.slice(8)]: names.map((p, i) => ({ p, t: p, n: 10, ms: 900_000 - i * 60_000, r: [1, 3] })) }, done: names.map((p, i) => ({ p, t: p, n: 10, at: NOW - i * 1000 })) });
    await log();
    for (const list of [".log-done", ".log-times"]) {
      const rows = () => all(`${list} .log-open`), before = rows().length;
      const more = must(document.querySelector<HTMLElement>(list)?.parentElement?.querySelector<HTMLElement>(":scope > button"));
      more.focus(); await press(more);
      expect([rows().length, rows().indexOf(document.activeElement as HTMLElement)]).toEqual([9, before]);
    }
  });
  it("is turned off and on, and says that it is off", async () => {
    await log();
    await press("More for your reading log");
    await press("Turn the log off");
    expect(document.querySelector(".log-off")?.textContent).toContain("turned off");
    await press("Turn it on");
    expect(document.querySelector(".log-off")).toBeNull();
  });
  it("opens a PDF from the day, and a cover that is kept shows at once", async () => {
    fx.kv.set(coverKey("ws-a", "lease.pdf"), { v: 1, src: "data:image/png;base64,iVBORw0KGgo=", tall: 1.4, at: NOW });
    await log();
    await flush();
    expect(document.querySelector(".log-times .cover img")).not.toBeNull();
    await press(must(document.querySelector<HTMLElement>(".log-docs button")));
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("error");
  });
});
