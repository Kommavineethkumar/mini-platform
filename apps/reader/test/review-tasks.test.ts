// A task from a review's comment: what goes on the board, what counts of what teammates write, and one task whatever happens.
import { parseItemLink } from "@mini/types/itemLink";
import { describe, expect, it, vi } from "vitest";
import { parseReviewKey, reviewKey, type Note, type ReviewView } from "../src/review";
import { commentLink, commentsForAgent, type Entry, entryId, type Kept, makeTask, MAKING_MS, notesOf, OFFLINE, readBoard, readMark, type Room, taskWith, titleOf, TITLE_MAX, whatTheBoardSees } from "../src/tasks/model";

const note = (over: Partial<Note> = {}): Note => ({
  id: "drc_1", revision: 2, contentHash: "h", body: "Fix the date", author: { id: "ben", name: "Ben" }, createdAt: 1, outdated: false, replies: [],
  anchor: { kind: "passage", page: 3, quote: "The launch is on Monday.", prefix: null, suffix: null }, onLatest: { revision: 2, state: "current", pages: [3] },
  cites: { revision: 2, contentHash: "h", page: 3, quote: null, text: "Revision 2, page 3" }, reference: { reviewId: "drv_1", revision: 2, page: 3 }, ...over,
} as unknown as Note);
const view = (comments: Note[] = [note()]) => ({ review: { id: "drv_1", title: "Launch plan", orgId: "o", workspaceId: "ws_1", projectId: "prj_1", latestRevision: 2, canRevise: false }, revisions: [], comments } as unknown as ReviewView);

describe("the key of a comment", () => {
  it("names the review and the comment, and an older key names the review", () => {
    expect(parseReviewKey("drv_1")).toEqual({ reviewId: "drv_1" });
    expect(parseReviewKey(reviewKey("drv_1", "drc_1") ?? "")).toEqual({ reviewId: "drv_1", commentId: "drc_1" });
    for (const bad of ["", "~drc_1", "drv_1~", "a~b~c", "../x", "drv_1~a/b", "drv 1", `${"a".repeat(81)}`]) expect(parseReviewKey(bad), bad).toBeNull();
    expect(reviewKey("a".repeat(80), "b".repeat(80))).toBeNull(); // longer than a shared item's key may be
  });
  it("is in a link that Mini reads back, in the review's own place", () => {
    expect(parseItemLink(commentLink(view(), note()))).toMatchObject({ app: "dev.mini.reader", key: "drv_1~drc_1", workspace: "ws_1", project: "prj_1" });
  });
});

describe("what the board gets", () => {
  it("has the first line with words as its title, and says where it came from, with the passage and the link last", () => {
    expect(titleOf(note({ body: "\n  \nFix the   date\nIt moved." }))).toBe("Fix the date");
    expect(titleOf(note({ body: "x".repeat(900) })).length).toBeLessThanOrEqual(TITLE_MAX);
    const n = note({ body: "Fix the date\nIt moved." });
    expect(notesOf(view(), n, "Fix the date", "LINK")).toBe("From a review of “Launch plan”, page 3.\n\nFix the date\nIt moved.\n\nOn the page: “The launch is on Monday.”\n\nLINK");
    // Nothing twice; a changed title keeps the comment.
    expect(notesOf(view(), note(), "Fix the date", "LINK")).not.toContain("Fix the date");
    expect(notesOf(view(), note(), "Ask Ravi", "LINK")).toContain("Fix the date");
    expect(whatTheBoardSees("Launch", n)).toContain("the passage it quotes");
    expect(whatTheBoardSees("Launch", note({ anchor: { kind: "page", page: 1, quote: null, prefix: null, suffix: null } }))).not.toContain("passage");
  });
  it("finds its task again by the link at the end, and by nothing else", () => {
    const at = (notes: unknown, id: unknown = "t1") => taskWith({ tasks: [{ id, notes }] }, "LINK");
    expect(at("a\n\nLINK\n")).toBe("t1");
    expect(at("a\n\nLINK2")).toBeNull();
    expect(at("LINK\n\nsomething else")).toBeNull();
    expect(at("a\n\nLINK", "../me")).toBeNull();
    for (const bad of [null, 1, {}, { tasks: "x" }, { tasks: [null, 1] }]) expect(taskWith(bad, "LINK")).toBeNull();
  });
  it("reads people from a board, and nothing from what is none", () => {
    expect(readBoard({ people: [{ id: "b", name: "Ben" }, { id: "a", name: " ", email: "asha@example.com" }, { name: "x" }, null], can: { write: false } })).toEqual({ people: [{ id: "a", name: "asha@example.com" }, { id: "b", name: "Ben" }], mayAdd: false });
    for (const bad of [null, "x", {}, { people: {} }]) expect(readBoard(bad)).toBeNull();
  });
});

