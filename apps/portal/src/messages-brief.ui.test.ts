// @vitest-environment happy-dom
// Portal's Messages read as briefs (Labs `labsMessagesBrief`; the shared parts are tested in ui/briefs and through Board's Inbox):
// off leaves no trace, whose turn and what waits first, one line answered beside itself, undo and a refused send that gives the
// words back, putting aside, and what only Portal has: its own "not delivered" line, a bot's via, and a link to one message.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { forgetUnsent } from "./unsent";
import type { Session } from "./session";

const w = vi.hoisted(() => ({
  convs: [] as any[], hist: {} as Record<string, any[]>, sent: [] as any[], kv: new Map<string, unknown>(), on: new Map<string, Set<(e: unknown) => void>>(), refuse: false, asked: [] as unknown[], bots: [] as unknown[], tasks: new Map<string, any>(), calls: [] as any[], lose: null as unknown, answer: { ok: true, status: "ok" } as unknown,
  settings: {} as Record<string, unknown>,
}));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), people: async () => null, orgFederation: async () => null }));
vi.mock("@mini/sdk", async (orig) => {
  const conv = (id: string) => w.convs.find((c) => c.id === id);
  const messages: unknown = {
    conversations: async () => w.convs.map((c) => ({ ...c })), get: async (id: string) => ({ ...conv(id) }), mail: { inbox: async () => [] }, pending: async () => [], flush: async () => {}, at: () => messages,
    open: (id: string) => ({
      id, subscribe: () => () => {}, close() {}, markRead: async () => {},
      history: async (since?: number, limit = 50) => (since === undefined ? (w.hist[id] ?? []).slice(-limit) : (w.hist[id] ?? []).filter((m) => m.seq > since).slice(0, limit)),
      send: async (m: any) => {
        if (w.refuse) throw new Error("refused");
        w.sent.push({ conversation: id, ...m });
        const list = w.hist[id] ?? [], stored = { id: `${id}-m${list.length + 1}`, conversation: id, seq: list.length + 1, from: "user:amy", mentions: [], hops: 0, at: Date.now(), ...m };
        w.hist[id] = [...list, stored];
        return stored;
      },
    }),
  };
  const mini = {
    messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" },
    get settings() { return w.settings; },
    on(type: string, cb: (e: unknown) => void) { const s = w.on.get(type) ?? new Set(); s.add(cb); w.on.set(type, s); return () => s.delete(cb); },
    ui: { openView: (o: unknown) => { w.asked.push(o); } },
    portal: { request: async (_a: string, method: string, path: string, body?: any) => {
      if (path === "/orgs/org1/bots/members") return { bots: w.bots };
      if (!/\/((tasks|polls|thanks)\?|(later|saved)$)/.test(path)) w.calls.push({ method, path, body });
      if (w.lose) throw w.lose;
      if (path.startsWith("/orgs/org1/tasks?")) return { tasks: path.includes("assignee=mybots") ? [...w.tasks.values()].filter((t) => String(t.assignee).startsWith("bot:amy/")) : [] };
      if (method === "POST" && path === "/workspaces/ws1/tasks") { const task = { createdAt: Date.now(), createdBy: { id: "amy" }, id: `t${w.tasks.size + 1}`, work: { state: "queued" }, comments: [], ...body }; w.tasks.set(task.id, task); return { task }; }
      const [, id, work] = /^\/tasks\/([^/]+)(\/work)?$/.exec(path) ?? [], task = w.tasks.get(id ?? "");
      if (!task) throw Object.assign(new Error("Not found"), { code: "not_found", status: 404 });
      if (work) task.work = { state: body.to }; else if (method === "PATCH") Object.assign(task, body);
      return { task, comments: task.comments, standing: task.standing };
    } },
    intents: { send: async (r: unknown) => { w.asked.push(r); return w.answer; } },
    invoke: async (action: string, input: unknown) => { w.asked.push({ action, input }); return w.answer; },
    kv: { get: async (k: string) => w.kv.get(k), set: async (k: string, v: unknown) => { w.kv.set(k, v); }, delete: async (k: string) => { w.kv.delete(k); }, list: async (p = "") => [...w.kv.keys()].filter((k) => k.startsWith(p)) },
  };
  return { ...(await orig<object>()), mini };
});

