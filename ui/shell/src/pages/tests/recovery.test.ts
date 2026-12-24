import { describe, expect, it } from "vitest";
import type { DataProtectionStatus } from "../../api/client";
import { canContinue, needsRecovery, daysLabel, keychainWord, keyLines, lockText, parseDays, passphraseProblem, recoveryView } from "../onboarding/recoveryModel";

const base: DataProtectionStatus = { state: "ready", keystore: { backend: "x", level: "Standard", available: true }, recoveryPending: false, recovery: { acknowledged: false }, migration: { needed: false, unsealed: 0, running: false } };

describe("recovery key step (D13)", () => {
  it("picks the view from the host status", () => {
    expect(recoveryView(undefined, false)).toBe("loading");
    expect(recoveryView({ ...base, state: "needs_setup" }, false)).toBe("setup");
    expect(recoveryView({ ...base, state: "locked" }, false)).toBe("unlock");
    expect(recoveryView(base, true)).toBe("show");
    expect(recoveryView(base, false)).toBe("show");
    expect(recoveryView({ ...base, recovery: { acknowledged: true } }, false)).toBe("saved");
  });
  it("lets the person continue only after saying the key is saved", () => {
    expect(canContinue("show", false)).toBe(false);
    expect(canContinue("show", true)).toBe(true);
    expect(canContinue("saved", false)).toBe(true);
    expect(canContinue("setup", true)).toBe(false);
    expect(canContinue("unlock", true)).toBe(false);
  });
  it("offers the key as a non-blocking pill at the end of first run, not a wall", () => {
    expect(needsRecovery(undefined)).toBe(false);
    expect(needsRecovery(base)).toBe(true);
    expect(needsRecovery({ ...base, recovery: { acknowledged: true } })).toBe(false);
    expect(needsRecovery({ ...base, recovery: { acknowledged: true }, recoveryPending: true })).toBe(true);
    expect(needsRecovery({ ...base, state: "needs_setup", recovery: { acknowledged: true } })).toBe(true);
    expect(needsRecovery({ ...base, state: "locked" })).toBe(false);
  });
  it("checks the passphrase", () => {
    expect(passphraseProblem("short", "short")).toMatch(/at least 8/);
    expect(passphraseProblem("long enough phrase", "different phrase!!")).toMatch(/not the same/);
    expect(passphraseProblem("long enough phrase", "long enough phrase")).toBeUndefined();
  });
  it("explains each lock reason in plain words", () => {
    expect(lockText("needs_passphrase", "no Secret Service is running").sub).toContain("no Secret Service");
    expect(lockText("os_key_lost").title).toMatch(/cannot open/);
    expect(lockText("keyring_lost").sub).toMatch(/will not make a new key/);
  });
  it("lays the key out in lines of four groups", () => {
    expect(keyLines("AAAA-BBBB-CCCC-DDDD-EEEE-FFFF")).toEqual(["AAAA  BBBB  CCCC  DDDD", "EEEE  FFFF"]);
  });
  it("reads retention days", () => {
    expect(parseDays("30")).toBe(30);
    expect(parseDays(" 0 ")).toBe(0);
    expect(parseDays("-1")).toBeUndefined();
    expect(parseDays("99999")).toBeUndefined();
    expect(parseDays("abc")).toBeUndefined();
    expect(daysLabel(0)).toBe("Until I delete");
    expect(daysLabel(30)).toBe("30 days");
  });

  it("calls the place that keeps the key what this computer calls it", () => {
    expect(keychainWord("linux")).toBe("keyring");
    expect(keychainWord("mac")).toBe("keychain");
    expect(lockText("os_access_denied", undefined, "keyring")).toEqual({ title: "The keyring is locked", sub: expect.stringContaining("the keyring's password") });
    expect(lockText("os_access_denied", undefined, "keychain").title).toBe("The keychain said no");
    expect(lockText("needs_passphrase", "KWallet is not running", "keyring").sub).toBe("Mini cannot use a keyring here (KWallet is not running). Your passphrase opens your data.");
  });
});
