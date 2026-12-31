// @vitest-environment happy-dom
// Portal's Messages as a person meets it, over a fake `mini.messages`: the list (kinds, unread, previews, search), a thread
// (latest page, earlier pages, a bot's `via`, mentions, a send still waiting, the portal's "not delivered" line, read on view),
// live messages, the composer's @ suggestions and Enter to send, new DMs and mail (remote addresses only with federation on),
// the members panel, and a link to one message.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installFocusKeeper } from "./focusKeeper";
import { forgetUnsent } from "./unsent";
import type { Address, ChatMessage, Conversation, MailItem, Message } from "@mini/types";
import type { Session } from "./session";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

type Listener = (e: unknown) => void;
const world = vi.hoisted(() => ({
  convs: [] as any[],
  messages: {} as Record<string, any[]>,
  pending: {} as Record<string, unknown[]>,
  calls: [] as unknown[][],
  handles: [] as { id: string; emit: (m: unknown) => void; closed: boolean }[],
  listeners: new Map<string, Set<(e: unknown) => void>>(),
  outside: false,
  similarNames: false,
  equalNames: false,
  target: null as unknown,
  sendResult: null as null | ((body: any) => unknown),
  linkHistoryGate: null as Promise<void> | null,
  linkHistoryFailure: false,
  listError: null as null | Error,
  mailError: null as null | Error,
  blockedList: null as Promise<void> | null,
  previewGate: null as Promise<void> | null,
  nextPreview: null as (() => Promise<void>) | null,
  readMark: null as (() => Promise<void>) | null,
  createGate: null as Promise<void> | null,
  liveMessages: null as import("@mini/sdk").MiniMessages | null,
  /** Answers "Rename"; it gets the channel and the words. */
  onGet: null as null | ((id: string) => void),
  onRename: null as null | ((id: string, title: string, was?: string) => Promise<string>),
  /** Answers a read of who is on a project or workspace. */
  onPlace: null as null | ((kind: string, id: string) => Promise<Awaited<ReturnType<typeof import("./portal").scopeMembers>>>),
}));

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => world.liveMessages ? null : [
    { userId: "amy", name: "Amy", email: "amy@acme.test" },
    { userId: "bea", name: "Bea Lund", email: "bea@acme.test" },
    { userId: "cal", name: "Cal", email: "cal@acme.test" },
    ...(world.similarNames ? [{ userId: "cameron", name: "Cameron", email: "cameron@acme.test" }] : []),
    ...(world.equalNames ? [{ userId: "dana-first", name: "Dana", email: "dana.first@acme.test" },
      { userId: "dana-second", name: "Dana", email: "dana.second@acme.test" }] : []),
  ],
  renameChannel: async (_account: string, _org: string, id: string, title: string, was?: string) => world.onRename!(id, title, was),
  scopeMembers: async (kind: string, id: string) => (world.onPlace ?? (async () => []))(kind, id),
  orgFederation: async () => ({ portal: { enabled: world.outside, host: "acme.example" }, policy: { enabled: world.outside, allow: world.outside ? ["*"] : [], deny: [] }, canEdit: false }),
}));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  const call = (...a: unknown[]) => world.calls.push(a);
  const convOf = (id: string) => world.convs.find((c) => c.id === id);
  const messages: any = {
    async conversations() {
      call("conversations");
      const value = world.convs.map((c) => ({ ...c, last: undefined }));
      const blocked = world.blockedList;
      world.blockedList = null;
      if (blocked) await blocked;
      if (world.listError) throw world.listError;
      return value;
    },
    async get(id: string) { call("get", id); world.onGet?.(id); const c = convOf(id); if (c.title === "Confirmed mail with failed opening") throw new Error("Could not load conversation"); return { ...c, names: { "user:amy": "Amy", "user:bea": "Bea Lund", "user:cal": "Cal", "bot:bea/scout": "scout" } }; },
    async create(o: any) {
      call("create", o);
      await world.createGate;
      const c = { id: `new_${world.convs.length}`, org: "org1", kind: o.kind, title: o.title, scope: o.scope ? { ...o.scope } : { kind: "org", id: "org1" }, members: ["user:amy", ...o.members], createdBy: "amy", createdAt: 1, head: 0, lastAt: 9e12, mine: [{ address: "user:amy", readSeq: 0, unread: 0 }], unread: 0 };
      world.convs.push(c);
      return c;
    },
    open(id: string) {
      const handle = { id, closed: false, subs: new Set<Listener>(), emit(m: unknown) { handle.subs.forEach((cb) => cb(m)); } };
      world.handles.push(handle);
      return {
        id,
        async history(since?: number, limit?: number) {
          call("history", id, since, limit);
          if (id === "c1" && since === 0 && limit === 10) {
            await world.linkHistoryGate;
            if (world.linkHistoryFailure) throw new Error("Temporary history failure");
          }
          if (id === "c2" && since === 0 && limit === 1) await world.previewGate;
          if (id === "c2" && since === 1 && limit === 1) await world.nextPreview?.();
          const all = world.messages[id] ?? [];
          const page = since === undefined ? all.slice(-(limit ?? 200)) : all.filter((m) => m.seq > since).slice(0, limit ?? 200);
          return [...page, ...(world.pending[id] ?? [])];
        },
        async send(m: any) {
          call("send", id, m);
          if (world.sendResult) return world.sendResult(m);
          const c = convOf(id);
          const stored = { id: `s${Date.now()}`, conversation: id, seq: ++c.head, from: "user:amy", body: m.body, mentions: [], hops: 0, at: Date.now(), clientId: "k1", ...(m.subject ? { subject: m.subject } : {}) };
          world.messages[id] = [...(world.messages[id] ?? []), stored];
          return stored;
        },
        subscribe(type: string, cb: Listener) { if (type === "message") handle.subs.add(cb); return () => handle.subs.delete(cb); },
        async markRead(o: unknown) { call("markRead", id, o); await world.readMark?.(); },
        async members(o: any) {
          call("members", id, o);
          const c = convOf(id);
          c.members = [...new Set([...c.members, ...(o.add ?? [])])].filter((a: string) => !(o.remove ?? []).includes(a));
          return { ...c, names: { "user:amy": "Amy", "user:bea": "Bea Lund", "user:cal": "Cal" } };
        },
        close() { handle.closed = true; },
      };
    },
    mail: {
      async inbox() { call("inbox"); if (world.mailError) throw world.mailError; return world.convs.filter((c) => c.kind === "mail"); },
      async send(m: any) {
        call("mail.send", m);
        const c = await messages.create({ kind: "mail", title: m.subject, members: m.to });
        return { id: "mm", conversation: c.id, seq: 1, from: "user:amy", body: m.body, subject: m.subject, mentions: [], hops: 0, at: 1 };
      },
    },
    async pending() { return []; },
    async flush() {},
    at(t: unknown) { world.target = t; return messages; },
  };
  const mini = {
    get messages() { return world.liveMessages ?? messages; },
    context: { account: "acct", org: "org1", workspace: "acct/ws1" },
    on(type: string, cb: Listener) { const s = world.listeners.get(type) ?? new Set(); s.add(cb); world.listeners.set(type, s); return () => s.delete(cb); },
  };
  return { ...real, mini };
});

const me = "user:amy" as Address;
const stored = (conversation: string, seq: number, o: Partial<Message> = {}): Message => ({ id: `${conversation}-m${seq}`, conversation, seq, from: "user:bea" as Address, body: `message ${seq}`, mentions: [], hops: 0, at: Date.UTC(2026, 10, 19, 9, 0, seq), ...o } as Message);

function reset() {
  world.similarNames = false;
  world.equalNames = false;
  world.calls.length = 0; world.handles.length = 0; world.listeners.clear(); world.outside = false; world.target = null; world.sendResult = null; world.linkHistoryGate = null; world.linkHistoryFailure = false; world.listError = null; world.blockedList = null; world.previewGate = null; world.nextPreview = null; world.readMark = null; world.createGate = null; world.liveMessages = null; world.onPlace = null; world.onRename = null; world.onGet = null;
  world.convs = [
    { id: "c1", org: "org1", kind: "channel", title: "design", scope: { kind: "workspace", id: "ws1" }, members: ["user:amy", "user:bea", "user:cal", "bot:bea/scout"], createdBy: "amy", createdAt: 1, head: 60, lastAt: 3000, mine: [{ address: me, readSeq: 57, unread: 3 }], unread: 3 },
    { id: "c2", org: "org1", kind: "dm", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 1, lastAt: 2000, mine: [{ address: me, readSeq: 1, unread: 0 }], unread: 0 },
    { id: "c3", org: "org1", kind: "mail", title: "Launch notes", scope: { kind: "org", id: "org1" }, members: ["user:amy", "user:zed@other.example"], createdBy: "amy", createdAt: 1, head: 3, lastAt: 1000, mine: [{ address: me, readSeq: 3, unread: 0 }], unread: 0,
      last: { id: "c3-m1", seq: 1, from: "user:amy", at: 1000, preview: "Draft attached", subject: "Launch notes" } },
  ];
  const c1 = Array.from({ length: 60 }, (_, i) => stored("c1", i + 1));
  c1[57] = stored("c1", 58, { from: "bot:bea/scout" as Address, via: "scout", body: "Summary ready" });
  c1[58] = stored("c1", 59, { body: "@{user:amy} can you look? cc @{user:cal}", mentions: [me, "user:cal" as Address] });
  world.messages = {
    c1,
    c2: [stored("c2", 1, { body: "Lunch?" })],
    c3: [
      stored("c3", 1, { from: me, subject: "Launch notes", body: "Draft attached" }),
      stored("c3", 2, { from: "user:zed@other.example" as Address, body: "Got it", subject: "Re: Launch notes", origin: "other.example" }),
      { ...stored("c3", 3), from: "system:federation", notice: { code: "not_delivered", message: "c3-m1", to: ["user:zed@other.example"], reasons: [{ to: "user:zed@other.example", code: "federation_denied" }] } } as unknown as Message,
    ],
  };
  world.pending = { c1: [{ pending: true, clientId: "q1", conversation: "c1", from: me, body: "queued hello", at: Date.now() }] };
}

const root = document.createElement("div");
beforeEach(() => { reset(); forgetUnsent(); world.mailError = null; document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

function session(params: Record<string, string> = {}, role = "member"): Session {
  return {
    account: "acct", role, isAdmin: role === "admin", seesAdmin: false, isOperator: false,
    org: { id: "acct/org1", name: "Acme", role, workspaces: [{ id: "acct/ws1", name: "Studio", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "member" }] }] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] },
    people: [{ userId: "amy", name: "Amy", email: "amy@acme.test", role: "member", status: "active" }, { userId: "bea", name: "Bea Lund", email: "bea@acme.test", role: "member", status: "active" }],
    nav: { section: "messages", params }, go: vi.fn(),
  } as unknown as Session;
}

// Loading the page is most of the first test's time on a busy machine; it is not what that test is about.
beforeAll(async () => { await import("./sections/Messages"); }, 60_000);