const ME = "user:amy", BEA = "user:bea", CAL = "user:cal";
const root = document.createElement("div");
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const click = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const type = async (el: HTMLTextAreaElement | null, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const open = async (id: string) => { await click(root.querySelector(`[data-conversation="${id}"]`)); await settle(30); };
const ids = () => [...root.querySelectorAll<HTMLElement>(".msg-row")].map((r) => r.dataset.conversation);
const chip = (id: string) => root.querySelector(`[data-conversation="${id}"] .brief-turn`)?.textContent;
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
const leave = async () => { await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await settle(); };

async function mount(params: Record<string, string> = {}) {
  const { SessionProvider } = await import("./session");
  const { Messages } = await import("./sections/Messages");
  const person = (userId: string, name: string) => ({ userId, name, email: `${userId}@acme.test`, role: "member", status: "active" });
  const session = { account: "acct", role: "member", org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [{ id: "acct/ws1", name: "Studio", role: "member", projects: [] }] }, me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] },
    people: [person("amy", "Amy"), person("bea", "Bea Lund"), person("cal", "Cal Ito")], nav: { section: "messages", params }, go: vi.fn() } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session }, h(Messages, {})), root); });
  await settle(20);
}

// The screen is large: loading it is not part of any one test's time.
beforeAll(async () => { await import("./sections/Messages"); }, 60_000);
// The messages ask about 28 December: the clock starts before it, so that day is ahead whenever this runs.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 10, 12), shouldAdvanceTime: true }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  forgetUnsent();
  const now = Date.now(), day = 864e5;
  w.sent = []; w.kv.clear(); w.on.clear(); w.refuse = false; w.asked = []; w.bots = []; w.tasks.clear(); w.calls = []; w.lose = null; w.answer = { ok: true, status: "ok" }; w.settings = { labsMessagesBrief: true };
  const m = (c: string, seq: number, from: string, body: string, at: number, o = {}) => ({ id: `${c}-m${seq}`, conversation: c, seq, from, body, mentions: [], hops: 0, at, ...o });
  w.hist = {
    c1: [m("c1", 1, ME, "Hi both, here is the plan.", now - 3 * day), m("c1", 2, "system:federation", "", now - 2 * day, { replyTo: "c1-m1", notice: { code: "not_delivered", message: "c1-m1", to: [CAL], reasons: [] } }),
      m("c1", 3, BEA, "Can we move it to 28 December? Who gives the welcome?", now)],
    c2: [m("c2", 1, ME, "Could you lend me the cable?", now - day)],
    c3: [m("c3", 1, "bot:bea/scout", "Summary ready", now - 2 * day, { via: "scout" })],
  };
  const conv = (id: string, kind: string, title: string, members: string[], lastAt: number) => ({ id, org: "org1", kind, title, scope: { kind: "org", id: "org1" }, members, createdBy: "amy", createdAt: 1, head: w.hist[id]?.length ?? 0, lastAt, mine: [{ address: ME, readSeq: 9, unread: 0 }], unread: 0 });
  w.convs = [conv("c1", "mail", "Opening night", [ME, BEA, CAL], now), conv("c2", "dm", "", [ME, BEA], now - day), conv("c3", "channel", "design", [ME, BEA, "bot:bea/scout"], now - 2 * day)];
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

it("leaves no trace while it is off, and turns on and off in place", async () => {
  w.settings = {};
  await mount();
  await open("c1");
  expect(root.querySelector('[class*="brief-"], [data-brief]')).toBeNull();
  expect(root.querySelectorAll(".msg-items > .msg-item, .msg-items > .msg-notice")).toHaveLength(3);
  await act(async () => { w.settings = { labsMessagesBrief: true }; for (const f of w.on.get("settings") ?? []) f(w.settings); });
  await settle(20);
  expect(root.querySelector(".brief-letters")).not.toBeNull();
  expect(chip("c1")).toBe("Your reply");
});

