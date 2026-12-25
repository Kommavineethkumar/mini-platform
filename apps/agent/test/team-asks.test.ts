// What a person's agent asked them, put to their team: what the room may hold, whose words count, and who can do what.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Ask, ASK_CHARS, ASKS_ROOM, asksOf, checkAsk, CLOSED_MS, type End, ENDED_MS, endWords, isAskKey, OPEN_EACH, OPEN_MS, type Reply, replyWords, staleAsks, waitFor } from "../src/core/team/asks";
import { answerAsk, askTeam, closeAsk, endAsk, type ListRoom, removeAsk, sweepAsks } from "../src/core/team/jobs";
import type { Row } from "../src/core/team/shared";
import { type Person, teamRooms } from "./teamRooms";

const AMY = { id: "usr_amy", name: "Amy" }, BEN = { id: "usr_ben", name: "Ben" }, CY = { id: "usr_cy", name: "Cy" };
const q = `q${"a".repeat(24)}`, r = (c: string) => `r${c.repeat(24)}`;
const ask = (o: Partial<Ask> = {}): Ask => ({ v: 1, id: q, by: AMY, at: 1000, text: "Which day?", choices: ["Tuesday", "Wednesday"], ...o });
const reply = (o: Partial<Reply> = {}): Reply => ({ v: 1, id: r("b"), ask: q, by: BEN, at: 2000, picks: [1], ...o });
const row = (value: Ask | Reply | End, by = value.by.id, at = 0): Row => ({ id: value.id, value, by, at });
const signal = new AbortController().signal;

describe("what the team waits for from one person", () => {
  it("is the open questions of others that they haven't answered", () => {
    const q = (id: string, by: string, o: object = {}) => ({ id, by: { id: by, name: by }, replies: [], ...o }) as never;
    const all = [q("qa", "amy"), q("qb", "ben"), q("qc", "amy", { closed: 1 }), q("qd", "amy", { replies: [{ by: { id: "ben" } }] }), q("qe", "amy", { replies: [{ by: { id: "cy" } }] })];
    expect(waitFor(all, "ben").map((a) => a.id)).toEqual(["qa", "qe"]);
  });
});

