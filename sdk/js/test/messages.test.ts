// mini.messages (docs/design/collaboration-framework.md): the offline queue in kv, idempotent resends, and delivering each
// message once.
import { describe, expect, it, vi } from "vitest";
import { noticeText, parseMessage, type Address, type ChatMessage, type Message, type MiniEvent } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { MESSAGES_QUEUE_KEY, isRetryable, makeMessages, type MessageSendFailure, type QueuedSend } from "../src/messages";
import { fakeKv, tick } from "./harness";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const ME = "u1";

/** The portal's messaging routes behind the host, in memory: numbered, idempotent on the sender's clientId. */
function fakePortal() {
  type Conv = { id: string; kind: string; title?: string; members: string[]; head: number; clientId?: string };
  const convs = new Map<string, Conv>();
  const messages: Message[] = [];
  const self = {
    up: true,
    /** The next N message posts are stored, but the answer is lost on the way back. */
    loseAnswers: 0,
    refuse: null as null | ((body: any) => MiniApiError | null),
    convs, messages,
    posts: [] as { path: string; body: any }[],
    attempts: 0,
    add(id: string, kind = "channel") { convs.set(id, { id, kind, members: [`user:${ME}`], head: 0 }); },
    store(conversation: string, body: any, from = `user:${ME}`): Message {
      const c = need(convs.get(conversation), `conversation ${conversation}`);
      const m: Message = { id: `msg_${messages.length + 1}`, conversation, seq: ++c.head, from: (body.from ?? from) as Address, body: body.body, mentions: [], hops: 0, at: 1, ...(body.clientId ? { clientId: body.clientId } : {}), ...(body.subject ? { subject: body.subject } : {}) };
      messages.push(m);
      return m;
    },
    convJson(c: Conv) { return { id: c.id, org: "org_1", kind: c.kind, ...(c.title ? { title: c.title } : {}), scope: { kind: "org", id: "org_1" }, members: c.members, createdBy: ME, createdAt: 1, head: c.head, lastAt: 1, mine: [], unread: 0 }; },
    /** Orgs the host is no longer connected to: answered like an unreachable portal, as the host does. */
    gone: new Set<string>(),
    async request<R>(method: string, path: string, body?: any): Promise<R> {
      self.attempts++;
      if (!self.up) throw new MiniApiError("network_error", "The portal cannot be reached.");
      const [p = "", query = ""] = path.split("?");
      const q = new URLSearchParams(query);
      if (self.gone.has(q.get("org") ?? "")) throw new MiniApiError("upstream_error", "Not connected to the portal of this organisation.", 502);
      if (p === "/api/v1/messages/conversations" && method === "POST") {
        self.posts.push({ path: p, body });
        // the portal's title limit (crates/mini-portal/src/service/messages.rs MAX_TITLE_CHARS)
        if (typeof body.title === "string" && [...body.title].length > 200) throw new MiniApiError("invalid_input", "A title is at most 200 characters.", 400);
        let c = [...convs.values()].find((x) => body.clientId && x.clientId === body.clientId);
        if (!c) { c = { id: `cnv_${convs.size + 1}`, kind: body.kind, title: body.title, members: [...body.members, body.from ?? `user:${ME}`], head: 0, clientId: body.clientId }; convs.set(c.id, c); }
        return { conversation: self.convJson(c) } as R;
      }
      const receipt = /^\/api\/v1\/messages\/conversations\/([^/]+)\/messages\/receipts\/([^/]+)$/.exec(p);
      if (receipt && method === "GET") {
        const message = messages.find(m => m.conversation === receipt[1] && m.clientId === receipt[2] && m.from === `user:${ME}`);
        if (!message) throw new MiniApiError("not_found", "No send receipt.", 404);
        return { receipt: { messageId: message.id, conversationId: message.conversation, clientId: message.clientId,
          from: message.from, seq: message.seq, at: message.at } } as R;
      }
      const m = /^\/api\/v1\/messages\/conversations\/([^/]+)\/messages$/.exec(p);
      if (m && method === "POST") {
        self.posts.push({ path: p, body });
        const id = decodeURIComponent(m[1] ?? "");
        if (!convs.has(id)) throw new MiniApiError("not_found", "Conversation not found.", 404);
        const refusal = self.refuse?.(body);
        if (refusal) throw refusal;
        const msg = messages.find((x) => x.conversation === id && x.clientId && x.clientId === body.clientId) ?? self.store(id, body);
        if (self.loseAnswers > 0) { self.loseAnswers--; throw new MiniApiError("network_error", "The answer was lost."); }
        return { message: msg } as R;
      }
      if (m && method === "GET") {
        const since = Number(q.get("since") ?? 0), limit = Number(q.get("limit") ?? 50);
        const after = messages.filter((x) => x.conversation === m[1] && x.seq > since);
        return { messages: after.slice(0, limit), more: after.length > limit } as R;
      }
      const mem = /^\/api\/v1\/messages\/conversations\/([^/]+)\/members$/.exec(p);
      if (mem && method === "POST") {
        self.posts.push({ path: p, body });
        const c = convs.get(decodeURIComponent(mem[1] ?? ""));
        if (!c) throw new MiniApiError("not_found", "Conversation not found.", 404);
        c.members = [...new Set([...c.members, ...body.add])].filter((a) => !body.remove.includes(a));
        return { conversation: { ...self.convJson(c), names: Object.fromEntries(c.members.map((a) => [a, a.slice(5)])) } } as R;
      }
      throw new MiniApiError("not_found", `No route ${method} ${p}`, 404);
    },
    sent: () => self.posts.filter((x) => x.path.endsWith("/messages")).map((x) => x.body.body),
  };
  return self;
}