async function mount(s = session()) {
  const { SessionProvider } = await import("./session");
  const { Messages } = await import("./sections/Messages");
  const { ToastHost } = await import("./kitx");
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {}), h(ToastHost, {})), root); });
  await settle();
}
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const emitPortal = (type: string, event: unknown) => {
  const listeners = world.listeners.get(type);
  if (!listeners?.size) throw new Error(`Missing listener for ${type}`);
  for (const cb of listeners) cb(event);
};
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".msg-row")];
const rowFor = (name: RegExp) => rows().find((b) => name.test(b.getAttribute("aria-label") ?? ""))!;
const button = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") || b.textContent || ""))!;
const items = () => [...root.querySelectorAll(".msg-item")].map((e) => e.querySelector(".msg-body")?.textContent ?? "");
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => { el.value = value; el.setSelectionRange?.(value.length, value.length); el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const key = async (el: Element, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };
const open = async (name: RegExp) => { await act(async () => rowFor(name).click()); await settle(); };

describe("the list", () => {
  it("lists channels, DMs and mail with unread counts and last lines, aimed at the org Portal shows", async () => {
    world.convs[2].head = world.convs[2].last.seq;
    await mount();
    expect(world.target).toEqual({ account: "acct", org: "org1" });
    expect(rows().map((b) => b.querySelector(".msg-row-title")?.textContent)).toEqual(["# design", "Bea Lund", "Launch notes"]);
    expect(rowFor(/^Channel: design/).getAttribute("aria-label")).toContain("3 unread");
    expect(rowFor(/^Channel: design/).querySelector(".msg-row-line")?.textContent).toBe("Bea Lund: message 60");
    expect(rowFor(/^Direct message: Bea Lund/).querySelector(".msg-row-line")?.textContent).toBe("Bea Lund: Lunch?");
    expect(rowFor(/^Mail: Launch notes/).querySelector(".msg-row-line")?.textContent).toBe("You: Draft attached");
    // a preview's handle is closed again
    expect(world.handles.every((x) => x.closed)).toBe(true);
  });

  it("filters by kind and searches by title or member, a remote one by its host", async () => {
    await mount();
    await act(async () => button(/^Mail$/).click());
    expect(rows().map((b) => b.querySelector(".msg-row-title")?.textContent)).toEqual(["Launch notes"]);
    await act(async () => button(/^All$/).click());
    const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'), "search box");
    await type(search, "other.example");
    expect(rows().map((b) => b.querySelector(".msg-row-title")?.textContent)).toEqual(["Launch notes"]);
    await type(search, "cal");
    expect(rows().map((b) => b.querySelector(".msg-row-title")?.textContent)).toEqual(["# design"]);
    await type(search, "zebra");
    expect(root.textContent).toContain("Nothing matches");
  });

  it.each(["wide draft", "narrow list"] as const)("clears confirmed conversation filters without rerouting: %s", async scene => {
    const getSize = HTMLElement.prototype.getBoundingClientRect;
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return this.classList.contains("msg-root") ? new DOMRect(0, 0, scene === "wide draft" ? 1040 : 400, 700) : getSize.call(this);
    });
    const owned = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount();
      const draft = scene === "wide draft" ? await (async () => {
        await open(/^Direct message: Bea Lund/);
        const field = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
        await type(field, "Existing unsent reply");
        return field;
      })() : undefined;
      await act(() => { button(/^Mail$/).click(); });
      const search = must(root.querySelector<HTMLInputElement>('input[type=search]'));
      await type(search, "does not exist in this inbox");
      expect(rows()).toHaveLength(0);
      const clear = must(button(/^Clear filters$/), "clear filters in the no-match state");
      clear.focus();
      const calls = [...world.calls];
      await act(() => { clear.dispatchEvent(new MouseEvent("click", { bubbles:true, detail:0 })); });
      await settle();
      expect(search.value).toBe("");
      expect(button(/^All$/).getAttribute("aria-checked")).toBe("true");
      expect(rows()).toHaveLength(3);
      expect(document.activeElement).toBe(search);
      expect(button(/^Clear filters$/)).toBeUndefined();
      expect(world.calls).toEqual(calls);
      if (draft) {
        expect(root.querySelector('textarea[aria-label="Message"]')).toBe(draft);
        expect(draft.value).toBe("Existing unsent reply");
        expect(rowFor(/^Direct message: Bea Lund/).getAttribute("aria-current")).toBe("true");
      }
    } finally { measure.mockRestore(); owned.mockRestore(); }
  });

  it("does not offer a filter reset in place of a failed conversation refresh", async () => {
    await mount();
    const search = must(root.querySelector<HTMLInputElement>('input[type=search]'));
    await type(search, "no matching conversations");
    expect(button(/^Clear filters$/)).toBeTruthy();
    world.listError = new Error("Portal did not confirm the list.");
    await act(async () => { emitPortal("portal.resync", { account:"acct", orgId:"org1" }); await new Promise(resolve => setTimeout(resolve, 440)); });
    await settle();
    expect(root.textContent).toContain("Portal did not confirm the list.");
    expect(button(/^Clear filters$/)).toBeUndefined();
    expect(button(/^Retry conversations$/)).toBeTruthy();
    expect(search.value).toBe("no matching conversations");
  });

  it("moves a conversation up and shows its line when a message arrives live", async () => {
    await mount();
    const m = stored("c3", 3, { from: "user:zed@other.example" as Address, body: "Looks good", subject: "Launch notes", at: 9000 });
    await act(async () => emitPortal("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c3", seq: 3, kind: "mail", message: m } }));
    expect(rows()[0]?.querySelector(".msg-row-line")?.textContent).toBe("zed@other.example: Looks good");
    // another org's event changes nothing
    await act(async () => emitPortal("portal.message.created", { account: "acct", orgId: "org2", data: { conversation: "c2", seq: 2, kind: "dm", message: stored("c2", 2, { at: 99999 }) } }));
    expect(rows()[0]?.querySelector(".msg-row-title")?.textContent).toBe("Launch notes");
  });

  it.each(["stale list","stale error"])("keeps the current message list when a superseded refresh returns (%s)", async (outcome) => {
    let reply!: () => void, fail!: (error: Error) => void;
    world.blockedList = new Promise<void>((resolve,reject) => { reply=resolve; fail=reject; });
    await mount();
    expect(world.calls.filter(([kind]) => kind==="conversations")).toHaveLength(1);
    world.convs[0] = { ...world.convs[0], title:"Latest design decisions" };
    await act(async () => {
      emitPortal("portal.resync", { account: "acct", orgId: "org1" });
      await new Promise(resolve => setTimeout(resolve,430));
    });
    await settle();
    expect(rowFor(/^Channel: Latest design decisions/)).toBeTruthy();
    await act(async () => {
      if (outcome === "stale error") fail(new Error("Old network result"));
      else reply();
    });
    await settle();
    expect(rowFor(/^Channel: Latest design decisions/)).toBeTruthy();
    expect(root.textContent).not.toContain("Old network result");
  });

  it("says how many conversations are unread beside New, and nothing while there are none to count", async () => {
    await mount();
    expect(root.querySelector(".msg-sum")?.textContent).toBe("1 unread");
    await act(async () => render(null, root));
    world.convs = [];
    await mount();
    expect(root.querySelector(".msg-sum")).toBeNull();
  });

  it.each(["empty", "cached rows", "filtered"] as const)("allows one same-list retry after a ready refresh fails (%s)", async initial => {
    const previous = { ...world.convs[0], head: 0, unread: 0, title: "Previous workspace chat" };
    const current = { ...previous, title: "Current workspace chat" };
    world.convs = initial === "empty" ? [] : [previous];
    const count = (kind: string) => world.calls.filter(call => call[0] === kind).length;
    await mount();
    // One main button at a time: the empty list's own, else New.
    expect([...root.querySelectorAll(".msg-list .btn.primary")].map(b => b.textContent)).toEqual([initial === "empty" ? "Start a conversation" : "New"]);
    if (initial === "empty") expect(root.textContent).toContain("No conversations yet");
    else if (initial === "filtered") {
      await type(must(root.querySelector<HTMLInputElement>('input[type="search"]'), "search box"), "Current");
      expect(root.textContent).toContain("Nothing matches");
    } else expect(rowFor(/^Channel: Previous workspace chat/)).toBeTruthy();
    world.listError = new Error("Fixture conversation refresh failed");
    await act(() => emitPortal("portal.resync", { account: "acct", orgId: "org1" }));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture conversation refresh failed"));
    expect(count("conversations")).toBe(2);
    expect(root.textContent).not.toContain("No conversations yet");
    expect(root.textContent).not.toContain("Nothing matches");
    if (initial === "cached rows") expect(rowFor(/^Channel: Previous workspace chat/)).toBeTruthy();

    let release!: () => void;
    world.blockedList = new Promise<void>(resolve => { release = resolve; });
    world.listError = null;
    world.convs = [current];
    try {
      const retry = button(/^Retry conversations$/);
      if (!retry) throw new Error("Missing conversation-list retry");
      await act(() => { retry.click(); retry.click(); });
      expect(count("conversations")).toBe(3);
      expect(button(/^Checking conversations/).disabled).toBe(true);
      expect(root.textContent).not.toContain("No conversations yet");
      expect(root.textContent).not.toContain("Nothing matches");
      if (initial === "cached rows") expect(rowFor(/^Channel: Previous workspace chat/)).toBeTruthy();
      await act(() => release());
      await vi.waitFor(() => expect(rowFor(/^Channel: Current workspace chat/)).toBeTruthy());
      expect(rowFor(/^Channel: Previous workspace chat/)).toBeUndefined();
      expect(root.textContent).not.toContain("Fixture conversation refresh failed");
      expect(count("conversations")).toBe(3);
      expect(count("inbox")).toBe(3);
      expect(world.handles).toEqual([]);
      expect(world.calls.every(([kind]) => kind === "conversations" || kind === "inbox")).toBe(true);
    } finally { release(); }
  });

  it.each(["keyboard", "pointer", "unfocused", "background"] as const)(
    "keeps initial conversation Retry focus with its current user gesture: %s", async mode => {
      world.convs = [world.convs[2]];
      world.listError = new Error("Fixture initial list unavailable");
      const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(mode !== "background");
      let release = () => {};
      try {
        await mount();
        const search = must(root.querySelector<HTMLInputElement>('input[type=search]'));
        const next = must(button(/^New$/));
        const retry = must(button(/^Try again$/));
        await type(search, "Launch");
        (mode === "unfocused" ? next : retry).focus();
        world.listError = null;
        world.blockedList = new Promise<void>(resolve => { release = resolve; });
        await act(() => { retry.dispatchEvent(new MouseEvent("click", { detail: mode === "pointer" ? 1 : 0, bubbles: true })); });
        expect(retry.isConnected).toBe(false);
        if (mode === "keyboard") expect(document.activeElement).toBe(search);
        else if (mode === "unfocused") expect(document.activeElement).toBe(next);
        else expect(document.activeElement).not.toBe(search);
        expect(root.querySelector('input[type=search]')).toBe(search);
        expect(search.value).toBe("Launch");
        expect(root.textContent).toContain("Loading your conversations");
        expect(world.calls).toEqual([["conversations"], ["inbox"], ["conversations"], ["inbox"]]);
        next.focus();
        await act(() => release());
        await vi.waitFor(() => expect(rowFor(/^Mail: Launch notes/)).toBeTruthy());
        expect(document.activeElement).toBe(next);
        expect(world.calls).toEqual([["conversations"], ["inbox"], ["conversations"], ["inbox"]]);
      } finally { release(); foreground.mockRestore(); }
    },
  );

  it("keeps conversations usable while a failed mail preview awaits Retry", async () => {
    world.convs = world.convs.map(row => ({ ...row, head: row.last?.seq ?? 0 }));
    world.mailError = new Error("Fixture inbox outage");
    await mount();
    expect(rowFor(/^Channel: /)).toBeDefined();
    expect(rowFor(/^Mail: Launch notes/)).toBeDefined();
    expect(rowFor(/^Mail: Launch notes.*Draft attached/)).toBeUndefined();
    const retry = button(/^Retry mail previews$/);
    expect(retry, "A partial mail failure should offer its own read-only retry").toBeDefined();
    expect(root.textContent).toContain("You can still open your conversations.");
    world.mailError = null;
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(rowFor(/^Mail: Launch notes.*Draft attached/)).toBeDefined());
    expect(button(/^Retry mail previews$/)).toBeUndefined();
    expect(world.calls).toEqual([["conversations"], ["inbox"], ["conversations"], ["inbox"]]);
  });

  it("keeps a single pending message preview across an unrelated list refresh", async () => {
    let released!: () => void;
    world.previewGate = new Promise<void>(resolve => { released=resolve; });
    const reads = () => world.calls.filter(([kind,id,since,limit]) => kind==="history" && id==="c2" && since===0 && limit===1);
    try {
      await mount();
      expect(reads()).toHaveLength(1);
      world.convs[0] = { ...world.convs[0], title:"New workspace channel title" };
      await act(async () => {
        emitPortal("portal.resync", { account: "acct", orgId: "org1" });
        await new Promise(resolve => setTimeout(resolve,430));
      });
      await settle();
      expect(rowFor(/^Channel: New workspace channel title/)).toBeTruthy();
      expect(reads()).toHaveLength(1);
      await act(async () => released());
      await settle();
      expect(rowFor(/^Direct message: Bea Lund/).querySelector(".msg-row-line")?.textContent).toBe("Bea Lund: Lunch?");
      expect(reads()).toHaveLength(1);
    } finally { released(); }
  });

  it.each(["missing", "malformed"])("withholds older DM and Mail excerpts until the latest head can be read (%s inline message)", async (inline) => {
    world.convs[2].head = 1;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    world.nextPreview = async () => {
      await gate;
      if (inline === "missing") throw new Error("The fixture preview read failed");
    };
    const dm = /^Direct message: Bea Lund/;
    const mail = /^Mail: Launch notes/;
    const channel = /^Channel: design/;
    const line = (name: RegExp) => rowFor(name).querySelector(".msg-row-line")?.textContent;
    const withheld = () => {
      expect(line(dm)?.trim()).toBe("");
      expect(line(mail)?.trim()).toBe("");
      expect(rowFor(dm).getAttribute("aria-label")).toBe("Direct message: Bea Lund");
      expect(rowFor(mail).getAttribute("aria-label")).toBe("Mail: Launch notes");
      expect(line(channel)).toBe("Bea Lund: message 60");
    };
    const resync = () => emitPortal("portal.resync", { account: "acct", orgId: "org1" });
    try {
      await mount();
      expect(line(dm)).toBe("Bea Lund: Lunch?");
      expect(line(mail)).toBe("You: Draft attached");
      await act(async () => {
        for (const id of ["c2", "c3"]) {
          emitPortal("portal.message.created", { account: "acct", orgId: "org1", data: {
            conversation: id, seq: 2,
            ...(inline === "malformed" ? { message: { ...stored(id, 2), body: null } } : {}),
          } });
        }
      });
      withheld();
      await act(async () => release());
      // Normal delayed refresh returns the old list and mailbox again.
      await vi.waitFor(() => expect(world.calls.filter(([name]) => name === "conversations")).toHaveLength(2), { timeout: 1500 });
      await settle();
      withheld();

      world.nextPreview = null;
      world.messages.c2.push(stored("c2", 2, { body: "Exact second DM" }));
      world.convs[1].head = 2;
      world.convs[2] = { ...world.convs[2], head: 2, last: { id: "c3-m2", seq: 2, from: me, at: 2000, preview: "Exact second mail" } };
      await act(resync);
      await vi.waitFor(() => expect(line(dm)).toBe("Bea Lund: Exact second DM"), { timeout: 1500 });
      expect(line(mail)).toBe("You: Exact second mail");
      expect(world.calls).toEqual([
        ["conversations"], ["inbox"], ["history", "c1", 59, 1], ["history", "c2", 0, 1], ["history", "c2", 1, 1],
        // A resync says that changes were missed: a line whose head stayed may have been corrected, so it is read again too.
        ["conversations"], ["inbox"], ["conversations"], ["inbox"], ["history", "c1", 59, 1], ["history", "c2", 1, 1],
      ]);
    } finally { release(); }
  });

  it.each(["channel","mail"])("keeps the newest row and preview when an older live message arrives (%s)", async (kind) => {
    await mount();
    const id = kind==="channel" ? "c1" : "c3";
    const title = kind==="channel" ? "# design" : "Launch notes";
    const created = (seq: number,body: string,at: number) => {
      const message = stored(id,seq,{ body,at });
      emitPortal("portal.message.created", {
        account:"acct",orgId:"org1",data:{ conversation:id,seq,kind,message },
      });
    };
    await act(() => {
      created(64,"Newest collaboration update",9000);
      created(63,"Older delayed preview",100);
    });
    const first = rows()[0];
    if (!first) throw new Error("Missing conversation after message delivery");
    expect(first.querySelector(".msg-row-title")?.textContent).toBe(title);
    expect(first.querySelector(".msg-row-line")?.textContent).toContain("Newest collaboration update");
    expect(root.textContent).not.toContain("Older delayed preview");
  });

  it("says which grant is missing when Portal may not use team messages, and tries again", async () => {
    const { MiniApiError } = await import("@mini/sdk");
    world.listError = new MiniApiError("capability_not_granted", "capability not granted", 403);
    await mount();
    expect(root.textContent).toContain("Update or reinstall Portal from the Library and allow Team messages");
    world.listError = null;
    await act(async () => button(/^Try again$/).click());
    await settle();
    expect(rows()).toHaveLength(3);
  });
});

