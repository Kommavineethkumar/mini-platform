import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { entryValue, type DiscussionEntry } from "@mini/types/discussionIndex";
import { activityId } from "@mini/types/teamActivity";
import { shelfValue, type ShelfEntry } from "@mini/types/teamShelf";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const APP = "dev.mini.canvas", NOW = Date.UTC(2026, 11, 24, 12), H = 3_600_000, OLD = NOW - 40 * H, NEW = NOW - 2 * H;
const talk = (key: string, over: Partial<DiscussionEntry> = {}): [string, unknown] => {
  const id = discussionEntryId(APP, key);
  return [id, entryValue({ id, app: APP, key, title: `Board ${key}`, conversation: "c_1", count: 1, lastSeq: 1, lastAt: NEW, last: { id: "u_ben", name: "Ben" }, seq: 1, ...over })];
};
const onShelf = (key: string, over: Partial<ShelfEntry> = {}): [string, unknown] => {
  const id = discussionEntryId(APP, key);
  return [id, shelfValue({ id, app: APP, key, title: `Board ${key}`, by: { id: "u_ben", name: "Ben" }, at: NEW, pos: 0, seq: 1, ...over })];
};
const link = (key: string) => `mini://open?app=${APP}&item=${key}&ws=w1&prj=p1`;
const did = (key: string, by: string, words: string[], at = NEW, over: Record<string, unknown> = {}): [string, unknown, string, number] =>
  [activityId(APP, key, by), { v: 1, app: APP, key, title: `Board ${key}`, by, byName: { u_ben: "Ben", u_vic: "Vic", u_asha: "Asha" }[by], ...(words.length ? { did: words } : {}), ...over }, by, at];
