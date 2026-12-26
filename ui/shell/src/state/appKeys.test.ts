// The apps' own keys beside Mini's (Settings › Shortcuts): what a frame is told, what clashes, and free keys near a taken one.
import { describe, expect, it } from "vitest";
import * as MINI from "@mini/types/appIds";
import { APP_KEYS, appKeyCommand } from "@mini/types/appKeys";
import { isAppKeyMove } from "@mini/types/appKeyMoves";
import { appSheetGroup } from "./shortcutsSheetModel";
import { appBindings, appEntries, appKeyMoves, assign, bindingOf, bindings, canonical, checkChord, freeChords, parsePrefs, pressOf, resetTo, serializePrefs, type Os, type Overrides } from "./shortcutsModel";

const OSES: Os[] = ["mac", "windows", "linux"];
const newNote = appKeyCommand(MINI.notes, "new"), preview = appKeyCommand(MINI.notes, "preview");
const linux = { os: "linux" as const, hyper: false }, mac = { os: "mac" as const, hyper: false };

describe("the table on every platform", () => {
  it("has chords a frame can recognise, one meaning each", () => {
    for (const os of OSES) for (const [app, rows] of Object.entries(APP_KEYS)) {
      const on = appBindings({}, app, os).map((b) => b.chord);
      expect(on.length, `${app} ${os}`).toBe(rows.length);
      expect(on.filter((c, i) => on.indexOf(c) !== i), `${app} ${os}`).toEqual([]);
      for (const c of on) expect(pressOf(c, os), `${app} ${os} ${c}`).toBeTruthy();
    }
  });
});

describe("a moved app key", () => {
  it("goes to its app only, and never runs in the shell", () => {
    const o = assign({}, preview, "key", "Mod+Shift+J", linux);
    expect(o).toEqual({ [preview]: { key: "Mod+Shift+J" } });
    expect(bindings(o, linux).some((b) => b.cmd === preview)).toBe(false);
    const moves = appKeyMoves(o, MINI.notes, "linux");
    expect(moves).toEqual([{ from: { key: "Mod+E", code: "KeyE", ctrl: true, alt: false, shift: false, meta: false }, to: { key: "Mod+Shift+J", code: "KeyJ", ctrl: true, alt: false, shift: true, meta: false }, was: "Mod+E", now: "Mod+Shift+J" }]);
    expect(moves.every(isAppKeyMove)).toBe(true);
    expect(appKeyMoves(o, MINI.files, "linux")).toEqual([]);
  });

  it("is kept, taken away and put back like any other", () => {
    const none = assign({}, newNote, "key", null, linux);
    expect(appKeyMoves(none, MINI.notes, "linux")[0]).toMatchObject({ to: null, now: null });
    expect(parsePrefs(serializePrefs({ overrides: none, capsHyper: false })).overrides).toEqual(none);
    expect(bindingOf(resetTo(none, newNote), newNote, "key", linux)).toBe("Mod+N");
    // Back on its own key: nothing is kept.
    expect(assign(none, newNote, "key", "Mod+N", linux)).toEqual({});
  });

  it("reads a Mac's own key where it has one", () => {
    const tab = appKeyCommand(MINI.terminal, "newTab");
    expect([bindingOf({}, tab, "key", mac), bindingOf({}, tab, "key", linux)]).toEqual(["Mod+T", "Mod+Shift+T"]);
  });
});

describe("recording one", () => {
  const check = (chord: string, cmd = preview, o: Overrides = {}, on: { os: Os; hyper: boolean } = linux) => checkChord(chord, cmd, "key", o, on);
  it("may have a key another app has", () => {
    expect(check("Mod+Shift+D")).toMatchObject({ kind: "taken", kept: true }); // Mini has it
    expect(check("Mod+Shift+J")).toEqual({ kind: "ok", chord: "Mod+Shift+J" }); // the Agent and the Terminal have it
    expect(check("Mod+T")).toEqual({ kind: "ok", chord: "Mod+T" }); // the Browser's
  });
  it("says who has it in the same app, and that a shared key stays", () => {
    expect(check("Mod+N")).toEqual({ kind: "taken", chord: "Mod+N", by: { cmd: newNote, slot: "key" } });
    expect(check("Mod+Z").kind).toBe("reserved");
    expect(check("Mod+K")).toMatchObject({ kind: "taken", kept: true, by: { cmd: "togglePalette" } });
  });
  it("wants a modifier for a key that had one, and lets a plain key stay plain", () => {
    expect(check("Y").kind).toBe("invalid");
    const card = appKeyCommand(MINI.teamboard, "create");
    expect(check("N", card)).toEqual({ kind: "ok", chord: "N" });
    expect(check("J", card)).toMatchObject({ kind: "taken" });
    expect(check("Enter", card).kind).toBe("invalid");
  });
  it("cannot change a fixed one", () => {
    expect(check("Mod+J", appKeyCommand(MINI.browser, "newTab")).kind).toBe("invalid");
  });
  it("keeps the system's keys on each platform", () => {
    expect(check("Mod+Q", preview, {}, mac).kind).toBe("reserved");
    expect(check("Super+E", preview, {}, { os: "windows", hyper: false })).toMatchObject({ kind: "reserved", owner: "Windows" });
  });
});

describe("free keys", () => {
  it("offers keys that can be had, near the one wanted", () => {
    for (const os of OSES) {
      const o = { os, hyper: false }, got = freeChords(preview, "Change between Write and Preview", "Mod+N", {}, o);
      expect(got.length, os).toBe(3);
      for (const c of got) expect(checkChord(c, preview, "key", {}, o), `${os} ${c}`).toEqual({ kind: "ok", chord: canonical(c, os) });
    }
  });
});

it("lists the keys of the apps that are here", () => {
  const list = appEntries([{ id: MINI.notes, name: "Notes" }, { id: "com.acme.none", name: "Acme" }]);
  expect(list).toHaveLength(APP_KEYS[MINI.notes]!.length);
  expect(list[0]).toMatchObject({ cmd: newNote, group: "Notes", app: MINI.notes });
});

it("puts the front app's keys on the shortcuts sheet, where they are now", () => {
  const [group] = appSheetGroup({ id: MINI.notes, name: "Notes" }, { [preview]: { key: "Mod+Shift+J" }, [newNote]: { key: null } }, "linux");
  const [title, rows] = group!;
  expect(title).toBe("In Notes");
  expect(rows.find((r) => r.cmd === preview)?.chords).toEqual(["Mod+Shift+J"]);
  expect(rows.find((r) => r.cmd === newNote)).toMatchObject({ chords: [], noKey: true });
  expect(appSheetGroup({ id: "com.acme.none", name: "Acme" }, {}, "linux")).toEqual([]);
  expect(appSheetGroup(undefined, {}, "linux")).toEqual([]);
});