function setup(opts: { kv?: ReturnType<typeof fakeKv>; portal?: ReturnType<typeof fakePortal>; ids?: string; now?: () => number } = {}) {
  const kv = opts.kv ?? fakeKv();
  const portal = opts.portal ?? fakePortal();
  const listeners = new Map<string, Set<(e: MiniEvent) => void>>();
  let n = 0;
  const waits: number[] = [];
  const target = { account: "acc_1", org: "org_1", self: ME };
  const messages = makeMessages({
    kv, request: (method, path, body) => portal.request(method, path, body),
    target: () => target,
    hostEvent: (type, cb) => { const s = listeners.get(type) ?? new Set(); s.add(cb); listeners.set(type, s); return () => { s.delete(cb); }; },
    newId: () => `${opts.ids ?? "c"}_${++n}`,
    now: opts.now ?? (() => 1000),
    waits: (count) => { waits.push(count); },
  });
  const hostEmit = (type: string, payload: Record<string, unknown>) => listeners.get(type)?.forEach((cb) => cb({ type, at: 1, ...payload }));
  const queued = () => (kv.store.get(MESSAGES_QUEUE_KEY) as QueuedSend[] | undefined) ?? [];
  return { kv, portal, messages, hostEmit, queued, target, waits };
}

const bodies = (ms: ChatMessage[]) => ms.map((m) => `${m.body}${m.pending ? "…" : ""}`);

