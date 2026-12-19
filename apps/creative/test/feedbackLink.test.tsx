// @vitest-environment happy-dom
// Feedback comes home (Trail, Labs): Creative answers `work.feedback.creative` with the cards of a review session a Builder app
// started: each card's words and when, never who wrote it, a vote, a count or the vote order, so hidden votes stay hidden. Read
// without joining the session. Off, nothing answers. The rooms are real (personal scope); the link is faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import { createCollabRoom, feedbackNoteId, MiniApiError, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { findSessionCard, markSessionNote, readSessionFeedback, sessionNotes, sessionsFrom, useServeSessionFeedback } from "../src/feedbackLink";
import { roomOf, validItem, type Card, type Item, type SessionInfo } from "../src/model";
import { ChangedMark } from "../src/ChangedMark";
import { keepOpenRoom, TRAIL_BOOK_KEY } from "../src/trail";
import { fakeCollabHost, fakePortal, teamScope } from "../../../sdk/js/test/harness";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const opened: { name: string; opts: CollabRoomOptions<unknown> }[] = [];
  const closed: string[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.creative" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
      opened.push({ name, opts });
      const r = await createCollabRoom(host, name, opts);
      const close = r.close.bind(r);
      r.close = () => { closed.push(name); close(); };
      return r;
    }) as MiniCollab["room"],
  };
  return { collab, opened, closed };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const ASHA = { id: "u_asha", name: "Asha Rao" };
const BEN = { id: "u_ben", name: "Ben Ito" };

const started = (session: string, project = "p1"): TrailEntry => ({ key: session, trail: [{ from: "builder", title: "Launch tracker", at: 1, back: { project } }] });
const card = (text: string, at: number, by = ASHA, lane = "change"): Item => ({ t: "card", text, lane, by, at });
const ITEMS: { id: string; value: Item }[] = [
  { id: "c1", value: card("Make the list sort by date", 10) },
  { id: "c2", value: card("Works well on a phone", 20, BEN, "good") },
  { id: "v:c1:u_ben", value: { t: "vote", card: "c1", by: BEN, at: 30 } },
  { id: "v:c1:u_asha", value: { t: "vote", card: "c1", by: ASHA, at: 31 } },
  { id: "r:c2:u_asha:love", value: { t: "react", card: "c2", kind: "love", by: ASHA, at: 32 } },
];
const LISTED: Record<string, SessionInfo> = { s1: { title: "Review: Launch tracker", kind: "review", by: ASHA, at: 1 } };

describe("sessionNotes: the cards, as everyone in the session sees them", () => {
  it("gives each card's words and when; never who, a vote, a reaction or an id", () => {
    const notes = sessionNotes("s1", ITEMS);
    expect(notes.map((n) => [n.text, n.at])).toEqual([["Make the list sort by date", 10], ["Works well on a phone", 20]]);
    const json = JSON.stringify(notes);
    for (const leak of ["Asha", "Ben", "u_", "vote", "love", "c1", "change"]) expect(json).not.toContain(leak);
  });

  it("is the same whether the votes are hidden or shown: nothing of the votes is read", () => {
    const hidden = [...ITEMS, { id: "rules", value: { t: "rules", votes: 3, hidden: true, by: ASHA, at: 2 } as Item }];
    const shown = [...ITEMS, { id: "rules", value: { t: "rules", votes: 3, hidden: false, by: ASHA, at: 2 } as Item }];
    expect(sessionNotes("s1", hidden)).toEqual(sessionNotes("s1", shown));
  });

  it("finds the sessions started from that project only", () => {
    expect(sessionsFrom([started("s1"), started("s2", "p2"), { key: "s3", trail: [{ from: "canvas", title: "B", at: 1 }] }], "p1")).toEqual(["s1"]);
  });
});

