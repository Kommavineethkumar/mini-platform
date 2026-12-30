// @vitest-environment happy-dom
// Send later and saved messages: the clock beside Send, what waits and what was not sent, saving from "Add to…" with a reminder, and the dialog with all of it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Later, Saved } from "./ownMessages";
import type { Session } from "./session";

const world = vi.hoisted(() => ({ later: [] as unknown[], saved: [] as unknown[], old: false, refuse: "", calls: [] as unknown[][], reads: 0, sent: [] as unknown[], n: 0, on: {} as Record<string, ((e: unknown) => void)[]> }));
const msg = (n: number, from: string, body: string, more: object = {}) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });
const later = () => world.later as Later[], saved = () => world.saved as Saved[];
const say = (...c: unknown[]) => { world.calls.push(c); if (world.refuse) throw new Error(world.refuse); };

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async () => null, messagePins: async () => null, conversationPolls: async () => null,
  laterMessages: async () => { world.reads++; return world.old ? null : [...world.later]; },
  savedMessages: async () => (world.old ? null : [...world.saved]),
  sendLater: async (_a: string, _o: string, conversation: string, input: Record<string, unknown>) => {
    say("later", conversation, input);
    const x = { id: `l${++world.n}`, conversation, body: input.body, sendAt: input.sendAt, ...(input.replyTo ? { replyTo: input.replyTo } : {}) };
    world.later = [...world.later, x];
    return x;
  },
  changeLater: async (_a: string, _o: string, id: string, to: object) => {
    say("change", id, to);
    const { failed: _, ...was } = later().find((x) => x.id === id)!, now = { ...was, ...to };
    world.later = later().map((x) => (x.id === id ? now : x));
    return now;
  },
  cancelLater: async (_a: string, _o: string, id: string) => { say("cancel", id); world.later = later().filter((x) => x.id !== id); },
  sendLaterNow: async (_a: string, _o: string, id: string) => { say("now", id); world.later = later().filter((x) => x.id !== id); return null; },
  saveMessage: async (_a: string, _o: string, conversation: string, id: string, to: { on: boolean; remindAt?: number }) => {
    say("save", conversation, id, to);
    const now = to.on ? { id, conversation, savedAt: 5, ...(to.remindAt ? { remindAt: to.remindAt } : {}), message: msg(Number(id.slice(1)), "user:bea", "The door code changes") } : null;
    world.saved = [...(now ? [now] : []), ...saved().filter((x) => x.id !== id)];
    return now;
  },
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = (id: string, title: string) => ({ id, org: "org1", kind: "channel", title, scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 2, lastAt: 2, mine: [{ address: "user:amy", readSeq: 2, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv("c1", "launch"), conv("c2", "office")], get: async (id: string) => ({ ...conv(id, id === "c1" ? "launch" : "office"), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({ id, close() {}, subscribe: () => () => {}, markRead: async () => {}, send: async (m: { body: string }) => { world.sent.push(m); return msg(9, "user:amy", m.body); }, history: async () => [msg(1, "user:bea", "Hello"), msg(2, "user:bea", "The door code changes")] }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (type: string, f: (e: unknown) => void) => { world.on[type] = [...(world.on[type] ?? []), f]; return () => { world.on[type] = (world.on[type] ?? []).filter((x) => x !== f); }; }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const HOUR = 3_600_000;
const waits = (id: string, more: Partial<Later> = {}): Later => ({ id, conversation: "c1", body: "Good morning @{user:bea}", sendAt: Date.now() + 20 * HOUR, ...more });
const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { localStorage.clear(); Object.assign(world, { later: [], saved: [], old: false, refuse: "", calls: [], reads: 0, sent: [], on: {} }); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount(params: Record<string, string> = { conversation: "c1" }) {
  const { SessionProvider } = await import("./session"), { ToastHost, ConfirmHost } = await import("./kitx"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {}), h(ToastHost, {}), h(ConfirmHost, {})), root); });
  await settle();
}
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label || x.textContent === label);
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const item = (start: string) => press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(start)));
const box = () => root.querySelector<HTMLTextAreaElement>(".msg-compose textarea")!;
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null | undefined, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const strip = () => root.querySelector<HTMLElement>(".own-strip");
const rows = () => [...document.querySelectorAll<HTMLElement>(".own-row")];
const news = async (action: string, more: object = {}) => { await act(async () => { for (const f of world.on["portal.event"] ?? []) f({ action, account: "acct", orgId: "acct/org1", targetId: "org1", detail: {}, ...more }); }); await settle(); };

