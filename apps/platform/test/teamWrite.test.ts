import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { HANDOVER_SUBJECT } from "@mini/sdk/conversations";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { entryValue, parseEntry } from "@mini/types/discussionIndex";
import { SHELF_MAX, parseShelfEntry, shelfValue } from "@mini/types/teamShelf";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const APP = "dev.mini.canvas", BEN = { id: "u_ben", name: "Ben" }, T = 1_760_000_000_000;
const idOf = (key: string) => discussionEntryId(APP, key);
const onShelf = (key: string, pos = 0): [string, unknown] => [idOf(key), shelfValue({ id: idOf(key), app: APP, key, title: `Board ${key}`, by: BEN, at: T, pos, seq: 1 })];
const talk = (key: string): [string, unknown] => [idOf(key), entryValue({ id: idOf(key), app: APP, key, title: `Board ${key}`, conversation: "c_1", count: 1, lastSeq: 1, lastAt: T, last: BEN, resolved: { by: BEN, at: T }, seq: 1 })];
const item = (key: string, over: Record<string, unknown> = {}) => ({ app: APP, key, title: `Board ${key}`, ...over });
// biome-ignore lint/suspicious/noExplicitAny: answers of several actions, read field by field
type Out = Record<string, any>;
const run = (name: string, input: unknown, p: FakePortal, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[`platform.team.${name}.v1`](input, p.ctx(over));
const failed = async (p: Promise<unknown>): Promise<{ code?: string; message: string }> => p.then(() => { throw new Error("it did not fail"); }, (e) => e);
const claude = { actor: { kind: "external", agentId: "a1", name: "Claude" } } as Partial<WorkerCtx>;
const shelfEntry = (p: FakePortal, key: string) => { const e = p.rooms.shelf.get(idOf(key)); return e ? parseShelfEntry({ id: idOf(key), ...e }) : null; };
const talkEntry = (p: FakePortal, key: string) => { const e = p.rooms.items.get(idOf(key)); return e ? parseEntry({ id: idOf(key), ...e }) : null; };

describe("platform.team.discussion.reply", () => {
  it("writes the comment that was shown, and the list says who wrote last", async () => {
    const p = fakePortal({ items: [talk("a")] });
    const c = p.channel(discussionTitle(APP, "a"), ["u_ben"]);
    p.say(c, "u_ben", "Is this done?");
    expect(await run("discussion.reply", item("a", { text: " Yes, since Monday. " }), p)).toEqual({ sent: true, seq: 2 });
    expect(c.messages.map((m) => m.body)).toEqual(["Is this done?", "Yes, since Monday."]);
    // A comment does not undo Ben's Resolve.
    expect(talkEntry(p, "a")).toMatchObject({ count: 2, lastSeq: 2, last: { id: "u_asha", name: "Asha" }, resolved: { by: BEN } });
  });
  it("answers one comment, as the person was shown it", async () => {
    const p = fakePortal({ items: [talk("a")] }), one = { text: "Yes, Friday", replyTo: 1, answering: "Is Friday fine?" };
    expect((await failed(run("discussion.reply", item("a", one), p))).message).toMatch(/not opened|not joined|has not/);
    const c = p.channel(discussionTitle(APP, "a"), ["u_asha", "u_ben"]);
    p.say(c, "u_ben", "Is Friday fine?");
    p.say(c, "u_ben", "Or Monday?");
    expect(await run("discussion.reply", item("a", one), p)).toEqual({ sent: true, seq: 3 });
    expect(c.messages[2]).toMatchObject({ body: "Yes, Friday", replyTo: c.messages[0].id });
    for (const [over, words] of [[{ answering: "Is Monday fine?" }, /not what the message says now/], [{ replyTo: undefined }, /together/], [{ replyTo: 8 }, /no message 8/]] as const)
      expect((await failed(run("discussion.reply", item("a", { ...one, ...over }), p))).message).toMatch(words);
    expect(c.messages).toHaveLength(3);
  });
  it("corrects a comment an agent wrote, and takes one of the person's back", async () => {
    const [id, value] = talk("a"), p = fakePortal({ items: [[id, entryValue({ ...parseEntry({ id, seq: 1, value })!, decided: [{ id: "m", seq: 3, text: "Friday", by: BEN, at: T }] })]] });
    const c = p.channel(discussionTitle(APP, "a"), ["u_asha", "u_ben"]), at = { app: APP, key: "a", to: "Board a" };
    p.say(c, "u_asha", "See the frist page", { via: "Claude" });
    p.say(c, "u_asha", "Never mind");
    p.say(c, "u_asha", "Friday", { via: "Claude" });
    p.say(c, "u_asha", "Please finish it", { via: "Claude", subject: HANDOVER_SUBJECT });
    p.say(c, "u_ben", "Fine");
    const correct = (over: object) => run("message.correct", { ...at, seq: 1, was: "See the frist page", text: "See the first page", ...over }, p);
    expect(await correct({})).toEqual({ changed: true, seq: 1 });
    expect(c.messages[0]).toMatchObject({ body: "See the first page" });
    for (const [over, words] of [
      [{ to: "Board b" }, /called “Board a”/], [{ conversation: c.id }, /Give conversation .* or app and key/], [{ app: undefined, key: undefined }, /Give conversation .* or app and key/],
      [{ seq: 2, was: "Never mind" }, /wrote that message themselves/], [{ seq: 3, was: "Friday" }, /marked this comment as decided/], [{ seq: 4, was: "Please finish it" }, /note of a hand-over/], [{ seq: 5, was: "Fine" }, /did not write that one/],
    ] as const) expect((await failed(correct(over))).message).toMatch(words);
    expect(await run("message.takeback", { ...at, seq: 2, was: "Never mind" }, p)).toEqual({ changed: true, seq: 2 });
    expect(c.messages[1].removed).toBeTruthy();
    expect((await failed(run("message.correct", { ...at, app: "dev.mini.tasks", seq: 1, was: "x", text: "y" }, p))).code).toBe("not_found");
  });
  it("starts the discussion of an item nobody wrote about, in the view it says", async () => {
    const p = fakePortal({});
    await run("discussion.reply", item("new", { text: "First", view: "board" }), p);
    expect(p.channels.map((c) => [c.title, c.members])).toEqual([[discussionTitle(APP, "new"), ["u_asha"]]]);
    expect(talkEntry(p, "new")).toMatchObject({ title: "Board new", view: "board", conversation: "c_1", count: 1 });
  });
  it("tells the people it mentions, and says who could not be told", async () => {
    const p = fakePortal({});
    const r = await run("discussion.reply", item("a", { text: "@ben and @Vic, look at the top row", mention: ["Ben", "vic@acme.test"] }), p).catch((e) => e);
    expect(r.message, "an address that the comment does not hold").toMatch(/does not say @vic@acme.test/);
    expect(p.sent).toEqual([]);
    expect(await run("discussion.reply", item("a", { text: "@ben and @Vic, look at the top row", mention: ["Ben", "Vic"] }), p)).toEqual({ sent: true, seq: 1, notReached: ["Vic"] });
    expect(p.channels[0].messages[0].body).toBe("@{user:u_ben} and @{user:u_vic}, look at the top row");
    expect(p.channels[0].members).toEqual(["u_asha", "u_ben"]);
  });
  it("refuses what the person was not shown as it is: another title, a hidden mention, nothing, too much", async () => {
    const p = fakePortal({ items: [talk("a")] });
    for (const [input, says] of [
      [item("a", { title: "Holiday photos", text: "Hi" }), /is called “Board a” here/],
      [item("a", { text: "@{user:u_ben} hi" }), /names someone by address/],
      [item("a", { text: "  " }), /is empty/],
      [item("a", { text: "x".repeat(2001) }), /too long/],
      [item("a", { title: " ", text: "Hi" }), /title must be/],
      [{ app: "core", key: "a", title: "x", text: "Hi" }, /app must be/],
      [item("a", { text: "@Sam hi", mention: ["Sam"] }), /2 people here are called Sam: sam@acme.test, sam2@acme.test/],
      [item("a", { text: "@Zoe hi", mention: ["Zoe"] }), /Nobody here is called Zoe/],
    ] as const) expect((await failed(run("discussion.reply", input, p))).message).toMatch(says);
    expect(p.sent).toEqual([]);
  });
  it("says so when the person may only look", async () => {
    const p = fakePortal({ refuse: { "POST orgs/o1/conversations": { status: 403, code: "forbidden", message: "no", reason: "read_only" } } });
    expect(await failed(run("discussion.reply", item("a", { text: "Hi" }), p))).toMatchObject({ code: "forbidden", message: "Asha may look here but not write." });
  });
  it("sent is sent when the list does not take it", async () => {
    const p = fakePortal({ refuse: { "core/items/ops": { status: 500, code: "internal", message: "Not now." } } });
    expect(await run("discussion.reply", item("a", { text: "Hi" }), p)).toEqual({ sent: true, seq: 1, note: expect.stringMatching(/^The comment was sent\..*Not now\.$/) });
  });
});

describe("platform.team.item.handover", () => {
  it("tells the teammate in the discussion and shows everyone who has it, by whose agent", async () => {
    const p = fakePortal({ items: [talk("a")] });
    p.channel(discussionTitle(APP, "a"), ["u_ben"]);
    expect(await run("item.handover", item("a", { to: "ben", note: "The top row is left" }), p, claude)).toEqual({ to: "Ben", told: true });
    expect(p.channels[0].messages[0]).toMatchObject({ subject: HANDOVER_SUBJECT, body: "@{user:u_ben} over to you: The top row is left" });
    const e = talkEntry(p, "a");
    expect(e?.with).toMatchObject({ to: BEN, by: { id: "u_asha" }, via: "Claude" });
    expect(e?.resolved, "handing over opens it again").toBeUndefined();
    expect((await run("items", {}, p)).items[0].discussion.with).toMatchObject({ to: "Ben", from: "You", via: "Claude" });
  });
  it("says when the person cannot open it, and hands nothing to the person it works for", async () => {
    const p = fakePortal({});
    expect(await run("item.handover", item("a", { to: "Vic" }), p)).toEqual({ to: "Vic", told: false, note: "Vic cannot open this project, so they were not told." });
    expect((await failed(run("item.handover", item("a", { to: "Asha" }), p))).message).toMatch(/That is Asha, who you work for/);
    expect((await failed(run("item.handover", item("a", { to: "sam@acme.test" }), fakePortal({ refuse: { "/messages": { status: 403, code: "forbidden", message: "Not here." } } })))).message).toBe("Not here.");
  });
});

const ASHA = { id: "u_asha", name: "Asha" }, VIC = { id: "u_vic", name: "Vic" };
const handed = (key: string, to: typeof ASHA, by: typeof ASHA): [string, unknown] => [idOf(key), entryValue({ id: idOf(key), app: APP, key, title: `Board ${key}`, conversation: "c_1", count: 1, lastSeq: 1, lastAt: T, last: by, with: { to, by, at: T }, seq: 1 })];

describe("platform.team.item.done and platform.team.discussion.resolve", () => {
  it("ends a hand-over to the person or from them, after the note that says what was done", async () => {
    const p = fakePortal({ items: [handed("a", ASHA, BEN), handed("b", BEN, ASHA)] });
    p.say(p.channel(discussionTitle(APP, "a"), ["u_ben"]), "u_ben", "@{user:u_asha} over to you");
    expect(await run("item.done", item("a", { note: " Top row finished " }), p, claude)).toEqual({ changed: true });
    expect(p.channels[0].messages.map((m) => m.body)).toEqual(["@{user:u_asha} over to you", "Top row finished"]);
    expect(talkEntry(p, "a")).toMatchObject({ count: 2, lastSeq: 2, last: ASHA });
    expect(talkEntry(p, "a")?.with).toBeUndefined();
    expect(talkEntry(p, "a")?.done, "whoever handed it over is told who is done").toMatchObject({ by: ASHA, from: BEN, via: "Claude" });
    expect(await run("item.done", item("b"), p)).toEqual({ changed: true });
    expect(talkEntry(p, "b")?.done, "taken back, not done").toBeUndefined();
    expect(p.channels, "no note, no discussion opened").toHaveLength(1);
    expect(await run("item.done", item("b", { note: "Again" }), p)).toEqual({ changed: false, note: "It is not with anyone." });
    expect(p.channels).toHaveLength(1);
  });
  it("resolves with the agent's name, once, and leaves the hand-over", async () => {
    const p = fakePortal({ items: [handed("a", ASHA, BEN)] });
    expect(await run("discussion.resolve", item("a"), p, claude)).toEqual({ changed: true });
    expect(talkEntry(p, "a")).toMatchObject({ resolved: { by: ASHA, via: "Claude" }, with: { to: ASHA } });
    expect(await run("discussion.resolve", item("a"), p)).toEqual({ changed: false, note: "It is resolved already, by Asha." });
    const q = fakePortal({ items: [handed("a", ASHA, BEN)] });
    await run("discussion.resolve", item("a"), q, { actor: { kind: "user" } });
    expect(talkEntry(q, "a")?.resolved, "no agent's name on what the person does").not.toHaveProperty("via");
  });
  it("leaves alone what is between two others, what nobody wrote about, and what it does not know", async () => {
    const p = fakePortal({ items: [handed("a", VIC, BEN)] });
    for (const [name, input, says] of [
      ["item.done", item("a"), /It is with Vic, from Ben\. Only they/], ["item.done", item("z"), /nothing to finish/], ["discussion.resolve", item("z"), /nothing to finish/],
      ["discussion.resolve", item("a", { title: "Board b" }), /is called “Board a” here/], ["discussion.resolve", item("a", { note: "@{user:u_ben} hi" }), /names someone by address/],
    ] as const) expect((await failed(run(name, input, p))).message).toMatch(says);
    expect(p.sent).toEqual([]);
  });
  it("does not end a newer hand-over that comes in between", async () => {
    const p = fakePortal({ items: [handed("a", ASHA, BEN)] }), ctx = p.ctx(), cap = ctx.cap;
    let once = false;
    ctx.cap = (async (c: string, op: string, a: Out) => {
      if (a.path.endsWith("/ops") && !once) { once = true; p.rooms.items.set(idOf("a"), { value: { ...(handed("a", VIC, BEN)[1] as Out), with: { to: "u_vic", toName: "Vic", by: "u_ben", byName: "Ben", at: T + 5 } }, seq: 900, by: "u_ben", at: 1 }); }
      return cap(c as never, op as never, a as never);
    }) as WorkerCtx["cap"];
    expect(await failed(run("item.done", item("a"), p, { cap: ctx.cap }))).toMatchObject({ code: "conflict", message: expect.stringMatching(/handed over again/) });
    expect(talkEntry(p, "a")?.with?.to).toEqual(VIC);
  });
  it("says that the note went out when the mark did not, and says who may only look", async () => {
    const refuse = { "core/items/ops": { status: 403, code: "forbidden", message: "No." } };
    expect(await run("discussion.resolve", item("a", { note: "Ready" }), fakePortal({ items: [handed("a", ASHA, BEN)], refuse }))).toEqual({ changed: false, note: "The note was sent, but the item stands as it did: Asha may look here but not change it." });
    expect(await failed(run("discussion.resolve", item("a"), fakePortal({ items: [handed("a", ASHA, BEN)], refuse })))).toMatchObject({ code: "forbidden" });
  });
});

describe("platform.team.shelf", () => {
  it("keeps an item in front, with the agent's name, and once", async () => {
    const p = fakePortal({ shelf: [onShelf("a", 3)] });
    expect(await run("shelf.keep", item("b", { note: " For\nMonday " }), p, claude)).toEqual({ kept: true });
    expect(shelfEntry(p, "b")).toMatchObject({ title: "Board b", by: { id: "u_asha", name: "Asha" }, via: "Claude", pos: 2, note: "For Monday" });
    expect(await run("shelf.keep", item("a"), p)).toEqual({ kept: false, note: "It is on the team shelf already, kept by Ben." });
    expect((await run("items", { show: "shelf" }, p)).items.map((i: Out) => [i.key, i.shelf.keptBy, i.shelf.via])).toEqual([["b", "You", "Claude"], ["a", "Ben", undefined]]);
  });
  it("puts no name beside what the person does themselves", async () => {
    const p = fakePortal({});
    await run("shelf.keep", item("a"), p, { actor: { kind: "user" } });
    expect(shelfEntry(p, "a")).not.toHaveProperty("via");
    expect(p.rooms.shelf.get(idOf("a"))?.value).not.toHaveProperty("via");
  });
  it("takes one off, only under its own title, and says when it is not there", async () => {
    const p = fakePortal({ shelf: [onShelf("a")] });
    expect((await failed(run("shelf.remove", item("a", { title: "Board b" }), p))).message).toMatch(/is called “Board a” here/);
    expect(await run("shelf.remove", item("a"), p)).toEqual({ removed: true });
    expect(await run("shelf.remove", item("a"), p)).toEqual({ removed: false });
  });
  it("stops at a full shelf, and writes nothing over a teammate's change", async () => {
    const full = fakePortal({ shelf: Array.from({ length: SHELF_MAX }, (_, i) => onShelf(`k${i}`, i)) });
    expect((await failed(run("shelf.keep", item("z"), full))).message).toBe(`The team shelf holds ${SHELF_MAX} things. Something has to come off first.`);
    expect(full.sent).toEqual([]);
    // Ben keeps the same item between the read and the write: his entry stays.
    const p = fakePortal({}), ctx = p.ctx(), cap = ctx.cap;
    let once = false;
    ctx.cap = (async (c: string, op: string, a: Out) => {
      if (a.path.endsWith("/ops") && !once) { once = true; p.rooms.shelf.set(idOf("a"), { value: onShelf("a")[1], seq: 900, by: "u_ben", at: 1 }); }
      return cap(c as never, op as never, a as never);
    }) as typeof ctx.cap;
    expect(await run("shelf.keep", item("a"), p, { cap: ctx.cap })).toMatchObject({ kept: false });
    expect(shelfEntry(p, "a")?.by).toEqual(BEN);
  });
  it("says so when the person may only look", async () => {
    const p = fakePortal({ refuse: { "shelf/ops": { status: 403, code: "forbidden", message: "no" } } });
    expect(await failed(run("shelf.keep", item("a"), p))).toMatchObject({ code: "forbidden", message: "The person may look at this shelf but not change it." });
  });
});

describe("platform.team.discussion.decide and undecide", () => {
  const long = `Ship on Friday, ${"after the last check ".repeat(20)}`.trim();
  const talked = (over = {}) => {
    const p = fakePortal({ items: [talk("a")], ...over }), c = p.channel(discussionTitle(APP, "a"), ["u_asha", "u_ben"]);
    for (const s of ["When do we ship?", "@{user:u_asha}, let us\nship on Friday", long]) p.say(c, "u_ben", s);
    return p;
  };
  it("marks the comment whose words the person was shown, with the agent's name, and every answer tells of it", async () => {
    const p = talked();
    expect(await run("discussion.decide", item("a", { seq: 2, text: "@Asha, let us ship on Friday" }), p, claude)).toEqual({ changed: true, seq: 2 });
    expect(p.channels[0].messages, "nothing is written in the discussion").toHaveLength(3);
    expect(talkEntry(p, "a")).toMatchObject({ resolved: { by: BEN }, decided: [{ id: "m_c_1_2", seq: 2, text: "@Asha, let us ship on Friday", by: ASHA, via: "Claude" }] });
    const row = { text: "@Asha, let us ship on Friday", decidedBy: "You", via: "Claude", at: expect.any(String), seq: 2 };
    for (const input of [{}, { show: "decisions" }, { person: "me" }]) expect((await run("items", input, p)).items).toEqual([expect.objectContaining({ key: "a", decided: [row] })]);
    const read = await run("discussion.read", { app: APP, key: "a" }, p);
    expect([read.decided, read.messages.map((m: Out) => m.decided)]).toEqual([[row], [undefined, true, undefined]]);
    expect(await run("discussion.decide", item("a", { seq: 2, text: "@Asha, let us ship on Friday" }), p)).toEqual({ changed: false, seq: 2, note: "It is marked as decided already, by Asha." });
  });
  it("takes the start of a long comment, and keeps one line of it", async () => {
    const p = talked();
    expect(await run("discussion.decide", item("a", { seq: 3, text: `${long.slice(0, 119)}…` }), p)).toMatchObject({ changed: true });
    expect(talkEntry(p, "a")?.decided?.[0].text).toHaveLength(120);
  });
  it("sends what was agreed elsewhere as a comment and marks that", async () => {
    const p = fakePortal({});
    expect(await run("discussion.decide", item("new", { text: "We use tokens" }), p, claude)).toEqual({ changed: true, seq: 1 });
    expect(p.channels[0].messages.map((m) => m.body)).toEqual(["We use tokens"]);
    expect(talkEntry(p, "new")).toMatchObject({ count: 1, last: ASHA, decided: [{ seq: 1, text: "We use tokens", via: "Claude" }] });
  });
  it("tells the list of the newest comment too when it had lost the item", async () => {
    const p = talked({ items: [] });
    await run("discussion.decide", item("a", { seq: 1, text: "When do we ship?" }), p);
    expect(talkEntry(p, "a")).toMatchObject({ count: 3, lastSeq: 3, last: BEN, decided: [{ seq: 1 }] });
  });
  it("refuses other words than the comment's, a comment that is not there, and a sixth, and then sends nothing", async () => {
    const p = talked();
    for (const [input, says] of [
      [item("a", { seq: 1, text: "Ship on Monday" }), /not what the comment says/], [item("a", { seq: 3, text: "Ship on Friday" }), /not what the comment says/],
      [item("a", { seq: 9, text: "Hi" }), /no comment 9/], [item("a", { seq: 0, text: "Hi" }), /seq must be/], [item("a", { text: " " }), /is empty/],
      [item("a", { title: "Board b", text: "Hi" }), /is called “Board a” here/],
    ] as const) expect((await failed(run("discussion.decide", input, p))).message).toMatch(says);
    expect(p.sent).toEqual([]);
    for (let i = 0; i < 5; i++) await run("discussion.decide", item("a", { text: `Rule ${i}` }), p);
    const before = p.sent.length;
    for (const input of [item("a", { text: "Rule 6" }), item("a", { seq: 1, text: "When do we ship?" })]) expect((await failed(run("discussion.decide", input, p))).message).toMatch(/holds 5 decisions already/);
    expect(p.sent).toHaveLength(before);
  });
  it("puts one in the place of another, by the words of the earlier one, and every answer says what it was before", async () => {
    // The newest decision comes first, so no two of these may fall in the same millisecond.
    let ms = Date.now(); const clock = vi.spyOn(Date, "now").mockImplementation(() => ++ms); onTestFinished(() => clock.mockRestore());
    const p = talked();
    await run("discussion.decide", item("a", { seq: 1, text: "When do we ship?" }), p);
    for (let i = 0; i < 4; i++) await run("discussion.decide", item("a", { text: `Rule ${i}` }), p);
    // Five are kept already: one in the place of another still fits, a comment that stands there or a new one.
    expect(await run("discussion.decide", item("a", { seq: 2, text: "@Asha, let us ship on Friday", was: " When do  we ship? " }), p, claude)).toEqual({ changed: true, seq: 2 });
    expect(talkEntry(p, "a")?.decided).toHaveLength(5);
    expect(talkEntry(p, "a")?.decided?.[0]).toMatchObject({ seq: 2, via: "Claude", was: { seq: 1, text: "When do we ship?", by: ASHA } });
    expect(await run("discussion.decide", item("a", { text: "Ship on Monday", was: "@Asha, let us ship on Friday" }), p)).toMatchObject({ changed: true });
    const row = (await run("items", { show: "decisions" }, p)).items[0].decided[0];
    expect(row).toEqual({ text: "Ship on Monday", decidedBy: "You", via: "Mini agent", at: expect.any(String), seq: expect.any(Number), before: { text: "@Asha, let us ship on Friday", decidedBy: "You", via: "Claude", at: expect.any(String), seq: 2 } });
    expect((await run("search", { query: "friday" }, p)).decisions).toEqual([expect.objectContaining({ text: "Ship on Monday" })]);
  });
  it("replaces nothing when no decision has those words, and says what stands", async () => {
    const p = talked(), sent = () => p.sent.length;
    expect((await failed(run("discussion.decide", item("a", { text: "Ship on Monday", was: "Ship on Friday" }), p))).message).toBe("Nothing is decided about this item, so there is nothing to replace.");
    await run("discussion.decide", item("a", { seq: 1, text: "When do we ship?" }), p);
    const before = sent();
    expect((await failed(run("discussion.decide", item("a", { text: "Ship on Monday", was: "Ship on Friday" }), p))).message).toBe("No decision about this item says that. What stands: “When do we ship?”.");
    expect((await failed(run("discussion.decide", item("a", { text: "Ship on Monday", was: " " }), p))).message).toMatch(/is empty/);
    expect(sent()).toBe(before);
  });
  it("does not read or mark in a discussion the person never opened", async () => {
    const p = fakePortal({ items: [talk("a")] });
    p.say(p.channel(discussionTitle(APP, "a"), ["u_ben"]), "u_ben", "Secret");
    expect((await failed(run("discussion.decide", item("a", { seq: 1, text: "Guess" }), p))).message).toMatch(/has not opened this discussion yet/);
    expect(p.sent).toEqual([]);
  });
  it("takes off the decision that was named, and leaves the comment", async () => {
    const p = talked();
    await run("discussion.decide", item("a", { seq: 1, text: "When do we ship?" }), p);
    expect((await failed(run("discussion.undecide", item("a", { seq: 1, text: "Ship it" }), p))).message).toMatch(/says “When do we ship\?”/);
    expect(await run("discussion.undecide", item("a", { seq: 1, text: "When do we ship?" }), p)).toEqual({ changed: true });
    expect(talkEntry(p, "a")).not.toHaveProperty("decided");
    expect(p.channels[0].messages).toHaveLength(3);
    expect(await run("discussion.undecide", item("a", { seq: 1, text: "When do we ship?" }), p)).toEqual({ changed: false, note: "That comment is not marked as decided." });
  });
  it("says so when the person may only look", async () => {
    const no = { status: 403, code: "forbidden", message: "No.", reason: "read_only" }, p = talked({ refuse: { "/items/ops": no } });
    expect((await failed(run("discussion.decide", item("a", { seq: 1, text: "When do we ship?" }), p))).message).toBe("Asha may look here but not change it.");
    expect(await run("discussion.decide", item("a", { text: "So be it" }), p)).toEqual({ changed: false, seq: 4, note: "The comment was sent, but it is not marked as decided: Asha may look here but not change it." });
  });
});
