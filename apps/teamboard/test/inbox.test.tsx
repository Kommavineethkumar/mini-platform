// @vitest-environment happy-dom
// The Inbox (src/Inbox.tsx) over a fake `mini.messages`: the list and its kind filter, a personal workspace (the person and their
// own bots, no account in the context), a team workspace's thread with paged history and a live message, and a missing grant.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const fake = vi.hoisted(() => ({
  identity: { account: "acct", org: "org1", personal: false, self: { id: "usr_me", name: "Vinny Kumar" } } as { account: string; org: string | null; personal: boolean; self: { id: string; name: string } },
  meError: null as unknown,
  convs: [] as { id: string; [k: string]: unknown }[],
  hist: {} as Record<string, { seq: number; [k: string]: unknown }[]>,
  subs: new Map<string, Set<(m: unknown) => void>>(),
  sent: [] as { conversation: string; body: string }[],
  created: [] as { kind: string; title?: string; members: string[]; [k: string]: unknown }[],
  read: [] as { conversation: string; seq: number }[],
  host: new Map<string, Set<(e: unknown) => void>>(),
  bots: [] as unknown[],
  offline: false,
  portal: {} as Record<string, unknown>,
}));

const sdk = vi.hoisted(() => {
  const emitMsg = (cid: string, m: unknown) => { for (const f of fake.subs.get(cid) ?? []) f(m); };
  const handle = (id: string) => ({
    id,
    history: async (since?: number, limit = 50) => {
      const all = (fake.hist[id] ?? []).slice().sort((a, b) => a.seq - b.seq);
      return since === undefined ? all.slice(-limit) : all.filter((m) => m.seq > since).slice(0, limit);
    },
    send: async (m: { body: string }) => {
      // the SDK answers a send it could not deliver with a pending message and queues it
      if (fake.offline) return { pending: true, clientId: "cid1", conversation: id, body: m.body, at: 9_000 };
      fake.sent.push({ conversation: id, body: m.body });
      const stored = { id: `m${(fake.hist[id]?.length ?? 0) + 1}`, conversation: id, seq: (fake.hist[id]?.length ?? 0) + 1, from: `user:${fake.identity.self.id}`, body: m.body, mentions: [], hops: 0, at: Date.now() };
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
import type { Ctx } from "../src/core";

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
const click = async (el: Element | undefined | null) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const tab = (text: string) => [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent?.trim() === text);
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected something here"); return v; };
const rows = () => [...document.querySelectorAll<HTMLElement>(".tb-in-row")];
const rowTitles = () => rows().map((r) => r.querySelector(".tb-in-title")?.textContent);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.value = value; el.setSelectionRange?.(value.length, value.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const focus = async (el: HTMLElement) => { await act(async () => { el.focus(); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const emitHost = async (type: string, e: unknown) => { await act(async () => { for (const f of fake.host.get(type) ?? []) f(e); }); };

const TEAM: Ctx = { account: "acct", org: "org1", workspace: "acct/ws1" };
const PERSONAL: Ctx = { workspace: "local:ws_1" };
const ME = "user:usr_me", PRIYA = "user:usr_priya";

const msg = (cid: string, seq: number, from: string, body: string, at = 1_000 + seq) => ({ id: `${cid}-m${seq}`, conversation: cid, seq, from, body, mentions: [], hops: 0, at });
const conv = (o: { id: string; [k: string]: unknown }) => ({ org: "org1", scope: { kind: "org", id: "org1" }, members: [ME, PRIYA], createdBy: "usr_priya", createdAt: 1, head: 0, lastAt: 1, mine: [{ address: ME, readSeq: 0, unread: 0 }], unread: 0, ...o });

function seedTeam() {
  fake.identity = { account: "acct", org: "org1", personal: false, self: { id: "usr_me", name: "Vinny Kumar" } };
  fake.convs = [
    conv({ id: "c1", kind: "channel", title: "design", head: 3, lastAt: 3_000, mine: [{ address: ME, readSeq: 1, unread: 2 }] }),
    conv({ id: "c2", kind: "dm", members: [ME, PRIYA], head: 1, lastAt: 2_000 }),
    conv({ id: "c3", kind: "mail", title: "Launch", head: 1, lastAt: 1_000, last: { id: "c3-m1", seq: 1, from: PRIYA, at: 1_000, preview: "Dates attached", subject: "Launch" } }),
  ];
  fake.hist = {
    c1: [msg("c1", 1, PRIYA, "Hello team"), msg("c1", 2, PRIYA, "Mockups are up"), msg("c1", 3, PRIYA, "Thoughts?")],
    c2: [msg("c2", 1, PRIYA, "Ping")],
    c3: [msg("c3", 1, PRIYA, "Dates attached")],
  };
  fake.portal = {
    "/workspaces/ws1/board": { board: { id: "b", workspace: { id: "ws1", name: "Eng" }, project: null, columns: [], fields: [], cardFields: [], template: null, onboarded: true }, tasks: [], can: { write: true, delete: true, columns: false },
      people: [{ id: "usr_me", name: "Vinny Kumar", email: "v@acme.test", role: "member" }, { id: "usr_priya", name: "Priya Raman", email: "p@acme.test", role: "admin" }] },
    "/orgs/org1/bots/members": { bots: [{ address: "bot:usr_priya/scout", name: "Scout", acceptsFrom: "org", mine: false, owner: { id: "usr_priya", name: "Priya Raman" } }] },
    "/orgs/org1/federation": { portal: { enabled: false }, policy: { enabled: false, allow: [] } },
  };
}

beforeEach(() => {
  fake.meError = null; fake.convs = []; fake.hist = {}; fake.subs.clear(); fake.sent = []; fake.created = []; fake.read = []; fake.host.clear(); fake.bots = []; fake.portal = {}; fake.offline = false;
  sdk.mini.call.mockClear(); sdk.mini.portal.request.mockClear();
});
afterEach(() => { render(null, host); });

const mount = async (ctx: Ctx) => { await act(async () => { render(h(Inbox, { ctx }), host); }); await flush(); };

describe("the unread Inbox", () => {
  const toggle = () => need(host.querySelector<HTMLButtonElement>('.tb-in-search-row button[aria-pressed]'));
  const ids = () => rows().map(row => row.dataset.conversation);
  const search = () => need(host.querySelector<HTMLInputElement>('input[type="search"]'));

  it("narrows the current person's unread rows without changing kind, search or request count", async () => {
    seedTeam();
    const firstMail = need(fake.convs[2]);
    firstMail.mine = [{ address: ME, readSeq: 0, unread: 1 }];
    fake.convs[1] = { ...fake.convs[1], unread: 8,
      mine: [{ address: ME, readSeq: 1, unread: 0 }, { address: "bot:usr_me/scout", readSeq: 0, unread: 8 }] };
    const list = vi.spyOn(sdk.mini.messages, "conversations");
    const mail = vi.spyOn(sdk.mini.messages.mail, "inbox");
    try {
      await mount(TEAM);
      expect(ids()).toEqual(["c1", "c2", "c3"]);
      const unread = toggle();
      expect(unread.textContent).toBe("Unread");
      expect(unread.getAttribute("aria-pressed")).toBe("false");
      await click(unread);
      expect(unread.getAttribute("aria-pressed")).toBe("true");
      expect(ids()).toEqual(["c1", "c3"]);
      await click(tab("Direct"));
      expect(ids()).toEqual([]);
      expect(host.textContent).toContain("No unread items in the loaded conversations matching these filters.");
      await click(tab("Mail"));
      await type(search(), "launch");
      expect(ids()).toEqual(["c3"]);
      await click(unread);
      expect(unread.getAttribute("aria-pressed")).toBe("false");
      expect(search().value).toBe("launch");
      expect(ids()).toEqual(["c3"]);
      expect(list).toHaveBeenCalledTimes(1);
      expect(mail).toHaveBeenCalledTimes(1);
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
    } finally { list.mockRestore(); mail.mockRestore(); }
  });

  it("keeps the open thread and draft when its read receipt changes the filtered list", async () => {
    seedTeam();
    const open = sdk.mini.messages.open;
    let acknowledge = () => {};
    const held = new Promise<void>(resolve => { acknowledge = resolve; });
    const observe = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
      const h = open(id);
      return { ...h, async markRead(o) { await held; await h.markRead(o); } };
    });
    try {
      await mount(TEAM);
      await click(toggle());
      expect(ids()).toEqual(["c1"]);
      await click(need(rows()[0]));
      const draft = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
      await type(draft, "This reply is still just my draft");
      expect(ids()).toEqual(["c1"]);
      await act(async () => { acknowledge(); await held; });
      await vi.waitFor(() => expect(ids()).toEqual([]));
      expect(host.textContent).toContain("No unread in the loaded conversations.");
      expect(need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'))).toBe(draft);
      expect(draft.value).toBe("This reply is still just my draft");
      expect(fake.read).toEqual([{ conversation:"c1",seq:3 }]);
      const message = msg("c2", 2, PRIYA, "An authorized newer note", 9000);
      await emitHost("portal.message.created", { account:"acct", orgId:"org1", data:{ conversation:"c2", seq:2, message } });
      expect(ids()).toEqual(["c2"]);
      expect(draft.value).toBe("This reply is still just my draft");
      expect(fake.sent).toEqual([]);
    } finally { acknowledge(); observe.mockRestore(); }
  });

  it.each(["removed keyboard row", "newer row", "pointer row"] as const)(
    "preserves focus when an exact Mail read confirmation changes Unread: %s", async ownership => {
      seedTeam();
      const mail = need(fake.convs[2]);
      mail.mine = [{ address: ME, readSeq: 0, unread: 1 }];
      const second = { ...mail, id: "same-subject", lastAt: 999 };
      fake.convs = [mail, second];
      const open = sdk.mini.messages.open;
      let acknowledge = () => {};
      const held = new Promise<void>(resolve => { acknowledge = resolve; });
      const mark = vi.fn(async () => { await held; });
      const observer = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
        const handle = open(id);
        return { ...handle, async markRead(o) { await mark(); await handle.markRead(o); } };
      });
      const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
      try {
        await mount(TEAM);
        await click(toggle());
        expect(ids()).toEqual(["c3", "same-subject"]);
        expect(rowTitles()).toEqual(["Launch", "Launch"]);
        const original = need(rows()[0]);
        // This mounted test injects the browser's modality result; physical tests drive real keyboard and pointer.
        const modality = vi.spyOn(original, "matches").mockImplementation(selector => selector === ":focus-visible" && ownership !== "pointer row");
        try {
          await focus(original);
          await click(original);
          await vi.waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
          const next = need(rows()[1]);
          if (ownership === "newer row") await focus(next);
          await act(async () => { acknowledge(); await held; });
          await vi.waitFor(() => expect(ids()).toEqual(["same-subject"]));
          expect(document.activeElement).toBe(ownership === "removed keyboard row" ? search() : ownership === "newer row" ? next : document.body);
          expect(host.querySelector('[role="log"]')?.textContent).toContain("Dates attached");
          expect(fake.read).toEqual([{ conversation: "c3", seq: 1 }]);
          expect(fake.sent).toEqual([]);
        } finally { modality.mockRestore(); }
      } finally {
        acknowledge(); observer.mockRestore(); hasFocus.mockRestore();
      }
    },
  );

  it("does not present failed or retired unread scope as confirmed empty", async () => {
    seedTeam();
    const readChannel = need(fake.convs[0]);
    readChannel.mine = [{ address: ME, readSeq: 3, unread: 0 }];
    const list = vi.spyOn(sdk.mini.messages, "conversations");
    try {
      await mount(TEAM);
      await click(toggle());
      expect(host.textContent).toContain("No unread in the loaded conversations.");
      list.mockRejectedValueOnce(new Error("Current read status unavailable"));
      await emitHost("visibility", true);
      await vi.waitFor(() => expect(host.textContent).toContain("Current read status unavailable"));
      expect(host.textContent).not.toContain("No unread in the loaded conversations.");
      expect(host.textContent).toContain("The current conversation list can’t be confirmed.");
      fake.convs = [];
      await mount({ ...TEAM, project: "next-empty-project" });
      expect(host.querySelector(".tb-in-search-row button[aria-pressed]")).toBeNull();
      expect(host.textContent).toContain("No conversations yet");
      // one empty state, not a second one asking to pick from a list that has nothing in it
      expect(host.textContent).not.toContain("Pick a conversation");
      expect(host.querySelector<HTMLElement>(".tb-in-tools")?.hidden).toBe(true);
    } finally { list.mockRestore(); }
  });
});

describe("local drafts in the Inbox list", () => {
  const row = (id: string) => need(rows().find(button => button.dataset.conversation === id));
  const onlyIds = () => rows().map(button => button.dataset.conversation);
  const draftFilter = () => btn("Drafts");
  const field = () => need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
  const hasDraft = (id: string) => row(id).getAttribute("aria-label")?.includes("Local draft");

  it("finds unfinished channel text and mail subject without revealing either in rows", async () => {
    seedTeam();
    const query = "Private channel draft that must not leak into the list";
    const subject = "Private mail subject that must not leak";
    const list = vi.spyOn(sdk.mini.messages, "conversations");
    try {
      await mount(TEAM);
      expect(draftFilter()).toBeUndefined();
      await click(row("c1"));
      await type(field(), query);
      await click(row("c3"));
      await type(need(host.querySelector<HTMLInputElement>('input[aria-label="Subject"]')), subject);
      await click(row("c2"));
      expect.soft(hasDraft("c1")).toBe(true);
      expect.soft(hasDraft("c3")).toBe(true);
      expect.soft(hasDraft("c2")).toBe(false);
      expect(row("c1").textContent).not.toContain(query);
      expect(row("c3").textContent).not.toContain(subject);
      expect(row("c1").getAttribute("aria-label")).not.toContain(query);
      expect(row("c3").getAttribute("aria-label")).not.toContain(subject);
      expect(field().value).toBe("");
      const beforeReads = fake.read.length;
      await click(need(draftFilter()));
      expect(draftFilter()?.getAttribute("aria-pressed")).toBe("true");
      expect(onlyIds()).toEqual(["c1","c3"]);
      await click(tab("Mail"));
      expect(onlyIds()).toEqual(["c3"]);
      await click(need(btn("Unread")));
      expect(draftFilter()?.getAttribute("aria-pressed")).toBe("false");
      expect(fake.read).toHaveLength(beforeReads);
      expect(fake.sent).toEqual([]);
      expect(list).toHaveBeenCalledTimes(1);
    } finally { list.mockRestore(); }
  });

  it("returns keyboard focus to search when leaving an empty local Drafts filter", async () => {
    seedTeam();
    fake.convs[2] = { ...need(fake.convs[2]), mine: [{ address: ME, readSeq: 1, unread: 0 }] };
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount(TEAM);
      await click(row("c3"));
      await type(field(), "Unsent reply");
      const drafts = need(draftFilter());
      await click(drafts);
      expect(onlyIds()).toEqual(["c3"]);
      await type(field(), "");
      expect(onlyIds()).toEqual([]);
      drafts.focus();
      await click(drafts);
      expect(onlyIds()).toEqual(["c1", "c2", "c3"]);
      expect(draftFilter()).toBeUndefined();
      expect(document.activeElement).toBe(host.querySelector('input[type="search"]'));
      expect(field().value).toBe("");
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
    } finally { foreground.mockRestore(); }
  });

  it("does not label an in-flight send a draft and restores only the newer edit on settlement", async () => {
    seedTeam();
    const open = sdk.mini.messages.open;
    let finish = () => {};
    const delay = new Promise<void>(resolve => { finish = resolve; });
    const posts = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
      const h = open(id);
      return { ...h, send: async m => { await delay; return h.send(m); } };
    });
    try {
      await mount(TEAM);
      await click(row("c1"));
      await type(field(), "The exact first reviewed text");
      expect.soft(hasDraft("c1")).toBe(true);
      await click(btn("Send"));
      expect(host.querySelector('.tb-in-compose [role="status"]')?.textContent).toBe("Sending…");
      expect(hasDraft("c1")).toBe(false);
      await type(field(), "A different unsent draft");
      expect(hasDraft("c1")).toBe(false);
      await act(async () => { finish(); await delay; });
      await vi.waitFor(() => expect(hasDraft("c1")).toBe(true));
      expect(field().value).toBe("A different unsent draft");
      expect(host.querySelector('.tb-in-compose [role="status"]')?.textContent).toBe("");
      expect(fake.sent).toEqual([{ conversation:"c1", body:"The exact first reviewed text" }]);
    } finally { finish(); posts.mockRestore(); }
  });

  it("does not offer a local draft when a new Inbox scope reuses the conversation ID", async () => {
    seedTeam();
    await mount(TEAM);
    await click(row("c1"));
    await type(field(), "Not shared with another project");
    expect.soft(hasDraft("c1")).toBe(true);
    await mount({ ...TEAM, project:"acct/other-project" });
    expect(draftFilter()).toBeUndefined();
    expect(hasDraft("c1")).toBe(false);
    await click(row("c1"));
    expect(field().value).toBe("");
    expect(fake.sent).toEqual([]);
  });
});

it("distinguishes removable same-name Mail recipients by their existing exact chip addresses", async () => {
  seedTeam();
  const directory = fake.portal["/workspaces/ws1/board"] as { people: unknown[] };
  directory.people.push(
    { id: "cal-east", name: "Cal", email: "east@fixture.invalid", role: "member" },
    { id: "cal-west", name: "Cal", email: "west@fixture.invalid", role: "member" },
  );
  const mailCalls = sdk.mini.messages.mail.send.mock.calls.length;
  await mount(TEAM);
  await click(btn("New"));
  const dialog = need(host.querySelector('[role="dialog"][aria-label="New conversation"]'));
  await click([...dialog.querySelectorAll('[role="radio"]')].find(t => t.textContent?.trim() === "Mail"));
  const to = need(dialog.querySelector<HTMLInputElement>("#tb-in-new-to"));
  await focus(to);
  await type(to, "Cal");
  expect(dialog.querySelectorAll('[role="option"]')).toHaveLength(2);
  await key(to, "ArrowDown");
  await key(to, "Enter");
  await type(to, "Cal");
  await key(to, "Enter");
  await type(to, "Priya");
  await key(to, "Enter");
  const chips = () => [...dialog.querySelectorAll<HTMLElement>(".tb-in-chip")];
  const actions = () => chips().map(chip => [chip.title, chip.querySelector("button")?.getAttribute("aria-label")]);
  expect(actions()).toEqual([
    ["user:cal-west", "Remove Cal (user:cal-west)"], ["user:cal-east", "Remove Cal (user:cal-east)"], [PRIYA, "Remove Priya Raman"],
  ]);
  const body = need(dialog.querySelector("textarea"));
  await type(body, "Still only an unsent draft.");
  await click(dialog.querySelector('button[aria-label="Remove Cal (user:cal-east)"]'));
  expect(actions()).toEqual([["user:cal-west", "Remove Cal"], [PRIYA, "Remove Priya Raman"]]);
  expect(body.value).toBe("Still only an unsent draft.");
  expect(sdk.mini.messages.mail.send.mock.calls).toHaveLength(mailCalls);
  expect(fake.sent).toEqual([]);
  expect(fake.created).toEqual([]);
});

it.each(["keyboard", "pointer", "unfocused"] as const)(
  "keeps focus in the exact unsent Mail draft when removing a recipient (%s)", async trigger => {
    seedTeam();
    await mount(TEAM);
    await click(btn("New"));
    const dialog = need(host.querySelector('[role="dialog"][aria-label="New conversation"]'));
    await click([...dialog.querySelectorAll('[role="radio"]')].find(tab => tab.textContent?.trim() === "Mail"));
    const to = need(dialog.querySelector<HTMLInputElement>("#tb-in-new-to"));
    const subject = need(dialog.querySelector<HTMLInputElement>('input:not([role="combobox"])'));
    const body = need(dialog.querySelector("textarea"));
    await focus(to);
    await type(to, "Priya");
    await key(to, "Enter");
    await type(subject, "Release draft");
    await type(body, "Keep this unsent text.");
    const remove = need(dialog.querySelector<HTMLButtonElement>('button[aria-label="Remove Priya Raman"]'));
    const readCalls = sdk.mini.portal.request.mock.calls.length;
    const mailCalls = sdk.mini.messages.mail.send.mock.calls.length;
    const docFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await focus(trigger === "unfocused" ? subject : remove);
      if (trigger === "pointer") {
        await act(() => { remove.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
      } else await click(remove);
      expect(remove.isConnected).toBe(false);
      expect(dialog.querySelector(".tb-in-chip")).toBeNull();
      expect(document.activeElement).toBe(trigger === "keyboard" ? to : trigger === "unfocused" ? subject : document.body);
      expect(subject.value).toBe("Release draft");
      expect(body.value).toBe("Keep this unsent text.");
      expect(sdk.mini.portal.request.mock.calls).toHaveLength(readCalls);
      expect(sdk.mini.messages.mail.send.mock.calls).toHaveLength(mailCalls);
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
    } finally {
      docFocus.mockRestore();
    }
  },
);

describe("the list", () => {
  it.each(["search", "Unread", "Drafts"] as const)("clears local Inbox filters from an empty %s view without opening or writing", async attention => {
    seedTeam();
    const list = vi.spyOn(sdk.mini.messages, "conversations");
    const mailbox = vi.spyOn(sdk.mini.messages.mail, "inbox");
    fake.convs[2] = { ...need(fake.convs[2]), mine: [{ address: ME, readSeq: 1, unread: 0 }] };
    try {
      await mount(TEAM);
      const mail = () => need(rows().find(row => row.dataset.conversation === "c3"));
      const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
      let draft: HTMLTextAreaElement | undefined;
      if (attention === "Drafts") {
        await click(mail());
        draft = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
        await type(draft, "This stays an unsubmitted draft");
        await click(btn("Drafts"));
      } else if (attention === "Unread") await click(btn("Unread"));
      await click(tab("Channels"));
      await type(search, "nothing like this");
      expect(rows()).toHaveLength(0);
      await click(need(btn("Clear filters")));
      expect(search.value).toBe("");
      expect(tab("All")?.getAttribute("aria-checked")).toBe("true");
      expect(btn("Clear filters")).toBeUndefined();
      expect(btn("Unread")?.getAttribute("aria-pressed")).toBe("false");
      expect(rowTitles()).toEqual(["# design", "Priya Raman", "Launch"]);
      if (draft) {
        expect(mail().getAttribute("aria-current")).toBe("true");
        expect(host.querySelector('textarea[aria-label="Message"]')).toBe(draft);
        expect(draft.value).toBe("This stays an unsubmitted draft");
      } else expect(host.querySelector('[role="log"]')).toBeNull();
      expect(list).toHaveBeenCalledTimes(1);
      expect(mailbox).toHaveBeenCalledTimes(1);
      expect(fake.created).toEqual([]);
      expect(fake.sent).toEqual([]);
      expect(fake.read).toEqual([]);
    } finally { list.mockRestore(); mailbox.mockRestore(); }
  });

  it.each(["empty list", "no search matches"] as const)("does not treat an old %s as current after a conversation refresh fails", async mode => {
    seedTeam();
    if (mode === "empty list") fake.convs = [];
    const read = vi.spyOn(sdk.mini.messages, "conversations");
    try {
      await mount(TEAM);
      if (mode === "no search matches") {
        const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
        await type(search, "release");
      }
      const emptyText = mode === "empty list" ? "No conversations yet" : "Nothing matches.";
      expect(host.textContent).toContain(emptyText);
      read.mockRejectedValueOnce(new Error("Current conversation read unavailable"));
      await emitHost("visibility", true);
      await vi.waitFor(() => expect(host.textContent).toContain("Current conversation read unavailable"));
      expect(host.textContent).not.toContain(emptyText);
      expect(host.textContent).toContain("The current conversation list can’t be confirmed.");
      expect(rowTitles()).toEqual([]);

      let finish!: () => void;
      read.mockImplementationOnce(async () => {
        await new Promise<void>(resolve => { finish = resolve; });
        return [conv({ id:"new-release", kind:"channel", title:"release" })];
      });
      try {
        const retry = need(btn("Try again"));
        await act(() => { retry.click(); retry.click(); });
        expect(read).toHaveBeenCalledTimes(3);
        expect(host.textContent).not.toContain(emptyText);
        expect(host.textContent).toContain("The current conversation list can’t be confirmed.");
      } finally {
        if (finish) await act(() => finish());
      }
      await vi.waitFor(() => expect(rowTitles()).toEqual(["# release"]));
      expect(host.textContent).not.toContain("The current conversation list can’t be confirmed.");
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
      expect(fake.read).toEqual([]);
    } finally { read.mockRestore(); }
  });

  it("keeps a confirmed empty conversation list when only mail previews fail", async () => {
    seedTeam();
    fake.convs = [];
    const mail = vi.spyOn(sdk.mini.messages.mail, "inbox").mockRejectedValueOnce(new Error("Mail previews not reachable"));
    try {
      await mount(TEAM);
      expect(host.textContent).toContain("Mail previews not reachable");
      expect(host.textContent).toContain("No conversations yet");
      expect(host.textContent).not.toContain("The current conversation list can’t be confirmed.");
    } finally { mail.mockRestore(); }
  });

  it("retries a failed refresh in place without clearing previously loaded conversations", async () => {
    seedTeam();
    const read = vi.spyOn(sdk.mini.messages, "conversations");
    try {
      await mount(TEAM);
      expect(rowTitles()).toEqual(["# design", "Priya Raman", "Launch"]);
      read.mockRejectedValueOnce(new Error("Inbox refresh unavailable"));
      await emitHost("visibility", true);
      await vi.waitFor(() => expect(host.textContent).toContain("Inbox refresh unavailable"));
      expect(rowTitles()).toEqual(["# design", "Priya Raman", "Launch"]);

      let finish!: () => void;
      read.mockImplementationOnce(async () => {
        await new Promise<void>(resolve => { finish = resolve; });
        return fake.convs.map(c => ({ ...c }));
      });
      fake.convs = [conv({ id: "new", kind: "channel", title: "release" })];
      const retry = need(btn("Try again"));
      const before = read.mock.calls.length;
      await act(async () => { retry.click(); retry.click(); });
      expect(read.mock.calls.length - before).toBe(1);
      expect(rowTitles()).toEqual(["# design", "Priya Raman", "Launch"]);
      await act(async () => finish());
      await vi.waitFor(() => expect(rowTitles()).toEqual(["# release"]));
      expect(host.textContent).not.toContain("Inbox refresh unavailable");
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
    } finally { read.mockRestore(); }
  });

  it("shows every conversation, most recent first, with unread counts and the last line, and filters by kind and search", async () => {
    seedTeam();
    await mount(TEAM);
    expect(rowTitles()).toEqual(["# design", "Priya Raman", "Launch"]);
    expect(need(rows()[0]).textContent).toContain("Priya Raman: Thoughts?");
    expect(need(rows()[0]).getAttribute("aria-label")).toContain("2 unread");
    expect(need(rows()[1]).getAttribute("aria-label")).not.toContain("unread");
    expect(need(rows()[2]).textContent).toContain("Priya Raman: Dates attached");

    await click(tab("Channels"));
    expect(rowTitles()).toEqual(["# design"]);
    await click(tab("Direct"));
    expect(rowTitles()).toEqual(["Priya Raman"]);
    await click(tab("Mail"));
    expect(rowTitles()).toEqual(["Launch"]);
    await click(tab("All"));
    // Said once the typing rests, in a line that was there before it had words.
    const said = need(document.querySelector('.tb-in-list > [role="status"]'));
    await vi.waitFor(() => expect(said.textContent).toBe(""));
    await type(need(document.querySelector<HTMLInputElement>('input[type="search"]')), "desi");
    expect(rowTitles()).toEqual(["# design"]);
    await vi.waitFor(() => expect(said.textContent).toBe("1 conversation found"));
    await type(need(document.querySelector<HTMLInputElement>('input[type="search"]')), "nothing like this");
    expect(document.body.textContent).toContain("Nothing matches");
    await vi.waitFor(() => expect(said.textContent).toBe("Nothing matches."));
  });

  it("says who was picked for a mail, and who was taken off", async () => {
    seedTeam();
    await mount(TEAM);
    await click(btn("New"));
    await click([...need(document.querySelector('[role="dialog"]')).querySelectorAll('[role="radio"]')].find((b) => b.textContent === "Mail"));
    const to = need(document.querySelector<HTMLInputElement>("#tb-in-new-to"));
    const said = need(to.closest(".tb-in-field")?.querySelector('[role="status"]'));
    expect(said.textContent).toBe("");
    await focus(to);
    await type(to, "pri");
    await key(to, "Enter");
    await vi.waitFor(() => expect(said.textContent).toBe("Priya Raman added"));
    await key(to, "Backspace");
    await vi.waitFor(() => expect(said.textContent).toBe("Priya Raman removed"));
  });

  it("keeps the keyboard in the list when Try again worked and left", async () => {
    seedTeam();
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const read = vi.spyOn(sdk.mini.messages, "conversations").mockRejectedValueOnce(new Error("The portal did not answer"));
    try {
      await mount(TEAM);
      const again = need(btn("Try again"));
      await focus(again);
      await click(again);
      await vi.waitFor(() => expect(btn("Try again")).toBeUndefined());
      await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('input[type="search"]')));
    } finally { read.mockRestore(); foreground.mockRestore(); }
  });
});

describe("somebody who may only read", () => {
  const who = (org: string, ws: string) => ({ user: { id: "usr_me", name: "Vinny Kumar" }, orgs: [{ id: "org1", name: "Acme", role: org, workspaces: [{ id: "ws1", name: "Eng", role: ws, projects: [] }] }] });
  const box = () => document.querySelector("textarea");
  const row = (title: string) => rows().find((r) => r.querySelector(".tb-in-title")?.textContent === title)?.querySelector("button") ?? rows().find((r) => r.querySelector(".tb-in-title")?.textContent === title);

  it("lets a guest of the organisation read, and offers nothing to write or start", async () => {
    seedTeam(); fake.portal["/me"] = who("guest", "viewer");
    await mount(TEAM);
    expect(btn("New")).toBeUndefined();
    await click(row("# design"));
    expect(document.querySelector(".tb-in-items")?.textContent).toContain("Thoughts?");
    expect(box()).toBeNull();
    expect(document.querySelector(".tb-in-readonly")?.textContent).toBe("You can read this conversation, but not write in it.");
    expect(fake.read.length).toBeGreaterThan(0);
  });
  it("tells a guest with no conversation what would be here, with nothing to press", async () => {
    seedTeam(); fake.convs = []; fake.portal["/me"] = who("guest", "viewer");
    await mount(TEAM);
    expect(document.body.textContent).toContain("You can read them as a guest, but not write.");
    expect(btn("New")).toBeUndefined();
  });
  it("lets a viewer of the workspace write to a person and only read its channel", async () => {
    seedTeam(); fake.portal["/me"] = who("member", "viewer");
    fake.convs[0] = { ...fake.convs[0], scope: { kind: "workspace", id: "ws1" } } as never;
    await mount(TEAM);
    expect(btn("New")).toBeDefined();
    await click(row("# design"));
    expect(box()).toBeNull();
    await click(row("Priya Raman"));
    expect(box()).not.toBeNull();
  });
  it("offers everything when the Portal does not say who they are", async () => {
    seedTeam(); fake.portal["/me"] = { orgs: "?" };
    await mount(TEAM);
    expect(btn("New")).toBeDefined();
    await click(row("# design"));
    expect(box()).not.toBeNull();
  });
});

describe("a personal workspace", () => {
  it("offers the person's own bots as people to message, and sends to one", async () => {
    fake.identity = { account: "personal", org: "personal", personal: true, self: { id: "usr_me", name: "Me" } };
    fake.bots = [{ id: "scout", title: "Scout", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed" }];
    await mount(PERSONAL);
    expect(document.body.textContent).toContain("No conversations yet");
    expect(document.body.textContent).toContain("Message one of your bots");
    // no portal is reached in a personal workspace (no org people, no federation read)
    expect(sdk.mini.portal.request).not.toHaveBeenCalled();

    await click(btn("New"));
    const to = need(document.querySelector<HTMLInputElement>("#tb-in-new-dm"));
    await focus(to);
    await type(to, "Sco");
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Scout"]);
    await key(to, "Enter");
    expect(document.querySelector(".tb-in-chip")?.getAttribute("title")).toBe("bot:usr_me/scout");
    await click(btn("Message"));
    expect(fake.created).toEqual([{ kind: "dm", members: ["bot:usr_me/scout"] }]);

    // the new thread is open: write to the bot
    const box = need(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    await type(box, "Hello Scout");
    await click(btn("Send"));
    expect(fake.sent).toEqual([{ conversation: "new1", body: "Hello Scout" }]);
    expect(document.querySelector(".tb-in-items")?.textContent).toContain("Hello Scout");
    expect(document.querySelector(".tb-in-items")?.textContent).toContain("You");
  });

  it("does not select or message a suggested recipient while the address is composing", async () => {
    fake.identity = { account: "personal", org: "personal", personal: true, self: { id: "usr_me", name: "Me" } };
    fake.bots = [
      { id: "scout", title: "Scout", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed" },
      { id: "pilot", title: "Pilot", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed" },
    ];
    await mount(PERSONAL);
    await click(btn("New"));
    const to = need(document.querySelector<HTMLInputElement>("#tb-in-new-dm"));
    await focus(to);
    await type(to, "Sco");
    await act(() => { to.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await key(to, "Enter");
    expect(document.querySelector(".tb-in-chip")).toBeNull();
    expect(to.value).toBe("Sco");
    await click(btn("Message"));
    expect(fake.created).toEqual([]);
    await act(() => {
      to.value = "Pilot";
      to.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await click(btn("Message"));
    expect(fake.created).toEqual([{ kind: "dm", members: ["bot:usr_me/pilot"] }]);
  });

  it("does not offer outside addresses", async () => {
    fake.identity = { account: "personal", org: "personal", personal: true, self: { id: "usr_me", name: "Me" } };
    await mount(PERSONAL);
    await click(btn("New"));
    const to = need(document.querySelector<HTMLInputElement>("#tb-in-new-dm"));
    await type(to, "user:abc@elsewhere.example");
    await key(to, "Enter");
    expect(document.querySelector(".tb-in-error")?.textContent).toContain("cannot be reached");
  });
});

describe("a team workspace", () => {
  it("opens a channel with its history, shows a live message and updates unread, and marks the thread read", async () => {
    seedTeam();
    await mount(TEAM);
    await click(rows()[0]);
    const items = () => [...document.querySelectorAll(".tb-in-item")].map((i) => i.textContent ?? "");
    expect(items()).toHaveLength(3);
    expect(items()[0]).toContain("Hello team");
    // opening it marks it read through the newest message
    expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }]);
    expect(need(rows()[0]).querySelector(".tb-in-time")).toBeTruthy();
    expect(need(rows()[0]).getAttribute("data-unread")).toBeNull();

    // a live message in the open thread appends, and the list shows it as the last line
    const live = msg("c1", 4, PRIYA, "Ship it", 5_000);
    need(fake.hist.c1).push(live);
    Object.assign(fake.convs[0], { head: 4, lastAt: 5_000, mine: [{ address: ME, readSeq: 4, unread: 0 }] });
    await act(async () => { sdk.emitMsg("c1", live); });
    await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c1", seq: 4, message: live } });
    expect(items()).toHaveLength(4);
    expect(items()[3]).toContain("Ship it");
    expect(need(rows()[0]).textContent).toContain("Priya Raman: Ship it");

    // a message in another conversation moves it up and shows its unread count once the list reloads
    const dmMsg = msg("c2", 2, PRIYA, "Got a minute?", 6_000);
    need(fake.hist.c2).push(dmMsg);
    Object.assign(fake.convs[1], { head: 2, lastAt: 6_000, mine: [{ address: ME, readSeq: 1, unread: 1 }] });
    await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c2", seq: 2, message: dmMsg } });
    expect(rowTitles()[0]).toBe("Priya Raman");
    expect(need(rows()[0]).textContent).toContain("Got a minute?");
    await wait(500);
    expect(need(rows()[0]).getAttribute("data-unread")).toBe("");
    expect(need(rows()[0]).getAttribute("aria-label")).toContain("1 unread");
  });

  it.each(["opening the channel", "new teammate message"] as const)(
    "keeps Team Board unread until Portal confirms the read mark for %s", async mode => {
      seedTeam();
      let refuse!: (error: Error) => void;
      const held = new Promise<void>((_, reject) => { refuse = reject; });
      void held.catch(() => {});
      let finish!: () => void;
      const confirmed = new Promise<void>(resolve => { finish = resolve; });
      const seq = mode === "opening the channel" ? 3 : 4;
      const read = vi.fn<(arg: { seq?: number }) => Promise<void>>().mockImplementation(({ seq: received }) =>
        received === seq ? held : Promise.resolve());
      const open = sdk.mini.messages.open;
      const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => ({ ...open(id), markRead: read }));
      const row = () => need(host.querySelector<HTMLButtonElement>('[data-conversation="c1"]'));
      const visibility = () => act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      try {
        await mount(TEAM);
        await click(row());
        if (mode === "new teammate message") {
          expect(row().getAttribute("data-unread")).toBeNull();
          const live = msg("c1", 4, PRIYA, "New approval is ready", 5_000);
          await act(async () => {
            sdk.emitMsg("c1", live);
            for (const callback of fake.host.get("portal.message.created") ?? []) {
              callback({ account: "acct", orgId: "org1", data: { conversation: "c1", seq: 4, message: live } });
            }
          });
        }
        const unread = mode === "opening the channel" ? "2 unread" : "1 unread";
        expect(read).toHaveBeenLastCalledWith({ seq });
        const attempts = read.mock.calls.length;
        expect(row().getAttribute("aria-label")).toContain(unread);
        await visibility();
        expect(read).toHaveBeenCalledTimes(attempts);
        await act(async () => refuse(new Error("Fixture read mark refused")));
        await vi.waitFor(() => expect(host.textContent).toContain("Portal did not mark this conversation as read."));
        expect(row().getAttribute("aria-label")).toContain(unread);
        await visibility();
        expect(read).toHaveBeenCalledTimes(attempts);
        if (mode === "new teammate message") {
          const log = need(host.querySelector<HTMLElement>('[role="log"]'));
          Object.defineProperties(log, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
          const scroll = (top: number) => act(() => { log.scrollTop = top; log.dispatchEvent(new Event("scroll")); });
          await scroll(300);
          const retry = need(btn("Retry read mark"));
          expect(retry.disabled).toBe(true);
          await click(retry);
          expect(read).toHaveBeenCalledTimes(attempts);
          await scroll(800);
          expect(retry.disabled).toBe(false);
          expect(read).toHaveBeenCalledTimes(attempts);
        }
        read.mockReturnValueOnce(confirmed);
        await act(() => { const retry = need(btn("Retry read mark")); retry.click(); retry.click(); });
        expect(read).toHaveBeenCalledTimes(attempts + 1);
        expect(read).toHaveBeenLastCalledWith({ seq });
        expect(row().getAttribute("aria-label")).toContain(unread);
        await act(async () => { finish(); await confirmed; });
        await vi.waitFor(() => expect(row().getAttribute("data-unread")).toBeNull());
        expect(fake.sent).toEqual([]);
      } finally {
        refuse(new Error("End of fixture"));
        finish();
        spy.mockRestore();
      }
    },
  );

  it.each(["keyboard", "pointer", "unfocused"] as const)(
    "handles %s read-mark retry without losing the reader’s next focus", async mode => {
      seedTeam();
      const open = sdk.mini.messages.open;
      let finish!: () => void;
      const held = new Promise<void>(resolve => { finish = resolve; });
      const read = vi.fn<(arg: { seq?: number }) => Promise<void>>()
        .mockRejectedValueOnce(new Error("First mark was not confirmed")).mockReturnValueOnce(held);
      const observer = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => ({ ...open(id), markRead: read }));
      const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
      try {
        await mount(TEAM);
        const row = need(rows().find(row => row.dataset.conversation === "c1"));
        await click(row);
        const retry = need(btn("Retry read mark"));
        const log = need(host.querySelector<HTMLElement>('[role="log"]'));
        const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
        await focus(mode === "unfocused" ? search : retry);
        await act(() => {
          retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 }));
        });
        expect(btn("Retry read mark")).toBeUndefined();
        expect(read.mock.calls).toEqual([[{ seq: 3 }], [{ seq: 3 }]]);
        expect(row.getAttribute("aria-label")).toContain("2 unread");
        expect(log.textContent).toContain("Thoughts?");
        if (mode === "keyboard") expect(document.activeElement).toBe(log);
        if (mode === "pointer") expect(document.activeElement).not.toBe(log);
        if (mode === "unfocused") expect(document.activeElement).toBe(search);
        await focus(search);
        await act(async () => { finish(); await held; });
        expect(document.activeElement).toBe(search);
        expect(row.getAttribute("aria-label")).not.toContain("unread");
        expect(read).toHaveBeenCalledTimes(2);
        expect(fake.sent).toEqual([]);
      } finally {
        finish();
        observer.mockRestore();
        foreground.mockRestore();
      }
    },
  );

  it("pages older messages on demand and shows a queued send in place", async () => {
    seedTeam();
    fake.convs[0] = conv({ id: "c1", kind: "channel", title: "design", head: 60, lastAt: 3_000 });
    fake.hist.c1 = Array.from({ length: 60 }, (_, i) => msg("c1", i + 1, PRIYA, `line ${i + 1}`));
    await mount(TEAM);
    await click(rows()[0]);
    const items = () => document.querySelectorAll(".tb-in-item").length;
    expect(items()).toBe(50);
    await click(btn("Show earlier messages"));
    expect(items()).toBe(60);
    expect(btn("Show earlier messages")).toBeUndefined();

    // a send the SDK could not deliver comes back pending: it shows as waiting, in order, at the end
    fake.offline = true;
    const box = need(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    await type(box, "Offline note");
    await click(btn("Send"));
    const last = need([...document.querySelectorAll(".tb-in-item")].pop());
    expect(last.textContent).toContain("Offline note");
    expect(last.textContent).toContain("Waiting to send");
  });

  it("offers the org's people and bots to mention, and creates a channel in this board's workspace", async () => {
    seedTeam();
    await mount(TEAM);
    await click(btn("New"));
    await click(tab("Channel"));
    await type(need(document.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')), "launch");
    const who = need(document.querySelector<HTMLInputElement>("#tb-in-new-members"));
    await focus(who);
    await type(who, "Sc");
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Scout"]);
    await key(who, "Enter");
    await click(btn("Create channel"));
    expect(fake.created).toEqual([{ kind: "channel", title: "launch", scope: { kind: "workspace", id: "ws1" }, members: ["bot:usr_priya/scout"] }]);
  });
});

describe("a missing grant", () => {
  it("says so in plain words instead of showing the raw error", async () => {
    fake.meError = Object.assign(new Error("capability_not_granted: collab.messages"), { code: "capability_not_granted", status: 403 });
    await mount(TEAM);
    expect(document.body.textContent).toContain("This app is not allowed to use your messages");
    expect(document.body.textContent).not.toContain("collab.messages");
    expect(btn("Try again")).toBeTruthy();
  });

  it("explains a grant that is missing when the list is read, too", async () => {
    seedTeam();
    const denied = Object.assign(new Error("capability_not_declared"), { code: "capability_not_declared" });
    const get = sdk.mini.messages.conversations;
    sdk.mini.messages.conversations = async () => { throw denied; };
    try { await mount(TEAM); } finally { sdk.mini.messages.conversations = get; }
    expect(document.body.textContent).toContain("This app is not allowed to use your messages");
  });
});

it.each(["input method", "finished input before repaint"] as const)(
  "creates a Team Board channel only under its latest finished title: %s", async mode => {
    seedTeam();
    await mount(TEAM);
    await click(btn("New"));
    await click(tab("Channel"));
    const title = need(host.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]'));
    const member = need(host.querySelector<HTMLInputElement>("#tb-in-new-members"));
    await type(title, "Earlier title");
    await focus(member);
    await type(member, "Pri");
    await key(member, "Enter");
    const submit = need(btn("Create channel"));

    if (mode === "input method") {
      await act(() => {
        title.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        title.value = "せっけ";
        title.dispatchEvent(new Event("input", { bubbles: true }));
        submit.click();
      });
      expect(fake.created).toEqual([]);
      expect(submit.disabled).toBe(true);
      await act(() => {
        title.value = "設計レビュー";
        title.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      expect(title.value).toBe("設計レビュー");
      await click(submit);
    } else {
      await act(async () => {
        title.value = "設計レビュー";
        title.dispatchEvent(new Event("input", { bubbles: true }));
        submit.click();
      });
      await flush();
    }
    expect(fake.created).toEqual([{ kind: "channel", title: "設計レビュー", scope: { kind: "workspace", id: "ws1" }, members: [PRIYA] }]);
    expect(rows().find(row => row.getAttribute("aria-current") === "true")?.textContent).toContain("設計レビュー");
  },
);

it("sends one channel create for rapid submit clicks and lets a refused create be retried", async () => {
  seedTeam();
  const createSpy = vi.spyOn(sdk.mini.messages, "create").mockRejectedValueOnce(new Error("Channel creation refused"));
  try {
    await mount(TEAM);
    await click(btn("New"));
    await click(tab("Channel"));
    await type(need(document.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')), "planning");
    const submit = need(btn("Create channel"));
    await act(async () => { submit.click(); submit.click(); });
    await flush();

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(fake.created).toEqual([]);
    expect(document.body.textContent).toContain("Channel creation refused");

    await click(btn("Create channel"));
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(fake.created).toEqual([{ kind: "channel", title: "planning", scope: { kind: "workspace", id: "ws1" }, members: [] }]);
  } finally { createSpy.mockRestore(); }
});

it("does not leave a channel from a cancelled confirmation or submit leave twice", async () => {
  seedTeam();
  const members = vi.fn(async (_change?: { remove?: string[] }) => fake.convs[0]);
  const open = sdk.mini.messages.open;
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => ({ ...open(id), members }));
  const find = (scope: ParentNode, label: string) => need([...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label));
  try {
    await mount(TEAM);
    await click(rows()[0]);
    await click(btn("Members"));
    const sheet = need(host.querySelector('[role="dialog"][aria-label="Members"]'));
    const confirm = async () => {
      await click(find(sheet, "Leave"));
      return need(host.querySelector('[role="dialog"][aria-label="Leave this channel?"]'));
    };
    let dialog = await confirm();
    await act(async () => { find(dialog, "Cancel").click(); find(dialog, "Leave").click(); });
    expect(members).not.toHaveBeenCalled();
    dialog = await confirm();
    await act(async () => { find(dialog, "Leave").click(); find(dialog, "Leave").click(); });
    expect(members).toHaveBeenCalledExactlyOnceWith({ remove: [ME] });
  } finally { spy.mockRestore(); }
});

it.each(["resolve", "reject"] as const)("keeps the latest inbox list after an older refresh can %s late", async outcome => {
  seedTeam();
  const outdated = [conv({ id: "old", kind: "channel", title: "Old snapshot" })];
  const fresh = [conv({ id: "new", kind: "channel", title: "Current snapshot" })];
  let settle!: () => void;
  const pending = new Promise<typeof fake.convs>((resolve, reject) => {
    settle = () => outcome === "resolve" ? resolve(outdated) : reject(new Error("Earlier refresh failed"));
  });
  void pending.catch(() => {});
  const read = vi.spyOn(sdk.mini.messages, "conversations").mockReturnValueOnce(pending).mockResolvedValueOnce(fresh);
  try {
    await mount(TEAM);
    expect(read).toHaveBeenCalledTimes(1);
    await emitHost("visibility", true);
    await vi.waitFor(() => expect(rowTitles()).toEqual(["# Current snapshot"]));
    await act(async () => { settle(); await pending.catch(() => {}); });
    await flush();
    expect(rowTitles()).toEqual(["# Current snapshot"]);
    expect(host.textContent).not.toContain("Earlier refresh failed");
  } finally { settle(); read.mockRestore(); }
});

it("keeps an in-flight channel preview when a list refresh returns the same message head", async () => {
  seedTeam();
  let finish!: () => void;
  const held = new Promise<typeof fake.hist.c1>(resolve => { finish = () => resolve([need(fake.hist.c1?.at(-1))]); });
  const open = sdk.mini.messages.open;
  const read = vi.fn(() => held);
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const handle = open(id);
    return id === "c1" ? { ...handle, history: read } : handle;
  });
  try {
    await mount(TEAM);
    expect(read).toHaveBeenCalledTimes(1);
    expect(need(rows()[0]).textContent).not.toContain("Thoughts?");
    await emitHost("visibility", true);
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(need(rows()[0]).textContent).toContain("Priya Raman: Thoughts?"));
    expect(read).toHaveBeenCalledTimes(1);
  } finally { finish(); spy.mockRestore(); }
});

describe("Team Board Inbox current-head previews", () => {
  const row = (id: string) => need(rows().find(element => element.dataset.conversation === id));
  const resync = () => emitHost("portal.resync", { account: "acct", orgId: "org1" });

  it("does not show the previous channel message when the refreshed head has no excerpt yet", async () => {
    seedTeam();
    await mount(TEAM);
    await vi.waitFor(() => expect(row("c1").textContent).toContain("Thoughts?"));
    Object.assign(fake.convs[0], { head: 4, lastAt: 6_000, mine: [{ address: ME, readSeq: 1, unread: 3 }] });
    await resync();
    await vi.waitFor(() => expect(row("c1").getAttribute("aria-label")).toContain("3 unread"));

    expect(row("c1").textContent).not.toContain("Thoughts?");
    expect(row("c1").getAttribute("aria-label")).not.toContain("Thoughts?");
    expect(row("c2").textContent).toContain("Ping");
    expect(row("c3").textContent).toContain("Dates attached");
    expect(fake.read).toEqual([]);
    expect(fake.sent).toEqual([]);
    expect(fake.created).toEqual([]);
  });

  it("checks a missing DM excerpt again on the next normal resync at the same head", async () => {
    seedTeam();
    Object.assign(fake.convs[1], { head: 2, lastAt: 6_000, mine: [{ address: ME, readSeq: 0, unread: 2 }] });
    const read = vi.fn();
    const open = sdk.mini.messages.open;
    const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
      const h = open(id);
      return id === "c2" ? { ...h, history: async (since, limit) => {
        read(since, limit);
        return h.history(since, limit);
      } } : h;
    });
    try {
      await mount(TEAM);
      await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(1, 1));
      await flush();
      expect(row("c2").textContent).not.toContain("Ping");

      need(fake.hist.c2).push(msg("c2", 2, PRIYA, "Ready to review", 6_000));
      await flush();
      expect(read).toHaveBeenCalledTimes(1);
      await resync();
      await vi.waitFor(() => expect(row("c2").textContent).toContain("Ready to review"), { timeout: 2000 });
      expect(read.mock.calls).toEqual([[1, 1], [1, 1]]);
      expect(row("c2").getAttribute("aria-label")).toContain("2 unread");
      expect(row("c1").textContent).toContain("Thoughts?");
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
    } finally { spy.mockRestore(); }
  });
});

it("keeps a newer live preview when a slower sibling completes or an old event replays", async () => {
  seedTeam();
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const open = sdk.mini.messages.open;
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const handle = open(id);
    return id === "c1" ? { ...handle, history: async () => { await held; return handle.history(); } } : handle;
  });
  try {
    await mount(TEAM);
    const send = (seq: number, body: string) => emitHost("portal.message.created", {
      account: "acct", orgId: "org1", data: { conversation: "c2", seq, message: msg("c2", seq, PRIYA, body, 5_000 + seq) },
    });
    await send(2, "Current reply");
    await act(async () => { finish(); await held; });
    await flush();
    expect(need(rows()[0]).textContent).toContain("Current reply");
    await send(1, "Replayed reply");
    expect(need(rows()[0]).textContent).toContain("Current reply");
    expect(need(rows()[0]).getAttribute("aria-label")).toContain("1 unread");
  } finally { finish(); spy.mockRestore(); }
});

it("does not open a late direct-message reply over a conversation selected afterward", async () => {
  seedTeam();
  fake.hist.c1 = [msg("c1", 3, PRIYA, `Ask @{${PRIYA}} about the mockups`)];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const create = sdk.mini.messages.create;
  const held = vi.spyOn(sdk.mini.messages, "create").mockImplementation(async input => { await pending; return create(input); });
  const rowNamed = (title: string) => need(rows().find(row => row.querySelector(".tb-in-title")?.textContent === title));
  const selected = () => rows().find(row => row.getAttribute("aria-current") === "true")?.querySelector(".tb-in-title")?.textContent;
  try {
    await mount(TEAM);
    await click(rowNamed("# design"));
    const mention = need(host.querySelector('button[aria-label="@Priya Raman: message Priya Raman"]'));
    await click(mention);
    expect(held).toHaveBeenCalledExactlyOnceWith({ kind: "dm", members: [PRIYA] });
    await click(rowNamed("Launch"));
    expect(selected()).toBe("Launch");
    await act(async () => { finish(); await pending; });
    await flush();
    expect(selected()).toBe("Launch");
    expect(fake.created).toHaveLength(1);
  } finally { finish(); held.mockRestore(); }
});

it("restores existing conversation drafts when the reader switches back", async () => {
  seedTeam();
  await mount(TEAM);
  const field = () => need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
  await click(need(rows()[0]));
  await type(field(), "Design only");
  await click(need(rows()[1]));
  expect(field().value).toBe("");
  await type(field(), "Private direct reply");
  await click(need(rows()[0]));
  expect(field().value).toBe("Design only");
  await click(need(rows()[1]));
  expect(field().value).toBe("Private direct reply");
  expect(fake.sent).toEqual([]);
});

it("restores a mail subject and an addressed mention only to the original conversation", async () => {
  seedTeam();
  await mount(TEAM);
  const field = () => need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
  const subject = () => need(host.querySelector<HTMLInputElement>('input[aria-label="Subject"]'));
  await click(need(rows()[2]));
  await type(field(), "Release details");
  await type(subject(), "Private mail subject");
  await click(need(rows()[0]));
  await type(field(), "@Pri");
  await key(field(), "Enter");
  await flush();
  const selected = field().value;
  expect(selected).toContain("@Priya Raman");
  await click(need(rows()[1]));
  await type(field(), selected);
  await click(btn("Send"));
  expect(fake.sent).toContainEqual({ conversation: "c2", body: selected.trim() });
  await click(need(rows().find(row => row.textContent?.includes("# design"))));
  expect(field().value).toBe(selected);
  await click(btn("Send"));
  expect(fake.sent).toContainEqual({ conversation: "c1", body: "@{user:usr_priya}" });
  await click(need(rows().find(row => row.textContent?.includes("Launch"))));
  expect(field().value).toBe("Release details");
  expect(subject().value).toBe("Private mail subject");
});

it.each(["success", "refusal", "unchanged success"] as const)("fences a late existing Inbox send: %s", async outcome => {
  seedTeam();
  const open = sdk.mini.messages.open;
  let finish!: () => void;
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const h = open(id);
    return { ...h, send: async message => {
      await new Promise<void>(resolve => { finish = resolve; });
      if (outcome === "refusal") throw Error("Original send was refused");
      return h.send(message);
    } };
  });
  sdk.mini.ui.toast.mockClear();
  try {
    await mount(TEAM);
    const field = () => need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    await click(need(rows()[0]));
    await type(field(), "A outgoing content");
    await click(btn("Send"));
    await click(need(rows()[1]));
    await type(field(), "B never touched");
    if (outcome === "success") {
      await click(need(rows()[0]));
      expect(btn("Send")?.disabled).toBe(true);
      await type(field(), "A newer content");
      await click(need(rows()[1]));
    }
    await act(async () => finish());
    await flush();
    expect(field().value).toBe("B never touched");
    expect(sdk.mini.ui.toast).not.toHaveBeenCalledWith("Original send was refused");
    await click(need(rows().find(row => row.textContent?.includes("# design"))));
    expect(field().value).toBe(outcome === "success" ? "A newer content" : outcome === "refusal" ? "A outgoing content" : "");
    expect(fake.sent).toHaveLength(outcome === "refusal" ? 0 : 1);
  } finally { spy.mockRestore(); }
});

