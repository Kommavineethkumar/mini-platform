// @vitest-environment happy-dom
// Read to here (Labs; src/sitting/) in the whole Reader: off, nothing of it is loaded, read or asked; on, a ribbon is pulled down
// a ruler, hung, started with Focus or planned on Schedule, reached, and found again from Schedule's event. Real PDFs through the
// real engine; the drawn pages, the host and the two other apps are stand-ins.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ReaderSession } from "../src/session";
import { readSittings, sitKey, writeSittings, type Sitting } from "../src/sitting/model";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const ALL = ["focus.session.start.v1", "schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"];
const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, listeners: new Map<string, Set<(data: never) => void>>(), context: { workspace: "ws-a" } as { workspace: string },
  disk: new Map<string, Uint8Array>(), toasts: [] as string[], kv: new Map<string, unknown>(), kvAsked: [] as string[], prefs: {} as Record<string, unknown>,
  offered: [] as string[], lists: 0, calls: [] as { id: string; input: Record<string, unknown> }[], answers: {} as Record<string, (input: never, opts?: { onPending?: (r: string) => void }) => unknown>,
  sessions: [] as ReaderSession[], loaded: 0,
}));
const stub = vi.hoisted(() => ({ props: null as PageScrollerProps | null }));
vi.mock("@mini/sdk", async () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  return {
    ...(await import("../../../sdk/js/src/source")),
    mini: {
      get context() { return fx.context; }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
      on: (name: string, cb: (data: never) => void) => { const all = fx.listeners.get(name) ?? new Set(); all.add(cb); fx.listeners.set(name, all); return () => { all.delete(cb); }; },
      handle: () => () => {},
      ui: { setTitle: () => {}, toast: (t: string) => { fx.toasts.push(t); }, openView: () => {} },
      intents: { initial: () => null, send: async () => ({ ok: true }) },
      typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: fx.prefs } : {}) }),
      cap: async (cap: string, op: string) => { if (cap !== "actions.invoke" || op !== "list") throw new Error("no"); fx.lists++; return { actions: fx.offered.map((id) => ({ id })) }; },
      call: async (id: string, input: Record<string, unknown>, opts?: never) => { fx.calls.push({ id, input: structuredClone(input) }); const a = fx.answers[id]; if (!a) throw new Error("no answer"); return a(input as never, opts); },
      fs: {
        stat: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", size: f.byteLength, mtime: 1 }; },
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv: {
        get: async (k: string) => { fx.kvAsked.push(k); return structuredClone(fx.kv.get(k)); },
        set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); },
        getPrefix: async () => [],
      },
      sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
vi.mock("../src/session", async (load) => {
  const m = await load<typeof import("../src/session")>();
  class Seen extends m.ReaderSession { constructor() { super(); fx.sessions.push(this); } }
  return { ...m, ReaderSession: Seen };
});
vi.mock("../src/sitting/Sitting", async (load) => { fx.loaded++; return await load(); });
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return {
    PageScroller: (props: PageScrollerProps) => {
      stub.props = props;
      useLayoutEffect(() => {
        const h: PageScrollerHandle = { scrollToPage: () => {}, where: () => ({ page: 1, y: 0 }) };
        props.handle(h);
        return () => props.handle(null);
      }, []);
      return <div class="pages">{Array.from({ length: props.view.pages }, (_, i) => props.over?.({ page: i + 1, row: i, x: 12, y: i * 812, w: 600, h: 800, scale: 1 }))}</div>;
    },
  };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});
/** What is on screen, told by hand: happy-dom lays nothing out. */
class Sight {
  static all = new Set<Sight>();
  el?: Element;
  constructor(readonly cb: IntersectionObserverCallback) { Sight.all.add(this); }
  observe(el: Element) { this.el = el; }
  unobserve() {}
  disconnect() { Sight.all.delete(this); }
}
vi.stubGlobal("IntersectionObserver", Sight);

/** 230 words a page, a minute at the everyday pace, each page's own so that none reads as a running head. */
const page = (n: number) => ({ lines: Array.from({ length: 23 }, (_, l) => Array.from({ length: 10 }, (_, w) => `p${n}l${l}w${w}`).join(" ")) });
const PAGES = 24, PAPER = Array.from({ length: PAGES }, (_, i) => page(i + 1));
const OUTLINE = [["Introduction", 1], ["Methods", 4], ["Results", 15], ["Discussion", 20]].map(([title, at]) => ({ title: String(title), page: Number(at), level: 1, source: "pdf" as const }));

