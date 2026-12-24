// Privacy and data: wording, auto-lock decisions and backup helpers (pages/settings/privacyModel.ts).
import { describe, expect, it } from "vitest";
import type { DataProtectionStatus } from "../../api/client";
import {
  advance, backupFileName, backupNeeds, backupSecretProblem, base64ToBytes, bytesToBase64, idleLabel, levelNote, lockDecision, CLEAR_RANGES, clearSince, clearTitle, restoreRows, restoreSummary, sizeLabel, storeName, ownerCheckFirst, ownerCheckHelp, unlockHint, unlockText, SLEEP_GAP_MS, TICK_MS,
} from "../settings/privacyModel";

type S = Pick<DataProtectionStatus, "state" | "reason" | "unlockedBy" | "keystore" | "hasOsSlot">;
const ks = (backend: string, level = "Standard") => ({ backend, level, available: true });
const ready = (backend: string, unlockedBy: S["unlockedBy"] = "os"): S => ({ state: "ready", unlockedBy, keystore: ks(backend), hasOsSlot: true });

describe("the unlock status text matches the slot and the keystore", () => {
  it("says what the computer really provides for the OS slot", () => {
    expect(unlockText(ready("macos-keychain"))).toBe("Unlocked with this Mac's keychain.");
    expect(unlockText(ready("windows-dpapi"))).toBe("Unlocked with Windows data protection (your Windows account).");
    expect(unlockText(ready("secret-service"))).toBe("Unlocked with this computer's keyring (Secret Service).");
    expect(unlockText(ready("key-file"))).toBe("Unlocked with a key file in Mini's data folder.");
  });
  it("never calls the key file a keychain, next to a Weak badge or on its own", () => {
    const t = unlockText({ ...ready("key-file"), keystore: ks("key-file", "Weak") });
    expect(t.toLowerCase()).not.toContain("keychain");
    expect(levelNote("Weak", ks("key-file", "Weak")).toLowerCase()).not.toContain("keychain,");
    expect(levelNote("Weak", ks("key-file", "Weak"))).toContain("file next to your data");
  });
  it("says passphrase and recovery key when they did the unlocking, whatever the keystore is", () => {
    for (const b of ["macos-keychain", "windows-dpapi", "secret-service", "key-file", "none"]) {
      expect(unlockText(ready(b, "passphrase"))).toBe("Unlocked with your passphrase.");
      expect(unlockText(ready(b, "recovery"))).toBe("Unlocked with your recovery key.");
    }
  });
  it("covers every locked case in words, with the right keystore", () => {
    const locked = (reason: S["reason"], backend = "macos-keychain"): S => ({ state: "locked", reason, keystore: ks(backend), hasOsSlot: true });
    expect(unlockText(locked("user_locked"))).toContain("passphrase or recovery key");
    expect(unlockText(locked("needs_passphrase"))).toContain("passphrase");
    expect(unlockText(locked("os_key_lost", "windows-dpapi"))).toContain("Windows data protection");
    expect(unlockText(locked("os_key_lost", "key-file"))).toContain("key file");
    expect(unlockText(locked("os_access_denied", "macos-keychain"))).toBe("Locked. This Mac's keychain did not give Mini the key.");
    expect(unlockText(locked("keyring_lost"))).toContain("key file is missing");
    expect(unlockText({ state: "needs_setup", keystore: ks("none", "Weak") })).toContain("choose a passphrase");
  });
  it("describes every level against its keystore", () => {
    expect(levelNote("Strong", ks("macos-keychain", "Strong"))).toContain("this Mac's keychain");
    expect(levelNote("Standard", ks("windows-dpapi"))).toContain("Windows data protection");
    expect(levelNote("Standard", ks("secret-service"))).toContain("Secret Service");
    expect(levelNote("Passphrase", ks("none", "Weak"))).toContain("passphrase");
    expect(levelNote("Weak", ks("none", "Weak"))).toContain("no keychain");
    expect(levelNote("Other", ks("x"))).toBe("");
  });
  it("names an unknown keystore instead of guessing", () => {
    expect(storeName("tpm-9")).toContain("tpm-9");
  });
});