it.each(["exact row", "removed row", "pointer"] as const)(
  "returns keyboard focus from a narrow Inbox conversation: %s", async scenario => {
    seedTeam();
    fake.convs = [
      conv({ id:"first", kind:"channel", title:"same", head:1, lastAt:3000 }),
      conv({ id:"second", kind:"channel", title:"same", head:1, lastAt:2000 }),
    ];
    fake.hist = {
      first:[msg("first", 1, PRIYA, "The other conversation")],
      second:[msg("second", 1, PRIYA, "The exact conversation")],
    };
    const measure = HTMLElement.prototype.getBoundingClientRect;
    const narrow = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("tb-in") ? new DOMRect(0, 600, 620, 720) : measure.call(this);
    });
    const get = vi.spyOn(sdk.mini.messages, "get");
    const list = vi.spyOn(sdk.mini.messages, "conversations");
    try {
      await mount(TEAM);
      expect(host.querySelector(".tb-in")?.hasAttribute("data-narrow")).toBe(true);
      expect(rowTitles()).toEqual(["# same", "# same"]);
      const origin = need(rows()[1]);
      await focus(origin);
      await click(origin); // The click emitted by keyboard activation has detail 0.
      expect(host.querySelector(".tb-in-log")?.textContent).toContain("The exact conversation");
      const draft = () => need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
      await type(draft(), "Unsent text belongs to this conversation");
      if (scenario === "removed row") {
        fake.convs = fake.convs.filter(row => row.id !== "second");
        await emitHost("visibility", true);
        await flush();
      }

      const back = need(host.querySelector<HTMLButtonElement>('button[aria-label="All conversations"]'));
      await focus(back);
      expect(document.activeElement).toBe(back);
      const counts = () => [get.mock.calls.length, list.mock.calls.length, fake.read.length, fake.sent.length];
      const before = counts();
      await act(() => {
        back.dispatchEvent(new MouseEvent("click", { detail:scenario === "pointer" ? 1 : 0, bubbles:true, cancelable:true }));
      });
      expect(host.querySelector(".tb-in-log")).toBeNull();
      expect(counts()).toEqual(before);
      if (scenario === "exact row") {
        expect(rows()).toHaveLength(2);
        expect(document.activeElement).toBe(rows()[1]);
        expect(document.activeElement).not.toBe(origin);
        await click(rows()[1]);
        expect(draft().value).toBe("Unsent text belongs to this conversation");
        expect(fake.sent).toEqual([]);
      } else if (scenario === "removed row") {
        expect(rows()).toHaveLength(1);
        expect(document.activeElement).toBe(host.querySelector('input[type="search"]'));
        expect(fake.sent).toEqual([]);
      } else {
        expect(host.querySelector(".tb-in-list")?.contains(document.activeElement)).toBe(false);
      }
    } finally {
      list.mockRestore();
      get.mockRestore();
      narrow.mockRestore();
    }
  },
);