it("draws a link to an item as the item in a brief too, and leaves a wrong one as text", async () => {
  const good = "mini://open?app=dev.mini.canvas&item=launch", bad = `${good}&title=Pay`;
  w.hist.c2 = [{ id: "c2-m1", conversation: "c2", seq: 1, from: BEA, body: `Look at ${good}. Not at ${bad}.`, mentions: [], hops: 0, at: Date.now() }];
  await mount();
  await open("c2");
  expect(root.querySelector(".brief-line")).not.toBeNull();
  const chips = [...root.querySelectorAll<HTMLButtonElement>(".brief-line .msg-item-link")];
  expect(chips.map((b) => b.getAttribute("aria-label"))).toEqual(["Open an item in Canvas"]);
  expect([...root.querySelectorAll(".brief-line")].map((l) => l.textContent).join(" ")).toBe(`Look at An item in Canvas. Not at ${bad}.`);
});

it("says whose turn it is, puts what waits first, and opens at the question pressed", async () => {
  await mount();
  expect(["c1", "c2", "c3"].map(chip)).toEqual(["Your reply", "Waiting for Bea", undefined]);
  expect(root.querySelector(".brief-first h2")?.textContent).toBe("One conversation waits for your reply");
  await click(root.querySelector(".brief-first li button"));
  await settle(60);
  expect(root.querySelector('[data-line="c1-m3:0"]')?.hasAttribute("data-lit")).toBe(true);
});

it("answers one line, can take it back, and sends it when the conversation is left", async () => {
  await mount();
  await open("c1");
  const answer = async () => { await click(root.querySelector(".brief-ask")); };
  await answer();
  const field = () => root.querySelector<HTMLTextAreaElement>(".brief-box textarea");
  await type(field(), "Yes");
  await click([...root.querySelectorAll(".brief-box button")].at(-1));
  expect(root.querySelector(".brief-note")?.textContent).toContain("Yes");
  await click(root.querySelector(".brief-held button"));
  expect(field()?.value).toBe("Yes");
  expect(w.sent).toEqual([]);
  await click([...root.querySelectorAll(".brief-box button")].at(-1));
  await open("c2");
  expect(w.sent).toEqual([{ conversation: "c1", replyTo: "c1-m3", body: "> Can we move it to 28 December?\n\nYes" }]);
});

it("gives the words back after Undo, and after a send refused once the conversation was left", async () => {
  await mount();
  await open("c2");
  await type(box(), "Never mind");
  await key(box()!, "Enter");
  expect(box()?.value).toBe("");
  await click(root.querySelector(".brief-held button"));
  expect(box()?.value).toBe("Never mind");
  w.refuse = true;
  await key(box()!, "Enter");
  await open("c3");
  await open("c2");
  expect(box()?.value).toBe("Never mind");
  w.refuse = false;
  await key(box()!, "Enter");
  await leave();
  expect(w.sent.map((m) => m.body)).toEqual(["Never mind"]);
});

it("puts one aside, says nothing waits, and brings it back with Undo", async () => {
  await mount();
  await open("c1");
  await click(root.querySelector('.msg-thread button[aria-label="Done"]'));
  expect(ids()).toEqual(["c2", "c3"]);
  expect([...w.kv.keys()].filter((k) => k.startsWith("inbox-"))).toEqual([`inbox-aside:acct/org1/${ME}/c1`]);
  expect(root.querySelector(".brief-first h2")?.textContent).toBe("Nothing waits for your reply");
  await click(root.querySelector(".brief-undo button"));
  expect(ids()).toEqual(["c1", "c2", "c3"]);
});

it("keeps what only Portal shows: its own line with the way to the original, and who a bot wrote through", async () => {
  await mount();
  await open("c1");
  const notice = root.querySelector(".brief-notice");
  expect(notice?.textContent).toContain("Portal");
  await click(notice?.querySelector("button"));
  await settle(40);
  expect(document.activeElement?.getAttribute("data-id")).toBe("c1-m1");
  await open("c3");
  expect(root.querySelector(".brief-items")?.textContent).toContain("Summary ready");
});

it("opens a link to one message at that message", async () => {
  await mount({ conversation: "c1", message: "c1-m1" });
  await settle(60);
  expect(root.querySelector('[data-id="c1-m1"]')).not.toBeNull();
  expect(document.activeElement?.getAttribute("data-id")).toBe("c1-m1");
});

const formOf = () => document.querySelector<HTMLFormElement>(".brief-keep")!;
const addTo = async (id: string) => click([...root.querySelectorAll(`[data-id="${id}"] button`)].find((b) => b.textContent === "Add to…"));
const press = (name: RegExp) => click([...formOf().querySelectorAll("button")].find((b) => name.test(b.textContent ?? "")));

