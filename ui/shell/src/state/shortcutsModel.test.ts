import { describe, expect, it } from "vitest";
import {
  assign, bindingOf, bindings, buildCatalog, canonical, checkChord, chordFromEvent, chordKeys, conflicts, DEFAULT_KEYS, dispatchFor, findActions,
  formatChord, groupCatalog, HYPER_DEFAULTS, mapLabels, parseChord, parsePrefs, resetTo, reservedChords, runChordOf, serializePrefs, spokenChord, type Overrides,
} from "./shortcutsModel";

const ev = (code: string, key: string, m: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) =>
  ({ code, key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m }) as KeyboardEvent;
const mac = { os: "mac" as const, hyper: false };
const macH = { os: "mac" as const, hyper: true };
const win = { os: "windows" as const, hyper: true };

describe("chords", () => {
  it("parses the shell key table's spelling and rejects what is not a chord", () => {
    expect(parseChord("Mod+Shift+A")).toEqual({ mods: ["Mod", "Shift"], key: "A" });
    expect(parseChord("Mod+\\")).toEqual({ mods: ["Mod"], key: "\\" });
    expect(parseChord("Shift+Mod+k")).toEqual({ mods: ["Mod", "Shift"], key: "K" });
    expect(parseChord("Hyper+Space")).toEqual({ mods: ["Hyper"], key: "Space" });
    for (const bad of ["", "Mod", "Mod+Shift", "Mod+Banana", "Wiggle+K", 3, null]) expect(parseChord(bad)).toBeNull();
  });

  it("writes one spelling per platform: Control is Mod off a Mac, the Windows key is Mod on one, Hyper stands alone", () => {
    expect(canonical("Ctrl+Shift+[", "windows")).toBe("Mod+Shift+[");
    expect(canonical("Ctrl+Shift+[", "mac")).toBe("Ctrl+Shift+[");
    expect(canonical("Super+K", "mac")).toBe("Mod+K");
    expect(canonical("Hyper+Shift+K", "linux")).toBe("Hyper+K");
  });

  it("reads a press by its physical key, with Hyper for all four modifiers or a held Caps Lock", () => {
    expect(chordFromEvent(ev("KeyK", "k", { metaKey: true }), "mac")).toBe("Mod+K");
    expect(chordFromEvent(ev("KeyK", "k", { ctrlKey: true }), "windows")).toBe("Mod+K");
    expect(chordFromEvent(ev("KeyK", "k", { ctrlKey: true, metaKey: true }), "mac")).toBe("Mod+Ctrl+K");
    expect(chordFromEvent(ev("KeyA", "A", { metaKey: true, shiftKey: true }), "mac")).toBe("Mod+Shift+A");
    expect(chordFromEvent(ev("Digit2", "@", { metaKey: true, shiftKey: true }), "mac")).toBe("Mod+Shift+2");
    expect(chordFromEvent(ev("Backslash", "|", { metaKey: true, shiftKey: true }), "mac")).toBe("Mod+Shift+\\");
    expect(chordFromEvent(ev("Digit3", "3", { ctrlKey: true, altKey: true, shiftKey: true, metaKey: true }), "linux")).toBe("Hyper+3");
    expect(chordFromEvent(ev("KeyS", "S"), "windows", true)).toBe("Hyper+S");
    expect(chordFromEvent(ev("Space", " ", { metaKey: true }), "mac")).toBe("Mod+Space");
    expect(chordFromEvent(ev("ShiftLeft", "Shift", { shiftKey: true }), "mac")).toBeNull();
    expect(chordFromEvent(ev("CapsLock", "CapsLock"), "mac")).toBeNull();
  });

  it("shows each platform's own key names", () => {
    expect(formatChord("Mod+Shift+A", "mac")).toBe("⇧⌘A");
    expect(formatChord("Mod+Shift+A", "windows")).toBe("Ctrl+Shift+A");
    expect(formatChord("Mod+Super+K", "windows")).toBe("Win+Ctrl+K");
    expect(formatChord("Mod+Super+K", "linux")).toBe("Super+Ctrl+K");
    expect(formatChord("Hyper+3", "mac")).toBe("Hyper 3");
    expect(formatChord("Hyper+Space", "linux")).toBe("Hyper+Space");
    expect(chordKeys("Ctrl+Alt+ArrowLeft", "mac")).toEqual(["⌃", "⌥", "←"]);
    expect(spokenChord("Mod+Shift+\\", "mac")).toBe("Shift Command Backslash");
    expect(spokenChord("Mod+K", "windows")).toBe("Control K");
  });
});

