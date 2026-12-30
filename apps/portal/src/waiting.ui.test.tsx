// @vitest-environment happy-dom
// Unread messages and offered runs in Needs you and on the nav's counts, over a pretend host that answers when told to.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { publishLive } from "./live";
import type { RunHandoff } from "./runHandoffs";

const w = vi.hoisted(() => ({
  convs: [] as unknown[], lines: {} as Record<string, string>, names: {} as Record<string, string>, reads: 0, hold: [] as ((v: unknown) => void)[] | null, fail: false,
  on: new Map<string, Set<(e: unknown) => void>>(), kv: new Map<string, unknown>(), offers: { sent: [] as unknown[], received: [] as unknown[] }, offerReads: 0, visible: true,
}));
vi.mock("@mini/sdk", async original => {
  const at = () => ({
    conversations: () => { w.reads++; if (w.fail) return Promise.reject(new Error("offline")); return w.hold ? new Promise(ok => w.hold?.push(ok)) : Promise.resolve(w.convs); },
    get: async () => ({ names: w.names }),
    open: (id: string) => ({ history: async (since: number) => [{ id: "m", conversation: id, seq: since + 1, from: "user:u2", body: w.lines[id] ?? "", mentions: [], hops: 0, at: 1 }], close() {} }),
  });
  return { ...await original<object>(), mini: {
    context: {}, get visible() { return w.visible; }, messages: { at }, onActive: () => () => {}, activeInterval: () => () => {},
    kv: { get: async (k: string) => w.kv.get(k), set: async (k: string, v: unknown) => { w.kv.set(k, v); }, list: async () => [], delete: async () => {} },
    on: (t: string, f: (e: unknown) => void) => { const s = w.on.get(t) ?? new Set(); s.add(f); w.on.set(t, s); return () => s.delete(f); },
    onResync: (f: () => void) => { const s = w.on.get("back") ?? new Set(); s.add(f); w.on.set("back", s); return () => s.delete(f); },
    portal: { request: async () => ({}) }, ui: { openView() {}, island() {} },
  } };
});
// The one row for what is unread in channels and mail reads the list for itself: here only what this file is about is read.
vi.mock("./messagesClient", async original => ({ ...await original<object>(), conversationsForHome: async () => [] }));
vi.mock("./portal", async original => ({
  ...await original<object>(), notifications: async () => [], runHandoffs: async () => { w.offerReads++; return structuredClone(w.offers); },
}));
const { CollaborationInbox } = await import("./sections/CollaborationInbox");
const { SessionProvider } = await import("./session");
const { SETTLE_MS, WaitingProvider, tellRead, useWaiting } = await import("./waiting");

const go = vi.fn();
const session = { account: "acct", me: { user: { id: "u1", name: "Uma", email: "u@x" }, orgs: [] }, role: "member", people: [], nameOf: () => "Someone",
  org: { id: "org1", name: "Acme", role: "member", workspaces: [{ id: "ws1", name: "Studio", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }] },
  badges: {}, nav: { section: "home", params: {} }, go } as never;
const root = document.body.appendChild(document.createElement("div"));
const Counts = () => { const v = useWaiting(); return h("output", { id: "counts" }, `${v.unread}/${v.offers.waiting.length}`); };
const open = async () => { await act(async () => { render(h(SessionProvider, { session, children: h(WaitingProvider, null, h(Counts, null), h(CollaborationInbox, {})) }), root); }); };
const counts = () => root.querySelector("#counts")?.textContent;
const rows = () => [...root.querySelectorAll(".pt-need")].map(r => r.textContent);
const press = async (name: string) => { const b = [...root.querySelectorAll("button")].find(x => (x.getAttribute("aria-label") ?? x.textContent) === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); };
const emit = async (type: string, e: object) => { await act(async () => { for (const f of [...w.on.get(type) ?? []]) f({ account: "acct", orgId: "org1", ...e }); }); };
const settle = () => act(async () => { await new Promise(r => setTimeout(r, SETTLE_MS + 30)); });
const conv = (id: string, unread: number, o: object = {}) => ({ id, org: "org1", kind: "dm", scope: { kind: "org", id: "org1" }, members: ["user:u1", "user:u2"], head: 5, lastAt: 5, mine: [{ address: "user:u1", readSeq: 5 - unread, unread }], unread, ...o });
const offer = (id: string, o: Partial<RunHandoff> = {}) => ({ id, orgId: "org1", projectId: "p1", from: { id: "u2", name: "Asha" }, to: { id: "u1", name: "Uma" }, version: 1, status: "offered", task: "Check prices", note: "",
  expiresAt: Date.now() + 60_000, createdAt: 1, completedSteps: [], nextSteps: [], localOnlySteps: [], evidence: [], decision: { question: "?", options: [] }, ...o });

beforeEach(() => { Object.assign(w, { convs: [], lines: {}, names: { "user:u2": "Priya" }, reads: 0, hold: null, fail: false, offers: { sent: [], received: [] }, offerReads: 0, visible: true }); w.kv.clear(); go.mockClear(); });
afterEach(() => { render(null, root); });