describe("a thread", () => {
  it("describes exact ready history with the visible scope and read-only state of the current thread", async () => {
    const template = must(world.convs[2]);
    world.convs = [
      { ...template, id: "studio-mail", scope: { kind: "workspace", id: "ws1" }, head: 1, mine: [{ address: me, readSeq: 1, unread: 0 }] },
      { ...template, id: "field-mail", scope: { kind: "workspace", id: "ws2" }, head: 1, members: ["user:bea", "bot:amy/review"],
        mine: [{ address: "bot:amy/review", readSeq: 1, unread: 0 }] },
    ];
    world.messages = {
      "studio-mail": [stored("studio-mail", 1, { body: "Same confirmed text" })],
      "field-mail": [stored("field-mail", 1, { body: "Same confirmed text" })],
    };
    const s = session();
    await mount({ ...s, org: { ...s.org, workspaces: [...s.org.workspaces, { id: "acct/ws2", name: "Field", role: "member", projects: [] }] } });
    const select = async (id: string) => {
      const button = must(root.querySelector<HTMLButtonElement>(`[data-conversation="${id}"]`));
      await act(() => button.click());
      await settle();
      const log = must(root.querySelector('[role="log"]'));
      expect(log.getAttribute("aria-label")).toBe("Messages in Launch notes");
      expect(log.querySelector("[data-id]")?.getAttribute("data-id")).toBe(`${id}-m1`);
      return (log.getAttribute("aria-describedby") ?? "").split(" ").map(key => document.getElementById(key)?.textContent).join(" ");
    };
    expect(await select("studio-mail")).toContain("Studio");
    const field = await select("field-mail");
    expect(field).toContain("Field");
    expect(field).toContain("so you cannot write here");
    expect(field).not.toContain("Studio");
    const studio = await select("studio-mail");
    expect(studio).toContain("Studio");
    expect(studio).not.toContain("so you cannot write here");
    expect(world.calls.some(([kind]) => kind === "markRead" || kind === "send" || kind === "mail.send")).toBe(false);
  });

  it("shows the latest page with a bot's via, mentions, a send that waits, and marks it read", async () => {
    await mount();
    await open(/^Channel: design/);
    expect(world.calls).toContainEqual(["history", "c1", undefined, 50]);
    expect(items()).toHaveLength(51);
    expect(items()[0]).toBe("message 11");
    const bot = must([...root.querySelectorAll(".msg-item")].find((e) => e.textContent?.includes("Summary ready")), "bot message");
    expect(bot.querySelector(".msg-who")?.textContent).toBe("scout (Bea Lund's bot)");
    expect(bot.querySelector(".msg-via")?.textContent).toBe("via scout");
    const mention = must([...root.querySelectorAll(".msg-item")].find((e) => e.textContent?.includes("can you look")), "mention message");
    expect(mention.querySelector(".msg-mention[data-me]")?.textContent).toBe("@Amy");
    expect(mention.querySelector("button.msg-mention")?.getAttribute("aria-label")).toBe("@Cal: message Cal");
    const pending = must(root.querySelector(".msg-item[data-pending]"), "pending message");
    expect(pending.textContent).toContain("queued hello");
    expect(pending.textContent).toContain("Waiting to send");
    expect(world.calls).toContainEqual(["markRead", "c1", { seq: 60 }]);
    expect(rowFor(/^Channel: design/).getAttribute("aria-label")).not.toContain("unread");
    expect(root.querySelector('[role="log"]')?.getAttribute("aria-label")).toBe("Messages in design");
  });

  it("keeps unread until Portal acknowledges the read mark and retries only deliberately", async () => {
    let refuse!: () => void;
    const held = new Promise<void>((_, reject) => { refuse = () => reject(new Error("Fixture read mark unavailable")); });
    void held.catch(() => {});
    world.readMark = () => held;
    await mount();
    await open(/^Channel: design/);
    const row = () => rowFor(/^Channel: design/);
    const marks = () => world.calls.filter(([call]) => call === "markRead");
    expect(marks()).toEqual([["markRead", "c1", { seq: 60 }]]);
    expect(row().getAttribute("aria-label")).toContain("3 unread");
    await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(marks()).toHaveLength(1);
    await act(() => refuse());
    await vi.waitFor(() => expect(root.textContent).toContain("Portal did not mark this conversation as read."));
    await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(marks()).toHaveLength(1);
    expect(row().getAttribute("aria-label")).toContain("3 unread");
    world.readMark = async () => {};
    await act(() => { const retry = button(/^Retry read mark$/); retry.click(); retry.click(); });
    await vi.waitFor(() => expect(row().getAttribute("aria-label")).not.toContain("unread"));
    expect(marks()).toEqual([["markRead", "c1", { seq: 60 }], ["markRead", "c1", { seq: 60 }]]);
  });

  it("does not restore unread messages after Portal has acknowledged their read mark", async () => {
    await mount();
    let answer!: () => void;
    world.blockedList = new Promise<void>(resolve => { answer=resolve; });
    const row = () => rowFor(/^Channel: design/);
    try {
      await act(async () => {
        emitPortal("portal.resync", { account: "acct", orgId: "org1" });
        await new Promise(resolve => setTimeout(resolve,430));
      });
      expect(world.calls.filter(([kind]) => kind==="conversations")).toHaveLength(2);
      expect(row().getAttribute("aria-label")).toContain("3 unread");
      await open(/^Channel: design/);
      await vi.waitFor(() => expect(row().getAttribute("aria-label")).not.toContain("unread"));
      expect(world.calls).toContainEqual(["markRead","c1",{ seq:60 }]);
      await act(async () => answer());
      await settle();
      expect(row().getAttribute("aria-label")).not.toContain("unread");
      const unread = (head: number, readSeq: number) => [{ address:me, readSeq, unread:head-readSeq }];
      world.convs[0] = { ...world.convs[0], head:61, mine:unread(61,57) };
      world.convs[1] = { ...world.convs[1], head:2, mine:unread(2,1) };
      world.messages.c1.push(stored("c1",61));
      world.messages.c2.push(stored("c2",2));
      await act(async () => {
        emitPortal("portal.resync", { account: "acct", orgId: "org1" });
        await new Promise(resolve => setTimeout(resolve,430));
      });
      await settle();
      expect(row().getAttribute("aria-label")).toContain("1 unread");
      expect(rowFor(/^Direct message: Bea Lund/).getAttribute("aria-label")).toContain("1 unread");
      expect(world.calls.filter(([kind]) => kind==="markRead")).toEqual([["markRead","c1",{ seq:60 }]]);
    } finally { answer(); }
  });

  it("clears only the original unread badge when its acknowledged mark returns after switching threads", async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish=resolve; });
    world.readMark = () => pending;
    try {
      await mount();
      const design = () => rowFor(/^Channel: design/);
      const dm = () => rowFor(/^Direct message: Bea Lund/);
      await open(/^Channel: design/);
      expect(world.calls).toContainEqual(["markRead","c1",{ seq:60 }]);
      expect(design().getAttribute("aria-label")).toContain("3 unread");
      await open(/^Direct message: Bea Lund/);
      expect(dm().getAttribute("aria-current")).toBe("true");
      expect(design().getAttribute("aria-label")).toContain("3 unread");
      await act(async () => finish());
      await settle();
      expect(design().getAttribute("aria-label")).not.toContain("unread");
      expect(dm().getAttribute("aria-current")).toBe("true");
      expect(items()).toEqual(["Lunch?"]);
      expect(world.calls.filter(([x]) => x==="markRead")).toEqual([["markRead","c1",{ seq:60 }]]);
    } finally { finish(); }
  });

  it("leaves a matching row in another Portal untouched by an old read confirmation", async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish=resolve; });
    world.readMark = () => pending;
    try {
      await mount();
      await open(/^Channel: design/);
      expect(world.calls).toContainEqual(["markRead","c1",{ seq:60 }]);
      await act(() => render(null,root));
      const other = session();
      await mount({ ...other, account:"other", org:{ ...other.org, id:"other/org2" } });
      expect(rowFor(/^Channel: design/).getAttribute("aria-label")).toContain("3 unread");
      await act(async () => finish());
      await settle();
      expect(rowFor(/^Channel: design/).getAttribute("aria-label")).toContain("3 unread");
      expect(world.calls.filter(([kind]) => kind==="markRead")).toHaveLength(1);
    } finally { finish(); }
  });

  it("names the exact current place after opening two equal-title channels, without borrowing a sibling's project", async () => {
    world.convs[0].scope = { kind: "project", id: "p-studio", workspaceId: "ws1" };
    world.convs[0].mine[0].readSeq = 60;
    world.convs[1] = { ...world.convs[1], title: "design", kind: "channel", scope: { kind: "project", id: "p-field", workspaceId: "ws-field" } };
    world.convs[2] = { ...world.convs[1], id: "c3", scope: { kind: "project", id: "p-field", workspaceId: "ws1" } };
    world.messages.c3 = [stored("c3", 1)];
    const s = session();
    s.org.workspaces = [
      { id: "acct/ws1", name: "Studio", role: "member", projects: [{ id: "p-studio", name: "Roadmap", role: "member" }] },
      { id: "ws-field", name: "Field team", role: "member", projects: [{ id: "acct/p-field", name: "Roadmap", role: "member" }] },
    ];
    await mount(s);
    const header = () => must(root.querySelector(".msg-thread-title .muted"));
    const pick = async (id: string) => {
      await act(() => must(root.querySelector<HTMLButtonElement>(`button[data-conversation="${id}"]`)).click());
      await settle();
    };
    await pick("c1");
    expect(header().textContent).toBe("4 members · Studio › Roadmap");
    await pick("c2");
    expect(header().textContent).toBe("2 members · Field team › Roadmap");
    await pick("c3");
    expect(header().textContent).toBe("2 members · project");
    expect(world.calls.filter(([kind]) => kind === "get")).toEqual([["get", "c1"], ["get", "c2"], ["get", "c3"]]);
    expect(world.calls.some(([kind]) => kind === "send" || kind === "create")).toBe(false);
  });

  it("retires the old scope label on an exact viewer change without refreshing or guessing a location", async () => {
    const initial = session({ conversation: "c1" });
    world.convs[0].scope = { kind: "workspace", id: "ws1" };
    world.convs[0].mine[0].readSeq = 60;
    await mount(initial);
    const title = () => must(root.querySelector(".msg-thread-title .muted")).textContent;
    expect(title()).toBe("4 members · Studio");
    const replacement = { ...initial, me: { ...initial.me, user: { ...initial.me.user, id: "another" } },
      org: { ...initial.org, workspaces: [{ id: "ws1", name: "Different visible tree", role: "member", projects: [] }] } };
    await mount(replacement);
    expect(title()).toBe("4 members · workspace");
    await mount(initial);
    expect(title()).toBe("4 members · workspace");
    expect(world.calls.filter(([kind]) => kind === "get")).toEqual([["get", "c1"]]);
  });

  it("pages back to the start of the thread", async () => {
    await mount();
    await open(/^Channel: design/);
    await act(async () => {
      const earlier = button(/^Show earlier messages$/);
      earlier.click(); earlier.click();
    });
    await settle();
    expect(world.calls.filter(c => c[0] === "history" && c[1] === "c1" && c[2] === 0)).toEqual([
      ["history", "c1", 0, 10],
    ]);
    expect(items()[0]).toBe("message 1");
    expect(items()).toHaveLength(61);
    expect(button(/^Show earlier messages$/)).toBeUndefined();
  });

  it.each([true, false])("preserves the current history scroll after a prepend (newer scroll: %s)", async newerScroll => {
    await mount();
    await open(/^Channel: design/);
    const log = root.querySelector<HTMLElement>('[role="log"]');
    if (!log) throw new Error("Missing conversation log");
    let height = 1_000;
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, get: () => height },
      clientHeight: { configurable: true, value: 200 },
    });
    log.scrollTop = 300;
    await act(() => { log.dispatchEvent(new Event("scroll")); });
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => frames.push(callback));
    try {
      const before = world.calls.length;
      await act(() => { button(/^Show earlier messages$/).click(); });
      await settle();
      expect(items()[0]).toBe("message 1");
      expect(frames).toHaveLength(1);
      expect(world.calls.slice(before)).toEqual([["history", "c1", 0, 10]]);
      height = 1_200;
      if (newerScroll) {
        log.scrollTop = 410;
        await act(() => { log.dispatchEvent(new Event("scroll")); });
      }
      await act(() => { frames[0](0); });
      expect(log.scrollTop, newerScroll ? "Do not overwrite a newer message scroll" : "Preserve the original prepend anchor").toBe(newerScroll ? 410 : 500);
    } finally {
      raf.mockRestore();
    }
  });

  it("pauses automatic older history reads after a failed page and offers one exact retry", async () => {
    world.linkHistoryFailure = true;
    await mount();
    await open(/^Channel: design/);
    expect(root.querySelector("[data-auto-chunk-sentinel]")).not.toBeNull();
    await act(() => button(/^Show earlier messages$/).click());
    await settle();
    expect(root.textContent, "failed history remains visible beside Retry").toContain("Could not load earlier messages.");
    expect(root.querySelector("[data-auto-chunk-sentinel]")).toBeNull();
    expect(items()).toContain("message 60");
    expect(items()).not.toContain("message 1");

    world.linkHistoryFailure = false;
    const retry = button(/^Retry earlier messages$/);
    await act(() => { retry.click(); retry.click(); });
    await settle();
    expect(world.calls.filter(([kind,id,since,limit]) => kind === "history" && id === "c1" && since === 0 && limit === 10))
      .toEqual([["history", "c1", 0, 10], ["history", "c1", 0, 10]]);
    expect(root.textContent).not.toContain("Could not load earlier messages.");
    expect(items()[0]).toBe("message 1");
    expect(items()).toContain("message 60");
    expect(world.calls.some(([kind]) => kind === "send")).toBe(false);
  });

  it.each(["keyboard", "other control", "background", "pointer"] as const)("only keeps the history log focused for an owned keyboard retry: %s", async input => {
    const ownsFocus = vi.spyOn(document, "hasFocus").mockReturnValue(input !== "background");
    let unblock!: () => void;
    const waiting = new Promise<void>(resolve => { unblock = resolve; });
    try {
      world.linkHistoryFailure = true;
      await mount();
      await open(/^Channel: design/);
      await act(() => button(/^Show earlier messages$/).click());
      await settle();
      const retry = must(button(/^Retry earlier messages$/));
      const log = must(root.querySelector<HTMLElement>('[role="log"]'));
      const composer = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
      world.linkHistoryFailure = false;
      world.linkHistoryGate = waiting;
      const focus = vi.spyOn(log, "focus");
      if (input === "other control") composer.focus();
      else retry.focus();
      await act(() => { retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: input === "pointer" ? 1 : 0 })); });
      if (input === "keyboard") {
        expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
        expect(document.activeElement).toBe(log);
        composer.focus();
      } else expect(focus).not.toHaveBeenCalled();
      await act(async () => unblock());
      await settle();
      expect(items()[0]).toBe("message 1");
      expect(world.calls.filter(([kind,id,since,limit]) => kind === "history" && id === "c1" && since === 0 && limit === 10))
        .toEqual([["history", "c1", 0, 10], ["history", "c1", 0, 10]]);
      if (input === "keyboard" || input === "other control") expect(document.activeElement).toBe(composer);
      expect(world.calls.filter(([kind]) => kind === "send")).toEqual([]);
    } finally {
      unblock();
      ownsFocus.mockRestore();
    }
  });

  it("keeps archived message and Portal notice dates precise without inventing a date for pending or invalid ones", async () => {
    const a = Date.UTC(2024, 0, 5, 13, 5), b = Date.UTC(2025, 0, 5, 13, 5);
    world.convs[2].head = 4;
    world.convs[2].mine[0].readSeq = 4;
    world.messages.c3 = [
      stored("c3", 1, { at: a }), stored("c3", 2, { at: b }),
      { ...world.messages.c3[2], at: b + 60_000 },
      stored("c3", 4, { at: 8_640_000_000_000_001 }),
    ];
    world.pending.c3 = [{ pending: true, clientId: "queued", conversation: "c3", from: me, body: "Unsent", at: b }];
    await mount();
    await open(/^Mail: Launch notes/);
    const stamps = [...root.querySelectorAll<HTMLTimeElement>(".msg-log time")];
    expect(stamps.map(t => t.dateTime)).toEqual([new Date(a).toISOString(), new Date(b).toISOString(), new Date(b + 60_000).toISOString()]);
    const short = (t: HTMLTimeElement) => t.querySelector('[aria-hidden="true"]')?.textContent;
    expect(short(must(stamps[0]))).toBe(short(must(stamps[1])));
    expect(stamps.map(t => t.querySelector(".sr-only")?.textContent)).toEqual(stamps.map(t => t.title));
    expect(stamps[0]?.title).toContain("2024");
    expect(stamps[1]?.title).toContain("2025");
    expect(root.querySelector(".msg-log [data-id='c3-m4']")?.textContent).toContain("Time unavailable");
    expect(root.querySelector(".msg-log [data-pending] time")).toBeNull();
    expect(world.calls.filter(([k]) => k === "send" || k === "mail.send" || k === "create" || k === "markRead")).toEqual([]);
  });

  it("shows the portal's notice as its own line, never as a person, and a remote sender's host", async () => {
    await mount();
    await open(/^Mail: Launch notes/);
    const note = must(root.querySelector('.msg-notice[role="note"]'), "notice");
    expect(note.textContent).toContain("Portal");
    expect(note.textContent).toContain("Not delivered to user:zed@other.example (their organisation does not accept mail from yours).");
    expect([...root.querySelectorAll(".msg-who")].map((e) => e.textContent)).toEqual(["You", "zed@other.example"]);
    const remote = must(root.querySelector('[data-id="c3-m2"] .msg-meta'));
    expect(remote.textContent?.split("@other.example").length).toBe(2);
    expect(remote.querySelector('.msg-who > .msg-host[title="On another portal"]')?.textContent).toBe("@other.example");
    expect(root.querySelector(".msg-subject")?.textContent).toBe("Launch notes");
    expect(root.querySelector('input[aria-label="Subject"]')).not.toBeNull();
  });

  it("keeps the exact sender origins and attribution of received partner mail", async () => {
    const east = "rollout-and-document-review.east.partner.test";
    const west = "rollout-and-document-review.west.partner.test";
    world.convs[2].head = 4;
    world.convs[2].mine[0].readSeq = 4;
    world.messages.c3 = [
      stored("c3", 1, { from: `user:cal@${east}`, subject: "Launch notes" }),
      stored("c3", 2, { from: `user:cal@${west}`, subject: "Launch notes" }),
      stored("c3", 3, { from: `bot:ana/scout@${east}`, via: "Review dispatch", subject: "Launch notes" }),
      stored("c3", 4, { from: "bot:bea/scout", subject: "Launch notes" }),
    ];
    await mount();
    await open(/^Mail: Launch notes/);
    const authors = [`cal@${east}`, `cal@${west}`, `scout@${east} (ana's bot)`, "scout (Bea Lund's bot)"];
    const rows = [...root.querySelectorAll(".msg-item .msg-meta")];
    expect(rows.map(row => row.querySelector(".msg-who")?.textContent)).toEqual(authors);
    expect(rows.map(row => [east, west].map(host => row.textContent?.split(`@${host}`).length))).toEqual([[2, 1], [1, 2], [2, 1], [1, 1]]);
    expect(rows[2]?.querySelector(".msg-via")?.textContent).toBe("via Review dispatch");
    expect(root.querySelectorAll(".msg-item time")).toHaveLength(4);
    expect(world.calls.filter(([k]) => k === "send" || k === "mail.send" || k === "create" || k === "markRead")).toEqual([]);
  });

  it("lets a guest read what they are in, and offers them nothing to write, start or answer with", async () => {
    await mount(session({ conversation: "c1" }, "guest"));
    expect(items().join(" ")).toContain("@Amy can you look? cc @Cal");
    expect(root.querySelector("textarea")).toBeNull();
    expect(root.querySelector(".msg-readonly")?.textContent).toBe("You can read this conversation, but not write in it.");
    expect(root.querySelector(".msg-body button")).toBeNull();
    for (const name of [/^New$/, /^Reply to/, /^Start a conversation/, /^New conversation/]) expect(button(name)).toBeUndefined();
    // What they read still counts as read.
    expect(world.calls.some((c) => c[0] === "markRead" && c[1] === "c1")).toBe(true);
  });
  it("does not open a new message for a guest from a link to somebody", async () => {
    await mount(session({ to: "Bea Lund" }, "guest"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(root.textContent).toContain("Choose one from the list to read it.");
  });
  it("lets a viewer of the workspace read its channel and still write to a person", async () => {
    const s = session({ conversation: "c1" });
    for (const w of s.org.workspaces) w.role = "viewer";
    await mount(s);
    expect(root.querySelector("textarea")).toBeNull();
    expect(button(/^New$/)).toBeDefined();
    await open(/^Direct message/);
    expect(root.querySelector("textarea")).not.toBeNull();
  });
  it("shows mail only the reader's bot is in as read-only, and leaves the bot's read mark alone", async () => {
    world.convs.push({ id: "c5", org: "org1", kind: "mail", title: "Invoice", scope: { kind: "org", id: "org1" }, members: ["bot:amy/helper", "user:bea"], createdBy: "bea", createdAt: 1, head: 2, lastAt: 500,
      mine: [{ address: "bot:amy/helper", readSeq: 0, unread: 2 }], unread: 2, last: { id: "c5-m2", seq: 2, from: "user:bea", at: 500, preview: "Second", subject: "Invoice" } });
    world.messages.c5 = [stored("c5", 1, { body: "First" }), stored("c5", 2, { body: "Second" })];
    await mount();
    // the bot's unread is the Agent's to clear, not a count for the person
    expect(rowFor(/^Mail: Invoice/).getAttribute("aria-label")).not.toContain("unread");
    await open(/^Mail: Invoice/);
    expect(items()).toEqual(["First", "Second"]);
    expect(root.querySelector('textarea[aria-label="Message"]')).toBeNull();
    expect(root.querySelector(".msg-readonly")?.textContent).toContain("You read this through helper (Amy's bot)");
    expect(world.calls.some((c) => c[0] === "markRead" && c[1] === "c5")).toBe(false);
  });

  it("adds a message that arrives live", async () => {
    await mount();
    await open(/^Direct message: Bea Lund/);
    const h = must(world.handles.filter((x) => x.id === "c2" && !x.closed).at(-1), "live handle");
    await act(async () => h.emit(stored("c2", 2, { body: "Are you there?" })));
    expect(items()).toEqual(["Lunch?", "Are you there?"]);
    expect(world.calls).toContainEqual(["markRead", "c2", { seq: 2 }]);
  });
});