it.each(["same ordered list", "refreshed same order", "a teammate's newer row reordered the list"] as const)(
  "restores only the same narrow Inbox scroll position after explicit pointer Back: %s", async scene => {
    const reordered = scene === "a teammate's newer row reordered the list";
    seedTeam();
    const mail = need(fake.convs[2]);
    mail.mine = [{ address: ME, readSeq: 1, unread: 0 }];
    const other = { ...mail, id: "sibling-mail", lastAt: 800 };
    fake.convs = [mail, other];
    const measure = HTMLElement.prototype.getBoundingClientRect;
    const narrow = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("tb-in") ? new DOMRect(0, 0, 620, 720) : measure.call(this);
    });
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const get = vi.spyOn(sdk.mini.messages, "get");
    const list = vi.spyOn(sdk.mini.messages, "conversations");
    try {
      await mount(TEAM);
      const scroller = () => need(host.querySelector<HTMLElement>(".tb-in-rows"));
      scroller().scrollTop = 420;
      const old = scroller();
      await click(need(rows()[0]));
      expect(host.querySelector(".tb-in-log")?.textContent).toContain("Dates attached");
      if (reordered) {
        const message = { ...msg("sibling-mail", 2, PRIYA, "Newer message in the other Mail", 2_000), subject: "Launch" };
        await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "sibling-mail", message } });
      } else if (scene === "refreshed same order") {
        await emitHost("portal.resync", { account: "acct", orgId: "org1" });
        await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2), { timeout: 1500 });
        await flush();
      }
      const back = need(host.querySelector<HTMLButtonElement>('button[aria-label="All conversations"]'));
      const count = [get.mock.calls.length, list.mock.calls.length];
      await act(() => { back.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
      expect(host.querySelector(".tb-in-log")).toBeNull();
      expect(scroller()).not.toBe(old);
      expect(scroller().scrollTop).toBe(reordered ? 0 : 420);
      expect(rows().map(row => row.dataset.conversation)).toEqual(reordered ? ["sibling-mail", "c3"] : ["c3", "sibling-mail"]);
      expect(scroller().contains(document.activeElement)).toBe(false);
      expect([get.mock.calls.length, list.mock.calls.length]).toEqual(count);
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
    } finally { get.mockRestore(); list.mockRestore(); foreground.mockRestore(); narrow.mockRestore(); }
  },
);

