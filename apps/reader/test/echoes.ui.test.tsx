// @vitest-environment happy-dom
// Where your notes quote this PDF (Labs: `labsEchoes`) in the whole Reader: exactly what is asked of Notes and when, the pencil
// brackets on the pages and in the reading view, and the slip that opens from one. A real PDF through the real engine, and
// Notes' real answer; the drawn pages and the host are stand-ins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import notesWorker from "../../notes/src/worker";
import { fakeCtx } from "../../notes/test/fake-ctx";
import { App } from "../src/App";
import type { PdfDocument } from "../src/pdf";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

type Heard = (data: never) => void;
type Opts = { signal?: AbortSignal; onPending?: (id: string) => void };
const fx = vi.hoisted(() => ({
  context: { workspace: "ws-a" } as Record<string, string>, settings: {} as Record<string, unknown>,
  on: new Map<string, Set<Heard>>(), disk: new Map<string, Uint8Array>(), kv: new Map<string, unknown>(), kvReads: [] as string[], handlers: new Map<string, (input: unknown) => unknown>(), went: [] as number[],
  here: [] as string[], lists: 0, calls: [] as { id: string; input: Record<string, unknown> }[], answers: {} as Record<string, (input: Record<string, unknown>, opts: Opts) => unknown>,
  toasts: [] as { text: string; action?: string }[], opened: [] as unknown[], shown: [] as unknown[],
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
      handle: (id: string, fn: (input: unknown) => unknown) => { fx.handlers.set(id, fn); return () => {}; }, ui: { setTitle: () => {}, toast: (text: string, action?: string) => { fx.toasts.push({ text, ...(action ? { action } : {}) }); }, openView: (o: unknown) => { fx.opened.push(o); } },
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
      handle({ scrollToPage: () => {}, showMark: (n: number) => { fx.went.push(n); }, selectionEnd: () => ({ x: 100, y: 120, top: 100 }), excerpt: () => ({ page: 1, rects: [{ x: .1, y: .1, w: .2, h: .02 }], quote: String(getSelection()) }) });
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

const ABOUT = "notes.about.v1", PATH = "legal/lease.pdf", ESCROW = "Escrow means money held by a third party.", CALL = "Call the notary about the lease.";
const cite = (page: number, path = PATH) => `> — Source: Lease · ${path}, page ${page} · via Reader`;
/** The notes in Notes, by id; its real worker answers for them. */
const notes = new Map<string, string>();
const askNotes = async (input: Record<string, unknown>, actor: unknown = { kind: "app", appId: "dev.mini.reader" }) => {
  const { ctx, store } = fakeCtx();
  let at = 100;
  for (const [id, text] of notes) store.set(`note:${id}`, { id, text, pinned: false, createdAt: 1, updatedAt: at-- });
  return notesWorker[ABOUT](input as never, { ...ctx, actor } as never);
};
const host = document.createElement("div");
const must = <T,>(x: T | null | undefined, what = "a value"): T => { if (x == null) throw new Error(`expected ${what}`); return x; };
const flush = async (ms = 12) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const tell = (name: string, data: unknown) => act(async () => { for (const cb of [...fx.on.get(name) ?? []]) cb(data as never); });
const ready = async () => { await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 }); await flush(); };
const open = async (path = PATH, view = "page") => { await tell("params", { path }); await ready(); if (view === "reflow") await reflow(); };
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: Element | null | undefined, detail = 1) => { await act(async () => { must(el).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail })); }); await flush(); };
const reflow = async () => { await press([...host.querySelectorAll("button")].find((b) => words(b).startsWith("Switch to the reading view"))); await vi.waitFor(() => expect(host.querySelector(".rpage p, .rpage h2, .rpage h3")).not.toBeNull()); await flush(); };
const brackets = (within = ".stage") => [...host.querySelectorAll<HTMLElement>(`${within} .echo-mark`)];
const labels = () => brackets().map((b) => b.getAttribute("aria-label"));
const drawn = (n: number) => vi.waitFor(() => expect(brackets()).toHaveLength(n));
const slip = () => { const el = host.querySelector<HTMLElement>(".echo-slip"); return el && el.style.visibility !== "hidden" ? el : null; };
const inSlip = (label: string) => must([...must(slip(), "the slip").querySelectorAll("button")].find((b) => words(b) === label || b.getAttribute("aria-label") === label), label);
const asked = () => fx.calls.filter((c) => c.id === ABOUT);
const more = async () => { if (!host.querySelector('[role="menuitem"]')) await press(host.querySelector('button[aria-label="More"]')); return [...host.querySelectorAll('[role="menuitem"]')]; };
const rowOf = async (start: RegExp) => (await more()).find((b) => start.test(words(b)));
const pointer = (el: Element, type: string, o: Record<string, unknown> = {}) => act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: type !== "pointerenter" && type !== "pointerleave", pointerType: "mouse", buttons: 0, ...o })); });
const pressEscape = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