describe("a question to the team", () => {
  it("is words, choices and who asked, and nothing else", () => {
    expect(checkAsk(q, ask())).toBeNull();
    expect(checkAsk(q, ask({ many: true, closed: 5 }))).toBeNull();
    for (const bad of [{ ...ask(), chat: "c1" }, ask({ text: "" }), ask({ text: "x".repeat(ASK_CHARS + 1) }), ask({ text: "a\u202eb" }), ask({ choices: [] }), ask({ choices: ["Two\nlines"] }), ask({ choices: Array(13).fill("a") as string[] }), ask({ by: { id: "usr_amy", name: "" } }), ask({ at: 0 }), { ...ask(), many: false }, null])
      expect(checkAsk(q, bad), JSON.stringify(bad)?.slice(0, 80)).not.toBeNull();
    const { choices: _, ...plain } = ask();
    expect(checkAsk(q, plain)).toBeNull();
    expect(checkAsk(q, { ...plain, many: true })).not.toBeNull();
    expect(checkAsk("q../../x", ask({ id: "q../../x" }))).not.toBeNull();
    expect(isAskKey(q)).toBe(true);
    expect(isAskKey("c".repeat(24))).toBe(false);
  });

  it("takes an answer that picks, says something, or both", () => {
    expect(checkAsk(r("b"), reply())).toBeNull();
    const { picks: _, ...none } = reply();
    expect(checkAsk(r("b"), { ...none, text: "Neither" })).toBeNull();
    for (const bad of [none, reply({ picks: [] }), reply({ picks: [1, 1] }), reply({ picks: [12] }), reply({ picks: [0.5] }), reply({ text: "" }), reply({ ask: "c1" }), { ...reply(), decision: "answer" }])
      expect(checkAsk(r("b"), bad), JSON.stringify(bad)).not.toBeNull();
  });

  it("shows no words under a name that isn't their writer's, and only the newest answer of each", () => {
    const now = 5000, from = (...rows: Row[]) => asksOf(rows, now)[0]?.replies.map((x) => x.id);
    expect(asksOf([row(ask(), "usr_mal")], now)).toEqual([]);
    expect(from(row(ask()), row(reply()))).toEqual([r("b")]);
    expect(from(row(ask()), row(reply(), "usr_mal"))).toEqual([]);
    expect(from(row(ask()), row(reply({ by: AMY })))).toEqual([]);
    expect(from(row(ask()), row(reply({ picks: [2] })))).toEqual([]);
    expect(from(row(ask()), row(reply({ picks: [0, 1] })))).toEqual([]);
    expect(from(row(ask({ many: true })), row(reply({ picks: [0, 1] })))).toEqual([r("b")]);
    expect(from(row(reply({ id: r("c"), at: 3000 })), row(ask()), row(reply()), row(reply({ id: r("d"), by: CY, at: 2500 })))).toEqual([r("d"), r("c")]);
  });

  it("goes away a day after it is closed, or after a week, with what was said to it", () => {
    const rows = [row(ask()), row(reply())], gone = [q, r("b")];
    expect(asksOf(rows, 1000 + OPEN_MS - 1)).toHaveLength(1);
    expect(asksOf(rows, 1000 + OPEN_MS)).toEqual([]);
    expect(staleAsks(rows, AMY.id, 1000 + OPEN_MS)).toEqual(gone);
    expect(staleAsks(rows, BEN.id, 1000 + OPEN_MS)).toEqual([]);
    const closed = [row(ask({ closed: 4000 })), row(reply())];
    expect(asksOf(closed, 4000 + CLOSED_MS - 1)).toHaveLength(1);
    expect(asksOf(closed, 4000 + CLOSED_MS)).toEqual([]);
    expect(staleAsks(closed, AMY.id, 4000 + CLOSED_MS)).toEqual(gone);
    expect(staleAsks([row(reply())], BEN.id, 5000)).toEqual([r("b")]);
    expect(staleAsks([row(reply())], AMY.id, 5000)).toEqual([]);
  });

  it("reads as a sentence", () => {
    expect(replyWords(ask(), { picks: [1] })).toBe("Wednesday");
    expect(replyWords(ask(), { picks: [0, 1], text: "Mornings only" })).toBe("Tuesday, Wednesday. Mornings only");
    expect(replyWords(ask(), { text: "Neither" })).toBe("Neither");
  });
});