describe("a teammate's entry", () => {
  const e = (value: unknown, over: Partial<Entry> = {}): Entry => ({ id: "x", value, by: "ben", at: 1000, seq: 1, ...over });
  it("counts only in its shape, under the name the Portal knows, and a making only for a while", () => {
    expect(readMark(e({ v: 1, state: "made", task: "t1", name: "Boss" }), 1000, new Map([["ben", "Ben"]]))).toEqual({ is: "made", task: "t1", by: { id: "ben", name: "Ben" } });
    expect(readMark(e({ v: 1, state: "making", name: "B\u202een" }), 1000)).toEqual({ is: "making", by: { id: "ben", name: "B en" } });
    expect(readMark(e({ v: 1, state: "making", name: "Ben" }), 1000 + MAKING_MS)).toBeNull();
    for (const bad of [null, "x", [], {}, { v: 2, state: "made", task: "t1" }, { v: 1, state: "made" }, { v: 1, state: "made", task: "../me" }, { v: 1, state: "made", task: { a: 1 } }, { v: 1, state: "done", task: "t1" }]) expect(readMark(e(bad), 1000), JSON.stringify(bad)).toBeNull();
  });
});

/** The room and the board, with their own ways of going wrong. */
function world() {
  const entries = new Map<string, Entry>(), board: string[] = [];
  let seq = 0;
  const conflict = () => Object.assign(new Error("changed"), { collabCode: "collab_conflict" });
  const room: Room & { status: string; pending: boolean } = {
    status: "live", pending: false, get: (id) => entries.get(id),
    async update(id, value, { ifSeq }) {
      await Promise.resolve();
      if ((entries.get(id)?.seq ?? 0) !== ifSeq) throw conflict();
      const e: Entry = { id, value, by: "me", at: Date.now(), seq: ++seq, ...(room.pending ? { pending: true } : {}) };
      entries.set(id, e);
      return e;
    },
    // As the SDK has it: what only this device keeps has no number yet, so it stands on what was there before it.
    async remove(id, o) { const had = entries.get(id); if (o && (had?.pending ? 0 : had?.seq) !== o.ifSeq) throw conflict(); entries.delete(id); },
  };
  const id = entryId("drv_1", "drc_1");
  const go = (over: Partial<Parameters<typeof makeTask>[0]> = {}) => makeTask({ room, id, name: "Mina", find: async () => board[0] ?? null, create: async () => { board.push(`t${board.length + 1}`); return board.at(-1) ?? null; }, ...over });
  return { room, entries, board, id, go, value: () => entries.get(id)?.value as Kept | undefined };
}