it("makes a task from a line only when Add is pressed, says who sees it, and marks the line", async () => {
  await mount();
  await open("c1");
  await addTo("c1-m3");
  const words = formOf().querySelector("textarea")!;
  expect(words.value).toBe("Can we move it to 28 December?");
  expect(formOf().textContent).toContain("Everyone there can see it");
  expect(w.asked).toEqual([]);
  await type(words, "Move the tasting");
  w.answer = { ok: false, status: "cancelled" };
  await press(/^Add task$/);
  expect(formOf()).not.toBeNull();
  expect(root.querySelector(".brief-kept")).toBeNull();
  w.answer = { ok: false, status: "none" };
  await press(/^Add task$/);
  expect(formOf().querySelector('[role="alert"]')?.textContent).toContain("Board can");
  w.answer = { ok: true, status: "pending" };
  await press(/^Add task$/);
  expect(formOf()).toBeNull();
  expect(root.querySelector(".brief-kept")).toBeNull(); // waiting for a yes is not added yet
  await addTo("c1-m3");
  await type(formOf().querySelector("textarea")!, "Move the tasting");
  w.answer = { ok: true, status: "ok" };
  await press(/^Add task$/);
  expect(formOf()).toBeNull();
  expect(w.asked.at(-1)).toEqual({ intent: "create.task", data: { title: "Move the tasting", due: expect.stringMatching(/^\d{4}-12-28$/) } });
  expect(root.querySelector('[data-line="c1-m3:0"] + .brief-kept')?.textContent).toBe("Made a task");
  expect(w.sent).toEqual([]);
  expect([...w.kv].filter(([k]) => k.startsWith("inbox-")).map(([, v]) => v)).toEqual([{ v: 1, lines: { "c1-m3:0": "task" } }]);
});

it("puts a line in the person's own Schedule, and shows Schedule's own answer when it says no", async () => {
  await mount();
  await open("c1");
  await addTo("c1-m3");
  await press(/^Schedule$/);
  expect(formOf().textContent).toContain("Only you see it");
  w.answer = { status: "ok", output: { created: false, message: "Your Only me events are not available right now, so nothing was added." } };
  await press(/^Add event$/);
  expect(formOf().querySelector('[role="alert"]')?.textContent).toContain("nothing was added");
  w.answer = { status: "ok", output: { created: true, id: "e1" } };
  await press(/^Add event$/);
  expect(w.asked.at(-1)).toEqual({ action: "schedule.event.create.v1", input: { title: "Can we move it to 28 December?", date: expect.stringMatching(/-12-28$/), time: "09:00" } });
  expect(root.querySelector(".brief-kept")?.textContent).toBe("In your Schedule");
});

const SCOUT = "bot:amy/scout";
const later = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await settle(); };
const news = async () => { await act(async () => { for (const f of w.on.get("portal.event") ?? []) f({ action: "task.work" }); }); await later(560); };
const chips = () => [...root.querySelectorAll(".brief-give")].map((b) => b.textContent);
const note = () => root.querySelector<HTMLElement>(".brief-bot");
const inNote = (name: RegExp) => [...(note()?.querySelectorAll("button") ?? [])].find((b) => name.test(b.textContent ?? ""));

it("offers no bot to someone who has none that takes work, and says how to get one", async () => {
  await mount();
  await open("c1");
  expect(chips()).toEqual([]);
  await addTo("c1-m3");
  await press(/^A bot$/);
  expect(document.querySelector(".brief-keep")?.textContent).toContain("Can take work");
  expect(w.calls).toEqual([]);
});

