// @vitest-environment happy-dom
// The keys, places and system words the shell says are the ones of the computer it runs on: a person on Windows never reads
// ⌘, Return, Option, Finder or a keychain, and a Mac keeps its own. The words are asked for when they are shown, so nothing
// here is frozen at load.
import { afterEach, describe, expect, it, vi } from "vitest";
import { LABS } from "./labs";
import { labTold } from "./labsTold";
import { sayLine } from "./commons";
import { gateLine } from "./sayIt";
import { PRESSES, SWIPES } from "./gesturesModel";
import { checkChord } from "./shortcutsModel";
import { themePillText } from "../frame/palette/reelThemes";
import { skillSub } from "../frame/palette/agentSkills";
import { lockText, keyKeeper } from "../pages/onboarding/recoveryModel";
import { levelNote } from "../pages/settings/privacyModel";

const on = (os: "windows" | "mac") => vi.stubGlobal("navigator", os === "mac"
  ? { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 }
  : { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
const MAC_ONLY = /[⌘⌥⇧⌃↵⇥⌫⌦]|\bOption\b|\bReturn (?:keeps|opens)|press Return|\bCmd\b|elsewhere\)/;
const lab = (id: string) => LABS.find((l) => l.id === id)!;
afterEach(() => vi.unstubAllGlobals());

describe("Labs cards", () => {
  it("name only this computer's keys", () => {
    on("windows");
    for (const l of LABS) expect(`${labTold(l).sentence} ${labTold(l).where}`, l.id).not.toMatch(MAC_ONLY);
    expect(labTold(lab("bar")).where).toBe("Command bar (Ctrl+K)");
    expect(labTold(lab("reel")).where).toBe("Command bar (Ctrl+K): Alt+↑ or Alt+↓, or roll the word");
    expect(labTold(lab("zoomout")).where).toBe('Command bar: "Zoom out to the desk", or Ctrl+Shift+D');
    expect(labTold(lab("glide")).where).toContain("Ctrl+Tab,");
    expect(labTold(lab("glide")).sentence).toMatch(/^Hold Ctrl and tap Tab/);
    expect(labTold(lab("fledge")).sentence).toContain("its own icon in the taskbar,");
    expect(labTold(lab("hyper")).sentence).toContain("(Ctrl+Alt+Shift+Win held together");
    expect(labTold(lab("closedtabs")).sentence).toContain("the way Ctrl+Shift+T does");
    on("mac");
    expect(labTold(lab("bar")).where).toBe("Command bar (⌘K)");
    expect(labTold(lab("glide")).sentence).toMatch(/^Hold Control and tap Tab/);
    expect(labTold(lab("fledge")).sentence).toContain("its own icon in the Dock,");
    expect(labTold(lab("reel")).where).toBe("Command bar (⌘K): ⌥↑ or ⌥↓, or roll the word");
    expect(labTold(lab("hyper")).sentence).toContain("(⌃⌥⇧⌘ held together");
  });
  it("Copy as call says to hold a key only where holding it does something", () => {
    on("windows");
    expect(labTold(lab("copycall")).sentence).toBe("Press Show commands in the command bar's footer (Ctrl+Shift+.) to see the command line behind each one, ready to copy.");
    expect(labTold(lab("copycall")).where).toBe("Command bar (Ctrl+K) and top-bar actions, with Show commands");
    on("mac");
    expect(labTold(lab("copycall")).sentence).toMatch(/^Hold Option in the command bar or over an app's top-bar actions, or press Show commands/);
  });
});

describe("sentences", () => {
  it("say Enter and Ctrl on Windows, Return and ⌘ on a Mac", () => {
    const plan = { gate: "run" } as Parameters<typeof gateLine>[0];
    const row = { name: "Night", inUse: false };
    const skill = { name: "triage", description: "Sort the inbox", source: "" };
    on("windows");
    expect(gateLine(plan)).toBe("Nothing runs until you say “do it” or press Enter.");
    expect(sayLine({ app: "Notes" }, null)).toContain("focused pane: Ctrl+K and");
    expect(themePillText(row, false)).toBe("Trying Night · Enter keep · esc put back");
    expect(skillSub(skill, true)).toBe("Press Enter to run it · Sort the inbox");
    on("mac");
    expect(gateLine(plan)).toBe("Nothing runs until you say “do it” or press Return.");
    expect(sayLine({ app: "Notes" }, null)).toContain("focused pane: ⌘K and");
    expect(themePillText(row, false)).toBe("Trying Night · ↵ keep · esc put back");
    expect(skillSub(skill, true)).toBe("Press Return to run it · Sort the inbox");
  });
  it("a gesture is made on a touchpad on Windows, on a trackpad on a Mac", () => {
    on("windows");
    expect([...SWIPES, ...PRESSES].map((g) => g.sub).join(" ")).not.toContain("trackpad");
    expect(SWIPES[0].sub).toBe("Two fingers on a touchpad, one on a touch screen.");
    on("mac");
    expect(SWIPES[0].sub).toBe("Two fingers on a trackpad, one on a touch screen.");
  });
  it("why Alt alone cannot start an action: Windows opens menus with it, a Mac types with it", () => {
    const why = (os: "windows" | "mac") => checkChord("Alt+J", "closeView", "key", {}, { os, hyper: true });
    expect(why("windows")).toEqual({ kind: "invalid", reason: "Alt with a key opens menus. Add Ctrl or Hyper." });
    expect(why("mac")).toEqual({ kind: "invalid", reason: "⌥ on its own types characters, and holding it shows the command behind an action. Add ⌘ or ⌃ or Hyper." });
  });
});

describe("where the key to your data is", () => {
  it("is Windows data protection on Windows, and never a keychain", () => {
    const said = (p: "windows" | "mac") => [lockText("os_key_lost", undefined, p === "mac" ? "keychain" : p), lockText("os_access_denied", undefined, p === "mac" ? "keychain" : p), lockText("needs_passphrase", "no store", p === "mac" ? "keychain" : p)].map((t) => `${t.title} ${t.sub}`).join(" ");
    expect(said("windows")).not.toMatch(/keychain/i);
    expect(lockText("os_access_denied", undefined, "windows").title).toBe("Windows did not give Mini the key");
    expect(keyKeeper("windows").here).toBe("Windows data protection");
    expect(lockText("os_access_denied", undefined, "keychain").title).toBe("The keychain said no");
    expect(said("mac")).toMatch(/this computer's keychain is missing/);
    const none = { backend: "none" } as Parameters<typeof levelNote>[1];
    on("windows");
    expect(levelNote("Weak", none)).toBe("Windows data protection is not available to Mini here. Use a passphrase.");
    on("mac");
    expect(levelNote("Weak", none)).toBe("This computer has no keychain Mini can use. Use a passphrase.");
  });
});
