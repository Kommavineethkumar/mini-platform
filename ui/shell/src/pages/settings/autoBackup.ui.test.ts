// @vitest-environment happy-dom
// Settings, Privacy and data: the row and the dialog of backups Mini makes by itself, the one notice when they fail, and the way
// to the workspaces a restore brought (PrivacyBackup.tsx, AutoBackupDialog.tsx, state/backupNotice.ts).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type AutoBackupStatus } from "../../api/client";
import * as store from "../../state/store";
import { wireBackupNotice } from "../../state/backupNotice";
import { autoBackupLine, restoreSummary, restoredWorkspaces } from "./backupModel";
import { BackupSection } from "./PrivacyBackup";
import { searchSettings } from "./search";

const at = (day: number, hour = 9, minute = 12) => new Date(2026, 11, day, hour, minute).getTime();
const status = (o: Partial<AutoBackupStatus> = {}): AutoBackupStatus => ({
  canChange: true, on: false, every: "day", folder: "", folderName: "", keep: 7, includeVault: false, opensWith: null, running: false, last: null, nextAt: null, problem: null, ...o,
});
const working = (o: Partial<AutoBackupStatus> = {}) => status({
  on: true, folder: "/media/sam/Backups", folderName: "Backups", opensWith: "recovery",
  last: { at: at(24), name: "mini-backup-2026-12-24-0912.minibackup", folderName: "Backups", vault: "off" }, nextAt: at(25), ...o,
});
const gone = { reason: "folder_missing", message: "The folder Backups is not there. Connect the disk it is on, or choose another folder." };

const event = (type: string) => ({ type, at: 0 }) as Parameters<Parameters<typeof store.eventTaps.add>[0]>[0];

let root: HTMLDivElement;
let now: AutoBackupStatus;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  now = status();
  vi.spyOn(api, "dpBackupStatus").mockResolvedValue({ lastAt: null, undo: null });
  vi.spyOn(api, "removedApps").mockResolvedValue({ apps: [] });
  vi.spyOn(api, "dpAutoBackup").mockImplementation(async () => now);
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const show = async () => { await act(() => { render(h(BackupSection, {}), root); }); await settle(); };
const all = () => document.body.textContent ?? "";
const row = () => document.querySelector('[data-setting="backup-auto"]');
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const click = async (label: string) => { const b = button(label); expect(b, label).toBeDefined(); await act(() => { b?.click(); }); await settle(); };
const field = (text: string) => document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text))?.getAttribute("for") ?? "") as HTMLInputElement | null;
const type = async (text: string, v: string) => { const i = field(text); expect(i, text).toBeTruthy(); await act(() => { if (i) { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); } }); };

describe("the line under the row", () => {
  it("says when, where, and when the next one is", () => {
    expect(autoBackupLine(working(), at(24, 15), "en-GB")).toBe("Last automatic backup: today, 09:12, in Backups. Next: tomorrow.");
    expect(autoBackupLine(working(), at(25, 8), "en-GB")).toBe("Last automatic backup: yesterday, 09:12, in Backups. Next: later today.");
    expect(autoBackupLine(working({ nextAt: at(31) }), at(27), "en-GB")).toBe("Last automatic backup: 24 Dec, 09:12, in Backups. Next: Thursday.");
    expect(autoBackupLine(working(), at(26), "en-GB")).toContain("Next: soon.");
  });
  it("says when the vault was locked, and leaves the next one out while something is wrong", () => {
    const last = working().last;
    expect(autoBackupLine(working({ last: last && { ...last, vault: "locked" } }), at(24), "en-GB")).toContain("Your vault was locked, so it is not in it.");
    expect(autoBackupLine(working({ problem: gone }), at(26), "en-GB")).toBe("Last automatic backup: 24 Dec, 09:12, in Backups.");
  });
});