it("shows who wrote and the newest line, opens the conversation, and leaves as soon as it was read here", async () => {
  w.convs = [conv("c1", 3), conv("ch", 9, { kind: "channel", title: "general" })];
  w.lines = { c1: "Can you look at this?" };
  await open();
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("3 unread from PriyaCan you look at this?");
  expect(counts()).toBe("3/0");
  await press("Open messages from Priya");
  expect(go).toHaveBeenCalledWith("messages", { conversation: "c1" });
  await act(async () => { tellRead(session, "c1", 5); });
  expect([counts(), rows()]).toEqual(["0/0", []]);
});

it("reads once for a burst of arriving messages, never for a channel, and not while hidden until the window is looked at", async () => {
  await open();
  expect(w.reads).toBe(1);
  await emit("portal.message.created", { data: { kind: "channel" } });
  await emit("portal.message.created", { orgId: "other", data: { kind: "dm" } });
  await settle();
  expect(w.reads).toBe(1);
  w.convs = [conv("c1", 1)];
  for (let i = 0; i < 3; i++) await emit("portal.message.created", { data: { kind: "dm" } });
  await settle();
  expect([w.reads, counts()]).toEqual([2, "1/0"]);
  w.visible = false;
  await emit("portal.message.created", { data: { kind: "dm" } });
  await settle();
  expect(w.reads).toBe(2);
  w.visible = true; w.convs = [conv("c1", 2)];
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(counts()).toBe("2/0");
});

it("lets a late answer from before a message arrived not win over the newer one", async () => {
  w.hold = [];
  await open();
  await emit("portal.message.created", { data: { kind: "dm" } });
  await settle();
  const [stale, fresh] = w.hold;
  await act(async () => { fresh?.([conv("c1", 4)]); });
  await act(async () => { stale?.([conv("c1", 1)]); });
  expect(counts()).toBe("4/0");
});

it("does not say that all is done when the messages could not be read", async () => {
  w.fail = true;
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("Could not check your messages. Open Messages to try again."));
  expect(root.textContent).not.toContain("all caught up");
});

it("offers a run with its place and opens the review at that offer, and drops it by itself when it runs out", async () => {
  w.offers.received = [offer("h1", { expiresAt: Date.now() + 700 }), offer("h0", { status: "withdrawn" })];
  await open();
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Asha offers you a run: Check pricesStudio › Launch · Answer by");
  expect(counts()).toBe("0/1");
  await press("Review the run Asha offers: Check prices");
  expect(go).toHaveBeenCalledWith("requests", { tab: "handoffs", handoff: "h1" });
  await act(async () => { await new Promise(r => setTimeout(r, 800)); });
  expect([rows(), counts()]).toEqual([[], "0/0"]);
});

it("reads the offers again when the people or the organisation change, not for every task that does", async () => {
  await open();
  await vi.waitFor(() => expect(w.offerReads).toBe(1));
  await act(async () => { publishLive(new Set(["tasks"])); });
  expect(w.offerReads).toBe(1);
  await act(async () => { publishLive(new Set(["members"])); });
  expect(w.offerReads).toBe(2);
});

it("tells the sender the answer once: read on this device, it does not come back", async () => {
  w.offers.sent = [offer("h2", { status: "accepted", choice: "New", from: { id: "u1" }, to: { id: "u2", name: "Ben" }, decidedAt: Date.now() - 5 })];
  await open();
  await vi.waitFor(() => expect(rows()[0]).toContain("Ben accepted your run Check prices“New”"));
  await press("Mark as read: Ben accepted your run Check prices");
  expect(rows()).toEqual([]);
  await vi.waitFor(() => expect([...w.kv.values()]).toEqual([["h2"]]));
  await act(async () => { render(null, root); });
  await open();
  await act(async () => { await Promise.resolve(); });
  expect(w.offerReads).toBeGreaterThan(1);
  expect(rows()).toEqual([]);
});

it("counts unread messages and offered runs beside Messages and Requests in the nav", async () => {
  const { Shell } = await import("./app");
  w.convs = [conv("c1", 2), conv("m1", 1, { kind: "mail" })];
  w.offers.received = [offer("h1")];
  await act(async () => { render(h(SessionProvider, { session, children: h(WaitingProvider, null, h(Shell, { session, pendingSection: null, clearPending: () => {} })) }), root); });
  const row = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.startsWith(label))?.textContent;
  await vi.waitFor(() => expect([row("Messages"), row("Requests"), row("Projects")]).toEqual(["Messages3", "Requests1", "Projects"]));
});

it("says so when a linked offer is no longer there", async () => {
  const { RunHandoffs } = await import("./sections/RunHandoffs");
  w.offers.received = [offer("h1")];
  const linked = { ...(session as object), nav: { section: "requests", params: { tab: "handoffs", handoff: "gone" } } } as never;
  await act(async () => { render(h(SessionProvider, { session: linked, children: h(RunHandoffs, { account: "acct", org: "org1" }) }), root); });
  await vi.waitFor(() => expect(root.textContent).toContain("This offer is no longer here. The sender may have taken it back."));
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Accept handoff")).toBe(false);
});

it("counts what came while this computer slept, once the page hears Mini again", async () => {
  await open();
  w.convs = [conv("c1", 2)];
  await act(async () => { for (const f of [...w.on.get("back") ?? []]) f({}); });
  await settle();
  expect(counts()).toBe("2/0");
});
