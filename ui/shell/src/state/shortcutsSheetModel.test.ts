// The ⌘/ sheet's groups and its Find field (SET-05): built from the keys the command registry carries, hand-written rows kept
// where no command carries them, and found by words or by keys.
import { describe, expect, it } from "vitest";
import { DEFAULT_KEYS, EXTRA_COMMANDS, bindings, canonical, type Os } from "./shortcutsModel";
import { buildSheet, filterSheet, keyForms, looksLikeKeys, type HandTable, type RegistryEntry } from "./shortcutsSheetModel";

const registry = new Map<string, RegistryEntry>([
  ...EXTRA_COMMANDS.map((c): [string, RegistryEntry] => [c.name, { title: c.title, keywords: c.keywords }]),
  ["workspaceNext", { title: "Next workspace", keywords: ["workspace", "next"] }],
  ["workspacePrev", { title: "Previous workspace", keywords: ["workspace", "previous"] }],
  ["openWindows", { title: "Windows & runtimes…", keywords: ["windows", "runtime"] }],
  ["newNote", { title: "New note", keywords: ["note"] }],
]);
const HAND: HandTable = [
  ["General", [["Command palette", { sc: "Mod+K" }], ["Close dialog or menu", { sc: "Esc" }], ["Switch workspace", "Two-finger swipe on the sidebar"]]],
  ["Layout", [["Toggle sidebar", { sc: "Mod+\\" }]]],
  ["Palette", [["Move through results", ["↑", "↓"]], ["Ask the agent instead", { sc: "Mod+Enter" }]]],
  ["Arrange", [["Split the pane", { sc: "Ctrl+Alt+\\" }]]],
];
const sheet = (os: Os, overrides = {}, o: { hyper?: boolean; shown?: (cmd: string) => boolean; carried?: { cmd: string; chord: string }[] } = {}) =>
  buildSheet({ os, bindings: bindings(overrides, { os, hyper: !!o.hyper }), registry, hand: HAND, shown: o.shown, carried: o.carried, appName: (id) => (id === "dev.mini.notes" ? "Notes" : undefined) });
const names = (gs: ReturnType<typeof buildSheet>, g: string) => gs.find(([n]) => n === g)?.[1].map((r) => r.name) ?? [];
const row = (gs: ReturnType<typeof buildSheet>, name: string) => gs.flatMap(([, rs]) => rs).find((r) => r.name === name);

describe("the sheet's groups come from the command registry", () => {
  it("lists every default key under the registry's group, keeping the sheet's own words for it", () => {
    const gs = sheet("mac");
    expect(gs.map(([g]) => g).slice(0, 4)).toEqual(["The bar and Mini", "Palette", "Layout", "Panes"]);
    expect(names(gs, "The bar and Mini")).toEqual(expect.arrayContaining(["Command palette", "All apps", "Open Settings", "Keyboard shortcuts", "Close dialog or menu", "Switch workspace"]));
    expect(names(gs, "Layout")).toContain("Toggle sidebar");
    expect(names(gs, "Panes")).toContain("Close view");
    expect(names(gs, "Workspaces")).toEqual(expect.arrayContaining(["Next workspace", "Previous workspace"]));
    // Keys the hand-written table never listed are on the sheet now: a window's keys, Full skin.
    expect(names(gs, "Windows")).toContain("Windows & runtimes…");
    expect(names(gs, "Layout")).toContain("Fill window (Full skin)");
    expect(row(gs, "Command palette")?.chords).toEqual(["Mod+K"]);
  });

  it("keeps hand-written rows no command carries, under the registry's names for their groups", () => {
    const gs = sheet("windows");
    expect(names(gs, "Palette")).toEqual(["Move through results", "Ask the agent instead"]);
    expect(names(gs, "Arrange")).toEqual(["Split the pane"]);
    expect(row(gs, "Switch workspace")?.keys).toBe("Two-finger swipe on the sidebar");
    expect(gs.some(([g]) => g === "General")).toBe(false);
  });

  it("shows a moved key where it is now, a removed one as no key, and a key the person gave any command", () => {
    const gs = sheet("mac", { workspaceNext: { key: "Alt+Shift+N" }, toggleSidebar: { key: null }, newNote: { key: "Mod+Shift+O" }, "open:dev.mini.notes": { key: "Mod+Shift+J" } });
    expect(row(gs, "Next workspace")?.chords).toEqual([canonical("Alt+Shift+N", "mac")]);
    expect(row(gs, "Toggle sidebar")).toMatchObject({ chords: [], noKey: true });
    expect(row(gs, "New note")?.chords).toEqual(["Mod+Shift+O"]);
    expect(names(gs, "Notes")).toEqual(["Open Notes"]);
  });

  it("adds the Hyper shortcut beside the key while the Hyper layer is on", () => {
    expect(row(sheet("mac"), "Command palette")?.chords).toEqual(["Mod+K"]);
    expect(row(sheet("mac", {}, { hyper: true }), "Command palette")?.chords).toEqual(["Mod+K", "Hyper+Space"]);
    // A Hyper-only command is listed once its name is known.
    expect(row(sheet("mac", {}, { hyper: true }), "Focus pane 2")?.chords).toEqual(["Hyper+2"]);
  });

  it("leaves out a lab's key while the lab is off, and a command it cannot name", () => {
    const off = sheet("mac", {}, { shown: (cmd) => cmd !== "commons.toggle" });
    expect(off.flatMap(([, rs]) => rs).some((r) => r.cmd === "commons.toggle")).toBe(false);
    expect(row(sheet("mac"), "Show panes standing around you, or go back")?.chords).toEqual([canonical(DEFAULT_KEYS["commons.toggle"] ?? "", "mac")]);
    // "lasso.capture" has a default key but no title until the command list has loaded.
    expect(sheet("mac").flatMap(([, rs]) => rs).some((r) => r.cmd === "lasso.capture")).toBe(false);
  });

  it("lists a palette command's own key once, and not when another row already shows that chord", () => {
    const gs = sheet("mac", {}, { carried: [{ cmd: "newNote", chord: "Shift+Escape" }, { cmd: "workspaceNext", chord: "Mod+K" }] });
    expect(row(gs, "New note")?.chords).toEqual(["Shift+Escape"]);
    expect(gs.flatMap(([, rs]) => rs).filter((r) => r.chords.includes("Mod+K")).map((r) => r.name)).toEqual(["Command palette"]);
  });
});