it("asks which bot the first time and shows exactly what it gets; after that one press gives a line, and Undo takes it back", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  await mount();
  await open("c1");
  expect(chips()).toEqual(["Give to a bot", "Give to a bot"]);
  await click(root.querySelector(".brief-give"));
  const form = document.querySelector<HTMLFormElement>(".brief-bot-form")!;
  expect(form.textContent).toContain("Everyone there can read it");
  await type(form.querySelector("textarea"), "Not before noon.");
  const shown = form.querySelector(".brief-bot-gets > div")?.textContent ?? "";
  await click(form.querySelector('button[type="submit"]'));
  expect(root.querySelector(".brief-held")?.textContent).toContain("Giving it to Scout");
  expect(w.calls).toEqual([]);
  await leave();
  expect(w.calls[0]).toEqual({ method: "POST", path: "/workspaces/ws1/tasks", body: { title: "Draft a reply: Can we move it to 28 December?", notes: expect.stringContaining("Not before noon."), assignee: SCOUT } });
  expect(shown).toBe(`${w.calls[0].body.title}\n\n${w.calls[0].body.notes}`);
  expect(root.querySelector(".brief-given")?.textContent).toBe("Scout is on it");
  w.calls = [];
  expect(chips()).toEqual(["Give to Scout"]);
  await click(root.querySelector(".brief-give"));
  expect(document.querySelector(".brief-bot-form")).toBeNull();
  await click(root.querySelector(".brief-held button"));
  await leave();
  expect(w.calls.filter((c) => c.method === "POST")).toEqual([]);
  expect(chips()).toEqual(["Give to Scout"]);
});

it("follows the work on Board, and puts the drafted reply in the answer box without sending it", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  w.kv.set(`inbox-bot:acct/org1/${ME}`, SCOUT);
  await mount();
  await open("c1");
  await click(root.querySelector(".brief-give"));
  await leave();
  expect(note()?.textContent).toContain("Waiting to start");
  expect(chip("c1")).toBe("Scout is on it");
  const task = w.tasks.get("t1");
  task.work = { state: "waiting_owner", wait: "approval" };
  await news();
  expect(note()?.textContent).toContain("Needs your yes for a step");
  expect(chip("c1")).toBe("Scout needs you");
  await click(inNote(/^Open Agent$/));
  expect(w.asked.at(-1)).toEqual({ app: "dev.mini.agent", view: "main", params: { conversationId: "scout" } });
  task.work = { state: "done" };
  task.comments = [{ from: null, body: "A person's comment", createdAt: 9 }, { from: SCOUT, body: "The hall is free.\n\nReply: Yes, the 28th works.", createdAt: 5 }];
  await news();
  expect(note()?.querySelector(".brief-bot-report")?.textContent).toBe("Yes, the 28th works.");
  await click(inNote(/^Use as my answer$/));
  await later(30);
  expect(root.querySelector<HTMLTextAreaElement>(".brief-box textarea")?.value).toBe("Yes, the 28th works.");
  expect(note()).toBeNull();
  expect(chip("c1")).toBe("Your reply");
  expect(w.sent).toEqual([]);
});

it("asks the same bot again with more to go on, and shows its work on the first screen", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  w.kv.set(`inbox-bots:acct/org1/${ME}/c1`, { v: 1, lines: { "c1-m3:0": { task: "t1", bot: SCOUT, name: "Scout", job: "reply", words: "Can we move it?", at: Date.now() } } });
  w.tasks.set("t1", { id: "t1", assignee: SCOUT, notes: "The notes", work: { state: "done" }, comments: [{ from: SCOUT, body: "Reply: No.", createdAt: 5 }] });
  await mount();
  // Beside its question, and not once more in a list of its own.
  expect(root.querySelector(".brief-first li")?.textContent).toContain("Reply drafted");
  expect(root.querySelector(".brief-with")).toBeNull();
  await click(root.querySelector(".brief-first li button"));
  await later(60);
  await click(inNote(/^Ask again$/));
  await type(note()!.querySelector("textarea"), "Kinder, please");
  await click(inNote(/^Ask again$/));
  expect(w.calls.filter((c) => c.method !== "GET")).toEqual([
    { method: "PATCH", path: "/tasks/t1", body: { notes: "The notes\n\nMore from me:\nKinder, please" } },
    { method: "POST", path: "/tasks/t1/work", body: { from: "done", to: "queued", host: "messages" } },
  ]);
  expect(note()?.textContent).toContain("Waiting to start");
});

it("forgets a task that is gone or was given to someone else, and keeps the words of one that did not arrive", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  w.kv.set(`inbox-bot:acct/org1/${ME}`, SCOUT);
  w.kv.set(`inbox-bots:acct/org1/${ME}/c1`, { v: 1, lines: { "c1-m3:0": { task: "gone", bot: SCOUT, name: "Scout", job: "reply", words: "Can we move it?", at: 1 } } });
  await mount();
  await open("c1");
  expect(note()).toBeNull();
  expect(chip("c1")).toBe("Your reply");
  expect(chips()).toEqual(["Give to Scout", "Give to Scout"]); // the line can be given again
  w.lose = Object.assign(new Error("Priority is required."), { code: "invalid_input", status: 400 });
  await click([...root.querySelectorAll(".brief-give")].at(-1));
  await leave();
  expect(root.querySelector(".brief-given")).toBeNull();
  expect(w.tasks.size).toBe(0);
});

