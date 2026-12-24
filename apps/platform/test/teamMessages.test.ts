// The person's own Messages for an agent: the list, one conversation, and writing for them.
import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { discussionTitle } from "@mini/types/itemDiscussion";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const messages = act("platform.team.messages.v1"), send = act("platform.team.message.send.v1");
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
  await expect(send(p, { conversation: other.id, to: "General", text: "Hi" })).rejects.toThrow(/called “General · everyone in the organization”/);
  await expect(send(p, { conversation: general.id, to: "General", text: "Hi" })).rejects.toThrow(/called “General · Launch”/);
  await expect(send(p, { conversation: other.id, to: "General · Launch", text: "Hi" })).rejects.toThrow(/everyone in the organization/);
  expect(p.sent).toEqual([]);
  expect(await send(p, { conversation: general.id, to: "general · launch", text: "Hi" })).toMatchObject({ sent: true, seq: 2 });
});
