// @vitest-environment happy-dom
// Correcting or taking back one's own message: who can, what is asked of the portal, what stays, and what others change coming in live.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Address, Message } from "@mini/types";
import { bodyOf, canCorrect, isOwn, wordsOf } from "./changing";
import type { Session } from "./session";
import { forgetUnsent } from "./unsent";

const me = "user:amy" as Address;
type Msg = Record<string, unknown> & { id: string; seq: number; from: string; body: string };
const world = vi.hoisted(() => ({ list: [] as Msg[], can: true, refuse: false, asked: [] as unknown[], sent: [] as unknown[], on: {} as Record<string, ((e: unknown) => void)[]> }));
const msg = (n: number, from: string, body: string, more: object = {}): Msg => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });
const GONE = "This message was taken back.";

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async () => ({ canReact: true, canChange: world.can, reactions: [] }),
  correctMessage: async (_a: string, _o: string, _c: string, id: string, body: string) => {
    world.asked.push(["correct", id, body]);
    if (world.refuse) throw new Error("offline");
    return change(id, { body, edited: 900 });
  },
  takeBackMessage: async (_a: string, _o: string, _c: string, id: string) => { world.asked.push(["take back", id]); return change(id, { body: "This message was taken back.", removed: 900 }); },
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
const change = (id: string, to: object) => { world.list = world.list.map((m) => (m.id === id ? { ...m, ...to } : m)); return world.list.find((m) => m.id === id); };
vi.mock("./host", async (orig) => {
  const conv = () => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: world.list.length, lastAt: 9,
    mine: [{ address: "user:amy", readSeq: world.list.length, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv()], get: async () => ({ ...conv(), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({ id, close() {}, subscribe: () => () => {}, markRead: async () => {}, send: async (m: unknown) => { world.sent.push(m); return msg(99, "user:amy", "x"); },
      history: async (since = 0, limit = 50) => world.list.filter((m) => m.seq > since).slice(0, limit) }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (type: string, f: (e: unknown) => void) => { (world.on[type] ??= []).push(f); return () => { world.on[type] = (world.on[type] ?? []).filter((x) => x !== f); }; }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => {
  forgetUnsent();
  Object.assign(world, { can: true, refuse: false, asked: [], sent: [], on: {}, list: [msg(1, "user:bea", "Friday or Monday?"), msg(2, "user:amy", "Friday, @{user:bea}"), msg(3, "user:amy", "Which hall?", { subject: "question" }), msg(4, "user:bea", "The small one", { replyTo: "m2" })] });
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 3)); }); };
async function mount() {
  const { SessionProvider } = await import("./session"), { ToastHost, ConfirmHost } = await import("./kitx"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1" } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {}), h(ToastHost, {}), h(ConfirmHost, {})), root); });
  await settle();
}
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
const row = (id: string) => root.querySelector<HTMLElement>(`.msg-item[data-id="${id}"]`);
const button = (id: string) => row(id)?.querySelector<HTMLButtonElement>('[data-add="change"]');
const box = () => root.querySelector<HTMLTextAreaElement>(".msg-edit textarea");
const composer = () => root.querySelector<HTMLTextAreaElement>(".msg-compose textarea")!;
const named = (label: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === label);
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const key = async (el: HTMLElement, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const write = async (words: string) => { const el = box()!; await act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const said = (id: string) => row(id)?.querySelector(".msg-body")?.textContent;
const news = async (seq: number, more: object = {}) => { await act(async () => { for (const f of world.on["portal.event"] ?? []) f({ action: "message.changed", account: "acct", orgId: "acct/org1", targetId: "c1", detail: { conversation: "c1", message: `m${seq}`, seq }, ...more }); }); await settle(); };

it("corrects a message where it stands, naming people as before, and says that it was edited", async () => {
  await mount();
  expect(button("m1")).toBeNull();
  await press(button("m2"));
  expect(box()?.value).toBe("Friday, @Bea Lund");
  expect(document.activeElement).toBe(box());
  await write("Monday, @Bea Lund");
  await key(box()!, "Enter");
  expect(world.asked).toEqual([["correct", "m2", "Monday, @{user:bea}"]]);
  expect(box()).toBeNull();
  expect(said("m2")).toBe("Monday, @Bea Lund");
  expect(row("m2")?.querySelector(".msg-meta")?.textContent).toContain("Edited");
  expect(row("m4")?.querySelector(".msg-quote")?.textContent).toContain("Monday, @Bea Lund");
  expect(world.sent).toEqual([]);
});

it("keeps the words on Escape or when nothing changed, and keeps the box when the portal refuses", async () => {
  await mount();
  await press(button("m2"));
  await write("Never mind");
  await key(box()!, "Escape");
  expect([box(), said("m2"), world.asked]).toEqual([null, "Friday, @Bea Lund", []]);
  await frame();
  expect(document.activeElement).toBe(button("m2"));
  await press(button("m2"));
  await key(box()!, "Enter");
  expect([box(), world.asked]).toEqual([null, []]);
  world.refuse = true;
  await press(button("m2"));
  await write("Monday");
  await press(named("Save")[0]);
  expect(box()?.value).toBe("Monday");
  expect(root.textContent).toContain("offline");
  await write(" ");
  expect(named("Save")[0]?.disabled).toBe(true);
});

it("keeps a half-changed message while another conversation is open, and lets it go on Cancel", async () => {
  await mount();
  await press(button("m2"));
  await write("Monday, @Bea Lund, if the hall");
  act(() => render(null, root));
  await mount();
  expect(box()?.value).toBe("Monday, @Bea Lund, if the hall");
  expect(document.activeElement).not.toBe(box());
  await press(named("Cancel", root.querySelector(".msg-edit") ?? root)[0]);
  act(() => render(null, root));
  await mount();
  expect(box()).toBeNull();
  await press(button("m2"));
  expect(box()?.value).toBe("Friday, @Bea Lund");
});

it("takes a message back after asking once, and leaves only a line", async () => {
  await mount();
  await press(button("m2"));
  await press(named("Take back", root.querySelector(".msg-edit")!)[0]);
  expect(world.asked).toEqual([]);
  await press(named("Take back").at(-1));
  expect(world.asked).toEqual([["take back", "m2"]]);
  expect(said("m2")).toBe(GONE);
  expect(row("m2")?.querySelectorAll("button")).toHaveLength(0);
  await frame();
  expect(document.activeElement).toBe(row("m2"));
  expect(row("m4")?.querySelector(".msg-quote")?.textContent).toContain(GONE);
});

it("offers only to take back a question, whose words people already answer", async () => {
  await mount();
  expect(button("m3")?.textContent).toBe("Take back");
  await press(button("m3"));
  await press(named("Take back").at(-1));
  expect(world.asked).toEqual([["take back", "m3"]]);
});

it("opens the last one from an empty message box with the Up arrow, and leaves a box with words alone", async () => {
  await mount();
  await key(composer(), "ArrowUp");
  expect(box()?.value).toBe("Friday, @Bea Lund");
  await key(box()!, "Escape");
  await frame();
  expect(document.activeElement).toBe(composer());
  await act(async () => { composer().value = "Hi"; composer().dispatchEvent(new Event("input", { bubbles: true })); });
  await key(composer(), "ArrowUp");
  expect(box()).toBeNull();
});

it("follows what others change, live, and nothing from another conversation", async () => {
  await mount();
  change("m1", { body: "Friday or Tuesday?", edited: 5 });
  await news(1, { targetId: "c2" });
  expect(said("m1")).toBe("Friday or Monday?");
  await news(1);
  expect(said("m1")).toBe("Friday or Tuesday?");
  change("m4", { body: GONE, removed: 6 });
  await news(4);
  expect(said("m4")).toBe(GONE);
  expect(root.querySelector(".msg-row, .msg-list")?.textContent ?? "").toContain(GONE);
});

it("offers nothing on a portal that cannot do it", async () => {
  world.can = false;
  await mount();
  expect(button("m2")).toBeNull();
  await key(composer(), "ArrowUp");
  expect(box()).toBeNull();
});

it("knows whose it is, and brings back a message as it was typed", () => {
  const mine = msg(1, me, "Hello") as unknown as Message;
  expect([isOwn(mine, me), isOwn({ ...mine, removed: 3 } as Message, me), isOwn({ ...mine, from: "user:bea" } as Message, me)]).toEqual([true, false, false]);
  expect(canCorrect({ ...mine, body: "x\n\nIt is in Portal, under Projects. Reference: mini-item:project/prj_1" } as Message)).toBe(false);
  const names = { "user:bea": "Bea Lund", "user:cy": "Cy" };
  const was = wordsOf({ body: "Ask @{user:bea}, not (@{user:cy})" }, names);
  expect(was.draft).toBe("Ask @{user:bea}, not (@{user:cy})");
  expect(bodyOf("Ask @Cy", wordsOf({ body: "Ask @{user:bea}" }, names), [{ address: "user:cy", name: "Cy" }])).toBe("Ask @{user:cy}");
});
