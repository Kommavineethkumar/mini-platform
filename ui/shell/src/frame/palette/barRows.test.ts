// @vitest-environment happy-dom
// The bar's rows and keys (labs.bar), pure: the selection's rows (SRC-16), no results (SRC-18), confirm if risky (SRC-06),
// ⌘1 to ⌘9 (SRC-17) and pins (SRC-15).
import { beforeEach, describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { SEL_FIND_ID, SEL_OPEN_ID, SEL_OWN_CAP, SEL_QUERY_MAX, SEL_WEB_ID, askWithSelection, becomeItems, cleanSelection, commandAskSentence, commandAsks, digitPick, isRisky, noMatchOrder, nothingMatches, riskSentence, selectionItems, SELECTION_MAX, selectionKey, selectionQuery, selectionUrl, shortSelection, unquoted, webItem, webSearchUrl } from "./barRows";
import { PINS_KEY, PIN_CAP, clearPalettePins, isPinKey, isPinnable, isRowMenuKey, palettePins, pinMenuLabel, pinName, pinnedLead, reloadPalettePins, strongMatch, togglePalettePin, unpinPalette, usedLine } from "./pins";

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
    expect(webItem("cats").title).toBe('Search the web for “cats”');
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

  it("asks for a command of Mini's own or a system command the shell marks as throwing something away, and nothing else", () => {
    const cmd = (icon: string, keywords: string[], data: unknown = { command: "tape.forgetHour" }, kind: PaletteItem["kind"] = "view"): PaletteItem => ({ id: "c", kind, title: "T", icon, keywords, data });
    expect(commandAsks(cmd("trash", ["forget", "tape"]))).toBe(true);
    expect(commandAsks(cmd("x", ["cancel", "discard"]))).toBe(true);
    expect(commandAsks(cmd("trash", ["system", "clear"], { systemId: "clipboardClear" }, "system"))).toBe(true);
    expect(commandAsks(cmd("logout", ["system", "quit"], { systemId: "quitMini" }, "system"))).toBe(false);
    expect(commandAsks(cmd("history", ["rewind", "undo"]))).toBe(false);
    // Opening a view or a page never asks, whatever its icon or words.
    expect(commandAsks(cmd("trash", ["delete"], { appId: "dev.mini.files", viewId: "trash" }))).toBe(false);
    expect(commandAsks(cmd("trash", ["delete"], { route: "settings/privacy" }))).toBe(false);
    expect(commandAsks({ kind: "action", icon: "trash", keywords: ["delete"], data: {} })).toBe(false);
    expect(commandAsks({ kind: "view", data: { command: "x" } })).toBe(false);
  });

  it("says what such a command does, from its own line, and that it may not be undone", () => {
    expect(commandAskSentence({ title: "Forget this hour of the desk history", sub: "Remove every desk moment from the last 60 minutes on this device" }))
      .toBe("Remove every desk moment from the last 60 minutes on this device. This may not be undone.");
    expect(commandAskSentence({ title: "Clear", sub: "Wipe history; " })).toBe("Wipe history. This may not be undone.");
    expect(commandAskSentence({ title: "Clear Clipboard History" })).toBe("Clear Clipboard History. This may not be undone.");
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
  it("takes one pin off, or all of them, and keeps the rest in order on this device", () => {
    for (const id of ["app:a", "action:b", "command:c"]) togglePalettePin(id);
    unpinPalette("action:b");
    unpinPalette("action:gone");
    expect(palettePins.value).toEqual(["app:a", "command:c"]);
    expect(JSON.parse(localStorage.getItem(PINS_KEY) ?? "null")).toEqual(["app:a", "command:c"]);
    clearPalettePins();
    expect(palettePins.value).toEqual([]);
    expect(JSON.parse(localStorage.getItem(PINS_KEY) ?? "null")).toEqual([]);
  });
  it("reads the pin key from the physical key, with Shift and the command key only", () => {
    const k = (o: Partial<KeyboardEvent>) => ({ key: "P", code: "KeyP", shiftKey: true, altKey: false, ...o }) as KeyboardEvent;
    expect(isPinKey(k({}), true)).toBe(true);
    expect(isPinKey(k({ key: "π" }), true)).toBe(true);
    expect(isPinKey(k({ code: "", key: "p" }), true)).toBe(true);
    expect(isPinKey(k({}), false)).toBe(false);
    expect(isPinKey(k({ shiftKey: false, key: "p" }), true)).toBe(false);
    expect(isPinKey(k({ altKey: true }), true)).toBe(false);
    expect(isPinKey(k({ code: "KeyO", key: "O" }), true)).toBe(false);
  });
  it("opens a row's menu on the menu key or Shift+F10", () => {
    expect(isRowMenuKey({ key: "ContextMenu", shiftKey: false } as KeyboardEvent)).toBe(true);
    expect(isRowMenuKey({ key: "F10", shiftKey: true } as KeyboardEvent)).toBe(true);
    expect(isRowMenuKey({ key: "F10", shiftKey: false } as KeyboardEvent)).toBe(false);
  });
  it("words the menu entry and names a pin for Settings", () => {
    expect(pinMenuLabel("Terminal", false)).toBe("Pin “Terminal” to the top");
    expect(pinMenuLabel("Terminal", true)).toBe("Unpin “Terminal”");
    const titles = new Map([["app:t", "Terminal"]]);
    expect(pinName("app:t", titles)).toEqual({ name: "Terminal", listed: true });
    expect(pinName("action:notes.archive.v1", titles)).toEqual({ name: "notes.archive.v1", listed: false });
  });
});

describe("what the selection can become", () => {
  const T = (id: string, appId: string, input: unknown, sideEffect = "local") => ({ id, title: `Do ${id}`, sideEffect, appId, appName: appId, input }) as unknown as ActionInfo;
  const text = (extra: Record<string, unknown> = {}) => ({ type: "object", required: ["text"], properties: { text: { type: "string", ...extra }, other: { type: "number" } } });

  it("reads a one-line query and a lone web address", () => {
    expect(selectionQuery("  ship  it\nnow ")).toBe("ship it now");
    expect(selectionQuery("x".repeat(SEL_QUERY_MAX + 1))).toBeNull();
    expect(selectionUrl(" https://harbour.dev/blog?x=1 ")).toBe("https://harbour.dev/blog?x=1");
    expect(selectionUrl("see https://harbour.dev")).toBeNull();
    expect(selectionUrl("javascript:alert(1)")).toBeNull();
    expect(selectionUrl("ftp://harbour.dev")).toBeNull();
  });

  it("fills only a free-text input that is the action's one required input, on a local action", () => {
    expect(selectionKey(T("a", "p", text()), 10)).toBe("text");
    expect(selectionKey(T("a", "p", { type: "object", required: ["query"], properties: { query: { type: "string" } } }), 10)).toBe("query");
    expect(selectionKey(T("a", "p", text(), "none"), 10)).toBeNull();
    expect(selectionKey(T("a", "p", text(), "external"), 10)).toBeNull();
    expect(selectionKey(T("a", "p", text(), "destructive"), 10)).toBeNull();
    expect(selectionKey(T("a", "p", { type: "object", required: ["text", "id"], properties: { text: { type: "string" }, id: { type: "string" } } }), 10)).toBeNull();
    expect(selectionKey(T("a", "p", { type: "object", required: ["id"], properties: { id: { type: "string" } } }), 10)).toBeNull();
    expect(selectionKey(T("a", "p", { type: "object", properties: { text: { type: "string" } } }), 10)).toBeNull();
    expect(selectionKey(T("a", "p", text({ enum: ["a"] })), 10)).toBeNull();
    expect(selectionKey(T("a", "p", text({ pattern: "^x$" })), 10)).toBeNull();
    expect(selectionKey(T("a", "p", text({ maxLength: 5 })), 10)).toBeNull();
    expect(selectionKey(T("a", "p", text({ maxLength: 50 })), 10)).toBe("text");
    expect(selectionKey(T("a", "p", undefined), 10)).toBeNull();
  });

  it("offers the focused pane's own actions, then find in Mini and search the web", () => {
    const sel = { text: "Ship the release", from: "Agent" };
    const actions = [
      T("agent.memory.remember.v1", "ag", text()), T("agent.ask.v1", "ag", text()), T("agent.other.v1", "ag", text(), "external"),
      T("voice.speak.v1", "vo", text()), T("notes.create.v1", "ag", text()),
    ];
    const rows = becomeItems(sel, actions, "ag");
    expect(rows.map((r) => r.id)).toEqual(["sel:act:agent.memory.remember.v1", SEL_FIND_ID, SEL_WEB_ID]);
    expect(rows[0]).toMatchObject({ kind: "verb", title: 'Do agent.memory.remember.v1: "Ship the release"', data: { input: { text: "Ship the release" } } });
    expect(rows[1]?.data).toEqual({ query: "Ship the release" });
    expect((rows[2]?.data as { url: string } | undefined)?.url).toBe(webSearchUrl("Ship the release"));
    // Over the whole window or a pane of Mini's own, no app's rows.
    expect(becomeItems(sel, actions, null).map((r) => r.id)).toEqual([SEL_FIND_ID, SEL_WEB_ID]);
  });

  it("caps the pane's rows, opens a lone address and leaves long passages out of search", () => {
    const many = [1, 2, 3, 4, 5].map((n) => T(`p.a${n}.v1`, "p", text()));
    expect(becomeItems({ text: "hi", from: "P" }, many, "p").filter((r) => r.id.startsWith("sel:act:"))).toHaveLength(SEL_OWN_CAP);
    const url = becomeItems({ text: "https://harbour.dev/blog", from: "Notes" }, [], null);
    expect(url.map((r) => r.id)).toEqual([SEL_OPEN_ID, SEL_FIND_ID]);
    expect(url[0]).toMatchObject({ kind: "web", sub: "harbour.dev", data: { url: "https://harbour.dev/blog" } });
    expect(becomeItems({ text: "word ".repeat(40), from: "Notes" }, [], null)).toEqual([]);
  });
});

describe("unquoted", () => {
  it("takes off the one pair round the words, and nothing else", () => {
    expect(['"terrace"', "“the terrace”", 'say "hi"', '"', "it's"].map(unquoted)).toEqual(["terrace", "the terrace", 'say "hi"', '"', "it's"]);
  });
});
