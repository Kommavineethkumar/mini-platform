// A task of a handoff on the team's Board: made once whoever presses, never for a second person, and nothing said of it that the Board did not say.
import { describe, expect, it } from "vitest";
import { BOARD_TITLE, boardTask, forBoard, MAKING_MS, readHandoffs, stillOpen, takeKey, withBoard, type HandoffContent, type RoomEntry, type TeamHandoff } from "../src/core/teamHandoff";
import { handoffToHear } from "../src/core/listenNew";
import { boardOf, readBoard, type Board } from "../src/session/handoffBoard";
import { openHandoffTeam, type HandoffTeam } from "../src/session/handoffTeam";
import { portal, scopeOf } from "./teamRoom";

const CONTENT: HandoffContent = { title: "Friday notes", summary: [], questions: [], tasks: [{ id: "t1", text: "Write the runbook", for: "Priya Rao", forId: "usr_priya" }, { id: "t2", text: "Book the room" }] };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

/** One Board for everybody, with Board's own answers. */
function theBoard() {
  const tasks: { id: string; title: string; notes: string; assignee?: string; columnId: string }[] = [];
  const b = {
    tasks, made: 0, fail: null as null | { code: string; stored?: boolean }, down: false, wait: null as null | Promise<void>,
    for: (who: string): Board => boardOf({ call: async (action: string, input: Record<string, string>) => {
      if (b.down) throw Object.assign(new Error("down"), { code: "network_error" });
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: structuredClone(tasks) };
      b.made++;
      await b.wait;
      if (b.fail && !b.fail.stored) throw Object.assign(new Error("no"), b.fail);
      const task = { id: `tsk_${tasks.length + 1}`, title: input.title, notes: input.notes, ...(input.assignee ? { assignee: input.assignee } : {}), columnId: "todo" };
      tasks.push(task);
      if (b.fail) throw Object.assign(new Error("no"), b.fail);
      return { task };
    } } as never, scopeOf(who)),
  };
  return b;
}
const open = async (net: ReturnType<typeof portal>, who: string, now?: () => number): Promise<HandoffTeam> => must(await openHandoffTeam(net.collab(scopeOf(who)), now));
async function shared(content = CONTENT) {
  const net = portal(), clock = { now: 1_700_000_010_000 }, sam = await open(net, "Sam", () => clock.now), kim = await open(net, "Kim", () => clock.now);
  const key = await sam.share("d1", content);
  const at = (t: HandoffTeam) => must(t.list().find((h) => h.key === key)), task = (t: HandoffTeam, id = "t1") => must(at(t).tasks.find((x) => x.id === id));
  return { net, clock, sam, kim, key, at, task, put: (t: HandoffTeam, b: Board, id = "t1") => t.toBoard(at(t), task(t, id), b) };
}

describe("what goes", () => {
  it("is the task's words, who it is for and the way back, and nothing else of the handoff", async () => {
    const { sam, put } = await shared({ ...CONTENT, summary: ["Nobody else's business"], transcript: "Every word" }), b = theBoard();
    expect(await put(sam, b.for("Sam"))).toEqual({ is: "made", id: "tsk_1" });
    expect(b.tasks).toEqual([{ id: "tsk_1", title: "Write the runbook", notes: "From the handoff “Friday notes”.\n\nOpen the handoff: mini://open?app=dev.mini.voice&item=h~usr_sam~d1&ws=ws_1", assignee: "user:usr_priya", columnId: "todo" }]);
  });
  it("keeps all the words of a long one, says a name nobody is picked for, and is for whoever took it", () => {
    const long = "word ".repeat(60).trim(), h = { title: "Notes" }, t = { id: "t1", text: long, for: "Priya", forMe: false, taken: null };
    const out = boardTask(h, t, "usr_kim", null);
    expect(out.title.length).toBeLessThanOrEqual(BOARD_TITLE);
    expect(out).toEqual({ title: expect.stringMatching(/…$/), notes: `From the handoff “Notes”.\n\nFor Priya.\n\n${long}` });
    expect(boardTask(h, { ...t, forId: "usr_priya", taken: { by: "You", mine: true, waiting: false } }, "usr_kim", null).forId).toBe("usr_kim");
  });
});

