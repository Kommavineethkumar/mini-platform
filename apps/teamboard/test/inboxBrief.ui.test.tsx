// @vitest-environment happy-dom
// Conversations as briefs (Labs; @mini/briefs) over a fake `mini.messages`: off leaves no trace, whose turn, what waits first,
// the facts above a mail, one line answered beside itself, the days, and switching off with a mail open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const fake = vi.hoisted(() => ({
  identity: { account: "acct", org: "org1", personal: false, self: { id: "usr_me", name: "Vinny Kumar" } } as { account: string; org: string | null; personal: boolean; self: { id: string; name: string } },
  meError: null as unknown,
  convs: [] as { id: string; [k: string]: unknown }[],
  hist: {} as Record<string, { seq: number; [k: string]: unknown }[]>,
  subs: new Map<string, Set<(m: unknown) => void>>(),
  sent: [] as { conversation: string; body: string; replyTo?: string }[],
  created: [] as { kind: string; title?: string; members: string[]; [k: string]: unknown }[],
  read: [] as { conversation: string; seq: number }[],
  host: new Map<string, Set<(e: unknown) => void>>(),
  bots: [] as unknown[],
  offline: false,
  portal: {} as Record<string, unknown>,
  kv: new Map<string, unknown>(),
  refuse: false,
}));