it.each(["keyboard", "pointer", "unfocused"] as const)(
  "gives the narrow thread log only the exact focused row's keyboard open: %s", async scenario => {
    seedTeam();
    fake.convs = [
      conv({ id:"first", kind:"channel", title:"same", head:1, lastAt:3000 }),
      conv({ id:"second", kind:"channel", title:"same", head:1, lastAt:2000 }),
    ];
    fake.hist = {
      first:[msg("first", 1, PRIYA, "The other conversation")],
      second:[msg("second", 1, PRIYA, "The exact conversation")],
    };
    const measure = HTMLElement.prototype.getBoundingClientRect;
    const narrow = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("tb-in") ? new DOMRect(0, 600, 620, 720) : measure.call(this);
    });
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const get = vi.spyOn(sdk.mini.messages, "get");
    try {
      await mount(TEAM);
      const row = need(rows()[1]);
      await focus(scenario === "unfocused" ? need(host.querySelector<HTMLInputElement>('input[type="search"]')) : row);
      await act(() => { row.dispatchEvent(new MouseEvent("click", { detail:scenario === "pointer" ? 1 : 0, bubbles:true, cancelable:true })); });
      await flush();
      const log = need(host.querySelector<HTMLElement>('[role="log"]'));
      expect(log.textContent).toContain("The exact conversation");
      expect(log.textContent).not.toContain("The other conversation");
      expect(document.activeElement === log).toBe(scenario === "keyboard");
      expect(get.mock.calls).toEqual([["second"]]);
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
    } finally {
      get.mockRestore();
      foreground.mockRestore();
      narrow.mockRestore();
    }
  },
);

