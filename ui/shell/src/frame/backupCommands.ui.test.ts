// @vitest-environment happy-dom
// Backups are found from the command bar by the word people use for them, and open their own row in Settings.
import { describe, expect, it, vi } from "vitest";
import { openSetting } from "./layoutEdit/point";
import { BACKUP_MAKE, BACKUP_RESTORE } from "./backupCommands";
import { paletteCommands, runCommand } from "./commands";

vi.mock("./layoutEdit/point", async (real) => ({ ...(await real<object>()), openSetting: vi.fn() }));

describe("backup commands", () => {
  it("are listed by plain names and open their row", () => {
    const of = (name: string) => paletteCommands().find((c) => c.name === name);
    expect([of(BACKUP_MAKE)?.title, of(BACKUP_RESTORE)?.title]).toEqual(["Make a backup", "Restore from a backup"]);
    expect(runCommand(BACKUP_MAKE)).toBe(true);
    expect(runCommand(BACKUP_RESTORE)).toBe(true);
    expect(vi.mocked(openSetting).mock.calls.map(([o]) => o)).toEqual([{ section: "privacy", row: "backup-make" }, { section: "privacy", row: "backup-restore" }]);
  });
});
