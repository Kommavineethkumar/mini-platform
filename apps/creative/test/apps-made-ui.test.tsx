// @vitest-environment happy-dom
// The apps made from a session and its cards (AppChips.tsx, LedTo.tsx): the whole session for the maker, a teammate and people who
// only look, over one room, with Builder played by a few lines. What is read, shown and written is in appsMade.test.ts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, openView: vi.fn(), call: vi.fn(), cap: vi.fn(), request: vi.fn(), send: vi.fn(), active: new Set<(a: boolean) => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call, intents: { send: fx.send },
    onActive: (cb: (a: boolean) => void) => { fx.active.add(cb); cb(true); return () => { fx.active.delete(cb); }; },
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: fx.request, kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: fx.openView, toastError: vi.fn() },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { madeId } from "../src/madeItems";
import type { Item } from "../src/model";
import { planTime } from "../src/plans";
import { Session } from "../src/Session";

const ASK = "builder.origin.apps.v1", PLANS = "schedule.origin.events.v1", BOARD = "teamboard.work.tasks.v1", CONTEXT = { account: "acc", org: "org", workspace: "ws_1" };
const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const card = (text: string): Item => ({ t: "card", text, lane: "ideas", by: asha, at: 1 });
const made = (over: object = {}): Item => ({ t: "made", project: "p1", name: "Tally", by: ben, at: 1, ...over }) as Item;
const app = (over: object = {}) => ({ id: "p1", name: "Tally", version: 1, params: { session: "s-offsite" }, ...over });
const ofCard = { params: { session: "s-offsite", card: "c1" } };
const BUILDER = { id: "dev.mini.builder", enabled: true }, TALLY = { id: "com.acme.tally", enabled: true };

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, clock: number, offers: string[], apps: object[], events: object[], tasks: object[];
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  shared = sharedRoom([{ id: "c1", value: card("Count tea") }, { id: "c2", value: card("Hack week") }]);
  offers = [ASK]; apps = []; events = []; tasks = []; clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  fx.openView.mockReset(); fx.active.clear();
  fx.request.mockReset().mockImplementation(async () => [BUILDER]);
  fx.cap.mockReset().mockImplementation(async () => ({ actions: offers.map((id) => ({ id })) }));
  fx.call.mockReset().mockImplementation(async (action: string) => (action === ASK ? { apps } : action === PLANS ? { events } : { tasks, total: tasks.length }));
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const press = async (el: Element | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
async function open({ readOnly = false, personal = false } = {}) {
  const room = shared.as(asha, readOnly);
  fx.scope = personal ? { ...room.scope, kind: "personal", workspaceId: "ws_p", self: undefined, capabilities: { ...room.scope.capabilities, isPersonal: true } }
    : { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" };
  fx.room = { ...room, scope: fx.scope };
  await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush(); await flush();
}
const asks = () => fx.call.mock.calls.filter(([a]) => a === ASK);
const head = () => root.querySelector<HTMLElement>(".heading .made-app");
const chips = (id = "c1") => [...root.querySelectorAll<HTMLElement>(`[data-card="${id}"] .card-led .card-app`)];
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const words = (r: Element) => r.querySelector(".t")?.textContent?.trim() ?? r.textContent?.trim();
const back = async () => { clock += 5000; await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };

it("a card says which app was made from it, opens it in Builder, and tells the team's room once", async () => {
  apps = [app(ofCard)];
  await open();
  expect(asks()).toEqual([[ASK, { app: "dev.mini.creative", params: { session: "s-offsite" } }, expect.objectContaining({ context: CONTEXT })]]);
  expect(chips().map((c) => [c.tagName, c.textContent, c.getAttribute("aria-label")])).toEqual([["BUTTON", "Tally", "Made into the app Tally. Open it in Builder"]]);
  expect([chips("c2").length, head()]).toEqual([0, null]);
  expect(shared.value(madeId("p1"))).toEqual({ t: "made", project: "p1", card: "c1", name: "Tally", by: asha, at: clock });
  await press(chips()[0]);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
  // Coming back asks again and writes only what is new: here its name, and its id once it is published.
  const seq = () => shared.as(asha).get(madeId("p1"))?.seq, was = seq();
  await back();
  expect([asks().length, seq()]).toEqual([2, was]);
  apps = [app({ ...ofCard, name: "Tea tally", published: true, appId: "com.acme.tally" })];
  await back();
  expect([chips()[0]?.textContent, shared.value(madeId("p1"))]).toEqual(["Tea tally", expect.objectContaining({ name: "Tea tally", app: "com.acme.tally", card: "c1" })]);
  // Deleting the card takes it along, and Undo brings both back.
  await press(root.querySelector('[data-card="c1"] .card-more button'));
  await press(rows().find((r) => words(r) === "Delete"));
  expect(shared.ids()).toEqual(["c2"]);
  await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Undo"));
  expect([shared.ids().sort(), chips()[0]?.textContent]).toEqual([["c1", "c2", madeId("p1")], "Tea tally"]);
});

it("the header and the recap name the app of the whole session, and several behind one line", async () => {
  apps = [app()];
  await open();
  expect([head()?.tagName, head()?.textContent, head()?.getAttribute("aria-label"), chips().length]).toEqual(["BUTTON", "App Tally", "App Tally. Open it in Builder", 0]);
  await press(root.querySelector(".recap-toggle"));
  expect(root.querySelector(".recap-foot .made-app")?.textContent).toBe("App Tally");
  apps = [app({ id: "p2", name: "Rota" }), app()];
  await back();
  const line = head()?.querySelector("button");
  expect(line?.textContent).toBe("2 apps");
  await press(line);
  expect(rows().map(words)).toEqual(["Rota, In Builder", "Tally, In Builder"]);
  await press(rows()[1]);
  expect(rows()).toEqual([]);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
});

it("a teammate's opens the app where it is installed, and is words with whose Builder it is in where it is not", async () => {
  await shared.write([{ op: "set", id: "made:p1", value: made({ app: "com.acme.tally", card: "c1" }) }, { op: "set", id: "made:p2", value: made({ project: "p2", name: "Rota" }) }]);
  fx.request.mockImplementation(async () => [BUILDER, TALLY]);
  await open();
  expect(chips()[0]?.getAttribute("aria-label")).toBe("Made into the app Tally. Open it");
  await press(chips()[0]);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "com.acme.tally", view: "main", params: {} });
  expect([head()?.tagName, head()?.title, head()?.textContent]).toEqual(["SPAN", "In Ben's Builder", "App Rota. In Ben's Builder"]);
  expect(root.querySelector(".heading .made-app button")).toBeNull();
  // Which apps are here is read once, and nobody else's app is written again.
  await back();
  expect(fx.request).toHaveBeenCalledTimes(1);
  expect(shared.value("made:p1")).toEqual(made({ app: "com.acme.tally", card: "c1" }));
});

