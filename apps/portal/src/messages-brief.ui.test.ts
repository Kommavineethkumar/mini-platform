// @vitest-environment happy-dom
// Portal's Messages read as briefs (Labs `labsMessagesBrief`; the shared parts are tested in ui/briefs and through Board's Inbox):
// off leaves no trace, whose turn and what waits first, one line answered beside itself, undo and a refused send that gives the
// words back, putting aside, and what only Portal has: its own "not delivered" line, a bot's via, and a link to one message.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";

const w = vi.hoisted(() => ({
  convs: [] as any[], hist: {} as Record<string, any[]>, sent: [] as any[], kv: new Map<string, unknown>(), on: new Map<string, Set<(e: any) => void>>(), refuse: false,
  settings: {} as Record<string, unknown>,
}));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), people: async () => null, orgFederation: async () => null }));
vi.mock("@mini/sdk", async (orig) => {
  const conv = (id: string) => w.convs.find((c) => c.id === id);
  const messages: any = {
    conversations: async () => w.convs.map((c) => ({ ...c })), get: async (id: string) => ({ ...conv(id) }), mail: { inbox: async () => [] }, pending: async () => [], flush: async () => {}, at: () => messages,
    open: (id: string) => ({
      id, subscribe: () => () => {}, close() {}, markRead: async () => {},
      history: async (since?: number, limit = 50) => (since === undefined ? (w.hist[id] ?? []).slice(-limit) : (w.hist[id] ?? []).filter((m) => m.seq > since).slice(0, limit)),
      send: async (m: any) => {
        if (w.refuse) throw new Error("refused");
        w.sent.push({ conversation: id, ...m });
        const list = w.hist[id] ?? [], stored = { id: `${id}-m${list.length + 1}`, conversation: id, seq: list.length + 1, from: "user:amy", mentions: [], hops: 0, at: Date.now(), ...m };
        w.hist[id] = [...list, stored];
        return stored;
      },
    }),
  };
  const mini = {
    messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" },
    get settings() { return w.settings; },
    on(type: string, cb: (e: any) => void) { const s = w.on.get(type) ?? new Set(); s.add(cb); w.on.set(type, s); return () => s.delete(cb); },
    kv: { get: async (k: string) => w.kv.get(k), set: async (k: string, v: unknown) => { w.kv.set(k, v); }, delete: async (k: string) => { w.kv.delete(k); }, list: async (p = "") => [...w.kv.keys()].filter((k) => k.startsWith(p)) },
  };
  return { ...(await orig<object>()), mini };
});

const ME = "user:amy", BEA = "user:bea", CAL = "user:cal";
const root = document.createElement("div");
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const click = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const type = async (el: HTMLTextAreaElement | null, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const open = async (id: string) => { await click(root.querySelector(`[data-conversation="${id}"]`)); await settle(30); };
const ids = () => [...root.querySelectorAll<HTMLElement>(".msg-row")].map((r) => r.dataset.conversation);
const chip = (id: string) => root.querySelector(`[data-conversation="${id}"] .brief-turn`)?.textContent;
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
const leave = async () => { await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await settle(); };

async function mount(params: Record<string, string> = {}) {
  const { SessionProvider } = await import("./session");
  const { Messages } = await import("./sections/Messages");
  const person = (userId: string, name: string) => ({ userId, name, email: `${userId}@acme.test`, role: "member", status: "active" });
  const session = { account: "acct", role: "member", org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] }, me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] },
    people: [person("amy", "Amy"), person("bea", "Bea Lund"), person("cal", "Cal Ito")], nav: { section: "messages", params }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session }, h(Messages, {})), root); });
  await settle(20);
}