describe("mini.messages offline queue", () => {
  it("queues sends in kv with their clientId while offline, shows them pending, and flushes in order on reconnect", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    const seen: ChatMessage[] = [];
    chat.subscribe("message", (m) => seen.push(m));
    t.portal.up = false;

    const first = await chat.send({ body: "one" });
    expect(first).toMatchObject({ pending: true, clientId: "c_1", conversation: "cnv_1", from: "user:u1", body: "one" });
    await chat.send({ body: "two" });
    await chat.send({ body: "three", subject: "s" });
    expect(t.queued().map((i) => [i.clientId, i.body])).toEqual([["c_1", "one"], ["c_2", "two"], ["c_3", "three"]]);
    expect((await t.messages.pending()).map((p) => p.clientId)).toEqual(["c_1", "c_2", "c_3"]);
    expect(bodies(seen)).toEqual(["one…", "two…", "three…"]);
    // pending sends show at the end of the history too
    t.portal.up = true;
    expect(bodies(await chat.history())).toEqual(["one…", "two…", "three…"]);

    t.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(t.queued()).toEqual([]));
    expect(t.portal.sent()).toEqual(["one", "two", "three"]);
    expect(t.portal.posts.filter((x) => x.path.endsWith("/messages")).map((x) => x.body.clientId)).toEqual(["c_1", "c_2", "c_3"]);
    expect(bodies(seen)).toEqual(["one…", "two…", "three…", "one", "two", "three"]);
    expect(seen.slice(3).map((m) => (m.pending ? 0 : m.seq))).toEqual([1, 2, 3]);
    expect(seen.slice(3).map((m) => m.clientId)).toEqual(["c_1", "c_2", "c_3"]);
  });

  it.each([
    { account: "acc_2", org: "org_1" },
    { account: "acc_1", org: "org_2" },
  ])("keeps queued text and delivery out of the same conversation ID at $account/$org", async scoped => {
    const origin = fakePortal(), other = fakePortal();
    for (const portal of [origin, other]) portal.add("cnv_1");
    other.store("cnv_1", { body: "The other room's own note" }).id = "msg_other";
    const t = setup({ portal: { ...origin, request(method, path, body) {
      const query = new URLSearchParams(path.split("?")[1]);
      return (query.get("account") === scoped.account && query.get("org") === scoped.org ? other : origin).request(method, path, body);
    } } });
    const original = t.messages.open("cnv_1"), elsewhere = t.messages.at(scoped).open("cnv_1");
    const beenHere: ChatMessage[] = [], beenThere: ChatMessage[] = [];
    original.subscribe("message", m => beenHere.push(m));
    elsewhere.subscribe("message", m => beenThere.push(m));
    origin.up = false;
    try {
      const pending = await original.send({ body: "For the original room" });
      const otherHistory = bodies(await elsewhere.history());
      expect(pending.pending).toBe(true);
      origin.up = true;
      await t.messages.flush();
      expect(origin.messages.map(m => m.body)).toEqual(["For the original room"]);
      expect(other.messages.map(m => m.body)).toEqual(["The other room's own note"]);
      expect(bodies(beenHere)).toEqual(["For the original room…", "For the original room"]);
      expect({ otherHistory, live: bodies(beenThere) }).toEqual({ otherHistory: ["The other room's own note"], live: [] });
    } finally { origin.up = true; await t.messages.flush(); original.close(); elsewhere.close(); }
  });

  it("reports an offline refusal only to its original account's conversation", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const original = t.messages.open("cnv_1"), elsewhere = t.messages.at({ account: "acc_2", org: "org_1" }).open("cnv_1");
    const own: MessageSendFailure[] = [], other: MessageSendFailure[] = [];
    original.subscribe("error", e => own.push(e));
    elsewhere.subscribe("error", e => other.push(e));
    t.portal.up = false;
    const pending = await original.send({ body: "A request that will be refused" });
    t.portal.refuse = () => new MiniApiError("forbidden", "The room is read-only.", 403);
    t.portal.up = true;
    await t.messages.flush();
    expect(own.map(e => e.clientId)).toEqual([pending.clientId]);
    expect(other).toEqual([]);
    expect(t.portal.messages).toEqual([]);
    original.close(); elsewhere.close();
  });

  it("sends again with the same clientId when the answer was lost, and the portal keeps one message", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    const seen: ChatMessage[] = [];
    chat.subscribe("message", (m) => seen.push(m));
    t.portal.loseAnswers = 1;
    const r = await chat.send({ body: "once" });
    expect(r.pending).toBe(true);
    expect(t.queued().map((i) => i.clientId)).toEqual(["c_1"]);
    await t.messages.flush();
    expect(t.queued()).toEqual([]);
    expect(t.portal.posts.map((x) => x.body.clientId)).toEqual(["c_1", "c_1"]);
    expect(t.portal.messages.map((m) => m.body)).toEqual(["once"]);
    // the feed announces it too: still shown once
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: 1, kind: "channel", message: t.portal.messages[0] } });
    expect(bodies(seen)).toEqual(["once…", "once"]);
  });

  it("sends a queue left by a reload on its own, without the app sending or opening anything", async () => {
    const kv = fakeKv();
    const portal = fakePortal();
    portal.add("cnv_1");
    portal.up = false;
    await setup({ kv, portal }).messages.open("cnv_1").send({ body: "survives" });
    // Reloaded while the portal is still away: shown as pending, and sent when the host says the portal is back.
    const after = setup({ kv, portal, ids: "r" });
    expect((await after.messages.pending()).map((p) => [p.clientId, p.body, p.pending])).toEqual([["c_1", "survives", true]]);
    await tick();
    portal.up = true;
    after.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(portal.sent()).toEqual(["survives"]));
    await vi.waitFor(() => expect(after.queued()).toEqual([]));

    // Reloaded with the portal there: it goes at once.
    portal.up = false;
    await setup({ kv, portal, ids: "x" }).messages.open("cnv_1").send({ body: "second" });
    portal.up = true;
    setup({ kv, portal, ids: "y" });
    await vi.waitFor(() => expect(portal.sent()).toEqual(["survives", "second"]));
    expect(portal.messages.map((m) => m.body)).toEqual(["survives", "second"]);
  });

  it("holds back only the sends of an org it cannot reach, and drops a send that waited a week", async () => {
    let clock = 1000;
    const t = setup({ now: () => clock });
    t.portal.add("cnv_1");
    t.portal.add("cnv_2");
    const failures: MessageSendFailure[] = [];
    t.portal.gone.add("org_old");
    t.target.org = "org_old";
    const gone = t.messages.open("cnv_1");
    gone.subscribe("error", (f) => failures.push(f));
    const stuck = await gone.send({ body: "to an org I left" });
    expect(stuck.pending).toBe(true);
    t.target.org = "org_1";
    const ok = await t.messages.open("cnv_2").send({ body: "still goes" });
    expect(ok).toMatchObject({ seq: 1, body: "still goes" });
    expect(t.queued().map((i) => i.body)).toEqual(["to an org I left"]);
    clock += 7 * 24 * 60 * 60 * 1000 + 1;
    await t.messages.flush();
    expect(t.queued()).toEqual([]);
    expect(failures.map((f) => [f.clientId, f.error.code])).toEqual([["c_1", "request_expired"]]);
    expect(t.portal.sent()).toEqual(["still goes"]);
  });

  it("titles mail by its subject cut to what the portal takes, and keeps the whole subject on the message", async () => {
    const t = setup();
    const subject = "s".repeat(250);
    const sent = await t.messages.mail.send({ to: ["user:u2"], subject, body: "long" });
    expect(sent).toMatchObject({ seq: 1, subject });
    expect([...t.portal.convs.values()][0]?.title).toBe("s".repeat(200));
  });

  it("keeps the queue in kv as it is in memory, whatever order the writes finish in, and keeps another window's sends", async () => {
    const kv = fakeKv();
    const set = kv.set.bind(kv);
    let slow = true;
    // The first write takes longest: unordered writes would leave it, the oldest state, in kv.
    kv.set = async (key: string, value: unknown, ws?: string) => {
      const sent = JSON.parse(JSON.stringify(value)), wait = slow ? 30 : 0; // what goes over the wire is what it was at the call
      slow = false;
      await new Promise((r) => setTimeout(r, wait));
      return set(key, sent, ws);
    };
    const portal = fakePortal();
    portal.add("cnv_1");
    portal.up = false;
    const a = setup({ kv, portal, ids: "a" }), b = setup({ kv, portal, ids: "b" });
    const chatA = a.messages.open("cnv_1"), chatB = b.messages.open("cnv_1");
    await Promise.all([chatA.send({ body: "a1" }), chatA.send({ body: "a2" })]);
    await chatB.send({ body: "b1" });
    await vi.waitFor(() => expect(a.queued().map((i) => i.clientId).sort()).toEqual(["a_1", "a_2", "b_1"]));
    // A sends its own; B's stays queued until B sends it.
    portal.up = true;
    await a.messages.flush();
    expect(portal.sent()).toEqual(["a1", "a2"]);
    expect(a.queued().map((i) => i.clientId)).toEqual(["b_1"]);
    await b.messages.flush();
    expect(portal.sent()).toEqual(["a1", "a2", "b1"]);
    expect(a.queued()).toEqual([]);
  });

  it("keeps both messages when two windows queue one at the same moment, also after both are closed", async () => {
    const kv = fakeKv();
    // Every call takes a moment on its way to the host, as in the app.
    const slow = <F>(f: F): F => (async (...a: unknown[]) => { await tick(); const r = await (f as (...a: unknown[]) => Promise<unknown>)(...a); await tick(); return r; }) as F;
    kv.get = slow(kv.get.bind(kv)); kv.set = slow(kv.set.bind(kv)); kv.compareExchange = slow(kv.compareExchange.bind(kv));
    const portal = fakePortal();
    portal.add("cnv_1");
    portal.up = false;
    const a = setup({ kv, portal, ids: "a" }), b = setup({ kv, portal, ids: "b" });
    const [fromA, fromB] = await Promise.all([a.messages.open("cnv_1").send({ body: "see you at six" }), b.messages.open("cnv_1").send({ body: "bring the keys" })]);
    expect([fromA.pending, fromB.pending]).toEqual([true, true]);
    // Both said "waiting to send". Mini is closed; the next start finds both.
    expect(a.queued().map((i) => i.body).sort()).toEqual(["bring the keys", "see you at six"]);
  });

  it("drops a send the portal refuses for good and reports it; the sends behind it still go", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    const failures: MessageSendFailure[] = [];
    chat.subscribe("error", (f) => failures.push(f));
    t.portal.up = false;
    await chat.send({ body: "refused" });
    await chat.send({ body: "fine" });
    t.portal.refuse = (b) => (b.body === "refused" ? new MiniApiError("forbidden", "You are not in this conversation.", 403) : null);
    t.portal.up = true;
    await t.messages.flush();
    expect(t.queued()).toEqual([]);
    expect(t.portal.messages.map((m) => m.body)).toEqual(["fine"]);
    expect(failures.map((f) => [f.clientId, f.error.status])).toEqual([["c_1", 403]]);
    // online, a refusal rejects the send itself and leaves nothing queued
    await expect(chat.send({ body: "refused" })).rejects.toMatchObject({ status: 403 });
    expect(t.queued()).toEqual([]);
  });

  it("tries again on its own, backing off, when no event says the portal is back", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.portal.add("cnv_1");
      t.portal.up = false;
      await t.messages.open("cnv_1").send({ body: "later" });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(t.portal.attempts).toBe(2);
      t.portal.up = true;
      await vi.advanceTimersByTimeAsync(9_999);
      expect(t.portal.sent()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.portal.sent()).toEqual(["later"]);
      expect(t.queued()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("does not knock on every send while it knows the portal is unreachable", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    t.portal.up = false;
    await chat.send({ body: "a" });
    const tries = t.portal.attempts;
    expect(tries).toBe(1);
    const r = await chat.send({ body: "b" });
    expect(r.pending).toBe(true);
    await tick();
    expect(t.portal.attempts).toBe(tries);
  });
});