describe("made once", () => {
  it("when two people press at the same moment", async () => {
    const { sam, kim, put, task } = await shared(), b = theBoard();
    const got = await Promise.all([put(sam, b.for("Sam")), put(kim, b.for("Kim"))]);
    expect(got.map((g) => g.is).sort()).toEqual(["made", "taken"]);
    expect([b.made, b.tasks.length]).toEqual([1, 1]);
    for (const t of [sam, kim]) expect(task(t).taken?.onBoard).toEqual({ id: "tsk_1" });
    // Nobody can take it here as well, also not with an older Voice, which reads it as taken.
    const told: unknown[] = []; kim.onBeaten((x) => told.push(x));
    expect(await kim.take(must(kim.list()[0]).key, "t1")).toBe(false);
    expect(told).toEqual([expect.objectContaining({ onBoard: true })]);
  });
  it("never for a task somebody else took, also when they were a moment earlier", async () => {
    const { sam, kim, key, at, task } = await shared(), b = theBoard(), before = [at(sam), task(sam)] as const;
    await kim.take(key, "t1");
    expect(forBoard(at(sam)).map((t) => t.id)).toEqual(["t2"]);
    expect(await sam.toBoard(...before, b.for("Sam"))).toEqual({ is: "taken" });
    expect(b.made).toBe(0);
    // Who took it can: it is theirs on the Board.
    expect(await kim.toBoard(at(kim), task(kim), b.for("Kim"))).toEqual({ is: "made", id: "tsk_1" });
    expect(b.tasks[0].assignee).toBe("user:usr_kim");
    // Done and Let go are for what is still here.
    await kim.finish(key, "t1", true); await kim.letGo(key, "t1");
    expect(task(sam).taken).toMatchObject({ by: "Kim", onBoard: { id: "tsk_1" } });
  });
  it("when the answer is lost but the task was made", async () => {
    const { sam, put } = await shared(), b = theBoard(); b.fail = { code: "timeout", stored: true };
    expect(await put(sam, b.for("Sam"))).toEqual({ is: "made", id: "tsk_1" });
    expect(b.tasks).toHaveLength(1);
  });
  it("after somebody's Mini closed in the middle: the next one finds that task", async () => {
    const { net, clock, sam, kim, key, at, task, put } = await shared(), b = theBoard();
    net.write("usr_kim", takeKey(key, "t1"), { v: 1, by: "Kim", board: "" });
    b.tasks.push({ id: "tsk_9", title: "Write the runbook", notes: boardTask(at(sam), task(sam), "x", b.for("Kim").link(key)).notes, columnId: "todo" });
    expect(forBoard(at(sam)).map((t) => t.id)).toEqual(["t2"]);
    expect(await put(sam, b.for("Sam"))).toEqual({ is: "taken" });
    clock.now += MAKING_MS;
    expect(task(sam).taken?.onBoard).toEqual({ id: "", stuck: true });
    // Whoever was in the middle of it had not taken it: it stays the person's it is for.
    expect(boardTask(at(kim), task(kim), "usr_kim", null).forId).toBe("usr_priya");
    expect(await put(sam, b.for("Sam"))).toEqual({ is: "made", id: "tsk_9" });
    expect(b.made).toBe(0);
  });
});

describe("when it does not go", () => {
  it("says no, and the task is as it was", async () => {
    const { net, sam, key, task, put } = await shared(), b = theBoard();
    b.fail = { code: "request_denied" };
    expect(await put(sam, b.for("Sam"))).toEqual({ is: "refused", why: "That was not allowed, so it is not on the Board." });
    expect(task(sam).taken).toBeNull();
    await sam.take(key, "t1");
    expect((await put(sam, b.for("Sam"))).is).toBe("refused");
    expect(task(sam).taken).toEqual({ by: "You", mine: true, waiting: false });
    b.fail = null; b.down = true;
    expect(await put(sam, b.for("Sam"))).toMatchObject({ why: expect.stringContaining("could not be read") });
    b.down = false; net.connect(false);
    expect(await put(sam, b.for("Sam"))).toMatchObject({ why: expect.stringContaining("You are offline") });
    net.connect(true);
    expect([task(sam).taken?.mine, b.tasks.length]).toEqual([true, 0]);
  });
  it("goes offline in the middle: a teammate's word on the task stays, and so does this person's own", async () => {
    const { net, sam, kim, key, task, put } = await shared(), b = theBoard(), board = b.for("Sam");
    // The connection goes between reading the Board and the place on it.
    const cut: Board = { ...board, read: async () => { const r = await board.read(); net.connect(false); return r; } };
    expect(await put(sam, cut)).toMatchObject({ why: expect.stringContaining("You are offline") });
    net.write("usr_kim", takeKey(key, "t1"), { v: 1, by: "Kim", board: "tsk_9" });
    net.connect(true);
    expect(task(kim).taken?.onBoard).toEqual({ id: "tsk_9" });
    await sam.take(key, "t2");
    expect(await put(sam, cut, "t2")).toMatchObject({ why: expect.stringContaining("You are offline") });
    net.connect(true);
    expect([task(sam, "t2").taken?.mine, task(kim, "t2").taken?.by, b.made]).toEqual([true, "Sam", 0]);
  });
  it("does not say it is not there when nobody knows, and keeps others from making a second one", async () => {
    const { sam, kim, put } = await shared(), b = theBoard(); b.fail = { code: "timeout" };
    expect(await put(sam, b.for("Sam"))).toMatchObject({ why: expect.stringContaining("Look there before you try again") });
    b.fail = null;
    expect(await put(kim, b.for("Kim"))).toEqual({ is: "taken" });
  });
});