it.each(["keyboard row", "keyboard fallback", "pointer", "unfocused activation", "background"] as const)(
  "returns narrow inbox focus only for its exact keyboard route: %s", async mode => {
    const getSize = HTMLElement.prototype.getBoundingClientRect;
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return this.classList.contains("msg-root") ? new DOMRect(0, 0, 400, 700) : getSize.call(this);
    });
    const owned = vi.spyOn(document, "hasFocus").mockReturnValue(mode !== "background");
    world.convs.push({ ...world.convs[0], id: "c4", scope: { kind: "workspace", id: "ws2" }, head: 1, unread: 0 });
    world.messages.c4 = [stored("c4", 1, { body: "Same title, second workspace" })];
    try {
      await mount();
      const search = () => must(root.querySelector<HTMLInputElement>('input[type=search]'));
      await type(search(), "design");
      await open(/Same title, second workspace/);
      const back = must(button(/^All conversations$/));
      if (mode === "keyboard fallback") {
        world.convs = world.convs.filter(c => c.id !== "c4");
        await act(async () => {
          emitPortal("portal.resync", { account: "acct", orgId: "org1" });
          await new Promise(resolve => setTimeout(resolve, 440));
        });
      }
      if (mode === "unfocused activation") {
        must(root.querySelector<HTMLElement>(".msg-log")).focus();
      } else back.focus();
      await act(() => { back.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 })); });
      await settle();
      expect(search().value).toBe("design");
      if (mode === "keyboard row") {
        expect(document.activeElement).toBe(rowFor(/Same title, second workspace/));
      } else if (mode === "keyboard fallback") {
        expect(rows().some(r => r.dataset.conversation === "c4")).toBe(false);
        expect(document.activeElement).toBe(search());
      } else {
        expect(document.activeElement).toBe(document.body);
      }
      expect(world.calls.filter(([kind]) => kind === "send")).toEqual([]);
    } finally {
      measure.mockRestore();
      owned.mockRestore();
    }
  },
);

