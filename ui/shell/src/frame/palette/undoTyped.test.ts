import { describe, expect, it } from "vitest";
import type { LauncherChange } from "../../state/launcherUndo";
import { agoSaid, changeItems, placeChanges, readUndoAsk } from "./undoTyped";

const NOW = 1_800_000_000_000, MIN = 60_000;
const change = (id: string, line: string, min: number, more: Partial<LauncherChange> = {}): LauncherChange => ({ id, line, at: NOW - min * MIN, workspace: "w", ...more });

describe("asking to take something back", () => {
  it("reads the ways people say it", () => {
    for (const t of ["undo", "Undo that", "undo the last thing", "take it back", "take that back", "take back", "put it back", "what did I just do", "What did I do?", "please undo"]) expect(readUndoAsk(t), t).toEqual({ words: "" });
    expect(readUndoAsk("undo venue")).toEqual({ words: "venue" });
  });
  it("leaves other words alone", () => {
    for (const t of ["", "und", "undone tasks", "take back the city", "what did I do in march", "how do I undo"]) expect(readUndoAsk(t), t).toBeNull();
  });
  it("says when in words", () => {
    expect([0, 2, 60, 180, 2880].map((m) => agoSaid(NOW - m * MIN, NOW))).toEqual(["Just now", "2 min ago", "1 hour ago", "3 hours ago", "2 days ago"]);
  });
});

describe("the rows", () => {
  const undo = { id: "app-1", appId: "bills", appName: "Bills", workspace: "w", from: "Mark as paid", action: "bills.restore.v1", input: {}, line: "Take back “Rent” paid", at: NOW - 3 * MIN };
  const action = { id: "bills.restore.v1", appId: "bills", title: "Put a bill back", sideEffect: "local" } as never;
  const all = [change("c1", "Moved “venue.md” to Trash", 2), change("app-1", "Mark as paid", 3, { appId: "bills", undo })];
  it("say what was done and when, and which thing where the app only gave its action's name", () => {
    expect(changeItems(all, { words: "" }, [action], NOW).map((i) => [i.title, i.sub])).toEqual([["Moved “venue.md” to Trash", "2 min ago"], ["Mark as paid", "3 min ago · Bills · Take back “Rent” paid"]]);
  });
  it("are fewer with a word that names one, and leave out what its app no longer takes back", () => {
    expect(changeItems(all, { words: "rent" }, [action], NOW).map((i) => i.title)).toEqual(["Mark as paid"]);
    expect(changeItems(all, { words: "" }, [], NOW).map((i) => i.title)).toEqual(["Moved “venue.md” to Trash"]);
    expect(changeItems(all, null, [action], NOW)).toEqual([]);
  });
  it("lead the list, after the person's own word", () => {
    const g = (key: string) => ({ kind: "view", key, title: key, items: [] }) as never;
    const items = changeItems(all, { words: "" }, [action], NOW);
    expect(placeChanges([g("own"), g("rest")], items, 1).map((x) => x.key)).toEqual(["own", "launcher:changes", "rest"]);
    expect(placeChanges([g("rest")], [], 0).map((x) => x.key)).toEqual(["rest"]);
  });
});