describe("asking and answering", () => {
  let team: ReturnType<typeof teamRooms>, amy: ListRoom, ben: ListRoom;
  const open = async (who: Person) => await who.collab.room(ASKS_ROOM, { validate: checkAsk }) as unknown as ListRoom;
  const seen = (room: ListRoom) => asksOf(room.entries() as Row[]);
  const calm = () => new Promise((resolve) => setTimeout(resolve, 40));
  beforeEach(async () => { team = teamRooms(); amy = await open(team.person(AMY.id, AMY.name)); ben = await open(team.person(BEN.id, BEN.name)); });
  afterEach(() => { amy.close(); ben.close(); });

  it("reaches the team, is answered once by each, and the answer can be changed until it is closed", async () => {
    const asked = await askTeam(amy, AMY, { text: "Which day? ", choices: ["Tuesday", "Wednes\nday"], many: false });
    expect(asked).toMatchObject({ text: "Which day?", choices: ["Tuesday", "Wednes day"] });
    expect(asked.many).toBeUndefined();
    await calm();
    await answerAsk(ben, BEN, asked.id, { picks: [0] }, signal);
    await answerAsk(ben, BEN, asked.id, { picks: [1], text: "Mornings" }, signal);
    await calm();
    expect(seen(amy)[0]?.replies).toMatchObject([{ by: BEN, picks: [1], text: "Mornings" }]);
    expect(team.held(ASKS_ROOM)).toHaveLength(2);
    await expect(answerAsk(amy, AMY, asked.id, { text: "Me" }, signal)).rejects.toThrow("your own question");
    await expect(answerAsk(ben, BEN, asked.id, {}, signal)).rejects.toThrow("Pick a choice");
    await expect(closeAsk(ben, BEN, asked.id, signal)).rejects.toThrow("Only the person who asked");
    await closeAsk(amy, AMY, asked.id, signal);
    await calm();
    await expect(answerAsk(ben, BEN, asked.id, { picks: [0] }, signal)).rejects.toThrow("Amy has closed this question.");
    expect(seen(ben)).toMatchObject([{ closed: expect.any(Number), replies: [{ picks: [1] }] }]);
  });

  it("says how it ended only for the one who asked, once it is closed, and in one entry", async () => {
    const asked = await askTeam(amy, AMY, { text: "Which day?" });
    await calm();
    await answerAsk(ben, BEN, asked.id, { text: "Tuesday" }, signal);
    await calm();
    const id = seen(amy)[0]?.replies[0]?.id ?? "";
    await expect(endAsk(amy, AMY, asked.id, { used: [id] }, signal)).rejects.toThrow("Close this question first.");
    await closeAsk(amy, AMY, asked.id, signal);
    await calm();
    await expect(endAsk(ben, BEN, asked.id, { used: [id] }, signal)).rejects.toThrow("Only the person who asked");
    await expect(endAsk(amy, AMY, asked.id, {}, signal)).rejects.toThrow("Pick what you went with");
    await expect(endAsk(amy, AMY, asked.id, { used: [r("z")] }, signal)).rejects.toThrow("no longer there");
    await expect(endAsk(amy, AMY, asked.id, { used: [], text: "password: hunter2secret" }, signal)).rejects.toThrow("password or key");
    expect(await endAsk(amy, AMY, asked.id, { used: [id] }, signal)).toBe(true);
    await calm();
    expect(await endAsk(amy, AMY, asked.id, { used: [], text: "It moved" }, signal)).toBe(false);
    await calm();
    expect(seen(ben)).toMatchObject([{ end: { used: [], text: "It moved" } }]);
    expect(team.held(ASKS_ROOM)).toHaveLength(3);
    await removeAsk(amy, AMY, "member", asked.id, signal);
    await calm();
    expect(team.held(ASKS_ROOM)).toEqual([]);
  });

  it("keeps passwords and floods out, and leaves nothing behind when it is removed", async () => {
    await expect(askTeam(amy, AMY, { text: "Is the password: hunter2secret still right?" })).rejects.toThrow("password or key");
    await expect(askTeam(amy, AMY, { text: "Which?", choices: ["sk-abcdefghijklmnopqrstuvwxyz123456"] })).rejects.toThrow("password or key");
    await expect(askTeam(amy, AMY, { text: "  " })).rejects.toThrow("Write the question first.");
    expect(team.held(ASKS_ROOM)).toEqual([]);
    for (let i = 0; i < OPEN_EACH; i++) await askTeam(amy, AMY, { text: `Question ${i}` });
    await expect(askTeam(amy, AMY, { text: "One more" })).rejects.toThrow("Close one to ask another");
    await calm();
    const first = seen(ben).at(-1);
    if (!first) throw new Error("no question");
    await expect(answerAsk(ben, BEN, first.id, { text: "password: hunter2secret" }, signal)).rejects.toThrow("password or key");
    await answerAsk(ben, BEN, first.id, { text: "Yes" }, signal);
    await calm();
    await expect(removeAsk(ben, BEN, "member", first.id, signal)).rejects.toThrow("Only the person who asked");
    await removeAsk(amy, AMY, "member", first.id, signal);
    await calm();
    expect(team.held(ASKS_ROOM)).toHaveLength(OPEN_EACH - 1);
  });

  it("is cleared by the one who asked when it is too old", async () => {
    await askTeam(amy, AMY, { text: "Which day?" }, Date.now() - OPEN_MS - 1);
    await sweepAsks(ben, BEN);
    expect(team.held(ASKS_ROOM)).toHaveLength(1);
    await sweepAsks(amy, AMY);
    await calm();
    expect(team.held(ASKS_ROOM)).toEqual([]);
  });
});

