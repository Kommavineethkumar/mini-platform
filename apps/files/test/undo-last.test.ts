import { describe, expect, it, vi } from "vitest";
import { afterUndo, holdChange, lastChange, takeAway, takeBack, undoneWords, UNDO_FOR_MS, UNDO_STEPS, type Change, type HeldChange, type UndoSteps } from "../src/undoLast";

const renamed = (from: string, to: string): Change => ({ kind: "rename", from, to });
const held = (...changes: Change[]): HeldChange[] => changes.map((change) => ({ change, workspace: "w", at: 0 }));
const steps = (over: Partial<UndoSteps> = {}): UndoSteps => ({
  restore: async () => ({ path: "a.md", from: "a.md" }),
  move: async (path, to) => ({ from: path, path: [to, path.split("/").at(-1)].filter(Boolean).join("/") }),
  rename: async (path, name) => ({ from: path, path: [...path.split("/").slice(0, -1), name].join("/") }),
  trash: async (path) => ({ item: { id: "t_9", from: path } }),
  ...over,
});

describe("what can be taken back", () => {
  it("is the newest change of this workspace, for ten minutes", () => {
    const list = holdChange(holdChange([], renamed("a", "b"), "w", 0), renamed("b", "c"), "w", 10);
    expect(lastChange(list, "w", 20)?.change).toEqual(renamed("b", "c"));
    expect(lastChange(list, "other", 20)).toBeUndefined();
    expect(lastChange(list, "w", 10 + UNDO_FOR_MS)).toBeUndefined();
    expect(lastChange([], "w", 0)).toBeUndefined();
  });
  it("leaves out a change that changed nothing, and forgets the oldest past the limit", () => {
    expect(holdChange([], renamed("a", "a"), "w", 0)).toEqual([]);
    let list: HeldChange[] = [];
    for (let i = 0; i <= UNDO_STEPS; i++) list = holdChange(list, renamed(`${i}`, `${i + 1}`), "w", i);
    expect(list).toHaveLength(UNDO_STEPS);
    expect(list[0]?.change).toEqual(renamed("1", "2"));
  });
  it("follows an item that came back under another name, so the next undo never acts on the one in its place", () => {
    const list = held(renamed("a.md", "b.md"), renamed("x", "docs/b.md"), { kind: "trash", id: "t_1", from: "b.md", wasOpen: false });
    expect(afterUndo(list, "b.md", "b 2.md").map((h) => h.change)).toEqual([renamed("a.md", "b 2.md"), renamed("x", "docs/b.md")]);
    expect(afterUndo(held(renamed("a", "docs/a"), renamed("docs", "d")), "docs", "docs 2").map((h) => h.change)).toEqual([renamed("a", "docs 2/a")]);
    expect(afterUndo(list, "b.md", "b.md")).toEqual(list.slice(0, 2));
  });
});

describe("taking one back", () => {
  it("moves it to its folder and gives it its own name again", async () => {
    const reached = vi.fn();
    await expect(takeBack({ kind: "move", from: "docs/a.md", to: "old/a 2.md" }, steps(), reached)).resolves.toBe("docs/a.md");
    expect(reached.mock.calls.flat()).toEqual(["docs/a 2.md", "docs/a.md"]);
  });
  it("keeps the numbered name when its own is in use now, and says so", async () => {
    const change = { kind: "move" as const, from: "docs/a.md", to: "old/a 2.md" };
    const at = await takeBack(change, steps({ rename: async () => { throw new Error("taken"); } }), () => {});
    expect(at).toBe("docs/a 2.md");
    expect(undoneWords(change, at)).toBe("Put back as docs/a 2.md, because docs/a.md is in use now");
  });
  it("says where an item from Trash is when its folder has another name now", () => {
    const change = { kind: "trash" as const, id: "t_1", from: "docs/a.md", wasOpen: false };
    expect(undoneWords(change, "papers/a.md")).toBe("Put back papers/a.md");
    expect(undoneWords(change, "docs/a.md")).toBe("Put back docs/a.md");
    expect(undoneWords(change, "docs/a 2.md")).toBe("Put back as docs/a 2.md, because docs/a.md is in use now");
  });
  it("fails, rather than guesses, when Files does not confirm the step or refuses it", async () => {
    const odd = { path: "z", from: "z" };
    await expect(takeBack({ kind: "trash", id: "t_1", from: "a.md", wasOpen: false }, steps({ restore: async () => odd }), () => {})).rejects.toThrow("could not confirm the undo");
    await expect(takeBack({ kind: "move", from: "a.md", to: "x/a.md" }, steps({ move: async () => odd }), () => {})).rejects.toThrow("could not confirm the undo");
    await expect(takeBack({ kind: "rename", from: "a.md", to: "b.md" }, steps({ rename: async () => { throw new Error("taken"); } }), () => {})).rejects.toThrow("taken");
  });
});

describe("files added from this computer", () => {
  it("go to Trash one by one, and each that went is told even when a later one fails", async () => {
    const gone = vi.fn();
    await takeAway(["a.png", "b.png"], steps(), gone);
    expect(gone.mock.calls.flat()).toEqual(["a.png", "b.png"]);
    gone.mockClear();
    const trash = async (path: string) => { if (path === "b.png") throw new Error("busy"); return { item: { id: "t", from: path } }; };
    await expect(takeAway(["a.png", "b.png"], steps({ trash }), gone)).rejects.toThrow("busy");
    expect(gone.mock.calls.flat()).toEqual(["a.png"]);
    await expect(takeAway(["a.png"], steps({ trash: async () => ({ item: { id: "t", from: "z" } }) }), gone)).rejects.toThrow("could not confirm the undo");
  });
  it("go to Trash though one of them was deleted some other way, and that one is told", async () => {
    const gone = vi.fn(), paths = ["a.png", "b.png", "c.png"], left = new Set(["b.png", "c.png"]);
    const trash = async (path: string) => { if (!left.delete(path)) throw Object.assign(new Error(`${path} no longer exists.`), { code: "not_found" }); return { item: { id: "t", from: path } }; };
    const missing = await takeAway(paths, steps({ trash }), gone);
    expect(missing).toEqual(["a.png"]);
    expect(gone.mock.calls.flat().sort()).toEqual(paths);
    expect(undoneWords({ kind: "add", paths }, "", missing)).toBe("Moved 2 added files to Trash. a.png was no longer there");
    // With none of them there the disk may be away: the undo is kept for later.
    gone.mockClear();
    await expect(takeAway(paths, steps({ trash }), gone)).rejects.toThrow("a.png no longer exists.");
    expect(gone).not.toHaveBeenCalled();
  });
  it("are followed when an older undo gives one another name, and are counted in words", () => {
    const add: Change = { kind: "add", paths: ["docs/a.md", "docs/b.md"] };
    expect(holdChange([], add, "w", 0)).toHaveLength(1);
    expect(afterUndo(held(add, renamed("docs/a.md", "docs/c.md")), "docs/a.md", "docs/a 2.md").map((h) => h.change)).toEqual([{ kind: "add", paths: ["docs/a 2.md", "docs/b.md"] }]);
    expect(undoneWords(add, "")).toBe("Moved 2 added files to Trash");
    expect(undoneWords({ kind: "add", paths: ["docs/a.md"] }, "")).toBe("Moved a.md to Trash");
  });
});
