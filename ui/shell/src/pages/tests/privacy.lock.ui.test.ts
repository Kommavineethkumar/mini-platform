// @vitest-environment happy-dom
// Settings, Privacy and data (status wording, lock, auto-lock, backup, restore) and the shell-wide lock screen, rendered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type DataProtectionStatus, type RetentionView } from "../../api/client";
import { Privacy, needsCare } from "../settings/Privacy";
import { useLockScreen } from "../../frame/LockScreen";
import { COMMANDS } from "../../frame/commands";
import { protection } from "../../state/lock";
import { confirmDlg } from "../../state/store";
import { must } from "../../testSupport";

const KEY = "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1";
const ready = (o: Partial<DataProtectionStatus> = {}): DataProtectionStatus => ({
  state: "ready", unlockedBy: "os", protection: "Standard", keystore: { backend: "macos-keychain", level: "Standard", available: true },
  recovery: { acknowledged: true, fingerprint: "8F2A-61C0" }, recoveryPending: false, hasPassphrase: false, hasOsSlot: true,
  autoLock: { idleMinutes: 0, onSleep: false, custom: false }, migration: { needed: false, unsealed: 0, running: false }, ...o,
});
const retention: RetentionView = {
  classes: {
    transcripts: { days: 30, personDays: 30, default: 30, source: "default", orgMax: null, orgMin: null, locked: false },
    audit: { days: 90, personDays: 90, default: 90, source: "default", orgMax: null, orgMin: null, locked: false },
    history: { days: 0, personDays: 0, default: 0, source: "default", orgMax: null, orgMin: null, locked: false },
  },
  preview: { count: 0, answered: null }, lastSweep: null,
};

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); protection.value = null; });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.getElementById("mini-lock-screen")?.remove(); });
const text = (el: ParentNode = document.body) => el.textContent ?? "";
const buttons = () => [...document.querySelectorAll("button")];
const button = (label: string | RegExp) => buttons().find((b) => (typeof label === "string" ? b.textContent === label : label.test(b.textContent ?? "")));
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const click = async (el: Element | undefined) => { expect(el, "element to click").toBeDefined(); await act(() => { (el as HTMLElement).click(); }); };
const type = async (el: Element | null | undefined, v: string) => { expect(el, "field").toBeTruthy(); await act(() => { const i = el as HTMLInputElement; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const field = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label); return l ? document.getElementById(l.getAttribute("for") ?? "") : null; };

function mountPrivacy(st: DataProtectionStatus) {
  vi.spyOn(api, "dpStatus").mockResolvedValue(st);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "dpBackupStatus").mockResolvedValue({ lastAt: null, undo: null });
  vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
  vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
  return act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); }).then(settle);
}

describe("Privacy and data: the status text matches the unlock slot and the keystore", () => {
  it("test key file: says key file, never keychain, next to the Weak badge", async () => {
    await mountPrivacy(ready({ protection: "Weak", keystore: { backend: "key-file", level: "Weak", available: true } }));
    const t = text(root);
    expect(t).toContain("Weak");
    expect(t).toContain("Unlocked with a key file in Mini's data folder.");
    expect(t).toContain("The key sits in a file next to your data.");
    expect(t).not.toContain("Unlocked with this computer's keychain");
    expect(t).not.toMatch(/Unlocked with [^.]*keychain/);
  });
  it.each([
    ["macos-keychain", "Unlocked with this Mac's keychain."],
    ["windows-dpapi", "Unlocked with Windows data protection (your Windows account)."],
    ["secret-service", "Unlocked with this computer's keyring (Secret Service)."],
  ])("%s", async (backend, said) => {
    await mountPrivacy(ready({ keystore: { backend, level: "Standard", available: true } }));
    expect(text(root)).toContain(said);
  });
  it("says where the key is behind the ?, as nothing needs doing", async () => {
    await mountPrivacy(ready());
    expect(text(root)).not.toContain("Other programs you run could ask for it too.");
    await click(root.querySelector('[data-setting="protection"] .set-help-btn') ?? undefined);
    expect(text(root)).toContain("Other programs you run could ask for it too.");
  });
  it("passphrase and recovery key unlocks say so", async () => {
    await mountPrivacy(ready({ unlockedBy: "passphrase", protection: "Passphrase", hasPassphrase: true, keystore: { backend: "none", level: "Weak", available: false }, hasOsSlot: false }));
    expect(text(root)).toContain("Unlocked with your passphrase.");
    expect(text(root)).toContain("The keystore is not available now.");
  });
});