describe("readSessionFeedback: reading without being seen", () => {
  const seed = async (f: ReturnType<typeof fakeCollab>) => {
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await r.batch(ITEMS.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
    r.close();
    f.opened.length = 0; f.closed.length = 0;
  };

  it("opens the session's room with presence off, reads its cards, closes it, and names the session as the way back", async () => {
    const f = fakeCollab(SCOPE);
    await seed(f);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const out = await readSessionFeedback("p1", { collab: f.collab, kv: kv as never, listed: (s) => LISTED[s] });
    expect(out?.notes.map((n) => n.text)).toEqual(["Works well on a phone", "Make the list sort by date"]);
    expect(out?.place).toEqual({ title: "Review: Launch tracker", back: { session: "s1", title: "Review: Launch tracker", kind: "review" } });
    expect(f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    expect(f.closed).toEqual([roomOf("s1")]);
  });

  it("uses the room a session screen already has open, without opening another", async () => {
    const f = fakeCollab(SCOPE);
    await seed(f);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const out = await readSessionFeedback("p1", { collab: f.collab, kv: kv as never, listed: (s) => LISTED[s], openEntries: () => ITEMS.slice(0, 1) });
    expect(out?.notes.map((n) => n.text)).toEqual(["Make the list sort by date"]);
    expect(f.opened).toEqual([]);
  });

  it("answers nothing for another project, or a session not listed in this workspace", async () => {
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    expect(await readSessionFeedback("p2", { collab: f.collab, kv: kv as never, listed: (s) => LISTED[s] })).toBeNull();
    expect(await readSessionFeedback("p1", { collab: f.collab, kv: kv as never, listed: () => undefined })).toBeNull();
    expect(f.opened).toEqual([]);
  });
});

describe("work.feedback.creative (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  function fakeLink() {
    const served = new Map<string, { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    return { served, link: { provide: (id: string, opts: { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } } };
  }
  const Serve = ({ on, pane }: { on: boolean; pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(on, pane); return null; };

  it("serves while the lab is on, and answers with the cards of a session open here", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const open = { status: "live", presence: () => [], scope: { self: null }, entries: () => ITEMS };
    const drop = keepOpenRoom("s1", open as never);
    await act(async () => { render(h(Serve, { on: true, pane: () => ({ collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s] }) }), root); });
    const served = l.served.get("work.feedback.creative");
    const out = (await served?.onCall?.("notes", { project: "p1" }, { appId: "dev.mini.builder" })) as { notes: { text: string }[] };
    expect(out.notes.map((n) => n.text)).toEqual(["Works well on a phone", "Make the list sort by date"]);
    expect(f.opened).toEqual([]);
    drop();
  });

  it.each(["the Trail book read", "opening a session"])("does not mark a card after Trail is switched off during %s", async (step) => {
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await room.update("c1", card("Sort by date", 10));
    const closeRoom = step === "opening a session" ? () => {} : keepOpenRoom("s1", room);
    const l = fakeLink();
    mocks.link = l.link;
    const pane = () => ({ collab: f.collab, kv: kv as never, listed: (id: string) => LISTED[id] });
    const mount = (on: boolean) => act(async () => render(h(Serve, { on, pane }), root));
    const mark = () => l.served.get("work.feedback.creative")?.onCall?.(
      "answered", { project: "p1", id: feedbackNoteId("creative", "s1", "c1"), done: true }, { appId: "dev.mini.builder" },
    );
    let release = () => {};
    let signal = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { signal = resolve; });
    const open = f.collab.room;
    if (step === "opening a session") {
      vi.spyOn(f.collab, "room").mockImplementationOnce(async (...args) => {
        const opened = await open(...args);
        signal();
        await gate;
        return opened;
      });
    } else {
      const get = kv.get;
      vi.spyOn(kv, "get").mockImplementationOnce(async (key) => {
        signal();
        await gate;
        return get(key);
      });
    }
    try {
      await mount(true);
      const pending = mark();
      expect(pending).toBeDefined();
      await entered;
      await mount(false);
      expect(l.served.size).toBe(0);
      await mount(true);
      release();
      expect(await pending).toEqual({ ok: false });
      const after = await open<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
      try { expect((after.get("c1")?.value as Card | undefined)?.changed).toBeUndefined(); } finally { after.close(); }
      expect(await mark()).toEqual({ ok: true });
    } finally {
      release();
      closeRoom();
      room.close();
    }
  });

  it("with the lab off, serves nothing", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    await act(async () => { render(h(Serve, { on: false, pane: () => ({ collab: undefined, kv: undefined, listed: () => undefined }) }), root); });
    expect(l.served.size).toBe(0);
  });
});