describe("mini.messages when this computer cannot keep the queue", () => {
  it("gives an unsent message back to its sender when storage is full, never calling it waiting", async () => {
    const { kv, portal, messages, queued } = setup();
    portal.add("cnv_1");
    portal.up = false;
    const { set, compareExchange } = kv;
    kv.set = kv.compareExchange = async () => { throw new MiniApiError("internal", "database or disk is full"); };
    const h = messages.open("cnv_1");
    await expect(h.send({ body: "the only copy" })).rejects.toThrow(/storage/);
    expect(queued()).toEqual([]);
    expect(await messages.pending()).toEqual([]);
    // Room again: the next one waits as usual, and the one given back is not sent behind the person's back.
    Object.assign(kv, { set, compareExchange });
    expect(bodies([await h.send({ body: "second" })])).toEqual(["second…"]);
    expect(queued().map((i) => i.body)).toEqual(["second"]);
    portal.up = true;
    await messages.flush();
    expect(portal.sent()).toEqual(["second"]);
  });

  it("does not write over waiting messages it could not read", async () => {
    const kv = fakeKv();
    const waiting = { k: "message", clientId: "old_1", conversation: "cnv_1", body: "waiting since yesterday", at: 1000, target: { account: "acc_1", org: "org_1" } };
    kv.store.set(MESSAGES_QUEUE_KEY, [waiting]);
    const get = kv.get;
    kv.get = (async () => { throw new MiniApiError("timeout", "No answer."); }) as typeof kv.get;
    const { portal, messages, queued } = setup({ kv });
    portal.add("cnv_1");
    await messages.open("cnv_1").send({ body: "new" });
    kv.get = get;
    expect(queued()).toEqual([waiting]);
  });
});

