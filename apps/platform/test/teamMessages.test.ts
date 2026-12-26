// The person's own Messages for an agent: the list, one conversation, and writing for them.
import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { discussionTitle } from "@mini/types/itemDiscussion";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const messages = act("platform.team.messages.v1"), send = act("platform.team.message.send.v1"), correct = act("platform.team.message.correct.v1"), takeBack = act("platform.team.message.takeback.v1");
const dm = (p: FakePortal, who: string, read = 0) => Object.assign(p.channel("", ["u_asha", who]), { kind: "dm" as const, read });

function talks() {
  const p = fakePortal({});
  const general = p.channel("General", ["u_asha", "u_ben", "u_vic"]);
  p.say(general, "u_vic", "Lunch at one");
  Object.assign(general, { read: 1 });
  const ben = dm(p, "u_ben", 1);
  p.say(ben, "u_asha", "Is the **page** ready?");
  p.say(ben, "u_ben", "Almost, @{user:u_asha}.\nTomorrow");
  dm(p, "u_vic");
  p.say(p.channel(discussionTitle("dev.mini.canvas", "b1"), ["u_asha", "u_ben"]), "u_ben", "On the board");
  p.say(p.channel("canvas:board", ["u_asha", "u_ben"]), "u_ben", "In the room");
  p.say(p.channel("Not hers", ["u_ben"]), "u_ben", "Secret");
  return { p, general, ben };
}

it("lists the person's conversations, unread first, without the talk about items", async () => {
  const { p, general, ben } = talks();
  const r = await messages(p);
  expect(r.conversations).toEqual([
    { conversation: ben.id, kind: "direct", title: "Ben", unread: 1, lastAt: expect.any(String), last: { from: "Ben", text: "Almost, @Asha. Tomorrow" } },
    { conversation: general.id, kind: "channel", title: "General", where: "Launch", unread: 0, lastAt: expect.any(String), last: { from: "Vic", text: "Lunch at one" } },
  ]);
  expect(r.untrusted.source).toBe("your team");
  expect((await messages(p, { limit: 1 })).more).toBe(1);
  expect(p.sent).toEqual([]);
});

it("reads one conversation by a teammate's name or its id, says what is unread and marks nothing", async () => {
  const { p, general, ben } = talks();
  const r = await messages(p, { with: "ben@acme.test" });
  expect(r).toMatchObject({ conversation: ben.id, kind: "direct", title: "Ben", unread: 1 });
  expect(r.messages.map((m: Out) => [m.from, m.text, m.unread ?? false])).toEqual([[expect.any(String), "Is the **page** ready?", false], ["Ben", "Almost, @Asha.\nTomorrow", true]]);
  expect((await messages(p, { conversation: general.id })).messages).toHaveLength(1);
  expect(p.sent).toEqual([]);
  await expect(messages(p, { with: "Sam" })).rejects.toThrow(/2 people here are called Sam/);
  await expect(messages(p, { with: "sam@acme.test" })).rejects.toThrow(/Asha and Sam have not written to each other yet/);
  await expect(messages(p, { with: "Ben", conversation: general.id })).rejects.toThrow(/not both/);
  await expect(messages(p, { before: 3 })).rejects.toThrow(/before/);
  await expect(messages(p, { conversation: "../me" })).rejects.toThrow(/the id that/);
  // The talk about an item is read by its item, and what the person is not in is refused by the Portal.
  await expect(messages(p, { conversation: p.channels[3].id })).rejects.toThrow(/discussion of an item/);
  await expect(messages(p, { conversation: p.channels[5].id })).rejects.toThrow();
});

it("says which message another one answers, and what people put on them", async () => {
  const { p, general } = talks();
  const second = p.say(general, "u_ben", "Tacos?"), lunch = general.messages[0];
  p.say(general, "u_asha", "Yes", { replyTo: second.id });
  Object.assign(general, { marks: [{ message: lunch.id, seq: 1, marks: [{ emoji: "👍", by: ["u_ben", "u_asha"] }, { emoji: "✅", by: [] }] }, { message: 7 }, null] });
  const r = await messages(p, { conversation: general.id });
  expect(r.messages.map((m: Out) => [m.text, m.answers, m.marks])).toEqual([["Lunch at one", undefined, [{ mark: "👍", by: ["Ben", "You"] }]], ["Tacos?", undefined, undefined], ["Yes", { seq: 2, from: "Ben", text: "Tacos?" }, undefined]]);
  // What it answers is on an earlier page: it is an answer all the same.
  expect((await messages(p, { conversation: general.id, limit: 1 })).messages[0].answers).toEqual({});
  const old = fakePortal({ oldPortal: true }), c = old.channel("General", ["u_asha", "u_ben"]);
  old.say(c, "u_ben", "Hi");
  old.say(c, "u_ben", "Anyone?");
  expect((await messages(old, { conversation: c.id })).messages).toHaveLength(2);
});

