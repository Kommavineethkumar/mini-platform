// @vitest-environment happy-dom
// Pinned messages: pinning from "Add to…", the line at the top and its list, going to one, unpinning, and what others pin.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Address } from "@mini/types";
import type { Session } from "./session";

const me = "user:amy" as Address;
const world = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[], refuse: false, members: ["user:amy", "user:bea"], mine: true, asked: [] as unknown[],
  pins: [] as string[], words: "Call the florist, @{user:amy}", can: true, old: false, reads: 0, put: [] as unknown[], on: {} as Record<string, ((e: unknown) => void)[]> }));
const msg = (n: number, from: string, body: string, more: object = {}) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });

const list = () => world.pins.map((id) => ({ ...msg(Number(id.slice(1)), id === "m129" ? "user:amy" : "user:bea", id === "m2" ? world.words : `Words of ${id}`), by: "user:bea", cut: false }));

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async () => null,
  messagePins: async () => { world.reads++; return world.old ? null : { canPin: world.can, pins: list() }; },
  pinMessage: async (_a: string, _o: string, _c: string, message: string, on: boolean) => {
    world.put.push([message, on]);
    if (world.refuse) throw new Error("10 messages are pinned already.");
    world.pins = on ? [message, ...world.pins.filter((x) => x !== message)] : world.pins.filter((x) => x !== message);
    return list();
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
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (type: string, f: (e: unknown) => void) => { world.on[type] = [...(world.on[type] ?? []), f]; return () => { world.on[type] = (world.on[type] ?? []).filter((x) => x !== f); }; }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { Object.assign(world, { sent: [], refuse: false, members: ["user:amy", "user:bea"], mine: true, asked: [], pins: [], words: "Call the florist, @{user:amy}", can: true, old: false, reads: 0, put: [], on: {} }); document.body.append(root); });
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
const strip = () => root.querySelector<HTMLElement>(".msg-pins");
const pinned = () => [...root.querySelectorAll<HTMLElement>("[data-pin]")].map((x) => x.dataset.pin);
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label || x.textContent === label);
const add = async (id: string) => { await press(row(id)?.querySelector<HTMLElement>('[data-add="add"]')); };
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const news = async (action: string, more: object = {}) => { await act(async () => { for (const f of world.on["portal.event"] ?? []) f({ action, account: "acct", orgId: "acct/org1", targetId: "c1", detail: { conversation: "c1", message: "m2", seq: 2 }, ...more }); }); await settle(); };

it("pins a message from its Add to form, for everyone, and takes it off there", async () => {
  await mount();
  expect(strip()).toBeNull();
  await add("m128");
  await press(button("Pinned"));
  expect(document.querySelector("form.brief-keep textarea")).toBeNull();
  expect(document.querySelector("form.brief-keep")?.textContent).toContain("for everyone in it");
  await press(button("Pin message"));
  expect(world.put).toEqual([["m128", true]]);
  expect(pinned()).toEqual(["m128"]);
  expect(strip()?.textContent).toContain("Bea Lund Words of m128");
  expect(document.querySelector("form.brief-keep")).toBeNull();
  await add("m128");
  await press(button("Pinned"));
  await press(button("Unpin message"));
  expect(world.put).toEqual([["m128", true], ["m128", false]]);
  expect(strip()).toBeNull();
});

it("says why a message could not be pinned, and keeps the form", async () => {
  world.refuse = true;
  await mount();
  await add("m130");
  await press(button("Pinned"));
  await press(button("Pin message"));
  expect(document.querySelector('form.brief-keep [role="alert"]')?.textContent).toContain("10 messages are pinned already.");
  expect(strip()).toBeNull();
});

it("shows the last one, unfolds the rest, and goes to one from before what is loaded", async () => {
  world.pins = ["m129", "m2"];
  await mount();
  expect(pinned()).toEqual(["m129"]);
  expect(strip()?.textContent).toContain("You Words of m129");
  const more = button("Show all 2 pinned messages")!;
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await press(more);
  expect(pinned()).toEqual(["m129", "m2"]);
  expect(strip()?.textContent).toContain("Call the florist, @Amy");
  await press(root.querySelector<HTMLElement>('[data-pin="m2"]'));
  expect(row("m2")?.dataset.highlight).toBe("");
  await act(async () => { root.querySelector<HTMLElement>('[data-pin="m2"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(pinned()).toEqual(["m129"]);
  expect(document.activeElement?.getAttribute("aria-expanded")).toBe("false");
});

it("unpins with a way back, and keeps the keyboard near", async () => {
  world.pins = ["m128"];
  await mount();
  const x = button("Unpin for everyone")!;
  x.focus();
  await press(x);
  await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
  expect(strip()).toBeNull();
  expect(document.activeElement?.classList.contains("msg-log")).toBe(true);
  await press(button("Undo"));
  expect(world.put).toEqual([["m128", false], ["m128", true]]);
  expect(pinned()).toEqual(["m128"]);
});

it("follows what others pin and what a pinned message says now, and nothing of another conversation", async () => {
  await mount();
  world.pins = ["m2"];
  await news("message.pinned", { targetId: "c2" });
  await news("message.changed");
  expect([world.reads, pinned()]).toEqual([1, []]);
  await news("message.pinned");
  expect(pinned()).toEqual(["m2"]);
  world.words = "Call the baker";
  await news("message.changed");
  expect(strip()?.textContent).toContain("Call the baker");
  expect(world.reads).toBe(3);
});

it("only shows them to someone who may not pin, and nothing on a portal without them", async () => {
  world.can = false; world.pins = ["m128"];
  await mount();
  expect(pinned()).toEqual(["m128"]);
  expect(button("Unpin for everyone")).toBeUndefined();
  await add("m128");
  expect(button("Pinned")).toBeUndefined();
  act(() => render(null, root));
  world.old = true;
  await mount();
  expect(strip()).toBeNull();
});