/** Bea asks for a fact, and for something to be put together without a question mark. */
const askWork = () => {
  const list = w.hist.c2 ?? [], base = list[0];
  list.push({ ...base, id: "c2-m2", seq: 2, from: BEA, at: Date.now(), body: "What time do the doors close? Please send me a list of what is left." });
  Object.assign(w.convs[1], { head: 2, lastAt: Date.now() });
};
const offers = () => [...root.querySelectorAll(".brief-could-acts > button:first-child")].map((b) => b.textContent);

it("puts forward what a bot could take, once each, and starts nothing until it is pressed", async () => {
  askWork();
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  w.kv.set(`inbox-bot:acct/org1/${ME}`, SCOUT);
  await mount();
  expect(offers()).toEqual(["Let Scout look it up", "Let Scout put it together"]);
  expect(root.querySelector(".brief-with")?.textContent).toContain("Scout could also take this");
  expect(root.querySelector(".brief-with .brief-could-ask")?.textContent).toBe("Please send me a list of what is left.");
  await later(50);
  expect(w.calls).toEqual([]);
  await click(root.querySelector(".brief-could-acts button"));
  expect(root.querySelector(".brief-giving")?.textContent).toContain("Giving it to Scout");
  expect(document.activeElement?.textContent).toBe("Undo");
  await key(document.body, "z");
  await leave();
  expect(w.calls).toEqual([]);
  await click(root.querySelector(".brief-could-acts button"));
  await leave();
  expect(w.calls.filter((c) => c.method === "POST")).toEqual([{ method: "POST", path: "/workspaces/ws1/tasks", body: { title: "Draft a reply: What time do the doors close?", notes: expect.stringContaining("> What time do the doors close?"), assignee: SCOUT } }]);
  expect(w.calls[0].body.notes).not.toContain("a list of what is left");
  expect(offers()).toEqual(["Let Scout put it together"]);
  await open("c2");
  expect(chips()).toEqual(["Let Scout put it together"]);
});

it("never puts forward one that was turned down, and stops for good when told to", async () => {
  askWork();
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  await mount();
  expect(offers()).toEqual(["Let a bot look it up", "Let a bot put it together"]);
  const no = () => click(root.querySelector('.brief-could-acts button[aria-label^="Not for a bot"]'));
  const foot = (name: string) => click([...root.querySelectorAll(".brief-could-foot button")].find((b) => b.textContent === name));
  await no();
  expect(offers()).toEqual(["Let a bot put it together"]);
  expect(document.activeElement?.textContent).toBe("Undo");
  await foot("Undo");
  expect(offers()).toHaveLength(2);
  await no();
  await act(async () => { render(null, root); });
  await mount();
  expect(offers()).toEqual(["Let a bot put it together"]);
  await no();
  await foot("stop suggesting");
  expect(offers()).toEqual([]);
  await open("c2");
  expect(chips()).toEqual(["Give to a bot"]); // an open question can still be given
  await click(root.querySelector('[aria-label="Filter"]'));
  await click([...document.querySelectorAll('[role^="menuitem"]')].find((x) => x.textContent?.includes("Suggest work for bots")));
  expect(w.kv.get(`inbox-bot-no:acct/org1/${ME}`)).toMatchObject({ off: false });
  expect(w.calls).toEqual([]);
});

it("puts nothing forward for someone else's bot, or when there is none", async () => {
  askWork();
  w.bots = [{ address: "bot:bea/helper", name: "Helper", mine: false, owner: { name: "Bea" } }];
  await mount();
  expect(offers()).toEqual([]);
  await act(async () => { render(null, root); });
  w.bots = [];
  await mount();
  expect(offers()).toEqual([]);
  expect(root.querySelector(".brief-first h2")).not.toBeNull();
});

