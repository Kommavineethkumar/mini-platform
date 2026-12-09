// @vitest-environment happy-dom
// The bar's rows and keys (labs.bar), pure: the selection's rows (SRC-16), no results (SRC-18), confirm if risky (SRC-06),
// ⌘1 to ⌘9 (SRC-17) and pins (SRC-15).
import { beforeEach, describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { askWithSelection, cleanSelection, digitPick, isRisky, noMatchOrder, nothingMatches, riskSentence, selectionItems, SELECTION_MAX, shortSelection, webItem, webSearchUrl } from "./barRows";
import { PINS_KEY, PIN_CAP, isPinnable, palettePins, pinnedLead, reloadPalettePins, strongMatch, togglePalettePin, usedLine } from "./pins";

const A = (id: string, sideEffect = "local") => ({ id, title: id, sideEffect, appId: "x", appName: "X" }) as unknown as ActionInfo;
const row = (id: string, title: string, kind: PaletteItem["kind"] = "action", keywords?: string[]): PaletteItem => ({ id, kind, title, keywords });

describe("the selection's rows", () => {
  const sel = { text: "Ship it\non Thursday", from: "Notes" };
  it("cleans, cuts and shortens", () => {
    expect(cleanSelection("   ")).toBeNull();
    expect(cleanSelection("x".repeat(SELECTION_MAX + 5))!.length).toBe(SELECTION_MAX);
    expect(shortSelection("a  b\nc", 3)).toBe("a b…");
  });
  it("quotes the selection under the question", () => {
    expect(askWithSelection("", sel)).toBe("Selected in Notes:\n> Ship it\n> on Thursday");
    expect(askWithSelection(" why? ", sel)).toBe("why?\n\nSelected in Notes:\n> Ship it\n> on Thursday");
  });
  it("offers only what is installed", () => {
    expect(selectionItems(sel, "", [], false)).toEqual([]);
    const all = selectionItems(sel, "", [A("notes.create.v1"), A("teamboard.task.create.v1")], true);
    expect(all.map((i) => i.id)).toEqual(["sel:ask", "sel:note", "sel:task"]);
    expect((all[2]!.data as { input: { title: string } }).input.title).toBe("Ship it on Thursday");
  });
});

describe("no results", () => {
  it("builds the web row with the query encoded", () => {
    expect(webSearchUrl(" a&b ")).toBe("https://duckduckgo.com/?q=a%26b");
    expect(webItem("cats").title).toBe('Search the web for "cats"');
  });
  it("counts only fallback rows as nothing matching, and puts the ask first", () => {
    expect(nothingMatches([row("v", "v", "verb"), row("a", "a", "agent")])).toBe(true);
    expect(nothingMatches([row("c", "c", "calc"), row("a", "a", "agent")])).toBe(false);
    expect(noMatchOrder([{ kind: "verb" }, { kind: "web" }, { kind: "agent" }]).map((g) => g.kind)).toEqual(["agent", "web", "verb"]);
  });
});

describe("confirm if risky", () => {
  it("asks for sends and deletes only", () => {
    expect(["none", "local", "external", "destructive"].map((s) => isRisky({ sideEffect: s as never }))).toEqual([false, false, true, true]);
    expect(riskSentence({ sideEffect: "external", title: "Send", appName: "Mail" })).toBe("Send sends data out of Mini through Mail.");
    expect(riskSentence({ sideEffect: "destructive", title: "Purge" } as never)).toBe("Purge deletes or overwrites something and may not be undone.");
  });
});

describe("⌘1 to ⌘9", () => {
  const k = (code: string, o: Partial<KeyboardEvent> = {}) => ({ code, key: code.replace("Digit", ""), altKey: false, shiftKey: false, ...o });
  it("reads the number row with the command key only", () => {
    expect(digitPick(k("Digit1"), true)).toBe(0);
    expect(digitPick(k("Digit9"), true)).toBe(8);
    expect(digitPick(k("Digit0"), true)).toBeNull();
    expect(digitPick(k("Digit1"), false)).toBeNull();
    expect(digitPick(k("Digit2", { shiftKey: true }), true)).toBeNull();
    expect(digitPick(k("Digit2", { altKey: true }), true)).toBeNull();
  });
});

describe("pins", () => {
  beforeEach(() => { localStorage.clear(); palettePins.value = []; });
  it("pins commands, pages, apps, views and actions only", () => {
    expect(["action:a", "app:a", "view:a/b", "command:x", "page:settings", "snippet:s", "clip:1", "theme:t"].map((id) => isPinnable(row(id, id)))).toEqual([true, true, true, true, true, false, false, false]);
  });
  it("toggles, keeps the order, caps the list and survives a reload", () => {
    expect(togglePalettePin("action:a")).toBe(true);
    expect(togglePalettePin("app:b")).toBe(true);
    expect(togglePalettePin("action:a")).toBe(false);
    expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual(["app:b"]);
    for (let i = 0; i < PIN_CAP + 2; i++) togglePalettePin(`command:${i}`);
    expect(palettePins.value).toHaveLength(PIN_CAP);
    localStorage.setItem(PINS_KEY, JSON.stringify(["command:z", 5, "clip:1"]));
    reloadPalettePins();
    expect(palettePins.value).toEqual(["command:z"]);
    localStorage.setItem(PINS_KEY, "{not json");
    reloadPalettePins();
    expect(palettePins.value).toEqual([]);
  });
  it("leads with nothing typed, and while typing only on a good match", () => {
    const pool = [row("action:a", "Archive old notes"), row("app:m", "Mail", "app", ["post"])];
    expect(pinnedLead(pool, ["app:m", "action:a", "app:gone"], "").map((i) => i.id)).toEqual(["app:m", "action:a"]);
    expect(pinnedLead(pool, ["action:a"], "old arch").map((i) => i.id)).toEqual(["action:a"]);
    expect(strongMatch(pool[0]!, "aon")).toBe(false);
    expect(strongMatch(pool[1]!, "post")).toBe(true);
  });
  it("says how often a row was used", () => {
    expect(usedLine(undefined)).toBeNull();
    expect(usedLine(1)).toBe("Used once on this device");
    expect(usedLine(7)).toBe("Used 7 times on this device");
  });
});
