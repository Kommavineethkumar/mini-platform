// @vitest-environment happy-dom
// Answering one message: the button, the line over the box, what is sent, and the line over the answer that goes back to it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Address, Message } from "@mini/types";
import { answered, quoteOf } from "./answering";
import type { Session } from "./session";

const me = "user:amy" as Address;
const world = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[], refuse: false, members: ["user:amy", "user:bea"], mine: true, asked: [] as unknown[] }));
const msg = (n: number, from: string, body: string, more: object = {}) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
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
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {}, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { Object.assign(world, { sent: [], refuse: false, members: ["user:amy", "user:bea"], mine: true, asked: [] }); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount() {
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1" } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const row = (id: string) => root.querySelector<HTMLElement>(`.msg-item[data-id="${id}"]`);
const reply = (id: string) => row(id)?.querySelector<HTMLButtonElement>('[data-add="reply"]');
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
const over = () => root.querySelector(".msg-answering");
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const key = async (k: string) => { await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const write = async (words: string) => { await act(async () => { box().value = words; box().dispatchEvent(new Event("input", { bubbles: true })); }); };

it("answers a message: the line over the box, the box ready to write in, and the answer sent with what it answers", async () => {
  await mount();
  expect(reply("m128")?.getAttribute("aria-label")).toBe("Reply to the message from Bea Lund");
  await press(reply("m128"));
  expect(over()?.textContent).toContain("Reply to Bea Lund Friday or Monday? I can do both.");
  expect(document.activeElement).toBe(box());
  await write("Friday is best");
  await key("Enter");
  expect(world.sent).toEqual([{ body: "Friday is best", replyTo: "m128" }]);
  expect(over()).toBeNull();
  expect(row("m131")?.querySelector(".msg-quote")?.textContent).toBe("Bea Lund Friday or Monday? I can do both.");
  // The next message is a message of its own.
  await write("One more thing");
  await key("Enter");
  expect(world.sent[1]).toEqual({ body: "One more thing" });
});

it("Escape takes the answer off and keeps the words; a message that was not sent keeps what it answers", async () => {
  await mount();
  await press(reply("m128"));
  await write("Friday");
  await key("Escape");
  expect(over()).toBeNull();
  expect(box().value).toBe("Friday");
  await press(reply("m128"));
  world.refuse = true;
  await key("Enter");
  expect(over()).not.toBeNull();
  expect(box().value).toBe("Friday");
  world.refuse = false;
  await key("Enter");
  expect(world.sent).toEqual([{ body: "Friday", replyTo: "m128" }]);
});

it("shows what an answer answers, and goes to it, also when it is earlier than what is loaded", async () => {
  await mount();
  const near = row("m129")?.querySelector<HTMLButtonElement>(".msg-quote");
  expect(near?.getAttribute("aria-label")).toBe("Show the message this answers, from Bea Lund: Friday or Monday? I can do both.");
  await press(near);
  expect(row("m128")?.dataset.highlight).toBe("");
  const far = row("m130")?.querySelector<HTMLButtonElement>(".msg-quote");
  expect(far?.textContent).toBe("An earlier message");
  await press(far);
  expect(row("m2")?.dataset.highlight).toBe("");
  expect(row("m130")?.querySelector(".msg-quote")?.textContent).toBe("Bea Lund Call the florist");
});

it("offers no reply to someone who cannot write here", async () => {
  world.members = ["user:bea"]; world.mine = false;
  await mount();
  expect(row("m128")).not.toBeNull();
  expect(root.querySelector('[data-add="reply"]')).toBeNull();
});

it("says a task in the message in words, and nothing for a message that answers none", () => {
  const link = "mini://open?app=dev.mini.teamboard&view=main&item=task%3At1&ws=ws1&prj=p1";
  expect(quoteOf(msg(1, "user:bea", link) as unknown as Message, { "user:bea": "Bea" }, me)).toEqual({ who: "Bea", words: "Shared a task" });
  const first = msg(1, "user:bea", "Hello") as unknown as Message, second = msg(2, "user:amy", "Hi", { replyTo: "m1" }) as unknown as Message;
  expect(answered(first, [first, second])).toBeUndefined();
  expect(answered(second, [first, second])).toBe(first);
  expect(answered(second, [second])).toBeNull();
});