describe("setting it up", () => {
  it("is off at first, keeps seven, and turns on only with a folder and what opens the files; the first backup is made at once", async () => {
    const set = vi.spyOn(api, "dpAutoBackupSet").mockResolvedValue(working({ last: null }));
    const run = vi.spyOn(api, "dpAutoBackupRun").mockResolvedValue(working({ last: { ...(working().last ?? never()), at: Date.now() } }));
    await show();
    expect(row()?.textContent).toContain("every day or every week");
    await click("Set up");
    expect((button("Turn on") as HTMLButtonElement).disabled).toBe(true);
    expect(all()).toContain("Mini does not keep your recovery key.");
    await type("Folder", "/media/sam/Backups"); await type("Recovery key", "AAAA-BBBB");
    await click("Turn on");
    expect(set).toHaveBeenCalledWith({ on: true, every: "day", folder: "/media/sam/Backups", keep: 7, includeVault: false, recoveryKey: "AAAA-BBBB" });
    expect(run).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(row()?.textContent).toContain("Last automatic backup: today");
  });
  it("takes a passphrase instead, asked for twice, and says to write it down", async () => {
    const set = vi.spyOn(api, "dpAutoBackupSet").mockResolvedValue(working());
    await show(); await click("Set up"); await click("A passphrase"); await click("Every week");
    expect(all()).toContain("Write the passphrase down: on a new computer you need it.");
    await type("Folder", "/b"); await type("Backup passphrase", "long enough words"); await type("Repeat passphrase", "other");
    expect((button("Turn on") as HTMLButtonElement).disabled).toBe(true);
    await type("Repeat passphrase", "long enough words");
    await click("Turn on");
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ every: "week", passphrase: "long enough words" }));
  });
  it("says what is wrong with the folder at the folder, from here and from the host", async () => {
    const set = vi.spyOn(api, "dpAutoBackupSet").mockRejectedValue(Object.assign(new Error("There is no such folder. Make it first, or check the path."), { detail: { reason: "folder_missing" } }));
    await show(); await click("Set up"); await type("Recovery key", "AAAA");
    await type("Folder", "Backups"); await click("Turn on");
    expect(set).not.toHaveBeenCalled();
    expect(field("Folder")?.getAttribute("aria-invalid")).toBe("true");
    await type("Folder", "/nowhere"); await click("Turn on");
    expect(all().split("There is no such folder.").length - 1, "said once").toBe(1);
    expect(field("Folder")?.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("once it is on", () => {
  it("a change asks for no secret again, and it can be turned off", async () => {
    now = working();
    const set = vi.spyOn(api, "dpAutoBackupSet").mockResolvedValue(working({ every: "week" }));
    const run = vi.spyOn(api, "dpAutoBackupRun");
    await show(); await click("Change");
    expect(field("Recovery key")).toBeNull();
    expect(all()).toContain("The backups open with your recovery key.");
    await click("Every week"); await click("Save");
    expect(set).toHaveBeenLastCalledWith({ on: true, every: "week", folder: "/media/sam/Backups", keep: 7, includeVault: false });
    expect(run, "the last one is still good").not.toHaveBeenCalled();
    set.mockResolvedValue(status());
    await click("Change"); await click("Turn off");
    expect(set).toHaveBeenLastCalledWith({ on: false });
    expect(button("Set up")).toBeDefined();
  });
  it("says what went wrong and tries again on a press", async () => {
    now = working({ problem: gone });
    const run = vi.spyOn(api, "dpAutoBackupRun").mockResolvedValue(working());
    await show();
    expect(row()?.textContent).toContain(gone.message);
    await click("Try again");
    expect(run).toHaveBeenCalledOnce();
    expect(row()?.textContent).not.toContain(gone.message);
    expect(button("Try again")).toBeUndefined();
  });
  it("a new recovery key is asked for, where a new try would not help", async () => {
    now = working({ problem: { reason: "recovery_key_changed", message: "You have a new recovery key. Enter it here, so that new backups open with it." } });
    await show();
    expect(button("Try again")).toBeUndefined();
    await click("Change");
    expect(field("Recovery key")).toBeTruthy();
  });
  it("offers nothing to press from another computer, and no row where Mini has no automatic backups", async () => {
    now = working({ canChange: false, folder: undefined });
    await show();
    expect(row()?.textContent).toContain("You can set this up in Mini on that computer.");
    expect(row()?.querySelector("button:not(.set-help-btn)")).toBeNull();
    render(null, root);
    vi.mocked(api.dpAutoBackup).mockRejectedValue(new Error("not found"));
    await show();
    expect(row()).toBeNull();
    expect(button("Make a backup")).toBeDefined();
  });
  it("shows a backup that was made while the page is open", async () => {
    now = working({ last: null }); await show();
    now = working();
    await act(() => { for (const tap of store.eventTaps) tap(event("backup.auto.changed")); }); await settle();
    expect(row()?.textContent).toContain("Last automatic backup:");
  });
});

it("failing backups are one notice that leads to the row", () => {
  store.toasts.value = [];
  wireBackupNotice(); wireBackupNotice();
  for (const tap of store.eventTaps) tap(event("backup.auto.failed"));
  expect(store.toasts.value.map((t) => [t.text, t.action])).toEqual([["Automatic backups are not working.", "See why"]]);
});

it("search finds the row by the words a person would use", () => {
  for (const words of ["automatic backup", "back up automatically", "daily backup", "backup folder"]) expect(searchSettings([{ value: "privacy", label: "Privacy and data", icon: "lock" }], words)[0], words).toMatchObject({ value: "privacy", row: "backup-auto" });
});

describe("after a restore", () => {
  it("a button switches to the workspace that came back, told apart from one here with the same name", async () => {
    const go = vi.spyOn(store, "switchContext").mockResolvedValue(undefined as never);
    store.contexts.value = { active: { workspace: "ws_1" }, local: [{ id: "ws_1", name: "Personal" }, { id: "ws_9", name: "Personal" }], accounts: [] } as unknown as typeof store.contexts.value;
    vi.spyOn(api, "dpBackupInspect").mockResolvedValue({ version: 1, createdAt: 1, wrap: "passphrase", producer: "mini" });
    const none = { add: 0, here: 0 };
    vi.spyOn(api, "dpRestorePreview").mockResolvedValue({ madeAt: 1, leftOut: [], apps: [{ id: "dev.mini.notes", name: "Notes", installed: true, add: 1, same: 0, differ: 0, backupNewer: 0, hereNewer: 0 }], workspaces: none, activity: none, requests: none, history: none, vault: null, wayBack: { keep: true, newer: true, days: 30 } });
    vi.spyOn(api, "dpRestore").mockResolvedValue({ restored: { workspaces: { restored: 1, skipped: 0, names: ["Personal"], ids: ["ws_9"] } } });
    await show(); await click("Restore from a backup");
    const input = document.querySelector(".mini-file-in") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["abc"], "mine.minibackup")], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    await type("Backup passphrase", "the phrase"); await click("See what is inside"); await click("Restore");
    await click("Switch to the restored Personal");
    expect(go).toHaveBeenCalledWith({ workspace: "ws_9" });
    store.contexts.value = null;
  });
  it("the workspaces it brought can be switched to, unless there are too many for buttons", () => {
    const r = { workspaces: { restored: 1, skipped: 0, names: ["Writing"], ids: ["ws_9"] } };
    expect(restoredWorkspaces(r)).toEqual([{ id: "ws_9", name: "Writing" }]);
    expect(restoreSummary(r)).toBe("Nothing new was added. Added the workspace Writing.");
    const names = ["A", "B", "C", "D"];
    const many = { workspaces: { restored: 4, skipped: 0, names, ids: names } };
    expect(restoredWorkspaces(many)).toEqual([]);
    expect(restoreSummary(many)).toContain("Switch workspaces at the top of the sidebar");
  });
});

function never(): never { throw new Error("the sample has a last backup"); }
