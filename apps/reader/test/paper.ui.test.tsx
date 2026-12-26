// @vitest-environment happy-dom
// "Put a PDF where it belongs" (Labs) in the whole App: off, nothing is read, asked or drawn; on, the tag hangs on the first
// page only when the rules are sure and an app here can take the paper; what is sent is what the back shows, after the press;
// the stamp, Undo, late and odd answers, and a workspace that changes meanwhile. The session is already reading a PDF.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { KEPT_KEY } from "../src/core";
import type { ReaderSession } from "../src/session";
import type { PageScrollerProps, ScrollerFind } from "../src/view/PageScroller";
import { ACTIONS } from "../src/paper/places";
import { must } from "./labs-kit";
import { paper, type Row } from "./paper-kit";
import { paperKey } from "../src/paper/store";

type Call = { id: string; input: Record<string, unknown>; opts: { context?: { workspace: string }; onPending?: (id: string) => void } };
const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  settings: {} as Record<string, unknown>,
  on: new Map<string, Set<(v: unknown) => void>>(),
  find: null as ScrollerFind | null,
  shown: [] as number[],
  toasts: [] as { text: string; action?: string; error?: true }[],
  opened: [] as unknown[],
  workspace: "w1",
  kv: new Map<string, unknown>(),
  kvRefuses: false,
  reads: [] as string[],
  actions: [] as string[],
  asked: 0,
  calls: [] as unknown[],
  answer: (async () => ({})) as (id: string, input: Record<string, unknown>) => Promise<unknown>,
  /** Free room beside the page, in px. */
  gutter: 200,
  pane: 1000,
  words: [] as { x: number; y: number; w: number; h: number }[],
}));

vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")),
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return { workspace: h.workspace }; },
    get settings() { return h.settings; },
    kv: {
      get: async (k: string, w?: string) => { h.reads.push(k); if (h.kvRefuses || (w && w !== h.workspace)) throw new Error("no"); return h.kv.get(k) ?? null; },
      set: async (k: string, v: unknown, w?: string) => { if (h.kvRefuses || (w && w !== h.workspace)) throw new Error("no"); h.kv.set(k, structuredClone(v)); },
    },
    on: (name: string, cb: (v: unknown) => void) => { const all = h.on.get(name) ?? new Set(); h.on.set(name, all); all.add(cb); return () => { all.delete(cb); }; },
    cap: async (id: string, op: string) => { if (id === "actions.invoke" && op === "list") { h.asked++; return { actions: h.actions.map((a) => ({ id: a })) }; } return {}; },
    call: (id: string, input: Record<string, unknown>, opts: Call["opts"] = {}) => { h.calls.push({ id, input, opts }); return h.answer(id, input); },
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: (text: string, action?: string) => { h.toasts.push({ text, ...(action ? { action } : {}) }); }, toastError: (text: string) => { h.toasts.push({ text, error: true }); }, openView: (v: unknown) => { h.opened.push(v); } },
    intents: { initial: () => null, send: async () => ({ ok: true }) },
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
  PageScroller: ({ handle, find, overDrawn }: Pick<PageScrollerProps, "handle" | "find" | "overDrawn">) => {
    h.find = find ?? null;
    useLayoutEffect(() => { handle({ scrollToPage: () => {}, showMark: (n) => { h.shown.push(n); }, where: () => ({ page: 1, y: 0 }) }); return () => handle(null); }, []);
    const el = () => document.querySelector<HTMLElement>(".page"), divs = h.words.map((r) => ({ getBoundingClientRect: () => ({ left: 100 + r.x, top: 60 + r.y, width: r.w, height: r.h, right: 0, bottom: 0 }) })) as never;
    return <div class="pages"><div class="page" data-page="1" />{overDrawn?.({ page: 1, height: 800, el, text: { items: { strs: [], eol: [] }, divs }, textless: false })}{overDrawn?.({ page: 2, height: 800, el, text: null, textless: false })}</div>;
  },
}));

const real = Element.prototype.getBoundingClientRect;
const box = (x: number, y: number, w: number, hh: number) => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON: () => ({}) }) as DOMRect;
Element.prototype.getBoundingClientRect = function (this: Element) {
  if (this.classList.contains("page")) return box(100, 60, 600, 800);
  if (this.classList.contains("pages")) return box(88, 48, 612 + h.gutter, 824);
  if (this.classList.contains("stage")) return box(0, 0, h.pane, 700);
  return real.call(this);
};
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.classList.contains("stage") ? h.pane : this.classList.contains("page") ? 600 : 0; } });

