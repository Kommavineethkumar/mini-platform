// @vitest-environment happy-dom
// Thanks: the feed, giving one, taking it back, taking it off one's own profile, and thanking for a message.
import { h, render, type ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";
import type { Thanked } from "./thanks";

const world = vi.hoisted(() => ({ rows: [] as unknown[], old: false, can: true, refuse: "", calls: [] as unknown[][], go: [] as unknown[], n: 0, on: {} as Record<string, ((e: unknown) => void)[]> }));
const rows = () => world.rows as Thanked[];
const msg = (n: number, from: string, body: string) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n });
const names: Record<string, string> = { amy: "Amy Stone", bea: "Bea Lund", cal: "Cal Roy" };
const one = (id: string, more: Partial<Thanked> = {}): Thanked => ({ id, from: { id: "bea", name: "Bea Lund" }, to: [{ id: "amy", name: "Amy Stone" }], words: `Words of ${id}`, look: "help", seenBy: { kind: "org" }, at: Date.now() - 1000, canRemove: false, onProfile: true, ...more });

vi.mock("./thanksApi", () => ({
  thanks: async (_a: string, _o: string, q: { user?: string; workspace?: string; before?: string; limit?: number }) => {
    world.calls.push(["read", q]);
    if (world.refuse === "read") throw new Error("Portal is away.");
    if (world.old) return null;
    const all = rows().filter((t) => (!q.user || t.to.some((p) => p.id === q.user)) && (!q.workspace || t.seenBy.id === q.workspace)), from = q.before ? all.findIndex((t) => t.id === q.before) + 1 : 0, got = all.slice(from, from + 2);
    return { rows: got, more: from + 2 < all.length, canGive: world.can };
  },
  giveThanks: async (_a: string, _o: string, input: { to: string[]; words: string; look: string; seenBy: object }, id: string) => {
    world.calls.push(["give", input, id]);
    if (world.refuse) throw new Error(world.refuse);
    const t = one(`t${++world.n}`, { from: { id: "amy", name: "Amy Stone" }, to: input.to.map((x) => ({ id: x, name: names[x]! })), words: input.words, look: input.look as Thanked["look"], seenBy: input.seenBy as Thanked["seenBy"], canRemove: true, onProfile: undefined });
    world.rows = [t, ...world.rows];
    return t;
  },
  takeBackThanks: async (_a: string, _o: string, id: string) => { world.calls.push(["back", id]); world.rows = rows().filter((t) => t.id !== id); },
  onOwnProfile: async (_a: string, _o: string, id: string, on: boolean) => { world.calls.push(["profile", id, on]); world.rows = rows().map((t) => (t.id === id ? { ...t, onProfile: on } : t)); return rows().find((t) => t.id === id); },
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => Object.entries(names).map(([userId, name]) => ({ userId, name })),
  messageMarks: async () => ({ canReact: true, canChange: true, reactions: [] }), messagePins: async () => null, conversationPolls: async () => null, laterMessages: async () => null, savedMessages: async () => null,
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = () => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 2, lastAt: 2, mine: [{ address: "user:amy", readSeq: 2, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = { conversations: async () => [conv()], get: async () => ({ ...conv(), names: { "user:amy": "Amy Stone", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({ id, close() {}, subscribe: () => () => {}, markRead: async () => {}, send: async () => msg(9, "user:amy", "x"), history: async () => [msg(1, "user:amy", "Is it green?"), msg(2, "user:bea", "The build is green again")] }), mail: { inbox: async () => [] }, at: () => messages };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (type: string, f: (e: unknown) => void) => { world.on[type] = [...(world.on[type] ?? []), f]; return () => { world.on[type] = (world.on[type] ?? []).filter((x) => x !== f); }; }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages"), import("./sections/Thanks")]); }, 60_000);
beforeEach(() => { Object.assign(world, { rows: [], old: false, can: true, refuse: "", calls: [], go: [], on: {} }); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount(view: ComponentType, nav: object = { section: "thanks", params: {} }) {
  const { SessionProvider } = await import("./session"), { ToastHost, ConfirmHost } = await import("./kitx");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [{ id: "acct/ws1", name: "Research", projects: [] }, { id: "acct/ws2", name: "Office", projects: [] }] },
    me: { user: { id: "amy", name: "Amy Stone", email: "amy@acme.test" }, orgs: [] }, people: Object.entries(names).map(([userId, name]) => ({ userId, name, email: `${userId}@acme.test`, role: "member", status: "active" })), nav, go: (...a: unknown[]) => world.go.push(a) } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(view, {}), h(ToastHost, {}), h(ConfirmHost, {})), root); });
  await settle();
}
const feed = async (params: object = {}) => mount((await import("./sections/Thanks")).Thanks, { section: "thanks", params });
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label || x.textContent === label);
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const item = (start: string) => press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(start)));
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null | undefined, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1)!;
const cards = () => [...root.querySelectorAll<HTMLElement>("article.thx")].map((c) => c.getAttribute("aria-label"));
const news = async () => { await act(async () => { for (const f of world.on["portal.event"] ?? []) f({ action: "thanks.changed", account: "acct", orgId: "acct/org1" }); await new Promise((r) => setTimeout(r, 330)); }); await settle(); };

