// @vitest-environment happy-dom
// Ask the session (Trail, Labs): Builder puts one question to the newest review session started from that app. Creative adds it
// as a card no person wrote ("Question from Builder") in the session's Questions lane (else its first lane); the cards people put
// right under it, or stack on it, come home as notes that say which question they answer; the question itself and every vote,
// name and person id stay here; at most 3 open questions; a view-only or ended session, another project or the lab off: refused.
// The rooms are real (personal scope); the link is faked.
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
import { createCollabRoom, liveSession, WORK_FEEDBACK_ASK_CALL, WORK_FEEDBACK_CALL, WORK_FEEDBACK_LINKS, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { answersOf, askedText, askSession, isQuestion, OPEN_QUESTIONS_MAX, openQuestions, questionId, questionLane } from "../src/askLink";
import { sessionNotes, useServeSessionFeedback } from "../src/feedbackLink";
import { boardOf, itemProblem, newCards, roomOf, validItem, writerOf, type Card, type Item, type SessionInfo } from "../src/model";
import { onSessionTold, type Told } from "../src/sessionInStep";
import { keepOpenRoom, TRAIL_BOOK_KEY } from "../src/trail";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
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
const Q = "Should sign-up come before the tour?";
const started = (session: string, project = "p1"): TrailEntry => ({ key: session, trail: [{ from: "builder", title: "Tally", at: 1, back: { project } }] });
const LISTED: Record<string, SessionInfo> = { s1: { title: "Review: Tally", kind: "review", by: ASHA, at: 1 } };
const PEOPLE: { id: string; value: Item }[] = [
  { id: "c1", value: { t: "card", text: "What is a tally?", lane: "question", by: ASHA, at: 10 } },
  { id: "c2", value: { t: "card", text: "Works well on a phone", lane: "good", by: BEN, at: 20 } },
];
const FAR = Number.MAX_SAFE_INTEGER;

async function setup(o: { listed?: Record<string, SessionInfo> } = {}) {
  const f = fakeCollab(SCOPE);
  const kv = fakeKv();
  await kv.set(TRAIL_BOOK_KEY, [started("s1")]);
  const seed = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
  await seed.batch(PEOPLE.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
  seed.close();
  // The session as a session screen here has it open: the provider writes through it.
  const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
  f.opened.length = 0; f.closed.length = 0;
  const listed = o.listed ?? LISTED;
  const pane = { collab: f.collab, kv: kv as never, listed: (s: string) => listed[s], openRoom: () => room };
  const away = { collab: f.collab, kv: kv as never, listed: (s: string) => listed[s] };
  const questions = () => room.entries().filter((e) => e.value.t === "card" && isQuestion(e.value as Card)) as { id: string; value: Card }[];
  return { f, kv, room, pane, away, questions };
}
const card = (text: string, lane: string, at: number, by = BEN): Card => ({ t: "card", text, lane, at, by });

describe("a question from Builder, as the session keeps it (model.ts)", () => {
  const ask: Card = { t: "card", text: Q, lane: "question", at: 1, fromApp: { app: "builder", at: 1, ask: true } };
  it("is a card no person wrote, marked as a question, and nothing else may ride along", () => {
    expect(itemProblem(ask)).toBeNull();
    expect(writerOf(ask)).toBe("Builder");
    expect(itemProblem({ ...ask, by: ASHA })).not.toBeNull();
    expect(itemProblem({ ...ask, fromApp: { app: "builder", at: 1, ask: false } })).not.toBeNull();
    expect(itemProblem({ ...ask, fromApp: { app: "builder", at: 1, ask: "yes" } })).not.toBeNull();
    expect(itemProblem({ ...ask, fromApp: { app: "builder", at: 1, ask: true, by: "u_asha" } })).not.toBeNull();
    expect(itemProblem({ ...ask, fromApp: { app: "builder", at: 1, by: "u_asha" } })).not.toBeNull();
  });
  it("goes in the Questions lane of a review, else in the first lane", () => {
    expect(questionLane("review")).toBe("question");
    expect(questionLane("brainstorm")).toBe("ideas");
    expect(questionLane("meeting")).toBe("agenda");
  });
  it("arrives on the board as new for everyone", () => {
    const board = boardOf([...PEOPLE, { id: "q1", value: ask }], "review", "u_asha");
    expect(newCards(new Set(["c1", "c2"]), board, "u_asha")).toEqual(["q1"]);
  });
});

describe("which cards answer a question", () => {
  const ask = (at: number, lane = "question"): Card => ({ t: "card", text: `Q at ${at}`, lane, at, fromApp: { app: "builder", at, ask: true } });
  it("a card right under it in its lane answers it, until the next question; cards above it or in other lanes do not", () => {
    const entries = [
      { id: "c1", value: card("Before", "question", 5) },
      { id: "q1", value: ask(10) },
      { id: "a1", value: card("Yes, sign-up first", "question", 11) },
      { id: "a2", value: card("No, the tour", "question", 12, ASHA) },
      { id: "x1", value: card("Elsewhere", "change", 13) },
      { id: "q2", value: ask(20) },
      { id: "a3", value: card("For the second", "question", 21) },
    ];
    expect([...answersOf(entries)]).toEqual([["a1", "q1"], ["a2", "q1"], ["a3", "q2"]]);
    expect(openQuestions(entries)).toBe(0);
  });
  it("a card stacked on it, or on one of its answers, answers it, whichever lane-order it was written in", () => {
    const entries: { id: string; value: Item }[] = [
      { id: "c0", value: card("Written before", "question", 5) },
      { id: "q1", value: ask(10) },
      { id: "a1", value: card("Answer", "question", 11) },
      { id: "c3", value: card("Stacked on the answer", "question", 3) },
      { id: "s:c0", value: { t: "stack", card: "c0", onto: "q1", by: ASHA, at: 30 } },
      { id: "s:c3", value: { t: "stack", card: "c3", onto: "a1", by: ASHA, at: 31 } },
    ];
    expect(new Map(answersOf(entries))).toEqual(new Map([["c0", "q1"], ["a1", "q1"], ["c3", "q1"]]));
  });
  it("app cards never answer, and a question with no answer is open", () => {
    const entries: { id: string; value: Item }[] = [
      { id: "q1", value: ask(10) },
      { id: "w1", value: { t: "card", text: "What changed in Tally", lane: "question", at: 11, fromApp: { app: "builder", at: 11 } } },
    ];
    expect(answersOf(entries).size).toBe(0);
    expect(openQuestions(entries)).toBe(1);
  });
});

describe("askSession: putting the question to the session", () => {
  it("adds one card no person wrote, in the Questions lane, and leaves people's cards exactly as they were", async () => {
    const s = await setup();
    const people = copy(s.room.entries());
    s.room.close();
    const id = await askSession({ project: "p1", question: Q }, FAR, s.away, () => 100);
    // Read and written without joining: presence off, closed after.
    expect(s.f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    const again = await s.f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    const [q, ...more] = again.entries().filter((e) => e.value.t === "card" && isQuestion(e.value as Card)) as { id: string; value: Card }[];
    expect(more).toEqual([]);
    expect(q?.value).toEqual({ t: "card", text: Q, lane: "question", at: 100, fromApp: { app: "builder", at: 100, ask: true } });
    expect(id).toBe(questionId("s1", q?.id ?? ""));
    // The id is opaque: not the card's entry id.
    expect(id).not.toContain(q?.id ?? "?");
    for (const leak of ["Asha", "Ben", "u_", "by"]) expect(JSON.stringify(q?.value)).not.toContain(leak);
    expect(copy(again.entries().filter((e) => e.id !== q?.id))).toEqual(people);
    again.close();
  });

  it("answers come home as notes tied to the question; the question, votes and names never leave", async () => {
    const s = await setup();
    const id = await askSession({ project: "p1", question: Q }, FAR, s.pane, () => 100);
    const qid = s.questions()[0]?.id ?? "";
    await s.room.update("a1", card("Sign-up first", "question", 110));
    await s.room.update("a2", card("Tour first, it explains why", "question", 120, ASHA));
    await s.room.update(`v:${qid}:u_ben`, { t: "vote", card: qid, by: BEN, at: 130 });
    await s.room.update("v:a1:u_asha", { t: "vote", card: "a1", by: ASHA, at: 131 });
    const notes = sessionNotes("s1", s.room.entries());
    expect(notes.map((n) => [n.text, n.answers])).toEqual([
      ["What is a tally?", undefined], ["Works well on a phone", undefined], ["Sign-up first", id], ["Tour first, it explains why", id],
    ]);
    expect(notes.some((n) => n.text === Q)).toBe(false);
    const sent = JSON.stringify(notes);
    for (const leak of ["Asha", "Ben", "u_", "vote", qid]) expect(sent).not.toContain(leak);
  });

  it("takes at most 3 open questions; once one is answered, another may come", async () => {
    const s = await setup();
    for (let i = 0; i < OPEN_QUESTIONS_MAX; i++) expect(await askSession({ project: "p1", question: `${Q} ${i}` }, FAR, s.pane, () => 100 + i)).toMatch(/^n/);
    expect(await askSession({ project: "p1", question: "One too many?" }, FAR, s.pane, () => 200)).toBeNull();
    expect(s.questions()).toHaveLength(3);
    await s.room.update("a1", card("An answer", "question", 300));
    expect(await askSession({ project: "p1", question: "Now?" }, FAR, s.pane, () => 400)).toMatch(/^n/);
    expect(s.questions()).toHaveLength(4);
  });

  it("refuses a view-only session, an ended one, another app's project, nothing listed here, and a late answer", async () => {
    const s = await setup();
    const viewOnly = { get: s.room.get.bind(s.room), entries: s.room.entries.bind(s.room), batch: vi.fn(), arrangement: () => ({}), status: "live", readOnly: true };
    expect(await askSession({ project: "p1", question: Q }, FAR, { ...s.pane, openRoom: () => viewOnly })).toBeNull();
    expect(viewOnly.batch).not.toHaveBeenCalled();
    expect(await askSession({ project: "p2", question: Q }, FAR, s.pane)).toBeNull();
    expect(await askSession({ project: "p1", question: Q }, FAR, { ...s.pane, listed: () => undefined })).toBeNull();
    expect(await askSession({ project: "p1", question: Q }, 50, s.pane, () => 100)).toBeNull();
    expect(s.questions()).toEqual([]);
    const live = liveSession(s.room);
    expect(await live.start({ title: "Review: Tally", kind: "review" })).toEqual({ ok: true });
    expect(await live.end()).toEqual({ ok: true });
    live.close();
    expect(await askSession({ project: "p1", question: Q }, FAR, s.pane)).toBeNull();
    expect(s.questions()).toEqual([]);
  });

  it("the person with the session open hears \"Builder asked: …\" and can take it back in one step, until someone takes it up", async () => {
    const s = await setup();
    const heard: Told[] = [];
    const off = onSessionTold((t) => heard.push(t));
    try {
      await askSession({ project: "p1", question: Q }, FAR, s.pane, () => 100);
      expect(heard.map((t) => [t.session, t.said, t.room === s.room])).toEqual([["s1", askedText(Q), true]]);
      expect(heard[0]?.said).toBe(`Builder asked: ${Q}`);
      expect(await heard[0]?.undo()).toBe(true);
      expect(s.questions()).toEqual([]);
      // Asked again, then someone answers right under it: Undo leaves it be.
      await askSession({ project: "p1", question: Q }, FAR, s.pane, () => 200);
      await s.room.update("a1", card("Sign-up first", "question", 210));
      expect(await heard[1]?.undo()).toBe(false);
      expect(s.questions()).toHaveLength(1);
    } finally {
      off();
    }
    // A session not open here is asked without anyone hearing.
    const t = await setup();
    const quiet: Told[] = [];
    const off2 = onSessionTold((x) => quiet.push(x));
    t.room.close();
    expect(await askSession({ project: "p1", question: Q }, FAR, t.away, () => 100)).toMatch(/^n/);
    off2();
    expect(quiet).toEqual([]);
  });

  it("a brainstorm has no Questions lane: the question starts in the first lane", async () => {
    const s = await setup({ listed: { s1: { ...LISTED.s1, kind: "brainstorm" } as SessionInfo } });
    await askSession({ project: "p1", question: Q }, FAR, s.pane, () => 100);
    expect(s.questions()[0]?.value.lane).toBe("ideas");
  });
});

describe("work.feedback.creative serves ask (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  function fakeLink() {
    const served = new Map<string, { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    return { served, link: { provide: (id: string, opts: { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } } };
  }
  const Serve = ({ on, pane }: { on: boolean; pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(on, pane); return null; };

  it("says it takes questions only while the lab is on, answers { ok, id }, and the answers come back with notes", async () => {
    const s = await setup();
    const shut = keepOpenRoom("s1", s.room);
    const l = fakeLink();
    mocks.link = l.link;
    await act(async () => { render(h(Serve, { on: false, pane: () => s.pane }), root); });
    expect(l.served.size).toBe(0);
    await act(async () => { render(h(Serve, { on: true, pane: () => s.pane }), root); });
    const served = l.served.get(WORK_FEEDBACK_LINKS.creative);
    expect(served?.features).toContain("ask");
    const call = (name: string, args: unknown) => served?.onCall?.(name, args, { appId: "dev.mini.builder" });
    const out = await call(WORK_FEEDBACK_ASK_CALL, { project: "p1", question: Q }) as { ok: boolean; id: string };
    expect(out).toEqual({ ok: true, id: expect.stringMatching(/^n[0-9a-f]{16}$/) });
    expect(s.questions()).toHaveLength(1);
    expect(await call(WORK_FEEDBACK_ASK_CALL, { project: "p9", question: Q })).toEqual({ ok: false });
    expect(await call(WORK_FEEDBACK_ASK_CALL, { project: "p1", question: "Two\nlines" })).toEqual({ ok: false });
    await s.room.update("a1", card("Sign-up first", "question", Date.now() + 1000));
    const back = await call(WORK_FEEDBACK_CALL, { project: "p1" }) as { notes: { text: string; answers?: string }[] };
    expect(back.notes.find((n) => n.text === "Sign-up first")?.answers).toBe(out.id);
    expect(back.notes.some((n) => n.text === Q)).toBe(false);
    await act(async () => { render(h(Serve, { on: false, pane: () => s.pane }), root); });
    expect(l.served.size).toBe(0);
    shut();
  });
});