const { App } = await import("../src/App");
await import("../src/paper/PaperDesk");

/** What is stored, but for the note that an opened PDF keeps its page (shelf/keep.ts). */
const written = () => [...h.kv.keys()].filter((k) => k !== KEPT_KEY);
const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
/** Effects run as each turn ends, so what one starts is there for the next. */
const settle = async (ms = 30) => { for (let left = ms; left > 0; left -= 15) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const emit = (name: string, v?: unknown) => act(() => { for (const fn of [...(h.on.get(name) ?? [])]) fn(v); });
const set = async (settings: Record<string, unknown>) => { h.settings = settings; await emit("settings", settings); await settle(120); };
const tag = () => host.querySelector<HTMLElement>(".paper");
const front = () => host.querySelector<HTMLButtonElement>(".paper-front");
const back = () => host.querySelector<HTMLElement>(".paper-back");
const press = async (el: HTMLElement | null | undefined) => { await act(() => { must(el).click(); }); await settle(); };
const field = (id: string) => must(back()?.querySelector<HTMLInputElement>(`[data-field="${id}"] :is(input, select, textarea)`));
const type = async (id: string, value: string) => { await act(() => { const f = field(id); f.value = value; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); };
const fields = () => Object.fromEntries([...(back()?.querySelectorAll<HTMLElement>("[data-field]") ?? [])].map((r) => [r.dataset.field, r.querySelector<HTMLInputElement>("input, select, textarea")?.value ?? r.querySelector("[role=switch]")?.getAttribute("aria-checked")]));
const go = () => back()?.querySelector<HTMLButtonElement>("button.primary");
const calls = (id?: string) => (h.calls as Call[]).filter((c) => !id || c.id === id);
const toastPress = async (action: string) => { await emit("command", { name: "toast.action", args: { action } }); await settle(); };

const BILL: Row[] = ["# City Power Ltd", "Your electricity bill", "accounts@citypower.example", ["Account number", "8812 4410"], ["Bill date", "1 December 2026"], ["Amount due", "€84.20"], ["Pay by", "3 January 2027"], "", "Billing period: 1 November 2026 to 30 November 2026", "", "Card 4111 1111 1111 1111"];
const HOTEL: Row[] = ["# Hotel Giotto", "Reservation confirmation", "Confirmation number: 88213391", ["Check-in", "14 May 2027"], ["Check-out", "18 May 2027"], "1 room, 2 guests"];
const LETTER: Row[] = ["# Dear customer", "Thank you for your letter of 2 December 2026 about €84.20."];
const open = async (rows: Row[], path = "papers/power.pdf", more: Record<string, unknown> = {}) => {
  await act(() => {
    const s = session(), p = paper(rows);
    s.doc = {} as never;
    (s as unknown as { saveTo: unknown }).saveTo = path ? { context: { workspace: h.workspace } } : null;
    s.itemsOf = (n) => p.items(n);
    s.state = { ...s.state, status: "ready", name: "power.pdf", title: "Power", path, pages: 1, page: 1, rotation: 0, generation: s.state.generation + 1, model: p.model, extracted: 1, textless: false, textFailed: false, outline: [], ...more };
    s.goto(1);
  });
  await settle(160);
};
const BILLS_ANSWER = { bill: { id: "b1" }, undo: { action: "bills.restore.v1", input: { id: "b1", change: 1 } } };
const answers = (over: Record<string, unknown> = {}) => async (id: string) => {
  const a = { "bills.upcoming.v1": { currency: "EUR" }, "bills.add.v1": BILLS_ANSWER, "bills.restore.v1": { id: "b1" }, ...over }[id];
  if (a instanceof Error) throw a;
  return a;
};

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 10), toFake: ["Date"] });
  Object.assign(h, { settings: { labsPaperTag: true }, workspace: "w1", kvRefuses: false, asked: 0, actions: [...ACTIONS], gutter: 200, pane: 1000, words: [], answer: answers() });
  h.kv.clear(); h.find = null;
  for (const list of [h.shown, h.toasts, h.opened, h.reads, h.calls]) list.length = 0;
  await act(async () => { render(<App />, host); });
  await settle();
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.useRealTimers(); });