const task = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, column: "todo", assignee: null, assigneeLabel: null, createdBy: { id: "u_ben", name: "Ben" }, createdAt: OLD, updatedAt: OLD, ...over });
const event = (type: string, id: string, actorId: string, data: Record<string, unknown> = {}, at = NEW) => ({ type, at, actorId, target: { kind: "task", id }, data: { title: `Task ${id}`, ...data } });
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const run = (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.recap.v1"](input, p.ctx(over));
const failed = async (p: Promise<unknown>): Promise<{ code?: string; message: string }> => p.then(() => { throw new Error("it did not fail"); }, (e) => e);

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.recap", () => {
  it("covers the last day unless told otherwise, and refuses a time that is none", async () => {
    const p = fakePortal({ shelf: [onShelf("a"), onShelf("b", { at: OLD })] });
    const day = await run(p);
    expect(day).toMatchObject({ place: { kind: "project", name: "Launch" }, since: "2026-12-23T12:00:00.000Z", until: "2026-12-24T12:00:00.000Z", gaps: [], untrusted: { source: "your team" } });
    expect(day.shelf).toEqual([{ app: APP, key: "a", title: "Board a", link: link("a"), keptBy: "Ben", at: new Date(NEW).toISOString() }]);
    expect((await run(p, { hours: 48 })).shelf.map((s: Out) => s.key)).toEqual(["a", "b"]);
    expect((await run(p, { since: "2026-12-24T16:30:00+05:30" })).shelf).toEqual([]);
    for (const input of [{ since: "yesterday" }, { since: "2027-01-01T00:00:00Z" }, { since: "2026-12-24T09:00:00Z", hours: 3 }]) expect((await failed(run(p, input))).code, JSON.stringify(input)).toBe("invalid_input");
  });

  it("gives teammates' new words where the person is in the discussion, and only who and when where they are not", async () => {
    const p = fakePortal({ items: [talk("a"), talk("b", { lastAt: NEW - 1 }), talk("c", { lastAt: OLD }), talk("mine", { last: { id: "u_asha", name: "Asha" } })] });
    const a = p.channel(discussionTitle(APP, "a"), ["u_asha", "u_ben"]);
    p.say(a, "u_ben", "Old news", { at: OLD });
    p.say(a, "u_ben", "The top row is @{user:u_asha}'s", { at: NEW, via: "Claude" });
    p.say(a, "u_asha", "Thanks", { at: NEW + 1 });
    p.channel(discussionTitle(APP, "b"), ["u_ben"]);
    const r = await run(p);
    expect(r.discussions).toEqual([
      { app: APP, key: "a", title: "Board a", link: link("a"), lastBy: "Ben", lastAt: new Date(NEW).toISOString(), messages: [{ seq: 2, from: "Ben", at: new Date(NEW).toISOString(), text: "The top row is @Asha's", via: "Claude" }] },
      { app: APP, key: "b", title: "Board b", link: link("b"), lastBy: "Ben", lastAt: new Date(NEW - 1).toISOString(), notOpened: true },
    ]);
    expect(p.sent, "looking changes nothing").toEqual([]);
  });

  it("starts with what somebody kept for the person while they were away, until they have read it", async () => {
    const p = fakePortal({}), room = new Map(), back = (to: string, by: string, words: string, at = OLD, wrote = by) => room.set(`back-${to}~${by}`, { value: { v: 1, byName: "Ben", words }, seq: 1, by: wrote, at });
    p.rooms["starters/w1"] = room;
    back("u_asha", "u_ben", "The demo went well.\nThe room is booked."); back("u_vic", "u_ben", "For Vic"); back("u_asha", "u_vic", "Not Vic's words", NEW, "u_sam");
    expect((await run(p)).leftForYou).toEqual([{ from: "Ben", at: new Date(OLD).toISOString(), text: "The demo went well.\nThe room is booked." }]);
    expect((await run(p, { person: "Ben" })).leftForYou).toHaveLength(1);
    for (const person of ["Vic", "me"]) expect(await run(p, { person })).not.toHaveProperty("leftForYou");
    expect(await run(fakePortal({}))).not.toHaveProperty("leftForYou");
  });

  it("shortens a long talk and says that there is more", async () => {
    const p = fakePortal({ items: [talk("a")] }), c = p.channel(discussionTitle(APP, "a"), ["u_asha"]);
    for (let i = 1; i <= 13; i++) p.say(c, "u_ben", i === 13 ? "x".repeat(900) : `Line ${i}`, { at: NEW + i });
    const [d] = (await run(p)).discussions;
    expect(d.messages.map((m: Out) => m.seq)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(d.earlier).toBe(3);
    expect(d.messages[9].text).toBe(`${"x".repeat(600)}…`);
  });

  it("puts what was handed to the person first, and leaves out what they did themselves", async () => {
    const me = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
    const p = fakePortal({
      items: [talk("done", { lastAt: OLD, resolved: { by: ben, at: NEW } }), talk("own", { lastAt: OLD, resolved: { by: me, at: NEW } }), talk("gave", { lastAt: OLD, with: { to: ben, by: me, at: NEW } }), talk("got", { lastAt: OLD, with: { to: me, by: ben, at: NEW, via: "Claude" } })],
      shelf: [onShelf("mine", { by: me })],
    });
    for (const key of ["done", "own", "gave", "got"]) p.channel(discussionTitle(APP, key), ["u_asha", "u_ben"]);
    const r = await run(p);
    expect(r.discussions.map((d: Out) => d.key)).toEqual(["got", "done"]);
    expect(r.discussions[0].handedOver).toEqual({ to: "You", from: "Ben", via: "Claude", at: new Date(NEW).toISOString(), toYou: true });
    expect(r.discussions[1].resolved).toEqual({ by: "Ben", at: new Date(NEW).toISOString() });
    expect(r.shelf).toEqual([]);
  });

  it("says who did what to which task", async () => {
    const p = fakePortal({
      board: { tasks: [task("new", { createdAt: NEW, updatedAt: NEW, assignee: "user:u_asha", assigneeLabel: "Asha" }), task("moved", { column: "doing", updatedAt: NEW - 1 }), task("mine", { updatedAt: NEW }), task("still"), task("sorted", { updatedAt: NEW })] },
      events: [
        event("task.created", "new", "u_ben"), event("task.assigned", "new", "u_ben", { assignee: "user:u_asha", assigneeLabel: null }),
        event("task.moved", "moved", "u_ben", { from: "To do", to: "Doing" }), event("task.updated", "moved", "u_asha", { fields: ["notes"] }), event("task.updated", "moved", "u_sam", { fields: ["title", "due", "field:f1"], from: "Doing", to: "Doing" }),
        event("task.updated", "mine", "u_asha", { fields: ["title"] }), event("task.moved", "sorted", "u_ben", { from: "To do", to: "To do" }), event("task.deleted", "gone", "u_ben"),
        { ...event("task.deleted", "elsewhere", "u_ben"), scope: { kind: "workspace", workspaceId: "w1" } }, event("task.commented", "still", "u_ben", {}, OLD),
      ],
    });
    const r = await run(p);
    expect(r.tasks.map((t: Out) => [t.id, t.did.map((d: Out) => `${d.who} ${d.what}`)])).toEqual([
      ["new", ["Ben added it", "Ben gave it to you"]], ["moved", ["Ben moved it from To do to Doing", "Sam changed title, due, a field"]], ["gone", ["Ben deleted it"]],
    ]);
    expect(r.tasks[0]).toMatchObject({ title: "Task new", column: "To do", assignee: "You", isNew: true });
    expect(r.tasks[2]).toMatchObject({ title: "Task gone", removed: true });
    expect(r.gaps).toEqual([]);
  });

  it("reads the change feed back from where it is now, and says when a name is lost with what the Portal dropped", async () => {
    const board = { tasks: [task("known", { updatedAt: NEW }), task("lost", { updatedAt: NEW - H }), task("own", { createdBy: { id: "u_asha", name: "Asha" }, createdAt: NEW, updatedAt: NEW })] };
    const p = fakePortal({ board, events: [...Array.from({ length: 12 }, () => event("task.commented", "other", "u_ben")), event("task.commented", "known", "u_ben")], dropped: 5000 });
    // After a quiet time the Portal keeps only what came since: far fewer than it could.
    const lost = await run(p);
    expect(lost.tasks.map((t: Out) => [t.id, t.did.map((d: Out) => d.what)])).toEqual([["known", ["commented on it"]], ["lost", []]]);
    expect(lost.gaps).toEqual([expect.stringMatching(/^The Portal keeps who changed which task only for a while/)]);
    const many = fakePortal({ board, dropped: 5000, events: [...Array.from({ length: 1100 }, () => event("task.commented", "other", "u_ben", {}, NEW - 1)), event("task.commented", "known", "u_ben")] });
    const r = await run(many);
    expect(r.tasks.map((t: Out) => [t.id, t.did.map((d: Out) => d.what)])).toEqual([["known", ["commented on it"]], ["lost", []]]);
    expect(many.read.filter((x) => x.includes("/events"))).toHaveLength(3);
    // A Portal that started since then never saw what came before.
    expect((await run(fakePortal({ board, epoch: NEW })))).toMatchObject({ gaps: [expect.stringMatching(/only for a while/)] });
  });

  it("tells what was sent to the person here, once", async () => {
    const row = (over: Record<string, unknown>) => ({ id: "n", kind: "task", taskId: "t1", commentId: "c1", body: "Can @{user:u_asha} look?", title: "Task one", sender: "Ben", workspaceId: "w1", projectId: "p1", createdAt: NEW, readAt: null, ...over });
    const p = fakePortal({ items: [talk("a")], notifications: [row({}), row({ createdAt: OLD }), row({ projectId: "p2" }), row({ kind: "message", conversationId: "c_1", title: discussionTitle(APP, "a") }), row({ kind: "task_assigned", assignee: "user:u_asha", body: "Task two", title: "Task two", taskId: "t2", readAt: NEW })] });
    p.say(p.channel(discussionTitle(APP, "a"), ["u_asha"]), "u_ben", "Look at this", { at: NEW });
    const r = await run(p);
    expect(r.forYou).toEqual([
      { who: "Ben", what: "mentioned you in", title: "Task one", text: "Can @Asha look?", at: new Date(NEW).toISOString(), taskId: "t1", read: false },
      { who: "Ben", what: "assigned you", title: "Task two", text: "Task two", at: new Date(NEW).toISOString(), taskId: "t2", read: true },
    ]);
    expect(r.discussions).toHaveLength(1);
  });

  it("says what one teammate did, and only that", async () => {
    const ben = { id: "u_ben", name: "Ben" }, vic = { id: "u_vic", name: "Vic" }, me = { id: "u_asha", name: "Asha" };
    const p = fakePortal({
      items: [talk("both", { last: vic }), talk("vics", { last: vic }), talk("shut", { last: vic, lastAt: NEW - 2 }), talk("bens", { lastAt: NEW - 1 }), talk("gave", { lastAt: OLD, with: { to: vic, by: ben, at: NEW } })],
      shelf: [onShelf("b"), onShelf("v", { by: vic })],
      board: { tasks: [task("t1", { updatedAt: NEW }), task("t2", { createdBy: vic, createdAt: NEW, updatedAt: NEW })] },
      events: [event("task.moved", "t1", "u_ben", { from: "To do", to: "Doing" }), event("task.updated", "t1", "u_vic", { fields: ["title"] }), event("task.created", "t2", "u_vic")],
      notifications: [{ id: "n1", kind: "task_assigned", assignee: "user:u_asha", body: "x", title: "One", taskId: "t1", sender: "Ben", workspaceId: "w1", projectId: "p1", createdAt: NEW, readAt: null }, { id: "n2", kind: "task_assigned", assignee: "user:u_asha", body: "x", title: "Two", taskId: "t2", sender: "Vic", workspaceId: "w1", projectId: "p1", createdAt: NEW, readAt: null }],
    });
    for (const key of ["both", "vics"]) {
      const c = p.channel(discussionTitle(APP, key), ["u_asha"]);
      if (key === "both") p.say(c, "u_ben", "Mine", { at: NEW - 5 });
      p.say(c, "u_vic", "Not his", { at: NEW });
    }
    const r = await run(p, { person: "ben" });
    expect(r.person).toBe("Ben");
    expect(r.discussions.map((d: Out) => [d.key, d.notOpened ?? false, (d.messages ?? []).map((m: Out) => m.text)])).toEqual([["both", false, ["Mine"]], ["bens", true, []], ["gave", true, []]]);
    expect(r.discussions[2].handedOver).toMatchObject({ to: "Vic", from: "Ben" });
    expect(r.shelf.map((s: Out) => s.key)).toEqual(["b"]);
    expect(r.tasks.map((t: Out) => [t.id, t.did.map((d: Out) => `${d.who} ${d.what}`)])).toEqual([["t1", ["Ben moved it from To do to Doing"]]]);
    expect(r.forYou.map((n: Out) => n.title)).toEqual(["One"]);
    // Vic wrote last in one Asha never opened: Ben may have written there before him, and nobody can say.
    expect(r.gaps).toEqual([expect.stringMatching(/^One more discussion has new messages this person has not opened.*whether Ben wrote there too is not known/)]);
    expect(p.sent, "looking changes nothing").toEqual([]);
    expect((await failed(run(p, { person: "Sam" }))).message).toMatch(/2 people here are called Sam: sam@acme\.test, sam2@acme\.test/);
    expect((await failed(run(p, { person: "Zed" }))).code).toBe("not_found");
    expect((await run(p, { person: "sam@acme.test" })).gaps).toContainEqual(expect.stringMatching(/More than one person here is called Sam/));
    const mine = await run(fakePortal({ items: [talk("a", { last: me })], shelf: [onShelf("m", { by: me }), onShelf("b")], events: [event("task.commented", "t1", "u_asha"), event("task.commented", "t1", "u_ben")], board: { tasks: [task("t1", { updatedAt: NEW })] } }), { person: "me" });
    expect(mine).toMatchObject({ person: "You", forYou: [], discussions: [{ key: "a", lastBy: "You" }], shelf: [{ key: "m", keptBy: "You" }], tasks: [{ id: "t1", did: [{ who: "You", what: "commented on it" }] }] });
  });

  it("looks further for one person than it lists, and says where it stopped", async () => {
    const vic = { id: "u_vic", name: "Vic" }, keys = Array.from({ length: 33 }, (_, i) => `k${i}`);
    // Ben wrote in the older ones only: past the ten that everyone's recap reads.
    const p = fakePortal({ items: keys.map((k, i) => talk(k, { lastAt: NEW - i, ...(i < 15 ? { last: vic } : {}) })) });
    keys.forEach((k, i) => { p.say(p.channel(discussionTitle(APP, k), ["u_asha"]), i < 15 ? "u_vic" : "u_ben", "Hi", { at: NEW - i }); });
    const r = await run(p, { person: "Ben" });
    expect([r.discussions.length, r.discussions[0].key, r.more]).toEqual([10, "k15", { discussions: 5 }]);
    expect(r.gaps).toEqual(["Only the 30 newest discussions were looked through; 3 more changed since then."]);
  });

  it("gives the rest when one part cannot be read, and fails when none can", async () => {
    const no = { status: 503, code: "upstream_error", message: "Try later." };
    const r = await run(fakePortal({ shelf: [onShelf("a")], refuse: { "projects/p1/board": no, "orgs/o1/events": no } }));
    expect(r).toMatchObject({ tasks: [], gaps: ["The task board could not be read: Try later."] });
    expect(r.shelf).toHaveLength(1);
    const out = { status: 403, code: "forbidden", message: "You are not in this project." };
    expect(await failed(run(fakePortal({ refuse: { "/core/": out, "projects/p1": out, "/notifications": out, "/conversations": out } })))).toMatchObject({ code: "forbidden", message: "You are not in this project." });
    expect((await failed(run(fakePortal({}), {}, { context: { workspace: "local:ws_1" } }))).message).toMatch(/personal workspace/);
  });
});