describe("auto-lock decisions", () => {
  const al = (idleMinutes: number, onSleep: boolean) => ({ idleMinutes, onSleep });
  const t0 = 1_000_000;
  it("does nothing when both are off (the default with an OS slot)", () => {
    expect(lockDecision({ lastActive: t0, lastTick: t0 }, t0 + 10 * 3600_000, al(0, false))).toBe("none");
    expect(lockDecision({ lastActive: t0, lastTick: t0 }, t0, undefined)).toBe("none");
  });
  it("locks after the idle period and not before", () => {
    const st = { lastActive: t0, lastTick: t0 + 14 * 60_000 };
    expect(lockDecision(st, t0 + 14.9 * 60_000, al(15, false))).toBe("none");
    expect(lockDecision({ ...st, lastTick: t0 + 14.9 * 60_000 }, t0 + 15 * 60_000, al(15, false))).toBe("idle");
  });
  it("sees a sleep as a gap between two ticks and locks if the setting is on", () => {
    const st = { lastActive: t0, lastTick: t0 };
    expect(lockDecision(st, t0 + TICK_MS, al(0, true))).toBe("none");
    expect(lockDecision(st, t0 + SLEEP_GAP_MS + 1, al(0, true))).toBe("sleep");
    expect(lockDecision(st, t0 + SLEEP_GAP_MS + 1, al(0, false))).toBe("none");
  });
  it("activity moves the idle clock; every tick moves the tick clock", () => {
    let st = { lastActive: t0, lastTick: t0 };
    st = advance(st, t0 + 5000, true);
    expect(st).toEqual({ lastActive: t0 + 5000, lastTick: t0 + 5000 });
    st = advance(st, t0 + 9000, false);
    expect(st).toEqual({ lastActive: t0 + 5000, lastTick: t0 + 9000 });
  });
  it("labels the choices", () => {
    expect(idleLabel(0)).toBe("Never");
    expect(idleLabel(60)).toBe("1 hour");
    expect(idleLabel(7)).toBe("7 minutes");
    expect(unlockHint({ hasPassphrase: true })).toContain("passphrase or your recovery key");
    expect(unlockHint({ hasPassphrase: false })).toContain("Add a passphrase");
    const touch = (enabled: boolean, available = true) => ({ hasPassphrase: true, hasOsSlot: true, touchId: { available, enabled, canUnlock: false } });
    expect(unlockHint(touch(true))).toContain("Touch ID");
    expect(unlockHint(touch(false))).not.toContain("Touch ID");
    expect(unlockHint(touch(true, false))).not.toContain("Touch ID");
    // The words follow the computer Mini runs on, not the one the page is open on.
    const linux = { hasPassphrase: true, hasOsSlot: true, touchId: { name: "your computer password", available: true, enabled: true, canUnlock: false } };
    expect(unlockHint(linux)).toBe("To open Mini again you use your computer password, or enter your passphrase or recovery key.");
    expect(ownerCheckFirst(linux)).toBe("Your computer password");
    expect(ownerCheckHelp(linux)).toBe("Your system asks in its own window. Mini never sees what you enter.");
    expect(ownerCheckHelp(touch(true))).toContain("account password");
    expect(ownerCheckHelp({ ...linux, hasOsSlot: false })).toContain("does not keep Mini's key");
  });
});

describe("backup helpers", () => {
  it("names the file by date with the .minibackup extension", () => {
    expect(backupFileName(new Date("2026-03-04T10:00:00Z"))).toBe("mini-backup-2026-03-04.minibackup");
  });
  it("checks the passphrase before anything is sent", () => {
    expect(backupSecretProblem("short", "short")).toContain("at least 8");
    expect(backupSecretProblem("long enough phrase", "long enough phrasX")).toContain("not the same");
    expect(backupSecretProblem("long enough phrase", "long enough phrase")).toBeUndefined();
  });
  it("tells what a file needs before asking", () => {
    expect(backupNeeds({ version: 1, createdAt: 0, wrap: "passphrase", producer: "mini 0.1.0" })).toContain("passphrase");
    expect(backupNeeds({ version: 1, createdAt: 0, wrap: "recovery", recoveryFingerprint: "1CE1-6CFB", producer: "mini 0.1.0" })).toContain("key check 1CE1-6CFB");
  });
  it("sums up a restore in one sentence", () => {
    expect(restoreSummary({ kv: { restored: 3, skipped: 1 }, history: { restored: 2, skipped: 0 }, vault: { restored: 1, skipped: 0 } })).toBe("Added 3 items, 2 history entries, 1 vault items. 1 already here and left as they are.");
    expect(restoreSummary({ kv: { restored: 0, skipped: 4 } })).toBe("Nothing new was added. 4 already here and left as they are.");
    expect(restoreSummary({})).toBe("Nothing new was added.");
  });
  it("formats sizes", () => {
    expect(sizeLabel(900)).toBe("900 bytes");
    expect(sizeLabel(2048)).toBe("2.0 KB");
    expect(sizeLabel(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(sizeLabel(30 * 1024 * 1024)).toBe("30 MB");
  });
  it("round-trips bytes through base64, also past the chunk size", () => {
    const b = new Uint8Array(100_000).map((_, i) => (i * 31) % 256);
    expect(base64ToBytes(bytesToBase64(b))).toEqual(b);
  });
});

describe("Delete browsing data reaches back as far as the chosen range", () => {
  it("turns a range into a since time and a confirm question", () => {
    const now = 10 * 86_400_000;
    expect(clearSince("hour", now)).toBe(now - 3_600_000);
    expect(clearSince("day", now)).toBe(now - 86_400_000);
    expect(clearSince("week", now)).toBe(now - 7 * 86_400_000);
    expect(clearSince("all", now)).toBeUndefined();
    expect(CLEAR_RANGES.map((r) => r.label)).toEqual(["Last hour", "Last day", "Last 7 days", "All time"]);
    expect(clearTitle("all")).toBe("Delete all browsing history?");
    expect(clearTitle("week")).toBe("Delete browsing history from the last 7 days?");
  });
});

describe("the restore report counts what was added, skipped and changed", () => {
  it("adds up every section and never reports a change", () => {
    const rows = restoreRows({ kv: { restored: 3, skipped: 2 }, history: { restored: 41, skipped: 7 }, vault: { restored: 0, skipped: 0 } });
    expect(rows).toEqual([
      { label: "Added", detail: "3 items, 41 history entries", count: "+44" },
      { label: "Skipped", detail: "Already here with the same id", count: "9" },
      { label: "Changed", detail: "Nothing was overwritten", count: "0" },
    ]);
    expect(restoreRows({})[0]).toEqual({ label: "Added", detail: "Nothing new", count: "0" });
  });
});