describe("off", () => {
  it("reads nothing, asks nothing and draws nothing, and goes when it is switched off", async () => {
    await set({});
    h.reads.length = 0;
    await open(BILL);
    expect([tag(), back(), h.asked, h.calls.length, h.reads.filter((k) => k === paperKey("w1")).length]).toEqual([null, null, 0, 0, 0]);
    await set({ labsPaperTag: "true" });
    expect(tag()).toBeNull();
    await set({ labsPaperTag: true });
    await vi.waitFor(() => expect(tag()).toBeTruthy());
    await press(front());
    expect(back()).toBeTruthy();
    await set({});
    expect([tag(), back()]).toEqual([null, null]);
  });
});

describe("the tag", () => {
  it("says what it is, its facts and where it goes, hung on page 1 alone, and swings once", async () => {
    await open(BILL);
    expect(host.querySelectorAll(".paper")).toHaveLength(1);
    expect(tag()?.dataset.as).toBe("beside");
    expect(tag()?.hasAttribute("data-fresh")).toBe(true);
    expect([...must(front()).querySelectorAll(".paper-word, .paper-fact, .paper-to")].map((e) => e.textContent)).toEqual(["Bill", "€84.20", expect.stringMatching(/^due .*3/), "Bills"]);
    expect(front()?.getAttribute("aria-label")).toMatch(/^Bill, €84\.20, due .*\. Look it over to add it to Bills$/);
    await settle(1400);
    expect(tag()?.hasAttribute("data-fresh")).toBe(false);
    // Hanging it sends nothing and reads no app.
    expect(h.calls).toEqual([]);
  });
  it("is a slim line where it has no room, on the side that is free, and is not drawn over words", async () => {
    h.gutter = 0;
    await open(BILL);
    expect([tag()?.dataset.as, tag()?.dataset.side]).toEqual(["line", "right"]);
    h.words = [{ x: 400, y: 4, w: 150, h: 10 }];
    await open(BILL, "b.pdf");
    expect([tag()?.dataset.as, tag()?.dataset.side]).toEqual(["line", "left"]);
    h.words = [{ x: 10, y: 4, w: 580, h: 10 }];
    await open(BILL, "c.pdf");
    expect(tag()).toBeNull();
  });
  it("is at the start of the reading view too", async () => {
    await open(BILL);
    await act(() => { host.querySelector<HTMLButtonElement>(".skip")?.click(); });
    await settle();
    expect(host.querySelector(".stage > .paper")?.getAttribute("data-as")).toBe("reading");
    await press(front());
    expect(back()).toBeTruthy();
  });
  it("says nothing about a letter, a long PDF, or a paper no app here takes, and asks no app for a letter", async () => {
    await open(LETTER);
    expect([tag(), h.asked]).toEqual([null, 0]);
    await open(BILL, "long.pdf", { pages: 13 });
    expect([tag(), h.asked]).toEqual([null, 0]);
    h.actions = ["spending.add.v1", "notes.create.v1"];
    await open(BILL, "x.pdf");
    expect([tag(), h.asked]).toEqual([null, 1]);
  });
  it("comes and goes with the app that takes it", async () => {
    h.actions = [];
    await open(BILL);
    expect(tag()).toBeNull();
    h.actions = [...ACTIONS];
    await emit("visibility", true);
    await settle();
    await press(front());
    expect(back()).toBeTruthy();
    h.actions = [];
    await emit("visibility", true);
    await settle();
    expect([tag(), back()]).toEqual([null, null]);
  });
  it("put away, stays away for that file and no other", async () => {
    await open(BILL);
    await press(host.querySelector<HTMLElement>('[aria-label="Not this one"]'));
    expect(tag()).toBeNull();
    await open(BILL, "other.pdf");
    expect(tag()).toBeTruthy();
    await open(BILL);
    expect(tag()).toBeNull();
    expect(h.kv.get("mini.reader.paper.v1:w1")).toEqual([{ doc: "p:papers/power.pdf", at: expect.any(Number), mark: "no" }]);
  });
  it("does not come when storage cannot say what was decided", async () => {
    h.kvRefuses = true;
    await open(BILL);
    expect([tag(), h.asked]).toEqual([null, 0]);
  });
});

