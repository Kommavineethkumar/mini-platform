// Waiting for you: the one line a session's row says, the most personal thing first, and how the sessions are read: a few, with
// presence off, and not at all once the list is out of sight.
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniCollab } from "@mini/sdk";
import { answerId } from "../src/answers";
import { calmCardId } from "../src/calm";
import { landOn, landingPlace, takeLanding } from "../src/landing";
import { listSessions, roomOf, type Card, type Entry, type Item, type Listed, type SessionInfo } from "../src/model";
import type { Pin, PinNote } from "../src/pins";
import { ROUND_ID } from "../src/round";
import { lookedAt, markLooked, newestSessions, readWaiting, WAITING_SESSIONS, waitingIn, type WaitingIn } from "../src/waitingFor";
import { sharedRoom } from "./support/sharedRoom";

const ME = { id: "u_me", name: "Me" }, BEN = { id: "u_ben", name: "Ben" };
const card = (id: string, at: number, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: id, lane: "good", by: BEN, at, ...o } });
const question = (id: string, at: number, by = BEN) => card(id, at, { lane: "question", by });
const answer = (to: string, at: number, by = BEN): Entry<Item> => ({ id: answerId(to, by.id), value: { t: "answer", card: to, text: "Yes", by, at } });
const pin = (o: Partial<Pin> = {}): { id: string; value: Pin } => ({ id: "p:1", value: { t: "pin", on: { card: "c" }, text: "@Me look", by: BEN, at: 50, to: [ME], ...o } });
const waits = (entries: Entry<Item>[], o: Partial<WaitingIn> = {}) => waitingIn({ entries, kind: "review", me: ME.id, looked: 100, now: 1000, ...o });

describe("what a row says", () => {
  it("counts cards others wrote since the last look, and never one's own", () => {
    expect(waits([card("a", 90), card("b", 110), card("c", 120), card("d", 130, { by: ME })], { looked: 100 })).toMatchObject({ quiet: true });
    expect(waits([card("a", 90), card("b", 110), card("c", 120)])).toEqual({ text: "2 new cards since you looked" });
    expect(waits([card("b", 110)])?.text).toBe("1 new card since you looked");
    expect(waits([card("b", 110, { by: ME })])).toMatchObject({ quiet: true });
  });
  it("says, quietly, what a session came to when nothing waits there, and nothing of an empty one", () => {
    expect(waits([card("a", 1), card("b", 2)], { looked: null })).toEqual({ text: "2 work well", quiet: true });
    expect(waits([card("a", 1, { lane: "change" }), card("b", 2)])).toEqual({ text: "1 to change, 1 works well", quiet: true });
    expect(waits([], { looked: null })).toBeNull();
    // A vote from another device is a trace of having been there.
    expect(waits([card("a", 1), { id: "v:a:u_me", value: { t: "vote", card: "a", by: ME, at: 5 } }], { looked: null })).toMatchObject({ quiet: true });
  });
  it("says others' open questions, the oldest being where to land; one's own waits for others, not for you", () => {
    expect(waits([question("q1", 20), question("q0", 10), question("mine", 5, ME), answer("done", 9), question("done", 8)])).toEqual({ text: "2 questions open", to: { card: "q0" } });
    expect(waits([question("mine", 5, ME)])).toMatchObject({ quiet: true });
    expect(waits([question("q", 5)], { kind: "meeting" })).toMatchObject({ quiet: true });
  });
  it("leaves out questions that lie face down in a writing round", () => {
    const round: Entry<Item> = { id: ROUND_ID, value: { t: "round", starts: 500, ends: 2000, by: BEN, at: 500 } as Item };
    expect(waits([question("q", 600), round], { looked: 700 })).toBeNull();
    expect(waits([question("q", 600), round], { looked: 700, now: 3000 })?.text).toBe("1 question open");
  });
  it("says nothing of a card that the host has hidden, which no board shows", () => {
    const hidden: Entry<Item> = { id: calmCardId("q"), value: { t: "calmc", card: "q", by: BEN, at: 700 } as Item };
    expect(waits([question("q", 600), hidden], { looked: 500 })).toBeNull();
    expect(waits([question("q", 600)], { looked: 500 })?.text).toBe("1 question open");
  });
  it("says a question of yours was answered since you looked, before questions of others", () => {
    const entries = [question("mine", 5, ME), question("q", 6), answer("mine", 150)];
    expect(waits(entries)).toEqual({ text: "Your question was answered", to: { card: "mine" } });
    expect(waits(entries, { looked: 200 })?.text).toBe("1 question open");
    expect(waits([...entries, question("m2", 7, ME), answer("m2", 160)])).toEqual({ text: "2 of your questions were answered", to: { card: "m2" } });
    // Answering oneself is no news.
    expect(waits([question("mine", 5, ME), answer("mine", 150, ME)])).toMatchObject({ quiet: true });
  });
  it("says a mention first of all, until it is read, answered or resolved", () => {
    const entries = [question("mine", 5, ME), answer("mine", 150)];
    expect(waits(entries, { pins: [pin()] })).toEqual({ text: "Ben mentioned you", to: { pin: "p:1", on: { card: "c" } } });
    const reply: { id: string; value: PinNote } = { id: "n:1:a", value: { t: "note", pin: "p:1", text: "On it", by: ME, at: 60 } };
    for (const pins of [[pin(), reply], [pin({ done: { by: BEN, at: 70 } })], [pin({ to: [BEN] })], [pin({ by: ME })]]) expect(waits(entries, { pins })?.text).toBe("Your question was answered");
    expect(waits(entries, { pins: [pin()], read: { "p:1": 50 } })?.text).toBe("Your question was answered");
  });
});