it("invites the first thanks, takes a name, a picture and words, and shows it as it will stand", async () => {
  await feed();
  expect(root.textContent).toContain("Nobody has said thanks yet");
  await press(button("Say thanks"));
  expect(button("Say thanks", dialog())?.disabled).toBe(true);
  await type(dialog().querySelector("input"), "bea");
  await press(document.querySelector<HTMLElement>('[role="option"]'));
  await press(button("🌟Great work", dialog()));
  await type(dialog().querySelector("textarea"), "  You fixed the build on a Sunday ");
  expect(dialog().querySelector(".thx")?.textContent).toMatch(/🌟.*You thanked Bea Lund.*You fixed the build on a Sunday.*Everyone in Acme/);
  await press(button("Say thanks", dialog()));
  expect(world.calls.find((c) => c[0] === "give")?.[1]).toEqual({ to: ["bea"], words: "You fixed the build on a Sunday", look: "work", seenBy: { kind: "org" } });
  expect(cards()).toEqual(["You thanked Bea Lund"]);
  expect(document.body.textContent).toContain("You thanked Bea Lund");
  await press(button("See it"));
  expect(world.go[0]).toMatchObject(["thanks", { thanks: "t1" }]);
});

it("keeps the words when it did not go, and sends the same one again", async () => {
  await feed();
  await press(button("Say thanks"));
  await type(dialog().querySelector("input"), "cal");
  await press(document.querySelector<HTMLElement>('[role="option"]'));
  await type(dialog().querySelector("textarea"), "Thank you");
  world.refuse = "Cal Roy is not in that workspace, so they would not see it.";
  await press(button("Say thanks", dialog()));
  expect([dialog().textContent?.includes("not in that workspace"), dialog().querySelector("textarea")?.value]).toEqual([true, "Thank you"]);
  world.refuse = "";
  await press(button("Say thanks", dialog()));
  const [a, b] = world.calls.filter((c) => c[0] === "give");
  expect(a?.[2]).toBe(b?.[2]);
});

it("reads on, follows what others give, and shows one that was asked for", async () => {
  world.rows = [one("a"), one("b"), one("c", { at: Date.now() - 90 * 86_400_000 })];
  await feed({ thanks: "b" });
  expect([cards().length, root.querySelector("[data-marked]")?.getAttribute("data-thanks"), (document.activeElement as HTMLElement).dataset.thanks]).toEqual([2, "b", "b"]);
  await press(button("Show earlier thanks"));
  expect([cards().length, root.querySelectorAll(".thx-month").length, button("Show earlier thanks")]).toEqual([3, 2, undefined]);
  world.rows = [one("new", { from: { id: "cal", name: "Cal Roy" } }), ...world.rows];
  await news();
  await vi.waitFor(async () => { await settle(); expect([cards()[0], cards().length]).toEqual(["Cal Roy thanked you", 4]); }, 4000);
  // Nowhere is it said how many anybody has.
  expect(root.textContent).not.toMatch(/\b[234]\b thanks/);
});

it("takes one's own back after a question, and one about oneself off the profile with a way back", async () => {
  world.rows = [one("a", { from: { id: "amy", name: "Amy Stone" }, to: [{ id: "bea", name: "Bea Lund" }], canRemove: true, onProfile: undefined }), one("b", { about: { conversation: "c1", message: "m2" } })];
  await feed();
  await press(button("More for the thanks from you"));
  await item("Take back");
  expect(world.calls.some((c) => c[0] === "back")).toBe(false);
  await press(button("Take back", dialog()));
  expect([world.calls.some((c) => c[0] === "back"), cards()]).toEqual([true, ["Bea Lund thanked you"]]);
  await press(button("More for the thanks from Bea Lund"));
  expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual(["See the message", "Take off my profile"]);
  await item("Take off my profile");
  expect(document.body.textContent).toContain("Off your profile. It stays under Thanks.");
  await press(button("Undo"));
  expect(world.calls.filter((c) => c[0] === "profile")).toEqual([["profile", "b", false], ["profile", "b", true]]);
});

it("says what went wrong and reads again, and what a portal without it or a guest gets", async () => {
  world.refuse = "read";
  await feed();
  expect(root.textContent).toContain("Portal is away.");
  Object.assign(world, { refuse: "", can: false });
  await press(button("Try again"));
  expect([root.textContent?.includes("When somebody thanks you, it is here."), button("Say thanks")]).toEqual([true, undefined]);
  act(() => render(null, root));
  world.old = true;
  await feed();
  expect([root.textContent?.includes("Thanks aren't available"), button("Say thanks")]).toEqual([true, undefined]);
});

it("thanks somebody for a message, first for the people of that conversation alone", async () => {
  await mount((await import("./sections/Messages")).Messages, { section: "messages", params: { conversation: "c1" } });
  // Not for one's own message.
  await press(root.querySelector<HTMLElement>('[data-id="m1"] [data-add="react"]'));
  expect([...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent?.includes("Say thanks"))).toBe(false);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await press(root.querySelector<HTMLElement>('[data-id="m1"] [data-add="react"]'));
  await press(root.querySelector<HTMLElement>('[data-id="m2"] [data-add="react"]'));
  await item("Say thanks");
  expect(dialog().textContent).toContain("Remove Bea Lund".slice(7));
  await type(dialog().querySelector("textarea"), "You saved the day");
  await press(button("Say thanks", dialog()));
  expect(world.calls.find((c) => c[0] === "give")?.[1]).toEqual({ to: ["bea"], words: "You saved the day", look: "thanks", seenBy: { kind: "conversation", id: "c1" }, message: "m2" });
});