describe("Privacy and data: what comes first", () => {
  const cards = () => [...root.querySelectorAll<HTMLElement>(".set-group[data-setting]")].filter((g) => !g.closest("details")).map((g) => g.dataset.setting);
  it("is the lock, a backup, what is kept and deleting, with where the data lives behind More", async () => {
    await mountPrivacy(ready({ recovery: { acknowledged: true, fingerprint: "8F2A" } } as never));
    expect(cards()).toEqual(["lock", "backup", "retention", "clear-history", "privacy-status", "recovery"]);
    expect(root.querySelector('details [data-setting="data-location-link"]')).not.toBeNull();
  });
  it("is the protection while it needs something from the person", async () => {
    await mountPrivacy(ready({ recovery: { acknowledged: false } } as never));
    expect(cards().slice(0, 3)).toEqual(["privacy-status", "recovery", "lock"]);
    expect(needsCare(ready({ recovery: { acknowledged: true }, protection: "Weak" } as never))).toBe(true);
  });
});

describe("Privacy and data: lock and auto-lock", () => {
  it("Lock now asks the host to lock and reloads the status", async () => {
    await mountPrivacy(ready());
    const lock = vi.spyOn(api, "dpLock").mockResolvedValue(ready({ state: "locked", reason: "user_locked" }));
    await click(button("Lock now"));
    expect(lock).toHaveBeenCalledWith("manual");
  });
  it("sets the idle period and lock on sleep, and says unlocking needs the recovery key when there is no passphrase", async () => {
    await mountPrivacy(ready());
    expect(text(root)).toContain("enter your recovery key. Add a passphrase");
    await click(root.querySelector('[data-setting="lock-idle"] .set-help-btn') ?? undefined);
    expect(text(root)).toContain("Off by default");
    const set = vi.spyOn(api, "dpAutoLock").mockResolvedValue(ready({ autoLock: { idleMinutes: 15, onSleep: false, custom: true } }));
    const sel = root.querySelector("select") as HTMLSelectElement;
    await act(() => { sel.value = "15"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(set).toHaveBeenCalledWith({ idleMinutes: 15 });
    await click(root.querySelector('[role="switch"]') ?? undefined);
    expect(set).toHaveBeenCalledWith({ onSleep: true });
  });
  it("asks before it locks with nothing to open it again, and says it where Mini locks by itself", async () => {
    const lock = vi.spyOn(api, "dpLock").mockResolvedValue(ready({ state: "locked", reason: "user_locked" }));
    await mountPrivacy(ready({ recovery: { acknowledged: false, fingerprint: "8F2A" }, autoLock: { idleMinutes: 0, onSleep: true, custom: true } }));
    expect(text(root)).toContain("Save your recovery key or add a passphrase first");
    expect(root.querySelector("[data-lock-stuck]")).not.toBeNull();
    await click(button("Lock now"));
    expect(lock).not.toHaveBeenCalled();
    expect(text()).toContain("Lock with nothing to open it?");
    await click(button("Cancel"));
    expect(text()).not.toContain("Lock with nothing to open it?");
    await click(button("Lock now")); await click(button("Lock anyway"));
    expect(lock).toHaveBeenCalledExactlyOnceWith("manual");
  });
  it("Lock Mini in the command bar asks the same, and locks at once when something can open it", async () => {
    const lock = vi.spyOn(api, "dpLock").mockResolvedValue(ready({ state: "locked", reason: "user_locked" }));
    protection.value = ready({ recovery: { acknowledged: false } } as never);
    COMMANDS.lockMini?.();
    expect(lock).not.toHaveBeenCalled();
    expect(confirmDlg.value?.confirm).toBe("Lock anyway");
    void confirmDlg.value?.run();
    expect(lock).toHaveBeenCalledTimes(1);
    confirmDlg.value = null;
    for (const s of [ready(), ready({ recovery: { acknowledged: false }, hasPassphrase: true } as never), ready({ recovery: { acknowledged: false }, touchId: { available: true, enabled: true, canUnlock: true } } as never)]) {
      protection.value = s;
      COMMANDS.lockMini?.();
      expect(confirmDlg.value).toBeNull();
    }
    expect(lock).toHaveBeenCalledTimes(4);
    await settle();
  });
  it("a passphrase that was typed and cancelled is not there the next time", async () => {
    await mountPrivacy(ready());
    await click(button("Add passphrase"));
    await type(field("New passphrase"), "half a thought");
    const row = must(field("New passphrase")?.closest(".set-group"));
    await click([...row.querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
    await click(button("Add passphrase"));
    expect((field("New passphrase") as HTMLInputElement).value).toBe("");
  });
  it("a period that could not be kept shows the one that is", async () => {
    await mountPrivacy(ready());
    vi.spyOn(api, "dpAutoLock").mockRejectedValue(new Error("Mini could not save it."));
    const sel = root.querySelector("select") as HTMLSelectElement;
    await act(() => { sel.value = "15"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(sel.value).toBe("0");
  });
  it("with a passphrase the hint names it", async () => {
    await mountPrivacy(ready({ hasPassphrase: true }));
    expect(text(root)).toContain("you enter your passphrase or your recovery key");
  });
});

describe("Privacy and data: backup and restore", () => {
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
  });

  it("makes a backup with a chosen passphrase, only once it is long enough and repeated, and saves the file", async () => {
    await mountPrivacy(ready());
    const backup = vi.spyOn(api, "dpBackup").mockResolvedValue({ file: btoa("MINIBACKUP\nxyz"), bytes: 14, counts: { kv: 3 }, info: { version: 1, createdAt: 1, wrap: "passphrase", producer: "mini" } });
    await click(button("Make a backup"));
    expect(document.body.textContent).toContain("The file is encrypted.");
    const go = () => button("Make backup") as HTMLButtonElement;
    expect(go().disabled).toBe(true);
    await type(field("Backup passphrase"), "correct horse battery");
    await type(field("Repeat passphrase"), "correct horse batterx");
    expect(go().disabled).toBe(true);
    expect(document.body.textContent).toContain("not the same");
    await type(field("Repeat passphrase"), "correct horse battery");
    expect(go().disabled).toBe(false);
    await click(go());
    await settle();
    expect(backup).toHaveBeenCalledWith({ passphrase: "correct horse battery", includeVault: true });
    expect(text(root)).toContain("Your backup is ready: mini-backup-");
    expect(text(root)).toContain(".minibackup");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("can seal with the recovery key and leave the vault out", async () => {
    await mountPrivacy(ready());
    const backup = vi.spyOn(api, "dpBackup").mockResolvedValue({ file: btoa("x"), bytes: 1, counts: {}, info: { version: 1, createdAt: 1, wrap: "recovery", producer: "mini" } });
    await click(button("Make a backup"));
    await click(button("My recovery key"));
    await type(field("Recovery key"), KEY);
    // By its words, not "the first box on the page": Delete browsing data has a box of its own too.
    await click([...document.querySelectorAll("label")].find((l) => l.textContent?.includes("Include my vault"))?.querySelector("input") ?? undefined);
    await click(button("Make backup"));
    await settle();
    expect(backup).toHaveBeenCalledWith({ recoveryKey: KEY, includeVault: false });
  });

  it("shows the host's refusal in words and keeps the dialog open", async () => {
    await mountPrivacy(ready());
    vi.spyOn(api, "dpBackup").mockRejectedValue(Object.assign(new Error("That is not this computer's recovery key."), { code: "invalid_input", status: 400 }));
    await click(button("Make a backup"));
    await click(button("My recovery key"));
    await type(field("Recovery key"), KEY);
    await click(button("Make backup"));
    await settle();
    expect(document.body.textContent).toContain("not this computer's recovery key");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("a file that is not a backup is refused before any secret is asked for", async () => {
    await mountPrivacy(ready());
    vi.spyOn(api, "dpBackupInspect").mockRejectedValue(Object.assign(new Error("This file is not a Mini backup."), { code: "invalid_input", status: 400 }));
    await click(button("Restore from a backup"));
    const input = document.querySelector(".mini-file-in") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["nope"], "x.txt")], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(document.body.textContent).toContain("not a Mini backup");
    expect(field("Backup passphrase")).toBeNull();
    expect(field("Recovery key")).toBeNull();
  });
});

describe("the lock screen", () => {
  function Harness() { useLockScreen(true, false); return h("div", { id: "app-under" }, "the app"); }

  it("covers the shell when the host says locked, makes the rest inert, and opens with the recovery key", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ state: "locked", reason: "user_locked", canUseRecovery: true, canUsePassphrase: false, canRetryOs: false, hasOsSlot: true }));
    const unlock = vi.spyOn(api, "dpUnlock").mockResolvedValue(ready());
    await act(() => { render(h(Harness, {}), root); });
    await settle();
    const screen = document.getElementById("mini-lock-screen");
    expect(screen, "lock screen").not.toBeNull();
    expect(screen!.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Mini is locked");
    expect(text(screen!)).toContain("Mini is locked");
    expect(root.hasAttribute("inert")).toBe(true);
    // a deliberate lock offers no erase, and no keychain retry
    expect(text(screen!)).not.toContain("Erase sealed data");
    expect(text(screen!)).not.toContain("Try the keychain again");
    await type(screen!.querySelector("input"), KEY);
    await click([...screen!.querySelectorAll("button")].find((b) => /Unlock with recovery key/.test(b.textContent ?? "")));
    await settle();
    expect(unlock).toHaveBeenCalledWith({ recoveryKey: KEY });
    expect(document.getElementById("mini-lock-screen")).toBeNull();
    expect(root.hasAttribute("inert")).toBe(false);
  });

  it("opens with a passphrase when there is one", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ state: "locked", reason: "user_locked", canUseRecovery: true, canUsePassphrase: true, hasPassphrase: true }));
    const unlock = vi.spyOn(api, "dpUnlock").mockResolvedValue(ready());
    await act(() => { render(h(Harness, {}), root); });
    await settle();
    const screen = document.getElementById("mini-lock-screen")!;
    const input = screen.querySelector("input") as HTMLInputElement;
    expect(input.type).toBe("password");
    await type(input, "my passphrase");
    await click([...screen.querySelectorAll("button")].find((b) => b.textContent === "Unlock"));
    await settle();
    expect(unlock).toHaveBeenCalledWith({ passphrase: "my passphrase" });
    expect(document.getElementById("mini-lock-screen")).toBeNull();
  });

  it("puts focus in the unlock field when it appears, and gives it back to the app once unlocked", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready());
    vi.spyOn(api, "dpUnlock").mockResolvedValue(ready());
    function App() { useLockScreen(true, false); return h("button", { id: "app-btn" }, "in the app"); }
    await act(() => { render(h(App, {}), root); });
    await settle();
    const before = document.getElementById("app-btn") as HTMLButtonElement;
    before.focus();
    await act(() => { protection.value = ready({ state: "locked", reason: "user_locked", canUseRecovery: true, canUsePassphrase: true, hasPassphrase: true }); });
    await settle();
    const screen = must(document.getElementById("mini-lock-screen"), "lock screen");
    const input = screen.querySelector("input") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(document.activeElement, "focus is in the passphrase field, not a mode button").toBe(input);
    await type(input, "my passphrase");
    await click([...screen.querySelectorAll("button")].find((b) => b.textContent === "Unlock"));
    await settle();
    expect(document.getElementById("mini-lock-screen")).toBeNull();
    expect(document.activeElement, "focus is back where it was").toBe(document.getElementById("app-btn"));
  });

  it("stays up after a wrong key and says so, without logging or showing the secret", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ state: "locked", reason: "user_locked", canUseRecovery: true, canUsePassphrase: false }));
    vi.spyOn(api, "dpUnlock").mockRejectedValue(Object.assign(new Error("That recovery key does not open this data."), { code: "invalid_input", status: 400 }));
    await act(() => { render(h(Harness, {}), root); });
    await settle();
    const screen = document.getElementById("mini-lock-screen")!;
    await type(screen.querySelector("input"), KEY);
    await click([...screen.querySelectorAll("button")].find((b) => /Unlock with recovery key/.test(b.textContent ?? "")));
    await settle();
    expect(document.getElementById("mini-lock-screen")).not.toBeNull();
    expect(text(screen)).toContain("does not open this data");
  });

  it("is not shown for a ready host, and is removed when the host is unlocked from elsewhere", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready());
    await act(() => { render(h(Harness, {}), root); });
    await settle();
    expect(document.getElementById("mini-lock-screen")).toBeNull();
    await act(() => { protection.value = ready({ state: "locked", reason: "user_locked", canUseRecovery: true }); });
    await settle();
    expect(document.getElementById("mini-lock-screen")).not.toBeNull();
    await act(() => { protection.value = ready(); });
    await settle();
    expect(document.getElementById("mini-lock-screen")).toBeNull();
    expect(root.hasAttribute("inert")).toBe(false);
  });

  it("removes itself when the app goes away", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ state: "locked", reason: "needs_passphrase", canUsePassphrase: true }));
    await act(() => { render(h(Harness, {}), root); });
    await settle();
    expect(document.getElementById("mini-lock-screen")).not.toBeNull();
    await act(() => { render(null, root); });
    expect(document.getElementById("mini-lock-screen")).toBeNull();
  });
});