describe("bindings and dispatch", () => {
  it("lists the shell's own keys as built in, and the Hyper layer only with the lab on", () => {
    const off = bindings({}, mac);
    expect(off.find((b) => b.cmd === "togglePalette" && b.slot === "key")).toMatchObject({ chord: "Mod+K", builtin: true, user: false });
    expect(off.some((b) => b.slot === "hyper")).toBe(false);
    const on = bindings({}, macH);
    expect(on.find((b) => b.cmd === "pane.focus.3")).toMatchObject({ chord: "Hyper+3", builtin: false });
  });

  it("leaves default keys to the shell, runs moved keys and Hyper shortcuts, and passes a key whose action moved away", () => {
    const moved = assign({}, "togglePalette", "key", "Mod+J", mac);
    const list = bindings(moved, macH);
    expect(dispatchFor("Mod+J", list, "mac")).toEqual({ kind: "run", cmd: "togglePalette" });
    expect(dispatchFor("Mod+K", list, "mac")).toEqual({ kind: "pass" });
    expect(dispatchFor("Mod+W", list, "mac")).toEqual({ kind: "default" });
    expect(dispatchFor("Hyper+2", list, "mac")).toEqual({ kind: "run", cmd: "pane.focus.2" });
    expect(dispatchFor("Mod+Shift+Y", list, "mac")).toEqual({ kind: "default" });
    expect(dispatchFor(null, list, "mac")).toEqual({ kind: "default" });
  });

  it("a key the person sets wins over a default on the same chord, and the clash is listed", () => {
    // Reset brought "Close view" back to ⌘W while "Open the bar" had taken it.
    const o: Overrides = { togglePalette: { key: "Mod+W" } };
    const list = bindings(o, mac);
    expect(dispatchFor("Mod+W", list, "mac")).toEqual({ kind: "run", cmd: "togglePalette" });
    const c = conflicts(list);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ chord: "Mod+W", winner: { cmd: "togglePalette" }, others: [{ cmd: "closeView" }] });
  });

  it("assign keeps only real changes; reset removes them", () => {
    const a = assign({}, "closeView", "key", "Mod+Shift+K", mac);
    expect(a).toEqual({ closeView: { key: "Mod+Shift+K" } });
    expect(assign(a, "closeView", "key", "Mod+W", mac)).toEqual({});
    const removed = assign({}, "closeView", "key", null, mac);
    expect(bindingOf(removed, "closeView", "key", mac)).toBeNull();
    const moved = assign({}, "openShortcuts", "key", "Mod+W", mac, { cmd: "closeView", slot: "key" });
    expect(moved).toEqual({ closeView: { key: null }, openShortcuts: { key: "Mod+W" } });
    expect(resetTo(moved, "closeView")).toEqual({ openShortcuts: { key: "Mod+W" } });
    expect(resetTo(moved)).toEqual({});
    expect(bindingOf({}, "toggleSidebar", "hyper", mac)).toBeNull();
    expect(bindingOf({}, "toggleSidebar", "hyper", macH)).toBe("Hyper+S");
  });

  it("stores chords defensively", () => {
    expect(parsePrefs(undefined)).toEqual({ overrides: {}, capsHyper: false });
    expect(parsePrefs({ bindings: { closeView: { key: "Mod+Banana", hyper: "Hyper+Q" }, "bad name!": { key: "Mod+J" }, toggleSidebar: { key: null, other: "x" } }, capsHyper: "yes" }))
      .toEqual({ overrides: { closeView: { hyper: "Hyper+Q" }, toggleSidebar: { key: null } }, capsHyper: false });
    const p = { overrides: { closeView: { key: "Mod+J" } }, capsHyper: true };
    expect(parsePrefs(serializePrefs(p))).toEqual(p);
  });

  it("every default key is a chord, and no two defaults share one", () => {
    for (const os of ["mac", "windows", "linux"] as const) {
      const keys = Object.values(DEFAULT_KEYS).map((k) => canonical(k, os));
      expect(keys.every(Boolean)).toBe(true);
      expect(new Set(keys).size).toBe(keys.length);
      const hyper = Object.values(HYPER_DEFAULTS).map((k) => canonical(k, os));
      expect(new Set(hyper).size).toBe(hyper.length);
      // The Hyper layer stays clear of what the system keeps.
      const reserved = new Set(reservedChords(os).map((r) => r.chord));
      expect(hyper.filter((h) => reserved.has(h!))).toEqual([]);
      // Zoom out to the desk's key is nobody else's: not the system's, the Browser's or text editing's.
      expect(reserved.has(canonical(DEFAULT_KEYS["zoomout.toggle"]!, os)!)).toBe(false);
      // Standing in the Commons' key likewise: nobody else's, and no other default's.
      const commons = canonical(DEFAULT_KEYS["commons.toggle"] ?? "", os);
      expect(commons).toBe("Mod+Shift+H");
      expect(reserved.has(commons ?? "")).toBe(false);
      expect(keys.filter((k) => k === commons)).toHaveLength(1);
    }
  });
});