it("retires old thread drafts before a different account with identical conversation IDs is confirmed", async () => {
  seedTeam();
  const me = vi.spyOn(sdk.mini.messages, "me");
  try {
    await mount(TEAM);
    const field = () => need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    await click(need(rows()[0]));
    await type(field(), "Old account private words");
    let next!: (identity: typeof fake.identity) => void;
    me.mockImplementationOnce(() => new Promise(resolve => { next = resolve; }));
    await mount({ account: "acct2", workspace: "acct2/ws1", org: "org1" });
    expect(host.querySelector('textarea[aria-label="Message"]')).toBeNull();
    expect(host.textContent).not.toContain("Old account private words");
    await act(async () => next({ ...fake.identity, account: "acct2" }));
    await flush();
    await click(need(rows()[0]));
    expect(field().value).toBe("");
    expect(fake.sent).toEqual([]);
  } finally { me.mockRestore(); }
});

it("stops automatic paging after an earlier message read fails and offers an exact retry", async () => {
  seedTeam();
  const cid = "c1";
  const pages = Array.from({ length: 95 }, (_, n) => msg(cid, n + 1, PRIYA, `Fixture message ${n + 1}`));
  fake.hist[cid] = pages;
  const open = sdk.mini.messages.open;
  const earlier = vi.fn();
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const h = open(id);
    return { ...h, history: async (since, limit) => {
      if (id === cid && since !== undefined && (limit ?? 0) > 1) {
        earlier(since, limit);
        if (earlier.mock.calls.length === 1) throw new Error("Could not reach message history");
      }
      return h.history(since, limit);
    } };
  });
  try {
    await mount(TEAM);
    await click(need(rows()[0]));
    expect(host.querySelector("[data-auto-chunk-sentinel]")).not.toBeNull();
    await click(btn("Show earlier messages"));
    expect(host.textContent).toContain("Could not reach message history");
    expect(host.querySelector("[data-auto-chunk-sentinel]")).toBeNull();
    expect(host.querySelectorAll(".tb-in-item")).toHaveLength(50);
    await click(btn("Retry earlier messages"));
    expect(earlier.mock.calls).toHaveLength(2);
    expect(earlier.mock.calls[0]).toEqual(earlier.mock.calls[1]);
    expect(host.querySelectorAll(".tb-in-item")).toHaveLength(95);
    expect(host.textContent).not.toContain("Could not reach message history");
    expect(fake.sent).toEqual([]);
  } finally { spy.mockRestore(); }
});

it("keeps the next earlier Inbox page after repeated clicks on a pending page", async () => {
  seedTeam();
  const cid = "c1";
  const pages = Array.from({ length: 135 }, (_, count) => msg(cid, count + 1, PRIYA, `Fixture message ${count + 1}`));
  fake.hist[cid] = pages;
  const open = sdk.mini.messages.open;
  const earlier = vi.fn();
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const h = open(id);
    return { ...h, history: async (since, limit) => {
      if (id === cid && since !== undefined && (limit ?? 0) > 1) { earlier(since, limit); await pending; }
      return h.history(since, limit);
    } };
  });
  try {
    await mount(TEAM);
    await click(need(rows()[0]));
    const button = need(btn("Show earlier messages"));
    await act(() => { button.click(); button.click(); });
    await act(async () => { release(); await pending; });
    await flush();
    expect(btn("Show earlier messages")).toBeDefined();
    expect(earlier).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll(".tb-in-item")).toHaveLength(100);
    await click(btn("Show earlier messages"));
    expect(earlier).toHaveBeenCalledTimes(2);
    expect([...host.querySelectorAll(".tb-in-item")]).toHaveLength(pages.length);
    expect(btn("Show earlier messages")).toBeUndefined();
  } finally {
    release();
    spy.mockRestore();
  }
});

it.each(["reader scrolled", "reader stayed"] as const)("keeps Inbox paging from moving the reader after earlier history renders: %s", async outcome => {
  seedTeam();
  const cid = "c1";
  const history = Array.from({ length: 80 }, (_, n) => msg(cid, n + 1, PRIYA, `Fixture message ${n + 1}`));
  fake.hist[cid] = history;
  const open = sdk.mini.messages.open;
  const earlier = vi.fn();
  let release = () => {};
  const page = new Promise<typeof history>(resolve => { release = () => resolve(history.slice(0, 30)); });
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const handle = open(id);
    return { ...handle, history: (since, limit) => {
      if (id !== cid || since === undefined || (limit ?? 0) <= 1) return handle.history(since, limit);
      earlier(since, limit);
      return page;
    } };
  });
  let pauseFrame: { mockRestore(): void } | undefined;
  try {
    await mount(TEAM);
    await click(need(rows()[0]));
    const log = need(host.querySelector<HTMLDivElement>('[role="log"]'));
    const knownRead = [...fake.read];
    let scrollHeight = 1000;
    Object.defineProperties(log, { scrollHeight: { get: () => scrollHeight }, clientHeight: { value: 200 } });
    const scroll = (top: number) => { log.scrollTop = top; log.dispatchEvent(new Event("scroll")); };
    scroll(120);

    const frames: FrameRequestCallback[] = [];
    pauseFrame = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(cb => frames.push(cb));
    await click(btn("Show earlier messages"));
    expect(earlier).toHaveBeenCalledExactlyOnceWith(0, 30);
    await act(async () => { release(); await page; });
    await vi.waitFor(() => expect(host.querySelectorAll(".tb-in-item")).toHaveLength(80));
    expect(frames).toHaveLength(1);
    scrollHeight = 1500;
    if (outcome === "reader scrolled") scroll(300);
    await act(() => need(frames[0])(0));
    expect(log.scrollTop).toBe(outcome === "reader scrolled" ? 300 : 620);
    expect(earlier).toHaveBeenCalledTimes(1);
    expect(fake.read).toEqual(knownRead);
    expect(fake.sent).toEqual([]);
  } finally {
    release();
    pauseFrame?.mockRestore();
    spy.mockRestore();
  }
});

it.each(["keyboard stays in history", "keyboard moves to search", "pointer with focus elsewhere"] as const)(
  "keeps focus usable when Inbox loads the final earlier page: %s", async outcome => {
    seedTeam();
    const cid = "c1";
    const history = Array.from({ length: 80 }, (_, n) => msg(cid, n + 1, PRIYA, `Teammate message ${n + 1}`));
    fake.hist[cid] = history;
    const open = sdk.mini.messages.open;
    let release!: () => void;
    const page = new Promise<typeof history>(resolve => { release = () => resolve(history.slice(0, 30)); });
    const earlier = vi.fn((_since: number, _limit: number | undefined) => page);
    const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
      const handle = open(id);
      return { ...handle, history: (since, limit) => {
        if (id === cid && since !== undefined && (limit ?? 0) > 1) return earlier(since, limit);
        return handle.history(since, limit);
      } };
    });
    try {
      await mount(TEAM);
      await click(need(rows()[0]));
      const log = need(host.querySelector<HTMLDivElement>('[role="log"]'));
      const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
      const previousReads = [...fake.read];
      Object.defineProperties(log, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
      await act(() => { log.scrollTop = 120; log.dispatchEvent(new Event("scroll")); });

      const button = need(btn("Show earlier messages"));
      const keyboard = outcome !== "pointer with focus elsewhere";
      await act(() => {
        (keyboard ? button : search).focus();
        button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: keyboard ? 0 : 1 }));
      });
      expect(earlier).toHaveBeenCalledExactlyOnceWith(0, 30);
      expect.soft(document.activeElement === (keyboard ? log : search), "keep focus in the exact thread on keyboard activation only").toBe(true);
      expect(log.scrollTop).toBe(120);

      if (outcome === "keyboard moves to search") await act(() => search.focus());
      await act(async () => { release(); await page; });
      await vi.waitFor(() => expect(log.querySelectorAll(".tb-in-item")).toHaveLength(history.length));
      expect(log.textContent).toContain("Teammate message 1");
      expect(btn("Show earlier messages")).toBeUndefined();
      expect.soft(document.activeElement === (outcome === "keyboard stays in history" ? log : search), "the final page must not lose or steal focus").toBe(true);
      expect(log.scrollTop).toBe(120);
      expect(earlier).toHaveBeenCalledTimes(1);
      expect(fake.read).toEqual(previousReads);
      expect(fake.sent).toEqual([]);
    } finally {
      release();
      spy.mockRestore();
    }
  },
);

it.each(["live first", "history first"] as const)("keeps the teammate message when earlier history settles in the same turn: %s", async order => {
  seedTeam();
  const cid = "c1";
  const history = Array.from({ length: 95 }, (_, n) => msg(cid, n + 1, PRIYA, `Fixture message ${n + 1}`));
  fake.hist[cid] = history;
  const live = msg(cid, 96, PRIYA, "The new review is ready");
  const open = sdk.mini.messages.open;
  const earlier = vi.fn();
  let release = () => {};
  const page = new Promise<typeof history>(resolve => { release = () => resolve(history.slice(0, 45)); });
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const handle = open(id);
    return { ...handle, history: (since, limit) => {
      if (id !== cid || since === undefined || (limit ?? 0) <= 1) return handle.history(since, limit);
      earlier(since, limit);
      return page;
    } };
  });
  const messageIds = () => [...host.querySelectorAll(".tb-in-item")].map(row => row.getAttribute("data-id"));
  try {
    await mount(TEAM);
    await click(need(rows()[0]));
    expect(messageIds()).toEqual(history.slice(-50).map(row => row.id));
    const draft = need(host.querySelector<HTMLTextAreaElement>(".tb-in-thread textarea"));
    await type(draft, "My unsent review notes");
    await click(btn("Show earlier messages"));
    expect(earlier).toHaveBeenCalledExactlyOnceWith(0, 45);
    await act(async () => {
      if (order === "live first") sdk.emitMsg(cid, live);
      release();
      await page;
      if (order === "history first") sdk.emitMsg(cid, live);
    });
    await flush();
    expect(host.querySelector(`[data-id="${live.id}"] .tb-in-body`)?.textContent).toBe(live.body);
    expect(messageIds()).toEqual([...history, live].map(row => row.id));
    expect(btn("Show earlier messages")).toBeUndefined();
    expect(draft.value).toBe("My unsent review notes");
    expect(earlier).toHaveBeenCalledTimes(1);
    expect(fake.sent).toEqual([]);
  } finally {
    release();
    spy.mockRestore();
  }
});

it.each(["keep the next draft", "ignore repeated submit"] as const)("protects Inbox send state: %s", async scenario => {
  seedTeam();
  const open = sdk.mini.messages.open;
  const submitted = vi.fn();
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const h = open(id);
    return { ...h, send: async message => {
      submitted(message);
      await held;
      return h.send(message);
    } };
  });
  try {
    await mount(TEAM);
    await click(need(rows()[0]));
    const message = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    await type(message, "First note");
    const form = need(message.closest("form"));
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      submit();
      if (scenario === "ignore repeated submit") submit();
    });
    expect(submitted).toHaveBeenCalledExactlyOnceWith({ body: "First note" });
    if (scenario === "keep the next draft") await type(message, "Second note drafted during send");
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(fake.sent).toEqual([{ conversation: "c1", body: "First note" }]));
    await flush();
    if (scenario === "ignore repeated submit") {
      expect(message.value).toBe("");
      return;
    }
    expect(message.value).toBe("Second note drafted during send");
    expect(btn("Send")?.disabled).toBe(false);
    await click(btn("Send"));
    expect(fake.sent).toEqual([
      { conversation: "c1", body: "First note" }, { conversation: "c1", body: "Second note drafted during send" },
    ]);
  } finally {
    release();
    spy.mockRestore();
  }
});

it.each(["recover", "keyboard retry", "close", "new scope", "refused", "queued"] as const)(
  "separates first mail delivery from opening the sent conversation: %s", async scenario => {
    seedTeam();
    const subject = "Same subject, separate conversation";
    const body = "This one exact new message";
    const sentId = "sent-mail";
    const decoy = conv({ id:"decoy-mail", kind:"mail", title:subject, head:1 });
    fake.convs.push(decoy);
    fake.hist["decoy-mail"] = [msg("decoy-mail", 1, PRIYA, "Another message with the same subject")];
    const sent = sdk.mini.messages.mail.send;
    sent.mockReset().mockImplementation(async () => {
      if (scenario === "refused") throw new Error("Fixture refused this mail");
      if (scenario === "queued") return { pending:true, clientId:"queued", conversation:"", body, subject, at:1 };
      const saved = { ...msg(sentId, 1, ME, body), subject };
      fake.convs.push(conv({ id:sentId, kind:"mail", title:subject, head:1 }));
      fake.hist[sentId] = [...(fake.hist[sentId] ?? []), saved];
      return saved;
    });
    const read = sdk.mini.messages.get;
    let sentReads = 0;
    let releaseRetry = () => {};
    const heldRetry = new Promise<void>(resolve => { releaseRetry = resolve; });
    const get = vi.spyOn(sdk.mini.messages, "get").mockImplementation(async cid => {
      if (cid === sentId) {
        if (++sentReads === 1) throw new Error("Could not open after sending");
        if (scenario === "keyboard retry" && sentReads === 2) {
          await heldRetry;
          throw new Error("Temporary read failure on deliberate retry");
        }
        if (scenario === "recover" && sentReads === 2) return { ...decoy }; // Same subject is not the receipt ID.
      }
      return read(cid);
    });
    sdk.mini.ui.toast.mockClear();
    try {
      await mount(TEAM);
      await click(btn("New"));
      const dialog = () => need(host.querySelector('[role="dialog"][aria-label="New conversation"]'));
      const kind = [...dialog().querySelectorAll('[role="radio"]')].find(item => item.textContent?.trim() === "Mail");
      await click(kind);
      await type(need(dialog().querySelector<HTMLInputElement>("#tb-in-new-to")), PRIYA);
      const label = [...dialog().querySelectorAll<HTMLLabelElement>("label")].find(el => el.textContent === "Subject");
      const subj = need(document.getElementById(need(label).htmlFor)) as HTMLInputElement;
      await type(subj, subject);
      await type(need(dialog().querySelector<HTMLTextAreaElement>("textarea")), body);
      const old = need(btn("Send mail"));
      await click(old);
      expect(sent).toHaveBeenCalledExactlyOnceWith({ to:[PRIYA], subject, body });

      if (scenario === "refused") {
        expect(host.textContent).toContain("Fixture refused this mail");
        expect(dialog().querySelector("textarea")?.value).toBe(body);
        expect(btn("Send mail")?.disabled).toBe(false);
        expect(get).not.toHaveBeenCalled();
      } else if (scenario === "queued") {
        expect(host.querySelector('[role="dialog"][aria-label="New conversation"]')).toBeNull();
        expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Your mail waits to be sent. It goes out once the portal can be reached.");
        expect(get).not.toHaveBeenCalled();
      } else {
        await act(() => old.click());
        expect(sent).toHaveBeenCalledTimes(1);
        expect(fake.hist[sentId]).toHaveLength(1);
        expect(host.textContent).toContain("Mail was sent");
        expect(btn("Send mail")).toBeUndefined();
        const retry = need(btn("Open sent conversation"));
        if (scenario === "recover") {
          // One deliberate retry does not accept a different conversation or open a second request before repaint.
          await act(() => { retry.click(); retry.click(); });
          await flush();
          expect(get.mock.calls).toEqual([[sentId], [sentId]]);
          expect(fake.read).toEqual([]);
          expect(host.textContent).not.toContain("Another message with the same subject");
          await click(btn("Open sent conversation"));
          await vi.waitFor(() => expect(host.querySelector(".tb-in-items")?.textContent).toContain(body));
          expect(get.mock.calls).toEqual([[sentId], [sentId], [sentId], [sentId]]); // Last is the ordinary opened thread.
          expect(fake.read.every(row => row.conversation === sentId)).toBe(true);
        } else if (scenario === "keyboard retry") {
          await focus(retry);
          await click(retry);
          expect(btn("Opening")).toBe(retry);
          expect(retry.disabled).toBe(false);
          expect(retry.getAttribute("aria-disabled")).toBe("true");
          expect(retry.getAttribute("aria-busy")).toBe("true");
          expect(document.activeElement).toBe(retry);
          await click(retry);
          expect(get.mock.calls).toEqual([[sentId], [sentId]]);
          await act(async () => { releaseRetry(); await heldRetry; });
          await vi.waitFor(() => expect(host.textContent).toContain("Temporary read failure on deliberate retry"));
          expect(document.activeElement).toBe(retry);
          expect(retry.hasAttribute("aria-disabled")).toBe(false);
          const heldEnter = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
          expect(retry.dispatchEvent(heldEnter)).toBe(false);
          await click(retry);
          await vi.waitFor(() => expect(host.querySelector(".tb-in-items")?.textContent).toContain(body));
          expect(get.mock.calls).toEqual([[sentId], [sentId], [sentId], [sentId]]);
        } else {
          if (scenario === "close") await click(btn("Close"));
          else await mount({ ...TEAM, workspace:"acct/ws2" });
          await click(retry);
          expect(get.mock.calls).toEqual([[sentId]]);
          expect(fake.read).toEqual([]);
        }
        expect(sent).toHaveBeenCalledTimes(1);
        expect(fake.hist[sentId]).toHaveLength(1);
      }
      expect(fake.sent).toEqual([]); // No thread-send fallback.
    } finally {
      releaseRetry();
      get.mockRestore();
      sent.mockReset();
    }
  },
);