describe("what changed in the apps", () => {
  const at = new Date(NEW).toISOString();
  it("says who did what to which item, the newest first, without the person's own", async () => {
    const p = fakePortal({ activity: [did("a", "u_ben", ["added 3 shapes", "added a frame"]), did("old", "u_ben", ["added a shape"], OLD), did("b", "u_vic", []), did("a", "u_vic", ["moved a frame"]), did("mine", "u_asha", ["added a shape"])] });
    const r = await run(p);
    expect(r.changes).toEqual([
      { app: APP, key: "a", title: "Board a", link: link("a"), at, did: [{ who: "Vic", what: "moved a frame", at }, { who: "Ben", what: "added 3 shapes and added a frame", at }] },
      { app: APP, key: "b", title: "Board b", link: link("b"), at, did: [{ who: "Vic", what: "changed it", at }] },
    ]);
    expect(r.gaps).toEqual([]);
    expect((await run(p, { person: "Ben" })).changes.map((c: Out) => [c.key, c.did.length])).toEqual([["a", 1]]);
    expect((await run(p, { person: "me" })).changes).toMatchObject([{ key: "mine", did: [{ who: "You" }] }]);
    expect(p.sent).toEqual([]);
  });
  it("leaves out what the recap says already, and an entry that names somebody else than wrote it", async () => {
    const ben = { id: "u_ben", name: "Ben" };
    const forged = did("x", "u_vic", ["deleted it all"]);
    const p = fakePortal({
      items: [talk("h", { lastAt: OLD, with: { to: { id: "u_asha", name: "Asha" }, by: ben, at: NEW } }), talk("r", { lastAt: OLD, resolved: { by: ben, at: NEW } })], shelf: [onShelf("s")],
      activity: [did("h", "u_ben", ["handed it to Asha"]), did("r", "u_ben", ["resolved its discussion", "added a shape"]), did("s", "u_ben", ["put it on the team shelf"]), did("gone", "u_ben", ["put it on the team shelf"]), [forged[0], forged[1], "u_ben", NEW]],
    });
    // What was taken off the shelf since is nowhere else in the answer.
    expect((await run(p)).changes.map((c: Out) => [c.key, c.did[0].what])).toEqual([["gone", "put it on the team shelf"], ["r", "added a shape"]]);
  });
  it("counts what does not fit, says when older ones are gone, and is one part that may fail", async () => {
    const r = await run(fakePortal({ activity: Array.from({ length: 180 }, (_, i) => did(`k${i}`, "u_ben", [])) }));
    expect([r.changes.length, r.more]).toEqual([30, { changes: 150 }]);
    expect(r.gaps).toEqual([expect.stringMatching(/only the newest changes to items/)]);
    const no = { status: 503, code: "upstream_error", message: "Try later." };
    expect(await run(fakePortal({ refuse: { "core/activity": no } }))).toMatchObject({ changes: [], gaps: ["What changed in the apps could not be read: Try later."] });
  });
});

describe("what was decided", () => {
  const decided = (by: { id: string; name: string }, at: number, text: string) => ({ id: `m_${text.length}`, seq: 1, text, by, at });
  const BEN = { id: "u_ben", name: "Ben" }, ME = { id: "u_asha", name: "Asha" };
  it("is news on its own, also in a discussion that was never opened, and by whom it was marked", async () => {
    const p = fakePortal({ items: [talk("a", { lastAt: OLD, decided: [decided(BEN, NEW, "Friday"), decided(ME, NEW, "Mine"), decided(BEN, OLD, "Old")] }), talk("b", { lastAt: OLD, decided: [decided(ME, NEW, "Mine too")] })] });
    expect((await run(p)).discussions).toEqual([{ app: APP, key: "a", title: "Board a", link: link("a"), lastBy: "Ben", lastAt: new Date(OLD).toISOString(), notOpened: true, decided: [{ text: "Friday", decidedBy: "Ben", at: new Date(NEW).toISOString(), seq: 1 }] }]);
    expect((await run(p, { person: "me" })).discussions.map((d: Out) => d.decided.map((x: Out) => x.text))).toEqual([["Mine"], ["Mine too"]]);
  });
});
