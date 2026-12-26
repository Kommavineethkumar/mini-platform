// Questions with answers to pick, for an agent: which wait, asking, answering and closing one for the person.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { entryValue, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { QUESTION_SUBJECT, askId, askValue, pickId, pickValue, questionBody } from "@mini/types/itemQuestion";
import type { Message } from "@mini/types";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const list = act("platform.team.questions.v1"), ask = act("platform.team.question.ask.v1"), pick = act("platform.team.question.answer.v1"), close = act("platform.team.question.close.v1"), reopen = act("platform.team.question.reopen.v1"), read = act("platform.team.discussion.read.v1"), recap = act("platform.team.recap.v1"), decide = act("platform.team.discussion.decide.v1");
const board = { app: "dev.mini.canvas", key: "b1", title: "Launch board" }, ids = { app: board.app, key: board.key };
const claude = { actor: { kind: "external", agentId: "a1", name: "Claude" } as WorkerCtx["actor"] };
const colour = { text: "Blue or green?", answers: ["Blue", "Green"], several: false };

/** The Launch board, on which Ben asked a question, with Asha in its discussion or not. */
function asked(q = colour, members = ["u_ben", "u_asha"], over: Record<string, unknown> = {}) {
  const e: DiscussionEntry = { ...board, id: "", seq: 0, conversation: "c_1", count: 1, last: { id: "u_ben", name: "Ben" }, lastAt: Date.now(), lastSeq: 1 } as unknown as DiscussionEntry;
  const p = fakePortal({ items: [[discussionEntryId(board.app, board.key), entryValue(e)]] });
  const c = p.channel(discussionTitle(board.app, board.key), members), m = p.say(c, "u_ben", questionBody(q), { subject: QUESTION_SUBJECT, at: Date.now() - 1000, ...over }) as unknown as Message;
  let seq = 0;
  const put = (id: string, value: unknown, by: string) => { p.rooms.picks ??= new Map(); p.rooms.picks.set(id, { value, seq: ++seq, by, at: Date.now() }); };
  put(askId(m.id), askValue(m), "u_ben");
  return { p, c, m, put, picks: (who: string, ...n: number[]) => put(pickId(m.id, who), pickValue(m, n), who) };
}
const answer = { ...board, seq: 1, text: "Blue or green?", pick: ["Green"] };

describe("platform.team.questions", () => {
  it("gives the ones that wait for the person, with what people picked, until they answered", async () => {
    const { p, picks } = asked();
    picks("u_ben", 0);
    const r = await list(p);
    expect(r).toMatchObject({ place: { name: "Launch" }, gaps: [], untrusted: { source: "your team" } });
    expect(r.questions).toEqual([{ ...board, link: expect.stringContaining("mini://open?"), seq: 1, from: "Ben", at: expect.any(String), text: "Blue or green?", answers: [{ text: "Blue", by: ["Ben"] }, { text: "Green", by: [] }], open: true, people: 1 }]);
    expect((await recap(p)).questions).toHaveLength(1);
    expect((await recap(p, { person: "Ben" }))).not.toHaveProperty("questions");
    picks("u_asha", 1);
    expect((await list(p)).questions).toEqual([]);
    expect(await recap(p)).not.toHaveProperty("questions");
    expect((await list(p, { show: "open" })).questions[0].answers[1]).toEqual({ text: "Green", by: ["You"] });
    expect((await list(p, { show: "asked" })).questions).toEqual([]);
    expect(p.sent).toEqual([]);
  });

  it("says that there is one in a discussion the person never opened, without its words", async () => {
    const r = await list(asked(colour, ["u_ben"]).p);
    expect(r.questions).toEqual([]);
    expect(r.gaps).toEqual([expect.stringContaining("One more question is in discussions Asha has not opened")]);
  });

  it("goes by the message, not by what an entry says", async () => {
    const forged = asked();
    // An entry by someone who did not send the message, one that points to a plain comment, a closed one and one from long ago.
    forged.put(askId(forged.m.id), askValue(forged.m), "u_vic");
    expect((await list(forged.p)).questions).toEqual([]);
    expect((await list(asked(colour, undefined, { subject: undefined }).p)).questions).toEqual([]);
    const shut = asked();
    shut.put(askId(shut.m.id), askValue(shut.m, { people: 0 }), "u_ben");
    expect((await list(shut.p, { show: "open" })).questions).toEqual([]);
    expect((await list(asked(colour, undefined, { at: Date.now() - 31 * 86_400_000 }).p)).questions).toEqual([]);
  });

  it("stands on its message when a discussion is read", async () => {
    const { p, picks, put, m } = asked();
    put(pickId(m.id, "u_ben"), pickValue(m, [0], "Codex"), "u_ben");
    picks("u_asha", 0);
    expect((await read(p, ids)).messages[0]).toMatchObject({ from: "Ben", question: { text: "Blue or green?", answers: [{ text: "Blue", by: ["Ben via Codex", "You"] }, { text: "Green", by: [] }], open: true, people: 2 } });
    // Without the room, the question is still one, and nothing is said of who picked what.
    p.rooms.picks = undefined as never;
    const q = fakePortal({ refuse: { "core/picks": { status: 503, code: "upstream_error", message: "No." } } });
    q.rooms.items = p.rooms.items; q.channels.push(...p.channels);
    expect((await read(q, ids)).messages[0].question).toEqual({ text: "Blue or green?", answers: [{ text: "Blue" }, { text: "Green" }] });
  });
});