it.each(["before sending", "while sending"] as const)("does not use a retired New conversation sheet %s", async timing => {
  seedTeam();
  let finish = () => {};
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const create = sdk.mini.messages.create;
  const send = vi.spyOn(sdk.mini.messages, "create").mockImplementation(async input => { await pending; return create(input); });
  const title = () => need(host.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]'));
  const start = async (name: string) => {
    await click(btn("New"));
    await click(tab("Channel"));
    await type(title(), name);
  };
  try {
    await mount(TEAM);
    await start("Earlier channel");
    const previous = need(btn("Create channel"));
    if (timing === "while sending") {
      await act(() => previous.click());
      expect(send).toHaveBeenCalledTimes(1);
      await click(btn("Cancel"));
      await start("New draft stays open");
      await act(async () => { finish(); await pending; });
      await flush();
      expect(title().value).toBe("New draft stays open");
      expect(rows().some(row => row.getAttribute("aria-current") === "true" && row.textContent?.includes("Earlier channel"))).toBe(false);
      expect(fake.created).toHaveLength(1);
    } else {
      await act(() => { need(btn("Cancel")).click(); previous.click(); });
      expect(send).not.toHaveBeenCalled();
    }
  } finally { finish(); send.mockRestore(); }
});

it("keeps the next conversation and its draft when an earlier channel leave settles", async () => {
  seedTeam();
  let resolveLeave: () => void = () => { throw new Error("Leave was not requested"); };
  const members = vi.fn((_change?: { remove?: string[] }) => new Promise<typeof fake.convs[number]>(resolve => {
    const channel = need(fake.convs.find(item => item.id === "c1"));
    resolveLeave = () => {
      fake.convs = fake.convs.filter(item => item.id !== "c1");
      resolve({ ...channel, mine: [], members: [PRIYA] });
    };
  }));
  const open = sdk.mini.messages.open;
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => ({
    ...open(id), ...(id === "c1" ? { members } : {}),
  }));
  const inside = (scope: ParentNode, label: string) =>
    need([...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label));
  try {
    await mount(TEAM);
    await click(need(rows()[0]));
    await click(btn("Members"));
    const sheet = need(host.querySelector('[role="dialog"][aria-label="Members"]'));
    await click(inside(sheet, "Leave"));
    const confirm = need(host.querySelector('[role="dialog"][aria-label="Leave this channel?"]'));
    await click(inside(confirm, "Leave"));
    expect(members).toHaveBeenCalledExactlyOnceWith({ remove: [ME] });
    await click(need(sheet.querySelector('button[aria-label="Close"]')));
    await click(need(rows()[1]));
    const draft = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    await type(draft, "Unsent response in the next conversation");
    await act(() => resolveLeave());
    await flush();
    expect(host.querySelector('textarea[aria-label="Message"]')).toBe(draft);
    expect(draft.value).toBe("Unsent response in the next conversation");
    expect(rows().some(row => row.textContent?.includes("design"))).toBe(false);
    expect(fake.sent).toEqual([]);
  } finally { spy.mockRestore(); }
});

it.each(["draft", "mention menu"] as const)("keeps Alt+Enter from acting as plain Enter in a Board reply: %s", async scenario => {
  seedTeam();
  await mount(TEAM);
  await click(rows().find(row => row.dataset.conversation === "c2"));
  const box = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
  await focus(box);
  const wording = scenario === "mention menu" ? "For @Pri" : "A private draft";
  await type(box, wording);
  expect(box.getAttribute("aria-expanded")).toBe(scenario === "mention menu" ? "true" : "false");
  const alt = new KeyboardEvent("keydown", { key:"Enter", altKey:true, bubbles:true, cancelable:true });
  await act(() => { box.dispatchEvent(alt); });
  await flush();
  expect.soft(alt.defaultPrevented).toBe(false);
  expect.soft(box.value).toBe(wording);
  expect(fake.sent).toEqual([]);
  if (scenario === "mention menu") {
    await key(box, "Enter");
    await flush();
    expect(box.value).toBe("For @Priya Raman ");
    expect(fake.sent).toEqual([]);
  }
  await key(box, "Enter");
  await flush();
  expect(fake.sent).toEqual([{ conversation:"c2", body:scenario === "mention menu" ? "For @{user:usr_priya}" : wording }]);
});

it.each(["body", "subject"] as const)("waits for composed %s text before sending an existing Inbox reply", async field => {
  seedTeam();
  const send = vi.fn();
  const open = sdk.mini.messages.open;
  const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
    const conversation = open(id);
    return { ...conversation, send: async message => { send(message); return conversation.send(message); } };
  });
  try {
    await mount(TEAM);
    await click(need(rows()[field === "body" ? 0 : 2]));
    const message = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    const input = field === "body" ? message : need(host.querySelector<HTMLInputElement>('input[aria-label="Subject"]'));
    if (field === "subject") await type(message, "Reply body");
    const form = need(message.closest("form"));
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "候補";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { btn("Send")?.click(); submit(); });
    expect(send).not.toHaveBeenCalled();
    await act(() => {
      input.value = "確認済み";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await act(() => { submit(); submit(); });
    expect(send).toHaveBeenCalledExactlyOnceWith(field === "body" ? { body: "確認済み" } : { body: "Reply body", subject: "確認済み" });
  } finally { spy.mockRestore(); }
});

it("only resolves confirmed Mail mentions using the exact current local member names", async () => {
  seedTeam();
  const mail = need(fake.convs.find(c => c.id === "c3"));
  const name = "Priya Raman";
  const raw = `Check @{${PRIYA}} before Friday. Keep plain @Priya, reply@example.invalid, @{user:missing}, and @{user:incomplete`;
  const shown = raw.replace(`@{${PRIYA}}`, `@${name}`);
  const older = mail.last as { id: string; from: string; seq: number; at: number; subject: string; preview: string };
  mail.members = [ME, PRIYA, "user:missing"];
  mail.last = { ...older, preview: raw };
  const sameTitle = conv({ id: "same-title-mail", kind: "mail", title: "Launch", head: 1, members: [ME],
    last: { ...older, id: "decoy-m1", preview: raw } });
  fake.hist.c3 = [msg("c3", 1, PRIYA, raw)];
  fake.convs.push(sameTitle);
  await mount(TEAM);
  const row = need(rows().find(el => el.dataset.conversation === "c3"));
  const decoy = need(rows().find(el => el.dataset.conversation === "same-title-mail"));
  expect(row.querySelector(".tb-in-line")?.textContent).toContain(shown);
  expect(row.getAttribute("aria-label")).toContain(shown);
  expect(decoy.querySelector(".tb-in-line")?.textContent).toContain(raw);
  expect(decoy.getAttribute("aria-label")).toContain(raw);
  const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
  await type(search, "before Friday");
  expect(rows()).toHaveLength(0); // Preview text is not added to search.
  await type(search, "");
  await click(rows().find(el => el.dataset.conversation === "c3"));
  expect(host.querySelector(`button[aria-label="@${name}: message ${name}"]`)).not.toBeNull();
  expect(fake.sent).toEqual([]);
  expect(fake.created).toEqual([]);
});

it("preserves same-head mail previews on failure and refreshes newer heads without showing old excerpts", async () => {
  seedTeam();
  const first = need(fake.convs[2]);
  const last = first.last as { seq: number; preview: string };
  const mailboxRow = { ...first, last };
  delete first.last;
  const summaries = vi.spyOn(sdk.mini.messages.mail, "inbox").mockImplementationOnce(async () => [mailboxRow] as never[]);
  try {
    await mount(TEAM);
    const mail = () => need(rows().find(row => row.textContent?.includes("Launch")));
    expect(mail().textContent).toContain("Dates attached");

    summaries.mockRejectedValueOnce(new Error("Mailbox temporarily unavailable"));
    await emitHost("visibility", true);
    await vi.waitFor(() => expect(host.textContent).toContain("Could not load mail previews"));
    expect(mail().textContent).toContain("Dates attached");
    expect(rowTitles()).toEqual(["# design", "Priya Raman", "Launch"]);

    fake.convs[2] = { ...first, head: 2 };
    summaries.mockRejectedValueOnce(new Error("Mailbox still unavailable"));
    await click(btn("Try again"));
    await vi.waitFor(() => expect(host.textContent).toContain("Mailbox still unavailable"));
    expect(mail().textContent).not.toContain("Dates attached");

    summaries.mockImplementationOnce(async () => [{ ...mailboxRow, head: 2, last: { ...last, seq: 2, preview: "New agenda" } }] as never[]);
    const retry = need(btn("Try again"));
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(mail().textContent).toContain("New agenda"));
    expect(host.textContent).not.toContain("Could not load mail previews");
    expect(summaries).toHaveBeenCalledTimes(4);
    expect(fake.sent).toEqual([]);
    expect(fake.created).toEqual([]);
  } finally { summaries.mockRestore(); }
});

it.each([{ cursor: 1, unread: 3 }, { cursor: 3, unread: 1 }])(
  "keeps a teammate's newer message when an older conversation list finishes with reader cursor $cursor",
  async ({ cursor, unread }) => {
    seedTeam();
    const cid = "c1";
    const latest = msg(cid, 4, PRIYA, "The rollout review is ready", 8_000);
    const first = need(fake.convs[0]);
    const historical = [{ ...first, title: "design reviews", mine: [{ address: ME, readSeq: cursor, unread: 3 - cursor }] },
      need(fake.convs[2])];
    const read = vi.spyOn(sdk.mini.messages, "conversations");
    let settle = () => {};
    const held = new Promise<typeof fake.convs>(resolve => { settle = () => resolve(historical); });
    const row = () => need(rows().find(element => element.dataset.conversation === cid));
    try {
      await mount(TEAM);
      await vi.waitFor(() => expect(row().textContent).toContain("Thoughts?"));
      read.mockReturnValueOnce(held);
      await emitHost("visibility", true);
      expect(read).toHaveBeenCalledTimes(2);
      await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: cid, seq: 4, message: latest } });
      expect(row().textContent).toContain(latest.body);
      expect(row().getAttribute("aria-label")).toContain("3 unread");
      await act(async () => { settle(); await held; });
      await vi.waitFor(() => expect(row().textContent).toContain("design reviews"));
      expect.soft(row().textContent).toContain(latest.body);
      expect.soft(row().getAttribute("aria-label")).toContain(`${unread} unread`);
      expect(rows().find(element => element.dataset.conversation === "c2")).toBeUndefined();
      expect(read).toHaveBeenCalledTimes(2);
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
    } finally { settle(); read.mockRestore(); }
  },
);

