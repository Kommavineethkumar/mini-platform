// @vitest-environment happy-dom
// Present from your phone (Labs, `labsPhonePresent`) in the whole App, with a stand-in `mini.phone`: off, nothing reaches the phone;
// on, the pad follows the presentation, its presses move it, and it is gone when the presentation is. What it says is stage.test's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { PhonePad } from "@mini/sdk";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps } from "../src/view/PageScroller";
import { studyKey } from "../src/study/model";
import { must } from "./labs-kit";

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  settings: {} as Record<string, unknown>,
  subs: new Map<string, Set<(v: unknown) => void>>(),
  pads: [] as unknown[],
  presses: new Set<(id: string) => unknown>(),
  phone: true,
  visible: true,
  workspace: "w1",
  kv: new Map<string, unknown>(),
  reads: [] as string[],
  sent: [] as unknown[],
  toasts: [] as string[],
  studyMarks: undefined as unknown,
}));

vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return { workspace: h.workspace }; },
    get settings() { return h.settings; },
    get visible() { return h.visible; },
    get phone() { return h.phone ? { show: (p: unknown) => { h.pads.push(p); }, onPress: (fn: (id: string) => unknown) => { h.presses.add(fn); return () => { h.presses.delete(fn); }; } } : undefined; },
    kv: { get: async (key: string) => { h.reads.push(key); return h.kv.get(key) ?? null; }, set: async () => {} },
    on: (name: string, cb: (v: unknown) => void) => {
      const set = h.subs.get(name) ?? new Set(); h.subs.set(name, set); set.add(cb);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    call: async (...a: unknown[]) => { h.sent.push(a); },
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, openView: (v: unknown) => { h.sent.push(v); } },
    intents: { initial: () => null, send: async (x: unknown) => { h.sent.push(x); return { ok: true }; } },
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
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle, study }: Pick<PageScrollerProps, "handle" | "study">) => {
    h.studyMarks = study;
    useLayoutEffect(() => { handle({ scrollToPage: () => {} }); return () => handle(null); }, []);
    return <div class="pages">page</div>;
  },
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const { App } = await import("../src/App");
await Promise.all([import("../src/view/Presentation"), import("../src/stage/Stage"), import("../src/Shortcuts")]);

const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const emit = async (name: string, v: unknown) => { await act(() => { for (const fn of [...h.subs.get(name) ?? []]) fn(v); }); await settle(); };
const set = (settings: Record<string, unknown>) => { h.settings = settings; return emit("settings", settings); };
const tap = async (id: string) => { await act(() => { for (const fn of [...h.presses]) fn(id); }); await settle(); };
const key = async (k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(() => { document.body.dispatchEvent(e); }); return e; };
const pad = () => h.pads.at(-1) as PhonePad | null | undefined;
const stage = () => host.querySelector(".present");
const black = () => host.querySelector<HTMLElement>(".stage-black");
const NOTE = "Ask who pays";
const excerpt = (id: string, page: number, quote: string, note: string) => ({ id: `x${id.padEnd(10, "0")}`, page, quote, note, rects: [], rot: 0, parent: null, chapter: "", hue: "amber", at: 1 });
const read = (name = "deal.pdf") => act(() => {
  const s = session();
  s.doc = {} as never;
  s.state = { ...s.state, status: "ready", name, title: "Deal", path: `clients/secret/${name}`, pages: 3, page: 1, rotation: 0, generation: s.state.generation + 1, model: null, extracted: 3, textless: false, textFailed: false,
    outline: [{ title: "Aims", page: 1, level: 1, source: "pdf" }, { title: "Costs", page: 2, level: 1, source: "pdf" }] };
  s.goto(1);
});
const present = async () => { await key("P", { shiftKey: true }); await vi.waitFor(() => expect(stage()).toBeTruthy()); await settle(); };
const ON = { labsPhonePresent: true };