describe("mini.messages delivery", () => {
  it("hands a live message only to handles of its own account and org: at() opens the same id elsewhere", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const here = t.messages.open("cnv_1");
    const there = t.messages.at({ account: "acc_2", org: "org_2" }).open("cnv_1");
    const seenHere: ChatMessage[] = [];
    const seenThere: ChatMessage[] = [];
    here.subscribe("message", (m) => seenHere.push(m));
    there.subscribe("message", (m) => seenThere.push(m));
    const m = { ...t.portal.store("cnv_1", { body: "for org 2" }, "user:u2") };
    t.portal.messages.length = 0; // only the event carries it: nothing to fetch
    t.hostEmit("portal.message.created", { account: "acc_2", orgId: "org_2", data: { conversation: "cnv_1", seq: m.seq, kind: "channel", message: m } });
    await vi.waitFor(() => expect(seenThere.map((x) => x.body)).toEqual(["for org 2"]));
    // the same conversation id in another account's org, then in another org of the same account
    t.hostEmit("portal.message.created", { account: "acc_1", orgId: "org_2", data: { conversation: "cnv_1", seq: m.seq, kind: "channel", message: m } });
    t.hostEmit("portal.message.created", { account: "acc_2", orgId: "org_1", data: { conversation: "cnv_1", seq: m.seq + 1, kind: "channel", message: { ...m, seq: m.seq + 1, id: `${m.id}x` } } });
    await new Promise((r) => setTimeout(r, 20));
    expect(seenHere).toEqual([]);
    expect(seenThere.map((x) => x.body)).toEqual(["for org 2"]);
  });

  it("delivers each message once whether it comes from the send, the feed or a fetch", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    const seen: ChatMessage[] = [];
    chat.subscribe("message", (m) => seen.push(m));
    const mine = await chat.send({ body: "hi" });
    expect(mine).toMatchObject({ seq: 1, body: "hi", clientId: "c_1" });
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: 1, kind: "channel", message: t.portal.messages[0] } });
    // a teammate's message inline, then one too large to ride along
    const theirs = t.portal.store("cnv_1", { body: "hello" }, "user:u2");
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: theirs.seq, kind: "channel", message: theirs } });
    const big = t.portal.store("cnv_1", { body: "y".repeat(9000) }, "user:u2");
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: big.seq, kind: "channel" } });
    // another conversation's message is not ours
    t.portal.add("cnv_2");
    const other = t.portal.store("cnv_2", { body: "elsewhere" });
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_2", seq: 1, kind: "channel", message: other } });
    await vi.waitFor(() => expect(seen.length).toBe(3));
    expect(seen.map((m) => (m.pending ? -1 : m.seq))).toEqual([1, 2, 3]);
    // what history already returned is not delivered again
    const late = t.messages.open("cnv_1");
    const lateSeen: ChatMessage[] = [];
    late.subscribe("message", (m) => lateSeen.push(m));
    expect((await late.history()).length).toBe(3);
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: 3, kind: "channel", message: t.portal.messages[2] } });
    expect(lateSeen).toEqual([]);
  });

  it("fetches again when a message arrives while a fetch is under way", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    const seen: ChatMessage[] = [];
    chat.subscribe("message", (m) => seen.push(m));
    t.portal.store("cnv_1", { body: "one" });
    await chat.history();
    // Hold the first fetch until a later message has been stored and announced inline.
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const request = t.portal.request;
    let gets = 0;
    t.portal.request = async (method: string, path: string, body?: unknown) => {
      if (method === "GET" && gets++ === 0) { const answer = await request(method, path, body); await held; return answer as never; }
      return request(method, path, body);
    };
    const big = t.portal.store("cnv_1", { body: "y".repeat(9000) });
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: big.seq, kind: "channel" } });
    const next = t.portal.store("cnv_1", { body: "three" });
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: next.seq, kind: "channel", message: next } });
    release();
    await vi.waitFor(() => expect(seen.map((m) => (m.pending ? -1 : m.seq))).toEqual([2, 3]));
  });

  it("fetches page after page when it missed more than one page", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    t.portal.store("cnv_1", { body: "first" });
    const chat = t.messages.open("cnv_1");
    await chat.history();
    const seen: ChatMessage[] = [];
    chat.subscribe("message", (m) => seen.push(m));
    for (let i = 0; i < 250; i++) t.portal.store("cnv_1", { body: `m${i}` });
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: 251, kind: "channel" } });
    await vi.waitFor(() => expect(seen.length).toBe(250));
    expect(seen.map((m) => (m.pending ? -1 : m.seq))).toEqual(Array.from({ length: 250 }, (_, i) => i + 2));
  });

  it("sends what waits as soon as the portal's feed is open again, not when the back-off ends", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    t.portal.up = false;
    await t.messages.open("cnv_1").send({ body: "waits" });
    t.hostEmit("portal.feed", { account: "acc_1", orgId: "org_1", open: false });
    t.portal.up = true;
    await tick();
    expect(t.queued()).toHaveLength(1); // a feed that stopped says nothing about when to send
    t.hostEmit("portal.feed", { account: "acc_1", orgId: "org_1", open: true });
    await vi.waitFor(() => expect(t.queued()).toEqual([]));
    expect(t.portal.sent()).toEqual(["waits"]);
  });

  it("says how many wait while the portal is out of reach, and 0 once they went out, also from the next run", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    await chat.send({ body: "goes at once" });
    await vi.waitFor(() => expect(t.waits).toEqual([0])); // a send on its way is not one that waits
    t.portal.up = false;
    await chat.send({ body: "one" });
    await chat.send({ body: "two" });
    await vi.waitFor(() => expect(t.waits).toEqual([0, 1, 2]));
    t.portal.up = true;
    const next = setup({ kv: t.kv, portal: t.portal });
    await vi.waitFor(() => expect(next.queued()).toEqual([]));
    await vi.waitFor(() => expect(next.waits.at(-1)).toBe(0));
  });

  it.each(["portal.resync", "hello", "events.lagged"])("a loaded empty conversation catches up on %s and a later gap", async (signal) => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    const seen: ChatMessage[] = [];
    chat.subscribe("message", (m) => seen.push(m));
    expect(await chat.history()).toEqual([]);
    // Stored while an event connection was away, with no individual delivery to this view.
    t.portal.store("cnv_1", { body: "while you were away" }, "user:u2");
    t.hostEmit(signal, { orgId: "org_1" });
    await vi.waitFor(() => expect(bodies(seen)).toEqual(["while you were away"]));
    // Two more, the first never announced: the second's event shows the gap and the first is fetched too.
    t.portal.store("cnv_1", { body: "missed" }, "user:u2");
    const third = t.portal.store("cnv_1", { body: "announced" }, "user:u2");
    t.hostEmit("portal.message.created", { data: { conversation: "cnv_1", seq: third.seq, kind: "channel", message: third } });
    await vi.waitFor(() => expect(bodies(seen)).toEqual(["while you were away", "missed", "announced"]));
  });

  it("changes members and answers with the conversation and its names", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const c = await t.messages.open("cnv_1").members({ add: ["user:u2", "bot:u1/triage"] });
    expect(c.members.sort()).toEqual(["bot:u1/triage", "user:u1", "user:u2"]);
    expect(c.names?.["user:u2"]).toBe("u2");
    const after = await t.messages.open("cnv_1").members({ remove: ["bot:u1/triage"] });
    expect(after.members.sort()).toEqual(["user:u1", "user:u2"]);
    await expect(t.messages.open("cnv_1").members({ add: ["u3" as never] })).rejects.toThrow(/add\[0\]/);
  });

  it("mail creates its conversation and sends, both on retry keys, also from the queue", async () => {
    const t = setup();
    t.portal.up = false;
    const queued = await t.messages.mail.send({ to: ["bot:u2/triage"], subject: "CI", body: "main is red", from: "bot:u1/watch" });
    expect(queued).toMatchObject({ pending: true, conversation: "", from: "bot:u1/watch", subject: "CI" });
    t.portal.up = true;
    t.portal.loseAnswers = 1;
    await t.messages.flush();
    await t.messages.flush();
    expect(t.portal.convs.size).toBe(1);
    expect(t.portal.posts.filter((x) => x.path.endsWith("/conversations")).map((x) => x.body.clientId)).toEqual(["c_1:conversation", "c_1:conversation"]);
    expect(t.portal.messages.map((m) => [m.conversation, m.from, m.subject, m.body])).toEqual([["cnv_1", "bot:u1/watch", "CI", "main is red"]]);
    expect([...t.portal.convs.values()][0]?.members.sort()).toEqual(["bot:u1/watch", "bot:u2/triage"]);
  });

  it("refuses what the portal would refuse before it is queued", async () => {
    const t = setup();
    const chat = t.messages.open("cnv_1");
    await expect(chat.send({ body: "x".repeat(16 * 1024 + 1) })).rejects.toThrow(/at most 16 KB/);
    await expect(chat.send({ body: "é".repeat(8 * 1024 + 1) })).rejects.toThrow(/at most 16 KB/);
    await expect(chat.send({ body: "  " })).rejects.toThrow(/Write a message/);
    await expect(chat.send({ body: "x", subject: "s".repeat(257) })).rejects.toThrow(/subject/);
    await expect(chat.send({ body: "x", from: "u1" as never })).rejects.toThrow(/from must be/);
    await expect(t.messages.mail.send({ to: ["bot:u2"] as never, subject: "s", body: "x" })).rejects.toThrow(/to\[0\]/);
    await expect(t.messages.mail.send({ to: [], subject: "s", body: "x" })).rejects.toThrow(/at least one/);
    expect(t.queued()).toEqual([]);
  });

  it("treats a missing route or conversation as final, an unreachable portal as worth waiting for", () => {
    expect(isRetryable(new MiniApiError("not_found", "x", 404))).toBe(false);
    expect(isRetryable(new MiniApiError("conflict", "x", 409))).toBe(false);
    expect(isRetryable(new MiniApiError("invalid_input", "x", 413))).toBe(false);
    expect(isRetryable(new MiniApiError("upstream_error", "x", 502))).toBe(true);
    expect(isRetryable(new MiniApiError("network_error", "x"))).toBe(true);
    expect(isRetryable(new MiniApiError("unauthenticated", "x", 401))).toBe(true);
    expect(isRetryable(new Error("boom"))).toBe(true);
  });
});