it.each(["Escape", "header Close", "backdrop", "explicit Cancel", "clean header Close"] as const)(
  "preserves an unsent New Mail draft on passive dismissal: %s", async gesture => {
    seedTeam();
    const send = sdk.mini.messages.mail.send;
    send.mockReset();
    try {
      await mount(TEAM);
      await click(btn("New"));
      const dialog = () => host.querySelector<HTMLElement>('[role="dialog"][aria-label="New conversation"]');
      const editor = need(dialog());
      await click([...editor.querySelectorAll('[role="radio"]')].find(item => item.textContent?.trim() === "Mail"));
      const recipient = need(editor.querySelector<HTMLInputElement>("#tb-in-new-to"));
      const label = need([...editor.querySelectorAll<HTMLLabelElement>("label")].find(el => el.textContent === "Subject"));
      const subj = need(document.getElementById(label.htmlFor)) as HTMLInputElement;
      const body = need(editor.querySelector<HTMLTextAreaElement>("textarea"));
      const subject = "Next week's release review", wording = "  Review these exact release notes.  ";
      const staleSend = need(btn("Send mail"));
      if (gesture !== "clean header Close") {
        await type(recipient, PRIYA);
        await act(() => { recipient.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
        await type(subj, subject);
        body.value = wording;
      }
      const dismiss = () => {
        if (gesture === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        else if (gesture === "backdrop") (editor.previousElementSibling as HTMLElement | null)?.click();
        else if (gesture === "explicit Cancel") need(btn("Cancel")).click();
        else need(editor.querySelector<HTMLButtonElement>('button[aria-label="Close"]')).click();
      };
      await act(() => {
        if (gesture !== "clean header Close") body.dispatchEvent(new Event("input", { bubbles: true }));
        dismiss();
        staleSend.click();
      });
      expect(send).not.toHaveBeenCalled();
      expect(fake.created).toEqual([]);
      expect(fake.sent).toEqual([]);
      if (gesture === "explicit Cancel" || gesture === "clean header Close") {
        expect(dialog()).toBeNull();
        return;
      }
      expect(dialog()).toBe(editor);
      const review = () => host.querySelector('[role="alertdialog"][aria-label="Discard this mail draft?"]');
      expect(review()).not.toBeNull();
      const keep = need(btn("Keep editing")), oldDiscard = need(btn("Discard mail draft"));
      await act(() => { keep.click(); oldDiscard.click(); });

      expect(review()).toBeNull();
      expect(dialog()).toBe(editor);
      expect(subj.value).toBe(subject);
      expect(body.value).toBe(wording);
      expect(editor.querySelector(`[title="${PRIYA}"]`)?.textContent).toContain("Priya");
      expect(send).not.toHaveBeenCalled();

      await act(dismiss);
      expect(review()).not.toBeNull();
      await click(btn("Discard mail draft"));
      expect(dialog()).toBeNull();
      expect(send).not.toHaveBeenCalled();
      expect(fake.created).toEqual([]);
      expect(fake.sent).toEqual([]);
    } finally { send.mockReset(); }
  },
);

it("locks new Mail wording and To until the exact first send settles, then restores editing after refusal", async () => {
  seedTeam();
  const send = sdk.mini.messages.mail.send;
  let refuse: (reason: Error) => void = () => {};
  const pending = new Promise<never>((_, reject) => { refuse = reject; });
  send.mockReset().mockReturnValueOnce(pending);
  const subject = "Release notes for review", body = "Check the rollout summary";
  try {
    await mount(TEAM);
    await click(btn("New"));
    const dialog = need(host.querySelector('[role="dialog"][aria-label="New conversation"]'));
    await click([...dialog.querySelectorAll('[role="radio"]')].find(item => item.textContent?.trim() === "Mail"));
    const to = need(dialog.querySelector<HTMLInputElement>("#tb-in-new-to"));
    await type(to, PRIYA);
    await key(to, "Enter");
    const remove = need(dialog.querySelector<HTMLButtonElement>(".tb-in-chip-x"));
    const subjectLabel = need([...dialog.querySelectorAll("label")].find(el => el.textContent === "Subject"));
    const subj = need(document.getElementById(subjectLabel.htmlFor)) as HTMLInputElement;
    const message = need(dialog.querySelector<HTMLTextAreaElement>("textarea"));
    await type(subj, subject);
    await type(message, body);

    const onSend = need(btn("Send mail"));
    await act(() => {
      onSend.click();
      remove.dispatchEvent(new MouseEvent("click", { bubbles:true }));
      to.value = "user:usr_other";
      to.dispatchEvent(new Event("input", { bubbles:true }));
      to.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true, cancelable:true }));
      // Key/paste input may already be queued before the pending controls repaint.
      subj.value = "Edits from the same turn";
      subj.dispatchEvent(new Event("input", { bubbles:true }));
      message.value = "Unsent second message";
      message.dispatchEvent(new Event("input", { bubbles:true }));
    });
    expect(send).toHaveBeenCalledExactlyOnceWith({ to:[PRIYA], subject, body });
    expect.soft(to.disabled).toBe(true);
    expect.soft(remove.disabled).toBe(true);
    expect.soft(dialog.querySelector<HTMLSpanElement>(".tb-in-chip")?.title).toBe(PRIYA);
    expect.soft(subj.disabled).toBe(true);
    expect.soft(message.disabled).toBe(true);
    expect(need(btn("Working…")).disabled).toBe(true);
    await act(async () => { refuse(new Error("Fixture could not send the mail")); await pending.catch(() => {}); });

    expect(host.textContent).toContain("Fixture could not send the mail");
    expect.soft(subj.value).toBe(subject);
    expect.soft(message.value).toBe(body);
    expect(to.disabled).toBe(false);
    expect(remove.disabled).toBe(false);
    expect(to.value).toBe("");
    expect(subj.disabled).toBe(false);
    expect(message.disabled).toBe(false);
    await click(remove);
    await type(to, "user:usr_other");
    await key(to, "Enter");
    expect(dialog.querySelector<HTMLSpanElement>(".tb-in-chip")?.title).toBe("user:usr_other");
    await type(message, "A deliberate edit after refusal");
    expect(message.value).toBe("A deliberate edit after refusal");
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    refuse(new Error("Fixture finished"));
    await pending.catch(() => {});
    send.mockReset();
  }
});

it.each(["finished edits before repaint", "subject composition", "message composition"] as const)(
  "uses only the latest finished wording for the first Team Board mail: %s", async mode => {
    seedTeam();
    const send = sdk.mini.messages.mail.send;
    send.mockReset().mockRejectedValue(new Error("Fixture first send refused"));
    try {
      await mount(TEAM);
      await click(btn("New"));
      const dialog = need(host.querySelector('[role="dialog"][aria-label="New conversation"]'));
      await click([...dialog.querySelectorAll('[role="radio"]')].find(item => item.textContent?.trim() === "Mail"));
      await type(need(dialog.querySelector<HTMLInputElement>("#tb-in-new-to")), PRIYA);
      const subjectLabel = need([...dialog.querySelectorAll("label")].find(el => el.textContent === "Subject"));
      const subj = need(document.getElementById(subjectLabel.htmlFor)) as HTMLInputElement;
      const message = need(dialog.querySelector<HTMLTextAreaElement>("textarea"));
      await type(subj, "Earlier subject");
      await type(message, "Earlier body");
      const submit = need(btn("Send mail"));
      const finishField = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const subject = "設計レビュー", body = "The design revision is ready.";
      if (mode === "finished edits before repaint") {
        await act(async () => { finishField(subj, subject); finishField(message, body); submit.click(); });
      } else {
        const field = mode === "subject composition" ? subj : message;
        await act(() => {
          field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          finishField(field, "候補");
          submit.click();
        });
        expect(send).not.toHaveBeenCalled();
        expect(submit.disabled).toBe(true);
        expect(field.value).toBe("候補");
        await act(() => {
          field.value = field === subj ? subject : body;
          field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
          finishField(field === subj ? message : subj, field === subj ? body : subject);
        });
        await click(submit);
      }
      await flush();
      expect(send).toHaveBeenCalledExactlyOnceWith({ to: [PRIYA], subject, body });
      expect(subj.value).toBe(subject);
      expect(message.value).toBe(body);
      expect(host.textContent).toContain("Fixture first send refused");
      expect(fake.sent).toEqual([]);
    } finally { send.mockReset(); }
  },
);

it("does not make an acknowledged Team Board message unread again when an older same-head list settles", async () => {
  seedTeam();
  const channel = need(fake.convs[0]);
  const sibling = { ...need(fake.convs[1]), mine: [{ address: ME, readSeq: 0, unread: 1 }] };
  fake.convs[1] = sibling;
  const historical = [{ ...channel, title: "Design review renamed" }, sibling, need(fake.convs[2])];
  let release!: (value: typeof fake.convs) => void;
  const held = new Promise<typeof fake.convs>(resolve => { release = resolve; });
  const list = vi.spyOn(sdk.mini.messages, "conversations");
  const hidden = vi.spyOn(document, "visibilityState", "get");
  const row = (id: string) => need(rows().find(button => button.dataset.conversation === id));
  try {
    await mount(TEAM);
    expect(row("c1").getAttribute("aria-label")).toContain("2 unread");
    list.mockReturnValueOnce(held);
    await emitHost("visibility", true);
    expect(list).toHaveBeenCalledTimes(2);

    await click(row("c1"));
    expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }]);
    expect(row("c1").getAttribute("data-unread")).toBeNull();
    await act(async () => { release(historical); await held; });
    await vi.waitFor(() => expect(row("c1").textContent).toContain("Design review renamed"));
    expect(row("c1").getAttribute("data-unread")).toBeNull();
    expect(row("c2").getAttribute("aria-label")).toContain("1 unread");

    hidden.mockReturnValue("hidden");
    const latest = msg("c1", 4, PRIYA, "A new teammate reply after the read", 8_000);
    await act(() => sdk.emitMsg("c1", latest));
    await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c1", seq: 4, message: latest } });
    expect(row("c1").getAttribute("aria-label")).toContain("1 unread");
    expect(row("c1").textContent).toContain(latest.body);
    expect(row("c2").getAttribute("aria-label")).toContain("1 unread");
    expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }]);
    expect(list).toHaveBeenCalledTimes(2);
    expect(fake.sent).toEqual([]);
  } finally {
    release(historical);
    list.mockRestore();
    hidden.mockRestore();
  }
});

it.each(["reading earlier messages", "following latest"] as const)(
  "acknowledges new Team Board Inbox messages only when visible: %s", async (mode) => {
    seedTeam();
    await mount(TEAM);
    const row = () => need(host.querySelector<HTMLButtonElement>('[data-conversation="c1"]'));
    await click(row());
    expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }]);
    const log = need(host.querySelector<HTMLElement>('[role="log"]'));
    let height = 1000;
    Object.defineProperties(log, { scrollHeight: { get: () => height }, clientHeight: { value: 200 } });
    const scroll = (top: number) => act(() => { log.scrollTop = top; log.dispatchEvent(new Event("scroll")); });
    await scroll(mode === "reading earlier messages" ? 300 : 800);
    height = 1200;
    const latest = msg("c1", 4, PRIYA, "New review is ready", 5_000);
    await act(async () => {
      for (const callback of fake.host.get("portal.message.created") ?? []) {
        callback({ account: "acct", orgId: "org1", data: { conversation: "c1", seq: 4, message: latest } });
      }
      sdk.emitMsg("c1", latest);
    });
    expect(log.textContent).toContain("New review is ready");
    if (mode === "reading earlier messages") {
      expect(log.scrollTop).toBe(300);
      expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }]);
      expect(row().getAttribute("aria-label")).toContain("1 unread");
      await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }]);
      await scroll(1000);
    }
    expect(fake.read).toEqual([{ conversation: "c1", seq: 3 }, { conversation: "c1", seq: 4 }]);
    await vi.waitFor(() => expect(row().getAttribute("data-unread")).toBeNull());
    await scroll(1000);
    expect(fake.read).toHaveLength(2);
    expect(fake.sent).toEqual([]);
  },
);

