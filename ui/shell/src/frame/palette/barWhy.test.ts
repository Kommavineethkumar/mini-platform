// "The bar knows the pane": why a row sits where it does (command.html#bar, "Verb ranking must stay explainable").
import { enterWord } from "@mini/kit";
import { describe, expect, it } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { ALIAS_GROUP_KEY } from "../picker/rows";
import { OWN_GROUP_KEY } from "./bar";
import { ANSWERS_GROUP_KEY } from "./barAnswers";
import { SELECTION_GROUP_KEY } from "./barRows";
import { UNDO_GROUP_KEY } from "./barUndo";
import { PASTED_GROUP_KEY } from "./pasteCall";
import { PINNED_GROUP_KEY } from "./pins";
import { WHY_MAX, leadsByName, queryReasons, whyHere, wordReason } from "./barWhy";

const action = (title: string, extra: Partial<PaletteItem> = {}): PaletteItem => ({ id: `action:${title}`, kind: "action", title, sub: "notes.thing.v1", ...extra });

describe("wordReason: where a typed word matched, and how well", () => {
  it("names the tier of a match in the row's name", () => {
    const it_ = action("Make shorter");
    expect(wordReason("make shorter", { ...it_, title: "make shorter" })).toBe('Its name is "make shorter".');
    expect(wordReason("mak", it_)).toBe('Its name starts with "mak".');
    expect(wordReason("short", it_)).toBe('"short" starts a word in its name.');
    expect(wordReason("ort", it_)).toBe('Its name has "ort" in it.');
    expect(wordReason("mks", it_)).toBe('The letters of "mks" come in order in its name.');
  });

  it("names a keyword or the line under the name when that matched better", () => {
    expect(wordReason("theme", action("Toggle appearance", { keywords: ["dark", "theme"] }))).toBe('"theme" matches one of its keywords, "theme".');
    expect(wordReason("thing", action("Do it"))).toBe('"thing" matches the line under its name.');
  });

  it("gives nothing for a word that does not match, and cuts a long word", () => {
    expect(wordReason("zzz", action("New note"))).toBeNull();
    expect(wordReason("", action("New note"))).toBeNull();
    const long = "a".repeat(40);
    expect(wordReason(long, action(long))).toBe(`Its name is "${"a".repeat(23)}…".`);
  });
});

describe("queryReasons", () => {
  it("explains two words and counts the rest", () => {
    const it_ = action("Move the note to the archive folder now");
    expect(queryReasons("move note", it_)).toEqual(['Its name starts with "move".', '"note" starts a word in its name.']);
    expect(queryReasons("move note archive folder", it_)).toEqual(['Its name starts with "move".', '"note" starts a word in its name.', "2 more words you typed match too."]);
    expect(queryReasons("move note archive", it_).at(-1)).toBe("One more word you typed matches too.");
    expect(queryReasons("  ", it_)).toEqual([]);
  });
});

describe("leadsByName follows the palette's own title rule", () => {
  it("is true for a command or page the query spells, and for an action only by its whole title", () => {
    expect(leadsByName({ id: "page:settings", kind: "view", title: "Settings" }, "settings")).toBe(true);
    expect(leadsByName({ id: "command:theme", kind: "system", title: "Toggle theme" }, "togg")).toBe(true);
    expect(leadsByName(action("Open Trash"), "open trash")).toBe(true);
    expect(leadsByName(action("Open Trash"), "open tra")).toBe(false);
    expect(leadsByName({ id: "page:settings", kind: "view", title: "Settings" }, "")).toBe(false);
  });
});