const sdk = vi.hoisted(() => {
  const emitMsg = (cid: string, m: unknown) => { for (const f of fake.subs.get(cid) ?? []) f(m); };
  const handle = (id: string) => ({
    id,
    history: async (since?: number, limit = 50) => {
      const all = (fake.hist[id] ?? []).slice().sort((a, b) => a.seq - b.seq);
      return since === undefined ? all.slice(-limit) : all.filter((m) => m.seq > since).slice(0, limit);
    },
    send: async (m: { body: string; replyTo?: string }) => {
      // the SDK answers a send it could not deliver with a pending message and queues it
      if (fake.refuse) throw new Error("refused");
      if (fake.offline) return { pending: true, clientId: "cid1", conversation: id, body: m.body, at: 9_000 };
      fake.sent.push({ conversation: id, ...m });
      const stored = { id: `m${(fake.hist[id]?.length ?? 0) + 1}`, conversation: id, seq: (fake.hist[id]?.length ?? 0) + 1, from: `user:${fake.identity.self.id}`, body: m.body, replyTo: m.replyTo, mentions: [], hops: 0, at: Date.now() };
      const list = fake.hist[id] ?? [];
      fake.hist[id] = list;
      list.push(stored);
      return stored;
    },
    subscribe: (type: string, cb: (m: unknown) => void) => {
      if (type !== "message") return () => {};
      const set = fake.subs.get(id) ?? new Set();
      fake.subs.set(id, set.add(cb));
      return () => set.delete(cb);
    },
    markRead: async (o: { seq?: number }) => { fake.read.push({ conversation: id, seq: o.seq ?? 0 }); },
    members: async () => fake.convs.find((c) => c.id === id),
    close: () => {},
  });
  const messages = {
    me: async () => { if (fake.meError) throw fake.meError; return fake.identity; },
    conversations: async () => fake.convs.map((c) => ({ ...c })),
    get: async (id: string) => ({ ...fake.convs.find((c) => c.id === id) }),
    create: async (o: { kind: string; title?: string; members: string[] }) => {
      fake.created.push(o);
      const c = { id: `new${fake.created.length}`, org: "org1", kind: o.kind, title: o.title, scope: { kind: "org", id: "org1" }, members: [`user:${fake.identity.self.id}`, ...o.members], createdBy: fake.identity.self.id, createdAt: 1, head: 0, lastAt: 1, mine: [{ address: `user:${fake.identity.self.id}`, readSeq: 0, unread: 0 }], unread: 0 };
      fake.convs.push(c);
      return c;
    },
    open: handle,
    mail: { inbox: async () => [], send: vi.fn() },
    pending: async () => [],
    flush: vi.fn(async () => {}),
  };
  const mini = {
    settings: {} as Record<string, unknown>,
    kv: {
      get: async (k: string) => fake.kv.get(k), set: async (k: string, v: unknown) => { fake.kv.set(k, v); }, delete: async (k: string) => { fake.kv.delete(k); },
      list: async (p = "") => [...fake.kv.keys()].filter((k) => k.startsWith(p)),
    },
    intents: { send: vi.fn(async (_r: unknown) => ({ ok: true, status: "ok", handler: "h" })) },
    context: { workspace: "acct/ws1", account: "acct", org: "org1" },
    view: { id: "inbox", params: undefined as unknown, slot: "full-page" },
    ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
    call: vi.fn(async (action: string): Promise<unknown> => (action === "agent.bots.list.v1" ? { bots: fake.bots } : {})),
    on: (type: string, cb: (e: unknown) => void) => { const s = fake.host.get(type) ?? new Set(); fake.host.set(type, s.add(cb)); return () => s.delete(cb); },
    messages,
    portal: {
      request: vi.fn(async (_acct: string, _method: string, path: string) => {
        const hit = Object.entries(fake.portal).find(([k]) => `/${path}`.startsWith(k));
        if (!hit) throw Object.assign(new Error("not found"), { code: "not_found", status: 404 });
        return hit[1];
      }),
    },
  };
  return { mini, emitMsg };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

import { Inbox } from "../src/Inbox";
import { boardAdd } from "../src/inboxBots";
import type { Ctx } from "../src/core";

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
const click = async (el: Element | undefined | null) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected something here"); return v; };
const rows = () => [...document.querySelectorAll<HTMLElement>(".tb-in-row")];
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.value = value; el.setSelectionRange?.(value.length, value.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const emitHost = async (type: string, e: unknown) => { await act(async () => { for (const f of fake.host.get(type) ?? []) f(e); }); };

const TEAM: Ctx = { account: "acct", org: "org1", workspace: "acct/ws1" };
const ME = "user:usr_me", PRIYA = "user:usr_priya", AVA = "user:usr_ava";

const msg = (cid: string, seq: number, from: string, body: string, at = 1_000 + seq) => ({ id: `${cid}-m${seq}`, conversation: cid, seq, from, body, mentions: [], hops: 0, at });
const conv = (o: { id: string; [k: string]: unknown }) => ({ org: "org1", scope: { kind: "org", id: "org1" }, members: [ME, PRIYA], createdBy: "usr_priya", createdAt: 1, head: 0, lastAt: 1, mine: [{ address: ME, readSeq: 0, unread: 0 }], unread: 0, ...o });

const ASK = "Hi Vinny,\n\nCan we move the tasting to 28 December? Who gives the welcome? The ferry has to be booked by 1 January.";
function seed() {
  const now = Date.now(), day = 864e5;
  fake.identity = { account: "acct", org: "org1", personal: false, self: { id: "usr_me", name: "Vinny Kumar" } };
  fake.convs = [
    conv({ id: "c1", kind: "mail", title: "Opening night", members: [ME, PRIYA, AVA], head: 3, lastAt: now, mine: [{ address: ME, readSeq: 3, unread: 0 }] }),
    conv({ id: "c2", kind: "dm", head: 1, lastAt: now - day }),
    conv({ id: "c3", kind: "dm", members: [ME, AVA], head: 2, lastAt: now - 2 * day }),
    conv({ id: "c4", kind: "channel", title: "design", members: [ME, PRIYA, AVA], head: 2, lastAt: now - 3 * day }),
  ];
  fake.hist = {
    c1: [msg("c1", 1, ME, "Hi both, here is the plan.", now - 5 * day), msg("c1", 2, AVA, "We agreed on the blue poster.", now - 4 * day), msg("c1", 3, PRIYA, ASK, now)],
    c2: [msg("c2", 1, ME, "Could you lend me the cable?", now - day)],
    c3: [msg("c3", 1, ME, "It is paid", now - 2 * day), msg("c3", 2, AVA, "Thanks, all good", now - 2 * day)],
    c4: [msg("c4", 1, PRIYA, `@{${ME}} is that all right?`, now - 3 * day), msg("c4", 2, AVA, "I like it", now - 3 * day)],
  };
  const person = (id: string, name: string) => ({ id, name, email: `${id}@acme.test`, role: "member" });
  fake.portal = {
    "/workspaces/ws1/board": { board: { id: "b", workspace: { id: "ws1", name: "Eng" }, project: null, columns: [], fields: [], cardFields: [], template: null, onboarded: true }, tasks: [], can: { write: true, delete: true, columns: false },
      people: [person("usr_me", "Vinny Kumar"), person("usr_priya", "Priya Raman"), person("usr_ava", "Ava Lund")] },
    "/orgs/org1/bots/members": { bots: [] },
    "/orgs/org1/federation": { portal: { enabled: false }, policy: { enabled: false, allow: [] } },
  };
}

beforeEach(() => {
  fake.meError = null; fake.convs = []; fake.hist = {}; fake.subs.clear(); fake.sent = []; fake.created = []; fake.read = []; fake.host.clear(); fake.bots = []; fake.portal = {}; fake.offline = false; fake.refuse = false; fake.kv.clear(); sdk.mini.ui.toast.mockClear();
  sdk.mini.call.mockClear(); sdk.mini.portal.request.mockClear();
});
afterEach(() => { render(null, host); });

const mount = async (ctx: Ctx) => { await act(async () => { render(h(Inbox, { ctx }), host); }); await flush(); };

const lab = async (on: boolean) => { sdk.mini.settings = { labsInboxBrief: on }; await emitHost("settings", sdk.mini.settings); await flush(); };
const open = async (id: string) => { await click(host.querySelector(`[data-conversation="${id}"]`)); await wait(30); };
const chip = (id: string) => host.querySelector(`[data-conversation="${id}"] .brief-turn`)?.textContent?.trim();
/** Closing the window: what was still held goes at once. */
const leave = async () => { await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await flush(); };
const press = async (k: string, el: Element = document.body) => { await key(el, k); await flush(); };
const ids = () => rows().map((r) => r.dataset.conversation);
const undo = () => host.querySelector(".brief-undo button");
const menu = async (label: string) => { await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.includes(label))); };
const say = async (cid: string, from: string, body: string) => {
  const list = need(fake.hist[cid]), m = msg(cid, list.length + 1, from, body, Date.now());
  list.push(m);
  await emitHost("portal.message.created", { orgId: "org1", data: { conversation: cid, seq: m.seq, message: m } });
  await flush();
};
const tabs = () => [...host.querySelectorAll('.brief-tabs [role="tab"]')].map((t) => t.textContent);

describe("conversations as briefs (Labs)", () => {
  beforeEach(async () => { seed(); sdk.mini.settings = { labsInboxBrief: true }; });

  it("leaves no trace while it is off", async () => {
    sdk.mini.settings = {};
    await mount(TEAM);
    await open("c1");
    expect(host.querySelector('[class*="brief-"], [data-brief]')).toBeNull();
    expect(host.querySelectorAll(".tb-in-item")).toHaveLength(3);
  });

  it("says whose turn each conversation is on, and counts them in the tabs", async () => {
    await mount(TEAM);
    expect(["c1", "c2", "c3", "c4"].map(chip)).toEqual(["Your reply", "Waiting for Priya", "Settled", "Your reply"]);
    expect(tabs()).toEqual(["All 4", "Your reply 2", "Waiting 1"]);
    await click([...host.querySelectorAll('.brief-tabs [role="tab"]')][1]);
    expect(rows().map((r) => r.dataset.conversation)).toEqual(["c1", "c4"]);
  });

  it("puts the questions first, and opens the one pressed", async () => {
    await mount(TEAM);
    const asks = [...host.querySelectorAll<HTMLElement>(".brief-first li button")];
    expect(host.querySelector(".brief-first h2")?.textContent).toBe("2 conversations wait for your reply");
    expect(asks[0]?.textContent).toContain("Can we move the tasting to 28 December?");
    expect(asks[0]?.textContent).toContain("1 more question");
    await click(asks[0]);
    await wait(30);
    expect(host.querySelector(".brief-letters")).not.toBeNull();
  });

  it("sums a mail up above it, and folds the read letters before the last two", async () => {
    await mount(TEAM);
    await open("c1");
    const facts = [...host.querySelectorAll<HTMLElement>(".brief-fact")].map((f) => f.textContent);
    expect(facts[0]).toContain("Your reply");
    expect(facts).toContain("Open questions2");
    expect(facts).toContain("Agreed1");
    expect(host.querySelectorAll(".brief-fold")).toHaveLength(1);
    await click(host.querySelector(".brief-fold button"));
    expect(host.querySelectorAll(".brief-fold")).toHaveLength(0);
    const open2 = need([...host.querySelectorAll<HTMLButtonElement>("button.brief-fact")].find((f) => f.textContent?.startsWith("Open")));
    await click(open2);
    expect(open2.getAttribute("aria-expanded")).toBe("true");
    expect([...host.querySelectorAll(".brief-points:not([hidden]) .brief-point")].map((x) => x.textContent)).toEqual(["Can we move the tasting to 28 December?", "Who gives the welcome?"]);
  });

  it("answers one line: the words go with the line they answer, and only when the person sends them", async () => {
    await mount(TEAM);
    await open("c1");
    await click(host.querySelector(".brief-ask"));
    const box = need(host.querySelector<HTMLTextAreaElement>(".brief-box textarea"));
    expect(document.activeElement).toBe(box);
    await type(box, "Yes, the 28th works");
    expect(fake.sent).toEqual([]);
    await key(box, "Enter");
    await wait(40);
    // It stands beside its line at once, and can still be taken back.
    expect(host.querySelector(".brief-note")?.textContent).toContain("Yes, the 28th works");
    expect(host.querySelector(".brief-held")?.textContent).toContain("Undo");
    expect(fake.sent).toEqual([]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer: Who gives the welcome?");
    await leave();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ conversation: "c1", replyTo: "c1-m3", body: "> Can we move the tasting to 28 December?\n\nYes, the 28th works" });
    expect(host.querySelector(".brief-note")?.textContent).toContain("Yes, the 28th works");
    // The mail still waits for the other question.
    expect(chip("c1")).toBe("Your reply");
  });

  it("keeps a half-written answer when the box is closed", async () => {
    await mount(TEAM);
    await open("c1");
    await click(host.querySelector(".brief-ask"));
    await type(need(host.querySelector<HTMLTextAreaElement>(".brief-box textarea")), "Let me che");
    await key(need(host.querySelector(".brief-box textarea")), "Escape");
    await wait(30);
    expect(host.querySelector(".brief-box")).toBeNull();
    await click(host.querySelector(".brief-ask"));
    expect(host.querySelector<HTMLTextAreaElement>(".brief-box textarea")?.value).toBe("Let me che");
    expect(fake.sent).toEqual([]);
  });

  it("shows the days said and the days ahead, and today's is the one marked", async () => {
    await mount(TEAM);
    await open("c1");
    const stops = [...host.querySelectorAll<HTMLElement>(".brief-days li")];
    expect(stops.filter((s) => s.dataset.kind === "said").length).toBeGreaterThanOrEqual(2);
    expect(host.querySelectorAll('.brief-days [aria-current="true"]')).toHaveLength(1);
  });

  it("goes back to the plain Inbox when switched off with a mail open, keeping the draft", async () => {
    await mount(TEAM);
    await open("c1");
    await type(need(host.querySelector<HTMLTextAreaElement>(".tb-in-input textarea")), "Almost");
    await lab(false);
    expect(host.querySelector('[class*="brief-"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>(".tb-in-input textarea")?.value).toBe("Almost");
    await lab(true);
    expect(host.querySelector(".brief-letters")).not.toBeNull();
  });
});

describe("undo for a message just sent (Labs)", () => {
  beforeEach(() => { seed(); sdk.mini.settings = { labsInboxBrief: true }; });
  const box = () => need(host.querySelector<HTMLTextAreaElement>(".tb-in-input textarea"));
  const write = async (text: string) => { await type(box(), text); await key(box(), "Enter"); await flush(); };

  it("holds it for a moment, and Undo puts the words back where they were written", async () => {
    await mount(TEAM);
    await open("c2");
    await write("On my way");
    expect(host.querySelector(".brief-items")?.textContent).toContain("On my way");
    expect(box().value).toBe("");
    await click(host.querySelector(".brief-held button"));
    expect(box().value).toBe("On my way");
    expect(host.querySelector(".brief-items")?.textContent).not.toContain("On my way");
    await leave();
    expect(fake.sent).toEqual([]);
  });
  it("sends it once, by itself, when nobody takes it back", async () => {
    await mount(TEAM);
    await open("c2");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await type(box(), "On my way");
      await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await vi.advanceTimersByTimeAsync(4_000); });
      expect(fake.sent).toEqual([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
      expect(fake.sent.map((m) => m.body)).toEqual(["On my way"]);
      expect(host.querySelector(".brief-held")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(fake.sent).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it("goes at once when another is sent, in order, and when the conversation is left", async () => {
    await mount(TEAM);
    await open("c2");
    await write("One");
    await write("Two");
    expect(fake.sent.map((m) => m.body)).toEqual(["One"]);
    await open("c3");
    expect(fake.sent.map((m) => [m.conversation, m.body])).toEqual([["c2", "One"], ["c2", "Two"]]);
  });
  it("keeps the words when it could not be sent, also after leaving", async () => {
    await mount(TEAM);
    await open("c2");
    await write("Lost?");
    fake.refuse = true;
    await open("c3");
    expect(sdk.mini.ui.toast).toHaveBeenCalled();
    fake.refuse = false;
    await open("c2");
    expect(box().value).toBe("Lost?");
  });
  it("sends right away while the lab is off", async () => {
    sdk.mini.settings = {};
    await mount(TEAM);
    await open("c2");
    await write("Now");
    expect(fake.sent.map((m) => m.body)).toEqual(["Now"]);
  });
});

describe("putting a conversation aside (Labs)", () => {
  beforeEach(() => { seed(); sdk.mini.settings = { labsInboxBrief: true }; });
  const done = () => click(host.querySelector('.tb-in-thread button[aria-label="Done"]'));

  it("takes a done one out of the list, kept on this device, and Undo brings it back", async () => {
    await mount(TEAM);
    await open("c1");
    await done();
    expect(ids()).toEqual(["c2", "c3", "c4"]);
    expect(host.querySelector(".brief-first h2")?.textContent).toBe("One conversation waits for your reply");
    expect([...fake.kv.keys()]).toEqual([`inbox-aside:acct/org1/${ME}/c1`]);
    await click(undo());
    expect(ids()).toEqual(["c1", "c2", "c3", "c4"]);
    expect(fake.kv.size).toBe(0);
  });
  it("is still aside when the Inbox opens again, and comes back when someone writes, not when the reader does", async () => {
    fake.kv.set(`inbox-aside:acct/org1/${ME}/c1`, { how: "done", seq: 3, at: 1 });
    await mount(TEAM);
    expect(ids()).toEqual(["c2", "c3", "c4"]);
    await say("c1", ME, "One more thing");
    expect(ids()).toEqual(["c2", "c3", "c4"]);
    await say("c1", AVA, "Good point");
    expect(ids()).toEqual(["c1", "c2", "c3", "c4"]);
  });
  it("offers the day the mail names first, then says when it comes back", async () => {
    vi.setSystemTime(new Date(2026, 11, 24, 10));
    try {
      seed();
      await mount(TEAM);
      await open("c1");
      await click(host.querySelector(".brief-later button"));
      const items = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent ?? "");
      expect(items[0]).toContain("Dec 28");
      expect(items[0]).toContain("Can we move the tasting");
      await menu("Dec 28");
      expect(ids()).toEqual(["c2", "c3", "c4"]);
      expect(undo()?.parentElement?.textContent).toContain("Dec 28: Opening night");
      await click(host.querySelector('button[aria-label="Filter"]'));
      await menu("Comes back later");
      expect(ids()).toEqual(["c1"]);
      expect(chip("c1")).toContain("Dec 28");
    } finally { vi.useRealTimers(); }
  });
  it("comes back on its day, on top", async () => {
    fake.kv.set(`inbox-aside:acct/org1/${ME}/c4`, { how: "later", seq: 2, at: 1, until: Date.now() + 1_000 });
    await mount(TEAM);
    expect(ids()).toEqual(["c1", "c2", "c3"]);
    await wait(1_200);
    expect(ids()).toEqual(["c4", "c1", "c2", "c3"]);
    expect(chip("c4")).toBe("Back now");
  });
  it("a search still finds it", async () => {
    fake.kv.set(`inbox-aside:acct/org1/${ME}/c1`, { how: "done", seq: 3, at: 1 });
    await mount(TEAM);
    await type(need(host.querySelector<HTMLInputElement>('input[type="search"]')), "opening");
    await flush();
    expect(ids()).toEqual(["c1"]);
    expect(chip("c1")).toBe("Done");
  });
  it("says so when nothing waits, and what comes back", async () => {
    fake.kv.set(`inbox-aside:acct/org1/${ME}/c1`, { how: "later", seq: 3, at: 1 });
    fake.kv.set(`inbox-aside:acct/org1/${ME}/c4`, { how: "done", seq: 2, at: 1 });
    await mount(TEAM);
    const place = host.querySelector(".tb-in-thread-empty");
    expect(place?.querySelector("h2")?.textContent).toBe("Nothing waits for your reply");
    expect(place?.textContent).toContain("Opening nightWhen they write back");
    await click(place?.querySelector(".brief-link"));
    expect(ids()).toEqual(["c2"]);
  });
  it("works from the keyboard: J, E and Z, but never while typing", async () => {
    await mount(TEAM);
    await press("j");
    expect(document.activeElement?.getAttribute("data-conversation")).toBe("c1");
    await press("e", need(document.activeElement));
    expect(ids()).toEqual(["c2", "c3", "c4"]);
    expect(document.activeElement?.getAttribute("data-conversation")).toBe("c2");
    await press("z", need(document.activeElement));
    expect(ids()).toEqual(["c1", "c2", "c3", "c4"]);
    await open("c1");
    await press("r");
    const box = need(host.querySelector<HTMLTextAreaElement>(".tb-in-input textarea"));
    expect(document.activeElement).toBe(box);
    await press("e", box);
    expect(ids()).toContain("c1");
  });
  it("opens at the question that was pressed", async () => {
    await mount(TEAM);
    await click(host.querySelector(".brief-first li button"));
    await wait(60);
    expect(host.querySelector('[data-line="c1-m3:11"]')?.hasAttribute("data-lit")).toBe(true);
  });
});

describe("a line kept as a task (Labs)", () => {
  // Mini leaves the sending app out of a hand-off, and only Board takes tasks: from here a hand-off reaches nobody.
  const handOff = sdk.mini.intents.send.getMockImplementation();
  // The message names 1 January, which is a day to come only in December.
  beforeEach(async () => { vi.setSystemTime(new Date(2026, 11, 20, 10)); seed(); sdk.mini.portal.request.mockClear(); sdk.mini.intents.send.mockClear(); sdk.mini.intents.send.mockImplementation(async () => ({ ok: false, status: "none", handler: null }) as never); await lab(true); });
  afterEach(async () => { vi.useRealTimers(); if (handOff) sdk.mini.intents.send.mockImplementation(handOff); await lab(false); });
  const posts = () => sdk.mini.portal.request.mock.calls.filter((c) => c[1] === "POST") as unknown[][];
  const form = () => document.querySelector<HTMLFormElement>(".brief-keep");
  const openForm = async () => {
    await mount(TEAM);
    await open("c1");
    const booked = [...host.querySelectorAll<HTMLElement>(".brief-stop")].find((x) => x.getAttribute("aria-label")?.includes("ferry"));
    await click(booked);
    await wait(60);
    await click([...host.querySelectorAll('[data-id="c1-m3"] button')].find((x) => x.textContent === "Add to…"));
  };

  it("takes the line just gone to, and puts only its words and its day on the open workspace's board", async () => {
    fake.portal = { ...fake.portal, "/workspaces/ws1/tasks": { task: { id: "t1" } } };
    await openForm();
    expect(form()?.querySelector("textarea")?.value).toBe("The ferry has to be booked by 1 January.");
    expect(posts()).toEqual([]);
    await click(form()?.querySelector('button[type="submit"]'));
    expect(posts().map((c) => [c[2], c[3]])).toEqual([["workspaces/ws1/tasks", { clientId: expect.any(String), title: "The ferry has to be booked by 1 January.", due: expect.stringMatching(/-01-01$/) }]]);
    expect(sdk.mini.intents.send).not.toHaveBeenCalled();
    expect(form()).toBeNull();
    expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Task added.");
    expect(host.querySelectorAll(".brief-kept")).toHaveLength(1);
  });
  it("goes on this device's own board in a workspace with no organisation", async () => {
    await boardAdd({ workspace: "local:mine" })({ title: "Book the ferry", due: "2027-01-01" });
    expect(posts()).toEqual([]);
    expect(JSON.stringify([...fake.kv.values()])).toContain('"title":"Book the ferry"');
  });
  it("keeps the form and says why when the board does not take it", async () => {
    await openForm();
    await click(form()?.querySelector('button[type="submit"]'));
    expect(posts()).toHaveLength(1);
    expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("not found");
    expect(form()?.querySelector("textarea")?.value).toBe("The ferry has to be booked by 1 January.");
    expect(host.querySelectorAll(".brief-kept")).toHaveLength(0);
  });
});

describe("a line given to a bot (Labs)", () => {
  const SCOUT = "bot:usr_me/scout";
  beforeEach(async () => { seed(); fake.kv.clear(); await lab(true); });
  afterEach(async () => { await lab(false); });

  it("makes the task the board would make, on the open workspace's board, after a moment to take it back", async () => {
    fake.portal = { ...fake.portal, "/orgs/org1/bots/members": { bots: [{ address: SCOUT, name: "Scout", mine: true, acceptsFrom: "owner" }] }, "/workspaces/ws1/tasks": { task: { id: "t9" } },
      "/tasks/t9": { task: { id: "t9", assignee: SCOUT, notes: "", work: { state: "running" } }, comments: [] } };
    fake.kv.set(`inbox-bot:acct/org1/${ME}`, SCOUT);
    await mount(TEAM);
    await open("c1");
    sdk.mini.portal.request.mockClear();
    await click(host.querySelector(".brief-give"));
    expect(host.querySelector(".brief-held")?.textContent).toContain("Giving it to Scout");
    expect(sdk.mini.portal.request.mock.calls.filter((c) => c[1] === "POST")).toEqual([]);
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    await wait(60);
    const made = sdk.mini.portal.request.mock.calls.filter((c) => c[1] === "POST") as unknown[][];
    expect(made).toHaveLength(1);
    expect(made[0]?.[2]).toBe("workspaces/ws1/tasks");
    expect(made[0]?.[3]).toMatchObject({ title: "Draft a reply: Can we move the tasting to 28 December?", assignee: SCOUT });
    expect(made[0]?.[3]).not.toHaveProperty("via");
    expect(made[0]?.[3]).toMatchObject({ notes: expect.stringMatching(/^From message c1\/[\w-]+:\d+$/m) });
    expect(host.querySelector(".brief-given")?.textContent).toBe("Scout is on it");
    expect(host.querySelector(".brief-bot")?.textContent).toContain("Working on it");
    expect(fake.sent).toEqual([]);
  });

  it("puts forward only what a bot could take, not what is the person's to decide", async () => {
    fake.portal = { ...fake.portal, "/orgs/org1/bots/members": { bots: [{ address: SCOUT, name: "Scout", mine: true, acceptsFrom: "owner" }] } };
    fake.kv.set(`inbox-bot:acct/org1/${ME}`, SCOUT);
    await mount(TEAM);
    expect(host.querySelector(".brief-first")?.textContent).toContain("Can we move the tasting to 28 December?");
    expect(host.querySelector(".brief-could-acts")).toBeNull();
    await open("c1");
    expect([...host.querySelectorAll(".brief-give")].every((b) => b.textContent === "Give to Scout")).toBe(true);
  });

  it("shows what was given in Portal's Messages", async () => {
    const notes = `From message c1/${fake.hist.c1?.at(-2)?.id}:0`;
    const task = { id: "t9", title: "Draft a reply: Can we move it?", notes, assignee: SCOUT, createdAt: Date.now(), createdBy: { id: ME.slice(5), name: "Me" }, via: null, work: { state: "waiting_owner", wait: "approval" } };
    fake.portal = { ...fake.portal, "/orgs/org1/bots/members": { bots: [{ address: SCOUT, name: "Scout", mine: true, acceptsFrom: "owner" }] }, "/orgs/org1/tasks": { tasks: [task] }, "/tasks/t9": { task, comments: [] } };
    await mount(TEAM);
    expect(host.querySelector('[data-conversation="c1"] .brief-turn')?.textContent).toBe("Scout needs you");
  });
});

describe("what moves in a brief, as the answer to a press", () => {
  const animate = HTMLElement.prototype.animate;
  let played: HTMLElement[] = [];
  const moved = (selector: string) => played.filter((el) => el.matches(selector)).length;
  beforeEach(async () => {
    seed(); sdk.mini.settings = { labsInboxBrief: true };
    played = [];
    HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this); return { cancel() {}, finish() {}, onfinish: null, oncancel: null } as unknown as Animation; };
  });
  afterEach(async () => { HTMLElement.prototype.animate = animate; await leave(); });

  it("settles a message just sent, and leaves one that comes by itself still", async () => {
    await mount(TEAM);
    await open("c3");
    const box = need(host.querySelector<HTMLTextAreaElement>(".tb-in-input textarea"));
    await type(box, "Good"); await key(box, "Enter"); await flush();
    expect(moved(".brief-said")).toBe(1);
    await say("c3", AVA, "See you there");
    expect(host.textContent).toContain("See you there");
    expect(moved(".brief-said")).toBe(1);
  });

  it("settles the questions that take the place of a conversation just done, and not when the Inbox opens", async () => {
    await mount(TEAM);
    expect(moved(".brief-firsts")).toBe(0);
    await open("c1");
    await click(host.querySelector('.tb-in-thread button[aria-label="Done"]'));
    expect(moved(".brief-firsts")).toBe(1);
  });
});