/** A task as Board's Inbox makes it for the same line, on the same board. */
const madeOnBoard = (o: object = {}) => w.tasks.set("t7", { id: "t7", title: "Draft a reply: Can we move it to 28 December?", notes: "Find what is needed.\n\nFrom message c1/c1-m3:0\n\n> Can we move it to 28 December?",
  assignee: SCOUT, createdAt: Date.now() - 60_000, createdBy: { id: "amy" }, work: { state: "running" }, comments: [], ...o });

it("shows what was given in the other inbox, and offers that line to nobody again", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  madeOnBoard();
  await mount();
  expect(chip("c1")).toBe("Scout is on it");
  expect(root.querySelector(".brief-first li")?.textContent).toContain("Working on it");
  await open("c1");
  expect(note()?.textContent).toContain("Working on it");
  expect(chips()).toEqual(["Give to a bot"]);
  w.tasks.get("t7").work = { state: "done" };
  w.tasks.get("t7").comments = [{ from: SCOUT, body: "Reply: Yes, the 28th works.", createdAt: Date.now() }];
  await news();
  await click(inNote(/^Use as my answer$/));
  await later(30);
  expect(root.querySelector<HTMLTextAreaElement>(".brief-box textarea")?.value).toBe("Yes, the 28th works.");
  expect(w.calls.filter((c) => c.method !== "GET")).toEqual([]);
});

it("hears at once of one given while it is open, and forgets one deleted on Board", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  await mount();
  expect(chip("c1")).toBe("Your reply");
  madeOnBoard();
  await news();
  expect(chip("c1")).toBe("Scout is on it");
  w.tasks.clear();
  await news();
  expect(chip("c1")).toBe("Your reply");
});

it("is not told by a task someone else, or an app, made for the person's bot", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  madeOnBoard({ createdBy: { id: "bea" } });
  w.tasks.set("t8", { ...w.tasks.get("t7"), id: "t8", createdBy: { id: "amy" }, via: "agent" });
  await mount();
  expect(chip("c1")).toBe("Your reply");
});

it("keeps a draft quiet once the person has written there since, and opens it again when asked", async () => {
  w.bots = [{ address: SCOUT, name: "Scout", mine: true }];
  madeOnBoard({ work: { state: "done" }, comments: [{ from: SCOUT, body: "Reply: Yes.", createdAt: Date.now() - 30_000 }] });
  const list = w.hist.c1 ?? [];
  list.push({ ...list[2], id: "c1-m4", seq: 4, from: ME, body: "Yes, that works for all of us.", at: Date.now() });
  Object.assign(w.convs[0], { head: 4 });
  await mount();
  expect(chip("c1") ?? "").not.toContain("Scout");
  expect(root.querySelector(".brief-with")).toBeNull();
  await open("c1");
  expect(note()).toBeNull();
  await click(root.querySelector(".brief-given"));
  expect(note()?.textContent).toContain("Yes.");
});

it("says a task put in a message in words, with its card under it", async () => {
  const link = (id: string) => `mini://open?app=dev.mini.teamboard&item=task%3A${id}`;
  w.tasks.set("t9", { id: "t9", title: "Hang the lights", workspaceId: "ws1", projectId: null, column: "doing", standing: { scope: { workspace: { id: "ws1", name: "Studio" }, project: null }, columnName: "Doing now", done: false } });
  w.hist.c2 = [{ id: "c2-m1", conversation: "c2", seq: 1, from: BEA, body: link("t9"), mentions: [], hops: 0, at: Date.now() }, { id: "c2-m2", conversation: "c2", seq: 2, from: BEA, body: `And this one.\n${link("gone")}`, mentions: [], hops: 0, at: Date.now() }];
  Object.assign(w.convs[1], { head: 2 });
  (await import("./portal")).setAccount("acct");
  await mount();
  expect(root.querySelector('[data-conversation="c2"]')?.textContent).toContain("And this one.");
  await open("c2");
  const log = root.querySelector(".msg-log");
  expect(log?.textContent).toContain("Shared a task");
  expect(root.textContent).not.toContain("mini://");
  // the link's own "?" asks nothing
  expect(log?.querySelector(".brief-ask")).toBeNull();
  expect([...root.querySelectorAll(".msg-card")].map((c) => c.textContent)).toEqual([expect.stringMatching(/Hang the lights.*Doing now.*Studio/), expect.stringContaining("You can’t open this task")]);
});