describe("the composer", () => {
  it.each(["keep caret", "newer focus", "newer edit"] as const)("restores only the current mention selection: %s", async scenario => {
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount();
      await open(/^Direct message: Bea Lund/);
      const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
      const log = must(root.querySelector<HTMLElement>('[role="log"]'));
      box.focus();
      await act(() => {
        box.value = "Before @c tail";
        box.setSelectionRange(9, 9);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(box.getAttribute("aria-expanded")).toBe("true");
      await act(() => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        if (scenario === "newer focus") log.focus();
        if (scenario === "newer edit") {
          box.value = "Newer unsent draft";
          box.setSelectionRange(1, 1);
          box.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
      await settle();
      expect(document.activeElement).toBe(scenario === "newer focus" ? log : box);
      expect(box.value).toBe(scenario === "newer edit" ? "Newer unsent draft" : "Before @Cal  tail");
      if (scenario !== "newer focus") expect(box.selectionStart).toBe(scenario === "newer edit" ? 1 : 12);
      expect(world.calls.filter(([kind]) => kind === "send" || kind === "mail.send" || kind === "create")).toEqual([]);
    } finally { foreground.mockRestore(); }
  });

  it("preserves native Shift editing and backwards focus while a mention is still open", async () => {
    await mount();
    await open(/^Direct message: Bea Lund/);
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'), "message box");
    await type(box, "ping @c");
    expect(box.getAttribute("aria-expanded")).toBe("true");
    for (const k of ["ArrowUp", "ArrowDown", "Enter", "Tab"]) {
      const event = new KeyboardEvent("keydown", { key: k, shiftKey: true, bubbles: true, cancelable: true });
      await act(() => { box.dispatchEvent(event); });
      expect(event.defaultPrevented, `Shift+${k} belongs to the textarea or focus navigation`).toBe(false);
      expect(box.value).toBe("ping @c");
      expect(box.getAttribute("aria-expanded")).toBe("true");
    }
    await key(box, "Tab");
    expect(box.value).toBe("ping @Cal ");
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(world.calls.some(([action]) => action === "send")).toBe(false);
  });

  it.each([[0, 0], [14, 14], [9, 10]])("lets forward Tab leave an obsolete mention picker at selection %i to %i", async (start, end) => {
    await mount();
    await open(/^Direct message: Bea Lund/);
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    box.focus();
    await act(() => {
      box.value = "Before @c tail";
      box.setSelectionRange(9, 9);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(box.getAttribute("aria-expanded")).toBe("true");
    box.setSelectionRange(start, end);
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(() => { box.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(false);
    expect(box.value).toBe("Before @c tail");
    expect([box.selectionStart, box.selectionEnd]).toEqual([start, end]);
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(world.calls.filter(([kind]) => kind === "send" || kind === "mail.send" || kind === "create")).toEqual([]);
  });

  it("suggests people after @, sends mentions by address on Enter, and keeps Shift+Enter for a new line", async () => {
    await mount();
    await open(/^Direct message: Bea Lund/);
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'), "message box");
    await type(box, "ping @c");
    const options = [...root.querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent);
    expect(options).toEqual(["Cal cal@acme.test"]);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    await key(box, "Enter");
    await settle();
    expect(box.value).toBe("ping @Cal ");
    await key(box, "Enter", { shiftKey: true });
    expect(world.calls.some((c) => c[0] === "send")).toBe(false);
    await key(box, "Enter");
    await settle();
    expect(world.calls).toContainEqual(["send", "c2", { body: "ping @{user:cal}" }]);
    expect(items().at(-1)).toBe("ping @Cal");
    expect(box.value).toBe("");
  });

  it.each(["Message","Subject"] as const)("does not send an existing thread reply while %s is being composed", async field => {
    const inMail = field === "Subject";
    await mount();
    await open(inMail ? /^Mail: Launch notes/ : /^Direct message: Bea Lund/);
    const body = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'), "message box");
    await type(body, "A finished earlier draft");
    const input = inMail ? must(root.querySelector<HTMLInputElement>('input[aria-label="Subject"]'), "subject box") : body;
    if (inMail) await type(input, "Earlier subject");
    const send = button(/^Send$/);
    await act(() => {
      input.dispatchEvent(new Event("compositionstart", { bubbles:true }));
      input.value="途中";
      input.dispatchEvent(new Event("input", { bubbles:true }));
      send.click();
    });
    const sendCalls = () => world.calls.filter(([call]) => call === "send");
    expect(sendCalls(), "Unfinished input must not send from the existing thread").toEqual([]);
    expect(send.disabled).toBe(true);
    await act(() => {
      input.value="確認済み";
      input.dispatchEvent(new Event("compositionend", { bubbles:true }));
    });
    expect(input.value).toBe("確認済み");
    expect(send.disabled).toBe(false);
    expect(sendCalls()).toEqual([]);
    await act(() => send.click());
    expect(sendCalls()).toEqual([inMail
      ? ["send","c3",{ body:"A finished earlier draft", subject:"確認済み" }]
      : ["send","c2",{ body:"確認済み" }]]);
  });

  it.each(["earlier option","fresh Enter"] as const)("keeps the exact existing thread draft through a same-turn mention event (%s)", async action => {
    await mount();
    await open(/^Direct message: Bea Lund/);
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'), "message box");
    const enter = () => box.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true, cancelable:true }));
    const sends = () => world.calls.filter(([name]) => name === "send");
    if (action === "earlier option") await type(box, "old @c");
    const earlier = root.querySelector('[role="option"]');
    const draft = action === "earlier option" ? "Keep this new private text" : "Current @c";
    await act(() => {
      box.value = draft;
      box.setSelectionRange(draft.length,draft.length);
      box.dispatchEvent(new Event("input", { bubbles:true }));
      if (action === "earlier option") earlier!.dispatchEvent(new MouseEvent("mousedown", { bubbles:true, cancelable:true }));
      else enter();
    });
    expect(sends(), "The latest mention must not send or replace the current draft").toEqual([]);
    expect(box.value, "The latest mention must not send or replace the current draft").toBe(
      action === "earlier option" ? draft : "Current @Cal ");
    if (action === "fresh Enter") {
      await settle();
      await act(() => { enter(); });
      expect(sends()).toEqual([["send","c2",{ body:"Current @{user:cal}" }]]);
    }
  });

  it("shows a send that waits offline as pending", async () => {
    world.sendResult = (m) => ({ pending: true, clientId: "q9", conversation: "c2", from: me, body: m.body, at: Date.now() });
    await mount();
    await open(/^Direct message: Bea Lund/);
    const box = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'), "message box");
    await type(box, "later");
    await key(box, "Enter");
    await settle();
    expect(root.querySelector(".msg-item[data-pending]")?.textContent).toContain("Waiting to send");
  });
});

describe("new conversations", () => {
  const dialog = () => document.querySelector('[role="dialog"]')!;
  const newOne = async () => { await act(async () => button(/^New$/).click()); await settle(); };
  const kind = async (name: string) => { await act(async () => [...dialog().querySelectorAll("button")].find((b) => b.textContent === name)!.click()); };

  it("starts a DM with a person picked by name", async () => {
    await mount();
    await newOne();
    const to = dialog().querySelector("#msg-new-dm") as HTMLInputElement;
    await act(async () => { to.focus(); });
    await type(to, "ca");
    await key(to, "Enter");
    expect(dialog().querySelector(".msg-chip")?.textContent).toContain("Cal");
    await act(async () => button(/^Message$/).click());
    await settle();
    expect(world.calls).toContainEqual(["create", { kind: "dm", members: ["user:cal"] }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector(".msg-thread h2")?.textContent).toBe("Cal");
  });

  it("is written from the keyboard alone: a name, Enter to go there, and the message", async () => {
    await mount();
    button(/^New$/).focus();
    await newOne();
    const to = dialog().querySelector("#msg-new-dm") as HTMLInputElement;
    expect(document.activeElement).toBe(to);
    await key(to, "Enter"); // nobody chosen yet
    expect(world.calls.filter(([op]) => op === "create")).toEqual([]);
    await type(to, "ca");
    await key(to, "Enter");
    await key(to, "Enter");
    await settle();
    expect(world.calls).toContainEqual(["create", { kind: "dm", members: ["user:cal"] }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // Not on New, which a typed space would press again.
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('textarea[aria-label="Message"]')));
  });

  it("keeps the keyboard in the new conversation while it is read, not in the page search", async () => {
    const stop = installFocusKeeper(document.body);
    const outside = document.createElement("input");
    document.body.prepend(outside);
    try {
      await mount();
      button(/^New$/).focus();
      await newOne();
      const to = dialog().querySelector("#msg-new-dm") as HTMLInputElement;
      await type(to, "ca");
      await key(to, "Enter");
      const went: Element[] = [];
      const note = (e: FocusEvent) => { went.push(e.target as Element); };
      document.addEventListener("focusin", note);
      await key(to, "Enter");
      await settle();
      await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('textarea[aria-label="Message"]')));
      document.removeEventListener("focusin", note);
      const inside = root.querySelector(".msg-thread");
      expect(went.length).toBeGreaterThan(1);
      expect(went.every((el) => inside?.contains(el))).toBe(true);
      expect(inside?.hasAttribute("tabindex")).toBe(false); // the conversation as a whole takes no focus ring
    } finally { stop(); outside.remove(); }
  });

  it("asks before Escape drops a channel's title, and not for a name alone", async () => {
    await mount();
    await newOne();
    const to = dialog().querySelector("#msg-new-dm") as HTMLInputElement;
    await type(to, "ca");
    await key(to, "Enter");
    await key(to, "Escape");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await newOne();
    await kind("Channel");
    const title = dialog().querySelector('input[placeholder="design-reviews"]') as HTMLInputElement;
    await type(title, "launch");
    await key(title, "Escape");
    expect(document.body.textContent).toContain("Leave without saving?");
    await act(async () => button(/^Keep editing$/).click());
    expect(title.value).toBe("launch");
  });

  it("does not open a DM for a superseded recipient before repaint", async () => {
    await mount();
    await newOne();
    const to = dialog().querySelector("#msg-new-dm") as HTMLInputElement;
    await act(() => { to.focus(); });
    await type(to, "ca");
    const old = dialog().querySelector('[role="option"]') as HTMLElement;
    expect(old.textContent).toContain("Cal");
    await act(() => {
      to.value = "bea";
      to.dispatchEvent(new Event("input", { bubbles: true }));
      to.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      old.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      button(/^Message$/).click();
    });
    expect(world.calls.filter(([op]) => op === "create")).toEqual([]);
    expect(dialog().querySelector(".msg-chip")).toBeNull();
    expect(to.value).toBe("bea");
    await key(to, "Enter");
    expect(dialog().querySelector(".msg-chip")?.textContent).toContain("Bea Lund");
    await act(async () => button(/^Message$/).click());
    await settle();
    expect(world.calls.filter(([op]) => op === "create")).toEqual([["create", { kind: "dm", members: ["user:bea"] }]]);
  });

  it("keeps one recipient when ArrowDown and Enter are followed by a stale option click", async () => {
    world.similarNames = true;
    await mount();
    await newOne();
    const to = dialog().querySelector("#msg-new-dm") as HTMLInputElement;
    await act(() => { to.focus(); });
    await type(to, "ca");
    const rows = dialog().querySelectorAll<HTMLElement>('[role="option"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Cal");
    expect(rows[1]?.textContent).toContain("Cameron");
    const fire = (key: string) => to.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(() => {
      fire("ArrowDown");
      fire("Enter");
      (rows[0] as HTMLElement).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    expect(dialog().querySelector(".msg-chip")?.getAttribute("title")).toBe("user:cameron");
    expect(world.calls.filter(([op]) => op === "create")).toEqual([]);
    await act(async () => button(/^Message$/).click());
    await settle();
    expect(world.calls.filter(([op]) => op === "create")).toEqual([["create", { kind: "dm", members: ["user:cameron"] }]]);
  });

  it("keeps channel recipients when Backspace repeats after erasing the query", async () => {
    await mount();
    await newOne();
    await kind("Channel");
    const members = dialog().querySelector<HTMLInputElement>("#msg-new-members")!;
    const chips = () => [...dialog().querySelectorAll(".msg-chip")].map(chip => chip.getAttribute("title"));
    for (const address of ["bea@acme.test", "user:alex"]) {
      await type(members, address);
      await key(members, "Enter");
    }
    expect(chips()).toEqual(["user:bea", "user:alex"]);
    await type(members, "typo");
    await key(members, "Backspace");
    await type(members, "");
    const backspace = (repeat: boolean) => act(() => {
      members.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", repeat, bubbles: true, cancelable: true }));
    });
    await backspace(true);
    await backspace(true);
    expect(chips()).toEqual(["user:bea", "user:alex"]);
    await backspace(false);
    expect(chips()).toEqual(["user:bea"]);
    expect(world.calls.filter(([op]) => op === "create" || op === "send")).toEqual([]);
  });

  it("starts a channel in a workspace or project", async () => {
    await mount();
    await newOne();
    await kind("Channel");
    const title = [...dialog().querySelectorAll("label")].find((l) => l.textContent === "Title")!;
    await type(document.getElementById(title.getAttribute("for")!) as HTMLInputElement, "launch-room");
    const scope = dialog().querySelector("select")!;
    expect([...scope.options].map((o) => o.textContent)).toEqual(["Studio", "Studio › Launch"]);
    await act(async () => { scope.value = "project:p1"; scope.dispatchEvent(new Event("change", { bubbles: true })); });
    const members = dialog().querySelector<HTMLInputElement>("#msg-new-members")!;
    await type(members, "bea@acme.test");
    await key(members, "Enter");
    await act(async () => button(/^Create channel$/).click());
    await settle();
    expect(world.calls).toContainEqual(["create", { kind: "channel", title: "launch-room", scope: { kind: "project", id: "p1" }, members: ["user:bea"] }]);
  });

  it("starts a channel for the project whose page asked for one", async () => {
    await mount(session({ channel: "p1", at: "1" }));
    expect(dialog().querySelector("select")!.value).toBe("project:p1");
    await type(document.activeElement as HTMLInputElement, "launch-room");
    await act(async () => button(/^Create channel$/).click());
    await settle();
    expect(world.calls).toContainEqual(["create", { kind: "channel", title: "launch-room", scope: { kind: "project", id: "p1" }, members: [] }]);
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  it("starts a channel where it would start one anyway when the project asked for is not there", async () => {
    await mount(session({ channel: "gone" }));
    expect(dialog().querySelector("select")!.value).toBe("workspace:ws1");
  });

  it("does not create a channel in the previous workspace when changing its destination and clicking immediately", async () => {
    await mount();
    await newOne();
    await kind("Channel");
    await type(dialog().querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')!, "project-only");
    const select = dialog().querySelector("select")!;
    const create = button(/^Create channel$/);
    const calls = () => world.calls.filter(([call]) => call === "create");
    await act(() => {
      select.value = "project:p1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      create.click();
    });
    expect(calls()).toEqual([]);
    expect(dialog()).toBeTruthy();
    await act(() => button(/^Create channel$/).click());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(calls()).toEqual([["create", { kind: "channel", title: "project-only", scope: { kind: "project", id: "p1" }, members: [] }]]);
  });

  it("submits a new channel only once and keeps its form after a refusal", async () => {
    let refuse!: () => void;
    const waiting = new Promise<void>((_, reject) => { refuse = () => reject(new Error("Fixture creation refused")); });
    void waiting.catch(() => {});
    world.createGate = waiting;
    await mount();
    await newOne();
    await kind("Channel");
    const title = dialog().querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')!;
    await type(title, "one-channel");
    const create = button(/^Create channel$/), cancel = button(/^Cancel$/);
    const calls = () => world.calls.filter(([call]) => call === "create");
    await act(() => { create.click(); create.click(); cancel.click(); });
    try {
      expect(calls()).toEqual([["create", { kind: "channel", title: "one-channel", scope: { kind: "workspace", id: "ws1" }, members: [] }]]);
      expect(dialog()).toBeTruthy();
      expect(title.closest("fieldset")?.disabled).toBe(true);
    } finally { await act(() => refuse()); }
    await vi.waitFor(() => expect(dialog().textContent).toContain("Fixture creation refused"));
    expect(title.value).toBe("one-channel");
    expect(calls()).toHaveLength(1);
    world.createGate = null;
    await act(() => button(/^Create channel$/).click());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(calls()).toHaveLength(2);
  });

  it("says who was picked for a mail, and who was taken off, in a line that was there before", async () => {
    await mount();
    await newOne();
    await kind("Mail");
    const to = dialog().querySelector<HTMLInputElement>("#msg-new-to"), said = to?.closest(".msg-field")?.querySelector('[role="status"]');
    if (!to || !said) throw new Error("No line beside the To box");
    expect(said.textContent).toBe("");
    await act(() => to.focus());
    await type(to, "bea");
    await key(to, "Enter");
    await vi.waitFor(() => expect(said.textContent).toBe("Bea Lund added"));
    await key(to, "Backspace");
    await vi.waitFor(() => expect(said.textContent).toBe("Bea Lund removed"));
  });

  it.each(["Subject","Message"] as const)("waits for finished %s composition in new mail", async field => {
    await mount();
    await newOne();
    await kind("Mail");
    const to = dialog().querySelector<HTMLInputElement>("#msg-new-to")!;
    await type(to, "user:bea");
    await key(to, "Enter");
    const label = (name: string) => [...dialog().querySelectorAll("label")].find(l => l.textContent === name)!;
    const subject = document.getElementById(label("Subject").htmlFor) as HTMLInputElement;
    const message = document.getElementById(label("Message").htmlFor) as HTMLTextAreaElement;
    await type(subject, "Reviewed subject");
    await type(message, "Reviewed content");
    const composing = field === "Subject" ? subject : message;
    const send = button(/^Send mail$/);
    await act(() => {
      composing.dispatchEvent(new Event("compositionstart", { bubbles:true }));
      composing.value = "途中";
      composing.dispatchEvent(new Event("input", { bubbles:true }));
      send.click();
    });
    const deliveries = () => world.calls.filter(([call]) => call === "mail.send");
    expect(deliveries(), "Unfinished composition must not send new mail").toEqual([]);
    expect(send.disabled).toBe(true);
    await act(() => {
      composing.value = "確認済み";
      composing.dispatchEvent(new Event("compositionend", { bubbles:true }));
    });
    expect(composing.value).toBe("確認済み");
    expect(deliveries()).toEqual([]);
    expect(send.disabled).toBe(false);
    await act(() => send.click());
    expect(deliveries()).toEqual([["mail.send", {
      to:["user:bea"], subject:field === "Subject" ? "確認済み" : "Reviewed subject",
      body:field === "Message" ? "確認済み" : "Reviewed content",
    }]]);
  });

  it("closes confirmed mail without resending when opening its thread fails", async () => {
    await mount();
    await newOne();
    await kind("Mail");
    const to = dialog().querySelector<HTMLInputElement>("#msg-new-to")!;
    await type(to, "user:bea");
    await key(to, "Enter");
    const labels = [...dialog().querySelectorAll("label")];
    await type(document.getElementById(labels.find(l => l.textContent === "Subject")!.htmlFor) as HTMLInputElement, "Confirmed mail with failed opening");
    await type(document.getElementById(labels.find(l => l.textContent === "Message")!.htmlFor) as HTMLTextAreaElement, "One copy.");
    await act(async () => button(/^Send mail$/).click());
    await vi.waitFor(() => expect(world.calls.filter(c => c[0] === "mail.send")).toHaveLength(1));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await vi.waitFor(() => expect(root.textContent).toContain("Confirmed mail with failed opening"));
    expect(world.calls.filter(c => c[0] === "mail.send")).toHaveLength(1);
  });

  it("refuses a remote address while the org does not exchange mail outside, and sends mail to it once it does", async () => {
    await mount();
    await newOne();
    await kind("Mail");
    const to = () => dialog().querySelector<HTMLInputElement>("#msg-new-to")!;
    await type(to(), "user:zed@other.example");
    await key(to(), "Enter");
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Acme does not exchange mail with other organisations");
    expect(to().getAttribute("aria-invalid")).toBe("true");
    expect(dialog().querySelector(".msg-chip")).toBeNull();
    await act(async () => button(/^Cancel$/).click());

    act(() => render(null, root));
    world.outside = true;
    await mount();
    await newOne();
    await kind("Mail");
    await type(to(), "user:zed@other.example");
    await key(to(), "Enter");
    expect(dialog().querySelector(".msg-chip")?.textContent).toContain("zed@other.example");
    // PTL-03: it says the mail leaves Acme, and how it travels
    const route = () => dialog().querySelector('[aria-label="Sending outside"]');
    expect(route()?.textContent).toContain("Outside Acme");
    expect([...(route()?.querySelectorAll(".msg-route-stop") ?? [])].map((e) => e.textContent)).toEqual(["Your portal", "other.example"]);
    expect(route()?.textContent).toContain("signed by your portal");
    // a bare address of another portal's bot is fine too; a typo is not
    await type(to(), "bot:zed/helper@other");
    await key(to(), "Enter");
    await type(to(), "user:zed@@other");
    await key(to(), "Enter");
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("is not an address");
    await type(to(), "");
    const labels = [...dialog().querySelectorAll("label")];
    await type(document.getElementById(labels.find((l) => l.textContent === "Subject")!.getAttribute("for")!) as HTMLInputElement, "Partner launch");
    await type(document.getElementById(labels.find((l) => l.textContent === "Message")!.getAttribute("for")!) as HTMLTextAreaElement, "Dates attached.");
    await act(async () => button(/^Send mail$/).click());
    await settle();
    expect(world.calls).toContainEqual(["mail.send", { to: ["user:zed@other.example", "bot:zed/helper@other"], subject: "Partner launch", body: "Dates attached." }]);
  });
});

describe("follow-up from My requests (PTL-18)", () => {
  it("opens a new direct message to the named person, sent only when the person presses Message", async () => {
    await mount(session({ to: "Bea Lund" }));
    expect(document.querySelector('[role="dialog"]')?.querySelector<HTMLInputElement>("#msg-new-dm")?.value).toBe("Bea Lund");
    expect(world.calls.some((c) => c[0] === "create")).toBe(false);
    await act(async () => button(/^Message$/).click());
    await settle();
    expect(world.calls).toContainEqual(["create", { kind: "dm", members: ["user:bea"] }]);
  });
});

describe("sending outside (PTL-03)", () => {
  const dialog = () => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) throw new Error("No dialog open");
    return d;
  };
  const newOne = async () => { await act(async () => button(/^New$/).click()); await settle(); };
  const kind = async (name: string) => { await act(async () => [...dialog().querySelectorAll("button")].find((b) => b.textContent === name)?.click()); };
  it("marks a thread with someone on another portal, and says nothing for one inside the org", async () => {
    world.outside = true;
    await mount();
    await open(/^Direct message: Bea Lund/);
    expect(root.textContent).not.toContain("Outside Acme");
    await open(/^Mail: Launch notes/);
    const line = [...root.querySelectorAll('[role="note"]')].find((e) => e.textContent?.includes("Outside Acme"));
    expect(line?.textContent).toContain("Goes from Your portal to other.example, signed by your portal.");
  });

  it.each(["keyboard", "pointer", "unfocused", "background"] as const)(
    "distinguishes selected recipients with the same label without stealing focus on %s removal", async mode => {
    world.equalNames = true;
    const owned = vi.spyOn(document, "hasFocus").mockReturnValue(mode !== "background");
    try {
      await mount();
      await act(() => button(/^New$/).click());
      const dialog = must(root.querySelector('[role="dialog"]'));
      const mail = must([...dialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(el => el.textContent === "Mail"));
      await act(() => mail.click());
      const to = must(dialog.querySelector<HTMLInputElement>("#msg-new-to"));
      to.focus();
      for (const email of ["dana.first@acme.test", "dana.second@acme.test"]) {
        await type(to, "Dana");
        expect([...dialog.querySelectorAll('[role="option"]')].some(o => o.textContent?.includes(email))).toBe(true);
        await key(to, "Enter");
      }
      const chips = () => [...dialog.querySelectorAll(".msg-chip")];
      expect(chips().map(c => c.textContent)).toEqual(["Dana· user:dana-first", "Dana· user:dana-second"]);
      const second = must(button(/^Remove Dana \(user:dana-second\)$/));
      const subject = must(dialog.querySelector<HTMLInputElement>('input[id]:not(#msg-new-to)'));
      if (mode === "unfocused") subject.focus();
      else second.focus();
      await act(() => { second.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 })); });
      expect(chips().map(c => c.getAttribute("title"))).toEqual(["user:dana-first"]);
      expect(chips()[0]?.textContent).toBe("Dana");
      expect(chips()[0]?.querySelector("button")?.getAttribute("aria-label")).toBe("Remove Dana");
      if (mode === "keyboard") expect(document.activeElement).toBe(to);
      else expect(document.activeElement).not.toBe(to);
      if (mode === "unfocused") expect(document.activeElement).toBe(subject);
      expect(to.value).toBe("");
      expect(world.calls.some(([k]) => k === "send" || k === "mail.send" || k === "create")).toBe(false);
    } finally {
      owned.mockRestore();
    }
  });

  it("names no other portal in a new message to someone inside the org", async () => {
    world.outside = true;
    await mount();
    await newOne();
    await kind("Mail");
    const to = dialog().querySelector<HTMLInputElement>("#msg-new-to");
    if (!to) throw new Error("No To field");
    await type(to, "Bea Lund");
    await key(to, "Enter");
    expect(dialog().querySelector(".msg-chip")?.textContent).toContain("Bea Lund");
    expect(dialog().querySelector('[aria-label="Sending outside"]')).toBeNull();
  });
});

describe("members and links", () => {
  it("lets the channel's creator remove and add members", async () => {
    await mount();
    await open(/^Channel: design/);
    await act(async () => button(/^Members$/).click());
    const sheet = () => document.querySelector(".mini-sheet, [role='dialog']")!;
    expect([...sheet().querySelectorAll(".msg-member-name")].map((e) => e.textContent)).toEqual(["You", "Bea Lund", "Cal", "scout (Bea Lund's bot)"]);
    await act(async () => button(/^Remove Cal$/).click());
    await settle();
    expect(world.calls).toContainEqual(["members", "c1", { remove: ["user:cal"] }]);
    const add = sheet().querySelector<HTMLInputElement>("#msg-add-member")!;
    await type(add, "Cal");
    await key(add, "Enter");
    await act(async () => button(/^Add to channel$/).click());
    await settle();
    expect(world.calls).toContainEqual(["members", "c1", { add: ["user:cal"] }]);
  });

  const heading = () => root.querySelector(".msg-thread-title h2")!.textContent;
  const field = () => document.querySelector<HTMLInputElement>("[role=dialog] input")!;

  it("renames a channel for whoever started it, keeping the words when it could not be done", async () => {
    const asked: unknown[] = [];
    await mount();
    await open(/^Channel: design/);
    await act(async () => button(/^Rename channel$/).click());
    expect(field().value).toBe("design");
    world.onRename = async () => { throw { code: "forbidden", message: "Only the person who started this channel or an org admin can rename it." }; };
    await type(field(), "  posters ");
    await act(async () => button(/^Rename$/).click());
    await settle();
    expect(document.querySelector("[role=dialog] [role=alert]")!.textContent).toContain("only the person who started this channel");
    expect(heading()).toBe("# design");
    world.onRename = async (id, title) => { asked.push([id, title]); world.convs.find((c) => c.id === id)!.title = title; return title; };
    await key(field(), "Enter");
    await settle();
    expect(asked).toEqual([["c1", "posters"]]);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(heading()).toBe("# posters");
    expect(button(/^Channel: posters/)).toBeTruthy();
  });

  it("says what somebody else called it meanwhile, before it puts another name over that", async () => {
    const asked: unknown[] = [];
    const said = () => document.querySelector("[role=dialog] [role=alert]")?.textContent;
    await mount();
    await open(/^Channel: design/);
    await act(async () => button(/^Rename channel$/).click());
    await type(field(), "flyers");
    // It reached this Mini while the dialog was open.
    world.convs.find((c) => c.id === "c1")!.title = "posters";
    await act(async () => { emitPortal("portal.event", { account: "acct", orgId: "org1", action: "conversation.renamed", targetId: "c1", detail: { conversation: "c1" } }); await new Promise((r) => setTimeout(r, 450)); });
    await settle();
    // It did not reach it, and the portal says so.
    world.onRename = async (id, title, was) => {
      asked.push([title, was]);
      if (was !== "print") throw { code: "conflict", status: 409, message: "Somebody renamed it.", detail: { code: "renamed", title: "print" } };
      world.convs.find((c) => c.id === id)!.title = title; return title;
    };
    await act(async () => button(/^Rename$/).click());
    expect([asked, said()]).toEqual([[], "Somebody called it “posters” meanwhile. Press Rename again to call it “flyers”."]);
    await act(async () => button(/^Rename$/).click());
    await settle();
    expect(said()).toBe("Somebody called it “print” meanwhile. Press Rename again to call it “flyers”.");
    expect(field().value).toBe("flyers");
    await act(async () => button(/^Rename$/).click());
    await settle();
    expect(asked).toEqual([["flyers", "posters"], ["flyers", "print"]]);
    expect([document.querySelector("[role=dialog]"), heading()]).toEqual([null, "# flyers"]);
  });

  it("asks for a title, refuses one Mini keeps, and asks nothing of the portal for the same one", async () => {
    world.onRename = async () => { throw new Error("not asked"); };
    await mount();
    await open(/^Channel: design/);
    await act(async () => button(/^Rename channel$/).click());
    const said = () => document.querySelector("[role=dialog] [role=alert]")?.textContent;
    await type(field(), " ");
    await act(async () => button(/^Rename$/).click());
    expect(said()).toBe("Give the channel a title.");
    await type(field(), "comments:dev.mini.canvas:x");
    await act(async () => button(/^Rename$/).click());
    expect(said()).toContain("for its own discussions");
    await type(field(), "design");
    await act(async () => button(/^Rename$/).click());
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  it("offers it to nobody else, nor for a channel joined by its name or a direct message", async () => {
    world.convs.find((c) => c.id === "c1")!.createdBy = "bea";
    await mount();
    await open(/^Channel: design/);
    expect(button(/^Rename channel$/)).toBeUndefined();
    world.convs.find((c) => c.id === "c1")!.createdBy = "amy";
    (world.convs.find((c) => c.id === "c1") as { open?: boolean }).open = true;
    await open(/^Direct message: Bea Lund/);
    expect(button(/^Rename channel$/)).toBeUndefined();
    await open(/^Channel: design/);
    expect(button(/^Rename channel$/)).toBeUndefined();
  });

  it("shows a name somebody else gave in the open conversation and its row", async () => {
    await mount();
    await open(/^Channel: design/);
    world.convs.find((c) => c.id === "c1")!.title = "posters";
    await act(async () => { emitPortal("portal.event", { account: "acct", orgId: "org1", action: "conversation.renamed", targetId: "c1", detail: { conversation: "c1" } }); await new Promise((r) => setTimeout(r, 450)); });
    await settle();
    expect(heading()).toBe("# posters");
    expect(button(/^Channel: posters/)).toBeTruthy();
  });

  const peopleChanged = async (id = "c1") => {
    await act(async () => { emitPortal("portal.event", { account: "acct", orgId: "org1", action: "conversation.members", targetId: id, detail: { conversation: id } }); await new Promise((r) => setTimeout(r, 450)); });
    await settle();
  };

  it("shows who a teammate added to the open channel, and a channel this person was added to, before anybody writes there", async () => {
    const design = world.convs.find((c) => c.id === "c1")!, kept = world.convs;
    world.convs = [design];
    await mount();
    await open(/^Channel: design/);
    const had = design.members.length;
    design.members = [...design.members, "user:dee"] as never;
    await peopleChanged();
    expect(root.querySelector(".msg-thread-title")!.textContent).toContain(`${had + 1} members`);
    world.convs = [design, { ...design, id: "c9", title: "posters", head: 0 }, ...kept.filter((c) => c !== design)];
    await peopleChanged("c9");
    expect(button(/^Channel: posters/)).toBeTruthy();
  });

  it("closes a channel for whoever was taken out of it while it was open", async () => {
    await mount();
    await open(/^Channel: design/);
    expect(items().length).toBeGreaterThan(0);
    world.convs = world.convs.filter((c) => c.id !== "c1");
    world.onGet = (id) => { if (id === "c1") throw { code: "forbidden", status: 403, message: "You are not in this conversation.", detail: { code: "not_a_member" } }; };
    await peopleChanged();
    expect(button(/^Channel: design/)).toBeUndefined();
    expect(items()).toEqual([]);
    expect(root.textContent).toContain("You are not in this conversation");
  });

  const on = (...ids: string[]) => ids.map((userId) => ({ userId, name: { amy: "Amy", bea: "Bea Lund", cal: "Cal" }[userId]!, email: `${userId}@acme.test`, role: "member" }));
  const everyone = async (name = /^Add everyone on Studio$/) => { await act(async () => button(name).click()); await settle(); };
  const said = () => document.querySelector(".msg-everyone [role='status']")!.textContent;
  const chips = () => [...document.querySelectorAll(".msg-chip")].map((c) => c.textContent);

  it("puts everyone on the workspace who is not in the channel in the field, and adds them only when told to", async () => {
    world.onPlace = async () => on("amy", "bea", "cal");
    await mount();
    await open(/^Channel: design/);
    await act(async () => button(/^Members$/).click());
    await everyone();
    expect(said()).toBe("Everyone on Studio is here already.");
    await act(async () => button(/^Remove Cal$/).click());
    await settle();
    await everyone();
    expect(chips()).toEqual(["Cal"]);
    expect(said()).toContain("Added 1 person.");
    expect(world.calls.some(([kind, , change]) => kind === "members" && (change as { add?: unknown }).add)).toBe(false);
    await act(async () => button(/^Add to channel$/).click());
    await settle();
    expect(world.calls).toContainEqual(["members", "c1", { add: ["user:cal"] }]);
  });

  it("starts a channel with everyone on its project but one who was taken out", async () => {
    const asked: string[] = [];
    world.onPlace = async (kind, id) => { asked.push(`${kind}:${id}`); return on("amy", "bea", "cal"); };
    await mount(session({ channel: "p1", at: "1" }));
    await everyone(/^Add everyone on Launch$/);
    expect(asked).toEqual(["project:p1"]);
    expect(chips()).toEqual(["Bea Lund", "Cal"]);
    await act(async () => button(/^Remove Cal$/).click());
    const title = [...document.querySelectorAll("[role=dialog] label")].find((l) => l.textContent === "Title")!;
    await type(document.getElementById(title.getAttribute("for")!) as HTMLInputElement, "Posters");
    await act(async () => button(/^Create channel$/).click());
    await settle();
    expect(world.calls).toContainEqual(["create", expect.objectContaining({ title: "Posters", members: ["user:bea"] })]);
  });

  it("starts a channel only where the person may write, and says so when that is nowhere", async () => {
    const places = () => [...document.querySelectorAll<HTMLSelectElement>("[role='dialog'] select")].flatMap((x) => [...x.options].map((o) => o.textContent));
    const s = session({ channel: "p1", at: "1" });
    s.org.workspaces[0].role = "viewer";
    s.org.workspaces.push({ id: "acct/ws2", name: "Field", role: "member", projects: [] } as unknown as Session["org"]["workspaces"][number]);
    await mount(s);
    expect(places()).toContain("Field");
    expect(places()).not.toContain("Studio");
    await act(() => render(null, root));
    const only = session({ channel: "p1", at: "1" });
    for (const w of only.org.workspaces) { w.role = "viewer"; for (const p of w.projects ?? []) p.role = "viewer"; }
    await mount(only);
    expect(places()).toEqual([]);
    expect(document.querySelector("[role='dialog']")?.textContent).toContain("You can only look in the workspaces and projects you are in, so you cannot start a channel there.");
  });

  it("holds the button until they are in the field, and leaves them out when another place is picked meanwhile", async () => {
    let answer!: (people: Awaited<ReturnType<typeof import("./portal").scopeMembers>>) => void;
    world.onPlace = () => new Promise((done) => { answer = done; });
    await mount(session({ channel: "p1", at: "1" }));
    await everyone(/^Add everyone on Launch$/);
    expect(button(/^Create channel$/).disabled).toBe(true);
    const scope = [...document.querySelectorAll<HTMLSelectElement>("[role='dialog'] select")].find((x) => [...x.options].some((o) => o.value === "workspace:ws1"))!;
    await act(async () => { scope.value = "workspace:ws1"; scope.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(button(/^Create channel$/).disabled).toBe(false);
    answer(on("bea", "cal"));
    await settle();
    expect(chips()).toEqual([]);
    expect(button(/^Add everyone on Studio$/)).toBeTruthy();
  });

  it("says so when nobody else is there, or the list could not be read", async () => {
    world.onPlace = async () => on("amy");
    await mount(session({ channel: "p1", at: "1" }));
    await everyone(/^Add everyone on Launch$/);
    expect(said()).toBe("Nobody else is on Launch.");
    world.onPlace = async () => { throw new Error("offline"); };
    await everyone(/^Add everyone on Launch$/);
    expect(said()).toBe("Who is on Launch could not be read. Try again.");
    expect(button(/^Create channel$/).disabled).toBe(false);
    expect(chips()).toEqual([]);
  });

  it("opens a thread at the message a notification links to, paging back to find it", async () => {
    await mount(session({ conversation: "c1", message: "c1-m3" }));
    expect(world.calls).toContainEqual(["history", "c1", 0, 10]);
    const hit = root.querySelector(".msg-item[data-highlight]")!;
    expect(hit.getAttribute("data-id")).toBe("c1-m3");
    expect(hit.textContent).toContain("message 3");
  });

  it("keeps a linked message retriable when an earlier history page cannot be read", async () => {
    world.linkHistoryFailure = true;
    await mount(session({ conversation: "c1", message: "c1-m3" }));
    expect(document.body.textContent).not.toContain("That message is no longer in this conversation.");
    expect(items()).toContain("message 60");
    world.linkHistoryFailure = false;
    const retry = button(/^Retry linked message$/);
    await act(() => { retry.click(); retry.click(); });
    await settle();
    expect(world.calls.filter(([kind, id, since, limit]) => kind === "history" && id === "c1" && since === 0 && limit === 10)).toHaveLength(2);
    expect(root.querySelector(".msg-item[data-highlight]")?.getAttribute("data-id")).toBe("c1-m3");
    expect(world.calls.some(([kind]) => kind === "send")).toBe(false);
  });

  it("lets a reader continue a bounded search for a real linked message in older history", async () => {
    world.messages.c1 = Array.from({ length: 1055 }, (_, i) => stored("c1", i + 1));
    world.convs[0].head = 1055;
    const olderReads = () => world.calls.filter(([kind, id, since, limit]) => kind === "history" && id === "c1" && since !== undefined && limit !== 1);
    await mount(session({ conversation: "c1", message: "c1-m3" }));
    expect(olderReads()).toHaveLength(20);
    expect(root.querySelector(".msg-item[data-highlight]")).toBeNull();
    expect(document.body.textContent).not.toContain("That message is no longer in this conversation.");
    expect(root.textContent).toContain("Earlier messages remain to be checked.");
    const next = button(/^Continue linked message search$/);
    await act(() => { next.click(); next.click(); });
    await settle();
    expect(olderReads()).toHaveLength(21);
    expect(olderReads().at(-1)).toEqual(["history", "c1", 0, 5]);
    expect(root.querySelector(".msg-item[data-highlight]")?.getAttribute("data-id")).toBe("c1-m3");
    expect(root.textContent).not.toContain("Earlier messages remain to be checked.");
    expect(world.calls.some(([kind]) => kind === "send")).toBe(false);
    // A thousand messages are drawn here, which takes most of the usual five seconds while the computer builds something else.
  }, 20_000);

  it("does not show a late linked-message warning after leaving its conversation", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    world.linkHistoryGate = held;
    await mount(session({ conversation: "c1", message: "c1-m3" }));
    expect(world.calls).toContainEqual(["history", "c1", 0, 10]);
    await open(/^Direct message: Bea Lund/);
    expect(items()).toContain("Lunch?");
    await act(async () => { release(); });
    await settle();
    expect(document.body.textContent).not.toContain("That message is no longer in this conversation.");
    expect(items()).toContain("Lunch?");
    expect(root.querySelector(".msg-item[data-highlight]")).toBeNull();

    await mount(session({ conversation: "c1", message: "truly-missing" }));
    expect(document.body.textContent).toContain("That message is no longer in this conversation.");
  });

  it("pages back as far as it takes to reach an old message", async () => {
    world.messages.c1 = Array.from({ length: 130 }, (_, i) => stored("c1", i + 1));
    world.convs[0].head = 130;
    await mount(session({ conversation: "c1", message: "c1-m5" }));
    expect(world.calls.filter((c) => c[0] === "history" && c[1] === "c1" && c[2] !== undefined && c[3] !== 1)).toEqual([["history", "c1", 30, 50], ["history", "c1", 0, 30]]);
    expect(root.querySelector(".msg-item[data-highlight]")?.getAttribute("data-id")).toBe("c1-m5");
    expect(items()).toHaveLength(131);
  });
});

// The type checker sees the fake's shapes as the SDK's.
export type _Shapes = [ChatMessage, Conversation, MailItem];

it.each(["confirmed", "queued", "refused", "different receipt", "newer draft", "next thread", "different account"] as const)(
  "announces only a confirmed Portal composer send (%s)", async scenario => {
    let resolve!: (result: ChatMessage) => void;
    let reject!: (error: Error) => void;
    const held = new Promise<ChatMessage>((ok, fail) => { resolve = ok; reject = fail; });
    world.sendResult = () => held;
    await mount();
    await open(/^Direct message: Bea Lund/);
    const message = () => must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    const feedback = () => root.querySelector(".msg-compose [role=status]")?.textContent ?? "";
    const send = button(/^Send$/);
    const body = "One deliberate message in the current thread";
    await type(message(), body);
    send.focus();
    await act(() => send.click());
    expect.soft(feedback()).toBe("Sending…");
    expect.soft(document.activeElement).toBe(message());
    expect.soft(root.querySelector(".msg-sent-icon")).toBeNull();
    expect(world.calls.filter(([method]) => method === "send")).toEqual([["send", "c2", { body }]]);

    if (scenario === "newer draft") await type(message(), "Keep this next draft");
    if (scenario === "next thread") { await open(/^Channel: design/); await type(message(), "Keep the other channel draft"); }
    if (scenario === "different account") {
      const other = session({ conversation: "c2" });
      other.account = "other-acct";
      await mount(other);
      await type(message(), "Keep this account's draft");
      expect.soft(feedback()).toBe("");
    }
    const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'));
    search.focus();
    const receipt = stored("c2", 2, { from: me, body });
    await act(async () => {
      if (scenario === "refused") reject(new Error("Fixture refused the send"));
      else if (scenario === "queued") resolve({ pending: true, clientId: "pending-one", conversation: "c2", from: me, body, at: receipt.at });
      else if (scenario === "different receipt") resolve(stored("c2", 2, { body: "A different earlier reply", from: "user:bea" as Address }));
      else resolve(receipt);
      await held.catch(() => {});
    });
    await settle();
    expect.soft(document.activeElement).toBe(search);
    expect(feedback()).toBe(scenario === "confirmed" ? "Sent to Portal" : "");
    expect(!!root.querySelector(".msg-sent-icon")).toBe(scenario === "confirmed");
    if (scenario === "queued") expect(root.textContent).toContain("Waiting to send");
    if (scenario === "refused") expect(message().value).toBe(body);
    if (scenario === "newer draft") expect(message().value).toBe("Keep this next draft");
    if (scenario === "next thread") expect(message().value).toBe("Keep the other channel draft");
    if (scenario === "different account") expect(message().value).toBe("Keep this account's draft");
    if (scenario === "confirmed") {
      expect(message().value).toBe("");
      await type(message(), "Then I draft something new");
      expect(feedback()).toBe("");
    }
    expect(world.calls.filter(([method]) => method === "send")).toHaveLength(1);
  },
);

it("sends the current Portal message only once and keeps text typed before confirmation", async () => {
  let confirm!: (message: Message) => void;
  const held = new Promise<Message>(resolve => { confirm = resolve; });
  world.sendResult = () => held;
  await mount();
  await open(/^Direct message: Bea Lund/);
  const field = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
  await type(field, "Old text");
  const send = button(/^Send$/);
  const input = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => {
    input("The message I meant to send");
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    send.click();
  });
  try {
    expect(world.calls.filter(([call]) => call === "send")).toEqual([["send", "c2", { body: "The message I meant to send" }]]);
    await type(field, "My next draft");
  } finally { await act(async () => { confirm(stored("c2", 2, { body: "The message I meant to send", from: me })); await held; }); }
  await vi.waitFor(() => expect(items()).toContain("The message I meant to send"));
  expect(field.value).toBe("My next draft");
  expect(world.calls.filter(([call]) => call === "send")).toHaveLength(1);
});

it.each([true, false])("keeps a late conversation send refusal on its original view (switch: %s)", async (move) => {
  let refuse!: (error: Error) => void;
  const held = new Promise<never>((_resolve, reject) => { refuse = reject; });
  world.sendResult = () => held;
  await mount();
  await open(/^Direct message: Bea Lund/);
  const message = () => {
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
    if (!box) throw new Error("the Message box is not on the page");
    return box;
  };
  await type(message(), "A private first conversation draft");
  await act(() => button(/^Send$/).click());
  expect(world.calls.filter(([call]) => call === "send")).toEqual([
    ["send", "c2", { body: "A private first conversation draft" }],
  ]);
  if (move) {
    await open(/^Channel: design/);
    await type(message(), "Different channel draft");
  }
  const failure = "The first conversation refused the fixture message.";
  await act(async () => { refuse(new Error(failure)); await held.catch(() => {}); });
  await settle();
  if (move) {
    expect(document.body.textContent).not.toContain(failure);
    expect(message().value).toBe("Different channel draft");
  } else {
    expect(document.body.textContent).toContain(failure);
    expect(message().value).toBe("A private first conversation draft");
  }
  expect(world.calls.filter(([call]) => call === "send")).toHaveLength(1);
});

const liveChannel = process.env.MINI_CHANNEL_PORTAL_FIXTURE;
it.skipIf(!liveChannel)("creates the exact project channel once on a real disposable Portal", async () => {
  const f = JSON.parse(liveChannel!) as {
    base: string; org: string; workspace: string; project: string;
    author: { id: string; token: string }; peer: { id: string; token: string }; control: { id: string; token: string };
  };
  const base = new URL(f.base);
  expect(base.origin).toBe(`http://127.0.0.1:${base.port}`);
  expect(base.pathname).toBe("/portal/v1");
  expect(new Set([f.author.id, f.peer.id, f.control.id]).size).toBe(3);
  const { makeMessages, MiniApiError } = await import("@mini/sdk");
  type Kv = import("@mini/sdk").Kv;
  const writes: unknown[] = [];
  async function portal<T>(token: string, method: string, route: string, body?: unknown): Promise<T> {
    const res = await fetch(f.base + route, {
      method, redirect: "error", signal: AbortSignal.timeout(4000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await res.json();
    if (!res.ok) throw new MiniApiError(data.error?.code, data.error?.message, res.status);
    return data;
  }
  const store = new Map<string, unknown>();
  const kv: Kv = {
    async get<T>(key: string) { return store.get(key) as T | undefined; },
    async set(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
    async list() { return [...store.keys()]; },
  };
  world.liveMessages = makeMessages({
    kv, target: () => ({ account: "fixture", org: f.org }),
    async request<T>(method: string, path: string, body?: unknown): Promise<T> {
      const proxy = new URL(path, base.origin);
      expect(proxy.origin).toBe(base.origin);
      expect(proxy.searchParams.get("account")).toBe("fixture");
      expect(proxy.searchParams.get("org")).toBe(f.org);
      proxy.searchParams.delete("account");
      proxy.searchParams.delete("org");
      const tail = proxy.pathname.slice("/api/v1/messages".length);
      if (method === "POST" && tail === "/conversations") writes.push(body);
      const route = tail === "/mailbox" ? "/mailbox" : tail;
      return portal<T>(f.author.token, method, `/orgs/${f.org}${route}${proxy.search}`, body);
    },
  });
  const role = "member";
  const s = session();
  await mount({ ...s, account: "fixture", me: { ...s.me, user: { ...s.me.user, id: f.author.id } },
    org: { ...s.org, id: f.org, workspaces: [{ id: f.workspace, name: "W", role, projects: [{ id: f.project, name: "P", role }] }] },
    people: [{ userId: f.peer.id, name: "Fixture teammate", email: "teammate@fixture.test", role, status: "active" }] } as Session);
  await act(() => button(/^New$/).click());
  const dialog = document.querySelector('[role="dialog"]')!;
  await act(() => [...dialog.querySelectorAll("button")].find(b => b.textContent === "Channel")!.click());
  await type(dialog.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]')!, "Exact fixture channel");
  await type(dialog.querySelector<HTMLInputElement>("#msg-new-members")!, `user:${f.peer.id}`);
  const scope = dialog.querySelector("select")!;
  await act(() => {
    scope.value = `project:${f.project}`;
    scope.dispatchEvent(new Event("change", { bubbles: true }));
    button(/^Create channel$/).click();
  });
  expect(writes).toHaveLength(0);
  await act(() => { const create = button(/^Create channel$/); create.click(); create.click(); });
  await vi.waitFor(() => expect(root.querySelector(".msg-thread h2")?.textContent).toContain("Exact fixture channel"));
  const read = (token: string) => portal<{ conversations: Conversation[] }>(token, "GET", `/orgs/${f.org}/conversations`);
  const [author, peer, control] = await Promise.all([read(f.author.token), read(f.peer.token), read(f.control.token)]);
  expect(writes).toEqual([expect.objectContaining({ kind: "channel", scope: { kind: "project", id: f.project } })]);
  expect(author.conversations).toHaveLength(1);
  expect(peer.conversations.map(c => [c.id, c.title, c.scope])).toEqual([[author.conversations[0].id, "Exact fixture channel", { kind: "project", id: f.project, workspaceId: f.workspace }]]);
  expect(control.conversations).toHaveLength(0);
});

it("shows Mail recipient suggestions again on a focused edit after Escape", async () => {
  world.equalNames = true;
  await mount();
  await act(() => button(/^New$/).click());
  const dialog = must(root.querySelector('[role="dialog"]'));
  await act(() => must([...dialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(el => el.textContent === "Mail")).click());
  const to = must(dialog.querySelector<HTMLInputElement>("#msg-new-to"));
  const list = () => dialog.querySelector('[role="listbox"]');
  const subject = must(dialog.querySelector<HTMLInputElement>('input[id]:not(#msg-new-to)'));
  await type(subject, "Private unsent subject");
  to.focus();
  await type(to, "Da");
  expect(list()?.querySelectorAll('[role="option"]')).toHaveLength(2);
  await key(to, "Escape");
  expect(dialog.isConnected).toBe(true);
  expect(list()).toBeNull();
  expect(subject.value).toBe("Private unsent subject");
  expect(to.value).toBe("Da");
  expect(document.activeElement).toBe(to);
  await type(to, "Dana");
  expect(to.getAttribute("aria-expanded")).toBe("true");
  await key(to, "ArrowDown");
  expect(list()?.querySelector('[aria-selected="true"]')?.textContent).toContain("dana.second@acme.test");
  await key(to, "Enter");
  expect(dialog.querySelector(".msg-chip")?.getAttribute("title")).toBe("user:dana-second");
  expect(to.value).toBe("");

  subject.focus();
  await type(to, "Dana");
  expect(list()).toBeNull();
  expect(document.activeElement).toBe(subject);
  expect(subject.value).toBe("Private unsent subject");
  await act(() => { to.focus(); });
  expect(list()).not.toBeNull();
  await key(to, "Escape");
  expect(dialog.isConnected).toBe(true);
  // The words of a mail are not dropped without asking.
  await key(to, "Escape");
  expect(dialog.isConnected).toBe(true);
  expect(document.body.textContent).toContain("Leave without saving?");
  await act(() => button(/^Discard$/).click());
  await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
  expect(world.calls.some(([k]) => k === "send" || k === "mail.send" || k === "create")).toBe(false);
});

it("uses plain Enter in a Mail reply subject to edit the body without submitting", async () => {
  await mount();
  await open(/^Mail: Launch notes/);
  const subject = must(root.querySelector<HTMLInputElement>('input[aria-label="Subject"]'));
  const message = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
  const sends = () => world.calls.filter(([method]) => method === "send");
  await type(message, "Keep this unfinished reply");
  await type(subject, "Re: Planning");
  subject.focus();
  await key(subject, "Enter", { isComposing: true });
  expect(document.activeElement).toBe(subject);
  expect(sends()).toEqual([]);
  await key(subject, "Enter", { repeat: true });
  expect(document.activeElement).toBe(subject);
  await key(subject, "Enter");
  expect(document.activeElement).toBe(message);
  expect(subject.value).toBe("Re: Planning");
  expect(message.value).toBe("Keep this unfinished reply");
  expect(sends()).toEqual([]);
  const send = button(/^Send$/);
  send.focus();
  await act(() => send.click());
  expect(sends()).toEqual([["send", "c3", { subject: "Re: Planning", body: "Keep this unfinished reply" }]]);
});

it.each(["keyboard", "pointer", "unfocused", "background", "wide", "deep link"] as const)(
  "focuses the narrow conversation log only for a current foreground keyboard row activation: %s", async mode => {
    const getSize = HTMLElement.prototype.getBoundingClientRect;
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return this.classList.contains("msg-root") ? new DOMRect(0, 0, mode === "wide" ? 1040 : 400, 700) : getSize.call(this);
    });
    const visible = vi.spyOn(document, "hasFocus").mockReturnValue(mode !== "background");
    try {
      await mount(mode === "deep link" ? session({ conversation: "c3" }) : session());
      if (mode !== "deep link") {
        const row = rowFor(/^Mail: Launch notes/);
        if (mode === "unfocused") must(root.querySelector<HTMLInputElement>('input[type="search"]')).focus();
        else row.focus();
        await act(() => { row.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 })); });
        await settle();
      }
      const log = must(root.querySelector<HTMLElement>(".msg-log"));
      expect(log.getAttribute("aria-label")).toBe("Messages in Launch notes");
      if (mode === "keyboard") expect(document.activeElement).toBe(log);
      else if (mode === "wide") expect(document.activeElement).toBe(rowFor(/^Mail: Launch notes/));
      else expect(document.activeElement).not.toBe(log);
      expect(world.calls.filter(([kind]) => kind === "send" || kind === "mail.send" || kind === "create")).toEqual([]);
    } finally {
      measure.mockRestore();
      visible.mockRestore();
    }
  },
);

it("traverses only the visible conversation rows by arrow without opening or changing their read state", async () => {
  world.convs.push({ ...must(world.convs[2]), id: "second-mail", lastAt: 500 });
  world.messages["second-mail"] = [stored("second-mail", 3, { body: "Only the second conversation has this reply" })];
  await mount();
  const search = must(root.querySelector<HTMLInputElement>('input[type="search"]'));
  search.focus();
  await type(search, "Launch notes");
  const [first, second] = rows();
  if (!first || !second) throw new Error("missing both filtered mail conversations");
  expect(rows().map(row => row.dataset.conversation)).toEqual(["c3", "second-mail"]);
  await key(first, "ArrowDown");
  expect(document.activeElement).toBe(search);
  first.focus();
  await key(first, "ArrowDown");
  expect(document.activeElement).toBe(second);
  await key(second, "ArrowUp", { shiftKey: true });
  expect(document.activeElement).toBe(second);
  await key(second, "ArrowDown");
  expect(document.activeElement).toBe(second);
  await key(second, "ArrowUp");
  expect(document.activeElement).toBe(first);
  expect(search.value).toBe("Launch notes");
  expect(rows().some(row => row.hasAttribute("aria-current"))).toBe(false);
  expect(world.calls.some(([k]) => k === "markRead" || k === "send" || k === "mail.send" || k === "create")).toBe(false);
  await act(() => second.click());
  await settle();
  expect(items()).toContain("Only the second conversation has this reply");
  expect(rows().filter(row => row.getAttribute("aria-current") === "true")).toEqual([second]);
});

it("moves Home and End to the exact ends of the filtered conversation list without opening a thread", async () => {
  const mail = world.convs[2];
  world.convs = [
    { ...mail, id: "outside-query", title: "Another subject", last: undefined, lastAt: 5_000 },
    { ...mail, id: "first-visible", lastAt: 4_000 },
    { ...mail, id: "middle-visible", lastAt: 3_000 },
    { ...mail, id: "last-visible", lastAt: 1_000 },
    { ...mail, id: "outside-kind", kind: "channel", head: 0, last: undefined, lastAt: 0 },
  ];
  const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    await mount();
    await act(() => button(/^Mail$/).click());
    const input = must(root.querySelector<HTMLInputElement>('input[type=search]'));
    input.focus();
    await type(input, "Launch notes");
    expect(rows().map(row => row.dataset.conversation)).toEqual(["first-visible", "middle-visible", "last-visible"]);
    const [first, middle, last] = rows();
    const calls = world.calls.slice();
    await key(middle, "End");
    expect(document.activeElement).toBe(input);
    middle.focus();
    await key(middle, "Home", { shiftKey: true });
    await key(middle, "End", { isComposing: true });
    expect(document.activeElement).toBe(middle);
    foreground.mockReturnValue(false);
    await key(middle, "Home");
    expect(document.activeElement).toBe(middle);
    foreground.mockReturnValue(true);
    await key(middle, "Home");
    expect(document.activeElement).toBe(first);
    await key(first, "End");
    expect(document.activeElement).toBe(last);
    expect(input.value).toBe("Launch notes");
    expect(rows().some(row => row.hasAttribute("aria-current"))).toBe(false);
    expect(world.calls).toEqual(calls);
  } finally { foreground.mockRestore(); }
});

it("does not search or label Portal Mail by an unconfirmed older reply subject", async () => {
  const old = { ...world.convs[2], title: "Planning archive", head: 1,
    last: { id: "c3-m1", seq: 1, from: me, at: 1000, preview: "Earlier wording", subject: "Changed routing note" } };
  world.convs = [old, { ...old, id: "other-mail", title: "Separate archive",
    last: { ...old.last, id: "other-mail-1", preview: "Confirmed separate wording" } }];
  await mount();
  const search = must(root.querySelector<HTMLInputElement>('input[type=search]'));
  const keys = () => rows().map(row => row.dataset.conversation);
  await type(search, "Changed routing note");
  expect(keys()).toEqual(["c3", "other-mail"]);
  const current = must(rows()[0]);
  const reads = () => world.calls.filter(([k]) => k === "conversations").length;
  await act(() => {
    emitPortal("portal.message.created", { account: "acct", orgId: "org1", data: { conversation: "c3", seq: 2, kind: "mail" } });
  });
  expect(keys()).toEqual(["other-mail"]);
  await type(search, "Planning archive");
  expect(keys()).toEqual(["c3"]);
  const shown = must(rows()[0]);
  expect(shown.getAttribute("aria-label")).toBe("Mail: Planning archive");
  expect(shown.querySelector(".msg-row-line")?.textContent?.trim()).toBe("");
  expect(current.getAttribute("data-conversation")).toBe("c3");
  await vi.waitFor(() => expect(reads()).toBe(2), { timeout: 1500 });
  expect(must(rows()[0]).getAttribute("aria-label")).toBe("Mail: Planning archive");
  await type(search, "Exact final handover");
  expect(keys()).toEqual([]);
  world.convs = [{ ...old, head: 2, last: { id: "c3-m2", seq: 2, from: me, at: 2000,
    preview: "New exact wording", subject: "Exact final handover" } }, world.convs[1]];
  await act(() => emitPortal("portal.resync", { account: "acct", orgId: "org1" }));
  await vi.waitFor(() => expect(must(rows()[0]).getAttribute("aria-label")).toBe("Mail: Exact final handover. You: New exact wording"), { timeout: 1500 });
  expect(keys()).toEqual(["c3"]);
  expect(world.calls.map(([k]) => k)).toEqual(["conversations", "inbox", "conversations", "inbox", "conversations", "inbox"]);
});

it("filters Portal Mail by the current person's loaded unread rows and clears without opening anything", async () => {
  const mail = { ...world.convs[2], last: undefined, head: 1, title: "Design review" };
  world.convs = [
    { ...mail, id: "person-unread", lastAt: 3000, mine: [{ address: me, readSeq: 0, unread: 1 }] },
    { ...mail, id: "read-copy", lastAt: 2000, mine: [{ address: me, readSeq: 1, unread: 0 }] },
    { ...mail, id: "bot-unread", lastAt: 1000, unread: 1, members: ["bot:amy/reader", "user:bea"],
      mine: [{ address: "bot:amy/reader", readSeq: 0, unread: 1 }] },
  ];
  await mount();
  const search = must(root.querySelector<HTMLInputElement>('input[type=search]'));
  await act(() => button(/^Mail$/).click());
  await type(search, "Design review");
  const keys = () => rows().map(row => row.dataset.conversation);
  expect(keys()).toEqual(["person-unread", "read-copy", "bot-unread"]);
  const unread = must(button(/^Unread$/));
  const calls = world.calls.slice();
  await act(() => unread.click());
  expect(unread.getAttribute("aria-pressed")).toBe("true");
  expect(keys()).toEqual(["person-unread"]);
  expect(search.value).toBe("Design review");
  expect(button(/^Mail$/).getAttribute("aria-checked")).toBe("true");
  await type(search, "Unavailable subject");
  expect(root.textContent).toContain("No unread in the loaded conversations matching these filters.");
  const clear = must(button(/^Clear filters$/));
  await act(() => clear.click());
  expect(unread.getAttribute("aria-pressed")).toBe("false");
  expect(search.value).toBe("");
  expect(button(/^All$/).getAttribute("aria-checked")).toBe("true");
  expect(keys()).toEqual(["person-unread", "read-copy", "bot-unread"]);
  expect(world.calls).toEqual(calls);
});

it("does not present no unread as confirmed when the conversation list refresh fails", async () => {
  const mail = { ...world.convs[2], last: undefined, head: 1, title: "Archive" };
  world.convs = [{ ...mail, mine: [{ address: me, readSeq: 1, unread: 0 }] }];
  await mount();
  const unread = must(button(/^Unread$/));
  await act(() => unread.click());
  expect(root.textContent).toContain("No unread in the loaded");
  world.listError = new Error("The fixture could not confirm the conversation list");
  await act(() => emitPortal("portal.resync", { account: "acct", orgId: "org1" }));
  await vi.waitFor(() => expect(root.textContent).toContain("The fixture could not confirm the conversation list"), { timeout: 1500 });
  expect(root.textContent).not.toContain("No unread in the loaded");
  expect(unread.getAttribute("aria-pressed")).toBe("true");
  expect(world.calls.map(([name]) => name)).toEqual(["conversations", "inbox", "conversations", "inbox"]);
});

it("offers nothing to search or sort while there is no conversation", async () => {
  world.convs = [];
  await mount();
  expect(root.textContent).toContain("No conversations yet");
  expect(button(/^Unread$/)).toBeFalsy();
  expect(root.querySelector('input[type="search"]')).toBeNull();
  expect(root.textContent).not.toContain("No unread in the loaded");
});

it("describes unavailable unread evidence without asserting nothing is unread: unknown member count", async () => {
  world.convs = [{ ...world.convs[2], last: undefined, mine: [], head: 1 }];
  await mount();
  const calls = world.calls.slice();
  const unread = must(button(/^Unread$/));
  await act(() => unread.click());
  expect(root.textContent).toContain("Unread counts are unavailable for some matching conversations.");
  expect(root.textContent).not.toContain("No unread in the loaded");
  expect(root.textContent).not.toContain("No conversations yet");
  expect(world.calls).toEqual(calls);
});

it("retires the local Unread selection on exact actor replacement in the same mounted Messages", async () => {
  const seed = world.convs[2];
  const sameThread = (id: string, actor: string, unread: number, lastAt: number) => ({
    ...seed, id, lastAt, last: undefined, head: 1, members: ["user:amy", "user:bea"],
    mine: [{ address: `user:${actor}`, readSeq: 1 - unread, unread }],
  });
  const list = () => rows().map(row => row.dataset.conversation);
  const unread = () => must(button(/^Unread$/));
  const amy = session();
  const bea = { ...session(), me: { ...amy.me, user: { ...amy.me.user, id: "bea", name: "Bea" } } };
  world.convs = [sameThread("c3", "amy", 1, 3000), sameThread("other-mail", "amy", 0, 2000)];
  await mount(amy);
  await act(() => unread().click());
  expect(list()).toEqual(["c3"]);
  world.convs = [sameThread("c3", "bea", 0, 3000), sameThread("other-mail", "bea", 1, 2000)];
  await mount(bea);
  expect(unread().getAttribute("aria-pressed")).toBe("false");
  expect(list()).toEqual(["c3", "other-mail"]);
  await act(() => unread().click());
  expect(list()).toEqual(["other-mail"]);
  world.convs = [sameThread("c3", "amy", 1, 3000), sameThread("other-mail", "amy", 0, 2000)];
  await mount(amy);
  expect(unread().getAttribute("aria-pressed")).toBe("false");
  expect(list()).toEqual(["c3", "other-mail"]);
  expect(world.calls.map(([name]) => name)).toEqual(["conversations", "inbox", "conversations", "inbox", "conversations", "inbox"]);
});

it("keeps the exact Mail composer draft when its row leaves Unread after an ordinary read acknowledgement", async () => {
  const seed = world.convs[2];
  world.convs = [{ ...seed, head: 1, unread: 1, mine: [{ address: me, readSeq: 0, unread: 1 }] }];
  world.messages.c3 = [stored("c3", 1, { subject: "Launch notes", body: "Read this original note" })];
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  world.readMark = () => held;
  const marks = () => world.calls.filter(([name]) => name === "markRead");
  try {
    await mount();
    await act(() => must(button(/^Unread$/)).click());
    expect(rows()).toHaveLength(1);
    expect(marks()).toEqual([]);
    await open(/^Mail: Launch notes/);
    expect(marks()).toEqual([["markRead", "c3", { seq: 1 }]]);
    expect(rows()).toHaveLength(1);
    const body = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
    body.focus();
    await type(body, "Unsent context for this exact Mail thread");
    const beforeAck = world.calls.slice();
    await act(() => release());
    await vi.waitFor(() => expect(rows()).toHaveLength(0));
    expect(root.querySelector('textarea[aria-label="Message"]')).toBe(body);
    expect(body.value).toBe("Unsent context for this exact Mail thread");
    expect(document.activeElement).toBe(body);
    expect(must(button(/^Unread$/)).getAttribute("aria-pressed")).toBe("true");
    expect(world.calls).toEqual(beforeAck);
  } finally { release(); }
});

it.each(["exact", "conflicting reference", "missing link", "missing row", "older pages"] as const)(
  "opens only the unique exact original of a Portal Mail notice from complete loaded history: %s", async scenario => {
    const original = stored("c3", 1, { from: me, body: "Original sent wording", subject: "Launch notes" });
    const latest = stored("c3", 2, { from: me, body: "Another reply with the same subject", subject: "Launch notes" });
    const notice = { ...stored("c3", 3, { replyTo: scenario === "conflicting reference" ? latest.id : scenario === "missing link" ? undefined : original.id }),
      from: "system:federation", notice: { code: "not_delivered", message: original.id, to: ["user:zed@other.example"], reasons: [] } };
    world.messages.c3 = [
      scenario === "missing row" ? { ...original, id: "other-earlier" } : original,
      latest,
      notice,
    ].map(m => scenario === "older pages" ? { ...m, seq: m.seq + 50 } : m);
    if (scenario === "older pages") {
      world.convs[2].head = 53;
      world.convs[2].mine = [{ address: me, readSeq: 53, unread: 0 }];
    }
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      await mount();
      await open(/^Mail: Launch notes/);
      const entry = must(root.querySelector('[role="note"][data-id="c3-m3"]'));
      expect(entry.querySelector("b")?.textContent).toBe("Portal");
      const show = entry.querySelector<HTMLButtonElement>("button");
      if (scenario !== "exact") {
        expect(show).toBeNull();
        return;
      }
      expect(show?.textContent).toBe("Show original");
      const action = must(show);
      const newest = must(root.querySelector<HTMLElement>('[data-id="c3-m2"]'));
      newest.focus();
      const before = world.calls.slice();
      await act(() => action.click());
      expect(document.activeElement).toBe(newest);
      action.focus();
      await act(() => action.click());
      expect(document.activeElement?.getAttribute("data-id")).toBe(original.id);
      expect(root.querySelector('[data-highlight]')?.getAttribute("data-id")).toBe(original.id);
      expect(world.calls).toEqual(before);
    } finally { foreground.mockRestore(); }
  },
);

it.each(["workspace", "project"] as const)(
  "distinguishes duplicate Portal conversation titles with only verified visible %s names", async kind => {
    const s = session();
    const studio = { id: "acct/studio", name: "General", slug: "studio-team", role: "member",
      projects: [{ id: "acct/s-pilot", name: "Pilot", role: "member" }] };
    const field = { id: "acct/field", name: "General", slug: "field-team", role: "member",
      projects: [{ id: "acct/f-pilot", name: "Pilot", role: "member" }] };
    s.org.workspaces = [studio, field] as typeof s.org.workspaces;
    const scope = (id: string) => kind === "workspace" ? { kind, id } :
      { kind, id: `${id[0]}-pilot`, workspaceId: id };
    const sample = { ...world.convs[0], kind: "channel", head: 0, mine: [{ address: me, readSeq: 0, unread: 0 }], unread: 0 };
    world.convs = [
      { ...sample, id: "studio-item", title: "Planning", scope: scope("studio"), head: 1, mine: [{ address: me, readSeq: 0, unread: 1 }], unread: 1 },
      { ...sample, id: "field-item", title: "Planning", scope: scope("field") },
      { ...sample, id: "missing-tree", title: "Planning", scope: scope("missing") },
      { ...sample, id: "unique", title: "On call", scope: scope("studio") },
      { ...sample, id: "duplicate-place-one", title: "Audit", scope: scope("field") },
      { ...sample, id: "duplicate-place-two", title: "Audit", scope: scope("field") },
    ];
    world.messages["studio-item"] = [stored("studio-item", 1, { body: "One authorised line" })];
    await mount(s);
    await vi.waitFor(() => expect(rowFor(/^Channel: Planning/).querySelector(".msg-row-line")?.textContent).toContain("One authorised line"));
    const row = (id: string) => must(root.querySelector<HTMLButtonElement>(`button[data-conversation="${id}"]`));
    const context = (id: string) => row(id).querySelector(".msg-row-place");
    const suffix = kind === "workspace" ? "" : " › Pilot";
    expect.soft(context("studio-item")?.textContent).toBe(`General (studio-team)${suffix}`);
    expect.soft(context("field-item")?.textContent).toBe(`General (field-team)${suffix}`);
    expect.soft(row("studio-item").getAttribute("aria-label")).toContain(`Planning, General (studio-team)${suffix}, 1 unread`);
    expect.soft(row("field-item").getAttribute("aria-label")).toContain(`Planning, General (field-team)${suffix}`);
    for (const id of ["missing-tree", "unique", "duplicate-place-one", "duplicate-place-two"]) {
      expect(context(id)).toBeNull();
      expect(row(id).getAttribute("aria-label")).not.toContain("General");
    }
    const before = [...world.calls];
    await act(() => button(/^Unread$/).click());
    expect(rows().map(r => r.dataset.conversation)).toEqual(["studio-item"]);
    expect(context("studio-item")).toBeNull();
    expect(world.calls).toEqual(before);
    await act(() => button(/^Unread$/).click());
    expect.soft(context("field-item")?.textContent).toBe(`General (field-team)${suffix}`);
    await act(() => row("field-item").click());
    await settle();
    expect(world.calls.slice(before.length)).toEqual([["get", "field-item"], ["history", "field-item", undefined, 50]]);
  },
);

it("keeps the scope name off non-unique visible Portal row IDs", async () => {
  const s = session();
  s.org.workspaces = [
    { id: "acct/studio", name: "Studio", role: "member", projects: [] },
    { id: "acct/field", name: "Field", role: "member", projects: [] },
    { id: "acct/library", name: "Library", role: "member", projects: [] },
  ] as typeof s.org.workspaces;
  const sample = { ...world.convs[0], kind: "channel", title: "Review", head: 0, unread: 0, mine: [{ address: me, readSeq: 0, unread: 0 }] };
  world.convs = [
    { ...sample, id: "repeated", scope: { kind: "workspace", id: "studio" } },
    { ...sample, id: "repeated", scope: { kind: "workspace", id: "field" } },
    { ...sample, id: "distinct", scope: { kind: "workspace", id: "library" } },
  ];
  await mount(s);
  const repeated = rows().filter(row => row.dataset.conversation === "repeated");
  expect(repeated).toHaveLength(2);
  expect(repeated.every(row => !row.querySelector(".msg-row-place"))).toBe(true);
  expect(must(rows().find(row => row.dataset.conversation === "distinct")).querySelector(".msg-row-place")?.textContent).toBe("Library");
  expect(world.calls).toEqual([["conversations"], ["inbox"]]);
});

it.each(["reveals the row", "row is already visible", "newer focus"] as const)(
  "keeps compact Portal pointer Back in the exact list without taking focus: %s", async mode => {
    const getSize = HTMLElement.prototype.getBoundingClientRect;
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("msg-root")) return new DOMRect(0, 0, 400, 700);
      if (this.classList.contains("msg-rows")) return new DOMRect(0, 120, 400, 300);
      if (this.dataset.conversation === "c3") return new DOMRect(0, mode === "row is already visible" ? 140 : 850, 400, 50);
      return getSize.call(this);
    });
    const owned = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      await mount();
      const mail = rowFor(/^Mail: Launch notes/);
      await act(() => { mail.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
      await settle();
      const back = button(/^All conversations$/);
      const before = [...world.calls];
      await act(() => {
        if (mode === "newer focus") elsewhere.focus();
        else back.focus();
        back.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      });
      await settle();
      expect(must(root.querySelector<HTMLElement>(".msg-rows")).scrollTop).toBe(mode === "reveals the row" ? 480 : 0);
      expect(document.activeElement).toBe(mode === "newer focus" ? elsewhere : document.body);
      expect(world.calls).toEqual(before);
    } finally {
      elsewhere.remove();
      measure.mockRestore();
      owned.mockRestore();
    }
  },
);

it.each(["confirm", "refuse"] as const)("shows a current status while retrying Portal's earlier messages: %s", async settlement => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  world.linkHistoryFailure = true;
  try {
    await mount();
    await open(/^Channel: design/);
    const log = must(root.querySelector('[role="log"]'));
    const cue = () => log.querySelector('.msg-more [role="status"]');
    await act(() => button(/^Show earlier messages$/).click());
    await settle();
    const failed = "Could not load earlier messages. You can still read the messages shown here.";
    expect.soft(cue()?.textContent).toBe(failed);
    expect(items()).toContain("message 60");
    expect(items()).not.toContain("message 1");

    world.linkHistoryGate = waiting;
    const retry = button(/^Retry earlier messages$/);
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(log.getAttribute("aria-busy")).toBe("true"));
    expect.soft(cue()?.textContent).toBe("Checking earlier messages…");
    expect(items()).toContain("message 60");
    expect(items()).not.toContain("message 1");
    expect(button(/^Loading…$/).disabled).toBe(true);
    const pageRead = ["history", "c1", 0, 10];
    expect(world.calls.filter(([kind,id,since,limit]) => kind === "history" && id === "c1" && since === 0 && limit === 10))
      .toEqual([pageRead, pageRead]);

    world.linkHistoryFailure = settlement === "refuse";
    await act(async () => { release(); await waiting; });
    await vi.waitFor(() => expect(log.getAttribute("aria-busy")).toBe("false"));
    expect(items()).toContain("message 60");
    if (settlement === "confirm") {
      expect(cue()).toBeNull();
      expect(items()).toContain("message 1");
    } else {
      expect.soft(cue()?.textContent).toBe(failed);
      expect(items()).not.toContain("message 1");
      expect(button(/^Retry earlier messages$/)).toBeTruthy();
    }
    expect(world.calls.some(([kind]) => kind === "send" || kind === "mail.send")).toBe(false);
  } finally { release(); }
});

it("sends the next message right after one that is still on its way, and does not send the first words twice", async () => {
  const waiting: (() => void)[] = [];
  world.sendResult = (m) => new Promise((ok) => { const n = waiting.length + 2; waiting.push(() => ok(stored("c2", n, { body: m.body, from: me }))); });
  await mount();
  await open(/^Direct message: Bea Lund/);
  const field = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]'));
  const enter = () => act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const sent = () => world.calls.filter(([call]) => call === "send").map(([, , m]) => (m as { body: string }).body);
  await type(field, "One");
  await enter();
  await enter(); // the same words again: once is enough
  await type(field, "OneTwo"); // written on behind the words that are still there
  await enter();
  expect(sent()).toEqual(["One"]);
  await act(async () => { waiting[0]!(); });
  await settle();
  expect(sent()).toEqual(["One", "Two"]);
  // Two more before the answer comes: each Enter is a message of its own, and what has none yet waits for the person.
  await type(field, "TwoThree");
  await enter();
  await type(field, "TwoThreeFour");
  await enter();
  await type(field, "TwoThreeFour and five, not finished");
  await act(async () => { waiting[1]!(); });
  await settle();
  expect(sent()).toEqual(["One", "Two", "Three"]);
  await act(async () => { waiting[2]!(); });
  await settle();
  expect(sent()).toEqual(["One", "Two", "Three", "Four"]);
  await act(async () => { waiting[3]!(); });
  await settle();
  expect([sent().length, field.value]).toEqual([4, "and five, not finished"]);
  // One that was changed after its Enter waits for the person too.
  await enter();
  await type(field, "and five, not finishedSix");
  await enter();
  await type(field, "and five, not finishedSeven");
  await act(async () => { waiting[4]!(); });
  await settle();
  expect([sent().length, field.value]).toEqual([5, "Seven"]);
  // The box was emptied and something else written that only begins the same: all of it stays.
  await type(field, "ok");
  await enter();
  await type(field, "");
  await type(field, "okay then");
  await enter();
  await act(async () => { waiting[5]!(); });
  await settle();
  expect([sent().at(-1), field.value]).toEqual(["okay then", "okay then"]);
  await act(async () => { waiting[6]!(); });
  await settle();
  expect(field.value).toBe("");
});