beforeAll(async () => {
  await import("../src/echoes/Echoes");
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
let left = 100;
beforeEach(async () => {
  left = 100;
  fx.context = { workspace: "ws-a" }; fx.settings = { labsEchoes: true }; fx.kv.clear(); fx.disk.clear(); fx.on.clear(); fx.handlers.clear();
  fx.here = [ABOUT]; fx.lists = 0; fx.answers = { [ABOUT]: (input) => askNotes(input) };
  for (const list of [fx.calls, fx.toasts, fx.opened, fx.shown, fx.kvReads, fx.went]) list.length = 0;
  notes.clear();
  notes.set("n_esc", `Escrow notes\n\nAsk who holds it\n\n> ${ESCROW}\n\n${cite(1)}`);
  fx.disk.set(PATH, synthPdf(PAGES.map((lines) => ({ lines }))));
  // Lines 20 px apart from 100 px down, in a page of 600 by 800 in a pane as wide.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches(".page, .reader, .stage")) return new DOMRect(0, 0, 600, 800);
    if (this.matches(".rpage")) return new DOMRect(left, 0, 600 - 2 * left, 800);
    if (this.matches(".echo-mark")) return new DOMRect(left - 27, Number(this.style.top.replace("%", "")) * 8, 26, Number(this.style.height.replace("%", "")) * 8);
    const line = PAGES.flat().indexOf(this.textContent ?? "");
    return this.matches("span[data-line]") ? new DOMRect(left, 100 + line * 20, 400, 16) : new DOMRect(0, 0, 0, 0);
  });
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const line = Math.max(0, PAGES.flat().findIndex((l) => this.startContainer.textContent?.includes(l)));
    return [new DOMRect(left + this.startOffset * 6, 100 + line * 20, Math.max(0, this.endOffset - this.startOffset) * 6, 16)] as unknown as DOMRectList;
  });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
/** One Reader's document outlives its view here, as it does in Mini: the next test starts with none. */
const close = async () => {
  if (host.querySelector(".reader")?.getAttribute("data-status") !== "ready") return;
  await press((await more()).find((b) => words(b) === "Close PDF"));
};
afterEach(async () => { getSelection()?.removeAllRanges(); if (!host.firstChild) await act(async () => { render(<App />, host); }); await close(); await act(async () => { render(null, host); }); host.remove(); vi.restoreAllMocks(); });