describe("whyHere", () => {
  const ctx = { query: "", paneApp: "Notes" };

  it("says a pinned row leads because it was pinned", () => {
    expect(whyHere(action("New note"), { ...ctx, groupKey: PINNED_GROUP_KEY })).toEqual(["You pinned it, so it leads the bar."]);
    expect(whyHere(action("New note"), { ...ctx, query: "new", groupKey: PINNED_GROUP_KEY })).toEqual(["You pinned it, and every word you typed matches it well.", 'Its name starts with "new".']);
  });

  it("names the pane's app for its own commands, with and without typing", () => {
    expect(whyHere(action("New note"), { ...ctx, groupKey: OWN_GROUP_KEY })).toEqual(["Notes offers it, and Notes is the pane you are in."]);
    expect(whyHere(action("New note"), { ...ctx, groupKey: OWN_GROUP_KEY, usage: 3 })).toEqual(["Notes offers it, and Notes is the pane you are in.", "You used it lately on this device, so it comes early among them."]);
    expect(whyHere(action("New note"), { ...ctx, query: "new", groupKey: OWN_GROUP_KEY })).toEqual(["Notes offers it and you are in Notes, so it gets a small lift.", 'Its name starts with "new".']);
  });

  it("explains the bar's own sections in words that promise nothing runs by itself", () => {
    expect(whyHere(action("Save as note"), { ...ctx, groupKey: SELECTION_GROUP_KEY })[0]).toBe("It works on the text you selected in Notes.");
    expect(whyHere(action("Search notes"), { ...ctx, groupKey: ANSWERS_GROUP_KEY })).toEqual(["Notes answered it when you ran it from the bar in the last half hour.", "It is kept in this window only and is gone on reload."]);
    expect(whyHere(action("Undo"), { ...ctx, groupKey: UNDO_GROUP_KEY })[1]).toBe("Nothing runs until you press it.");
    expect(whyHere(action("Pasted"), { ...ctx, groupKey: PASTED_GROUP_KEY })).toEqual([]);
  });

  it("explains rows that are not ranked by name", () => {
    expect(whyHere({ id: "calc", kind: "calc", title: "4" }, { query: "2+2" })).toEqual(["It is what you typed, worked out."]);
    expect(whyHere({ id: "web", kind: "web", title: "Search the web" }, { query: "zz" })).toEqual(["Nothing in Mini matched what you typed, so the web is offered."]);
    expect(whyHere({ id: "agent:ask", kind: "agent", title: "Ask" }, { query: "zz" })[0]).toContain("whenever you type");
    expect(whyHere({ id: "tab:1", kind: "tab", title: "Harbour" }, { query: "harb" })).toEqual(["It came up when Mini looked through your open tabs for what you typed."]);
  });

  it("with nothing typed, says how the list is made", () => {
    expect(whyHere(action("Open file"), { query: "", groupTitle: "Actions" })).toEqual(["With nothing typed, the bar shows a few of each kind; this is under Actions."]);
    expect(whyHere(action("Open file"), { query: "", usage: 2 })).toEqual(["You used it lately on this device, so it comes early."]);
  });

  it("while typing, gives the title rule first, then the words, then use, and never more than WHY_MAX", () => {
    const page: PaletteItem = { id: "page:settings", kind: "view", title: "Settings" };
    expect(whyHere(page, { query: "settings", first: true, usage: 4 })).toEqual([`What you typed spells its name, so it leads and ${enterWord()} opens it.`, 'Its name is "settings".', "Your use on this device lifts it a little among close matches."]);
    expect(whyHere(page, { query: "settings", first: false })).toEqual(['Its name is "settings".']);
    const many = whyHere(action("Move the note to the archive folder"), { query: "move note archive folder", usage: 9 });
    expect(many).toHaveLength(WHY_MAX);
  });
});

describe("an ordinary word for a thing", () => {
  it("is given as the reason, not a name it does not have", () => {
    const browser: PaletteItem = { id: "app:dev.mini.browser", kind: "app", title: "Browser" };
    expect(whyHere(browser, { query: "web", first: true })).toEqual(['"web" is another word for it.']);
    expect(whyHere(browser, { query: "browser", first: true })[0]).toMatch(/^What you typed spells its name/);
  });
});

describe("a word of the person's own", () => {
  it("is the reason, for a command and for a found thing alike", () => {
    for (const kind of ["app", "note"] as const) expect(whyHere({ id: "x", kind, title: "Q3 plan" }, { query: "zed", first: true, groupKey: ALIAS_GROUP_KEY })).toEqual(["What you typed is your own word for it, so it comes first."]);
  });
});

describe("a web address", () => {
  it("says why opening it leads and why the rest is there", () => {
    const why = (it: PaletteItem) => whyHere(it, { query: "https://example.com", groupKey: "address", groupTitle: "Address", paneApp: null, usage: undefined, first: false });
    expect(why({ id: "web:address", kind: "web", title: "Open example.com" })).toEqual(["What you typed is a web address, so opening it leads."]);
    expect(why({ id: "link-do:snooze:tomorrow", kind: "verb", title: "Snooze" })).toEqual(["What you typed has a web address in it, and this can be done with the page."]);
  });
});