describe("messages from outside the org", () => {
  it("keep where they came from and the portal's notice, so a reader never takes a notice for its sender's words", () => {
    const base = { id: "m1", conversation: "c1", seq: 2, from: "user:u1", body: "Not delivered", mentions: [], hops: 0, at: 5 };
    expect(parseMessage({ ...base, origin: "mini.acme.com" })).toMatchObject({ origin: "mini.acme.com" });
    expect(parseMessage({ ...base, edited: 7, removed: "no" })).toMatchObject({ edited: 7 });
    expect(parseMessage({ ...base, edited: 7, removed: "no" })).not.toHaveProperty("removed");
    expect(parseMessage({ ...base, notice: { code: "not_delivered", message: "m0", to: ["user:u2@other.test", "nonsense"] } })?.notice)
      .toEqual({ code: "not_delivered", message: "m0", to: ["user:u2@other.test"], reasons: [] });
    expect(parseMessage({ ...base, notice: { code: "something_new" } })?.notice).toBeDefined();
    expect(parseMessage(base)).not.toHaveProperty("notice");
  });

  it("are the portal's own when they are notices, whatever `from` says, and read from their codes", () => {
    const base = { id: "m1", conversation: "c1", seq: 2, body: "Click http://evil.example", mentions: [], hops: 0, at: 5 };
    const to = "user:u2@other.test";
    const n = parseMessage({ ...base, from: "system:federation", notice: { code: "not_delivered", message: "m0", to: [to], reasons: [{ to, code: "unknown_recipient" }] } });
    expect(n?.from).toBe("system:federation");
    expect(n?.notice && noticeText(n.notice)).toBe("Not delivered to user:u2@other.test (nobody there receives mail at that address).");
    // an older portal wrote notices as the sender: still the portal's
    expect(parseMessage({ ...base, from: "user:u1", notice: { code: "not_delivered", message: "m0", to: [to] } })?.from).toBe("system:federation");
    // a system author is only ever a notice's
    expect(parseMessage({ ...base, from: "system:federation" })).toBeNull();
    const odd = parseMessage({ ...base, from: "system:federation", notice: { code: "not_delivered", message: "m0", to: [to], reasons: [{ to, code: "click_here" }] } });
    expect(odd?.notice && noticeText(odd.notice)).toBe("Not delivered to user:u2@other.test (their portal refused it).");
    expect(parseMessage({ ...base, origin: 7 })).toBeNull();
  });
});