beforeEach(async () => {
  Object.assign(h, { settings: {}, phone: true, visible: true, workspace: "w1", studyMarks: undefined });
  h.pads.length = 0; h.presses.clear(); h.sent.length = 0; h.toasts.length = 0; h.reads.length = 0; h.kv.clear();
  h.kv.set(studyKey("w1", "clients/secret/deal.pdf"), { v: 1, excerpts: [excerpt("a", 2, "The buyer pays.", NOTE)] });
  await act(async () => { render(<App />, host); });
  await read();
  await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("off", () => {
  it("shows no pad, hears no press, reads no study, and leaves B and the sheet as they were", async () => {
    await set({ labsPhonePresent: "true" });
    await present();
    const b = await key("b");
    expect(b.defaultPrevented).toBe(false);
    expect(black()).toBeNull();
    expect(h.pads).toEqual([]);
    expect(h.presses.size).toBe(0);
    expect(h.reads.filter((k) => k.startsWith("mini.reader.study"))).toEqual([]);
    await key("Escape");
    await settle();
    await key("?", { shiftKey: true });
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Keyboard shortcuts"]')).toBeTruthy());
    expect(document.body.textContent).not.toContain("Black screen while presenting");
  });
});

describe("on", () => {
  it("does nothing until the person presents; then what leaves is this and no more", async () => {
    await set({ ...ON, labsStudy: true });
    expect(h.pads).toEqual([]);
    await present();
    expect(pad()).toEqual({
      title: "Deal", line: "Aims", step: { at: 1, of: 3 }, back: false, next: true, notes: "Page 1 of 3\n\nNext: Costs",
      buttons: [{ id: "black", label: "Black screen", on: false }, { id: "first", label: "First page" }, { id: "end", label: "End" }],
    });
    await tap("next");
    expect(pad()).toMatchObject({ line: "Costs", step: { at: 2, of: 3 }, notes: `Page 2 of 3\n\n${NOTE}\n“The buyer pays.”` });
    expect(JSON.stringify(h.pads)).not.toContain("secret");
    // Study asked Notes whether it can compare in a table, with nothing of the PDF in the question (src/notebook/readingTable.tsx).
    expect(h.sent).toEqual([["notes.beside.find.v1", {}]]);
    // The audience sees neither the notes nor the excerpt's mark.
    expect(document.body.textContent).not.toContain(NOTE);
    expect(document.body.textContent).not.toContain("The buyer pays.");
    expect(h.studyMarks).toBeNull();
  });
  it("leaves Study's notes out while Study is off", async () => {
    await set(ON);
    await present();
    await tap("next");
    expect(pad()?.notes).toBe("Page 2 of 3");
    expect(h.reads.filter((k) => k.startsWith("mini.reader.study"))).toEqual([]);
  });
  it("moves with the phone and the keyboard alike, and does nothing for a press that is no longer true", async () => {
    await set(ON);
    await present();
    await key("ArrowRight");
    expect(pad()?.step?.at).toBe(2);
    await key(" ");
    expect(pad()).toMatchObject({ step: { at: 3 }, next: false });
    await tap("next");
    await tap("something");
    expect(session().state.page).toBe(3);
    await tap("back");
    expect(session().state.page).toBe(2);
    await tap("first");
    expect(session().state.page).toBe(1);
    await tap("back");
    expect(session().state.page).toBe(1);
  });
  it("reads the clock only when the page changes", async () => {
    const now = vi.spyOn(Date, "now"), start = Date.now();
    await set(ON);
    now.mockReturnValue(start);
    await present();
    now.mockReturnValue(start + 12.5 * 60_000);
    await tap("black");
    expect(pad()?.line).toBe("Aims");
    await tap("next");
    expect(pad()).toMatchObject({ line: "Costs · 12 min", notes: "Page 2 of 3 · 12 min" });
    now.mockRestore();
  });
  it("goes black and back from the phone, B, any key or a click, without turning the page", async () => {
    await set(ON);
    await present();
    await tap("black");
    expect(black()).toBeTruthy();
    expect(pad()?.buttons?.[0]).toMatchObject({ id: "black", on: true });
    await tap("black");
    expect(black()).toBeNull();
    for (const back of ["b", "ArrowRight", " ", "Tab", "x"]) {
      await key("B", { shiftKey: true });
      expect(black(), back).toBeTruthy();
      await key("Shift");
      await key(back, { repeat: true });
      expect(black(), back).toBeTruthy();
      expect((await key(back)).defaultPrevented).toBe(true);
      expect(black(), back).toBeNull();
    }
    await key("b");
    await act(() => { must(black()).click(); });
    expect(black()).toBeNull();
    expect(session().state.page).toBe(1);
    // The phone can go on behind the black, and Escape ends it all.
    await key("b");
    await tap("next");
    expect(black()).toBeTruthy();
    expect(session().state.page).toBe(2);
    await key("Escape");
    await settle();
    expect(stage()).toBeNull();
    expect(pad()).toBeNull();
  });
  it("takes the pad away on End, a closed or another PDF, and the switch turned off", async () => {
    const gone = () => { expect(pad()).toBeNull(); expect(h.presses.size).toBe(0); };
    await set(ON);
    await present();
    await tap("end");
    expect(stage()).toBeNull();
    gone();
    await present();
    expect(pad()).toBeTruthy();
    await read("other.pdf");
    await settle();
    gone();
    await present();
    expect(pad()).toBeTruthy();
    await set({});
    expect(stage()).toBeTruthy();
    gone();
    await set(ON);
    expect(pad()).toBeTruthy();
    await act(async () => { await session().close(); });
    await settle();
    gone();
  });
  it("takes the pad away while the view is hidden, takes no press then, and puts it back", async () => {
    await set(ON);
    await present();
    h.visible = false;
    await emit("visibility", false);
    expect(pad()).toBeNull();
    await tap("next");
    expect(session().state.page).toBe(1);
    h.visible = true;
    await emit("visibility", true);
    expect(pad()?.step?.at).toBe(1);
  });
  it("never shows one workspace's notes in another", async () => {
    await set({ ...ON, labsStudy: true });
    await present();
    await tap("next");
    expect(pad()?.notes).toContain(NOTE);
    h.workspace = "w2";
    await emit("context", { workspace: "w2" });
    expect(pad()?.notes ?? "").not.toContain(NOTE);
  });
  it("says nothing and still presents where there is no phone to show it on", async () => {
    h.phone = false;
    await set(ON);
    await present();
    await key("ArrowRight");
    expect(session().state.page).toBe(2);
    expect(h.toasts).toEqual([]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await key("b");
    expect(black()).toBeTruthy();
  });
  it("lists B in the shortcuts sheet", async () => {
    await set(ON);
    await key("?", { shiftKey: true });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Black screen while presenting"));
  });
});