beforeEach(() => {
  const now = Date.now(), day = 864e5;
  w.sent = []; w.kv.clear(); w.on.clear(); w.refuse = false; w.settings = { labsMessagesBrief: true };
  const m = (c: string, seq: number, from: string, body: string, at: number, o = {}) => ({ id: `${c}-m${seq}`, conversation: c, seq, from, body, mentions: [], hops: 0, at, ...o });
  w.hist = {
    c1: [m("c1", 1, ME, "Hi both, here is the plan.", now - 3 * day), m("c1", 2, "system:federation", "", now - 2 * day, { replyTo: "c1-m1", notice: { code: "not_delivered", message: "c1-m1", to: [CAL], reasons: [] } }),
      m("c1", 3, BEA, "Can we move it to 28 December? Who gives the welcome?", now)],
    c2: [m("c2", 1, ME, "Could you lend me the cable?", now - day)],
    c3: [m("c3", 1, "bot:bea/scout", "Summary ready", now - 2 * day, { via: "scout" })],
  };
  const conv = (id: string, kind: string, title: string, members: string[], lastAt: number) => ({ id, org: "org1", kind, title, scope: { kind: "org", id: "org1" }, members, createdBy: "amy", createdAt: 1, head: w.hist[id]?.length ?? 0, lastAt, mine: [{ address: ME, readSeq: 9, unread: 0 }], unread: 0 });
  w.convs = [conv("c1", "mail", "Opening night", [ME, BEA, CAL], now), conv("c2", "dm", "", [ME, BEA], now - day), conv("c3", "channel", "design", [ME, BEA, "bot:bea/scout"], now - 2 * day)];
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

it("leaves no trace while it is off, and turns on and off in place", async () => {
  w.settings = {};
  await mount();
  await open("c1");
  expect(root.querySelector('[class*="brief-"], [data-brief]')).toBeNull();
  expect(root.querySelectorAll(".msg-items > li")).toHaveLength(3);
  await act(async () => { w.settings = { labsMessagesBrief: true }; for (const f of w.on.get("settings") ?? []) f(w.settings); });
  await settle(20);
  expect(root.querySelector(".brief-letters")).not.toBeNull();
  expect(chip("c1")).toBe("Your reply");
});

it("says whose turn it is, puts what waits first, and opens at the question pressed", async () => {
  await mount();
  expect(["c1", "c2", "c3"].map(chip)).toEqual(["Your reply", "Waiting for Bea", undefined]);
  expect(root.querySelector(".brief-first h2")?.textContent).toBe("One conversation waits for your reply");
  await click(root.querySelector(".brief-first li button"));
  await settle(60);
  expect(root.querySelector('[data-line="c1-m3:0"]')?.hasAttribute("data-lit")).toBe(true);
});

it("answers one line, can take it back, and sends it when the conversation is left", async () => {
  await mount();
  await open("c1");
  const answer = async () => { await click(root.querySelector(".brief-ask")); };
  await answer();
  const field = () => root.querySelector<HTMLTextAreaElement>(".brief-box textarea");
  await type(field(), "Yes");
  await click([...root.querySelectorAll(".brief-box button")].at(-1));
  expect(root.querySelector(".brief-note")?.textContent).toContain("Yes");
  await click(root.querySelector(".brief-held button"));
  expect(field()?.value).toBe("Yes");
  expect(w.sent).toEqual([]);
  await click([...root.querySelectorAll(".brief-box button")].at(-1));
  await open("c2");
  expect(w.sent).toEqual([{ conversation: "c1", replyTo: "c1-m3", body: "> Can we move it to 28 December?\n\nYes" }]);
});

it("gives the words back after Undo, and after a send refused once the conversation was left", async () => {
  await mount();
  await open("c2");
  await type(box(), "Never mind");
  await key(box()!, "Enter");
  expect(box()?.value).toBe("");
  await click(root.querySelector(".brief-held button"));
  expect(box()?.value).toBe("Never mind");
  w.refuse = true;
  await key(box()!, "Enter");
  await open("c3");
  await open("c2");
  expect(box()?.value).toBe("Never mind");
  w.refuse = false;
  await key(box()!, "Enter");
  await leave();
  expect(w.sent.map((m) => m.body)).toEqual(["Never mind"]);
});

it("puts one aside, says nothing waits, and brings it back with Undo", async () => {
  await mount();
  await open("c1");
  await click(root.querySelector('.msg-thread button[aria-label="Done"]'));
  expect(ids()).toEqual(["c2", "c3"]);
  expect([...w.kv.keys()]).toEqual([`inbox-aside:acct/org1/${ME}/c1`]);
  expect(root.querySelector(".brief-first h2")?.textContent).toBe("Nothing waits for your reply");
  await click(root.querySelector(".brief-undo button"));
  expect(ids()).toEqual(["c1", "c2", "c3"]);
});

it("keeps what only Portal shows: its own line with the way to the original, and who a bot wrote through", async () => {
  await mount();
  await open("c1");
  const notice = root.querySelector(".brief-notice");
  expect(notice?.textContent).toContain("Portal");
  await click(notice?.querySelector("button"));
  await settle(40);
  expect(document.activeElement?.getAttribute("data-id")).toBe("c1-m1");
  await open("c3");
  expect(root.querySelector(".brief-items")?.textContent).toContain("Summary ready");
});

it("opens a link to one message at that message", async () => {
  await mount({ conversation: "c1", message: "c1-m1" });
  await settle(60);
  expect(root.querySelector('[data-id="c1-m1"]')).not.toBeNull();
  expect(document.activeElement?.getAttribute("data-id")).toBe("c1-m1");
});
