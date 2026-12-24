// @vitest-environment happy-dom
// Marks on messages: the button and its five, what a press asks the portal, what is shown to whom, and marks that come in live.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Address } from "@mini/types";
import { patched, whoMarked, withMine } from "./marks";
import type { Session } from "./session";

const me = "user:amy" as Address;
const world = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[], refuse: false, members: ["user:amy", "user:bea"], mine: true, asked: [] as unknown[],
  marks: {} as Record<string, { emoji: string; by: string[] }[]>, can: true, old: false, reads: [] as [number, number][], put: [] as unknown[], on: {} as Record<string, ((e: unknown) => void)[]> }));
const msg = (n: number, from: string, body: string, more: object = {}) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async (_a: string, _o: string, _c: string, since: number, limit: number) => {
    world.reads.push([since, limit]);
    if (world.old) return null;
    return { canReact: world.can, reactions: Object.entries(world.marks).map(([message, marks]) => ({ message, seq: Number(message.slice(1)), marks })).filter((r) => r.seq > since && r.seq <= since + limit && r.marks.length) };
  },
  markMessage: async (_a: string, _o: string, _c: string, message: string, emoji: string, on: boolean) => {
    world.put.push([message, emoji, on]);
    if (world.refuse) throw new Error("offline");
    const { withMine } = await import("./marks");
    const now = withMine(world.marks[message] ?? [], emoji, "amy", on);
    world.marks[message] = now;
    return now;
  },
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = () => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "org", id: "org1" }, members: world.members, createdBy: "bea", createdAt: 1, head: 130, lastAt: 130,
    mine: world.mine ? [{ address: "user:amy", readSeq: 130, unread: 0 }] : [], unread: 0 });
  const newest = [msg(128, "user:bea", "Friday or Monday?\nI can do both."), msg(129, "user:amy", "Friday", { replyTo: "m128" }), msg(130, "user:bea", "About the florist", { replyTo: "m2" })];
  const messages: Record<string, unknown> = {
    conversations: async () => [conv()], get: async () => ({ ...conv(), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => {},
      send: async (m: { body: string; replyTo?: string }) => { if (world.refuse) throw new Error("offline"); world.sent.push(m); return msg(131, "user:amy", m.body, m.replyTo ? { replyTo: m.replyTo } : {}); },
      history: async (since?: number) => { world.asked.push(since); return since === undefined ? newest : [msg(1, "user:bea", "Hello"), msg(2, "user:bea", "Call the florist")]; },
    }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (type: string, f: (e: unknown) => void) => { (world.on[type] ??= []).push(f); return () => { world.on[type] = (world.on[type] ?? []).filter((x) => x !== f); }; }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { Object.assign(world, { sent: [], refuse: false, members: ["user:amy", "user:bea"], mine: true, asked: [], marks: {}, can: true, old: false, reads: [], put: [], on: {} }); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount() {
  const { SessionProvider } = await import("./session"), { ToastHost } = await import("./kitx"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1" } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {}), h(ToastHost, {})), root); });
  await settle();
}
const row = (id: string) => root.querySelector<HTMLElement>(`.msg-item[data-id="${id}"]`);
const react = (id: string) => row(id)?.querySelector<HTMLButtonElement>('[data-add="react"]');
const chips = (id: string) => [...(row(id)?.querySelectorAll<HTMLElement>(".msg-mark") ?? [])];
const shown = (id: string) => chips(id).map((x) => x.textContent);
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const choose = (label: string) => press(rows().find((x) => x.textContent?.includes(label)));
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const reacted = async (seq: number, more: object = {}) => { await act(async () => { for (const f of world.on["portal.event"] ?? []) f({ action: "message.reacted", account: "acct", orgId: "acct/org1", targetId: "c1", detail: { conversation: "c1", message: `m${seq}`, seq }, ...more }); }); await settle(); };

it("puts a mark on a message from its menu, and takes it back by pressing it", async () => {
  world.marks = { m128: [{ emoji: "👍", by: ["bea"] }] };
  await mount();
  expect(shown("m128")).toEqual(["👍1"]);
  expect(chips("m128")[0]?.title).toBe("Agree: Bea Lund");
  expect(react("m128")?.getAttribute("aria-label")).toBe("React to the message from Bea Lund");
  await press(react("m128"));
  expect(rows().map((x) => x.textContent)).toEqual(["👍\u00a0\u00a0Agree", "❤️\u00a0\u00a0Love it", "🎉\u00a0\u00a0Celebrate", "👀\u00a0\u00a0Looking", "✅\u00a0\u00a0Done"]);
  await choose("Done");
  expect(shown("m128")).toEqual(["👍1", "✅1"]);
  expect(chips("m128").map((x) => x.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
  await press(chips("m128")[0]);
  expect(chips("m128")[0]?.getAttribute("aria-label")).toBe("Agree, 2");
  expect(chips("m128")[0]?.title).toBe("Agree: You and Bea Lund");
  const done = chips("m128")[1]!;
  done.focus();
  await press(done);
  expect(shown("m128")).toEqual(["👍2"]);
  expect(document.activeElement).toBe(react("m128"));
  expect(world.put).toEqual([["m128", "✅", true], ["m128", "👍", true], ["m128", "✅", false]]);
  expect(world.sent).toEqual([]);
});

it("takes a mark off again when the portal did not keep it, and says so", async () => {
  await mount();
  world.refuse = true;
  await press(react("m128"));
  await choose("Agree");
  expect(shown("m128")).toEqual([]);
  expect(document.body.textContent).toContain("offline");
});

it("shows a teammate's mark as it comes in, reading only that message, and none of another conversation", async () => {
  await mount();
  expect(world.reads).toEqual([[127, 3]]);
  world.marks = { m129: [{ emoji: "👀", by: ["bea"] }] };
  await reacted(129, { targetId: "c2" });
  await reacted(5);
  expect(shown("m129")).toEqual([]);
  await reacted(129);
  expect(shown("m129")).toEqual(["👀1"]);
  expect(world.reads).toEqual([[127, 3], [128, 1]]);
  world.marks = {};
  await reacted(129);
  expect(shown("m129")).toEqual([]);
});

it("reads the marks of earlier messages with them", async () => {
  world.marks = { m2: [{ emoji: "✅", by: ["bea"] }] };
  await mount();
  await press(row("m130")?.querySelector<HTMLElement>(".msg-quote"));
  expect(world.reads).toEqual([[127, 3], [0, 127]]);
  expect(shown("m2")).toEqual(["✅1"]);
});

it("only shows the marks to someone who may not put one, and nothing on a portal without them", async () => {
  world.can = false; world.marks = { m128: [{ emoji: "👍", by: ["bea"] }] };
  await mount();
  expect(react("m128")).toBeNull();
  expect(chips("m128")[0]?.tagName).toBe("SPAN");
  expect(chips("m128")[0]?.querySelector(".sr-only")?.textContent).toBe("Agree: Bea Lund");
  act(() => render(null, root));
  world.old = true;
  await mount();
  expect(react("m128")).toBeNull();
  expect(chips("m128")).toEqual([]);
});

it("changes one's own marks alone, and names many people shortly", () => {
  const had = [{ emoji: "👍", by: ["bea", "amy"] }];
  expect(withMine(had, "👍", "amy", true)).toEqual(had);
  expect(withMine(had, "👍", "amy", false)).toEqual([{ emoji: "👍", by: ["bea"] }]);
  expect(withMine([{ emoji: "✅", by: ["amy"] }], "✅", "amy", false)).toEqual([]);
  expect(whoMarked({ emoji: "👍", by: ["a", "b", "c", "d", "e", "f", "g"] }, Object.fromEntries("abcdefg".split("").map((x) => [`user:${x}`, x.toUpperCase()])), me)).toBe("Agree: A, B, C, D, E and 2 others");
  const one = { message: "m1", seq: 1, marks: had }, two = { message: "m2", seq: 2, marks: had }, three = { message: "m3", seq: 3, marks: had };
  expect([...patched(new Map([["m1", one], ["m2", two], ["m3", three]]), 1, 3, [], (id) => id === "m3").keys()]).toEqual(["m1", "m3"]);
});
