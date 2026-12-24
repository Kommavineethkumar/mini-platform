// @vitest-environment happy-dom
// Messages without a connection: what was read stays readable, also after another start, what is written waits, and the portal's
// own takes the place of the copy when it answers again.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";
import { forgetKept, keptMessages } from "./keptMessages";
import { forgetTold } from "./keptHere";
import { forgetUnsent } from "./unsent";

const { world, err } = vi.hoisted(() => {
  const err = (code: string, status: number) => Object.assign(new Error(code === "upstream_error" ? "io: Connection refused (os error 61)" : code), { code, status });
  return { err, world: { kv: new Map<string, unknown>(), cut: false, hang: false, gone: new Set<string>(), reads: [] as string[], marked: [] as string[], waiting: [] as Record<string, unknown>[],
    said: {} as Record<string, string[]>, on: new Map<string, Set<(e: unknown) => void>>() } };
});

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => { if (world.cut) throw err("upstream_error", 502); return [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }]; },
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const answer = async (id?: string) => {
    if (world.hang) await new Promise(() => {});
    if (world.cut) throw err("upstream_error", 502);
    if (id && world.gone.has(id)) throw err("not_found", 404);
  };
  const stored = (c: string) => (world.said[c] ?? []).map((body, i) => ({ id: `${c}-m${i + 1}`, conversation: c, seq: i + 1, from: "user:bea", body, mentions: [], hops: 0, at: i + 1 }));
  const conv = (id: string) => ({ id, org: "org1", kind: "channel", title: id === "c1" ? "launch" : "design", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1,
    head: stored(id).length, lastAt: id === "c1" ? 20 : 10, mine: [{ address: "user:amy", readSeq: stored(id).length, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => { await answer(); return Object.keys(world.said).filter((c) => !world.gone.has(c)).map(conv); },
    get: async (id: string) => { await answer(id); return { ...conv(id), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }; },
    pending: async () => world.waiting,
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => { await answer(); world.marked.push(id); },
      send: async (m: { body: string }) => {
        if (!world.cut) throw new Error("not in this test");
        const p = { pending: true, clientId: `p${world.waiting.length}`, conversation: id, from: "user:amy", body: m.body, mentions: [], at: 99 };
        world.waiting.push(p);
        return p;
      },
      history: async (since?: number, limit?: number) => { world.reads.push(id); await answer(id); return [...stored(id).filter((m) => m.seq > (since ?? 0)).slice(since === undefined ? -50 : 0, since === undefined ? undefined : limit), ...world.waiting.filter((p) => p.conversation === id)]; },
    }),
    mail: { inbox: async () => { await answer(); return []; } }, at: () => messages,
  };
  const kv = {
    get: async (k: string) => world.kv.get(k), list: async (p = "") => [...world.kv.keys()].filter((k) => k.startsWith(p)),
    getPrefix: async (p: string) => [...world.kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
    set: async (k: string, v: unknown) => { world.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { world.kv.delete(k); },
  };
  const on = (type: string, fn: (e: unknown) => void) => { const l = world.on.get(type) ?? new Set(); world.on.set(type, l.add(fn)); return () => { l.delete(fn); }; };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, kv, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => {
  forgetUnsent(); forgetKept(); forgetTold();
  Object.assign(world, { kv: new Map(), cut: false, hang: false, gone: new Set(), reads: [], marked: [], waiting: [], on: new Map(), said: { c1: ["Hello", "Friday or Monday?"], c2: ["Blue?"] } });
  document.body.append(root);
});
const close = () => act(() => render(null, root));
afterEach(() => { close(); root.remove(); document.body.innerHTML = ""; vi.useRealTimers(); });
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
let shownAs: { conversation: string; offline: boolean };
async function draw(conversation = "c1", offline = false) {
  shownAs = { conversation, offline };
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] }, offline,
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: NOBODY, nav: { section: "messages", params: conversation ? { conversation } : {} }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const NOBODY: never[] = [];
const cut = async () => { world.cut = true; await draw(shownAs.conversation, true); };
const back = async () => { world.cut = false; await draw(shownAs.conversation, false); };
const flush = async () => { await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await settle(); };
/** Closes the app with everything kept, and starts it again. */
const restart = async (conversation?: string) => { await flush(); close(); forgetUnsent(); forgetKept(); await draw(conversation, world.cut); };
const row = (id: string) => root.querySelector<HTMLButtonElement>(`.msg-row[data-conversation="${id}"]`)!;
const line = (id: string) => row(id)?.querySelector(".msg-row-line")?.textContent;
const said = () => [...root.querySelectorAll(".msg-item")].map((x) => x.textContent ?? "");
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const write = async (words: string) => {
  await act(async () => { box()!.value = words; box()!.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
};
const kept = () => keptMessages("acct", "org1", "amy");

it("shows a conversation that was read, after another start without a connection, and takes what is written", async () => {
  await draw("c1");
  await flush();
  world.cut = true;
  await restart("c1");
  expect(line("c1")).toBe("Bea Lund: Friday or Monday?");
  expect(said().join()).toContain("Friday or Monday?");
  expect(root.textContent).not.toMatch(/cannot reach|did not mark/);
  await write("Friday");
  expect(world.waiting).toHaveLength(1);
  // Left and opened again: what waits is still there.
  await press(row("c2"));
  await press(row("c1"));
  expect(said().at(-1)).toContain("Friday");
  expect(box()).not.toBeNull();
});

it("says so when nothing of a conversation is kept, and can still be written in", async () => {
  await draw("c1");
  await flush();
  world.cut = true;
  await restart("c1");
  await press(row("c2"));
  expect(root.textContent).toContain("not kept on this computer");
  expect(root.textContent).not.toContain("No messages yet");
  await write("Blue");
  expect(said()).toHaveLength(1);
});

it("puts the portal's own in place of the copy when the connection is back, and leaves the message box alone", async () => {
  await draw("c1");
  world.cut = true;
  await restart("c1");
  const at = box()!;
  await act(async () => { at.value = "On my"; at.dispatchEvent(new Event("input", { bubbles: true })); });
  world.said.c1!.push("Monday then");
  expect(world.marked).toEqual([]);
  await back();
  expect(said().at(-1)).toContain("Monday then");
  expect(box()).toBe(at);
  expect(at.value).toBe("On my");
  expect(root.textContent).not.toContain("Offline");
});

it("does not leave a gap when more came than one page holds", async () => {
  await draw("c1");
  world.cut = true;
  await restart("c1");
  for (let i = 0; i < 60; i++) world.said.c1!.push(`later ${i}`);
  await back();
  expect(said().some((t) => t.includes("Friday or Monday?"))).toBe(false);
  expect(said().at(-1)).toContain("later 59");
  expect(root.querySelector(".msg-more")).not.toBeNull();
});

it("keeps what is on show when the connection goes, and says nothing of failed reads", async () => {
  await draw("c1");
  await cut();
  await act(async () => { for (const f of world.on.get("portal.resync") ?? []) f({ account: "acct", orgId: "org1" }); });
  await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  await settle();
  expect(said()).toHaveLength(2);
  expect(root.textContent).not.toMatch(/cannot reach|Retry/);
});

it("shows the copy when the portal takes long to answer", async () => {
  await draw("c1");
  await flush();
  world.hang = true;
  await restart("c1");
  expect(said()).toHaveLength(0);
  await act(async () => { await new Promise((r) => setTimeout(r, 2_100)); });
  await settle();
  expect(said()).toHaveLength(2);
  expect(row("c1")).not.toBeNull();
});

it("forgets a conversation the person may no longer read", async () => {
  await draw("c1");
  await flush();
  expect(await kept().thread("c1")).not.toBeNull();
  world.gone.add("c1");
  await restart("c1");
  await flush();
  expect(await kept().thread("c1")).toBeNull();
  expect((await kept().list())?.rows.map((c) => c.id)).toEqual(["c2"]);
});

it("reads the newest conversations a while after opening, and again what was taken back in one that is not open", async () => {
  await draw("c1");
  await act(async () => { await new Promise((r) => setTimeout(r, 4_100)); });
  await flush();
  expect((await kept().thread("c2"))?.items.map((m) => m.body)).toEqual(["Blue?"]);
  await act(async () => { for (const f of world.on.get("portal.event") ?? []) f({ account: "acct", orgId: "org1", action: "message.changed", targetId: "c2", detail: { seq: 1 } }); });
  await settle();
  expect(await kept().thread("c2")).toBeNull();
}, 10_000);

it("reads the lines and the kept copies again when changes were missed", async () => {
  await draw("c1");
  await act(async () => { await new Promise((r) => setTimeout(r, 4_100)); });
  await flush();
  expect((await kept().thread("c2"))?.items.map((m) => m.body)).toEqual(["Blue?"]);
  // Bea corrected her line while this computer was cut off for long: its events are not sent any more, only that some were missed.
  world.said.c2 = ["Green?"];
  await act(async () => { for (const f of world.on.get("portal.resync") ?? []) f({ account: "acct", orgId: "org1" }); });
  await act(async () => { await new Promise((r) => setTimeout(r, 5_000)); });
  await flush();
  expect(line("c2")).toBe("Bea Lund: Green?");
  expect((await kept().thread("c2"))?.items.map((m) => m.body)).toEqual(["Green?"]);
}, 15_000);