const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async (ms = 10) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const emit = async (name: string, data: unknown) => { await act(async () => { for (const cb of [...(fx.listeners.get(name) ?? [])]) cb(data as never); }); await flush(); };
const session = () => must(fx.sessions[0]);
const set = async (settings: Record<string, unknown>) => { fx.settings = settings; await emit("settings", settings); };
const ON = { labsReadTo: true };
const open = async (params: Record<string, unknown> = { path: "papers/deal.pdf" }, outline = OUTLINE) => {
  await emit("params", params);
  await vi.waitFor(() => { expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"); expect(session().state.extracted).toBe(session().state.pages); expect(session().state.model || session().state.textless).toBeTruthy(); }, { timeout: 10_000 });
  await act(async () => { const s = session(); s.state = { ...s.state, title: "Deal", outline }; s.goto(s.state.page); });
  await flush();
  if (fx.settings.labsReadTo === true) await vi.waitFor(() => expect(ribbon()).toBeTruthy(), { timeout: 5000 });
};
const goTo = async (n: number) => { await act(async () => { session().observe(n); }); await flush(); };
const ribbon = () => host.querySelector<HTMLElement>(".sit-ribbon");
const card = () => host.querySelector<HTMLElement>(".sit-card");
const sewn = () => host.querySelector(".sit-sewn")?.textContent;
const value = () => ribbon()?.getAttribute("aria-valuetext");
const end = () => Number.parseFloat(must(ribbon()).style.getPropertyValue("--sit-end"));
const button = (t: string, root: ParentNode = host) => [...root.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => b.textContent?.trim() === t);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const key = async (k: string, el: Element | null = document.activeElement) => { await act(async () => { must(el).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(5); };
const point = async (type: string, y: number, el: EventTarget = window, extra: PointerEventInit = {}) => { await act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientY: y, pointerType: "touch", ...extra })); }); };
/** Ruler: from 64 px down, 580 px long. */
const yOf = (n: number, from = 1, last = PAGES) => 64 + (580 * (n - from + 1)) / (last - from + 1);
/** Pull the ribbon by its end to where `page` ends, and let go. */
const pullTo = async (n: number, from = 1) => { const at = end(); await point("pointerdown", at, must(ribbon())); await point("pointermove", at + 30); await point("pointermove", yOf(n, from)); await point("pointerup", yOf(n, from)); await flush(); };
const stored = (ws = "ws-a"): Sitting[] => readSittings(fx.kv.get(sitKey(ws)));
const keep = (s: Partial<Sitting> = {}, ws = "ws-a") => { fx.kv.set(sitKey(ws), writeSittings([{ id: "abcdefghij12", path: "papers/deal.pdf", title: "Deal", from: 1, stop: 14, at: 1, far: 1, ...s }])); };
const calls = (id: string) => fx.calls.filter((c) => c.id === id).map((c) => c.input);
const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** Tomorrow at 9, and what Schedule says of it. */
const nine = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); };
const slot = (start: number, min = 15) => ({ start: stamp(start), end: stamp(start + min * 60_000) });
const see = async (on: boolean) => { await act(async () => { for (const s of [...Sight.all]) if (s.el?.classList.contains("sit-stop")) s.cb([{ isIntersecting: on } as IntersectionObserverEntry], s as never); }); };
const spoken = () => host.querySelector('.sr[role="status"]')?.textContent ?? "";

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.settings = {}; fx.context = { workspace: "ws-a" }; fx.prefs = {}; fx.kv.clear(); fx.kvAsked.length = 0; fx.disk.clear(); fx.toasts.length = 0; fx.lists = 0; fx.calls.length = 0; fx.offered = [];
  fx.answers = {
    "focus.session.start.v1": () => ({}), "schedule.time.open.v1": () => ({ times: [slot(nine()), slot(nine() + 86_400_000)], now: "" }),
    "schedule.event.create.v1": () => ({ created: true, id: "e1", version: 5 }), "schedule.event.undo.v1": () => ({ removed: true }),
    "schedule.about.list.v1": () => ({ events: [{ task: `sit:${stored()[0]?.id}`, eventId: "e1", ...slot(nine()) }] }),
  };
  fx.disk.set("papers/deal.pdf", synthPdf(PAPER)); fx.disk.set("short.pdf", synthPdf(3)); fx.disk.set("scan.pdf", synthPdf(Array.from({ length: 9 }, () => ({ lines: [""] }))));
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
// The App holds one session for good: the next test starts with nothing open.
afterEach(async () => { vi.useRealTimers(); await act(async () => { render(null, host); }); await session().close(); await flush(); host.remove(); });