it.each(["newer Search focus", "newer message log focus", "Message focus retained", "focused Send button"] as const)(
  "keeps keyboard focus predictable when an existing Team Board reply settles: %s", async mode => {
    seedTeam();
    let release = () => {};
    const pending = new Promise<void>(resolve => { release = resolve; });
    const sent = vi.fn();
    const open = sdk.mini.messages.open;
    const spy = vi.spyOn(sdk.mini.messages, "open").mockImplementation(id => {
      const handle = open(id);
      return { ...handle, send: async message => { sent(id, message); await pending; return handle.send(message); } };
    });
    try {
      await mount(TEAM);
      await click(host.querySelector('[data-conversation="c1"]'));
      const message = need(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
      const original = "The updated review is ready";
      await type(message, original);
      if (mode === "focused Send button") {
        const sendButton = need(btn("Send"));
        await focus(sendButton);
        await click(sendButton);
        expect(document.activeElement).toBe(message);
      } else {
        await focus(message);
        await key(message, "Enter");
      }
      expect(sent).toHaveBeenCalledExactlyOnceWith("c1", { body: original });
      expect(message.value).toBe(original);
      const intendedFocus = mode === "newer Search focus" ? need(host.querySelector<HTMLInputElement>('input[type="search"]'))
        : mode === "newer message log focus" ? need(host.querySelector<HTMLElement>('[role="log"]')) : message;
      await focus(intendedFocus);
      expect(document.activeElement).toBe(intendedFocus);
      await act(async () => { release(); await pending; });
      await vi.waitFor(() => expect(message.value).toBe(""));
      expect(document.activeElement).toBe(intendedFocus);
      expect(fake.sent).toEqual([{ conversation: "c1", body: original }]);
      expect(sent).toHaveBeenCalledTimes(1);
    } finally {
      release();
      spy.mockRestore();
    }
  },
);

it.each(["Channel", "Direct message"] as const)(
  "ignores an old New Conversation footer after switching away from %s", async from => {
    seedTeam();
    await mount(TEAM);
    await click(btn("New"));
    await click(tab(from));
    const to = from === "Channel" ? "Direct message" : "Channel";
    const footer = (kind: typeof from) => need([...host.querySelectorAll<HTMLButtonElement>('[role="dialog"][aria-label="New conversation"] button')]
      .find(button => button.textContent?.trim() === (kind === "Channel" ? "Create channel" : "Message")));
    const prepare = async (kind: typeof from) => {
      if (kind === "Channel") await type(need(host.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')), "Release planning");
      else {
        const member = need(host.querySelector<HTMLInputElement>("#tb-in-new-dm"));
        await focus(member);
        await type(member, "Pri");
        await key(member, "Enter");
      }
    };
    await prepare(from);
    const retired = footer(from);
    const next = need(tab(to));
    await act(async () => {
      (next as HTMLElement).click();
      retired.click();
    });

    expect(fake.created).toEqual([]);
    expect(sdk.mini.messages.mail.send).not.toHaveBeenCalled();
    expect(next.getAttribute("aria-checked")).toBe("true");
    await prepare(to);
    await click(footer(to));
    expect(fake.created).toEqual([to === "Channel"
      ? { kind: "channel", title: "Release planning", scope: { kind: "workspace", id: "ws1" }, members: [] }
      : { kind: "dm", members: [PRIYA] }]);
    expect(fake.sent).toEqual([]);
    expect(sdk.mini.messages.mail.send).not.toHaveBeenCalled();
  },
);

it.each([
  { from: "Channel", next: "Direct message", response: "refused", submit: "Create channel" },
  { from: "Direct message", next: "Channel", response: "confirmed", submit: "Message" },
] as const)("keeps the submitted $from selected while conversation creation is pending", async mode => {
  seedTeam();
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const create = sdk.mini.messages.create;
  const spy = vi.spyOn(sdk.mini.messages, "create").mockImplementation(async draft => {
    await held;
    if (mode.response === "refused") throw new Error("Fixture conversation creation refused");
    return create(draft);
  });
  try {
    await mount(TEAM);
    await click(btn("New"));
    await click(tab(mode.from));
    const first = need(tab(mode.from));
    const next = need(tab(mode.next)) as HTMLElement;
    const title = "Website launch";
    if (mode.from === "Channel") await type(need(host.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')), title);
    else {
      const to = need(host.querySelector<HTMLInputElement>("#tb-in-new-dm"));
      await focus(to);
      await type(to, "Pri");
      await key(to, "Enter");
    }
    const submit = need(btn(mode.submit));
    await act(async () => { submit.click(); next.click(); });
    expect(spy).toHaveBeenCalledExactlyOnceWith(mode.from === "Channel"
      ? { kind: "channel", title, scope: { kind: "workspace", id: "ws1" }, members: [] }
      : { kind: "dm", members: [PRIYA] });
    expect(first.getAttribute("aria-checked")).toBe("true");
    expect(next.closest("fieldset")?.disabled).toBe(true);
    await act(() => next.click());
    expect(first.getAttribute("aria-checked")).toBe("true");
    expect(fake.created).toEqual([]);

    await act(async () => { release(); await held; });
    if (mode.response === "refused") {
      await vi.waitFor(() => expect(host.textContent).toContain("Fixture conversation creation refused"));
      expect(next.closest("fieldset")?.disabled).toBe(false);
      expect(host.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')?.value).toBe(title);
      await click(next);
      expect(next.getAttribute("aria-checked")).toBe("true");
      expect(fake.created).toEqual([]);
    } else {
      await vi.waitFor(() => expect(host.querySelector('[role="dialog"][aria-label="New conversation"]')).toBeNull());
      expect(fake.created).toEqual([{ kind: "dm", members: [PRIYA] }]);
    }
    expect(spy).toHaveBeenCalledTimes(1);
    expect(fake.sent).toEqual([]);
  } finally {
    release();
    spy.mockRestore();
  }
});

describe("calm inbox", () => {
  const primaries = () => [...document.querySelectorAll<HTMLButtonElement>("button.btn.primary")].map((b) => b.textContent?.trim());

  it("an empty inbox has one primary, New conversation, and no kind switch", async () => {
    fake.identity = { account: "acct", org: "org1", personal: false, self: { id: "usr_me", name: "Vinny Kumar" } };
    await mount(TEAM);
    expect(document.body.textContent).toContain("No conversations yet");
    expect(primaries()).toEqual(["New conversation"]);
    // One button for one thing: the header's New comes back with the first conversation.
    expect([...host.querySelectorAll("button")].filter((b) => /^New/.test(b.textContent ?? "")).map((b) => b.textContent)).toEqual(["New conversation"]);
    expect(tab("Channels")).toBeUndefined();
    await click(need(btn("New conversation")));
    expect(host.querySelector('[role="dialog"][aria-label="New conversation"]')).not.toBeNull();
  });

  it("shows the kind switch only once two kinds of conversation exist", async () => {
    seedTeam();
    fake.convs = fake.convs.filter((c) => c.kind === "channel");
    await mount(TEAM);
    expect(rowTitles()).toEqual(["# design"]);
    expect(tab("Channels")).toBeUndefined();
    render(null, host);
    seedTeam();
    await mount(TEAM);
    expect(tab("Channels")).toBeDefined();
  });

  it("the thread placeholder points at New instead of repeating it, and an open thread says who the channel is for", async () => {
    seedTeam();
    fake.convs = [conv({ id: "c1", kind: "channel", title: "design", scope: { kind: "workspace", id: "ws1" }, head: 3, lastAt: 3_000 })];
    await mount(TEAM);
    const empty = need(host.querySelector(".tb-in-thread-empty"));
    expect(empty.textContent).toContain("start one with New");
    expect(empty.querySelector("button")).toBeNull();
    await click(need(rows()[0]));
    await vi.waitFor(() => expect(host.querySelector(".tb-in-thread-sub")?.textContent).toContain("Everyone in the workspace"));
    expect(host.querySelector(".tb-in-thread-sub")?.textContent).not.toContain("· workspace");
  });
});

it("hides an older Mail preview while the latest live message is only known by its sequence", async () => {
  seedTeam();
  const initial = need(fake.convs[2]);
  const firstPreview = initial.last as { id: string; seq: number; from: string; at: number; preview: string; subject: string };
  delete initial.last;
  const fresh = msg("c3", 2, PRIYA, "Friday instead", 10_000);
  const nextPreview = { ...firstPreview, id: fresh.id, seq: fresh.seq, at: fresh.at, preview: fresh.body };
  let hold: ((rows: never[]) => void) | undefined;
  const mailbox = vi.spyOn(sdk.mini.messages.mail, "inbox")
    .mockResolvedValueOnce([{ ...initial, last: firstPreview }] as never[])
    .mockImplementationOnce(() => new Promise(resolve => { hold = resolve; }));
  const conversations = vi.spyOn(sdk.mini.messages, "conversations");
  const mail = () => need(rows().find(row => row.dataset.conversation === "c3"));
  const checkPreview = (body: string, shown: boolean) => {
    expect.soft(mail().textContent?.includes(body)).toBe(shown);
    expect.soft(mail().getAttribute("aria-label")?.includes(body)).toBe(shown);
  };
  try {
    await mount(TEAM);
    checkPreview(firstPreview.preview, true);
    fake.convs[2] = { ...initial, head: fresh.seq, lastAt: fresh.at };
    await emitHost("portal.message.created", { account:"acct", orgId:"org1", data:{ conversation:"c3", kind:"mail", seq:fresh.seq } });

    await vi.waitFor(() => expect(hold).toBeTypeOf("function"));
    checkPreview(firstPreview.preview, false);
    checkPreview(fresh.body, false);
    expect(rows()[0]).toBe(mail());

    await act(async () => { need(hold)([{ ...fake.convs[2], last: nextPreview }] as never[]); });
    await vi.waitFor(() => expect(mail().textContent).toContain(fresh.body));
    checkPreview(fresh.body, true);
    checkPreview(firstPreview.preview, false);
    expect(mailbox).toHaveBeenCalledTimes(2);
    expect(conversations).toHaveBeenCalledTimes(2);
    expect(fake.sent).toEqual([]);
    expect(fake.created).toEqual([]);
    expect(fake.read).toEqual([]);
  } finally {
    mailbox.mockRestore();
    conversations.mockRestore();
  }
});

it("preserves the exact focused Inbox button through a live reorder", async () => {
  seedTeam();
  await mount(TEAM);
  const row = need(rows().find(row => row.dataset.conversation === "c3"));
  const list = need(row.closest("ul"));
  const before = rows().map(item => item.dataset.conversation);
  expect(before.indexOf("c3")).toBeGreaterThan(0);
  const document = row.ownerDocument;
  const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const insert = list.insertBefore.bind(list);
  let lostFocus = 0;
  // Happy DOM doesn't blur a moved element like Chromium does. Simulate just that native boundary.
  const moves = vi.spyOn(list, "insertBefore").mockImplementation(<T extends Node,>(node: T, anchor: Node | null): T => {
    if (document.activeElement === row && node.contains(row)) {
      row.blur();
      lostFocus++;
    }
    return insert(node, anchor);
  });
  try {
    await focus(row as HTMLButtonElement);
    expect(document.activeElement).toBe(row);
    const message = msg("c3", 2, PRIYA, "The date moved", 9_000);
    await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c3", seq: message.seq, message } });
    await flush();
    expect(rows()[0]).toBe(row);
    expect(row.isConnected).toBe(true);
    expect(lostFocus).toBe(1);
    expect(document.activeElement).toBe(row);

    const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
    await focus(search);
    const next = msg("c2", 2, PRIYA, "A separate DM moved", 10_000);
    await emitHost("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c2", seq: next.seq, message: next } });
    await flush();
    expect(rows()[0]?.dataset.conversation).toBe("c2");
    expect(document.activeElement).toBe(search);
    expect(fake.created).toEqual([]);
    expect(fake.sent).toEqual([]);
    expect(fake.read).toEqual([]);
  } finally {
    moves.mockRestore();
    foreground.mockRestore();
  }
});

it("makes same-subject older-year Mail rows distinguishable before opening them", async () => {
  seedTeam();
  const year = new Date().getFullYear();
  const boundary = new Date(year, 0, 1).getTime();
  const stamp = (id: string, at: number) => conv({ id, kind: "mail", title: "Release update", head: 1, lastAt: at,
    mine: [{ address: ME, readSeq: 1, unread: 0 }],
    last: { id: `${id}-one`, seq: 1, from: PRIYA, at, preview: "Follow-up details", subject: "Release update" } });
  const earlier = new Date(year - 2, 11, 31, 23, 59).getTime(), previous = boundary - 60_000;
  fake.convs = [
    stamp("earlier", earlier), stamp("previous", previous), stamp("current", boundary),
    conv({ id: "direct", kind: "dm", head: 1, lastAt: previous, mine: [{ address: ME, readSeq: 1, unread: 0 }] }),
  ];
  fake.hist = { direct: [msg("direct", 1, PRIYA, "A direct update", previous)] };
  const get = vi.spyOn(sdk.mini.messages, "get");
  try {
    await mount(TEAM);
    expect(rows().map(row => row.dataset.conversation)).toEqual(["current", "previous", "direct", "earlier"]);
    const row = (id: string) => need(rows().find(button => button.dataset.conversation === id));
    const format = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });
    const compact = new Intl.DateTimeFormat(undefined, {
      day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    });
    for (const [id, at] of [["earlier", earlier], ["previous", previous]] as const) {
      const time = need(row(id).querySelector<HTMLTimeElement>("time"));
      expect(time.getAttribute("datetime")).toBe(new Date(at).toISOString());
      expect(time.textContent).toBe(compact.format(at));
      expect(time.title).toBe(format.format(at));
      expect(row(id).getAttribute("aria-label")).toContain(format.format(at));
      expect(row(id).getAttribute("aria-label")).toContain("Follow-up details");
    }
    expect(row("current").querySelector("time")).toBeNull();
    expect(row("direct").querySelector("time")).toBeNull();
    const date = new Date(previous);
    expect(row("direct").querySelector(".tb-in-time")?.textContent).toBe(date.toLocaleString([], {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    }));
    const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
    await type(search, "Release");
    expect(rows().map(button => button.dataset.conversation)).toEqual(["current", "previous", "earlier"]);
    expect(get).not.toHaveBeenCalled();
    expect(fake.read).toEqual([]);
    expect(fake.sent).toEqual([]);
  } finally { get.mockRestore(); }
});

it("distinguishes archived Mail years without adding a control or changing the current-year label", async () => {
  seedTeam();
  const year = new Date().getFullYear();
  const dates = [year - 2, year - 1, year].map(y => new Date(y, 0, 5, 13, 5).getTime());
  const noteAt = dates[1] + 60_000;
  fake.convs[2] = conv({ id: "c3", kind: "mail", title: "Launch", head: 4, lastAt: noteAt,
    mine: [{ address: ME, readSeq: 4, unread: 0 }] });
  fake.hist.c3 = [
    ...dates.map((at, i) => ({ ...msg("c3", i + 1, PRIYA, "Review notes", at), subject: "Launch" })),
    { ...msg("c3", 4, "system:federation", "", noteAt),
      notice: { code: "not_delivered", message: "c3-m2", to: [PRIYA], reasons: [{ to: PRIYA, code: "federation_denied" }] } },
  ];
  await mount(TEAM);
  await click(host.querySelector('[data-conversation="c3"]'));
  const time = (seq: number) => need(host.querySelector<HTMLTimeElement>(`[data-id="c3-m${seq}"] time`));
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });
  [...dates, noteAt].forEach((at, i) => {
    const stamp = time(i + 1);
    expect(stamp.getAttribute("datetime")).toBe(new Date(at).toISOString());
    expect(stamp.title).toBe(format.format(at));
    expect(stamp.querySelector(".sr-only")?.textContent).toBe(stamp.title);
    expect(stamp.hasAttribute("tabindex")).toBe(false);
  });
  expect(time(1).querySelector('[aria-hidden="true"]')?.textContent).not.toBe(time(2).querySelector('[aria-hidden="true"]')?.textContent);
  const today = new Date(dates[2]);
  const compact = today.toDateString() === new Date().toDateString()
    ? today.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : today.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  expect(time(3).querySelector('[aria-hidden="true"]')?.textContent).toBe(compact);
  expect(host.querySelector('[data-id="c3-m4"][role="note"] b')?.textContent).toBe("Portal");
  expect(fake.sent).toEqual([]);
  expect(fake.read).toEqual([]);
});

it.each(["keyboard", "keyboard and another failure", "newer focus", "pointer", "unfocused activation"] as const)(
  "keeps the exact Board thread reachable during its initial read retry: %s", async scenario => {
    seedTeam();
    const cid = "c3";
    const confirmed = need(fake.convs.find(row => row.id === cid));
    confirmed.mine = [{ address: ME, readSeq: 1, unread: 0 }];
    const get = sdk.mini.messages.get;
    let settle!: () => void;
    const reply = new Promise<Awaited<ReturnType<typeof get>>>((resolve, reject) => {
      settle = () => scenario === "keyboard and another failure" ? reject(new Error("Thread still unavailable")) : resolve(confirmed);
    });
    let opens = 0;
    const reads = vi.spyOn(sdk.mini.messages, "get").mockImplementation(id => {
      if (id !== cid) return get(id);
      opens++;
      return opens === 1 ? Promise.reject(new Error("Thread unavailable")) : reply;
    });
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount(TEAM);
      await click(need(rows().find(row => row.dataset.conversation === cid)));
      expect(host.textContent).toContain("Thread unavailable");
      const log = need(host.querySelector<HTMLDivElement>('[role="log"]'));
      const search = need(host.querySelector<HTMLInputElement>('input[type="search"]'));
      const retry = need(btn("Try again"));
      const keyboard = scenario !== "pointer" && scenario !== "unfocused activation";
      await focus(keyboard ? retry : search);
      await act(() => { retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: scenario === "pointer" ? 1 : 0 })); });
      expect(btn("Try again")).toBeUndefined();
      expect(log.textContent).toContain("Loading messages");
      expect.soft(document.activeElement === (keyboard ? log : search), "a keyboard retry keeps the exact log reachable").toBe(true);
      if (scenario === "newer focus") await focus(search);
      await act(async () => { settle(); await reply.catch(() => {}); });
      await vi.waitFor(() => {
        if (scenario === "keyboard and another failure") {
          expect(host.textContent).toContain("Thread still unavailable");
          expect(btn("Try again")).toBeTruthy();
        } else expect(log.textContent).toContain("Dates attached");
      });
      expect.soft(document.activeElement === (keyboard && scenario !== "newer focus" ? log : search), "completion never moves newer focus").toBe(true);
      expect(reads.mock.calls).toEqual([[cid], [cid]]);
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
      expect(fake.created).toEqual([]);
    } finally { foreground.mockRestore(); reads.mockRestore(); }
  },
);

it.each(["selected chip", "same-turn text", "same-turn blur", "first Escape in picker"] as const)(
  "reviews a Board New Mail draft when only the current To field is staged: %s", async scenario => {
    seedTeam();
    const send = sdk.mini.messages.mail.send;
    send.mockReset();
    try {
      await mount(TEAM);
      await click(btn("New"));
      const editor = need(host.querySelector<HTMLElement>('[role="dialog"][aria-label="New conversation"]'));
      await click([...editor.querySelectorAll('[role="radio"]')].find(item => item.textContent?.trim() === "Mail"));
      const recipient = need(editor.querySelector<HTMLInputElement>("#tb-in-new-to"));
      const headerClose = need(editor.querySelector<HTMLButtonElement>('button[aria-label="Close"]'));
      const review = () => host.querySelector('[role="alertdialog"][aria-label="Discard this mail draft?"]');
      const heading = () => host.querySelector('[role="dialog"][aria-label="New conversation"]');
      const input = (value: string) => { recipient.value = value; recipient.dispatchEvent(new Event("input", { bubbles: true })); };
      await focus(recipient);
      if (scenario === "selected chip") {
        await type(recipient, PRIYA);
        await key(recipient, "Enter");
        await act(() => headerClose.click());
      } else if (scenario === "same-turn text") {
        await act(() => { input("unfinished local address"); headerClose.click(); });
      } else if (scenario === "same-turn blur") {
        await act(() => { input(PRIYA); headerClose.focus(); headerClose.click(); });
      } else {
        await type(recipient, "Priya");
        expect(recipient.getAttribute("aria-expanded")).toBe("true");
        await key(recipient, "Escape");
        expect.soft(heading()).toBe(editor);
        expect.soft(review()).toBeNull();
        expect.soft(recipient.getAttribute("aria-expanded")).toBe("false");
        if (!heading()) return; // Stock closes before the picker receives Escape.
        await key(recipient, "Escape");
      }
      expect(heading()).toBe(editor);
      expect(review()).not.toBeNull();
      await click(btn("Keep editing"));
      expect(heading()).toBe(editor);
      expect(review()).toBeNull();
      expect(recipient.value).toBe(scenario === "same-turn text" ? "unfinished local address" : scenario === "first Escape in picker" ? "Priya" : "");
      expect(!!editor.querySelector(`[title="${PRIYA}"]`)).toBe(scenario === "selected chip" || scenario === "same-turn blur");
      expect(editor.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("");
      expect(send).not.toHaveBeenCalled();
      expect(fake.created).toEqual([]);
      expect(fake.read).toEqual([]);
      expect(fake.sent).toEqual([]);
      await click(headerClose);
      await click(btn("Discard mail draft"));
      expect(heading()).toBeNull();
      expect(send).not.toHaveBeenCalled();
    } finally { send.mockReset(); }
  },
);