it("answers one message, when it still says what the person was shown", async () => {
  const { p, general } = talks(), one = { to: "General", conversation: general.id, text: "I can come", replyTo: 1, answering: "Lunch at  one" };
  expect(await send(p, one)).toMatchObject({ sent: true, seq: 2 });
  expect(general.messages[1]).toMatchObject({ body: "I can come", replyTo: general.messages[0].id });
  const n = p.sent.length;
  for (const [over, words] of [[{ answering: "Lunch at two" }, /not what the message says now/], [{ answering: undefined }, /together/], [{ replyTo: undefined }, /together/], [{ conversation: undefined, to: "Ben" }, /together/], [{ replyTo: 9 }, /no message 9/]] as const)
    await expect(send(p, { ...one, ...over })).rejects.toThrow(words);
  Object.assign(general.messages[0], { removed: 2, body: "This message was taken back." });
  await expect(send(p, one)).rejects.toThrow(/taken back/);
  expect(p.sent.length).toBe(n);
});

it("writes to a teammate in the conversation the two have, or starts it", async () => {
  const { p, ben } = talks();
  expect(await send(p, { to: "Ben", text: "Thanks, tomorrow is fine." })).toEqual({ sent: true, to: "Ben", conversation: ben.id, seq: 3 });
  expect(ben.messages.at(-1)).toMatchObject({ body: "Thanks, tomorrow is fine." });
  expect(await send(p, { to: "sam@acme.test", text: "Hello" })).toMatchObject({ sent: true, seq: 1 });
  expect(p.channels.at(-1)).toMatchObject({ kind: "dm", members: ["u_asha", "u_sam"] });
  const n = p.sent.length;
  await expect(send(p, { to: "Asha", text: "Note to self" })).rejects.toThrow(/who you work for/);
  await expect(send(p, { to: "Zoe", text: "Hi" })).rejects.toThrow(/Nobody here is called Zoe/);
  await expect(send(p, { to: "Ben", text: "  " })).rejects.toThrow(/message/i);
  await expect(send(p, { to: "Ben", text: "@Ben hi", mention: ["Ben"] })).rejects.toThrow(/mention is for a channel/);
  expect(p.sent).toHaveLength(n);
});

it("writes in a channel only under its own title, and never where somebody outside reads", async () => {
  const { p, general } = talks();
  await expect(send(p, { conversation: general.id, to: "Ben", text: "Hi" })).rejects.toThrow(/called “General”/);
  expect(await send(p, { conversation: general.id, to: "General", text: "@Ben can you book it?", mention: ["Ben"] })).toMatchObject({ sent: true, to: "General", seq: 2 });
  expect(general.messages.at(-1)).toMatchObject({ body: "@{user:u_ben} can you book it?" });
  await expect(send(p, { conversation: general.id, to: "General", text: "Hello all", mention: ["Ben"] })).rejects.toThrow(/does not say @Ben/);
  Object.assign(general, { outside: ["u_vic"] });
  await expect(send(p, { conversation: general.id, to: "General", text: "Hi" })).rejects.toThrow(/outside the organisation/);
  await expect(send(p, { conversation: p.channels[3].id, to: "x", text: "Hi" })).rejects.toThrow(/discussion.reply/);
  const mail = Object.assign(p.channel("Offer", ["u_asha", "u_ben"]), { kind: "mail" as const });
  await expect(send(p, { conversation: mail.id, to: "Offer", text: "Hi" })).rejects.toThrow(/Mail is answered in Mini/);
  expect(p.sent).toHaveLength(1);
});

it("says which one is meant when two conversations have the same title", async () => {
  const { p, general } = talks();
  const other = Object.assign(p.channel("General", ["u_asha", "u_ben"]), { scope: { kind: "org", id: "o1" } });
  await expect(send(p, { conversation: other.id, to: "General", text: "Hi" })).rejects.toThrow(/called “General · everyone in the organisation”/);
  await expect(send(p, { conversation: general.id, to: "General", text: "Hi" })).rejects.toThrow(/called “General · Launch”/);
  await expect(send(p, { conversation: other.id, to: "General · Launch", text: "Hi" })).rejects.toThrow(/everyone in the organisation/);
  expect(p.sent).toEqual([]);
  expect(await send(p, { conversation: general.id, to: "general · launch", text: "Hi" })).toMatchObject({ sent: true, seq: 2 });
});