describe("closing the loop: Done in Builder marks the card in the session", () => {
  async function seeded() {
    const f = fakeCollab(SCOPE);
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await r.batch(ITEMS.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
    r.close();
    f.opened.length = 0; f.closed.length = 0;
    const kv = fakeKv();
    await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const pane = { collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s] };
    const stored = async (id = "c1") => {
      const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
      try { return room.get(id)?.value as Card; } finally { room.close(); }
    };
    return { f, pane, stored, id: feedbackNoteId("creative", "s1", "c1") };
  }

  it("marks the card for everyone in the session, with when and the app's name and nothing about who; undo takes it off", async () => {
    const { f, pane, stored, id } = await seeded();
    expect(await markSessionNote({ project: "p1", id, done: true }, pane, () => 55)).toBe(true);
    expect(f.opened.every((o) => o.opts.presenceMs === 0)).toBe(true);
    expect(f.closed).toEqual([roomOf("s1")]);
    const c = await stored();
    expect(c.changed).toEqual({ at: 55, app: "Launch tracker" });
    expect(c.text).toBe("Make the list sort by date");
    expect(JSON.stringify(c.changed)).not.toMatch(/Asha|u_asha|Ben/);
    const notes = must(await readSessionFeedback("p1", pane)).notes;
    expect(notes.find((n) => n.id === id)?.answered).toBe(true);
    expect(notes.find((n) => n.id !== id)?.answered).toBeUndefined();
    expect(await markSessionNote({ project: "p1", id, done: false }, pane)).toBe(true);
    expect((await stored()).changed).toBeNull();
  });

  it("uses a session room that is open here, without opening another", async () => {
    const { f, pane, id } = await seeded();
    const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    f.opened.length = 0;
    expect(await markSessionNote({ project: "p1", id, done: true }, { ...pane, openRoom: () => room }, () => 9)).toBe(true);
    expect(f.opened).toEqual([]);
    expect((room.get("c1")?.value as Card | undefined)?.changed).toEqual({ at: 9, app: "Launch tracker" });
    room.close();
  });

  it.each([true, false])("does not report a repeated pending team mark (done=%s) as confirmed", async (done) => {
    const portal = fakePortal();
    const base = { ...card("Sort by date", 10), changed: done ? null : { at: 10, app: "Launch tracker" } };
    portal.set("c1", base);
    const route = vi.fn(portal.request);
    const host = fakeCollabHost(teamScope(), { request: route });
    await host.kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const room = await createCollabRoom<Item, unknown>(host.host, roomOf("s1"), { validate: validItem, presenceMs: 0 });
    const collab: MiniCollab = { scope: host.host.scope, onScope: host.host.onScope, room: () => { throw new Error("Session is already open"); }, setMode: vi.fn() };
    const pane = { collab, kv: host.kv, listed: (id: string) => LISTED[id], openRoom: () => room };
    const change = { project: "p1", id: feedbackNoteId("creative", "s1", "c1"), done };
    try {
      route.mockRejectedValueOnce(new MiniApiError("network_error", "No connection.", 0));
      expect(await markSessionNote(change, pane, () => 55)).toBe(false);
      expect(room.get("c1")).toMatchObject({ pending: true, value: { changed: done ? { at: 55, app: "Launch tracker" } : null } });
      expect(await markSessionNote(change, pane, () => 99)).toBe(false);
      expect(portal.entries.c1.value).toEqual(base);
      expect(host.requests.filter((r) => r.method === "POST" && r.path.includes("/ops"))).toHaveLength(1);
    } finally { room.close(); }
  });

  it("an unknown card, another project's, a session not listed here or no host: not marked", async () => {
    const { pane, stored, id } = await seeded();
    expect(await markSessionNote({ project: "p1", id: "n0000000000000000", done: true }, pane)).toBe(false);
    expect(await markSessionNote({ project: "p2", id, done: true }, pane)).toBe(false);
    expect(await markSessionNote({ project: "p1", id, done: true }, { ...pane, listed: () => undefined })).toBe(false);
    expect(await markSessionNote({ project: "p1", id, done: true }, { ...pane, collab: undefined })).toBe(false);
    // A vote's id is not a card's.
    expect(findSessionCard("s1", feedbackNoteId("creative", "s1", "v:c1:u_ben"), ITEMS)).toBeNull();
    expect((await stored()).changed).toBeUndefined();
  });

  it("a mark carries a time and an app's name only: a write with a person in it is refused", () => {
    const base = card("x", 1);
    expect(validItem("c1", { ...base, changed: { at: 1, app: "Launch tracker" } })).toBeNull();
    expect(validItem("c1", { ...base, changed: null })).toBeNull();
    for (const bad of [{ at: 1, by: ASHA }, { at: -1 }, { app: "x" }, { at: 1, app: " " }, { at: 1, app: "x".repeat(81) }, "yes"]) {
      expect(validItem("c1", { ...base, changed: bad })).not.toBeNull();
    }
  });

  it("served with the lab on, `answered` answers { ok } and nothing else", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const served = new Map<string, { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    mocks.link = { provide: (lid: string, opts: { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(lid, opts); return { publish() {}, signal() {}, close: () => { served.delete(lid); } }; } };
    const { pane, id } = await seeded();
    const Serve = () => { useServeSessionFeedback(true, () => pane); return null; };
    await act(async () => { render(h(Serve, {}), root); });
    const p = served.get("work.feedback.creative");
    expect(await p?.onCall?.("answered", { project: "p1", id, done: true }, { appId: "dev.mini.builder" })).toEqual({ ok: true });
    expect(await p?.onCall?.("answered", { project: "p1", id: "nope", done: true }, { appId: "dev.mini.builder" })).toEqual({ ok: false });
    render(null, root);
    root.remove();
    mocks.link = undefined;
  });
});

describe("the mark on a card", () => {
  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => { render(null, host); document.documentElement.removeAttribute("data-motion"); });
  const shown = () => host.querySelector<HTMLElement>(".changed-mark");

  it("says Changed in Builder and the app; fades in once only when it arrives while on screen, not with reduced motion", async () => {
    document.documentElement.setAttribute("data-motion", "full");
    await act(async () => { render(h(ChangedMark, { mark: { at: 1, app: "Launch tracker" } }), host); });
    expect(shown()?.textContent).toBe("Changed in Builder · Launch tracker");
    expect(shown()?.hasAttribute("data-arriving")).toBe(false);
    await act(async () => { render(h(ChangedMark, { mark: null }), host); });
    expect(shown()).toBeNull();
    await act(async () => { render(h(ChangedMark, { mark: { at: 2 } }), host); });
    expect(shown()?.textContent).toBe("Changed in Builder");
    expect(shown()?.hasAttribute("data-arriving")).toBe(true);
    render(null, host);
    document.documentElement.setAttribute("data-motion", "reduced");
    await act(async () => { render(h(ChangedMark, { mark: null }), host); });
    await act(async () => { render(h(ChangedMark, { mark: { at: 2 } }), host); });
    expect(shown()?.hasAttribute("data-arriving")).toBe(false);
  });
});