describe("the Browser's fixed chords", () => {
  const owned = (os: "mac" | "windows" | "linux") => new Map(reservedChords(os).map((r) => [r.chord, r.owner]));
  it("reserves reopen window, back to the pinned page and copy as Markdown on every system", () => {
    for (const os of ["mac", "windows", "linux"] as const) {
      const map = owned(os);
      for (const c of ["Mod+Alt+Shift+T", "Mod+Enter", "Mod+Alt+Shift+C", "Mod+Alt+Shift+S", "Mod+Alt+Shift+N", "Mod+Shift+B"]) expect(map.get(String(canonical(c, os))), `${os} ${c}`).toMatch(/Browser/);
    }
  });
  it("reserves New Tab in Group (Mod+Alt+T) for the Browser on a Mac only; Linux keeps it for the terminal", () => {
    expect(owned("mac").get(String(canonical("Mod+Alt+T", "mac")))).toMatch(/Browser/);
    expect(owned("linux").get(String(canonical("Mod+Alt+T", "linux")))).toBe("your desktop");
    expect(owned("windows").has(String(canonical("Mod+Alt+T", "windows")))).toBe(false);
  });
});

describe("what a Linux desktop keeps", () => {
  it("names the window keys of GNOME and KDE, and explains Super and Alt in Linux words", () => {
    const at = new Map(reservedChords("linux").map((r) => [r.chord, r.note]));
    expect(at.get("Alt+F2")).toMatch(/^Run a command\./);
    expect(at.get("Alt+`")).toMatch(/^Switch windows of one app\./);
    expect(at.get("Alt+Space")).toBeTruthy();
    expect(reservedChords("windows").some((r) => r.chord === "Alt+F2")).toBe(false);
    const o = { os: "linux" as const, hyper: false };
    expect(checkChord("Super+K", "openSettings", "key", {}, o)).toMatchObject({ kind: "reserved", owner: "your desktop", note: "The desktop keeps the Super key for its own shortcuts." });
    expect(checkChord("Alt+J", "openSettings", "key", {}, o)).toEqual({ kind: "invalid", reason: "Alt on its own opens menus and moves windows. Add Ctrl or Hyper." });
    expect(checkChord("Alt+J", "openSettings", "key", {}, { ...o, os: "mac" })).toMatchObject({ reason: expect.stringMatching(/^⌥ on its own types characters/) });
  });
});

describe("Linux's Unicode entry", () => {
  it("reserves Ctrl+Shift+U on Linux (GTK and IBus start a code-point entry with it) and nowhere else", () => {
    const has = (os: "mac" | "windows" | "linux") => reservedChords(os).find((r) => r.chord === canonical("Mod+Shift+U", os));
    expect(has("linux")?.owner).toBe("your desktop");
    expect(has("linux")?.note).toMatch(/Unicode/);
    expect(has("mac")).toBeUndefined();
    expect(has("windows")).toBeUndefined();
  });
});

