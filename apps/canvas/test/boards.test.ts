// More boards (boards.ts): the kept list and the rows it makes in Mini's sidebar.
import { describe, expect, it } from "vitest";
import type { SidebarEntry } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import { checkLauncherSearch, launcherFoundIn } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { type Boards, NONE, UNDO_MS, boardChanges, boardRows, boardsKey, deleted, forgotten, lapsed, nextTitle, opened, readBoards, renamed, restored, updateBoards, withBoard } from "../src/boards";
import type { BoardEntry } from "../src/place";
import worker from "../src/worker";

const A = "canvas.copy.a", B = "canvas.copy.b";
const two: Boards = { v: 1, boards: [{ id: A, title: "Roadmap", at: 1 }, { id: B, title: "Ideas", at: 2 }], gone: [] };
const shared = { key: "personal|ws", title: "My space", subtitle: "Board on this device" };
const pin = (id: string, title: string): BoardEntry => ({ id, kind: "item", title, subtitle: "Shared board", lastActiveAt: 5, actions: [{ id: "unpin", label: "Unpin" }] });
const kept = (rows: ReturnType<typeof boardRows>): SidebarEntry[] => rows.map((r) => ({ ...r, ...(r.ownerInstance ? {} : { ownerInstance: undefined }) }) as SidebarEntry);

describe("the kept list", () => {
  it("reads back only what it wrote", () => {
    expect(readBoards(null)).toBe(NONE);
    expect(readBoards({ v: 1, boards: [{ id: "canvas", title: "x", at: 1 }, { id: A, title: "  Road \n map ", at: 1 }, { id: A, title: "again", at: 1 }, { id: B, title: "", at: 1 }, { id: B, at: 1 }], gone: 3 }))
      .toEqual({ v: 1, boards: [{ id: A, title: "Road map", at: 1 }, { id: B, title: "Board", at: 1 }], gone: [] });
  });
  it("names a new board by the first free number", () => {
    expect(nextTitle(NONE)).toBe("Board 2");
    expect(nextTitle({ ...NONE, boards: [{ id: A, title: "Board 2", at: 1 }, { id: B, title: "Board 4", at: 1 }] })).toBe("Board 3");
  });
  it("adds, renames and notes an opening, and changes nothing when there is nothing to change", () => {
    expect(withBoard(two, { id: A, title: "x", at: 9 })).toBe(two);
    expect(renamed(two, A, "  ")).toBe(two);
    expect(renamed(two, A, "Roadmap")).toBe(two);
    expect(renamed(two, A, "Plan").boards[0]?.title).toBe("Plan");
    expect(opened(two, B, 9).boards[1]?.at).toBe(9);
  });
  it("a deleted board can be put back in its place until its time is up", () => {
    const d = deleted(two, A, 100);
    expect(d.boards.map((b) => b.id)).toEqual([B]);
    expect(lapsed(d, 100 + UNDO_MS - 1)).toEqual([]);
    expect(lapsed(d, 100 + UNDO_MS).map((b) => b.id)).toEqual([A]);
    expect(restored(d, two.boards[0]!, 0)).toEqual(two);
    expect(restored(forgotten(d, [A]), two.boards[0]!, 0).boards).toHaveLength(1); // emptied: it does not come back as a blank
  });
  it("keeps a board another pane added meanwhile", async () => {
    const store = new Map<string, unknown>([[boardsKey("w"), two]]);
    let raced = false;
    const kv = {
      get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); },
      compareExchange: async (k: string, was: unknown, next: unknown) => {
        if (!raced) { raced = true; store.set(k, withBoard(two, { id: "canvas.copy.c", title: "Theirs", at: 3 })); }
        if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false;
        store.set(k, next); return true;
      },
    };
    const next = await updateBoards(kv, "w", (b) => renamed(b, A, "Plan"));
    expect(next.boards.map((b) => b.title)).toEqual(["Plan", "Ideas", "Theirs"]);
  });
});

describe("the rows", () => {
  const rows = (o: Partial<Parameters<typeof boardRows>[0]> = {}) => boardRows({ have: [], shared, pins: [], boards: two.boards, open: A, me: "v1", ...o });
  it("are the shared board first, then the person's own, with the open one marked", () => {
    expect(rows().map((r) => [r.title, !!r.state.active, r.ownerInstance])).toEqual([["My space", false, ""], ["Roadmap", true, "v1"], ["Ideas", false, ""]]);
    expect(rows()[0]?.actions).toEqual([]);
    expect(rows()[1]?.actions.map((a) => a.id)).toEqual(["rename", "delete"]);
  });
  it("show a pinned board once, with its pin's actions", () => {
    const r = rows({ pins: [pin("other", "Team"), pin(shared.key, "My space")] });
    expect(r.map((x) => x.id)).toEqual([shared.key, "other", A, B]);
    expect(r[0]?.actions.map((a) => a.id)).toEqual(["unpin"]);
  });
  it("leave the board another view has open as that view's", () => {
    const have = kept(rows({ me: "v2", open: B }));
    const r = rows({ have });
    expect(r.map((x) => x.ownerInstance)).toEqual(["", "v1", "v2"]);
    expect(boardChanges(have, r, true).upsert.map((x) => x.id)).toEqual([A]);
  });
  it("send only what changed, and leave a pinned row alone until the pins are read", () => {
    const have = kept(rows({ pins: [pin("other", "Team")] }));
    expect(boardChanges(have, rows({ have, pins: [pin("other", "Team")] }), true)).toEqual({ upsert: [], remove: [] });
    const fewer = rows({ have, boards: [two.boards[0]!] });
    expect(boardChanges(have, fewer, false).remove).toEqual([B]);
    expect(boardChanges(have, fewer, true).remove).toEqual(["other", B]);
  });
});

it("answers the launcher's search with the boards of the workspace in front, never a deleted one or another workspace's", async () => {
  const host = createTestHost({ manifest, context: { workspace: "local:ws_1" }, kv: { [boardsKey("local:ws_1")]: deleted(two, B, 5), [boardsKey("local:ws_2")]: { ...NONE, boards: [{ id: "canvas.copy.c", title: "Elsewhere", at: 1 }] } } });
  const out = await host.run(worker, "canvas.launcher.boards.v1", { query: "road" });
  expect(checkLauncherSearch(out, manifest)).toBeNull();
  expect(launcherFoundIn(out, manifest)).toEqual([{ id: A, title: "Roadmap", subtitle: "Board", keywords: [], view: "main", params: { board: A } }]);
});