describe("platform.team.question.answer", () => {
  it("picks for the person with the agent's name on it, changes it and takes it back", async () => {
    const { p, m } = asked(), mine = () => p.rooms.picks.get(pickId(m.id, "u_asha"))?.value;
    expect(await pick(p, answer, claude)).toMatchObject({ changed: true, question: { answers: [{ by: [] }, { by: ["You via Claude"] }], people: 1 } });
    expect(mine()).toEqual({ v: 1, conversation: "c_1", place: 1, picks: [1], via: "Claude" });
    expect(await pick(p, answer, claude)).toMatchObject({ changed: false, note: expect.stringContaining("already") });
    expect(await pick(p, { ...answer, pick: ["Blue"] }, claude)).toMatchObject({ changed: true, question: { answers: [{ by: ["You via Claude"] }, { by: [] }], people: 1 } });
    expect(await pick(p, { ...answer, pick: [] }, claude)).toMatchObject({ changed: true, question: { people: 0 } });
    expect(await pick(p, { ...answer, pick: [] }, claude)).toMatchObject({ changed: false });
  });

  it("takes several only where the question does", async () => {
    await expect(pick(asked().p, { ...answer, pick: ["Blue", "Green"] })).rejects.toMatchObject({ code: "invalid_input", message: "This question takes one answer." });
    expect(await pick(asked({ ...colour, several: true }).p, { ...answer, pick: ["Green", "Blue", "Green"] })).toMatchObject({ changed: true, question: { several: true, people: 1 } });
  });

  it("refuses what the person was not asked about, before anything is written", async () => {
    const { p, c } = asked();
    p.say(c, "u_ben", "Blue, please");
    for (const [input, why] of [
      [{ ...answer, pick: ["Red"] }, /not one of its answers. They are: Blue, Green/], [{ ...answer, pick: "Green" }, /list of words/], [{ ...answer, text: "Ship it?" }, /says “Blue or green\?”/],
      [{ ...answer, seq: 2 }, /not a question with answers/], [{ ...answer, seq: 9 }, /not a question/], [{ ...answer, title: "Other" }, /is called “Launch board”/], [{ ...answer, seq: 0 }, /seq must be/],
    ] as const) await expect(pick(p, input), String(why)).rejects.toThrow(why);
    await expect(pick(asked(colour, ["u_ben"]).p, answer)).rejects.toThrow(/has not opened this discussion/);
    expect(p.sent).toEqual([]);
  });

  it("does not count after the closing, and says so", async () => {
    const { p, put, m } = asked();
    put(askId(m.id), askValue(m, { people: 0 }), "u_ben");
    await expect(pick(p, answer)).rejects.toMatchObject({ code: "conflict" });
    // Closed between the look and the pick.
    const late = asked(), ctx = late.p.ctx(), cap = ctx.cap;
    ctx.cap = (async (a: string, o: string, args: { method?: string; path?: string }) => {
      if (args.method === "POST" && args.path?.endsWith("picks/ops")) late.put(askId(late.m.id), askValue(late.m, { people: 0 }), "u_ben");
      return cap(a, o, args as never);
    }) as typeof cap;
    expect(await (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.question.answer.v1"](answer, ctx)).toMatchObject({ changed: false, note: expect.stringContaining("closed meanwhile") });
  });

  it("takes no more answers after the time the question had", async () => {
    const { p, put, m } = asked(), soon = Date.now() + 60_000;
    put(askId(m.id), askValue(m, undefined, soon), "u_ben");
    expect((await list(p)).questions[0]).toMatchObject({ open: true, closes: new Date(soon).toISOString() });
    put(askId(m.id), askValue(m, undefined, Date.now() - 1), "u_ben");
    expect((await list(p)).questions).toEqual([]);
    await expect(pick(p, answer)).rejects.toMatchObject({ code: "conflict" });
  });

  it("tells someone who may only look", async () => {
    const { p } = asked(), q = fakePortal({ refuse: { "POST orgs/o1/collab/project/p1/core/picks": { status: 403, code: "forbidden", message: "No." } } });
    Object.assign(q.rooms, p.rooms); q.channels.push(...p.channels);
    await expect(pick(q, answer)).rejects.toThrow("Asha may look here but not change it.");
  });
});

describe("platform.team.question.ask and close", () => {
  it("asks on an item the team does not have yet, finds it among those the person asked, and closes it", async () => {
    const closes = new Date(Date.now() + 86_400_000).toISOString(), timed = fakePortal({}), at = await ask(timed, { ...board, text: "Which day?", answers: ["Mon", "Tue"], closes }, claude);
    expect([at, [...timed.rooms.picks.values()][0].value]).toEqual([{ asked: true, seq: 1 }, expect.objectContaining({ until: Date.parse(closes) })]);
    const p = fakePortal({}), made = await ask(p, { ...board, text: "Which day?", answers: ["Mon", "Tue"], several: true, view: "board" }, claude);
    expect(made).toEqual({ asked: true, seq: 1 });
    expect(p.channels[0].messages[0]).toMatchObject({ subject: "question", body: "Which day?\n1. Mon\n2. Tue\nPick one or several." });
    const [q] = (await list(p, { show: "asked" })).questions;
    expect(q).toMatchObject({ ...board, seq: 1, from: "You", text: "Which day?", several: true, open: true, people: 0 });
    expect((await list(p)).questions).toEqual([]);
    const m = p.channels[0].messages[0] as unknown as Message, picks = (who: string, n: number[]) => p.rooms.picks.set(pickId(m.id, who), { value: pickValue(m, n), seq: 101 + n.length, by: who, at: Date.now() });
    picks("u_ben", [1]);
    // Taken back: it goes when the question is closed.
    picks("u_vic", []);
    const shut = { ...board, seq: 1, text: "Which day?" };
    expect(await close(p, shut)).toMatchObject({ changed: true, question: { open: false, people: 1, answers: [{ by: [] }, { by: [expect.any(String)] }] } });
    expect([...p.rooms.picks.keys()].sort()).toEqual([askId(m.id), pickId(m.id, "u_ben")]);
    expect(await close(p, shut)).toMatchObject({ changed: false, note: "It is closed already." });
    expect((await list(p, { show: "asked" })).questions).toEqual([]);
  });

  it("gives the person's own question another end, and opens a closed one again without what came too late", async () => {
    const p = fakePortal({}), on = { ...board, seq: 1, text: "Which day?" };
    await ask(p, { ...board, text: "Which day?", answers: ["Mon", "Tue"] }, claude);
    const m = p.channels[0].messages[0] as unknown as Message, late = (who: string, n: number) => p.rooms.picks.set(pickId(m.id, who), { value: pickValue(m, [n]), seq: 900, by: who, at: Date.now() });
    p.rooms.picks.set(pickId(m.id, "u_ben"), { value: pickValue(m, [1]), seq: 101, by: "u_ben", at: Date.now() });
    const closes = new Date(Date.now() + 86_400_000).toISOString();
    expect(await reopen(p, { ...on, closes })).toMatchObject({ changed: true, question: { open: true, closes, people: 1 } });
    expect(await reopen(p, { ...on, closes })).toMatchObject({ changed: false, note: "It closes at that time already." });
    await close(p, on);
    late("u_vic", 0);
    const open = await reopen(p, on) as { question: Record<string, unknown> };
    expect(open).toMatchObject({ changed: true, question: { open: true, people: 1, answers: [{ by: [] }, { by: [expect.any(String)] }] } });
    expect(open.question).not.toHaveProperty("closes");
    expect(p.rooms.picks.has(pickId(m.id, "u_vic"))).toBe(false);
    for (const bad of ["Friday", new Date(Date.now() - 1).toISOString(), new Date(m.at + 31 * 86_400_000).toISOString()]) await expect(reopen(p, { ...on, closes: bad }), bad).rejects.toMatchObject({ code: "invalid_input" });
    await decide(p, { ...board, seq: 1, text: m.body });
    await expect(reopen(p, { ...on, closes })).rejects.toMatchObject({ code: "conflict" });
    // Somebody else's, and one that is older than a question lives.
    await expect(reopen(asked().p, { ...on, text: "Blue or green?" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("closes only what the person asked", async () => {
    const { p } = asked();
    await expect(close(p, { ...board, seq: 1, text: "Blue or green?" })).rejects.toMatchObject({ code: "forbidden" });
    expect(p.sent).toEqual([]);
  });

  it("sends nothing but the words the person saw", async () => {
    const p = fakePortal({}), good = { ...board, text: "Which day?", answers: ["Mon", "Tue"] };
    for (const bad of [{ answers: ["Mon"] }, { answers: ["1", "2", "3", "4", "5", "6"] }, { answers: ["Mon", "mon"] }, { answers: ["Mon", ""] }, { answers: ["Mon", "Tu\u202ee"] }, { answers: ["Mon", "x".repeat(61)] }, { answers: "Mon" }, { text: "" }, { text: "Which\nday?" }, { text: "x".repeat(201) }, { text: "@{user:u_ben}?" }, { closes: "Friday" }, { closes: new Date(Date.now() - 1).toISOString() }, { closes: new Date(Date.now() + 31 * 86_400_000).toISOString() }, { closes: 7 }])
      await expect(ask(p, { ...good, ...bad }), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    expect(p.sent).toEqual([]);
  });
});
