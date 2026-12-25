// @vitest-environment happy-dom
// Settings, Privacy and data: the backup rows, the restore in two steps and its undo, rendered (PrivacyBackup.tsx, RestoreDialog.tsx).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type BackupStatus, type RestorePreview } from "../../api/client";
import { broughtBackup } from "../../state/broughtBackup";
import { BackupSection } from "./PrivacyBackup";

let root: HTMLDivElement;
let status: BackupStatus;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  status = { lastAt: null, undo: null };
  vi.spyOn(api, "dpBackupStatus").mockImplementation(async () => status);
  vi.spyOn(api, "dpBackupContents").mockResolvedValue({ pictures: { count: 0, bytes: 0, leftOut: 0, leftOutBytes: 0 }, skills: 0 });
  vi.spyOn(api, "dpBackupInspect").mockResolvedValue({ version: 1, createdAt: Date.UTC(2026, 0, 2), wrap: "passphrase", producer: "mini 0.1.0" });
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const all = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const click = async (label: string) => { const b = button(label); expect(b, label).toBeDefined(); await act(() => { b?.click(); }); await settle(); };
const labelled = (text: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text));
const tick = async (text: string) => { const i = labelled(text)?.querySelector("input"); expect(i, text).toBeTruthy(); await act(() => { i?.click(); }); };
const type = async (text: string, v: string) => {
  const id = labelled(text)?.getAttribute("for") ?? "";
  const i = document.getElementById(id) as HTMLInputElement;
  await act(() => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
};
const choose = async (file = new File(["abc"], "mine.minibackup")) => {
  const input = document.querySelector(".mini-file-in") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const seen = (o: Partial<RestorePreview> = {}): RestorePreview => ({
  madeAt: Date.UTC(2026, 0, 2), leftOut: [],
  apps: [
    { id: "dev.mini.notes", name: "Notes", installed: true, add: 12, same: 0, differ: 0, backupNewer: 0, hereNewer: 0 },
    { id: "dev.mini.tasks", name: "Tasks", installed: true, add: 0, same: 0, differ: 5, backupNewer: 2, hereNewer: 3 },
  ],
  workspaces: { add: 0, here: 0 }, activity: { add: 0, here: 0 }, requests: { add: 0, here: 0 }, history: { add: 3, here: 0 }, vault: null,
  wayBack: { keep: true, newer: true, days: 30 }, ...o,
});
const open = async (p: RestorePreview) => {
  const look = vi.spyOn(api, "dpRestorePreview").mockResolvedValue(p);
  await act(() => { render(h(BackupSection, {}), root); }); await settle();
  await click("Restore from a backup"); await choose();
  await type("Backup passphrase", "the phrase I chose");
  await click("See what is inside");
  expect(look).toHaveBeenCalledWith(btoa("abc"), { passphrase: "the phrase I chose" }, undefined);
  return look;
};

describe("the rows", () => {
  it("a backup from Bring something in opens in the restore window, once", async () => {
    broughtBackup.value = new File(["abc"], "mine.minibackup");
    await act(() => { render(h(BackupSection, {}), root); }); await settle();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("mine.minibackup");
    expect(broughtBackup.value).toBeNull();
  });
  it("say what is in a backup, what is not, and that there is none yet; no undo is offered before a restore", async () => {
    await act(() => { render(h(BackupSection, {}), root); }); await settle();
    expect(all()).toContain("Notes, tasks, chats and everything else your apps keep");
    expect(all()).toContain("No backup yet.");
    expect(button("Undo the restore")).toBeUndefined();
    await click("Make a backup");
    expect(all()).toContain("Not in the file: The other files in your workspace folders, permissions, the apps themselves");
  });
  it("say of a new backup that it was made, not that it was saved: a download can still fail or be called off", async () => {
    vi.spyOn(api, "dpBackup").mockResolvedValue({ file: btoa("abc"), bytes: 3 } as never);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    await act(() => { render(h(BackupSection, {}), root); }); await settle();
    await click("Make a backup");
    await type("Backup passphrase", "the phrase I chose"); await type("Repeat passphrase", "the phrase I chose");
    status = { lastAt: Date.now(), undo: null };
    await click("Make backup"); await settle();
    expect(all()).toContain("Last backup made today.");
    expect(all()).toMatch(/Your backup is ready: mini-backup-[\d-]+\.minibackup \(3 bytes\)\. Check that it is where you save files/);
    expect(all()).not.toContain("Saved mini-backup");
  });
  it("offer the last restore to undo, ask first, and say what happened", async () => {
    status = { lastAt: Date.now(), undo: { id: "17", at: Date.now(), until: Date.now() + 1e9, added: 2, replaced: 1 } };
    const undo = vi.spyOn(api, "dpRestoreUndo").mockResolvedValue({ undone: { removed: 2, putBack: 1, changed: 0, workspacesKept: 0 } });
    await act(() => { render(h(BackupSection, {}), root); }); await settle();
    expect(all()).toContain("Last backup made today.");
    expect(all()).toContain("Added 2 entries and replaced 1.");
    await click("Undo the restore");
    expect(undo, "it asks first").not.toHaveBeenCalled();
    expect(all()).toContain("Anything you changed since then stays as it is now.");
    status = { lastAt: status.lastAt, undo: null };
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((b) => b.textContent === "Undo the restore");
    await act(() => { confirm?.click(); }); await settle();
    expect(undo).toHaveBeenCalledWith("17");
    expect(all()).toContain("The restore was undone. 2 entries were removed. 1 earlier one is back.");
    expect(button("Undo the restore")).toBeUndefined();
  });
});

describe("the restore", () => {
  it("does not read a file that is larger than Mini can restore, or an empty one, and says why", async () => {
    await act(() => { render(h(BackupSection, {}), root); }); await settle();
    await click("Restore from a backup");
    for (const [size, why] of [[600 * 1024 * 1024, "larger than Mini can restore"], [0, "This file is empty"]] as const) {
      const file = new File(["abc"], "mine.minibackup"), read = vi.spyOn(file, "arrayBuffer");
      Object.defineProperty(file, "size", { value: size });
      await choose(file);
      expect(read).not.toHaveBeenCalled();
      expect(all()).toContain(why);
    }
    expect(api.dpBackupInspect).not.toHaveBeenCalled();
    await choose();
    expect(all()).not.toContain("This file is empty");
    expect(labelled("Backup passphrase")).toBeDefined();
  });
  it("looks inside first; keeping what is here is chosen, and the plain press sends no choices", async () => {
    const restore = vi.spyOn(api, "dpRestore").mockResolvedValue({ restored: { kv: { restored: 12, skipped: 5, added: 12, replaced: 0, kept: 5 } } });
    await open(seen());
    expect(restore, "nothing is restored by looking").not.toHaveBeenCalled();
    expect(all()).toContain("Notes12 to add");
    expect(document.activeElement, "the first box has the focus, not Restore").toBe(labelled("Notes")?.querySelector("input"));
    expect(all()).toContain("5 entries are different here");
    expect(labelled("Keep what is here")?.querySelector("input")?.checked).toBe(true);
    expect(all()).toContain("You can undo this for 30 days.");
    await click("Restore");
    expect(restore).toHaveBeenCalledWith(btoa("abc"), { passphrase: "the phrase I chose" }, {});
    expect(all()).toContain("Added 12 entries. 5 entries differ and stay as they were here.");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("sends the chosen apps and the newer copy when asked", async () => {
    const restore = vi.spyOn(api, "dpRestore").mockResolvedValue({ restored: {} });
    await open(seen());
    await tick("Notes"); await tick("Browsing history");
    expect((button("Restore") as HTMLButtonElement).disabled, "Tasks alone brings nothing while what is here is kept").toBe(true);
    await tick("Use the newer one");
    await click("Restore");
    expect(restore).toHaveBeenCalledWith(btoa("abc"), { passphrase: "the phrase I chose" }, { apps: ["dev.mini.tasks"], sections: ["kv"], whenDifferent: "newer" });
  });
  it("says so when everything is here already, and names an app that cannot come back", async () => {
    await open(seen({ apps: [], history: { add: 0, here: 3 }, leftOut: [{ id: "a", name: "Notes", entries: 4, reason: "updating", why: "Notes is updating. Restore again when it is done to bring its data back." }] }));
    expect(all()).toContain("Everything else in this backup is here already.");
    expect(all()).toContain("Notes is updating.");
    expect((button("Restore") as HTMLButtonElement).disabled).toBe(true);
  });
  it("a restore too large to undo needs one more tick, also when only the host finds out", async () => {
    const refuse = Object.assign(new Error("too large"), { code: "conflict", status: 409, detail: { reason: "no_way_back" } });
    const restore = vi.spyOn(api, "dpRestore").mockRejectedValueOnce(refuse).mockResolvedValue({ restored: {} });
    await open(seen());
    await click("Restore");
    expect((button("Restore") as HTMLButtonElement).disabled).toBe(true);
    await tick("Restore without a way back");
    await click("Restore");
    expect(restore).toHaveBeenLastCalledWith(btoa("abc"), { passphrase: "the phrase I chose" }, { withoutWayBack: true });
  });
  it("Back keeps the file and the passphrase; a wrong one says so and stays on the first step", async () => {
    await open(seen());
    await click("Back");
    expect(all()).toContain("mine.minibackup");
    vi.spyOn(api, "dpRestorePreview").mockRejectedValue(Object.assign(new Error("That passphrase does not open this backup."), { code: "invalid_input", status: 400 }));
    await click("See what is inside");
    expect(all()).toContain("does not open this backup");
    expect(button("Restore")).toBeUndefined();
  });
  it("on a new Mini says where it goes, and counts again when that changes", async () => {
    const place = { from: "Personal", to: "Personal", best: "here", into: "here", untouched: true } as const;
    const restore = vi.spyOn(api, "dpRestore").mockResolvedValue({ restored: { kv: { restored: 1, skipped: 0, added: 1, replaced: 0, kept: 0 }, into: { id: "local:ws_1", name: "Personal" } } });
    const look = await open(seen({ place, settings: { add: 3, same: 1, differ: 2, replace: true }, pictures: { add: 2, here: 0, renamed: 1, bytes: 3 * 1024 * 1024, noFolder: 0, skipped: 0 } }));
    expect(labelled("Into Personal, the workspace you are in")?.querySelector("input")?.checked).toBe(true);
    expect(all()).toContain("Settings and look5 to bring over");
    expect(all()).toContain("Pictures in notes2 to add (3.0 MB), 1 gets a new name");
    look.mockResolvedValue(seen({ place: { ...place, into: "own" } }));
    await tick("Into a workspace of its own"); await settle();
    expect(look).toHaveBeenLastCalledWith(btoa("abc"), { passphrase: "the phrase I chose" }, "own");
    look.mockResolvedValue(seen({ place }));
    await tick("Into Personal"); await settle();
    await click("Restore");
    expect(restore).toHaveBeenCalledWith(btoa("abc"), { passphrase: "the phrase I chose" }, { into: "here" });
    expect(all()).toContain("It is in the workspace Personal.");
  });
  it("names the apps that are not here and adds them with one review, never by itself", async () => {
    const missingApps = [{ id: "dev.mini.bills", name: "Bills", from: "mini", add: true }, { id: "dev.x.y", name: "Chess", from: "file", add: false }] as const;
    vi.spyOn(api, "dpRestore").mockResolvedValue({ restored: { missingApps: [...missingApps] } });
    vi.spyOn(api, "apps").mockResolvedValue([]);
    vi.spyOn(api, "catalog").mockResolvedValue([{ packageId: "dev.mini.bills", name: "Bills", version: "1.0.0", source: "local" }, { packageId: "dev.mini.trips", name: "Trips", version: "1.0.0", source: "local" }] as never);
    const review = { reviewId: "r1", id: "r1", app: { id: "dev.mini.bills", name: "Bills", version: "1.0.0", publisher: "Mini" }, capabilities: [] };
    const install = vi.spyOn(api, "install").mockResolvedValue({ status: "review", review } as never);
    const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: {} } as never);
    await open(seen({ missingApps: [...missingApps] }));
    expect(all()).toContain("2 apps of the backup are not here. You can add them right after.");
    await click("Restore");
    expect(all()).toContain("This app was in the backup and is not here: Bills.");
    expect(all()).toContain("add it again yourself: Chess (from a file).");
    expect(install, "nothing is installed by restoring").not.toHaveBeenCalled();
    await click("Add it");
    expect(install).toHaveBeenCalledTimes(1);
    expect(install.mock.calls[0]?.[1], "not trusted without a review").toEqual({ kind: "user" });
    expect(confirm).not.toHaveBeenCalled();
    await click("Install and allow");
    expect(confirm).toHaveBeenCalledWith("r1", []);
  });
  it("Make a backup says how many pictures it takes, and leaves them out when asked", async () => {
    vi.spyOn(api, "dpBackupContents").mockResolvedValue({ pictures: { count: 12, bytes: 5 * 1024 * 1024, leftOut: 1, leftOutBytes: 2048 }, skills: 0 });
    const make = vi.spyOn(api, "dpBackup").mockResolvedValue({ file: "", bytes: 0, counts: {}, info: { version: 1, createdAt: 0, wrap: "passphrase", producer: "mini" } });
    await act(() => { render(h(BackupSection, {}), root); }); await settle();
    await click("Make a backup");
    expect(all()).toContain("12 pictures, 5.0 MB. 1 older one does not fit and is not in the file (2.0 KB).");
    await type("Backup passphrase", "the phrase I chose"); await type("Repeat passphrase", "the phrase I chose");
    await tick("Include the pictures in your notes");
    await click("Make backup");
    expect(make).toHaveBeenCalledWith({ passphrase: "the phrase I chose", includeVault: true, includePictures: false });
  });
});