describe("what the Board says", () => {
  const onBoard = (): TeamHandoff[] => {
    const e = (id: string, value: unknown, by = "usr_kim"): RoomEntry => ({ id, value, by, seq: 1, at: 1000 });
    return readHandoffs([e("h~usr_sam~d1", { v: 1, by: "Sam", ...CONTENT }, "usr_sam"), e("c~usr_sam~d1~t1", { v: 1, by: "Kim", board: "tsk_1" }), e("c~usr_sam~d1~t2", { v: 1, by: "Kim", done: true })], "usr_sam", 2000);
  };
  const says = (done: [string, boolean][], over = {}) => ({ done: new Map(done), whole: true, asked: new Set(["tsk_1"]), ...over });
  const first = (h: TeamHandoff[]) => ({ on: h[0].tasks[0].taken?.onBoard, left: h[0].left, finished: h[0].finished });
  it("is done only when it says so, and that finishes the handoff", () => {
    expect(first(withBoard(onBoard(), null))).toEqual({ on: { id: "tsk_1" }, left: 1, finished: false });
    expect(first(withBoard(onBoard(), says([["tsk_1", false]])))).toEqual({ on: { id: "tsk_1" }, left: 1, finished: false });
    expect(first(withBoard(onBoard(), says([["tsk_1", true]])))).toEqual({ on: { id: "tsk_1", done: true }, left: 0, finished: true });
  });
  it("is gone only when all of the Board was read, after the task was put there", () => {
    expect(first(withBoard(onBoard(), says([]))).on).toEqual({ id: "tsk_1", gone: true });
    expect(first(withBoard(onBoard(), says([], { whole: false }))).on).toEqual({ id: "tsk_1" });
    expect(first(withBoard(onBoard(), says([], { asked: new Set() }))).on).toEqual({ id: "tsk_1" });
  });
  it("is not in what is still open here, nor read aloud as free", () => {
    expect(stillOpen(onBoard())).toEqual([]);
    expect(JSON.stringify(handoffToHear(onBoard()[0]))).not.toContain("taken this task");
  });
  it("reads only an answer of the Board, and a hostile entry names no task", () => {
    expect([null, {}, { tasks: [] }, { board: { columns: [] }, tasks: "x" }].map(readBoard)).toEqual([null, null, null, null]);
    const read = must(readBoard({ board: { columns: [{ id: "a" }, { id: "b" }], doneColumn: "a" }, tasks: [null, { id: 3 }, { id: "tsk_1", columnId: "a" }] }));
    expect([...read.tasks]).toEqual([["tsk_1", { title: "", notes: "", done: true }]]);
    for (const board of [{}, 4, "a/../b", "x".repeat(81), null]) {
      const [h] = readHandoffs([{ id: "h~usr_sam~d1", value: { v: 1, by: "Sam", ...CONTENT }, by: "usr_sam", seq: 1, at: 1 }, { id: "c~usr_sam~d1~t1", value: { v: 1, by: "Kim", board }, by: "usr_kim", seq: 2, at: 1 }], "usr_sam", 2);
      expect(h.tasks[0].taken).toEqual({ by: "Kim", mine: false, waiting: false });
    }
  });
  it("lets a task that is gone from the Board be open again here", async () => {
    const { sam, kim, key, task, put } = await shared(), b = theBoard();
    await put(sam, b.for("Sam"));
    await kim.offBoard(key, "t1");
    expect(task(sam).taken).toBeNull();
  });
});