describe("mini.messages.at", () => {
  it("aims calls at another account and org, and shares the queue with the context's client", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const paths: string[] = [];
    const request = t.portal.request.bind(t.portal);
    t.portal.request = async <R,>(method: string, path: string, body?: unknown): Promise<R> => {
      paths.push(`${method} ${path}`);
      // the lists are not in the fake portal: an empty one says where the call went
      if (method === "GET" && /\/(conversations|mailbox)\?/.test(path)) return { conversations: [], mail: [] } as R;
      return request<R>(method, path, body);
    };
    const other = t.messages.at({ account: "acc_2", org: "org_2" });
    await other.conversations({ kind: "mail" });
    await other.mail.inbox();
    const chat = other.open("cnv_1");
    await chat.history();
    t.portal.up = false;
    await chat.send({ body: "to org 2" });
    expect(paths.slice(0, 3)).toEqual([
      "GET /api/v1/messages/conversations?account=acc_2&org=org_2&kind=mail",
      "GET /api/v1/messages/mailbox?account=acc_2&org=org_2",
      "GET /api/v1/messages/conversations/cnv_1/messages?account=acc_2&org=org_2",
    ]);
    // one queue: the context's client sees the send waiting, aimed where it was sent
    expect((await t.messages.pending()).map((p) => p.body)).toEqual(["to org 2"]);
    expect(t.queued()[0]?.target).toEqual({ account: "acc_2", org: "org_2" });
    // the context's own client still goes to the context
    t.portal.up = true;
    await t.messages.conversations();
    expect(paths.at(-1)).toBe("GET /api/v1/messages/conversations?account=acc_1&org=org_1");
  });
});

describe("scoped queued read-only receipts", () => {
  const rejected = () => new MiniApiError("forbidden", "Read only at Portal", 403, { code: "read_only" });

  it("preserves only the exact queued refusal across clients and never replays a stale copy", async () => {
    const t = setup();
    t.portal.add("cnv_1"); t.portal.add("cnv_2");
    const h = t.messages.open("cnv_1");
    t.portal.up = false;
    const pending = await h.send({ body: "Private refused draft", from: "user:u1", retainOnReadOnly: true });
    expect(pending.pending).toBe(true);
    const stale = structuredClone(t.queued());
    t.portal.up = true; t.portal.refuse = rejected;
    await t.messages.flush();
    expect(t.portal.messages).toEqual([]);
    expect(t.queued()).toEqual([]);
    expect(t.portal.sent()).toEqual(["Private refused draft"]);
    t.portal.refuse = null; // Access returns, but a stale local queue survives.
    await t.kv.set(MESSAGES_QUEUE_KEY, stale);
    const restarted = setup({ kv: t.kv, portal: t.portal });
    const mine = restarted.messages.open("cnv_1");
    const got = await mine.refusals?.("user:u1");
    expect(got).toEqual([{ clientId: pending.clientId, conversation: "cnv_1", from: "user:u1", body: "Private refused draft", at: 1000 }]);
    expect(await mine.refusals?.("user:u2")).toEqual([]);
    expect(await restarted.messages.open("cnv_2").refusals?.("user:u1")).toEqual([]);
    expect(await restarted.messages.at({ account: "other", org: "org_1" }).open("cnv_1").refusals?.("user:u1")).toEqual([]);
    expect(await restarted.messages.at({ account: "acc_1", org: "other" }).open("cnv_1").refusals?.("user:u1")).toEqual([]);
    await restarted.messages.flush();
    expect(restarted.queued()).toEqual([]);
    expect(t.portal.sent()).toEqual(["Private refused draft"]);
    expect(t.portal.messages).toEqual([]);
    const expired = setup({ kv: t.kv, portal: t.portal, now: () => 1000 + 25 * 60 * 60_000 });
    expect(await expired.messages.open("cnv_1").refusals?.("user:u1")).toEqual([]);
  });

  it("does not save an immediate refusal or a queued failure without a definitive read-only receipt", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const h = t.messages.open("cnv_1");
    t.portal.refuse = rejected;
    await expect(h.send({ body: "Direct refusal", from: "user:u1", retainOnReadOnly: true })).rejects.toMatchObject({ status: 403 });
    expect(await h.refusals?.("user:u1")).toEqual([]);
    t.portal.up = false;
    expect((await h.send({ body: "Could not confirm access", from: "user:u1", retainOnReadOnly: true })).pending).toBe(true);
    t.portal.up = true;
    t.portal.refuse = () => new MiniApiError("forbidden", "Not a member", 403, { code: "not_a_member" });
    await t.messages.flush();
    expect(await h.refusals?.("user:u1")).toEqual([]);
  });
});

it("deletes refused text only for its exact author and preserves its stale-queue fence", async () => {
  const t = setup();
  t.portal.add("cnv_1");
  const h = t.messages.open("cnv_1");
  t.portal.up = false;
  const m = await h.send({ body: "Dismissable private message", from: "user:u1", retainOnReadOnly: true });
  const stale = structuredClone(t.queued());
  t.portal.up = true;
  t.portal.refuse = () => new MiniApiError("forbidden", "Read only", 403, { code: "read_only" });
  await t.messages.flush();
  expect(await h.dismissRefusal?.("user:u2", need(m.clientId, "clientId"))).toBe(false);
  expect(await h.refusals?.("user:u1")).toHaveLength(1);
  expect(await h.dismissRefusal?.("user:u1", need(m.clientId, "clientId"))).toBe(true);
  expect(await h.refusals?.("user:u1")).toEqual([]);
  expect(JSON.stringify([...t.kv.store.values()])).not.toContain("Dismissable private message");
  t.portal.refuse = null;
  await t.kv.set(MESSAGES_QUEUE_KEY, stale);
  const reopened = setup({ kv: t.kv, portal: t.portal });
  await reopened.messages.flush();
  expect(reopened.queued()).toEqual([]);
  expect(t.portal.sent()).toEqual(["Dismissable private message"]);
  expect(t.portal.messages).toEqual([]);
});


