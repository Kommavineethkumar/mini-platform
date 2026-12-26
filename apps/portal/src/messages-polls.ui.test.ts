// @vitest-environment happy-dom
// Polls in a conversation: asked from the message box, voted on in place, followed live, closed, and what a private one shows.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Poll, PollInput } from "./polls";
import type { Session } from "./session";

const world = vi.hoisted(() => ({ poll: null as unknown, old: false, refuse: "", can: true, reads: [] as unknown[], votes: [] as unknown[], asked: [] as unknown[], closed: 0, body: "Poll: Lunch?\n1. Pizza\n2. Thai", from: "user:bea", on: {} as Record<string, ((e: unknown) => void)[]> }));
const msg = (n: number, from: string, body: string, more: object = {}) => ({ id: `m${n}`, conversation: "c1", seq: n, from, body, mentions: [], hops: 0, at: n, ...more });
const poll = (more: Partial<Poll> = {}): Poll => ({ message: "m2", seq: 2, question: "Lunch?", options: [{ text: "Pizza", votes: 1, by: ["bea"] }, { text: "Thai", votes: 0, by: [] }], multiple: false, private: false, voters: 1, mine: [], canVote: true, canClose: false, ...more });

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  messageMarks: async () => ({ canReact: true, canChange: true, reactions: [] }), messagePins: async () => null,
  conversationPolls: async (_a: string, _o: string, _c: string, since: number, limit: number) => {
    world.reads.push([since, limit]);
    if (world.refuse === "read") throw new Error("down");
    return world.old ? null : { canPoll: world.can, canBePrivate: true, people: 3, at: Date.now(), polls: world.poll ? [world.poll] : [] };
  },
  votePoll: async (_a: string, _o: string, _c: string, _m: string, choices: number[]) => {
    world.votes.push(choices);
    if (world.refuse) throw new Error(world.refuse);
    const { withVote } = await import("./polls");
    return (world.poll = withVote(world.poll as Poll, "amy", choices));
  },
  closePoll: async () => { world.closed++; return (world.poll = { ...(world.poll as Poll), closedAt: Date.now(), canVote: false, canClose: false }); },
  askPoll: async (_a: string, _o: string, _c: string, input: PollInput, id: string) => {
    world.asked.push([input, id]);
    if (world.refuse) throw new Error(world.refuse);
    return { message: msg(3, "user:amy", `Poll: ${input.question}\n${input.options.map((o, i) => `${i + 1}. ${o}`).join("\n")}`),
      poll: poll({ message: "m3", seq: 3, question: input.question, options: input.options.map((text) => ({ text, votes: 0 })), private: input.private, voters: 0, canClose: true }) };
  },
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
}));
vi.mock("./host", async (orig) => {
  const conv = () => ({ id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea", "user:cal"], createdBy: "bea", createdAt: 1, head: 2, lastAt: 2, mine: [{ address: "user:amy", readSeq: 2, unread: 0 }], unread: 0 });
  const messages: Record<string, unknown> = {
    conversations: async () => [conv()], get: async () => ({ ...conv(), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({ id, close() {}, subscribe: () => () => {}, markRead: async () => {}, send: async () => msg(9, "user:amy", "x"), history: async () => [msg(1, "user:bea", "Hello"), msg(2, world.from, world.body)] }),
    mail: { inbox: async () => [] }, at: () => messages,
  };
  return { ...(await orig<typeof import("./host")>()), appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (type: string, f: (e: unknown) => void) => { world.on[type] = [...(world.on[type] ?? []), f]; return () => { world.on[type] = (world.on[type] ?? []).filter((x) => x !== f); }; }, shared: { openItem: () => true }, ui: { openView() {} } } };
});

const root = document.createElement("div");
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => { Object.assign(world, { poll: poll(), old: false, refuse: "", can: true, reads: [], votes: [], asked: [], closed: 0, body: "Poll: Lunch?\n1. Pizza\n2. Thai", from: "user:bea", on: {} }); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
async function mount() {
  const { SessionProvider } = await import("./session"), { ToastHost, ConfirmHost } = await import("./kitx"), { Messages } = await import("./sections/Messages");
  const s = { account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1" } }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {}), h(ToastHost, {}), h(ConfirmHost, {})), root); });
  await settle();
}
const card = () => root.querySelector<HTMLElement>(".poll");
const options = () => [...root.querySelectorAll<HTMLElement>(".poll-option")];
const said = () => options().map((o) => [o.getAttribute("aria-label") ?? o.querySelector(".sr-only")?.textContent, o.getAttribute("aria-pressed")]);
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label || x.textContent === label);
const press = async (b?: HTMLElement | null) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const type = async (el: HTMLInputElement | null | undefined, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const news = async (more: object = {}) => { await act(async () => { for (const f of world.on["portal.event"] ?? []) f({ action: "message.polled", account: "acct", orgId: "acct/org1", targetId: "c1", detail: { conversation: "c1", message: "m2", seq: 2 }, ...more }); }); await settle(); };

it("shows a poll in place of its words, and a press votes, changes the vote and takes it back", async () => {
  await mount();
  expect(root.querySelector('[data-id="m2"] .msg-body')).toBeNull();
  expect(card()?.textContent).toContain("1 of 3 people voted");
  expect(said()).toEqual([["Pizza. 1 vote, 100%", "false"], ["Thai. 0 votes, 0%", "false"]]);
  await press(options()[1]);
  expect(said()).toEqual([["Pizza. 1 vote, 50%", "false"], ["Thai. 1 vote, 50%", "true"]]);
  await press(options()[0]);
  await press(options()[0]);
  expect(world.votes).toEqual([[1], [0], []]);
  expect(card()?.textContent).toContain("1 of 3 people voted");
  expect(button("Close poll")).toBeUndefined();
});

it("puts a vote back that the portal refused, and says why", async () => {
  await mount();
  world.refuse = "This poll is closed.";
  await press(options()[1]);
  expect(said()[1]).toEqual(["Thai. 0 votes, 0%", "false"]);
  expect(document.body.textContent).toContain("This poll is closed.");
});

it("follows the votes of others live, and who chose what is one press away", async () => {
  await mount();
  world.poll = poll({ voters: 2, options: [{ text: "Pizza", votes: 2, by: ["bea", "amy"] }, { text: "Thai", votes: 0, by: [] }], mine: [0] });
  await news({ targetId: "c2" });
  expect(card()?.textContent).toContain("1 of 3");
  await news();
  expect(card()?.textContent).toContain("2 of 3");
  await press(button("See votes"));
  expect(document.querySelector(".poll-votes")?.textContent).toMatch(/Pizza2 votes.*You.*Bea Lund.*Thai0 votes.*Nobody yet/);
});

it("shows only totals in a private poll", async () => {
  world.poll = poll({ private: true, options: [{ text: "Pizza", votes: 1 }, { text: "Thai", votes: 0 }] });
  await mount();
  expect(card()?.textContent).toContain("Private votes");
  expect([button("See votes"), card()?.querySelector(".poll-faces"), options()[0]?.title]).toEqual([undefined, null, ""]);
});

it("is closed by whoever asked it, after a question, and then only read", async () => {
  Object.assign(world, { from: "user:amy", poll: poll({ canClose: true, mine: [0] }) });
  await mount();
  // Its words were voted on: it can be taken back, not edited.
  expect(root.querySelector('[data-id="m2"] [data-add="change"]')?.textContent).toBe("Take back");
  await press(button("Close poll"));
  expect(world.closed).toBe(0);
  await press(button("Close poll", document.querySelector('[role="alertdialog"], [role="dialog"]') ?? undefined));
  expect(world.closed).toBe(1);
  expect(said()[0]).toEqual(["Pizza. 1 vote, 100%. Most votes. Your choice", null]);
  expect(button("Close poll")).toBeUndefined();
  expect(card()?.textContent).toMatch(/Closed today at/);
});

it("reads the poll again at the moment it closes by itself", async () => {
  world.poll = poll({ closesAt: Date.now() + 150 });
  await mount();
  const before = world.reads.length;
  world.poll = poll({ closesAt: Date.now(), closedAt: Date.now(), canVote: false });
  await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
  expect(world.reads.length).toBeGreaterThan(before);
  expect(card()?.dataset.closed).toBe("");
});

it("asks a poll from the message box, and keeps what was written when it could not be posted", async () => {
  await mount();
  await press(button("Add to the message"));
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === "Poll"));
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!, fields = () => [...dialog().querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')];
  await press(button("Post poll"));
  expect(dialog().textContent).toContain("Write a question.");
  expect(world.asked).toEqual([]);
  await type(fields()[0], "Which day?");
  await type(fields()[1], "Monday");
  await type(fields()[2], "Friday");
  await press(dialog().querySelectorAll<HTMLElement>('input[type="checkbox"]')[1]);
  world.refuse = "Not now.";
  await press(button("Post poll"));
  expect(dialog().textContent).toContain("Not now.");
  world.refuse = "";
  await press(button("Post poll"));
  expect(world.asked).toHaveLength(2);
  const [first, second] = world.asked as [PollInput, string][];
  expect(second?.[0]).toEqual({ question: "Which day?", options: ["Monday", "Friday"], multiple: false, private: true });
  expect(second?.[1]).toBe(first?.[1]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(root.querySelector('[data-id="m3"] .poll-q')?.textContent).toBe("Which day?");
});

it("leaves a portal without polls, and words that only look like one, as they were", async () => {
  world.old = true;
  await mount();
  expect([card(), button("Add to the message")]).toEqual([null, undefined]);
  expect(root.querySelector('[data-id="m2"] .msg-body')?.textContent).toContain("1. Pizza");
  expect(button("Add a task or project")).toBeDefined();
});

it("says that votes could not be loaded, and tries again", async () => {
  world.refuse = "read";
  await mount();
  expect(card()?.textContent).toContain("Votes could not be loaded.");
  expect(card()?.textContent).toContain("Thai");
  world.refuse = "";
  await press(button("Try again"));
  expect(card()?.textContent).toContain("1 of 3 people voted");
});