describe("recording", () => {
  it("accepts a free chord and says when it is already the key", () => {
    expect(checkChord("Mod+Shift+J", "closeView", "key", {}, mac)).toEqual({ kind: "ok", chord: "Mod+Shift+J" });
    expect(checkChord("Mod+W", "closeView", "key", {}, mac)).toEqual({ kind: "same", chord: "Mod+W" });
  });

  it("refuses keys that typing would set off, and ⌥ alone, which belongs to Copy as call", () => {
    expect(checkChord("J", "closeView", "key", {}, mac).kind).toBe("invalid");
    expect(checkChord("Shift+J", "closeView", "key", {}, mac).kind).toBe("invalid");
    const alt = checkChord("Alt+J", "closeView", "key", {}, mac);
    expect(alt.kind === "invalid" && alt.reason).toContain("shows the command behind an action");
    expect(checkChord("Alt+Shift+J", "closeView", "key", {}, win).kind).toBe("invalid");
    expect(checkChord("Escape", "closeView", "key", {}, mac).kind).toBe("invalid");
    expect(checkChord("F6", "closeView", "key", {}, mac).kind).toBe("ok");
    expect(checkChord("Mod+J", "closeView", "hyper", {}, macH).kind).toBe("invalid");
  });

  it("explains the system's keys and other apps' keys, never takes them", () => {
    expect(checkChord("Mod+Q", "closeView", "key", {}, mac)).toMatchObject({ kind: "reserved", owner: "macOS" });
    expect(checkChord("Mod+C", "closeView", "key", {}, win)).toMatchObject({ kind: "reserved", owner: "Copy, paste and undo" });
    expect(checkChord("Mod+T", "closeView", "key", {}, mac)).toMatchObject({ kind: "reserved", owner: expect.stringContaining("Browser") });
    // Agent storage in the Browser (⌥⌘K, Ctrl+Alt+K) is the Browser's while a Browser pane has focus.
    for (const os of [mac, win]) expect(checkChord("Mod+Alt+K", "closeView", "key", {}, os)).toMatchObject({ kind: "reserved", owner: expect.stringContaining("Browser") });
    expect(checkChord("Hyper+W", "toggleSidebar", "hyper", {}, win)).toMatchObject({ kind: "reserved", owner: "Windows" });
    expect(checkChord("Hyper+W", "toggleSidebar", "hyper", {}, macH).kind).toBe("ok");
    expect(checkChord("Super+K", "closeView", "key", {}, win)).toMatchObject({ kind: "reserved" });
  });

  it("Standing in the Commons holds ⌘⇧H (Ctrl+Shift+H), under Layout, where it can be moved like any key", () => {
    expect(checkChord("Mod+Shift+H", "closeView", "key", {}, mac)).toEqual({ kind: "taken", chord: "Mod+Shift+H", by: { cmd: "commons.toggle", slot: "key" } });
    expect(checkChord("Ctrl+Shift+H", "closeView", "key", {}, win)).toEqual({ kind: "taken", chord: "Mod+Shift+H", by: { cmd: "commons.toggle", slot: "key" } });
    expect(DEFAULT_KEYS["commons.toggle"]).toBe("Mod+Shift+H");
    expect(formatChord("Mod+Shift+H", "mac")).toBe("⇧⌘H");
    expect(formatChord("Mod+Shift+H", "windows")).toBe("Ctrl+Shift+H");
    expect(buildCatalog([], () => true, []).find((e) => e.cmd === "commons.toggle")).toMatchObject({ group: "Layout", title: "Show panes standing around you, or go back" });
  });

  it("names the action that holds a taken chord, so it can be moved", () => {
    expect(checkChord("Mod+K", "closeView", "key", {}, mac)).toEqual({ kind: "taken", chord: "Mod+K", by: { cmd: "togglePalette", slot: "key" } });
    expect(checkChord("Hyper+S", "toggleAgent", "hyper", {}, macH)).toEqual({ kind: "taken", chord: "Hyper+S", by: { cmd: "toggleSidebar", slot: "hyper" } });
    // Once moved, the old key is free.
    const moved = assign({}, "closeView", "key", "Mod+K", mac, { cmd: "togglePalette", slot: "key" });
    expect(checkChord("Mod+K", "openShortcuts", "key", moved, mac)).toEqual({ kind: "taken", chord: "Mod+K", by: { cmd: "closeView", slot: "key" } });
    expect(checkChord("Mod+K", "closeView", "key", moved, mac).kind).toBe("same");
  });
});

