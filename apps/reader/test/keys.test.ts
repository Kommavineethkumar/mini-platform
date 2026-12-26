import { describe, expect, it } from "vitest";
import type { PlatformKind } from "@mini/kit";
import { ariaKeys, BINDINGS, COMMENT_KEYS, findBindings, matchCommentKey, matchKey, shownKeys, spokenKeys, type CommandId, type KeyBinding, type KeyLike } from "../src/keys";

const ctx = { ready: true, typing: false, view: "page", presenting: false } as const;
const k = (key: string, m: Partial<KeyLike> = {}): KeyLike => ({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...m });

describe("key table", () => {
  it("keeps every existing key", () => {
    const want: [string, CommandId][] = [["n", "next"], ["]", "next"], ["ArrowRight", "next"], ["p", "prev"], ["[", "prev"], ["ArrowLeft", "prev"],
      ["Home", "first"], ["End", "last"], ["g", "gotoPage"], ["r", "toggleView"], ["t", "cycleMode"], ["h", "toggleHdr"],
      ["+", "sizeUp"], ["=", "sizeUp"], ["-", "sizeDown"], ["_", "sizeDown"], ["s", "toggleSidebar"], ["Escape", "escape"]];
    for (const [key, id] of want) {
      expect(matchKey(k(key), ctx)).toBe(id);
      expect(matchKey(k(key), { ...ctx, view: "reflow" })).toBe(id);
    }
    expect(matchKey(k("f", { ctrlKey: true }), ctx)).toBe("find");
    expect(matchKey(k("f", { metaKey: true }), ctx)).toBe("find");
  });
  it("/ goes to Find in PDF from the page, but types a slash in a field", () => {
    expect(matchKey(k("/"), ctx)).toBe("find");
    expect(matchKey(k("/"), { ...ctx, view: "reflow" })).toBe("find");
    expect(matchKey(k("/"), { ...ctx, typing: true })).toBeNull();
    expect(matchKey(k("?", { shiftKey: true }), ctx)).toBe("shortcuts");
  });
  it("line spacing is a reading-view key: L in page view changes nothing and is not offered there", () => {
    expect(matchKey(k("l"), { ...ctx, view: "reflow" })).toBe("lineHeight");
    expect(matchKey(k("l"), ctx)).toBeNull();
    expect(BINDINGS.find((b) => b.id === "lineHeight")?.view).toBe("reflow");
  });
  it("ignores plain keys while typing, but not Escape or find", () => {
    const typing = { ...ctx, typing: true };
    expect(matchKey(k("n"), typing)).toBeNull();
    expect(matchKey(k("Escape"), typing)).toBe("escape");
    expect(matchKey(k("f", { metaKey: true }), typing)).toBe("find");
  });
  it("ignores plain keys until a document is ready, but not Escape or find", () => {
    const loading = { ...ctx, ready: false };
    expect(matchKey(k("n"), loading)).toBeNull();
    expect(matchKey(k("Escape"), loading)).toBe("escape");
    expect(matchKey(k("f", { ctrlKey: true }), loading)).toBe("find");
  });
  it("does not fire plain keys with a modifier", () => {
    expect(matchKey(k("r", { metaKey: true }), ctx)).toBeNull();
    expect(matchKey(k("r", { ctrlKey: true }), ctx)).toBeNull();
    expect(matchKey(k("r", { altKey: true }), ctx)).toBeNull();
    expect(matchKey(k("f"), ctx)).toBeNull();
  });
  it("lets Shift through on plain keys", () => expect(matchKey(k("+", { shiftKey: true }), ctx)).toBe("sizeUp"));
  it("with words selected, Shift with an arrow, Home or End is left to take more of them", () => {
    for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
      expect(matchKey(k(key, { shiftKey: true }), { ...ctx, selecting: true })).toBeNull();
      expect(matchKey(k(key), { ...ctx, selecting: true })).not.toBeNull();
      expect(matchKey(k(key, { shiftKey: true }), ctx)).not.toBeNull();
    }
  });
  it("M selects a paragraph in both views", () => {
    expect(matchKey(k("m"), { ...ctx, view: "reflow" })).toBe("selectText");
    expect(matchKey(k("m"), ctx)).toBe("selectText");
  });
  it("Ctrl or ⌘ with plus, minus and 0 zooms, however the keyboard types plus, and also from a field", () => {
    for (const m of [{ ctrlKey: true }, { metaKey: true }]) for (const c of [ctx, { ...ctx, typing: true }]) {
      expect(matchKey(k("=", m), c)).toBe("sizeUp");
      expect(matchKey(k("+", { ...m, shiftKey: true }), c)).toBe("sizeUp");
      expect(matchKey(k("+", m), c)).toBe("sizeUp");
      expect(matchKey(k("-", m), c)).toBe("sizeDown");
      expect(matchKey(k("0", m), c)).toBe("zoomReset");
    }
    expect(matchKey(k("=", { ctrlKey: true, altKey: true }), ctx)).toBeNull();
    expect(matchKey(k("0", { ctrlKey: true }), { ...ctx, view: "reflow" })).toBeNull();
  });
  it("F3 and Ctrl+G go to the next match, Shift+F3 to the one before, also from the find field", () => {
    for (const c of [ctx, { ...ctx, typing: true }]) {
      expect(matchKey(k("F3"), c)).toBe("findNext");
      expect(matchKey(k("F3", { shiftKey: true }), c)).toBe("findPrev");
      expect(matchKey(k("g", { ctrlKey: true }), c)).toBe("findNext");
    }
    // Ctrl+Shift+G is Mini's own.
    expect(matchKey(k("G", { ctrlKey: true, shiftKey: true }), ctx)).toBeNull();
  });
  it("only Escape works while presenting", () => {
    const p = { ...ctx, presenting: true };
    expect(matchKey(k("r"), p)).toBeNull(); expect(matchKey(k("s"), p)).toBeNull(); expect(matchKey(k("Escape"), p)).toBe("escape");
  });
  it("has no two bindings on the same key in the same view", () => {
    const seen = new Set<string>();
    for (const b of BINDINGS) for (const key of b.keys) {
      for (const view of b.view ? [b.view] : ["page", "reflow"]) {
        const id = `${key}|${view}`;
        expect(seen.has(id), id).toBe(false);
        seen.add(id);
      }
    }
  });
  it("Shift+H is the hand tool in the page view only", () => {
    expect(matchKey(k("H", { shiftKey: true }), ctx)).toBe("toggleHand");
    expect(matchKey(k("H", { shiftKey: true }), { ...ctx, view: "reflow" })).toBeNull();
    expect(matchKey(k("H", { shiftKey: true }), { ...ctx, typing: true })).toBeNull();
    expect(matchKey(k("H", { shiftKey: true, ctrlKey: true }), ctx)).toBeNull();
    expect(matchKey(k("H", { shiftKey: true, metaKey: true }), ctx)).toBeNull();
    expect(matchKey(k("H", { shiftKey: true, altKey: true }), ctx)).toBeNull();
    // Plain h stays Extra contrast; H without Shift (Caps Lock) is neither.
    expect(matchKey(k("h"), ctx)).toBe("toggleHdr");
    expect(matchKey(k("H"), ctx)).toBeNull();
    expect(ariaKeys("toggleHand")).toBe("Shift+H");
  });
  it("ariaKeys expands Mod", () => {
    expect(ariaKeys("find")).toBe("Control+F Meta+F /");
    expect(ariaKeys("toggleSidebar")).toBe("S");
    expect(ariaKeys("sizeUp")).toBe("+ = Control++ Meta++");
  });
});

