import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { entryValue, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { shelfValue } from "@mini/types/teamShelf";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const APP = "dev.mini.canvas", AT = Date.UTC(2026, 11, 24, 12);
const talk = (key: string, over: Partial<DiscussionEntry> = {}): [string, unknown] => {
  const id = discussionEntryId(APP, key);
  return [id, entryValue({ id, app: APP, key, title: `Board ${key}`, conversation: "c_1", count: 1, lastSeq: 1, lastAt: AT, last: { id: "u_ben", name: "Ben" }, seq: 1, ...over })];
};
const item = (key: string) => ({ app: APP, key, title: `Board ${key}`, link: `mini://open?app=${APP}&item=${key}&ws=w1&prj=p1` });
const decision = (text: string, seq: number, over = {}) => ({ id: `m_${seq}`, seq, text, by: { id: "u_asha", name: "Asha" }, at: AT, ...over });
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const run = (p: FakePortal, input: unknown, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.search.v1"](input, p.ctx(over));
const failed = async (p: Promise<unknown>): Promise<{ code?: string; message: string }> => p.then(() => { throw new Error("it did not fail"); }, (e) => e);
const reads = (p: FakePortal) => p.read.filter((r) => r.includes("/conversations"));

describe("platform.team.search", () => {
  it("keeps apart what was decided, what was said, what is named so and what is planned", async () => {
    const p = fakePortal({
      items: [talk("a", { decided: [decision("Ship the beta on Friday", 2)] }), talk("beta", { title: "Friday beta plan" }), talk("c")],
      shelf: [[discussionEntryId(APP, "s"), shelfValue({ id: discussionEntryId(APP, "s"), app: APP, key: "s", title: "Old list", by: { id: "u_ben", name: "Ben" }, at: AT, pos: 0, seq: 1, note: "For Friday's beta" })]],
      board: { tasks: [{ id: "t1", title: "Beta on Friday", column: "todo", assignee: "user:u_asha", assigneeLabel: "Asha", updatedAt: AT }, { id: "t2", title: "Beta", column: "gone", notes: `${"x ".repeat(600)}by Friday`, updatedAt: AT + 1 }, { id: "t3", title: "Beta" }] },
    });
    for (const k of ["a", "beta", "c"]) p.channel(discussionTitle(APP, k), ["u_asha"]);
    p.say(p.channels[0], "u_ben", "When?", { at: AT - 2 });
    p.say(p.channels[0], "u_ben", "Ship the beta on Friday, @{user:u_asha}", { at: AT - 1, via: "Claude" });
    p.say(p.channel("general", ["u_asha"]), "u_asha", "beta: not friday", { at: AT });
    const r = await run(p, { query: "  Friday \n beta " });
    expect(r).toMatchObject({ place: { kind: "project", name: "Launch" }, query: "Friday beta", gaps: [], untrusted: { source: "your team" } });
    expect(r.decisions).toEqual([{ text: "Ship the beta on Friday", decidedBy: "You", at: new Date(AT).toISOString(), seq: 2, item: item("a") }]);
    expect(r.messages).toEqual([
      { text: "beta: not friday", from: "You", at: new Date(AT).toISOString(), seq: 1, mine: true, channel: "general" },
      { text: "Ship the beta on Friday, @Asha", from: "Ben", at: new Date(AT - 1).toISOString(), seq: 2, via: "Claude", decided: true, item: item("a") },
    ]);
    expect(r.items.map((i: Out) => i.key).sort()).toEqual(["beta", "s"]);
    expect(r.tasks.map((t: Out) => t.id)).toEqual(["t2", "t1"]);
    expect(r.tasks[1]).toEqual({ id: "t1", title: "Beta on Friday", link: "mini://open?app=dev.mini.teamboard&item=task%3At1&ws=w1&prj=p1", column: "To do", assignee: "You", at: new Date(AT).toISOString() });
    expect(r.tasks[0].notes).toMatch(/^…x[\s\S]*by Friday$/);
    expect([r.note, r.more, p.sent]).toEqual([undefined, undefined, []]);
    expect(reads(p), "the Portal looks, in this project's channels alone").toEqual(["orgs/o1/conversations?kind=channel", "orgs/o1/conversations/search?q=Friday%20beta&kind=channel&project=p1&limit=20"]);
  });

  it("finds one person's words, and nothing that is not somebody's", async () => {
    const p = fakePortal({ items: [talk("a", { decided: [decision("Tokens it is", 1, { by: { id: "u_ben", name: "Ben" } })] })], board: { tasks: [{ id: "t1", title: "tokens" }] } });
    const c = p.channel(discussionTitle(APP, "a"), ["u_asha"]);
    p.say(c, "u_asha", "tokens?"); p.say(c, "u_ben", "tokens it is");
    const r = await run(p, { query: "tokens", person: "Ben" });
    expect([r.person, r.decisions.length, r.messages.map((m: Out) => m.seq), r.items, r.tasks]).toEqual(["Ben", 1, [2], [], []]);
    expect((await run(p, { query: "tokens", person: "me" })).messages.map((m: Out) => m.seq)).toEqual([1]);
    expect((await failed(run(p, { query: "tokens", person: "Sam" }))).message).toMatch(/2 people here are called Sam/);
  });

  it("says what was not searched, so that nothing found is not taken for nothing said", async () => {
    const shut = Array.from({ length: 7 }, (_, i) => talk(`n${i}`, { lastAt: AT + i }));
    const r = await run(fakePortal({ items: shut, partial: true }), { query: "price" });
    expect(r.note).toBe("Nothing holds this word. Try another a teammate would have used.");
    expect(r.gaps).toEqual([expect.stringMatching(/too many messages/), "7 discussions here were never opened by Asha, so what was said there was not searched: “Board n6”, “Board n5”, “Board n4”, “Board n3”, “Board n2” and 2 more."]);
    const p = fakePortal({ refuse: { "projects/p1/board": { status: 500, code: "internal", message: "Down." } } });
    expect((await run(p, { query: "launch date" }))).toMatchObject({ gaps: ["The task board could not be read: Down."], note: expect.stringMatching(/Try fewer/) });
    expect((await failed(run(fakePortal({ refuse: { "orgs/o1": { status: 503, code: "upstream_error", message: "Away." }, "projects/": { status: 503, code: "upstream_error", message: "Away." } } }), { query: "x" }))).message).toBe("Away.");
  });

  it("reads the discussions through where the Portal is from before it could search, and says so", async () => {
    const p = fakePortal({ items: [talk("a")], oldPortal: true }), c = p.channel(discussionTitle(APP, "a"), ["u_asha"]);
    p.say(c, "u_ben", "The price is 9, @{user:u_asha}", { at: AT }); p.say(c, "u_asha", "Which user?", { at: AT });
    const r = await run(p, { query: "PRICE" });
    expect([r.messages.map((m: Out) => m.text), r.gaps]).toEqual([["The price is 9, @Asha"], []]);
    expect((await run(p, { query: "user" })).messages.map((m: Out) => m.seq), "an id is nobody's word").toEqual([2]);
    for (let i = 0; i < 20; i++) p.channel(`more ${i}`, ["u_asha"]);
    expect((await run(p, { query: "nothing" })).gaps).toEqual([expect.stringMatching(/older one that cannot search messages/)]);
  });

  it("cuts a long message around the words and never shows more than asked for", async () => {
    const p = fakePortal({ items: [talk("a")] }), c = p.channel(discussionTitle(APP, "a"), ["u_asha"]);
    p.say(c, "u_ben", `${"before ".repeat(200)}Zürich ${"after ".repeat(200)}`, { at: 9 }); p.say(c, "u_ben", "Zürich", { at: 8 });
    const r = await run(p, { query: "zürich", limit: 1 });
    expect([r.messages.length, r.more]).toEqual([1, ["messages"]]);
    expect(r.messages[0].text).toMatch(/^….*Zürich after.*…$/);
    expect([...r.messages[0].text].length).toBeLessThanOrEqual(702);
  });

  it("refuses a question with no words, one that is a text, and a personal workspace", async () => {
    for (const query of [undefined, "", "  ", 5, "x".repeat(201)]) expect((await failed(run(fakePortal({}), { query }))).code, String(query)).toBe("invalid_input");
    expect((await failed(run(fakePortal({}), { query: "x" }, { context: { workspace: "local:1" } } as Partial<WorkerCtx>))).message).toMatch(/personal workspace/);
  });
});