describe("the back", () => {
  it("shows every line that will be sent, and lights the words each was read from while it has the focus", async () => {
    await open(BILL);
    await press(front());
    expect(fields()).toEqual({ name: "City Power Ltd", amount: "84.20", often: "1 month", next: "2027-01-03", byHand: "true" });
    expect(document.activeElement).toBe(back());
    expect(h.find?.passage).toBeUndefined();
    await act(() => { field("amount").focus(); });
    await settle();
    expect(h.find?.passage).toMatchObject({ page: 1, text: "Amount due | €84.20", marks: [[13, 19]] });
    expect(h.shown).toEqual([1]);
    await act(() => { must(back()?.querySelector<HTMLElement>("[role=switch]")).focus(); });
    expect(h.find?.passage).toBeUndefined();
    // Nothing of the paper has left: only the currency was asked.
    expect(calls().map((c) => [c.id, c.input])).toEqual([["bills.upcoming.v1", { days: 1 }]]);
  });
  it("closes with Escape, which goes no further, and gives the focus back to the tag", async () => {
    await open(BILL);
    await press(front());
    await act(() => { field("amount").focus(); });
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    await act(() => { field("amount").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    window.removeEventListener("keydown", outside);
    expect([back(), document.activeElement, outside.mock.calls.length, h.find]).toEqual([null, front(), 0, null]);
  });
  it("another currency: says so and leaves the amount to the person", async () => {
    h.answer = answers({ "bills.upcoming.v1": { currency: "USD" } });
    await open(BILL);
    await press(front());
    expect(fields().amount).toBe("");
    expect(back()?.textContent).toMatch(/The paper says €84\.20\. Bills keeps amounts in US dollars, and nothing is converted\./i);
    await press(go());
    expect(back()?.querySelector(".paper-said")?.textContent).toBe("Fill in “Amount”.");
    expect(document.activeElement).toBe(field("amount"));
    expect(calls("bills.add.v1")).toEqual([]);
  });
  it("a payment that comes once is not put in Bills: Spending takes it, on the day the person gives", async () => {
    h.answer = answers({ "spending.setup.v1": { currency: { code: "EUR" } }, "spending.add.v1": { entry: { id: "e1", date: "2026-12-24" }, undo: { action: "spending.delete.v1", input: { id: "e1" } } } });
    await open(BILL.filter((r) => typeof r !== "string" || !r.startsWith("Billing")));
    await press(front());
    expect([...(back()?.querySelectorAll('[role="radio"]') ?? [])].map((b) => b.textContent)).toEqual(["Bills", "Spending"]);
    await press(go());
    expect(back()?.querySelector(".paper-said")?.textContent).toBe("Choose how often.");
    await type("often", "once");
    expect(back()?.textContent).toContain("Bills keeps payments that come again.");
    await press(go());
    expect(fields()).toEqual({ what: "City Power Ltd", amount: "84.20", date: "" });
    await type("date", "2026-12-24");
    await press(go());
    expect(calls("spending.add.v1").map((c) => c.input)).toEqual([{ what: "City Power Ltd", amount: 84.2, date: "2026-12-24", currency: "EUR", key: expect.stringMatching(/^reader\.paper:[0-9a-f]{32}$/) }]);
    expect(calls("bills.add.v1")).toEqual([]);
    await press(front());
    expect(h.opened).toEqual([{ app: "dev.mini.spending", view: "main", params: { month: "2026-12", entry: "e1" } }]);
  });
});

describe("a booking", () => {
  const TRIPS = { trips: [{ id: "t1", name: "Lisbon", dates: "1 to 4 Mar", from: "2027-03-01", to: "2027-03-04", status: "ahead" }, { id: "t2", name: "Tuscany", dates: "14 to 21 May", from: "2027-05-14", to: "2027-05-21", status: "ahead", shared: { with: "Studio", iGo: true } }] };
  it("goes to the trip that holds its days, and says who sees it there", async () => {
    h.answer = answers({ "trips.list.v1": TRIPS, "trips.booking.add.v1": { booking: { id: "k1" }, undo: { action: "trips.remove.v1", input: { trip: "t2", items: ["k1"] } } } });
    await open(HOTEL);
    expect(calls().map((c) => [c.id, c.input])).toEqual([["trips.list.v1", { filter: "ahead" }]]);
    await press(front());
    expect(fields()).toEqual({ trip: "t2", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-18", code: "88213391" });
    expect(back()?.textContent).toContain("This trip is shared with Studio. They see the booking, but not its code.");
    await press(go());
    expect(calls("trips.booking.add.v1").map((c) => c.input)).toEqual([{ trip: "t2", type: "stay", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-18", code: "88213391" }]);
  });
  it("has no tag with no trip, or when Trips does not answer", async () => {
    h.answer = answers({ "trips.list.v1": { trips: [] } });
    await open(HOTEL);
    expect(tag()).toBeNull();
    h.answer = () => new Promise(() => {});
    await open(HOTEL, "h2.pdf");
    expect(tag()).toBeNull();
  });
  it("asks which trip when none holds the days", async () => {
    h.answer = answers({ "trips.list.v1": { trips: [TRIPS.trips[0]] } });
    await open(HOTEL);
    await press(front());
    await press(go());
    expect(back()?.querySelector(".paper-said")?.textContent).toBe("Choose the trip.");
  });
});

describe("adding", () => {
  const add = async () => { await press(front()); await press(go()); };
  it("sends exactly the lines on the tag, once, on the press; then the stamp, which opens the bill", async () => {
    await open(BILL);
    await press(front());
    await type("name", "Power at home");
    await press(go());
    expect(calls("bills.add.v1")).toEqual([{ id: "bills.add.v1", input: { name: "Power at home", amount: 84.2, howOften: "1 month", next: "2027-01-03", payMyself: true }, opts: { context: { workspace: "w1" }, onPending: expect.any(Function) } }]);
    expect(JSON.stringify(h.calls)).not.toMatch(/4111|power\.pdf|papers|8812|@/);
    expect(back()).toBeNull();
    expect(host.querySelector(".paper-stamp")?.textContent).toMatch(/^In Bills · .*24/);
    expect(h.toasts).toEqual([{ text: "Added to Bills", action: "Undo" }]);
    await press(front());
    expect(h.opened).toEqual([{ app: "dev.mini.bills", view: "main", params: { bill: "b1" } }]);
    // Opened again, it is stamped, and nothing is read or asked for it.
    h.asked = 0; h.calls.length = 0;
    await open(LETTER, "letter.pdf");
    expect(tag()).toBeNull();
    await open(BILL);
    expect(host.querySelector(".paper-stamp")?.textContent).toMatch(/^In Bills/);
    expect([h.asked, h.calls.length]).toEqual([0, 0]);
  });
  it("Undo takes it out again, by Bills' own action, and the stamp with it", async () => {
    await open(BILL);
    await add();
    await toastPress("Open");
    expect([calls("bills.restore.v1"), h.opened]).toEqual([[], []]);
    await toastPress("Undo");
    expect(calls("bills.restore.v1").map((c) => c.input)).toEqual([{ id: "b1", change: 1 }]);
    expect([host.querySelector(".paper-stamp"), !!tag(), h.kv.get("mini.reader.paper.v1:w1")]).toEqual([null, true, []]);
    await toastPress("Undo");
    expect(calls("bills.restore.v1")).toHaveLength(1);
  });
  it("offers to open it instead of an Undo that is not the app's own, or that this app does not offer", async () => {
    h.answer = answers({ "bills.add.v1": { bill: { id: "b1" }, undo: { action: "files.delete.v1", input: { path: "/" } } } });
    await open(BILL);
    await add();
    expect(h.toasts).toEqual([{ text: "Added to Bills", action: "Open" }]);
    h.answer = answers({ "bills.add.v1": { bill: { id: "b2" } } }); h.toasts.length = 0; h.actions = ["bills.add.v1"];
    await open(BILL, "two.pdf");
    await add();
    // Both messages can be on screen: each button opens its own bill, and neither takes the stamp off.
    const second = h.toasts[0]?.action ?? "";
    expect(second.trim()).toBe("Open");
    expect(second).not.toBe("Open");
    await toastPress("Open"); await toastPress(second); await toastPress(second);
    expect(h.opened).toEqual(["b1", "b2"].map((bill) => ({ app: "dev.mini.bills", view: "main", params: { bill } })));
    expect(host.querySelector(".paper-stamp")).toBeTruthy();
    // In another workspace the bill is not there to open.
    await open(BILL, "three.pdf");
    await add();
    const third = h.toasts.at(-1)?.action ?? "";
    h.workspace = "w2";
    await toastPress(third);
    h.workspace = "w1";
    expect(h.opened).toHaveLength(2);
    expect(h.toasts.at(-1)?.text).toBe("That is in Bills, in the workspace you added it from.");
  });
  it("an Undo that fails says so and leaves the stamp", async () => {
    h.answer = answers({ "bills.restore.v1": new Error("gone") });
    await open(BILL);
    await add();
    await toastPress("Undo");
    expect(h.toasts.at(-1)).toEqual({ text: "Could not take this out of Bills. Open Bills to remove it there.", error: true });
    expect(host.querySelector(".paper-stamp")).toBeTruthy();
  });
  it("a refusal is one calm sentence, the back stays, and it can be tried again", async () => {
    h.answer = answers({ "bills.add.v1": new Error("You already have a bill called “City Power Ltd”.") });
    await open(BILL);
    await add();
    expect(back()?.querySelector(".paper-said")?.textContent).toBe("Bills did not add this. You already have a bill called “City Power Ltd”.");
    expect([h.toasts, host.querySelector(".paper-stamp"), written()]).toEqual([[], null, []]);
    h.answer = answers();
    await press(go());
    expect(host.querySelector(".paper-stamp")).toBeTruthy();
  });
  it("an answer that says nothing is not taken for a yes", async () => {
    h.answer = answers({ "bills.add.v1": { ok: true } });
    await open(BILL);
    await add();
    expect(back()?.querySelector(".paper-said")?.textContent).toBe("Bills gave no clear answer. Look in Bills before you add this again.");
    expect(host.querySelector(".paper-stamp")).toBeNull();
  });
  it("waits without a second send, and says when it waits for approval", async () => {
    let done: (v: unknown) => void = () => {};
    h.answer = (id) => (id === "bills.add.v1" ? new Promise((r) => { done = r; }) : answers()(id));
    await open(BILL);
    await add();
    await act(() => { back()?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect([calls("bills.add.v1").length, go()?.disabled]).toEqual([1, true]);
    await act(() => { calls("bills.add.v1")[0]?.opts.onPending?.("r1"); });
    expect(back()?.querySelector(".paper-said")?.textContent).toBe("Waiting for your approval in Requests.");
    await act(async () => { done(BILLS_ANSWER); });
    await settle();
    expect(host.querySelector(".paper-stamp")).toBeTruthy();
  });
  it("an answer that comes after another PDF was opened stamps the right one", async () => {
    let done: (v: unknown) => void = () => {};
    h.answer = (id) => (id === "bills.add.v1" ? new Promise((r) => { done = r; }) : answers()(id));
    await open(BILL);
    await add();
    await open(LETTER, "letter.pdf");
    await act(async () => { done(BILLS_ANSWER); });
    await settle();
    expect(tag()).toBeNull();
    expect(h.kv.get("mini.reader.paper.v1:w1")).toMatchObject([{ doc: "p:papers/power.pdf", mark: { place: "bills", thing: "b1" } }]);
  });
  it("another workspace meanwhile: the tag goes, and nothing is written there", async () => {
    let done: (v: unknown) => void = () => {};
    h.answer = (id) => (id === "bills.add.v1" ? new Promise((r) => { done = r; }) : answers()(id));
    await open(BILL);
    await add();
    h.workspace = "w2";
    await emit("context");
    await settle(120);
    expect([tag(), back()]).toEqual([null, null]);
    await act(async () => { done(BILLS_ANSWER); });
    await settle();
    expect(written()).toEqual([]);
    expect(calls("bills.add.v1")[0]?.opts.context).toEqual({ workspace: "w1" });
    expect(h.toasts.at(-1)?.text).toMatch(/^Added to Bills/);
  });
  it("the stamp can be taken off, which leaves the bill where it is", async () => {
    await open(BILL);
    await add();
    await press(host.querySelector<HTMLElement>('[aria-label="Take the stamp off"]'));
    expect(host.querySelector(".paper-stamp")).toBeNull();
    await settle(120);
    expect(tag()).toBeTruthy();
    expect(calls("bills.restore.v1")).toEqual([]);
  });
});

it("a PDF from the computer is known by its fingerprint, or only while it is open", async () => {
  session().fileId = () => Promise.resolve("ab".repeat(16));
  await open(BILL, "");
  await press(front()); await press(go());
  expect(h.kv.get("mini.reader.paper.v1:w1")).toMatchObject([{ doc: `f:${"ab".repeat(16)}` }]);
  session().fileId = () => Promise.resolve("");
  h.kv.clear();
  await open(BILL, "");
  await press(front()); await press(go());
  expect([host.querySelector(".paper-stamp")?.textContent?.startsWith("In Bills"), h.kv.size]).toEqual([true, 0]);
  await open(BILL, "");
  expect(host.querySelector(".paper-stamp")).toBeNull();
});
