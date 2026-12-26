// @vitest-environment happy-dom
// Finding what was written: the search in Messages looks in the messages too, and a press opens the one found.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Found, FoundMessage } from "./foundMessages";
import type { Session } from "./session";

type Asked = { q: string; kind?: string; limit: number };
const world = vi.hoisted(() => ({ asked: [] as Asked[], opened: [] as string[], answer: (_: Asked): Promise<unknown> => Promise.resolve(null), on: new Map<string, ((e: unknown) => void)[]>() }));
const msg = (n: number, body: string, conversation = "c1") => ({ id: `${conversation}m${n}`, conversation, seq: n, from: "user:bea", body, mentions: [], hops: 0, at: 1000 + n });
const written = { c1: [msg(1, "The hall is free on Monday"), msg(2, "Posters need the new date"), msg(3, "Fine")], c2: [msg(1, "Lunch in the hall?", "c2")] };
const hit = (m: ReturnType<typeof msg>, title: string): FoundMessage => ({ conversation: m.conversation, title, id: m.id, seq: m.seq, from: "user:bea", at: m.at, text: m.body, cutBefore: false, cutAfter: false });
const found = (matches: FoundMessage[], x: Partial<Found> = {}): Found => ({ matches, names: { "user:bea": "Bea Lund" }, more: false, partial: false, ...x });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async () => ({ canReact: false, canChange: false, reactions: [] }),
  searchMessages: async (_a: string, _o: string, q: string, how: { kind?: string; limit: number }) => { const a = { q, ...how }; world.asked.push(a); return await world.answer(a); },
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = (id: "c1" | "c2") => ({ id, org: "org1", kind: id === "c1" ? "channel" : "dm", title: id === "c1" ? "launch" : null, scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: written[id].length, lastAt: 9,
    mine: [{ address: "user:amy", readSeq: 99, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv("c1"), conv("c2")], get: async (id: "c1" | "c2") => ({ ...conv(id), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: "c1" | "c2") => { world.opened.push(id); return { id, close() {}, subscribe: () => () => {}, markRead: async () => {}, send: async () => msg(99, ""),
      history: async (since?: number, limit = 50) => (since === undefined ? written[id].slice(-limit) : written[id].filter((m) => m.seq > since).slice(0, limit)) }; },
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (n: string, f: (e: unknown) => void) => { world.on.set(n, [...(world.on.get(n) ?? []), f]); return () => world.on.set(n, (world.on.get(n) ?? []).filter((x) => x !== f)); }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { Object.assign(world, { asked: [], opened: [], on: new Map() }); world.answer = async (a) => found(a.q === "hall" ? [hit(written.c2[0], ""), hit(written.c1[0], "launch")] : []); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const settle = async (ms = 24) => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms / 8)); }); };
async function mount() {
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: {} }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const field = () => root.querySelector<HTMLInputElement>('input[type="search"]')!;
const type = async (v: string, wait = 320) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(wait); };
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".msg-found")];
const button = (name: RegExp) => [...root.querySelectorAll("button")].find((b) => name.test(b.textContent?.trim() ?? ""));
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await settle(); };

it("finds what was written once the typing rests, and says who wrote it and where", async () => {
  await mount();
  await type("ha", 10);
  await type("hall");
  expect(world.asked).toEqual([{ q: "hall", kind: undefined, limit: 20 }]);
  expect(root.querySelector(".msg-found-head")?.textContent).toBe("Messages2");
  expect(rows().map((r) => r.querySelector(".msg-row-title")?.textContent)).toEqual(["Bea Lund", "Bea Lund in # launch"]);
  expect([...rows()[1].querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["hall"]);
  expect(rows()[1].getAttribute("aria-label")).toMatch(/^Message: Bea Lund in # launch, .*The hall is free on Monday$/);
  await vi.waitFor(() => expect(root.querySelector('.msg-list > [role="status"]')?.textContent).toBe("2 messages found"));
  // Nothing in the names of the conversations matches, and that is not said when messages do.
  expect(root.textContent).not.toContain("Nothing matches");
});

it("opens the conversation at the message pressed, and keeps what was found", async () => {
  await mount();
  await type("hall");
  await press(rows()[1]);
  expect(world.opened).toContain("c1");
  expect(root.querySelector('.msg-item[data-id="c1m1"]')?.hasAttribute("data-highlight")).toBe(true);
  expect(rows()).toHaveLength(2);
  expect(rows().map((r) => r.getAttribute("aria-current"))).toEqual([null, "true"]);
});

it("is one stop for Tab, with the arrows between conversations and messages", async () => {
  world.answer = async () => found([hit(written.c2[0], ""), hit(written.c1[0], "launch")]);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await mount();
  await type("launch");
  const all = [...root.querySelectorAll<HTMLButtonElement>(".msg-rows .msg-row")];
  expect(all.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  await act(async () => { all[0].focus(); });
  for (const n of [1, 2]) {
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(all[n]);
  }
  expect(all.map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
});

it("looks only where the list looks: one kind, and not while only unread ones show", async () => {
  await mount();
  await press(button(/^Direct$/)!);
  await type("hall");
  expect(world.asked).toEqual([{ q: "hall", kind: "dm", limit: 20 }]);
  await press(button(/^Unread$/)!);
  expect(rows()).toHaveLength(0);
  expect(world.asked).toHaveLength(1);
});

it("shows more of them when there are more, and then asks for another word", async () => {
  world.answer = async (a) => found([hit(written.c1[0], "launch")], { more: true, ...(a.limit === 50 ? { partial: true } : {}) });
  await mount();
  await type("hall");
  expect(root.querySelector(".msg-found-head")?.textContent).toBe("Messages1+");
  await press(button(/^Show more messages$/)!);
  expect(world.asked.map((a) => a.limit)).toEqual([20, 50]);
  expect(button(/^Show more messages$/)).toBeUndefined();
  expect(root.textContent).toContain("These are the newest. Add a word to find older ones.");
});

it("says when it could not look, and looks again when asked", async () => {
  world.answer = async () => { throw new Error("offline"); };
  await mount();
  await type("hall");
  expect(root.textContent).toContain("Mini couldn’t look in messages.");
  world.answer = async () => found([hit(written.c1[0], "launch")]);
  await press(button(/^Try again$/)!);
  expect(rows()).toHaveLength(1);
  expect(root.textContent).not.toContain("couldn’t look");
});

it("says nothing of messages on a portal that cannot look, or when none hold the words", async () => {
  world.answer = async () => null;
  await mount();
  await type("hall");
  expect(root.textContent).toContain("Nothing matches these filters.");
  world.answer = async () => found([]);
  await type("halls");
  expect(root.querySelector(".msg-found-head")).toBeNull();
  expect(root.textContent).toContain("Nothing matches these filters.");
});

it("drops a message found here when it is taken back", async () => {
  await mount();
  await type("hall");
  world.answer = async () => found([hit(written.c2[0], "")]);
  await act(async () => { for (const f of world.on.get("portal.event") ?? []) f({ action: "message.changed", account: "acct", orgId: "org1", targetId: "c1", detail: { seq: 1 } }); });
  await settle();
  expect(rows()).toHaveLength(1);
});
