// Resolving a comment of a review: how an entry is read, what the panel lists, and two people at once.
import { describe, expect, it } from "vitest";
import type { Entry } from "../src/tasks/model";
import { doneOnBoard, type DoneRoom, openWords, readState, settle, sortOut, whenWords } from "../src/tasks/resolve";
import { indexMarks, markWords, withResolved } from "../src/reviewMarks/marks";
import type { Note, ReviewView } from "../src/review";

const reply = (name: string, createdAt: number) => ({ id: name, body: "x", author: { id: name.toLowerCase(), name }, createdAt, cites: {} }) as unknown as Note["replies"][number];
const said = (n: number) => ({ replies: Array.from({ length: n }, (_, i) => reply("Asha", i + 1)) });
const entry = (value: unknown, over: Partial<Entry> = {}): Entry => ({ id: "x", value, by: "ben", at: 1000, seq: 1, ...over });
const done = (replies: unknown = 0, name: unknown = "Boss") => ({ v: 1, state: "resolved", name, replies });

describe("an entry", () => {
  it("resolves a comment under the name the Portal knows", () => {
    expect(readState(entry(done()), said(0), new Map([["ben", "Ben"]]))).toEqual({ is: "resolved", by: { id: "ben", name: "Ben" }, at: 1000 });
    expect(readState(entry(done(2)), said(2))).toMatchObject({ is: "resolved" });
    expect(readState(entry(done(3)), said(2))).toMatchObject({ is: "resolved" }); // an answer this window has not read yet
  });
  it("is over with the first answer whoever resolved it had not seen", () => {
    expect(readState(entry(done(1)), { replies: [reply("Asha", 1), reply("Chen", 2), reply("Ben", 3)] })).toEqual({ is: "again", reply: "Chen" });
    // One that claims to have seen what came later.
    expect(readState(entry(done(99)), { replies: [reply("Asha", 999), reply("Chen", 1001)] })).toEqual({ is: "again", reply: "Chen" });
  });
  it("counts only in its shape", () => {
    for (const bad of [null, "x", [], {}, { ...done(), v: 2 }, { ...done(), state: "made" }, done(-1), done("0"), done(0.5), done(null), done(Number.MAX_VALUE)]) expect(readState(entry(bad), said(0)), JSON.stringify(bad)).toBeNull();
    expect(readState(entry(done(), { by: "" }), said(0))).toBeNull();
    expect(readState(undefined, said(0))).toBeNull();
    expect(readState(entry(done(0, "B\u202een")), said(0))).toMatchObject({ by: { name: "B en" } });
  });
});

