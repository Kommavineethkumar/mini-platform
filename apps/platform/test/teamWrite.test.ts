import { describe, expect, it } from "vitest";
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