describe("the switch, and Notes away", () => {
  it("off: nothing is read, asked or drawn; turned on, the brackets come; off again, they go", async () => {
    await act(async () => { render(null, host); });
    fx.settings = {}; fx.lists = 0;
    await act(async () => { render(<App />, host); });
    await open();
    await tell("visibility", true);
    await flush();
    expect(fx.lists).toBe(0);
    expect(fx.calls).toEqual([]);
    expect(host.querySelector("[class^='echo-']")).toBeNull();
    expect(await rowOf(/^(Quoted|Named) in/)).toBeUndefined();
    await tell("settings", { labsEchoes: true });
    await drawn(1);
    await tell("settings", {});
    await flush();
    expect(brackets()).toHaveLength(0);
  });
  it("without Notes, or with a Notes that has no such action, asks nothing and shows nothing", async () => {
    fx.here = ["notes.create.v1"];
    await open();
    expect(fx.calls).toEqual([]);
    expect(brackets()).toHaveLength(0);
    expect(await rowOf(/^(Quoted|Named) in/)).toBeUndefined();
  });
  it("stays quiet when Notes refuses, fails or answers oddly, or is an older one with no quotes", async () => {
    for (const say of [() => { throw Object.assign(new Error("no"), { code: "denied" }); }, () => "what", () => ({ sections: [{ notes: [{ id: "n_1", title: "x" }] }] })]) {
      fx.answers[ABOUT] = say;
      await open();
      expect(brackets()).toHaveLength(0);
      await close();
    }
    expect(fx.toasts).toEqual([]);
    expect(host.querySelector(".notice")).toBeNull();
  });
});