describe("what is listed", () => {
  const notes = ["a", "b", "c", "d"].map((id) => ({ id })), ids = (l: { id: string }[]) => l.map((n) => n.id).join("");
  const sorted = (show: "open" | "all" | "untasked", kept = "") => { const s = sortOut(notes, show, { resolved: (id) => "bd".includes(id), tasked: (id) => id === "a", kept: (id) => id === kept }); return [ids(s.listed), ids(s.folded)]; };
  it("folds the resolved ones, shows all in their places, or leaves out those with a task", () => {
    expect(sorted("open")).toEqual(["ac", "bd"]);
    expect(sorted("all")).toEqual(["abcd", ""]);
    expect(sorted("untasked")).toEqual(["c", ""]);
    expect(sorted("open", "b")).toEqual(["abc", "d"]); // in use here
    expect(sorted("untasked", "a")).toEqual(["ac", ""]);
  });
  it("says it in words", () => {
    expect([openWords(0), openWords(3)]).toEqual(["No open comments.", "3 open"]);
    const at = new Date(2026, 11, 24, 10, 42).getTime();
    expect(whenWords(at, at + 1000)).toMatch(/10[:.]42/);
    expect(whenWords(at, at + 86_400_000)).toBe(new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
    expect(whenWords(at, at + 30 * 86_400_000)).toContain("2026");
  });
});

describe("the marks on the page", () => {
  const n = (id: string, page: number) => ({ id, revision: 1, contentHash: "h", author: { name: "Ben" }, anchor: { kind: "page", page } });
  const index = indexMarks({ comments: [n("a", 1), n("b", 1), n("c", 2)] } as unknown as ReviewView, 1, "h", [], 2);
  it("go with their last open comment, and the others keep their numbers", () => {
    expect(withResolved(index, new Set(), false)).toBe(index);
    expect(withResolved(index, new Set(["a"]), false).page(1)).toHaveLength(1); // one of two on that mark
    for (const all of [false, true]) expect(withResolved(index, new Set(["a"]), all).page(1)[0]).toMatchObject({ n: 1, notes: [{ id: "b" }] }); // and it counts the open one
    const quiet = withResolved(index, new Set(["a", "b"]), false), shown = withResolved(index, new Set(["a", "b"]), true);
    expect(quiet.page(1)).toEqual([]);
    expect(quiet.page(2)[0]).toMatchObject({ n: 2 });
    expect(quiet.of("a")).toMatchObject({ n: 1 }); // the panel's own number
    expect(shown.page(1)[0]).toMatchObject({ n: 1, resolved: true });
    expect(markWords(shown.page(1)[0] as never)).toBe("Mark 1, 2 comments from Ben on page 1, resolved");
  });
});

describe("the board", () => {
  const tasks = [{ id: "t1", column: "done" }, { id: "t2", column: "todo" }, { id: "t3", column: "shipped" }, null, { id: 4, column: "done" }];
  it("says what is done by its own Done column", () => {
    const columns = [{ id: "todo" }, { id: "done" }, { id: "shipped" }];
    expect([...doneOnBoard({ board: { columns }, tasks }) ?? []]).toEqual(["t3"]);
    expect([...doneOnBoard({ board: { columns, reviewWorkflow: { doneColumn: "done" } }, tasks }) ?? []]).toEqual(["t1"]);
    expect([...doneOnBoard({ board: { columns, reviewWorkflow: { doneColumn: "gone" } }, tasks }) ?? []]).toEqual(["t3"]);
    for (const bad of [null, "x", {}, { board: {} }, { board: { columns: [] }, tasks }, { board: { columns }, tasks: {} }]) expect(doneOnBoard(bad)).toBeNull();
  });
});

describe("resolving", () => {
  const world = (over: Partial<DoneRoom> = {}) => {
    const kept = new Map<string, Entry>();
    let seq = 0, status = "live";
    const check = (id: string, ifSeq?: number) => { if (ifSeq !== undefined && (kept.get(id)?.seq ?? 0) !== ifSeq) throw Object.assign(new Error("x"), { collabCode: "collab_conflict" }); };
    const put = (value: unknown, by: string) => { const e = { id: "x", value, by, at: 1000, seq: ++seq }; kept.set("x", e); return e; };
    const room: DoneRoom = { get status() { return status; }, get: (id) => kept.get(id), update: async (id, value, o) => { check(id, o.ifSeq); return put(value, "asha"); }, remove: async (id, o) => { check(id, o?.ifSeq); kept.delete(id); }, ...over };
    return { room, kept, put, to: (s: string) => { status = s; }, go: (resolve: boolean, replies = 0) => settle({ room, id: "x", note: said(replies), name: "Asha", resolve }) };
  };
  it("writes how many answers were seen, over an entry that no longer counts too, and takes it out again", async () => {
    const w = world();
    expect(await w.go(true, 2)).toEqual({ is: "done" });
    expect(w.kept.get("x")?.value).toEqual({ v: 1, state: "resolved", name: "Asha", replies: 2 });
    expect(await w.go(true, 3)).toEqual({ is: "done" }); // answered since
    expect(w.kept.get("x")?.value).toMatchObject({ replies: 3 });
    expect(await w.go(false, 3)).toEqual({ is: "done" });
    expect(w.kept.size).toBe(0);
  });
  it("leaves a teammate's as it is when this one could not be sent, and takes it back only on top of what it was put on", async () => {
    const w = world(), taken: unknown[] = [];
    const lost: DoneRoom = { ...w.room, status: "live", update: async (id, value) => ({ id, value, by: "asha", at: 1, seq: 0.5, pending: true }), remove: async (_, o) => { taken.push(o); } };
    expect(await settle({ room: lost, id: "x", note: said(0), name: "Asha", resolve: true })).toMatchObject({ is: "refused" });
    expect(taken).toEqual([{ ifSeq: 0 }]);
  });
  it("lets the first of two win, and says whose it was", async () => {
    const w = world();
    const first = { ...w.room, get: () => undefined }; // what this window still sees
    w.put(done(0, "Ben"), "ben");
    let looks = 0;
    const late: DoneRoom = { ...first, status: "live", get: (id) => (looks++ < 2 ? undefined : w.kept.get(id)) };
    expect(await settle({ room: late, id: "x", note: said(0), name: "Asha", resolve: true })).toEqual({ is: "done", first: { id: "ben", name: "Ben" } });
    expect(w.kept.get("x")?.by).toBe("ben");
  });
  it("changes nothing offline, and leaves nothing behind to be sent later", async () => {
    const w = world();
    w.to("offline");
    expect(await w.go(true)).toEqual({ is: "refused", why: "You are offline. You can resolve this comment when you are back online." });
    // The room only learns it from the write itself.
    const gone: string[] = [];
    const p = world({ update: async () => ({ ...entry(done()), pending: true }), remove: async (id) => { gone.push(id); } });
    expect(await p.go(true)).toMatchObject({ is: "refused", why: expect.stringContaining("You are offline.") });
    expect(gone).toEqual(["x"]);
    const r = world({ writeNow: async () => { throw Object.assign(new Error("x"), { collabCode: "collab_offline" }); } });
    r.put(done(), "ben");
    expect(await r.go(false)).toEqual({ is: "refused", why: "You are offline. You can reopen this comment when you are back online." });
    expect(r.kept.size).toBe(1);
  });
  it.each([["collab_full", "as many of these as it can hold"], ["collab_forbidden", "not resolve them"], ["", "That did not go through. Try again."]])("says why not: %s", async (collabCode, words) => {
    const w = world({ update: async () => { throw Object.assign(new Error("x"), { collabCode }); } });
    expect(await w.go(true)).toMatchObject({ is: "refused", why: expect.stringContaining(words) });
  });
});
