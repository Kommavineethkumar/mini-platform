// The words and choices of a backup, a restore and its undo (backupModel.ts).
import { describe, expect, it } from "vitest";
import type { RestorePreview, RestorePreviewApp } from "../../api/client";
import { differWords, lastBackupLine, missingLines, olderLeftOutLine, unreadableLine, restoreChoice, restoreLines, restoreSummary, restoreTotals, undoLine, undoneLine, workspaceLine } from "./backupModel";

const app = (id: string, name: string, o: Partial<RestorePreviewApp> = {}): RestorePreviewApp => ({ id, name, installed: true, add: 0, same: 0, differ: 0, backupNewer: 0, hereNewer: 0, ...o });
const preview = (o: Partial<RestorePreview> = {}): RestorePreview => ({
  madeAt: 1, apps: [], leftOut: [], workspaces: { add: 0, here: 0 }, activity: { add: 0, here: 0 }, requests: { add: 0, here: 0 }, history: { add: 0, here: 0 }, vault: null,
  wayBack: { keep: true, newer: true, days: 30 }, ...o,
});
const full = preview({
  apps: [app("dev.mini.notes", "Notes", { add: 12, same: 3 }), app("dev.mini.tasks", "Tasks", { differ: 5, backupNewer: 2, hereNewer: 3 }), app("dev.mini.agent", "Agent", { same: 9 }), app("dev.x.gone", "Gone", { add: 1, installed: false })],
  history: { add: 40, here: 2 }, activity: { add: 1, here: 0 }, requests: { add: 2, here: 1 }, vault: { add: 0, here: 4 },
});

describe("the backup row", () => {
  const now = new Date(2026, 11, 24, 9, 0).getTime();
  it("says when the last backup was, by the calendar, and when it is time for a new one", () => {
    expect(lastBackupLine(null, now)).toBe("No backup yet.");
    expect(lastBackupLine(now - 60_000, now)).toBe("Last backup made today.");
    expect(lastBackupLine(new Date(2026, 11, 23, 23, 50).getTime(), now)).toBe("Last backup made yesterday.");
    expect(lastBackupLine(new Date(2026, 11, 21, 12, 0).getTime(), now)).toBe("Last backup made 3 days ago.");
    expect(lastBackupLine(new Date(2026, 9, 1).getTime(), now)).toBe("Last backup made 84 days ago. It may be time for a new one.");
    expect(lastBackupLine(now + 5_000, now), "a clock that moved back").toBe("Last backup made today.");
  });
  it("says when the oldest records did not fit", () => {
    expect(olderLeftOutLine(undefined)).toBeUndefined();
    expect(olderLeftOutLine([])).toBeUndefined();
    expect(unreadableLine(0)).toBeUndefined();
    expect(unreadableLine(1)).toBe("1 saved entry could not be read and is not in it.");
    expect(unreadableLine(3)).toBe("3 saved entries could not be read and are not in it.");
    expect(olderLeftOutLine(["activity", "history", "later-kind"])).toBe("There was too much activity and browsing history for one file, so the oldest is not in it.");
  });
});

describe("the lines to tick", () => {
  it("shows only what would bring something, with plain counts, and counts the rest", () => {
    const { lines, sameHere } = restoreLines(full);
    expect(lines.map((l) => [l.name, l.note])).toEqual([
      ["Notes", "12 to add, 3 here already"],
      ["Tasks", "5 differ from here"],
      ["Gone", "1 to add. Not installed here"],
      ["Browsing history", "40 to add, 2 here already"],
      ["Activity and requests", "3 to add, 1 here already"],
    ]);
    expect(sameHere, "Agent and the vault").toBe(2);
  });
  it("a locked vault cannot be ticked and says why", () => {
    const { lines } = restoreLines(preview({ vault: { count: 7, locked: true } }));
    expect(lines).toEqual([expect.objectContaining({ id: "vault", disabled: true, note: "7 in the backup. Unlock the vault to bring them back." })]);
    expect(restoreTotals(lines, new Set(["vault"])).chosen).toBe(0);
  });
});

describe("where it is found afterwards", () => {
  it("names the workspaces that come along, and says nothing when none do", () => {
    expect(workspaceLine(undefined)).toBeUndefined();
    expect(workspaceLine({ names: [] })).toBeUndefined();
    expect(workspaceLine({ names: ["Writing"] })).toBe("Adds the workspace Writing. Switch workspaces at the top of the sidebar to see what is in it.");
    expect(workspaceLine({ names: ["A", "B", "C", "D"] }, true)).toBe("Added the workspaces A, B, C and 1 more. Switch workspaces at the top of the sidebar to see what is in them.");
  });
  it("says what Mini's own part is", () => {
    expect(restoreLines(preview({ apps: [app("core", "Mini itself", { add: 2 })] })).lines[0]?.note).toBe("Schedules, lists and other things Mini keeps. 2 to add");
  });
});