it("sends a written message later: the box empties and a line says when it goes", async () => {
  await mount();
  expect([button("Send later")?.disabled, strip(), root.querySelector(".own-open")]).toEqual([true, null, null]);
  await type(box(), "Good morning");
  await press(button("Send later"));
  await item("Tomorrow morning");
  const [[, conversation, input]] = world.calls as [[string, string, { body: string; sendAt: number; clientId: string }]];
  expect([conversation, input.body, new Date(input.sendAt).getHours(), !!input.clientId, box().value, world.sent]).toEqual(["c1", "Good morning", 9, true, "", []]);
  expect(strip()?.textContent).toMatch(/Goes out tomorrow at 9:00.AM Good morning/);
});

it("keeps the words when the portal does not take them, and asks for the same one again", async () => {
  await mount();
  world.refuse = "You can read conversations here but not start or write in them.";
  await type(box(), "Good morning");
  for (const _ of [1, 2]) { await press(button("Send later")); await item("Tomorrow morning"); }
  expect([box().value, strip()]).toEqual(["Good morning", null]);
  expect(document.body.textContent).toContain("You can read conversations here");
  const ids = world.calls.map((c) => (c[2] as { clientId: string }).clientId);
  expect(ids[0]).toBe(ids[1]);
});

it("takes any time a person picks, and says when it has passed", async () => {
  await mount();
  await type(box(), "Happy new year");
  await press(button("Send later"));
  await item("Pick a time");
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  await type(dialog().querySelector("input"), "2020-01-01T09:00");
  await press(button("Send later", dialog()));
  expect([dialog().textContent?.includes("still to come"), world.calls.length]).toEqual([true, 0]);
  const y = new Date(Date.now() + 5 * 24 * HOUR), day = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`;
  await type(dialog().querySelector("input"), `${day}T07:30`);
  await press(button("Send later", dialog()));
  expect((world.calls[0]?.[2] as { sendAt: number } | undefined)?.sendAt).toBe(new Date(`${day}T07:30`).getTime());
});

it("keeps what is being written in a waiting message that goes out meanwhile, and says that it did", async () => {
  world.later = [waits("l1"), waits("l2", { conversation: "c2", body: "See you there", sendAt: Date.now() + 40 * HOUR })];
  await mount();
  await press(button("See what waits to go out"));
  await press(button("Edit", rows()[0]));
  await type(rows()[0]!.querySelector("textarea"), "Good evening @Bea Lund, the door code is new");
  // Another one is looked at beside it.
  await press(button("Edit", rows()[1]));
  world.later = [];
  await news("message.later");
  expect(rows()[0]!.querySelector("textarea")!.value).toBe("Good evening @Bea Lund, the door code is new");
  expect(rows()[0]!.textContent).toContain("It went out before this was saved");
  expect([button("Save", rows()[0]), !!button("Copy the text", rows()[0]), world.calls]).toEqual([undefined, true, []]);
  await press(button("Close", rows()[0]));
  expect(rows().length).toBe(1);
  await press(button("Close", rows()[0]));
  expect(document.body.textContent).toContain("Nothing waits to go out");
});

it("lists what waits in every conversation, changes its words, sends it now and cancels it with a way back", async () => {
  world.later = [waits("l1"), waits("l2", { conversation: "c2", body: "See you there", sendAt: Date.now() + 40 * HOUR })];
  await mount();
  // The line is about this conversation alone; the dialog has them all.
  expect(strip()?.textContent).toContain("Good morning @Bea Lund");
  await press(button("See what waits to go out"));
  expect(rows().map((r) => r.querySelector(".own-place")?.textContent)).toEqual(["# launch", "# office"]);
  await press(button("Edit", rows()[0]));
  expect(rows()[0]!.querySelector("textarea")?.value).toBe("Good morning @Bea Lund");
  await type(rows()[0]!.querySelector("textarea"), "Good evening @Bea Lund");
  await press(button("Save", rows()[0]));
  expect(world.calls).toEqual([["change", "l1", { body: "Good evening @{user:bea}" }]]);
  await press(button("Send now", rows()[0]));
  expect([world.calls.at(-1), rows().length, strip()]).toEqual([["now", "l1"], 1, null]);
  await press(button("Cancel message", rows()[0]));
  expect(rows()).toEqual([]);
  expect(document.body.textContent).toContain("Nothing waits to go out");
  await press(button("Undo"));
  expect(world.calls.at(-1)).toMatchObject(["later", "c2", { body: "See you there" }]);
  expect(rows().length).toBe(1);
});

it("says what was not sent and why, and tries it again or takes it away after a question", async () => {
  world.later = [waits("l1", { failed: "You can no longer write in this conversation.", sendAt: Date.now() - HOUR })];
  // As the inbox opens it: on what waits, with no conversation chosen.
  await mount({ waiting: "1" });
  expect(rows()[0]?.textContent).toMatch(/Not sent.*You can no longer write/);
  world.refuse = "You can no longer write here.";
  await press(button("Try now", rows()[0]));
  expect([rows().length, document.body.textContent?.includes("You can no longer write here.")]).toEqual([1, true]);
  world.refuse = "";
  await press(button("Remove", rows()[0]));
  expect(world.calls.some((c) => c[0] === "cancel")).toBe(false);
  await press(button("Remove", [...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].at(-1)));
  expect([world.calls.at(-1), rows()]).toEqual([["cancel", "l1"], []]);
});

it("saves a message from its Add to form with a reminder, marks it, and finds it again", async () => {
  await mount();
  const add = () => press(root.querySelector<HTMLElement>('[data-id="m2"] [data-add="add"]'));
  await add();
  await press(button("Saved"));
  const form = () => document.querySelector<HTMLElement>("form.brief-keep");
  expect([form()?.querySelector("textarea"), form()?.textContent?.includes("Only you see it")]).toEqual([null, true]);
  await press(button("Save message"));
  expect(world.calls).toEqual([["save", "c1", "m2", { on: true }]]);
  expect(root.querySelector('[data-id="m2"] .msg-saved')?.getAttribute("aria-label")).toBe("Saved");
  await press(button("Saved and waiting messages"));
  expect(rows()[0]?.textContent).toMatch(/Bea Lund# launch.*The door code changes/);
  await press(button("Remind me", rows()[0]));
  await item("Tomorrow morning");
  expect(rows()[0]?.textContent).toMatch(/Reminds you tomorrow at 9/);
  await press(button("Open message", rows()[0]));
  expect([rows().length, root.querySelector<HTMLElement>('[data-id="m2"]')?.dataset.highlight]).toEqual([0, ""]);
  await add();
  await press(button("Saved"));
  await press(button("Remove from saved"));
  expect([world.calls.at(-1), root.querySelector(".msg-saved")]).toEqual([["save", "c1", "m2", { on: false }], null]);
});

it("keeps the place of a message that is gone, with only the way to take it out", async () => {
  world.saved = [{ id: "m2", conversation: "c9", savedAt: 5 }];
  await mount();
  await press(button("Saved and waiting messages"));
  expect(rows()[0]?.textContent).toContain("It was taken back, or you can no longer read it.");
  expect([...rows()[0]!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Remove"]);
});

it("follows the person's other devices, and shows none of it on a portal without it", async () => {
  await mount();
  world.later = [waits("l1")];
  await news("message.later", { account: "other" });
  expect(strip()).toBeNull();
  await news("message.later");
  expect(strip()).not.toBeNull();
  act(() => render(null, root));
  Object.assign(world, { old: true, on: {} });
  await mount();
  expect([button("Send later"), strip(), root.querySelector(".own-open")]).toEqual([undefined, null, null]);
  await press(root.querySelector<HTMLElement>('[data-id="m2"] [data-add="add"]'));
  expect(button("Saved")).toBeUndefined();
});
