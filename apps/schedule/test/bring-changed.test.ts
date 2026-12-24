// What changed since last time on the ready list (bringChanged.ts).
import { describe, expect, it, vi } from "vitest";
import type { Brought } from "../src/bring";
import { changedSaid, changedTimes, lastEnded } from "../src/bringChanged";
import type { FindClient } from "../src/bringFind";
import type { ScheduleEvent } from "../src/model";

const at = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const note = (id: string): Brought => ({ id, title: id, at: 1, what: { kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: id } } });
const file = (path: string): Brought => ({ id: path, title: path, at: 1, what: { kind: "file", path } });
const client = (answers: Record<string, (input: Record<string, unknown>) => unknown>) => {
  const invoke = vi.fn(async (id: string, input: unknown) => { const a = answers[id]; if (!a) throw new Error("no"); return a(input as Record<string, unknown>); });
  return { invoke, actions: async () => ({ actions: Object.keys(answers).map((id) => ({ id })) }) } satisfies FindClient;
};

describe("when a thing was last written in", () => {
  it("asks Notes about each note and Files once about each folder, and leaves out what nobody can say", async () => {
    const c = client({
      "notes.get.v1": ({ id }) => { if (id === "gone") throw new Error("in Trash"); return { note: { id: id === "swap" ? "other" : id, updatedAt: 500 } }; },
      "files.list.v1": ({ path }) => (path === "docs" ? { entries: [{ path: "docs/a.md", mtime: 700 }, { path: "docs/b.md", mtime: null }] } : { entries: [{ path: "top.txt", mtime: 900 }] }),
    });
    const page: Brought = { id: "p", title: "p", at: 1, what: { kind: "page", url: "https://a.example/" } };
    const got = await changedTimes(c, [note("n1"), note("gone"), note("swap"), file("docs/a.md"), file("docs/b.md"), file("top.txt"), page]);
    expect([...got].sort()).toEqual([["docs/a.md", 700], ["n1", 500], ["top.txt", 900]]);
    expect(c.invoke.mock.calls.filter(([id]) => id === "files.list.v1").map(([, i]) => i)).toEqual([{ path: "docs", includeHidden: true }, { includeHidden: true }]);
  });
  it("asks nobody without a note or a file, and no app that is not here", async () => {
    const c = client({});
    const actions = vi.spyOn(c, "actions");
    expect((await changedTimes(c, [])).size).toBe(0);
    expect(actions).not.toHaveBeenCalled();
    expect((await changedTimes(c, [note("n1"), file("a.md")])).size).toBe(0);
    expect(c.invoke).not.toHaveBeenCalled();
  });
});

describe("since when", () => {
  const e: ScheduleEvent = { title: "Weekly", kind: "meeting", start: at(5, 10), end: at(5, 11), host: { id: "u1", name: "Rico" }, attendees: [], repeat: "weekly", skipped: ["2024-02-12"] };
  it("goes by the last time that happened", () => {
    expect(lastEnded(e, "2024-02-19")).toBe(at(5, 11));
    expect(lastEnded(e, "2024-02-26")).toBe(at(19, 11));
    expect(lastEnded(e, "2024-02-05")).toBeNull();
    expect(lastEnded({ ...e, repeat: "none", skipped: undefined }, "2024-02-05")).toBeNull();
  });
  it("says it only of what was written in after that", () => {
    const now = at(19, 9);
    expect(changedSaid({ at: at(1) }, at(6, 9), at(5, 11), now)).toBe("Changed since last time");
    expect(changedSaid({ at: at(1) }, at(5, 9), at(5, 11), now)).toBeNull();
    expect(changedSaid({ at: at(1) }, undefined, at(5, 11), now)).toBeNull();
    // Added after last time: only what happened to it since then.
    expect(changedSaid({ at: at(18, 9) }, at(18, 8), at(5, 11), now)).toBeNull();
    expect(changedSaid({ at: at(18, 9) }, at(18, 12), at(5, 11), now)).toBe("Changed yesterday");
    expect(changedSaid({ at: at(10) }, at(19, 8), null, now)).toBe("Changed today");
    expect(changedSaid({ at: at(10) }, at(14, 8), null, now)).toMatch(/^Changed .*14/);
    // A clock that is wrong says nothing.
    expect(changedSaid({ at: at(10) }, at(25), null, now)).toBeNull();
  });
});
