// The rules of the welcome for someone new to a team's place: who is new, whom to name, and what to do first.
import { describe, expect, it } from "vitest";
import { JOINED_LATELY_MS, WELCOME_MS, begin, faces, greeted, isNews, known, parseBoard, parseBook, thingsFirst, welcomeWaits, type BoardTask, type Member } from "./newHere";

const NOW = 1_800_000_000_000, DAY = 864e5;

describe("where Mini starts for someone new", () => {
  const tree = (active: object) => ({ active: { account: "acc", org: "org", workspace: "ws", ...active }, accounts: [{ id: "acc", portalUrl: "", user: { id: "me", name: "Me", email: "" }, orgs: [] }] });
  const at = (m: object) => parseBook({ "acc|me": { known: [], since: {}, ...m } }), W = "w:acc/org/ws", P = "j:acc/org/ws/p1";
  const waits = (book: ReturnType<typeof at>, active: object = {}, now = 2000) => welcomeWaits(book, tree(active), now);
  it("is their welcome while it is up in the place in front, and nowhere else", () => {
    const up = at({ since: { [W]: 1000 } });
    expect([waits(up), waits(up, { project: "p1" }), waits(at({ since: { [P]: 1000 } }), { project: "p1" })]).toEqual([true, false, true]);
    // Done with, over after three days, never shown yet, somebody else's, in a workspace of their own, or with nobody signed in.
    expect([waits(at({ known: [W], since: { [W]: 1000 } })), waits(up, {}, 1000 + WELCOME_MS), waits(at({})), waits(parseBook({ "acc|you": { known: [], since: { [W]: 1000 } } })), waits(up, { account: undefined }), welcomeWaits(up, null, 2000)]).toEqual(Array(6).fill(false));
  });
});

describe("who is new", () => {
  it("is someone who joined lately, in all of it", () => {
    const m = begin(["w:a", "j:a"], NOW - 2 * DAY, NOW);
    expect(isNews(m, "w:a", NOW)).toBe(true);
    expect(isNews(m, "j:a", NOW)).toBe(true);
  });
  it("is nobody who has been here for long, except in a place they are added to later", () => {
    for (const at of [NOW - JOINED_LATELY_MS, null]) {
      const m = begin(["w:a", "j:a"], at, NOW);
      expect(isNews(m, "w:a", NOW)).toBe(false);
      expect(isNews(m, "j:new", NOW)).toBe(true);
    }
  });
  it("is over once it is said, or three days after it was first shown", () => {
    const m = greeted(begin([], NOW, NOW), "w:a", NOW);
    expect(greeted(m, "w:a", NOW + DAY)).toBe(m);
    expect(isNews(m, "w:a", NOW + WELCOME_MS - 1)).toBe(true);
    expect(isNews(m, "w:a", NOW + WELCOME_MS)).toBe(false);
    const done = known(m, "w:a");
    expect(isNews(done, "w:a", NOW)).toBe(false);
    expect(done.since).toEqual({});
  });
  it("reads what is stored on this computer with care", () => {
    expect(parseBook(null)).toEqual({});
    expect(parseBook({ a: 1, b: { known: "x" }, c: { known: ["w:a", 3], since: { "w:b": 5, "w:c": "soon" } } })).toEqual({ c: { known: ["w:a"], since: { "w:b": 5 } } });
  });
});

describe("whom to name", () => {
  const p = (userId: string, role = "member", name = userId): Member => ({ userId, name, role });
  it("puts who leads it first, then who is here, then who looks after it, and leaves the reader out", () => {
    const f = faces([p("zed"), p("ada"), p("me"), p("boss", "admin"), p("lead"), p("here")], "me", "lead", new Set(["here"]));
    expect(f.shown.map((x) => x.id)).toEqual(["lead", "here", "boss", "ada", "zed"]);
    expect(f.shown.map((x) => x.word)).toEqual(["Leads it", undefined, "Looks after it", undefined, undefined]);
    expect(f.more).toBe(0);
  });
  it("names five of a crowd, and never says 'and 1 more'", () => {
    const many = (n: number) => faces(Array.from({ length: n }, (_, i) => p(`u${i}`)), "me", null, new Set());
    expect([many(6).shown.length, many(6).more]).toEqual([6, 0]);
    expect([many(7).shown.length, many(7).more]).toEqual([5, 2]);
  });
});

describe("what to do first", () => {
  const t = (id: string, over: Partial<BoardTask> = {}): BoardTask => ({ id, title: id, column: "todo", due: null, assignee: null, ...over });
  const day = (k: string) => k;
  const shelf = [{ id: "s1", title: "Brief", note: "read this" }, { id: "s2", title: "Plan" }, { id: "s3", title: "Third" }];
  it("is a task that is already theirs, the soonest first, then the shelf", () => {
    const board = { done: "done", tasks: [t("later", { assignee: "user:me", due: "2027-02-01" }), t("soon", { assignee: "user:me", due: "2027-01-02" }), t("old", { assignee: "user:me", column: "done", due: "2026-01-01" }), t("bot", { assignee: "bot:me/x" })] };
    const things = thingsFirst(board, shelf, "me", true, day);
    expect(things.map((x) => x.title)).toEqual(["soon", "Brief", "Plan"]);
    expect(things.map((x) => x.sub)).toEqual(["Yours, due 2027-01-02", "On the team shelf: read this", "On the team shelf"]);
  });
  it("is what the team keeps when no task is theirs, with one task that nobody has", () => {
    const board = { done: "done", tasks: [t("free", { due: "2027-01-05" }), t("sooner", { due: "2027-01-01", assignee: "user:asha" })] };
    expect(thingsFirst(board, shelf.slice(0, 1), "me", true, day).map((x) => x.sub)).toEqual(["On the team shelf: read this", "Nobody has this yet, due 2027-01-05"]);
    expect(thingsFirst(board, [], "me", false, day)).toEqual([]);
  });
  it("reads the board as somebody else's word", () => {
    expect(parseBoard({ board: { columns: [{ id: "todo" }, { id: "ok" }] }, tasks: [{ id: "a", title: "A", column: "todo", due: 5 }, { id: "b" }, null] })).toEqual({ done: "ok", first: "todo", tasks: [{ id: "a", title: "A", column: "todo", due: null, assignee: null }] });
    expect(parseBoard({ board: { columns: [{ id: "a" }], reviewWorkflow: { doneColumn: "z" } } }).done).toBe("z");
    expect(parseBoard("no")).toEqual({ tasks: [], done: null });
  });
});