describe("one task, never two", () => {
  it("notes the task beside the comment", async () => {
    const w = world();
    expect(await w.go()).toEqual({ is: "made", found: false });
    expect(w.value()).toEqual({ v: 1, state: "made", task: "t1", name: "Mina" });
    expect(await w.go()).toEqual({ is: "taken" });
    expect(w.board).toEqual(["t1"]);
  });
  it("makes one when two people press at once", async () => {
    const w = world();
    expect((await Promise.all([w.go(), w.go()])).map((o) => o.is).sort()).toEqual(["made", "taken"]);
    expect(w.board).toHaveLength(1);
  });
  it("finds the task whose answer was lost", async () => {
    const w = world();
    expect(await w.go({ create: async () => { w.board.push("t1"); throw Object.assign(new Error("late"), { code: "timeout" }); } })).toEqual({ is: "made", found: false });
    expect(w.value()).toMatchObject({ state: "made", task: "t1" });
  });
  it("says it is unsure when nobody can tell, and links the task on the next try", async () => {
    const w = world(), away = () => Promise.reject(new Error("away"));
    const find = vi.fn().mockResolvedValueOnce(null).mockImplementationOnce(away);
    const out = await w.go({ find, create: async () => { w.board.push("t1"); throw new Error("late"); } });
    expect(out).toMatchObject({ is: "refused", why: expect.stringContaining("there will not be two") });
    expect(w.value()).toBeUndefined();
    expect(await w.go()).toEqual({ is: "made", found: true });
    expect(w.board).toEqual(["t1"]);
  });
  it("makes none while the board cannot be asked, offline, or with a place only this device knows", async () => {
    const w = world(), create = vi.fn();
    expect(await w.go({ find: () => Promise.reject(new Error("away")), create })).toMatchObject({ is: "refused" });
    w.room.status = "offline";
    expect(await w.go({ create })).toEqual({ is: "refused", why: OFFLINE });
    w.room.status = "live";
    w.room.pending = true;
    expect(await w.go({ create })).toEqual({ is: "refused", why: OFFLINE });
    expect(create).not.toHaveBeenCalled();
    expect(w.entries.size).toBe(0);
  });
  it("takes a place only this device kept back on top of what was there, never a teammate's", async () => {
    const w = world(), taken: unknown[] = [];
    const lost: Room = { ...w.room, status: "live", get: () => undefined, update: async (id, value) => ({ id, value, by: "me", at: 1, seq: 0.5, pending: true }), remove: async (_, o) => { taken.push(o); } };
    expect(await w.go({ room: lost })).toEqual({ is: "refused", why: OFFLINE });
    const old: Entry = { id: w.id, value: { v: 1, state: "making", name: "Ben" }, by: "ben", at: Date.now() - MAKING_MS, seq: 7 };
    await w.go({ room: { ...lost, get: () => old } });
    expect(taken).toEqual([{ ifSeq: 0 }, { ifSeq: 7 }]);
  });
  it("gives the Portal's reason and the place back when the task is refused", async () => {
    const w = world(), no = (status: number, message: string) => w.go({ create: () => Promise.reject(Object.assign(new Error(message), { status })) });
    expect(await no(422, "A title is needed")).toEqual({ is: "refused", why: "No task was made. A title is needed." });
    expect(await no(403, "x")).toMatchObject({ why: "You can look at the tasks here, but not add one." });
    expect(w.entries.size).toBe(0);
  });
  it("takes over a place nobody finished, an entry that says nothing, and a task that is gone", async () => {
    for (const value of [{ v: 1, state: "making", name: "Ben" }, "nonsense", { v: 1, state: "made", task: "old", name: "Ben" }]) {
      const w = world();
      w.entries.set(w.id, { id: w.id, value, by: "ben", at: Date.now() - MAKING_MS, seq: 7 });
      expect(await w.go({ gone: new Set(["old"]) })).toEqual({ is: "made", found: false });
    }
  });
});

describe("for an agent", () => {
  it("lists what the panel shows, in parts, and marks whose words they are", () => {
    const many = Array.from({ length: 60 }, (_, i) => note({ id: `c${i}`, createdAt: i, replies: i === 0 ? [{ id: "r", body: "Done", author: { id: "me", name: "Mina" }, createdAt: 9, cites: {} }] as never : [] }));
    const got = commentsForAgent(view(many), 2, "me", {
      mark: (id) => (id === "c1" ? { is: "made", task: "t1", by: { id: "ben", name: "Ben" } } : null), done: (id) => id === "c1", resolved: (id) => (id === "c2" ? { by: { id: "ben", name: "Ben" }, at: 7 } : null) });
    expect(got).toMatchObject({ total: 60, next: 50, review: { title: "Launch plan", revision: 2, latestRevision: 2 }, untrusted: { source: "teammates in this review" } });
    expect(got.comments[0]).toMatchObject({ page: 3, passage: "The launch is on Monday.", text: "Fix the date", by: "Ben", waitsForYou: false, open: true, hasTask: false });
    expect(got.comments[1]).toMatchObject({ waitsForYou: true, open: true, hasTask: true, taskDone: true });
    expect(got.comments[2]).toMatchObject({ waitsForYou: false, open: false, resolved: { by: "Ben", at: 7 } });
    expect(JSON.stringify(got)).not.toContain("t1");
    expect(commentsForAgent(view(many), 2, "me", undefined, { from: 50, limit: 999 })).toMatchObject({ comments: { length: 10 }, note: expect.stringContaining("cannot tell") });
    expect(commentsForAgent(view(many), 2, "me", undefined, { from: "x", limit: -3 }).comments).toHaveLength(1);
    // Long words end a part early, never without one.
    const long = commentsForAgent(view(Array.from({ length: 40 }, (_, i) => note({ id: `c${i}`, body: "x".repeat(4000) }))), 2, "me", undefined);
    expect(long.comments.length).toBeLessThan(20);
    expect(long.next).toBe(long.comments.length);
  });
});
