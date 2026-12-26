// @vitest-environment happy-dom
// Reading a conversation: one name over messages in a row, code as code, and a very long message by its start.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "./session";

const world = vi.hoisted(() => ({ said: [] as Record<string, unknown>[], members: ["user:amy", "user:bea"] }));
const msg = (n: number, from: string, body: string, more: object = {}) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = () => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "org", id: "org1" }, members: world.members, createdBy: "bea", createdAt: 1, head: 130, lastAt: 130,
    mine: [{ address: "user:amy", readSeq: 130, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv()], get: async () => ({ ...conv(), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => {},
      send: async (m: { body: string }) => msg(9, "user:amy", m.body),
      history: async () => world.said,
    }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {}, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { world.said = []; document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount(params: Record<string, string> = {}) {
  const { SessionProvider } = await import("./session"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1", ...params } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const row = (id: string) => root.querySelector<HTMLElement>(`.msg-item[data-id="${id}"]`);

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

it("says who and when once for messages in a row, and still tells a screen reader for each", async () => {
  world.said = [msg(128, "user:bea", "Friday?"), msg(129, "user:bea", "Or Monday?"), msg(130, "user:amy", "Friday")];
  await mount();
  expect(["m128", "m129", "m130"].map((id) => row(id)?.hasAttribute("data-goes-on"))).toEqual([false, true, false]);
  expect(row("m129")?.querySelector(".msg-who")?.textContent).toBe("Bea Lund");
  expect(row("m129")?.querySelector('[data-add="reply"]')).toBeTruthy();
});

it("draws pasted code as code, with a button that copies it alone", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  world.said = [msg(130, "user:bea", "It says:\n```\nconst a = 1;\n  b()\n```\nRun `npm test`")];
  await mount();
  const m = row("m130");
  expect(m?.querySelector(".msg-code pre")?.textContent).toBe("const a = 1;\n  b()");
  expect(m?.querySelector(".msg-tick")?.textContent).toBe("npm test");
  expect(m?.textContent).not.toContain("```");
  await act(async () => { m?.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')?.click(); });
  await settle();
  expect(writeText).toHaveBeenCalledWith("const a = 1;\n  b()");
});

it("folds a very long message to its start, and Show less leaves the button where it was pressed", async () => {
  world.said = [msg(129, "user:bea", lines(60)), msg(130, "user:amy", "Thanks")];
  await mount();
  const more = () => row("m129")?.querySelector<HTMLButtonElement>(".msg-more-words");
  expect(row("m129")?.querySelector(".msg-body")?.textContent).toBe(`${lines(10)}…`);
  expect(row("m130")?.querySelector(".msg-more-words")).toBeNull();
  expect([more()?.textContent, more()?.getAttribute("aria-expanded")]).toEqual(["Show more", "false"]);
  await act(async () => { more()?.click(); });
  expect(row("m129")?.querySelector(".msg-body")?.textContent).toBe(lines(60));
  const button = more(), log = root.querySelector<HTMLElement>(".msg-log");
  if (!button || !log) throw new Error("no button or no log");
  let top = 700;
  button.getBoundingClientRect = () => ({ top }) as DOMRect;
  log.scrollTop = 900;
  button.addEventListener("click", () => { top = 200; });
  await act(async () => { button.click(); });
  expect(more()?.textContent).toBe("Show more");
  expect(log.scrollTop).toBe(400);
});

it("shows all of a long message someone came to by a link", async () => {
  world.said = [msg(130, "user:bea", lines(60))];
  await mount({ message: "m130" });
  expect(row("m130")?.querySelector(".msg-body")?.textContent).toBe(lines(60));
});

it("the list says a day in a word or two, and the clock only for today", async () => {
  world.said = [msg(130, "user:bea", "Hello")];
  await mount();
  expect(root.querySelector(".msg-row-time")?.textContent).not.toMatch(/:/);
});