describe("off", () => {
  it("loads, reads, asks and draws nothing, and takes only true for on", async () => {
    keep();
    fx.offered = [...ALL];
    await set({ labsReadTo: "true" });
    await open();
    expect(host.querySelector(".sit, .sit-stop")).toBeNull();
    expect(stub.props?.over).toBeUndefined();
    await press(host.querySelector<HTMLElement>('[aria-label="More"]'));
    expect(host.querySelector('[role="menu"]')?.textContent).not.toMatch(/Read to here|Your stop/);
    expect(fx.loaded).toBe(0);
    expect(fx.lists).toBe(0);
    expect(fx.calls).toEqual([]);
    expect(fx.kvAsked.filter((k) => /sitting|pace/.test(k))).toEqual([]);
  });
  it("says so when Schedule opens a planned sitting, and reads nothing", async () => {
    keep();
    await emit("params", { task: "sit:abcdefghij12" });
    expect(fx.toasts).toEqual(["“Read to here” is off. Turn it on in Settings › Advanced › Labs to open this."]);
    expect(fx.kvAsked.filter((k) => k.includes("sitting"))).toEqual([]);
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("idle");
  });
  it("puts everything away when it is turned off with a ribbon hung", async () => {
    keep();
    await set(ON);
    await open();
    await vi.waitFor(() => expect(host.querySelector(".sit-stop")).toBeTruthy());
    await set({});
    expect(host.querySelector(".sit, .sit-stop")).toBeNull();
    expect(stored()).toHaveLength(1);
  });
});