describe("Find a binding", () => {
  it("finds a row by its words, its group or the registry's title for it", () => {
    const gs = sheet("mac");
    expect(filterSheet(gs, "sidebar", "mac").flatMap(([, rs]) => rs.map((r) => r.name))).toEqual(expect.arrayContaining(["Toggle sidebar", "Peek at sidebar"]));
    // "Toggle sidebar" is "Show or hide the sidebar" in the registry: either finds it.
    expect(filterSheet(gs, "show or hide", "mac").flatMap(([, rs]) => rs.map((r) => r.name))).toContain("Toggle sidebar");
    expect(filterSheet(gs, "workspaces", "mac").map(([g]) => g)).toContain("Workspaces");
    expect(filterSheet(gs, "zzz", "mac")).toEqual([]);
  });

  it("finds a row by its keys, as drawn, as spoken or by name, on each platform", () => {
    const gs = sheet("mac");
    const hit = (q: string, os: Os = "mac") => filterSheet(sheet(os), q, os).flatMap(([, rs]) => rs.map((r) => r.name));
    expect(hit("⌘K")).toContain("Command palette");
    expect(hit("cmd k")).toContain("Command palette");
    expect(hit("ctrl+k", "windows")).toContain("Command palette");
    expect(hit("Control Shift ]", "linux")).toContain("Next workspace");
    expect(hit("⌃⌥\\")).toEqual(["Split the pane"]);
    // Off a Mac, Mod is Ctrl: peeking at the sidebar is the same chord, and the sheet shows both.
    expect(hit("ctrl alt \\", "windows")).toEqual(["Peek at sidebar", "Split the pane"]);
    expect(hit("⌘↵")).toEqual(["Ask the agent instead"]);
    expect(hit("\\")).toEqual(expect.arrayContaining(["Toggle sidebar", "Split the pane"]));
    // Words that are not keys do not match on keys: "k" alone is a word.
    expect(filterSheet(gs, "k", "mac").flatMap(([, rs]) => rs.map((r) => r.name))).not.toContain("Close dialog or menu");
  });

  it("tells keys from words", () => {
    for (const q of ["⌘K", "ctrl k", "Mod+Shift+L", "shift", "/", "\\", "a + b"]) expect(looksLikeKeys(q), q).toBe(true);
    for (const q of ["", "split", "pane", "k", "next workspace"]) expect(looksLikeKeys(q), q).toBe(false);
    expect(keyForms("Mod+Shift+K", "mac")).toEqual(expect.arrayContaining(["⇧⌘k", "shiftcommandk", "modshiftk", "cmdshiftk"]));
    expect(keyForms("Mod+Shift+K", "windows")).toEqual(expect.arrayContaining(["ctrlshiftk", "controlshiftk"]));
  });
});
