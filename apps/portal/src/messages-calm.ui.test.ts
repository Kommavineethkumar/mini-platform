// @vitest-environment happy-dom
// A long conversation is open: a letter in the search of the list, or a message in another conversation, draws none of its messages again.
import { h, options, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";

const world = vi.hoisted(() => ({ heard: new Map<string, Set<(e: unknown) => void>>() }));
const msg = (conversation: string, n: number) => ({ id: `${conversation}-m${n}`, conversation, seq: n, from: n % 3 ? "user:bea" : "user:amy", body: `Message ${n}`, mentions: [], hops: 0, at: n });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = (id: string) => ({ id, org: "org1", kind: "channel", title: id, scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 60, lastAt: 60,
    mine: [{ address: "user:amy", readSeq: 60, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv("launch"), conv("florist")], get: async (id: string) => ({ ...conv(id), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({ id, close() {}, subscribe: () => () => {}, markRead: async () => {}, history: async () => Array.from({ length: 60 }, (_, i) => msg(id, i + 1)) }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  const on = (name: string, cb: (e: unknown) => void) => { const set = world.heard.get(name) ?? new Set(); world.heard.set(name, set.add(cb)); return () => { set.delete(cb); }; };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
/** How often a part with this name is drawn while `run` goes on. */
async function drawn(name: string, run: () => void): Promise<number> {
  const hooks = options as unknown as { __r?: (v: { type: unknown }) => void }, was = hooks.__r;
  let n = 0;
  hooks.__r = (v) => { if (typeof v.type === "function" && v.type.name === name) n++; was?.(v); };
  try { await act(async () => { run(); }); await settle(); } finally { hooks.__r = was; }
  return n;
}
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(async () => {
  document.body.append(root);
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "launch" } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s, children: h(Messages, {}) }), root); });
  await settle();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("a letter in the search draws the list, and no message of the open conversation", async () => {
  expect(root.querySelectorAll(".msg-item")).toHaveLength(60);
  const box = root.querySelector<HTMLInputElement>('input[type="search"]');
  const type = () => { if (!box) throw new Error("no search"); box.value = "flo"; box.dispatchEvent(new Event("input", { bubbles: true })); };
  expect(await drawn("Row", type)).toBe(0);
  expect([...root.querySelectorAll(".msg-row")].some((r) => r.textContent?.includes("launch"))).toBe(false);
});

it("a message in another conversation shows in the list, and draws no message of the open one", async () => {
  const come = () => { for (const cb of world.heard.get("portal.message.created") ?? []) cb({ account: "acct", orgId: "org1", data: { conversation: "florist", seq: 61, message: { ...msg("florist", 61), body: "Tulips are in" } } }); };
  expect(await drawn("Row", come)).toBe(0);
  expect(root.textContent).toContain("Tulips are in");
});