describe("how a question ended", () => {
  const e = `e${"a".repeat(24)}`, end = (o: Partial<End> = {}): End => ({ v: 1, id: e, ask: q, by: AMY, at: 4000, used: [r("b")], ...o }), shut = ask({ closed: 3000 });

  it("is which answers its asker went with, some words, or both", () => {
    const { used: _, ...none } = end();
    for (const good of [end(), end({ used: [] }), end({ text: "Thanks" }), { ...none, text: "We wait" }]) expect(checkAsk(e, good)).toBeNull();
    for (const bad of [none, end({ used: ["x"] }), end({ used: [r("b"), r("b")] }), end({ used: [q] }), end({ text: "" }), end({ text: "x".repeat(501) }), end({ ask: "c1" }), { ...end(), chat: "c1" }]) expect(checkAsk(e, bad), JSON.stringify(bad).slice(0, 80)).not.toBeNull();
  });

  it("counts only from the one who asked, once it is closed, and the newest", () => {
    const of = (...rows: Row[]) => asksOf(rows, 5000)[0]?.end?.id;
    expect(of(row(shut), row(reply()), row(end()))).toBe(e);
    expect(of(row(shut), row(reply()), row(end(), "usr_mal"))).toBeUndefined();
    expect(of(row(shut), row(reply()), row(end({ by: BEN })))).toBeUndefined();
    expect(of(row(ask()), row(reply()), row(end()))).toBeUndefined();
    const newer = end({ id: `e${"b".repeat(24)}`, at: 4500 });
    expect(of(row(shut), row(newer), row(end()), row({ ...end({ id: `e${"c".repeat(24)}`, by: BEN, at: 4900 }) }))).toBe(newer.id);
  });

  it("reads as each person sees it", () => {
    const all = (o: Partial<End>, me: string) => endWords(asksOf([row(shut), row(reply()), row(reply({ id: r("c"), by: CY })), row(end(o))], 5000)[0]!, me);
    expect([all({}, "usr_ben"), all({}, "usr_cy"), all({}, "usr_amy")]).toEqual(["Amy went with your answer.", "Amy went with the answer from Ben.", "You went with the answer from Ben."]);
    expect(all({ used: [r("b"), r("c")] }, "usr_cy")).toBe("Amy went with the answers from Ben and you.");
    expect([all({ used: [] }, "usr_ben"), all({ used: undefined, text: "Later" }, "usr_ben"), all({ used: [r("z")] }, "usr_ben")]).toEqual(["Amy went another way.", "", ""]);
  });

  it("keeps the question a week from then, and goes with it", () => {
    const rows = [row(shut), row(reply()), row(end())], gone = [q, r("b"), e];
    expect(asksOf(rows, 4000 + ENDED_MS - 1)).toHaveLength(1);
    expect(asksOf(rows, 4000 + ENDED_MS)).toEqual([]);
    expect(staleAsks(rows, "usr_amy", 4000 + ENDED_MS - 1)).toEqual([]);
    expect(staleAsks(rows, "usr_amy", 4000 + ENDED_MS)).toEqual(gone);
    expect(staleAsks(rows, "usr_ben", 4000 + ENDED_MS)).toEqual([]);
    // Someone else can't keep it there, and one that says it ends far ahead doesn't either.
    expect(asksOf([row(shut), row(reply()), row(end(), "usr_mal")], 3000 + CLOSED_MS)).toEqual([]);
    expect(staleAsks([row(end())], "usr_amy", 5000)).toEqual([e]);
  });
});