it("says what is pinned, and which message was corrected or taken back", async () => {
  const { p, ben } = talks();
  p.say(ben, "u_ben", "At ten", { edited: 5 });
  p.say(ben, "u_ben", "This message was taken back.", { removed: 6 });
  Object.assign(ben, { pins: [{ message: "m1", seq: 1, from: "user:u_asha", at: 1, text: "Ask @{user:u_ben} for", by: "u_ben", pinnedAt: 2, cut: true }, { seq: "x" }] });
  const r = await messages(p, { with: "Ben" });
  expect(r.pinned).toEqual([{ seq: 1, from: expect.any(String), text: "Ask @Ben for…", by: "Ben" }]);
  expect(r.messages.map((m: Out) => [m.corrected ?? false, m.takenBack ?? false])).toEqual([[false, false], [false, false], [true, false], [false, true]]);
  expect(await messages(p, { with: "Ben", before: 3 })).not.toHaveProperty("pinned");
  // A Portal from before pins is read all the same.
  const old = fakePortal({ oldPortal: true });
  old.say(dm(old, "u_ben"), "u_ben", "Hi");
  expect(await messages(old, { with: "Ben" })).toMatchObject({ messages: [{ text: "Hi" }] });
});

it("corrects what an agent wrote for the person, and nothing they wrote themselves", async () => {
  const { p, general, ben } = talks();
  const sent = p.say(ben, "u_asha", "See you Tursday", { via: "Claude" });
  const it = { to: "Ben", conversation: ben.id, seq: 3, was: "See you Tursday" };
  await expect(correct(p, { ...it, to: "Vic", text: "x" })).rejects.toThrow(/called “Ben”/);
  await expect(correct(p, { ...it, was: "See you Friday", text: "x" })).rejects.toThrow(/not what the message says now/);
  await expect(correct(p, { ...it, seq: 9, text: "x" })).rejects.toThrow(/no message 9/);
  await expect(correct(p, { ...it, seq: 2, was: "Almost, @Asha.\nTomorrow", text: "x" })).rejects.toThrow(/Asha did not write that one/);
  await expect(correct(p, { ...it, seq: 1, was: "Is the **page** ready?", text: "x" })).rejects.toThrow(/wrote that message themselves/);
  await expect(correct(p, { ...it, conversation: p.channels[3].id, text: "x" })).rejects.toThrow(/discussion of an item/);
  const asked = p.say(ben, "u_asha", "Which day?", { via: "Claude", subject: "question" });
  await expect(correct(p, { ...it, seq: asked.seq, was: "Which day?", text: "x" })).rejects.toThrow(/That is a question/);
  ben.messages.pop();
  expect(p.sent).toEqual([]);
  expect(await correct(p, { ...it, text: "See you Thursday" })).toEqual({ changed: true, seq: 3 });
  expect(sent).toMatchObject({ body: "See you Thursday" });
  expect(await correct(p, { ...it, was: "See you Thursday", text: "See you Thursday" })).toEqual({ changed: false, seq: 3 });
  // Whoever it named stays named, and somebody new has to be listed.
  p.say(general, "u_asha", "@{user:u_ben} at noon", { via: "Claude", mentions: ["user:u_ben"] });
  await correct(p, { to: "General", conversation: general.id, seq: 2, was: "@Ben at noon", text: "@Ben and @Vic at one", mention: ["Vic"] });
  expect(general.messages[1]).toMatchObject({ body: "@{user:u_ben} and @{user:u_vic} at one" });
});

it("takes a message of the person's back, once, and says so when the Portal cannot", async () => {
  const { p, ben } = talks();
  const it = { to: "Ben", conversation: ben.id, seq: 1, was: "Is the **page** ready?" };
  await expect(takeBack(p, { ...it, was: "Something else" })).rejects.toThrow(/not what the message says now/);
  await expect(takeBack(p, { ...it, seq: 2, was: "Almost, @Asha. Tomorrow" })).rejects.toThrow(/did not write/);
  expect(await takeBack(p, it)).toEqual({ changed: true, seq: 1 });
  expect(p.sent.map((x) => x.method)).toEqual(["DELETE"]);
  expect(await takeBack(p, it)).toEqual({ changed: false, seq: 1 });
  await expect(correct(p, { ...it, text: "x" })).rejects.toThrow(/was taken back/);
  const old = fakePortal({ oldPortal: true }), c = dm(old, "u_ben");
  old.say(c, "u_asha", "Hi", { via: "Claude" });
  await expect(takeBack(old, { to: "Ben", conversation: c.id, seq: 1, was: "Hi" })).rejects.toThrow(/This Portal cannot change/);
});
