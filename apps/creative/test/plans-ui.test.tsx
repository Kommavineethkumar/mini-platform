// @vitest-environment happy-dom
// When a session's follow-up is and when its cards are planned (PlanChips.tsx): the whole session for people who write and who only
// look, over one room, with Schedule played by a few lines. What is read, shown and written is in plans.test.ts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, openView: vi.fn(), call: vi.fn(), cap: vi.fn(), send: vi.fn(), copied: "", active: new Set<(a: boolean) => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call, intents: { send: fx.send },
    onActive: (cb: (a: boolean) => void) => { fx.active.add(cb); cb(true); return () => { fx.active.delete(cb); }; },
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: async () => [{ id: "dev.mini.notes", enabled: true }], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: fx.openView, toastError: vi.fn() },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import type { Item } from "../src/model";
import { planId } from "../src/planItems";
import { planTime } from "../src/plans";
import { Session } from "../src/Session";

const ASK = "schedule.origin.events.v1", CONTEXT = { account: "acc", org: "org", workspace: "ws_1" };
const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const at = (days: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + days); return d.setHours(hour, 0, 0, 0); };
const START = at(7, 15), END = at(7, 16);
const dayOf = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const card = (text: string): Item => ({ t: "card", text, lane: "ideas", by: asha, at: 1 });
const plan = (over: object = {}): Item => ({ t: "planned", event: "e1", title: "Follow-up: Offsite ideas", start: START, end: END, by: ben, at: 1, ...over }) as Item;
const event = (over: object = {}) => ({ id: "e1", start: START, end: END, title: "Follow-up: Offsite ideas", params: { session: "s-offsite" }, ...over });

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, clock: number, installed: boolean, answer: { events: object[]; incomplete?: true };
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  shared = sharedRoom([{ id: "c1", value: card("Fix login") }, { id: "c2", value: card("Hack week") }]);
  installed = true; answer = { events: [] }; clock = Date.now(); fx.copied = "";
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied = t; } } });
  fx.openView.mockReset(); fx.active.clear(); fx.send.mockReset().mockResolvedValue({ ok: true });
  fx.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: ASK }] : [] }));
  fx.call.mockReset().mockImplementation(async (action: string) => (action === ASK ? answer : { tasks: [], total: 0 }));
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const press = async (el: Element | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
async function open({ readOnly = false, personal = false, me = asha } = {}) {
  const room = shared.as(me, readOnly);
  fx.scope = personal ? { ...room.scope, kind: "personal", workspaceId: "ws_p", self: undefined, capabilities: { ...room.scope.capabilities, isPersonal: true } }
    : { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" };
  fx.room = { ...room, scope: fx.scope };
  await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush(); await flush();
}
const asks = () => fx.call.mock.calls.filter(([a]) => a === ASK);
const head = () => root.querySelector<HTMLElement>(".heading .follow-up");
const cardEl = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`);
const chip = (id = "c1") => cardEl(id)?.querySelector<HTMLButtonElement>(".card-plan") ?? null;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const words = (r: Element) => r.querySelector(".t")?.textContent?.trim() ?? r.textContent?.trim();
const row = (name: string) => rows().find((r) => words(r) === name);
const back = async () => { clock += 5000; await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };
const next = async () => {
  if (!root.querySelector(".recap-body")) await press(root.querySelector(".recap-toggle"));
  await press([...root.querySelectorAll(".recap-foot button")].find((b) => b.textContent === "What next"));
};

it("says when the follow-up is in the header and the recap, opens it, and tells the team's room once", async () => {
  answer = { events: [event()] };
  await open();
  expect(asks()).toEqual([[ASK, { app: "dev.mini.creative", params: { session: "s-offsite" } }, expect.objectContaining({ context: CONTEXT })]]);
  expect(head()?.textContent).toBe(`Follow-up ${planTime(START)}`);
  expect(head()?.getAttribute("aria-label")).toBe(`Follow-up ${planTime(START)}. Follow-up: Offsite ideas. Open it in Schedule`);
  expect(shared.value(planId("e1"))).toEqual({ t: "planned", event: "e1", title: "Follow-up: Offsite ideas", start: START, end: END, by: asha, at: clock });
  await press(head());
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: dayOf(START) } });
  await press(root.querySelector(".recap-toggle"));
  expect(root.querySelector(".recap-foot .follow-up")?.textContent).toBe(head()?.textContent);
  // Coming back asks again, by the id the room has now, and writes nothing while it is the same.
  const seq = shared.as(asha).get(planId("e1"))?.seq;
  await back();
  expect(asks()[1]?.[1]).toEqual({ app: "dev.mini.creative", params: { session: "s-offsite" }, ids: ["e1"] });
  expect(shared.as(asha).get(planId("e1"))?.seq).toBe(seq);
  answer = { events: [event({ start: at(8, 9), end: at(8, 10) })] };
  await back();
  expect(shared.value(planId("e1"))).toMatchObject({ start: at(8, 9), end: at(8, 10), by: asha });
  expect(head()?.textContent).toBe(`Follow-up ${planTime(at(8, 9))}`);
});

it("What next opens the follow-up once there is one, in place of planning it", async () => {
  await open();
  await next();
  expect(rows().map(words)).toContain("Plan a follow-up");
  await press(row("Plan a follow-up"));
  expect(fx.send).toHaveBeenCalledTimes(1);
  answer = { events: [event()] };
  await back();
  await next();
  expect(rows().map(words).filter((w) => w?.includes("follow-up"))).toEqual(["Open the follow-up"]);
  await press(row("Open the follow-up"));
  expect([fx.send.mock.calls.length, fx.openView.mock.calls.length]).toEqual([1, 1]);
});

it("a card says when it is planned, beside its task, and its menu has no new row", async () => {
  await shared.write([{ op: "set", id: planId("e2"), value: plan({ event: "e2", card: "c1", title: "Fix login" }) }]);
  answer = { events: [event({ id: "e2", title: "Fix login", params: undefined })] };
  await open();
  expect([chip()?.textContent, chip()?.getAttribute("aria-label"), chip()?.title, chip("c2"), head()]).toEqual([planTime(START), `Planned for ${planTime(START)}. Open it in Schedule`, "Fix login. Open it in Schedule", null, null]);
  expect(chip()?.parentElement?.className).toBe("card-led");
  await press(chip());
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e2", day: dayOf(START) } });
  await press(cardEl("c1")?.querySelector(".card-more button"));
  expect(rows().map(words).filter((w) => /plan|schedule|follow/i.test(w ?? ""))).toEqual([]);
  // Deleting the card takes it along, and Undo brings both back.
  await press(row("Delete"));
  expect(shared.ids()).toEqual(["c2"]);
  await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Undo"));
  expect([shared.ids().sort(), chip()?.textContent]).toEqual([["c1", "c2", planId("e2")], planTime(START)]);
});

it("an Only me event shows to its maker alone, and never goes into the room or what is copied", async () => {
  answer = { events: [{ id: "m1", start: START, end: END, private: true, params: { session: "s-offsite" } }, { id: "m2", start: START, end: END, private: true, params: { session: "s-offsite", card: "c1" } }] };
  await open();
  expect([head()?.textContent, head()?.title, chip()?.textContent]).toEqual([`Follow-up ${planTime(START)}`, "Only you can see it. Open it in Schedule", planTime(START)]);
  expect(shared.ids()).toEqual(["c1", "c2"]);
  await press(root.querySelector('header.bar button[aria-label="More"]'));
  await press(row("Copy summary"));
  expect(fx.copied).toContain("2 cards");
  expect(fx.copied).not.toContain("Next:");
});

it("Copy summary and Make a note say when the follow-up others can see is, once", async () => {
  answer = { events: [event()] };
  await open();
  await press(root.querySelector('header.bar button[aria-label="More"]'));
  await press(row("Copy summary"));
  expect(fx.copied.split(`Next: ${planTime(START)}`)).toHaveLength(2);
  await press(root.querySelector(".recap-toggle"));
  await press([...root.querySelectorAll(".recap-foot button")].find((b) => b.textContent === "Send or save"));
  await press(row("Make a note"));
  expect(fx.openView.mock.calls[0]?.[0].params.capture.text).toContain(` · Next: ${planTime(START)}\n`);
});

it("someone who can only look sees and opens it, and writes nothing", async () => {
  answer = { events: [event(), event({ id: "e2", params: { session: "s-offsite", card: "c1" } })] };
  await open({ readOnly: true });
  expect([head()?.textContent, chip()?.textContent]).toEqual([`Follow-up ${planTime(START)}`, planTime(START)]);
  expect(shared.ids()).toEqual(["c1", "c2"]);
  await press(head());
  expect(fx.openView).toHaveBeenCalledTimes(1);
});

it("in a personal workspace it shows and stays out of the session's room", async () => {
  answer = { events: [event()] };
  await open({ personal: true });
  expect(asks()[0]?.[2]).not.toHaveProperty("context");
  expect(head()?.textContent).toBe(`Follow-up ${planTime(START)}`);
  expect(shared.ids()).toEqual(["c1", "c2"]);
});

it("a teammate's shows without Schedule here, goes by this person's Schedule where there is one, and hides once it is gone there", async () => {
  await shared.write([{ op: "set", id: planId("e1"), value: plan() }]);
  installed = false;
  await open();
  expect([asks().length, head()?.textContent]).toEqual([0, `Follow-up ${planTime(START)}`]);
  installed = true;
  answer = { events: [event({ start: at(9, 11), end: at(9, 12), params: undefined })] };
  await back();
  expect(head()?.textContent).toBe(`Follow-up ${planTime(at(9, 11))}`);
  // Somebody else's: only they write it again.
  expect(shared.value(planId("e1"))).toEqual(plan());
  // An answer that does not come leaves what was read.
  fx.call.mockRejectedValueOnce(new Error("no"));
  await back();
  expect(head()?.textContent).toBe(`Follow-up ${planTime(at(9, 11))}`);
  answer = { events: [], incomplete: true };
  await back();
  expect(head()?.textContent).toBe(`Follow-up ${planTime(START)}`);
  answer = { events: [] };
  await back();
  expect(head()).toBeNull();
  expect(shared.value(planId("e1"))).toEqual(plan());
});

it("lists several behind one line, the soonest first", async () => {
  answer = { events: [event({ id: "e2", title: "Second look", start: at(9, 9), end: at(9, 10) }), event()] };
  await open();
  const line = head()?.querySelector("button");
  expect(line?.textContent).toBe(`Follow-up ${planTime(START)} and 1 more`);
  await press(line);
  expect(rows().map(words)).toEqual([`${planTime(START)}, Follow-up: Offsite ideas`, `${planTime(at(9, 9))}, Second look`]);
  await press(rows()[1]);
  expect(rows()).toEqual([]);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { eventId: "e2", day: dayOf(at(9, 9)) } }));
});

it("looks once a second at most, and shows one that comes from a teammate meanwhile without asking", async () => {
  await open();
  await act(async () => { window.dispatchEvent(new Event("focus")); for (const cb of [...fx.active]) cb(true); });
  await flush();
  expect([asks().length, head()]).toEqual([1, null]);
  await act(async () => { await shared.write([{ op: "set", id: planId("e1"), value: plan() }]); });
  await flush();
  expect([asks().length, head()?.textContent]).toEqual([1, `Follow-up ${planTime(START)}`]);
});

it("no longer says the follow-up was only sent, once the Schedule has it", async () => {
  localStorage.setItem("creative.came.s-offsite", JSON.stringify([{ what: "followUp", app: "dev.mini.schedule", at: 1, start: "2027-01-07T10:00" }, { what: "sent", app: "dev.mini.notes", at: 1 }]));
  const lines = () => [...root.querySelectorAll(".recap-sent li")].map((l) => l.querySelector("span")?.textContent);
  await open();
  await press(root.querySelector(".recap-toggle"));
  expect(lines()).toHaveLength(2);
  answer = { events: [event()] };
  await back();
  expect(lines()).toEqual(["Recap sent to Notes"]);
});