describe("reading the sessions", () => {
  beforeEach(() => { localStorage.clear(); });
  const rows = (n: number): Listed[] => Array.from({ length: n }, (_, i) => ({ session: `s${i}`, title: "T", kind: "review" as const, by: BEN, at: n - i }));
  const team = (first: Entry<Item>[]) => {
    const opened: { name: string; opts: unknown }[] = [], closed: string[] = [];
    const collab = { room: vi.fn(async (name: string, opts: unknown) => { opened.push({ name, opts }); return { ...sharedRoom(name.startsWith("s.") ? first : [], "team").as(ME), close: () => { closed.push(name); } }; }) } as unknown as MiniCollab;
    return { collab, opened, closed };
  };
  it("reads the newest few with presence off, closes each, and reads comments only while they are on", async () => {
    const t = team([question("q", 5)]);
    const got = await readWaiting(rows(12), { collab: t.collab, scope: "team", pins: false, stop: () => false });
    expect(got.size).toBe(WAITING_SESSIONS);
    expect(got.get("s0")?.text).toBe("1 question open");
    expect(t.opened).toHaveLength(WAITING_SESSIONS);
    for (const o of t.opened) expect(o.opts).toMatchObject({ presenceMs: 0 });
    expect(t.closed.sort()).toEqual(t.opened.map((o) => o.name).sort());
    const p = team([]);
    await readWaiting(rows(1), { collab: p.collab, scope: "team", pins: true, stop: () => false });
    expect(p.opened.map((o) => o.name)).toEqual(["s.s0", "p.s0"]);
  });
  it("stops when the list goes out of sight, says nothing of a session it cannot read, and leaves another workspace alone", async () => {
    const t = team([question("q", 5)]);
    expect((await readWaiting(rows(8), { collab: t.collab, scope: "team", pins: false, stop: () => t.opened.length > 0 })).size).toBeLessThanOrEqual(2);
    expect((await readWaiting(rows(2), { collab: t.collab, scope: "other", pins: false, stop: () => false })).size).toBe(0);
    const broken = { room: async (name: string) => { if (name === roomOf("s0")) throw new Error("No access"); return sharedRoom([question("q", 5)], "team").as(ME); } } as unknown as MiniCollab;
    expect([...(await readWaiting(rows(2), { collab: broken, scope: "team", pins: false, stop: () => false })).keys()]).toEqual(["s1"]);
  });
  it("takes sessions on now first, then the newest", () => {
    const info = (at: number, starts?: number): SessionInfo => ({ title: "T", kind: "review", by: BEN, at, ...(starts ? { starts, ends: starts + 100 } : {}) });
    const list = listSessions([{ id: "old", value: info(10) }, { id: "new", value: info(400) }, { id: "now", value: info(5, 450) }, { id: "later", value: info(300, 900) }], 500);
    expect(newestSessions(list, 500).map((r) => r.session)).toEqual(["now", "new", "later", "old"]);
  });
  it("remembers the last look per workspace, and takes the later of its own and Catch up's", () => {
    expect(lookedAt("team", "s1")).toBeNull();
    markLooked("team", "s1", 50);
    localStorage.setItem("creative.seen.team.s1", "70");
    expect([lookedAt("team", "s1"), lookedAt("other", "s1")]).toEqual([70, null]);
    localStorage.setItem("creative.looked.team.s1", "oops");
    expect(lookedAt("team", "s1")).toBe(70);
  });
});

describe("landing on it", () => {
  it("is for the session that was pressed, once, and not for a later one", () => {
    landOn("s1", { card: "q" }, 100);
    expect(takeLanding("s2", 110)).toBeNull();
    landOn("s1", { card: "q" }, 100);
    expect(takeLanding("s1", 110)).toEqual({ card: "q" });
    expect(takeLanding("s1", 120)).toBeNull();
    landOn("s1", { card: "q" }, 100);
    expect(takeLanding("s1", 5000)).toBeNull();
    landOn("s1", { card: "q" }, 100);
    landOn("s1", undefined, 101);
    expect(takeLanding("s1", 102)).toBeNull();
  });
  it("finds the card or lane a comment is on", () => {
    expect([landingPlace({ card: "q" }), landingPlace({ pin: "p:1", on: { card: "c" } }), landingPlace({ pin: "p:1", on: { area: "good", x: 0, y: 1 } })]).toEqual([{ card: "q" }, { card: "c" }, { lane: "good" }]);
  });
});