describe("pulling the ribbon", () => {
  beforeEach(async () => { await set(ON); });
  it("peeks beside a PDF of some length only, and asks nothing of other apps by itself", async () => {
    fx.offered = [...ALL];
    await emit("params", { path: "short.pdf" });
    await vi.waitFor(() => expect(session().state.extracted).toBe(3), { timeout: 10_000 });
    await flush(30);
    expect(ribbon()).toBeNull();
    await open();
    expect(ribbon()?.getAttribute("aria-label")).toBe("Read to here: choose where to stop");
    expect(ribbon()?.getAttribute("role")).toBe("button");
    expect(sewn()).toBe("");
    expect(host.querySelector(".sit-stop")).toBeNull();
    expect(fx.lists).toBe(0);
    await goTo(PAGES);
    expect(ribbon()).toBeNull();
  });
  it("follows a finger down the ruler, catches on a chapter's end, and stays where it is let go", async () => {
    await open();
    await point("pointerdown", 50, must(ribbon()));
    await point("pointermove", 52);
    expect(card()).toBeNull(); // not yet a pull
    await point("pointermove", 80);
    expect(ribbon()?.getAttribute("role")).toBe("slider");
    expect(host.querySelector(".sit-ruler")).toBeTruthy();
    // It was taken 10 px above its end, and is held there.
    await point("pointermove", yOf(8) - 10);
    expect(value()).toBe("To p. 8, in Methods · 8 pages · about 8 min");
    expect(card()?.querySelector(".sit-amount")?.textContent).toBe("about 8 min");
    expect(card()?.querySelector(".sit-where")?.textContent).toBe("To p. 8, in Methods · 8 pages");
    expect(card()?.querySelector("button")).toBeNull();
    await point("pointermove", yOf(14) - 10 + 7);
    expect(value()).toBe("To the end of Methods · 14 pages · about 14 min");
    await point("pointerup", yOf(14) - 10 + 7);
    await flush();
    expect(stored()).toEqual([expect.objectContaining({ path: "papers/deal.pdf", title: "Deal", from: 1, stop: 14, far: 1 })]);
    expect(end()).toBeCloseTo(yOf(14), 0);
    expect([...must(card()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Start now"]);
    // The line is on that page and nowhere else.
    expect(host.querySelectorAll(".sit-stop")).toHaveLength(1);
    expect(host.querySelector<HTMLElement>(".sit-under")?.style.top).toBe(`${13 * 812 + 800}px`);
  });
  it("names the chapters that begin on the ruler", async () => {
    await open();
    await press(ribbon());
    expect([...host.querySelectorAll(".sit-name")].map((n) => n.textContent)).toEqual(["Methods", "Discussion"]); // Results is under the slip
    expect(host.querySelectorAll(".sit-begins")).toHaveLength(2);
    expect(value()).toBe("To the end of Methods · 14 pages · about 14 min");
  });
  it("goes by keys: a page, a chapter, and Enter keeps it and goes on to Start now", async () => {
    await open();
    must(ribbon()).focus();
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    await key("Enter");
    expect(ribbon()?.getAttribute("role")).toBe("slider");
    expect([ribbon()?.getAttribute("aria-valuemin"), ribbon()?.getAttribute("aria-valuemax"), ribbon()?.getAttribute("aria-valuenow")]).toEqual(["0", "24", "14"]);
    await key("ArrowDown");
    expect(value()).toBe("To p. 15, in Results · 15 pages · about 15 min");
    await key("PageDown");
    expect(value()).toBe("To the end of Results · 19 pages · about 19 min");
    await key("PageUp"); await key("ArrowUp");
    expect(value()).toBe("To p. 13, in Methods · 13 pages · about 13 min");
    expect(session().state.page).toBe(1); // the arrows did not turn the page
    expect(seen).not.toHaveBeenCalled();
    window.removeEventListener("keydown", seen);
    expect(stored()).toEqual([]);
    await key("Enter");
    expect(stored()[0]?.stop).toBe(13);
    expect(document.activeElement?.textContent).toBe("Start now");
    // The arrows belong to the page again once the ribbon is let be.
    await key("Escape");
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(ribbon());
  });
  it("is left as it was by Escape, by a press elsewhere and by a drag that is called off", async () => {
    keep({ stop: 14 });
    await open();
    const was = structuredClone(stored());
    await press(ribbon());
    await key("ArrowDown", ribbon());
    expect(value()).toContain("p. 15");
    await key("Escape", ribbon());
    expect(card()).toBeNull();
    await press(ribbon());
    await key("ArrowDown", ribbon());
    await point("pointerdown", 300, must(host.querySelector(".stage")));
    expect(card()).toBeNull();
    const at = end();
    await point("pointerdown", at, must(ribbon())); await point("pointermove", 400); await point("pointercancel", 400);
    await flush();
    expect(card()).toBeNull();
    expect(stored()).toEqual(was);
    expect(ribbon()?.getAttribute("aria-label")).toBe("Your stop: p. 14, 14 min to go");
  });
  it("comes off when it is pushed back up to the top", async () => {
    await open();
    await pullTo(8);
    await point("pointerdown", yOf(8), must(ribbon())); await point("pointermove", 90); await point("pointermove", 60);
    expect(value()).toBe("No ribbon");
    expect(card()?.textContent).toContain("Let go here to take it off.");
    await point("pointerup", 60);
    await flush();
    expect(card()).toBeNull();
    expect(host.querySelector(".sit-stop")).toBeNull();
    expect(ribbon()?.getAttribute("aria-label")).toBe("Read to here: choose where to stop");
    expect(stored()[0]?.done).toBe(true); // an event made for it would still find its PDF
  });
  it("can be put anywhere by a press on the ruler", async () => {
    await open();
    await press(ribbon());
    await point("pointerdown", yOf(6), must(host.querySelector(".sit-ruler")), { pointerType: "mouse" });
    await point("pointerup", yOf(6));
    await flush();
    expect(stored()[0]?.stop).toBe(6);
  });
  it("is left as it was when a mouse let go where the Reader could not hear it", async () => {
    await open();
    await point("pointerdown", 50, must(ribbon()), { pointerType: "mouse", buttons: 1 });
    await point("pointermove", 300, window, { pointerType: "mouse", buttons: 1 });
    expect(card()).toBeTruthy();
    await point("pointermove", 310, window, { pointerType: "mouse", buttons: 0 });
    await flush();
    expect(card()).toBeNull();
    expect(stored()).toEqual([]);
  });
  it("is in More too, and there the keyboard goes to it", async () => {
    await open();
    await press(host.querySelector<HTMLElement>('[aria-label="More"]'));
    await press(button("Read to here…"));
    await flush(20);
    expect(document.activeElement).toBe(ribbon());
    expect(ribbon()?.getAttribute("role")).toBe("slider");
    await key("Enter");
    await key("Escape");
    await press(host.querySelector<HTMLElement>('[aria-label="More"]'));
    expect(button("Your stop, p. 14…")).toBeTruthy();
  });
  it("waits while a panel is open beside the page, and goes with a presentation", async () => {
    keep();
    await open();
    await press(host.querySelector<HTMLElement>('[aria-label="Contents and search results"]'));
    expect(ribbon()).toBeNull();
    expect(host.querySelector(".sit-stop")).toBeTruthy(); // the line is on the page
    await press(host.querySelector<HTMLElement>('[role="toolbar"] [aria-label="Contents and search results"]'));
    expect(ribbon()).toBeTruthy();
  });
  it("has no minutes for a scan, and then offers neither Focus nor a time", async () => {
    fx.offered = [...ALL];
    await open({ path: "scan.pdf" }, []);
    await press(ribbon());
    expect(value()).toBe("To the end · 9 pages");
    expect(card()?.querySelector(".sit-amount")?.textContent).toBe("9 pages");
    await key("Enter", ribbon());
    await flush(20);
    expect([...must(card()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Start now"]);
    await press(button("Start now"));
    expect(fx.calls).toEqual([]);
    expect(sewn()).toBe("9 pages to go");
  });
  it("shows the line after the page's text in the reading view", async () => {
    fx.prefs = {};
    keep({ stop: 2 });
    await open();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true })); });
    await flush();
    const line = must(host.querySelector(".sit-stop"));
    expect(line.closest(".rpage")?.getAttribute("data-page")).toBe("2");
    expect(line.nextElementSibling).toBeNull();
  });
  it("keeps a ribbon for a PDF from the computer while it is open, and plans nothing for it", async () => {
    fx.offered = [...ALL];
    await act(async () => { await session().openFile(new File([synthPdf(PAPER) as never], "mine.pdf")); });
    await vi.waitFor(() => { expect(session().state.extracted).toBe(PAGES); expect(ribbon()).toBeTruthy(); }, { timeout: 10_000 });
    await flush();
    await pullTo(10);
    await flush(20);
    expect([...must(card()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Start now"]);
    await press(button("Start now"));
    expect(sewn()).toBe("10 min to go");
    expect(stored()).toEqual([]);
    expect(fx.calls).toEqual([]);
    expect(fx.lists).toBe(0);
  });
});

describe("start now", () => {
  beforeEach(async () => { await set(ON); fx.offered = [...ALL]; });
  it("starts a Focus block of that length, and sends exactly this", async () => {
    await open();
    await pullTo(14);
    await vi.waitFor(() => expect(card()?.textContent).toContain("Start now also starts a 14 min Focus block: Read “Deal” to p. 14"));
    expect(fx.calls).toEqual([]);
    await press(button("Start now"));
    expect(fx.calls).toEqual([{ id: "focus.session.start.v1", input: { title: "Read “Deal” to p. 14", minutes: 14, expectedWorkspace: "ws-a" } }]);
    expect(card()).toBeNull();
    expect(fx.toasts).toEqual([]);
    expect(sewn()).toBe("14 min to go");
    expect(document.activeElement).toBe(host.querySelector(".stage"));
  });
  it("says a block shorter than Focus takes as it will be", async () => {
    await open();
    await pullTo(5);
    await vi.waitFor(() => expect(card()?.textContent).toContain("a 10 min Focus block"));
    await press(button("Start now"));
    expect(calls("focus.session.start.v1")[0]).toMatchObject({ minutes: 10 });
  });
  it("leaves a block that is running alone and says so; the sitting starts all the same", async () => {
    fx.answers["focus.session.start.v1"] = () => { throw Object.assign(new Error("A focus block is already active"), { code: "conflict" }); };
    await open();
    await pullTo(14);
    await flush(20);
    await press(button("Start now"));
    expect(fx.toasts).toEqual(["A Focus block is already running, so no other was started. Your stop is set."]);
    expect(sewn()).toBe("14 min to go");
    expect(calls("focus.session.start.v1")).toHaveLength(1);
  });
  it("says it waits for an approval, and any other refusal plainly", async () => {
    fx.answers["focus.session.start.v1"] = (_i: never, o?: { onPending?: (r: string) => void }) => { o?.onPending?.("r1"); throw new Error("internal: x_y_z"); };
    await open();
    await pullTo(14);
    await flush(20);
    await press(button("Start now"));
    expect(fx.toasts).toEqual(["It waits for your approval in Mini.", "Focus did not start a block. Your stop is set."]);
  });
  it("just starts without Focus and Schedule here, and calls neither", async () => {
    fx.offered = ["notes.create.v1"];
    await open();
    await pullTo(14);
    await flush(20);
    expect([...must(card()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Start now"]);
    expect(card()?.textContent).not.toMatch(/Focus|Schedule/);
    await press(button("Start now"));
    expect(fx.calls).toEqual([]);
    expect(fx.toasts).toEqual([]);
    expect(sewn()).toBe("14 min to go");
  });
});

describe("plan a time", () => {
  beforeEach(async () => { await set(ON); fx.offered = [...ALL]; });
  const toTimes = async () => { await open(); await pullTo(14); await vi.waitFor(() => expect(button("Plan a time")).toBeTruthy()); await press(button("Plan a time")); await flush(20); };
  const chips = () => [...must(card()).querySelectorAll<HTMLElement>(".sit-times button")];
  it("leaves the keyboard in another part of Mini when the times come after the person went there", async () => {
    const away = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try { await toTimes(); expect([chips().length, chips().includes(document.activeElement as HTMLElement)]).toEqual([2, false]); } finally { away.mockRestore(); }
  });
  it("offers Schedule's next open times and adds one with a press; this and nothing more leaves the Reader", async () => {
    await toTimes();
    expect(fx.calls).toEqual([{ id: "schedule.time.open.v1", input: { minutes: 15, limit: 3 } }]);
    expect(chips()).toHaveLength(2);
    expect(chips()[0]?.textContent).toMatch(/^Tomorrow 0?9:00/);
    expect(document.activeElement).toBe(chips()[0]);
    expect(card()?.textContent).toContain("15 min on your Schedule: Read “Deal” to p. 14. Only you see it.");
    fx.calls.length = 0;
    await press(chips()[0]);
    const id = must(stored()[0]).id, said = "Read “Deal” to p. 14";
    expect(calls("schedule.event.create.v1")).toEqual([{ title: said, date: slot(nine()).start.slice(0, 10), time: "09:00", minutes: 15, about: { app: "dev.mini.reader", task: `sit:${id}`, title: said } }]);
    expect(JSON.stringify(fx.calls)).not.toMatch(/papers|\.pdf|p1l1w1/);
    expect(stored()[0]?.event).toEqual({ id: "e1", version: 5, start: nine(), end: nine() + 15 * 60_000 });
    expect(card()?.textContent).toMatch(/Tomorrow 0?9:00.*, on your Schedule/);
    // The ribbon says when, until reading begins.
    await key("Escape");
    expect(sewn()).toMatch(/^Tomorrow 0?9:00/);
    await goTo(2);
    expect(sewn()).toBe("13 min to go");
  });
  it("takes it back with Undo, by its id and version", async () => {
    await toTimes();
    await press(chips()[1]);
    fx.answers["schedule.about.list.v1"] = () => ({ events: [] });
    await press(button("Undo"));
    expect(calls("schedule.event.undo.v1")).toEqual([{ id: "e1", version: 5 }]);
    expect(stored()[0]?.event).toBeUndefined();
    expect(card()?.textContent).toContain("Taken off your Schedule.");
    expect(button("Plan a time")).toBeTruthy();
    expect(fx.toasts).toEqual([]);
  });
  it("keeps the time when Schedule will not take it back, and gives its reason", async () => {
    await toTimes();
    await press(chips()[0]);
    fx.answers["schedule.event.undo.v1"] = () => ({ removed: false, message: "That event changed after it was added, so it was left on your schedule." });
    await press(button("Undo"));
    expect(card()?.textContent).toContain("That event changed after it was added");
    expect(stored()[0]?.event?.id).toBe("e1");
  });
  it("says when there are no times, no answer, or no event, and lets the person try again", async () => {
    fx.answers["schedule.time.open.v1"] = () => ({ times: [] });
    await toTimes();
    expect(card()?.textContent).toContain("No time this long is open in the next four weeks.");
    await key("Escape");
    fx.answers["schedule.time.open.v1"] = () => { throw new Error("off"); };
    await press(ribbon());
    await press(button("Plan a time"));
    await flush(20);
    expect(card()?.textContent).toContain("Schedule did not answer.");
    fx.answers["schedule.time.open.v1"] = () => ({ times: [slot(nine())] });
    await press(button("Try again"));
    await flush(20);
    fx.answers["schedule.event.create.v1"] = () => ({ created: false, message: "Schedule is still opening. Try again in a moment." });
    await press(chips()[0]);
    expect(card()?.textContent).toContain("Schedule is still opening. Try again in a moment.");
    expect(chips()).toHaveLength(1);
    expect(stored()[0]?.event).toBeUndefined();
  });
  it("adds one event for two quick presses, and says it waits for an approval", async () => {
    let answer = (_: unknown) => {};
    fx.answers["schedule.event.create.v1"] = (_i: never, o?: { onPending?: (r: string) => void }) => { o?.onPending?.("r1"); return new Promise((r) => { answer = r; }); };
    await toTimes();
    const chip = must(chips()[0]);
    await act(async () => { chip.click(); chip.click(); });
    await flush();
    expect(calls("schedule.event.create.v1")).toHaveLength(1);
    expect(card()?.textContent).toContain("It waits for your approval in Mini.");
    await act(async () => { answer({ created: true, id: "e1", version: 1 }); });
    await flush();
    expect(stored()[0]?.event?.id).toBe("e1");
  });
  it("keeps a late answer with its own workspace and shows it in no other", async () => {
    let answer = (_: unknown) => {};
    fx.answers["schedule.event.create.v1"] = () => new Promise((r) => { answer = r; });
    await toTimes();
    await press(chips()[0]);
    fx.context = { workspace: "ws-b" };
    await emit("context", fx.context);
    expect(host.querySelector(".sit, .sit-stop")).toBeNull();
    fx.calls.length = 0;
    await act(async () => { answer({ created: true, id: "e1", version: 1 }); });
    await flush();
    expect(stored("ws-b")).toEqual([]);
    expect(stored("ws-a")[0]?.event?.id).toBe("e1");
    expect(fx.calls).toEqual([]);
    expect(host.querySelector(".sit")).toBeNull();
  });
  it("is not offered by an older Schedule", async () => {
    fx.offered = ALL.filter((id) => id !== "schedule.about.list.v1");
    await open();
    await pullTo(14);
    await flush(20);
    expect(button("Start now")).toBeTruthy();
    expect(button("Plan a time")).toBeUndefined();
  });
});

describe("a planned sitting, later", () => {
  const event = () => ({ id: "e1", version: 5, start: nine(), end: nine() + 15 * 60_000 });
  beforeEach(async () => { await set(ON); fx.offered = [...ALL]; });
  it("says when it is now, as the PDF opens and when the Reader comes back into sight", async () => {
    keep({ event: event() });
    await open();
    await vi.waitFor(() => expect(calls("schedule.about.list.v1")).toEqual([{ app: "dev.mini.reader", tasks: ["sit:abcdefghij12"] }]));
    expect(sewn()).toMatch(/^Tomorrow/);
    const later = nine() + 3 * 86_400_000;
    fx.answers["schedule.about.list.v1"] = () => ({ events: [{ task: "sit:abcdefghij12", eventId: "e1", ...slot(later) }] });
    await emit("visibility", true);
    await flush();
    expect(stored()[0]?.event).toEqual({ id: "e1", start: later, end: later + 15 * 60_000 });
    expect(sewn()).not.toMatch(/^Tomorrow/);
    // Moved, it is no longer this one's to take back.
    await press(ribbon());
    expect(button("Undo")).toBeUndefined();
    expect(card()?.textContent).toContain("on your Schedule");
  });
  it("says once that it is gone, and shows the minutes instead", async () => {
    keep({ event: event() });
    fx.answers["schedule.about.list.v1"] = () => ({ events: [] });
    await open();
    await vi.waitFor(() => expect(sewn()).toBe("14 min to go"));
    await emit("visibility", true);
    expect(fx.toasts).toEqual(["The time you set aside to read this is no longer on your Schedule."]);
    expect(stored()[0]?.event).toBeUndefined();
  });
  it("concludes nothing from no answer, and asks nothing once the time has passed or without Schedule", async () => {
    keep({ event: event() });
    fx.answers["schedule.about.list.v1"] = () => { throw new Error("off"); };
    await open();
    await flush(20);
    expect(sewn()).toMatch(/^Tomorrow/);
    expect(fx.toasts).toEqual([]);
    fx.calls.length = 0;
    fx.offered = [];
    await emit("visibility", true);
    await emit("visibility", true);
    expect(calls("schedule.about.list.v1").length).toBeLessThanOrEqual(1);
    keep({ event: { id: "e1", version: 5, start: 1000, end: 2000 } });
    fx.offered = [...ALL]; fx.calls.length = 0;
    await act(async () => { await session().close(); });
    await open();
    await flush(20);
    expect(fx.calls).toEqual([]);
    expect(sewn()).toBe("14 min to go");
  });
  it("opens from Schedule's event at the PDF, where the person is in it, with the ribbon showing", async () => {
    keep({ event: event() });
    await open({ task: "sit:abcdefghij12" });
    expect(session().state.path).toBe("papers/deal.pdf");
    expect(sewn()).toMatch(/^Tomorrow/);
    expect(fx.toasts).toEqual([]);
  });
  it("finds the PDF of an earlier sitting too, and says so when it is not kept", async () => {
    keep({ id: "zzzzzzzzzzzz", past: ["abcdefghij12"] });
    await open({ task: "sit:abcdefghij12" });
    expect(session().state.path).toBe("papers/deal.pdf");
    await emit("params", { task: "sit:nnnnnnnnnnnn" });
    expect(fx.toasts).toEqual(["The PDF for this time is not kept on this device any more. Open it from your files."]);
    // Not one of these ids finds nothing either, and another kind of id is not this tool's.
    await emit("params", { task: "sit:../../etc" });
    expect(fx.toasts).toHaveLength(2);
    await emit("params", { task: "other:abcdefghij12" });
    expect(fx.toasts).toHaveLength(2);
    expect(session().state.path).toBe("papers/deal.pdf");
  });
  it("leaves the person where they went while the PDF of a sitting was looked up", async () => {
    keep({ event: event() });
    const opened = vi.fn(), still = vi.fn(() => false), { openSitting } = await import("../src/sitting/seam");
    fx.settings = ON;
    openSitting("abcdefghij12", still, opened);
    await vi.waitFor(() => expect(still).toHaveBeenCalled());
    await flush();
    expect(opened).not.toHaveBeenCalled();
    expect(fx.toasts).toEqual([]);
  });
});

describe("reading to the stop", () => {
  beforeEach(async () => { await set(ON); });
  it("draws in, and at the stop says what was read and hangs the next one with a press", async () => {
    await open();
    await pullTo(14);
    await press(button("Start now"));
    let was = end();
    for (let n = 2; n <= 14; n++) { await act(async () => { session().observe(n); }); }
    await flush();
    expect(sewn()).toBe("1 min to go");
    expect(end()).toBeLessThan(was);
    was = end();
    expect(card()).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await see(true);
    // A page that shows whole is not over the moment it comes.
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(card()).toBeNull();
    await act(async () => { vi.advanceTimersByTime(25_000); });
    vi.useRealTimers();
    await flush();
    expect(card()?.textContent).toBe("You read 14 pagesNext: Results · 5 min");
    expect(card()?.querySelector(".sit-bow")).toBeTruthy();
    expect(host.querySelector(".sit-stop[data-done] .sit-bow")).toBeTruthy();
    expect(stored()[0]?.done).toBe(true);
    expect(fx.toasts).toEqual([]);
    const old = must(stored()[0]).id;
    await press(button("Next: Results · 5 min"));
    expect(stored()).toEqual([expect.objectContaining({ from: 15, stop: 19, past: [old] })]);
    expect(card()).toBeNull();
    expect(host.querySelector(".sit-stop[data-done]")).toBeNull();
    await goTo(15);
    expect(sewn()).toBe("5 min to go");
  }, 20_000);
  it("reaches it by turning on past it, and says nothing of pages that were jumped over", async () => {
    keep({ from: 3, stop: 5, far: 4 });
    await open();
    await goTo(5);
    await goTo(6);
    expect(card()?.textContent).toContain("You read 3 pages");
    // Reading on ends the moment.
    await goTo(8);
    expect(card()).toBeNull();
    expect(host.querySelector(".sit-stop")).toBeNull();
    expect(stored()[0]?.done).toBe(true);
  });
  it("is not over because the person jumped ahead to look at something", async () => {
    keep({ stop: 5 });
    await open();
    await goTo(20);
    expect(card()).toBeNull();
    expect(stored()[0]?.done).toBeUndefined();
    expect(sewn()).toBe("p. 5");
    await goTo(2);
    expect(sewn()).toBe("4 min to go");
  });
  it("offers nothing more at the end of the PDF, and is closed for good", async () => {
    keep({ from: 23, stop: 24, far: 23 });
    await open({ path: "papers/deal.pdf", page: 23 });
    await goTo(24);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await see(true);
    await act(async () => { vi.advanceTimersByTime(41_000); });
    vi.useRealTimers();
    await flush();
    expect(card()?.querySelector(".sit-where")?.textContent).toBe("You read 2 pages, to the end");
    expect([...must(card()).querySelectorAll("button")]).toHaveLength(1);
    await press(host.querySelector<HTMLElement>('.sit-card [aria-label="Close"]'));
    expect(host.querySelector(".sit, .sit-stop")).toBeNull();
  });
  it("learns the pace from pages read one after another, and the time left in the PDF goes by it", async () => {
    fx.kv.set("mini.reader.pace.v1", { words: 6000, ms: (6000 / 115) * 60_000 });
    keep();
    await open();
    await vi.waitFor(() => expect(sewn()).toBe("27 min to go")); // 14 pages of 230 words at 120 a minute, the slowest it goes by
    expect(host.querySelector(".readleft")?.textContent).toContain("46 min left");
    const t = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(t + 60_000);
    await goTo(2);
    vi.mocked(Date.now).mockReturnValue(t + 61_000);
    await goTo(3); // a glance: not a sample
    vi.mocked(Date.now).mockRestore();
    expect((fx.kv.get("mini.reader.pace.v1") as { words: number }).words).toBe(6230);
    expect(fx.calls).toEqual([]);
  });
  it("remembers how far the person read, a little after each page", async () => {
    keep();
    await open();
    await goTo(2); await goTo(3);
    expect(stored()[0]?.far).toBe(1);
    await act(async () => { render(null, host); });
    await flush();
    expect(stored()[0]?.far).toBe(3);
  });
  it("goes on without storage, and says so once", async () => {
    await open();
    const { mini } = await import("@mini/sdk");
    const broken = vi.spyOn(mini.kv, "set").mockRejectedValue(new Error("full"));
    await pullTo(8);
    await pullTo(9);
    expect(ribbon()).toBeTruthy();
    expect(fx.toasts).toEqual(["Couldn't keep your stop on this device. It stays while this PDF is open."]);
    expect(spoken()).not.toContain("undefined");
    broken.mockRestore();
  });
});

describe("what the page has under the ribbon's end", () => {
  it("has the press of a finger that came down beside the silk; on the silk the ribbon has it", async () => {
    await set(ON);
    await open();
    const note = document.createElement("button"), pressed = vi.fn();
    note.addEventListener("click", pressed);
    must(host.querySelector(".stage")).append(note);
    vi.spyOn(must(ribbon()), "getBoundingClientRect").mockReturnValue(new DOMRect(588, 0, 12, 60));
    document.elementsFromPoint = () => [must(ribbon()), note];
    const tapAt = async (x: number) => { await point("pointerdown", 40, must(ribbon()), { clientX: x }); await point("pointerup", 40, window, { clientX: x }); await press(ribbon()); };
    await tapAt(575);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(note);
    expect(card()).toBeNull();
    // Nothing of the page there: the ribbon's own.
    document.elementsFromPoint = () => [must(ribbon())];
    await tapAt(575);
    expect(card()).not.toBeNull();
    await key("Escape");
    document.elementsFromPoint = () => [must(ribbon()), note];
    await tapAt(594);
    expect(card()).not.toBeNull();
    expect(pressed).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(document, "elementsFromPoint");
    note.remove();
  });
});