it("a teammate's that is not installed here, or is turned off, is not a button", async () => {
  await shared.write([{ op: "set", id: "made:p1", value: made({ app: "com.acme.tally", card: "c1" }) }]);
  fx.request.mockImplementation(async () => [BUILDER, { ...TALLY, enabled: false }]);
  await open();
  expect(chips().map((c) => [c.tagName, c.title, c.textContent])).toEqual([["SPAN", "In Ben's Builder", "Made into the app Tally. In Ben's Builder"]]);
});

it("someone who can only look sees and opens it, and writes nothing", async () => {
  apps = [app(), app({ id: "p2", ...ofCard })];
  await open({ readOnly: true });
  expect([head()?.textContent, chips().length, shared.ids()]).toEqual(["App Tally", 1, ["c1", "c2"]]);
  await press(head());
  expect(fx.openView).toHaveBeenCalledTimes(1);
});

it("in a personal workspace it shows and stays out of the session's room", async () => {
  apps = [app()];
  await open({ personal: true });
  expect(asks()[0]?.[2]).not.toHaveProperty("context");
  expect([head()?.textContent, shared.ids()]).toEqual(["App Tally", ["c1", "c2"]]);
});

it("asks nothing without Builder, and says so in plain words when it is pressed there", async () => {
  await shared.write([{ op: "set", id: "made:p1", value: made({ by: asha }) }]);
  offers = [];
  fx.request.mockImplementation(async () => []);
  await open();
  expect(asks()).toEqual([]);
  await press(head());
  expect(fx.openView).not.toHaveBeenCalled();
  expect(root.querySelector(".creative-notice")?.textContent).toContain("Builder is not installed here.");
});

it("folds into one line once the Board, a follow-up and an app all show, in the header and in the recap", async () => {
  const start = clock + 86_400_000;
  offers = [ASK, PLANS, BOARD];
  apps = [app()];
  events = [{ id: "e1", title: "Follow-up: Offsite ideas", start, end: start + 1000, params: { session: "s-offsite" } }];
  await open();
  expect([...root.querySelectorAll(".heading .on-tasks")].map((c) => c.textContent)).toEqual([`Follow-up ${planTime(start)}`, "App Tally"]);
  tasks = [{ id: "t1", title: "Book the boat", column: "Doing", done: false, assignee: "Priya" }];
  await back();
  expect([...root.querySelectorAll(".heading .on-tasks")].map((c) => c.textContent)).toEqual(["Led to 3 things"]);
  await press(root.querySelector(".heading .led-to button"));
  expect(rows().map(words)).toEqual(["Book the boat, Doing · Priya", `${planTime(start)}, Follow-up: Offsite ideas`, "Tally, In Builder"]);
  await press(rows()[2]);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
  await press(root.querySelector(".recap-toggle"));
  expect([...root.querySelectorAll(".recap-foot .on-tasks")].map((c) => c.textContent)).toEqual(["Led to 3 things"]);
});