// Every command, named here so a new one cannot be left out of the table: the type check fails until it is listed.
const EVERY_COMMAND: Record<CommandId, true> = {
  next: true, prev: true, first: true, last: true, gotoPage: true, goBack: true, toggleView: true, cycleMode: true, toggleHdr: true,
  sizeUp: true, sizeDown: true, bookmark: true, zoomReset: true, rotateRight: true, rotateLeft: true, toggleHand: true, present: true, lineHeight: true,
  toggleSidebar: true, find: true, findNext: true, findPrev: true, selectText: true, escape: true, properties: true, print: true, saveCopy: true, shortcuts: true, draw: true,
};

describe("presenting key (Task 18)", () => {
  const P = (m: Partial<KeyLike> = {}) => k("P", { shiftKey: true, ...m });
  it("Shift+P is present in the page view only", () => {
    expect(matchKey(P(), ctx)).toBe("present");
    expect(matchKey(P(), { ...ctx, view: "reflow" })).toBeNull();
  });
  it("is not live while typing, with Ctrl, Meta or Alt, or before a document is ready", () => {
    expect(matchKey(P(), { ...ctx, typing: true })).toBeNull();
    for (const m of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect(matchKey(P(m), ctx), JSON.stringify(m)).toBeNull();
    expect(matchKey(P(), { ...ctx, ready: false })).toBeNull();
  });
  it("is not handled again while presenting, and plain p is still prev", () => {
    expect(matchKey(P(), { ...ctx, presenting: true })).toBeNull();
    expect(matchKey(k("p"), ctx)).toBe("prev");
  });
  it("is written for a screen reader and the toolbar", () => {
    expect(ariaKeys("present")).toBe("Shift+P");
    expect(BINDINGS.find((b) => b.id === "present")).toMatchObject({ label: "Present", group: "View", view: "page" });
  });
});

describe("back to where you were (Alt+Left)", () => {
  const left = (m: Partial<KeyLike> = {}) => k("ArrowLeft", m);
  it("is Alt+Left alone; plain Left still turns the page, and Mini's own Alt+Shift+Left is left to Mini", () => {
    expect(matchKey(left({ altKey: true }), ctx)).toBe("goBack");
    expect(matchKey(left(), ctx)).toBe("prev");
    expect(matchKey(left({ altKey: true, shiftKey: true }), ctx)).toBeNull();
    expect(matchKey(left({ altKey: true, ctrlKey: true }), ctx)).toBeNull();
  });
  it("is not live while typing, presenting, or with no PDF open", () => {
    for (const c of [{ typing: true }, { presenting: true }, { ready: false }]) expect(matchKey(left({ altKey: true }), { ...ctx, ...c }), JSON.stringify(c)).toBeNull();
  });
});

describe("key table, every key named (17c)", () => {
  it("matches each key added since the first table", () => {
    expect(matchKey(k("R", { shiftKey: true }), ctx)).toBe("rotateRight");
    expect(matchKey(k("0"), ctx)).toBe("zoomReset");
    expect(matchKey(k("H", { shiftKey: true }), ctx)).toBe("toggleHand");
    expect(matchKey(k("r"), ctx)).toBe("toggleView");
    expect(matchKey(k("h"), ctx)).toBe("toggleHdr");
    expect(matchKey(k("i", { ctrlKey: true }), ctx)).toBe("properties");
    expect(matchKey(k("i", { metaKey: true }), ctx)).toBe("properties");
  });
  it("holds a chord's Shift and Alt exactly as written (17c-b)", () => {
    expect(matchKey(k("F", { ctrlKey: true, shiftKey: true }), ctx)).toBeNull();
    expect(matchKey(k("f", { ctrlKey: true, altKey: true }), ctx)).toBeNull();
    expect(matchKey(k("i", { metaKey: true, altKey: true }), ctx)).toBeNull();
    expect(matchKey(k("I", { ctrlKey: true, shiftKey: true }), ctx)).toBeNull();
  });
  it("keeps a chord live while typing, and a key without a document only where the table says (17c-c)", () => {
    expect(matchKey(k("i", { ctrlKey: true }), { ...ctx, typing: true })).toBe("properties");
    expect(matchKey(k("i", { metaKey: true }), { ...ctx, ready: false })).toBeNull();
    expect(matchKey(k("f", { ctrlKey: true }), { ...ctx, typing: true })).toBe("find");
    expect(matchKey(k("f", { ctrlKey: true }), { ...ctx, ready: false })).toBe("find");
    expect(matchKey(k("Escape"), { ...ctx, typing: true })).toBe("escape");
    expect(matchKey(k("Escape"), { ...ctx, ready: false })).toBe("escape");
  });
  it("? (typed with Shift) opens the shortcuts with or without a document, but not while typing (17c-c)", () => {
    const question = k("?", { shiftKey: true });
    expect(matchKey(question, ctx)).toBe("shortcuts");
    expect(matchKey(question, { ...ctx, view: "reflow" })).toBe("shortcuts");
    expect(matchKey(question, { ...ctx, ready: false })).toBe("shortcuts");
    expect(matchKey(question, { ...ctx, typing: true })).toBeNull();
    expect(matchKey(question, { ...ctx, ready: false, typing: true })).toBeNull();
    expect(ariaKeys("shortcuts")).toBe("?");
  });
  it("lists every command exactly once, each with a label", () => {
    expect(BINDINGS.map((b) => b.id).sort()).toEqual(Object.keys(EVERY_COMMAND).sort());
    for (const b of BINDINGS) expect(b.label.trim(), b.id).not.toBe("");
  });
  it("ariaKeys writes Properties' chord for both platforms", () => expect(ariaKeys("properties")).toBe("Control+I Meta+I"));
  it("Mod+I with Caps Lock on (the key reported as \"I\", no Shift) still opens Properties", () => {
    expect(matchKey(k("I", { ctrlKey: true }), ctx)).toBe("properties");
    expect(matchKey(k("I", { metaKey: true }), ctx)).toBe("properties");
  });
  it("? with Ctrl, with ⌘ or with Alt is not the shortcuts sheet", () => {
    for (const m of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(matchKey(k("?", { shiftKey: true, ...m }), ctx), JSON.stringify(m)).toBeNull();
    }
  });
});

describe("spokenKeys (17c-k)", () => {
  const PLATFORMS: PlatformKind[] = ["mac", "windows"];
  it("says every key of every binding in letters, digits and spaces only", () => {
    for (const p of PLATFORMS) for (const b of BINDINGS) {
      for (const said of spokenKeys(b.id, p)) expect(said, `${b.id} on ${p}`).toMatch(/^[A-Za-z0-9 ]+$/);
    }
  });
  it("gives one spoken form per shown key, in the same order", () => {
    for (const p of PLATFORMS) for (const b of BINDINGS) expect(spokenKeys(b.id, p).length, `${b.id} on ${p}`).toBe(shownKeys(b.id, p).length);
  });
  it("names keys, punctuation and modifiers as each platform says them", () => {
    for (const p of PLATFORMS) {
      expect(spokenKeys("next", p)).toEqual(["N", "right bracket", "Right arrow"]);
      expect(spokenKeys("prev", p)).toEqual(["P", "left bracket", "Left arrow"]);
      expect(spokenKeys("first", p)).toEqual(["Home"]);
      expect(spokenKeys("last", p)).toEqual(["End"]);
      expect(spokenKeys("sizeUp", p)).toEqual(["plus", "equals", p === "mac" ? "Command plus" : "Control plus"]);
      expect(spokenKeys("sizeDown", p)).toEqual(["minus", "underscore", p === "mac" ? "Command minus" : "Control minus"]);
      expect(spokenKeys("zoomReset", p)).toEqual(["0", p === "mac" ? "Command 0" : "Control 0"]);
      expect(spokenKeys("rotateRight", p)).toEqual(["Shift R"]);
      expect(spokenKeys("shortcuts", p)).toEqual(["question mark"]);
      expect(spokenKeys("escape", p)).toEqual(["Escape"]);
      expect(spokenKeys("saveCopy", p)).toEqual([]);
    }
    expect(spokenKeys("find", "mac")).toEqual(["Command F", "slash"]);
    expect(spokenKeys("find", "windows")).toEqual(["Control F", "slash"]);
    expect(spokenKeys("properties", "mac")).toEqual(["Command I"]);
    expect(spokenKeys("properties", "windows")).toEqual(["Control I"]);
  });
  it("says keys no binding uses yet: Option or Alt, the other arrows, pages, Enter, Space, slash", () => {
    const table = BINDINGS as KeyBinding[];
    const probe: KeyBinding = { id: "probe" as CommandId, label: "Probe", group: "Tools",
      keys: ["Mod+Alt+/", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Enter", " ", "F5"] };
    table.push(probe);
    try {
      expect(spokenKeys(probe.id, "mac")).toEqual(["Command Option slash", "Up arrow", "Down arrow", "Page up", "Page down", "Enter", "Space", "F5"]);
      expect(spokenKeys(probe.id, "windows")).toEqual(["Control Alt slash", "Up arrow", "Down arrow", "Page up", "Page down", "Enter", "Space", "F5"]);
    } finally {
      table.splice(table.indexOf(probe), 1);
    }
  });
});

describe("Print: Mod+P (19b-f)", () => {
  it("matches with Ctrl and with Meta, in the page view and the reading view, upper or lower case", () => {
    for (const view of ["page", "reflow"] as const) {
      expect(matchKey(k("p", { ctrlKey: true }), { ...ctx, view })).toBe("print");
      expect(matchKey(k("p", { metaKey: true }), { ...ctx, view })).toBe("print");
    }
    expect(matchKey(k("P", { ctrlKey: true }), ctx)).toBe("print");
  });
  it("stays live while typing", () => {
    expect(matchKey(k("p", { ctrlKey: true }), { ...ctx, typing: true })).toBe("print");
    expect(matchKey(k("p", { metaKey: true }), { ...ctx, typing: true })).toBe("print");
  });
  it("does not match with Shift or Alt", () => {
    expect(matchKey(k("P", { ctrlKey: true, shiftKey: true }), ctx)).toBeNull();
    expect(matchKey(k("p", { metaKey: true, altKey: true }), ctx)).toBeNull();
  });
  it("needs a document, and is dead while presenting", () => {
    expect(matchKey(k("p", { ctrlKey: true }), { ...ctx, ready: false })).toBeNull();
    expect(matchKey(k("p", { metaKey: true }), { ...ctx, presenting: true })).toBeNull();
  });
  it("leaves plain P as the previous page", () => {
    expect(matchKey(k("p"), ctx)).toBe("prev");
  });
  it("is drawn from the table: aria keys, the Tools group and a spoken form", () => {
    expect(ariaKeys("print")).toBe("Control+P Meta+P");
    expect(BINDINGS.find((b) => b.id === "print")).toMatchObject({ label: "Print", group: "Tools" });
    expect(spokenKeys("print", "mac")).toEqual(["Command P"]);
    expect(spokenKeys("print", "windows")).toEqual(["Control P"]);
  });
});

describe("findBindings: the sheet's Find a shortcut field (APP-READER-12)", () => {
  const ids = (q: string, platform: PlatformKind = "mac") => findBindings(q, platform).map((b) => b.id);
  const withKeys = BINDINGS.filter((b) => b.keys.length > 0).map((b) => b.id);

  it("keeps every binding with keys, in table order, for an empty or blank query", () => {
    expect(ids("")).toEqual(withKeys);
    expect(ids("   ")).toEqual(withKeys);
  });
  it("never finds a binding the sheet does not show (no keys)", () => {
    expect(ids("rotate left")).toEqual([]);
    expect(ids("save a copy")).toEqual([]);
    expect(ids("rotate")).toEqual(["rotateRight"]);
  });
  it("finds by part of a label, ignoring case", () => {
    expect(ids("pres")).toEqual(["present"]);
    expect(ids("ZOOM")).toEqual(["sizeUp", "sizeDown", "zoomReset"]);
  });
  it("needs every word, each anywhere in the row", () => {
    expect(ids("zoom out")).toEqual(["sizeDown"]);
    expect(ids("page next")).toEqual(["next"]);
    expect(ids("zoom nothing-like-this")).toEqual([]);
  });
  it("finds by group and by the view a binding works in", () => {
    expect(ids("tools")).toEqual(BINDINGS.filter((b) => b.group === "Tools" && b.keys.length > 0).map((b) => b.id));
    expect(ids("page view")).toEqual(BINDINGS.filter((b) => b.view === "page" && b.keys.length > 0).map((b) => b.id));
  });
  it("finds by a key as each platform draws it", () => {
    expect(ids("⌘F", "mac")).toEqual(["find"]);
    expect(ids("⌘F", "windows")).toEqual([]);
    expect(ids("ctrl+f", "windows")).toEqual(["find"]);
    expect(ids("⇧P", "mac")).toEqual(["present"]);
    expect(ids("→")).toEqual(["next"]);
  });
  it("finds by a key as a screen reader says it, and by the key itself", () => {
    expect(ids("question mark")).toEqual(["shortcuts"]);
    expect(ids("?")).toEqual(["shortcuts"]);
    expect(ids("right arrow")).toEqual(["next"]);
    expect(ids("command i", "mac")).toEqual(["properties"]);
    expect(ids("control i", "windows")).toEqual(["properties"]);
  });
  it("takes a one-character word as a key, not as the start of a label's word", () => {
    expect(ids("p")).toEqual(["prev", "present", "print"]);
    expect(ids("0")).toEqual(["zoomReset"]);
    expect(ids("+")).toEqual(["sizeUp"]);
    expect(ids("f", "windows")).toEqual(["find"]);
    expect(ids("pr")).toEqual(["prev", "present", "findPrev", "properties", "print"]);
  });
});

describe("from one open comment to the next (Labs)", () => {
  it("takes keys that nothing else has, plain, and not while typing or presenting", () => {
    expect(COMMENT_KEYS.flatMap((b) => b.keys).map((key) => matchKey(k(key), ctx))).toEqual([null, null]);
    expect([matchCommentKey(k("."), ctx), matchCommentKey(k(","), { ...ctx, view: "reflow" })]).toEqual(["nextComment", "prevComment"]);
    for (const [key, at] of [[k("."), { typing: true }], [k("."), { presenting: true }], [k("."), { ready: false }], [k(".", { metaKey: true }), {}], [k(",", { ctrlKey: true }), {}], [k(",", { altKey: true }), {}], [k("x"), {}]] as const) expect(matchCommentKey(key, { ...ctx, ...at })).toBeNull();
  });
  it("is on the sheet only with a review, in words too", () => {
    expect(findBindings("open comment", "mac").map((b) => b.id)).toEqual([]);
    expect(findBindings("open comment", "mac", COMMENT_KEYS).map((b) => b.id)).toEqual(["nextComment", "prevComment"]);
    expect([spokenKeys("nextComment"), spokenKeys("prevComment")]).toEqual([["full stop"], ["comma"]]);
  });
});