describe("what is sent", () => {
  const { lines } = restoreLines(full);
  const all = new Set(lines.map((l) => l.id));
  const without = (...ids: string[]) => new Set([...all].filter((id) => !ids.includes(id)));
  it("names nothing while everything is ticked", () => {
    expect(restoreChoice(lines, all, "keep", false)).toEqual({});
    expect(restoreChoice(lines, all, "newer", true)).toEqual({ whenDifferent: "newer", withoutWayBack: true });
  });
  it("names the parts once one is left out, and the apps once one of them is", () => {
    expect(restoreChoice(lines, without("history"), "keep", false)).toEqual({ sections: ["workspaces", "kv", "activity", "requests"] });
    expect(restoreChoice(lines, without("app:dev.x.gone"), "keep", false)).toEqual({ apps: ["dev.mini.notes", "dev.mini.tasks"], sections: ["kv", "activity", "requests", "history"] });
    expect(restoreChoice(lines, new Set(["history"]), "keep", false)).toEqual({ apps: [], sections: ["history"] });
  });
  it("leaves a locked vault out", () => {
    const locked = restoreLines(preview({ apps: full.apps, vault: { count: 7, locked: true } })).lines;
    expect(restoreChoice(locked, new Set(locked.map((l) => l.id)), "keep", false).sections).toEqual(["workspaces", "kv"]);
  });
  it("says in numbers what each answer does", () => {
    expect(differWords(restoreTotals(lines, all))).toEqual({ keep: "5 stay as they are. Nothing is replaced.", newer: "2 here are older and are replaced. 3 stay as they are." });
    expect(differWords({ backupNewer: 0, hereNewer: 1 })).toEqual({ keep: "1 stays as it is. Nothing is replaced.", newer: "Everything here is newer, so nothing is replaced." });
    expect(differWords({ backupNewer: 1, hereNewer: 0 }).newer).toBe("1 here is older and is replaced.");
  });
});

describe("after a restore and after its undo", () => {
  it("says what was added, replaced, kept and left out", () => {
    expect(restoreSummary({})).toBe("Nothing new was added.");
    expect(restoreSummary({ kv: { restored: 0, skipped: 4, added: 0, replaced: 0, kept: 1 } })).toBe("Nothing new was added. 1 entry differs and stays as it was here.");
    expect(restoreSummary({ kv: { restored: 4, skipped: 5, added: 3, replaced: 1, kept: 2, appsLeftOut: [{ appId: "a", why: "Notes is updating." }] }, history: { restored: 1, skipped: 0 }, activity: { restored: 1, skipped: 0 }, requests: { restored: 1, skipped: 0 }, vault: { restored: 2, skipped: 0 } }))
      .toBe("Added 3 entries, 1 visited page, 2 activity records, 2 vault items. Replaced 1 older entry. 2 entries differ and stay as they were here. Notes is updating.");
    expect(restoreSummary({ kv: { restored: 1, skipped: 0, added: 0, replaced: 1, kept: 0 } })).toBe("Replaced 1 older entry.");
  });
  it("names the moment and what goes back", () => {
    const at = new Date(2026, 11, 24, 14, 10).getTime();
    const line = undoLine({ id: "1", at, until: at + 30 * 86_400_000, added: 12, replaced: 2 }, "en-GB");
    expect(line).toBe("Restored 24 Dec, 14:10. Added 12 entries and replaced 2. You can undo this until 23 Jan.");
    expect(undoneLine({ removed: 12, putBack: 1, changed: 1, workspacesKept: 1 })).toBe("The restore was undone. 12 entries were removed. 1 earlier one is back. 2 changed since and stay as they are.");
    expect(undoneLine({ removed: 0, putBack: 0, changed: 0, workspacesKept: 0 })).toBe("The restore was undone.");
  });
});

describe("what comes beside the data of apps", () => {
  const lines = (o: Partial<RestorePreview>) => restoreLines(preview(o));
  it("comes first in the list, and says what stays", () => {
    const { lines: l, sameHere } = lines({ apps: [app("a", "Notes", { add: 1 })], settings: { add: 2, same: 0, differ: 1, replace: false }, skills: { add: 1, here: 0, differ: 2 }, pictures: { add: 0, here: 4, renamed: 0, bytes: 0, noFolder: 0, skipped: 0 } });
    expect(l.map((x) => [x.id, x.note])).toEqual([["settings", "2 to add, 1 you set here stays"], ["skills", "1 to add, 2 with the same name stay as here"], ["app:a", "1 to add"]]);
    expect(sameHere, "the pictures").toBe(1);
  });
  it("pictures whose folder is away cannot be ticked", () => {
    expect(lines({ pictures: { add: 0, here: 0, renamed: 0, bytes: 0, noFolder: 3, skipped: 0 } }).lines).toEqual([expect.objectContaining({ id: "pictures", disabled: true })]);
  });
  it("is named when only part is chosen, and the workspace only when it was asked for", () => {
    const l = lines({ apps: [app("a", "Notes", { add: 1 })], settings: { add: 2, same: 0, differ: 0, replace: false }, pictures: { add: 1, here: 0, renamed: 0, bytes: 9, noFolder: 0, skipped: 0 } }).lines;
    expect(restoreChoice(l, new Set(["app:a", "pictures"]), "keep", false, "here")).toEqual({ sections: ["workspaces", "kv", "files"], into: "here" });
    expect(restoreChoice(l, new Set(l.map((x) => x.id)), "keep", false, "own")).toEqual({});
  });
  it("names the apps that are not here by where they can come from", () => {
    expect(missingLines([])).toEqual({});
    expect(missingLines([{ id: "1", name: "Bills", from: "mini", add: true }, { id: "2", name: "Trips", from: "mini", add: true }, { id: "3", name: "Chess", from: "folder", add: false }]))
      .toEqual({ add: "These apps were in the backup and are not here: Bills and Trips.", other: "Not in Mini's own Library, so add it again yourself: Chess (from a folder on the other computer)." });
  });
});
