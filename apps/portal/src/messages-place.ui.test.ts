// @vitest-environment happy-dom
// Where a reader is in a conversation: the line where new messages start, the days, and the way to either end.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";

const DAY = 86_400_000;
type Msg = { id: string; seq: number; from: string; body: string; at: number };
const world = vi.hoisted(() => ({ list: [] as Msg[], read: 0, marked: [] as number[], say: (_: Msg) => {} }));
const msg = (n: number, from: string, at = Date.now()): Msg => ({ id: `m${n}`, conversation: "c1", seq: n, from, body: `Line ${n}`, mentions: [], hops: 0, at }) as Msg;

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async () => ({ canReact: false, canChange: false, reactions: [] }),
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = () => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: world.list.length, lastAt: 9,
    mine: [{ address: "user:amy", readSeq: world.read, unread: world.list.length - world.read }], unread: world.list.length - world.read });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv()], get: async () => ({ ...conv(), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({ id, close() {}, subscribe: (kind: string, f: (m: Msg) => void) => { if (kind === "message") world.say = f; return () => {}; }, markRead: async (m: { seq: number }) => { world.marked.push(m.seq); }, send: async () => msg(99, "user:amy"),
      history: async (since?: number, limit = 50) => (since === undefined ? world.list.slice(-limit) : world.list.filter((m) => m.seq > since).slice(0, limit)) }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {}, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
let hidden = false;
// The log is 300 px high and each line in it 30 px, so there is an end to be away from.
const LINE = 30, VIEW = 300;
const log = () => root.querySelector<HTMLElement>(".msg-log");
const lines = () => [...(log()?.querySelectorAll(".msg-items > li") ?? [])];
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => {
  Object.assign(world, { list: [], read: 0, marked: [] });
  hidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this === log() ? VIEW : 0; });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this === log() ? lines().length * LINE : 0; });
  const at = new WeakMap<HTMLElement, number>();
  Object.defineProperty(HTMLElement.prototype, "scrollTop", { configurable: true,
    get(this: HTMLElement) { return at.get(this) ?? 0; },
    set(this: HTMLElement, v: number) { at.set(this, Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight))); } });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = lines().indexOf(this);
    return { top: i < 0 ? 0 : i * LINE - (log()?.scrollTop ?? 0), left: 0, right: 0, bottom: 0, width: 0, height: LINE, x: 0, y: 0, toJSON() {} } as DOMRect;
  });
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); Reflect.deleteProperty(HTMLElement.prototype, "scrollTop"); });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 3)); }); };
async function mount() {
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1" } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const scrollTo = async (top: number) => { await act(async () => { log()!.scrollTop = top; log()!.dispatchEvent(new Event("scroll")); }); };
const comes = async (m: Msg) => { await act(async () => { world.list = [...world.list, m]; world.say(m); }); await settle(); };
const look = async (away: boolean) => { hidden = away; await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await settle(); };
const over = () => lines().flatMap((l, i) => (l.classList.contains("msg-over") ? [[l.textContent, lines()[i + 1]?.getAttribute("data-id")]] : []));
const jump = () => root.querySelector<HTMLButtonElement>(".msg-jump button");
const many = (n: number) => Array.from({ length: n }, (_, i) => msg(i + 1, "user:bea"));

it("opens where new messages start, and keeps that line once they are read", async () => {
  Object.assign(world, { list: many(40), read: 12 });
  await mount();
  expect(over()).toEqual([["New messages start here", "m13"]]);
  expect(world.marked).toEqual([40]);
  // The line is the 13th of 41, a little below the top edge.
  expect(log()!.scrollTop).toBe(12 * LINE - VIEW / 6);
  await comes(msg(41, "user:bea"));
  expect(log()!.scrollTop).toBe(12 * LINE - VIEW / 6);
  expect(over()).toEqual([["New messages start here", "m13"]]);
});

it("opens at the end when everything new fits, or was read", async () => {
  Object.assign(world, { list: many(40), read: 38 });
  await mount();
  expect(over()).toHaveLength(1);
  expect(log()!.scrollTop).toBe(41 * LINE - VIEW);
  expect(jump()).toBeNull();
});

it("offers the way back to the first new message when it is further back than what is loaded", async () => {
  Object.assign(world, { list: many(90), read: 20 });
  await mount();
  expect(over()).toEqual([]);
  expect(jump()?.textContent).toBe("Go to the first new message");
  await act(async () => jump()!.click());
  await settle();
  await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
  expect(over()).toEqual([["New messages start here", "m21"]]);
  expect(log()!.scrollTop).toBe(20 * LINE - VIEW / 6);
  expect(document.activeElement).toBe(log());
});

it("counts what comes in while reading further up, and goes to it", async () => {
  Object.assign(world, { list: many(40), read: 40 });
  await mount();
  await scrollTo(100);
  expect(jump()?.textContent).toBe("Newest");
  await comes(msg(41, "user:bea"));
  await comes(msg(42, "user:amy"));
  await comes(msg(43, "user:bea"));
  expect(jump()?.textContent).toBe("2 new messages");
  expect(log()!.scrollTop).toBe(100);
  expect(over()).toEqual([["New messages start here", "m41"]]);
  const to = vi.fn();
  log()!.scrollTo = to as never;
  await act(async () => jump()!.click());
  expect(to).toHaveBeenCalledWith(expect.objectContaining({ top: 44 * LINE }));
  await scrollTo(44 * LINE - VIEW);
  expect(jump()).toBeNull();
});

it("stays at the end when messages come faster than the log reports where it is", async () => {
  Object.assign(world, { list: many(40), read: 40 });
  await mount();
  const was = log()!.scrollTop;
  // The log grew by a message that has not been scrolled to yet.
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this === log() ? (lines().length + 3) * LINE : 0; });
  await scrollTo(was);
  await comes(msg(41, "user:bea"));
  expect(log()!.scrollTop).toBe(44 * LINE - VIEW);
  expect(jump()).toBeNull();
});

it("draws no line over what comes in while the end is in sight", async () => {
  Object.assign(world, { list: many(3), read: 3 });
  await mount();
  await comes(msg(4, "user:bea"));
  await comes(msg(5, "user:amy"));
  await comes(msg(6, "user:bea"));
  expect(over()).toEqual([]);
  expect(jump()).toBeNull();
});

it("starts the new ones again at what came in while the window was out of sight", async () => {
  Object.assign(world, { list: many(3), read: 3 });
  await mount();
  expect(over()).toEqual([]);
  await look(true);
  await comes(msg(4, "user:bea"));
  await comes(msg(5, "user:bea"));
  await look(false);
  expect(over()).toEqual([["New messages start here", "m4"]]);
  expect(world.marked).toEqual([5]);
});

it("says each day over its first message, and nothing over a conversation of today", async () => {
  const now = Date.now();
  Object.assign(world, { list: [msg(1, "user:bea", now - 400 * DAY), msg(2, "user:bea", now - DAY), msg(3, "user:bea", now), msg(4, "user:bea", now)], read: 2 });
  await mount();
  expect(over().map(([, id]) => id)).toEqual(["m1", "m2", "m3"]);
  expect(over().slice(1).map(([words]) => words)).toEqual(["Yesterday", "TodayNew messages start here"]);
  expect(root.querySelector('[data-id="m1"] time [aria-hidden]')?.textContent).toMatch(/^\d{1,2}:\d{2}/);
});