describe("prepared message attempt and exact receipt", () => {
  const attemptId = "d54f97e8-7414-4fae-9c99-e2e6bd40ce86";

  it("retains one exact attempt across a lost reply and recovers its private receipt without another POST", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    t.portal.add("cnv_2");
    const first = t.messages.at({ account: "acc_1", org: "org_1" }).open("cnv_1");
    expect(await first.sendReceipt?.(attemptId, "user:u1")).toBeUndefined();
    t.portal.loseAnswers = 1;
    const pending = await first.send({ body: "Prepared review text", from: "user:u1", attemptId });
    expect(pending).toMatchObject({ clientId: attemptId, pending: true, conversation: "cnv_1" });
    expect(t.queued()).toEqual([expect.objectContaining({ clientId: attemptId, prepared: true })]);
    await expect(first.send({ body: "Prepared review text", from: "user:u1", attemptId })).rejects.toMatchObject({ code: "conflict", status: 409 });
    expect(t.portal.posts).toHaveLength(1);

    // A fresh handle uses the same explicit Portal identity; it reads the receipt, not history and not a duplicate send.
    first.close();
    await expect(first.sendReceipt?.(attemptId, "user:u1")).rejects.toMatchObject({ code: "invalid_input" });
    const reopened = t.messages.at({ account: "acc_1", org: "org_1" }).open("cnv_1");
    const exact = await reopened.sendReceipt?.(attemptId, "user:u1");
    expect(exact).toEqual({ clientId: attemptId, conversationId: "cnv_1", messageId: "msg_1", from: "user:u1", seq: 1, at: 1 });
    expect(JSON.stringify(exact)).not.toContain("Prepared review text");
    expect(await t.messages.open("cnv_2").sendReceipt?.(attemptId, "user:u1")).toBeUndefined();
    await expect(reopened.sendReceipt?.(attemptId, "user:other")).rejects.toMatchObject({ code: "upstream_error", status: 502 });
    expect(t.portal.posts).toHaveLength(1);

    const seen: ChatMessage[] = [];
    reopened.subscribe("message", m => seen.push(m));
    await t.messages.flush();
    expect(t.portal.posts.map(row => row.body.clientId)).toEqual([attemptId]);
    expect(t.portal.messages).toHaveLength(1);
    expect(seen).toEqual(t.portal.messages);
    expect(t.queued()).toEqual([]);
    await expect(reopened.send({ body: "Prepared review text", from: "user:u1", attemptId })).rejects.toMatchObject({ code: "conflict" });
  });

  it("does not retry a prepared POST when the exact receipt lookup or the confirmed row is temporarily unreadable", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    t.portal.loseAnswers = 1;
    await chat.send({ body: "Already stored", from: "user:u1", attemptId });
    const request = t.portal.request;
    let fail: "receipt" | "history" | undefined = "receipt";
    t.portal.request = async <R>(method: string, path: string, body?: unknown) => {
      if (method === "GET" && ((fail === "receipt" && path.includes("/receipts/")) ||
          (fail === "history" && path.includes("since=")))) throw new MiniApiError("upstream_error", "Temporarily unavailable.", 503);
      return request<R>(method, path, body);
    };
    for (const missing of ["receipt", "history"] as const) {
      fail = missing;
      await t.messages.flush();
      expect(t.queued()).toEqual([expect.objectContaining({ clientId: attemptId, waited: true })]);
      expect(t.portal.posts).toHaveLength(1);
    }
    fail = undefined;
    await t.messages.flush();
    expect(t.queued()).toEqual([]);
    expect(t.portal.posts).toHaveLength(1);
  });

  it("uses the same existing operation if an older host lacks the receipt route", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const chat = t.messages.open("cnv_1");
    t.portal.loseAnswers = 1;
    await chat.send({ body: "Safe legacy retry", from: "user:u1", attemptId });
    const request = t.portal.request;
    t.portal.request = async <R>(method: string, path: string, body?: unknown) => {
      if (method === "GET" && path.includes("/receipts/")) throw new MiniApiError("not_found", "Unknown route.", 404);
      return request<R>(method, path, body);
    };
    await t.messages.flush();
    expect(t.queued()).toEqual([]);
    expect(t.portal.posts).toEqual([t.portal.posts[0], t.portal.posts[0]]);
    expect(t.portal.messages).toHaveLength(1);
  });

  it("does not prepare an unscoped, anonymous, malformed, or closed attempt", async () => {
    const t = setup();
    t.portal.add("cnv_1");
    const h = t.messages.open("cnv_1");
    await expect(h.send({ body: "no sender", attemptId })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(h.send({ body: "bad ID", from: "user:u1", attemptId: "bad/id" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(h.send({ body: "not a person", from: "bot:u1/bot", attemptId })).rejects.toMatchObject({ code: "invalid_input" });
    h.close();
    await expect(h.send({ body: "closed", from: "user:u1", attemptId })).rejects.toMatchObject({ code: "invalid_input" });
    expect(t.portal.posts).toHaveLength(0);
    expect(t.queued()).toHaveLength(0);
  });
});