describe("what leaves the Reader", () => {
  it("the PDF's path and nothing else, once when it opens and once each time the Reader comes back", async () => {
    await open();
    await drawn(1);
    expect(fx.calls).toEqual([{ id: ABOUT, input: { path: PATH } }]);
    await tell("visibility", false);
    await tell("visibility", true); // heard at once after opening: that look was enough
    expect(asked()).toHaveLength(1);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    notes.set("n_new", `Second look\n\n> Late reports cost extra.\n\n${cite(1)}`);
    await tell("visibility", true);
    await drawn(2);
    expect(asked()).toEqual([{ id: ABOUT, input: { path: PATH } }, { id: ABOUT, input: { path: PATH } }]);
    // Nothing of the answer is stored or handed on.
    expect(JSON.stringify([...fx.kv])).not.toMatch(/Escrow notes|who holds it|n_esc/);
    expect(fx.kvReads.some((k) => /echo/i.test(k))).toBe(false);
  });
  it("nothing for a PDF picked from the computer", async () => {
    const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
    Object.defineProperty(input, "files", { configurable: true, value: [new File([must(fx.disk.get(PATH)) as Uint8Array<ArrayBuffer>], "mine.pdf", { type: "application/pdf" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await ready();
    expect(fx.calls).toEqual([]);
    expect(brackets()).toHaveLength(0);
  });
  it("an answer that comes after the workspace or the PDF changed is dropped", async () => {
    let answer: (v: unknown) => void = () => {};
    const full = await askNotes({ path: PATH });
    fx.answers[ABOUT] = () => new Promise((r) => { answer = r; });
    await open();
    expect(asked()).toHaveLength(1);
    fx.context = { workspace: "ws-b" };
    await act(async () => { answer(full); });
    await flush();
    expect(brackets()).toHaveLength(0);
    fx.context = { workspace: "ws-a" };
    // The same for a PDF that was gone on from: its brackets never land on the next one, which has the very same words.
    const first = answer;
    fx.disk.set("other.pdf", must(fx.disk.get(PATH)));
    await open("other.pdf");
    expect(asked().at(-1)).toEqual({ id: ABOUT, input: { path: "other.pdf" } });
    await act(async () => { first(full); answer({ sections: [] }); });
    await flush();
    expect(brackets()).toHaveLength(0);
  });
  it("the Agent's reading of the selection never takes in a slip", async () => {
    await open();
    await drawn(1);
    await press(brackets()[0]);
    const said = must(slip()).querySelector(".echo-words") as Element, read = () => fx.handlers.get("reader.selection.v1")?.({}) as Promise<{ selection: string | null }>;
    const r = document.createRange();
    r.selectNodeContents(said);
    getSelection()?.addRange(r);
    expect(String(getSelection())).toBe("Ask who holds it");
    expect((await read()).selection).toBeNull();
    getSelection()?.removeAllRanges();
    r.selectNodeContents(must(host.querySelector(".page span[data-line]")));
    getSelection()?.addRange(r);
    expect((await read()).selection).toBe(ESCROW);
  });
});

describe("on the pages", () => {
  it("a bracket beside the words, with no word of the note on the page while it is closed", async () => {
    await open();
    await drawn(1);
    const [b] = brackets('.page[data-page="1"]');
    expect(b?.getAttribute("aria-label")).toBe(`In your note “Escrow notes”: “${ESCROW}”`);
    expect(b?.style.top).toBe("12.5%"); // 100 of 800
    expect(Number.parseFloat(b?.style.left ?? "") + Number.parseFloat(b?.style.width ?? "")).toBeLessThan(100);
    expect(words(b)).toBe("");
    expect(host.querySelector(".echo-slip")).toBeNull();
  });
  it("a press opens the slip with what the person wrote; the same press, Escape and a press elsewhere close it", async () => {
    await open();
    await drawn(1);
    await press(brackets()[0]);
    expect(words(slip()?.querySelector(".echo-title"))).toBe("Escrow notes");
    expect(words(slip()?.querySelector(".echo-words"))).toBe("Ask who holds it");
    expect(brackets()[0]?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector(".stage .echo-slip")).toBeNull(); // no part of the document
    await press(brackets()[0]);
    expect(slip()).toBeNull();
    expect(brackets()[0]?.getAttribute("aria-expanded")).toBe("false");
    await press(brackets()[0]);
    await pressEscape();
    expect(slip()).toBeNull();
    await press(brackets()[0]);
    await pointer(must(host.querySelector(".stage")), "pointerdown");
    expect(slip()).toBeNull();
  });
  it("by keyboard the slip takes focus, and Escape hands it back to the bracket", async () => {
    await open();
    await drawn(1);
    brackets()[0]?.focus();
    await press(brackets()[0], 0);
    expect(document.activeElement).toBe(slip());
    await pressEscape();
    expect(document.activeElement).toBe(brackets()[0]);
  });
  it("resting on it opens the slip, which goes again when the pointer has left both", async () => {
    await open();
    await drawn(1);
    const b = must(brackets()[0]);
    await pointer(b, "pointerenter");
    expect(slip()).toBeNull();
    await vi.waitFor(() => expect(slip()).not.toBeNull());
    await pointer(b, "pointerleave");
    await pointer(must(slip()), "pointerenter");
    await flush(90);
    expect(slip()).not.toBeNull();
    await pointer(must(slip()), "pointerleave");
    await vi.waitFor(() => expect(host.querySelector(".echo-slip")).toBeNull());
    // Passing over it opens nothing.
    await pointer(b, "pointerenter");
    await pointer(b, "pointerleave");
    await flush(90);
    expect(host.querySelector(".echo-slip")).toBeNull();
  });
  it("Open the note opens exactly that note, by its id", async () => {
    await open();
    await drawn(1);
    await press(brackets()[0]);
    await press(inSlip("Open the note"));
    expect(fx.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_esc" } }]);
    expect(slip()).toBeNull();
  });
  it("several notes on the same words are one bracket, and the slip turns through them", async () => {
    notes.set("n_two", `Second note\n\n> ${ESCROW}\n\n${cite(1)}`);
    await open();
    await vi.waitFor(() => expect(labels()).toEqual([`In 2 of your notes: “${ESCROW}”`]));
    await press(brackets()[0]);
    expect(words(slip()?.querySelector(".echo-turn"))).toBe("1 of 2");
    await press(inSlip("Next note"));
    expect(words(slip()?.querySelector(".echo-title"))).toBe("Second note");
    expect(words(slip())).toContain("You kept these words without writing beside them.");
    await press(inSlip("Next note"));
    expect(words(slip()?.querySelector(".echo-title"))).toBe("Escrow notes");
  });
  it("finds words that moved to another page, and stands at the top of the named page for words that are gone", async () => {
    notes.set("n_moved", `Moved\n\n> ${CALL}\n\n${cite(1)}`);
    notes.set("n_gone", `Gone\n\n> A clause nobody can find in this version of it.\n\n${cite(2)}`);
    await open();
    await vi.waitFor(() => expect(brackets('.page[data-page="2"]').map((b) => b.getAttribute("aria-label"))).toEqual(["In your note “Gone”, about page 2", `In your note “Moved”: “${CALL}”`]));
    await press(brackets('.page[data-page="2"]')[0]);
    expect(words(slip())).toContain("The words it quotes are not on this page any more: “A clause nobody can find in this version of it.”");
  });
  it("a narrow margin has a tick on the page's edge, and its slip lies at the pane's foot", async () => {
    left = 12;
    await open();
    await drawn(1);
    const b = must(brackets()[0]);
    expect(b.hasAttribute("data-tick")).toBe(true);
    expect(Number.parseFloat(b.style.left) + Number.parseFloat(b.style.width)).toBeLessThan(12);
    await press(b);
    expect(slip()?.dataset.lies).toBe("foot");
  });
  it("nothing of a note shows while presenting", async () => {
    await open();
    await drawn(1);
    await press(brackets()[0]);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", shiftKey: true, bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(host.querySelector(".page .textLayer")).not.toBeNull());
    await flush();
    expect(host.querySelector('button[aria-label="More"]')).toBeNull(); // the toolbar is away: it is presenting
    expect(host.querySelector(".echo-mark, .echo-slip")).toBeNull();
    await pressEscape();
    await drawn(1);
  });
});

describe("More", () => {
  it("has the row only with a note to go to, and steps through the passages in the PDF's order", async () => {
    notes.set("n_call", `Notary\n\n> ${CALL}\n\n${cite(2)}`);
    notes.set("n_late", `Late\n\nIs that usual?\n\n> Late reports cost extra.\n\n${cite(1)}`);
    await open();
    await drawn(3);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await press(await rowOf(/^Quoted in 3 notes$/));
      await vi.waitFor(() => expect(slip()).not.toBeNull());
      seen.push(words(slip()?.querySelector(".echo-title")));
      expect(document.activeElement).toBe(slip());
    }
    expect(seen).toEqual(["Escrow notes", "Late", "Notary", "Escrow notes"]);
    expect(fx.shown.at(-1)).toMatchObject({ page: 1, text: ESCROW });
  });
});

describe("in the reading view", () => {
  it("the same brackets beside the text, outside the paragraphs, which stay as they were", async () => {
    notes.set("n_call", `Notary\n\nRing on Monday\n\n> ${CALL}\n\n${cite(2)}`);
    await open(PATH, "reflow");
    await drawn(2);
    expect(host.querySelector(".rpage .echo-mark")).toBeNull();
    expect(host.querySelector('.echo-reading + .rpage[data-page="2"]')).not.toBeNull();
    const b = must(brackets()[1]);
    expect(b.hasAttribute("data-tick")).toBe(false);
    expect(Number.parseFloat(b.style.left) + Number.parseFloat(b.style.width)).toBeLessThan(0);
    await press(b);
    expect(words(slip()?.querySelector(".echo-words"))).toBe("Ring on Monday");
    await pressEscape();
    await press(await rowOf(/^Quoted in 2 notes$/));
    await vi.waitFor(() => expect(words(slip()?.querySelector(".echo-title"))).toBe("Escrow notes"));
  });
  it("on a phone the margin is narrow: a tick, and the slip at the foot", async () => {
    left = 20;
    await open(PATH, "reflow");
    await drawn(1);
    expect(brackets()[0]?.hasAttribute("data-tick")).toBe(true);
    await press(brackets()[0]);
    expect(slip()?.dataset.lies).toBe("foot");
  });
});