describe("catalog and map", () => {
  const palette = [
    { name: "openInbox", title: "Open inbox", keywords: ["inbox"] },
    { name: "focusMode", title: "Focus mode: on" },
    { name: "focusMode", title: "Focus mode: off" },
    { name: "openApps", title: "Open app…" },
    { name: "pane.dock", title: "Dock pane" },
  ];
  const runnable = (n: string) => n !== "openApps";
  const cat = buildCatalog(palette, runnable, [{ id: "dev.mini.notes", name: "Notes" }, { id: "dev.mini.agent", name: "Agent" }]);

  it("one row per runnable command with a stable title, Mini's areas first, then each app under its name", () => {
    expect(cat.filter((e) => e.cmd === "focusMode")).toHaveLength(1);
    expect(cat.find((e) => e.cmd === "focusMode")?.title).toBe("Focus mode");
    expect(cat.some((e) => e.cmd === "openApps")).toBe(false);
    const groups = groupCatalog(cat).map(([g]) => g);
    expect(groups.slice(0, 2)).toEqual(["The bar and Mini", "Panes"]);
    expect(groups.slice(-2)).toEqual(["Agent", "Notes"]);
    expect(cat.find((e) => e.cmd === "open:dev.mini.notes")).toMatchObject({ title: "Open Notes", group: "Notes" });
  });

  it("finds an action by its words, its group or its key", () => {
    expect(findActions(cat, "inbox").map((e) => e.cmd)).toEqual(["openInbox"]);
    expect(findActions(cat, "notes").map((e) => e.cmd)).toEqual(["open:dev.mini.notes"]);
    expect(findActions(cat, "pane 3").map((e) => e.cmd)).toEqual(["pane.focus.3"]);
    expect(findActions(cat, "⌘W", (c) => (c === "closeView" ? "⌘W" : "")).map((e) => e.cmd)).toEqual(["closeView"]);
    expect(findActions(cat, "zzz")).toEqual([]);
  });

  it("lights each Hyper shortcut on what it acts on, and pane chords only on panes the window has", () => {
    const labels = mapLabels(bindings({}, macH), cat, 3);
    const chords = labels.map((l) => l.chord);
    expect(chords).toContain("Hyper+3");
    expect(chords).not.toContain("Hyper+4");
    expect(labels.find((l) => l.chord === "Hyper+S")?.target).toEqual({ kind: "sidebar" });
    expect(labels.find((l) => l.chord === "Hyper+2")?.target).toEqual({ kind: "pane", index: 2 });
    expect(labels.find((l) => l.chord === "Hyper+Space")?.target).toEqual({ kind: "band" });
    // A key the person recorded with Hyper held shows too.
    const own = mapLabels(bindings(assign({}, "openInbox", "key", "Hyper+J", mac), macH), cat, 1);
    expect(own.find((l) => l.chord === "Hyper+J")?.title).toBe("Open inbox");
    expect(mapLabels(bindings({}, mac), cat, 3)).toEqual([]);
  });
});

describe("runChordOf: a moved chord as what its press looks like", () => {
  it("reads the physical key and the four modifiers for the platform", () => {
    expect(runChordOf("Mod+Shift+Y", "windows")).toEqual({ key: "Mod+Shift+Y", code: "KeyY", ctrl: true, alt: false, shift: true, meta: false });
    expect(runChordOf("Mod+Shift+Y", "mac")).toEqual({ key: "Mod+Shift+Y", code: "KeyY", ctrl: false, alt: false, shift: true, meta: true });
    expect(runChordOf("Mod+Ctrl+7", "mac")).toEqual({ key: "Mod+Ctrl+7", code: "Digit7", ctrl: true, alt: false, shift: false, meta: true });
    expect(runChordOf("Alt+4", "linux")).toEqual({ key: "Alt+4", code: "Digit4", ctrl: false, alt: true, shift: false, meta: false });
    expect(runChordOf("Mod+Super+,", "linux")).toEqual({ key: "Mod+Super+,", code: "Comma", ctrl: true, alt: false, shift: false, meta: true });
    expect(runChordOf("Mod+ArrowRight", "mac")?.code).toBe("ArrowRight");
    expect(runChordOf("Mod+F5", "mac")?.code).toBe("F5");
    expect(runChordOf("Mod+/", "mac")?.code).toBe("Slash");
  });
  it("is null for a chord a frame must not take: no command key, Hyper (its own path), a bare or shifted key, Alt on a Mac", () => {
    for (const c of ["G", "Shift+G", "F5", "Hyper+G", "Alt+G", "Alt+Shift+G", "Mod+", "nonsense"]) expect(runChordOf(c, "mac"), c).toBeNull();
    for (const c of ["G", "Shift+G", "F5", "Hyper+G", "Shift+Alt+" , "nonsense"]) expect(runChordOf(c, "windows"), c).toBeNull();
    expect(runChordOf("Alt+4", "windows")).not.toBeNull();
    expect(runChordOf("Mod+Alt+G", "mac")).not.toBeNull();
  });
});
