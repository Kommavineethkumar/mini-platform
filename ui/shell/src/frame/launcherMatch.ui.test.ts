// @vitest-environment happy-dom
// What the launcher answers to what people really type, over the rows of the running app (realRows.fixture.ts): what leads,
// what must not be there, and that every row is still found by its own name and id.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { groupByKind, pinCommandTitleMatch, rankItems, rankedAs, type PaletteItem } from "../state/rank";
import { realRows } from "./realRows.fixture";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], iconUrl: () => "" } };
});

let rows: PaletteItem[] = [];
beforeAll(() => {
  rows = [
    ...realRows(),
    // Listed only with more than one workspace.
    { id: "command:goToWorkspace", kind: "view", title: "Go to workspace…", sub: "Pick a workspace from the list", keywords: ["workspace", "profile", "space", "switch", "go", "jump"] },
  ];
});

/** The list as it is drawn: groups in order, then the title rules. */
const shown = (q: string): PaletteItem[] => {
  const ranked = rankItems(rows, q);
  return pinCommandTitleMatch(groupByKind(ranked), rankedAs(ranked) ?? q).flatMap((g) => g.items);
};
const titles = (q: string) => shown(q).map((i) => i.title);

describe("what leads", () => {
  it.each([
    // the thing itself
    ["browser", "Browser"], ["terminal", "Terminal"], ["notes", "Notes"], ["settings", "Settings"], ["vault", "Vault"], ["focus", "Focus"], ["board", "Board"], ["agent", "Agent"],
    ["recipes", "Recipes"], ["reader", "Reader"], ["library", "Library"], ["ter", "Terminal"], ["ag", "Agent"], ["inbox", "Open inbox"], ["themes", "Themes"], ["widget gallery", "Widget gallery"],
    // the word people have for it
    ["web", "Browser"], ["todo", "Board"], ["code", "Editor"], ["build and code", "Collection: Build and code"], ["shell", "Terminal"], ["command line", "Terminal"], ["pdf", "Reader"], ["password", "Vault"], ["timer", "Focus"], ["pomodoro", "Focus"],
    ["meeting", "Schedule"], ["meetings", "Schedule"], ["calendar", "Schedule"], ["preferences", "Settings"], ["screenshot", "Capture an area of the screen"], ["whiteboard", "Canvas"], ["invoice", "Invoices"], ["wifi", "Make a QR code"], ["brainstorm", "Creative"], ["retro", "Creative"], ["retrospective", "Creative"], ["workshop", "Creative"], ["vote", "Creative"], ["sticky notes", "Creative"], ["dark mode", "Settings · Appearance › Look"],
    ["task", "Board"], ["tasks", "Board"], ["photos", "Files"], ["pictures", "Files"], ["docs", "Files"], ["excel", "Tables"], ["spreadsheet", "Tables"], ["budget", "Spending"], ["expenses", "Spending"], ["contacts", "People"], ["write", "Notes"],
    // one slip
    ["calender", "Schedule"], ["setings", "Settings"], ["settigns", "Settings"], ["terminl", "Terminal"], ["termnial", "Terminal"], ["broswer", "Browser"], ["browserr", "Browser"], ["rbowser", "Browser"], ["preferances", "Settings"],
    ["recipies", "Recipes"], ["schedual", "Schedule"], ["libary", "Library"], ["pasword", "Vault"], ["ntoes", "Notes"],
    // initials and a few letters
    ["nn", "Start a new note"], ["gtw", "Go to workspace…"],
    // several words
    ["new note", "Start a new note"], ["delete note", "Delete a note"], ["empty trash", "Empty Trash"], ["trash empty", "Empty Trash"],
  ])("%s: %s", (q, title) => { expect(titles(q)[0]).toBe(title); });

  it("te: the two apps that start with it, Tests and Terminal", () => { expect(titles("te").slice(0, 2).sort()).toEqual(["Terminal", "Tests"]); });

  it.each([
    ["tms", "Open a terminal session"], ["fullscreen", "Hide side panels"], ["color", "Theme strength: Low"], ["colour", "Theme strength: Low"],
    ["organization", "Settings · Accounts › Accounts and organisations"], ["organisation", "Settings · Accounts › Accounts and organisations"], ["to-dos", "List open to-dos"], ["todos", "List open to-dos"],
    ["shortcts", "Change keyboard shortcuts…"], ["notifcation", "Settings · Notifications"], ["bookmark", "Search bookmarks and history"], ["cafés", null], ["nótes", "Notes"],
    // the names of the two rows it took in
    ["add dates from this page", "Add from this page…"], ["add a booking to trips", "Add from this page…"], ["add dates", "Add from this page…"],
  ])("%s has %s in it", (q, title) => { if (title) expect(titles(q)).toContain(title); else expect(titles(q)).toEqual([]); });

  it("of two apps that begin alike, the one used most, whatever the length of its name", () => {
    const lead = (usage?: Map<string, number>) => pinCommandTitleMatch(groupByKind(rankItems(rows, "te", "all", 6, usage)), "te")[0]?.items[0]?.title;
    const id = (title: string) => rows.find((r) => r.kind === "app" && r.title === title)?.id ?? "";
    expect(lead(new Map([[id("Tests"), 7]]))).toBe("Tests");
    expect(lead(new Map([[id("Tests"), 1], [id("Terminal"), 15]]))).toBe("Terminal");
  });
});

describe("what is not listed", () => {
  it.each([
    ["budget", ["Hand several sub-tasks to fresh agents", "Bot fleet widget", "Session Digest", "Read or update bot state", "Drafts widget"]],
    ["lunch", ["Export a note as a file", "Read the command bar", "Snapshot the page", "Open app…"]],
    ["terminal", ["Set a reminder", "Recipes", "Add an event to my schedule", "Running sessions widget"]],
    ["pdf", ["Type into a terminal session", "Save a login"]],
    ["theme", ["Update a team board task", "Look at a drawing"]],
    ["recipe", ["Stop talking or listening", "Run a command in a terminal session"]],
    ["agent", ["Bot fleet widget", "Hand several sub-tasks to fresh agents", "Read from agent storage", "Leave the person a voice message"]],
    ["widget", ["Bot fleet widget", "Vault status widget", "Widget Active"]],
    ["password", ["Save to agent storage", "Read the page"]],
  ])("%s", (q, never) => { const got = titles(q); for (const t of never) expect(got).not.toContain(t); });

  it.each([["horoscope"], ["radio"], ["sam"], ["music"], ["weather"], ["xqzt"], ["12345"]])("%s names nothing here", (q) => {
    expect(shown(q).length).toBeLessThanOrEqual(6);
    expect(shown(q).every((i) => i.kind === "action" || i.kind === "view" || i.kind === "setting")).toBe(true);
  });

  it("keeps the lists short enough to read", () => {
    const long = ["terminal", "pdf", "theme", "trash", "bookmark", "history", "undo", "timer", "meeting", "task", "note", "recipe", "search", "export", "todo", "code"].map((q) => [q, shown(q).length] as const).filter(([, n]) => n > 40);
    expect(long).toEqual([]);
  });
});

describe("slips", () => {
  it("are said, and only when nothing is called what was typed", () => {
    expect(rankedAs(rankItems(rows, "calender"))).toBe("calendar");
    expect(rankedAs(rankItems(rows, "open terminl"))).toBe("open terminal");
    expect(rankedAs(rankItems(rows, "calendar"))).toBeNull();
    expect(rankedAs(rankItems(rows, "notes"))).toBeNull();
  });
  it("are not guessed at in a short word, a number or a word far from every other", () => {
    for (const q of ["nto", "lunch", "1234", "zebra", "invoice"]) expect(rankedAs(rankItems(rows, q))).toBeNull();
  });
});

describe("nothing gets lost", () => {
  /** The words of a title as a person types them. */
  const words = (t: string) => t.replace(/[^\p{L}\p{N}'/.:+-]+/gu, " ").trim().split(" ");
  const missing = (query: (i: PaletteItem) => string | null) => rows.filter((i) => { const q = query(i); return q && !rankItems(rows, q).includes(i); }).map((i) => `${i.id}: ${query(i)}`);
  it("every row is found by its whole title", () => { expect(missing((i) => i.title)).toEqual([]); });
  it("and by its first two words", () => { expect(missing((i) => words(i.title).slice(0, 2).join(" "))).toEqual([]); });
  it("and an app, a view and an action by its id", () => {
    expect(missing((i) => (["app", "action"].includes(i.kind) || i.id.startsWith("view:") ? i.id.slice(i.id.indexOf(":") + 1) : null))).toEqual([]);
  });
  it("and by each keyword of its own", () => {
    // An action's keywords are its description, its app and its id; those are covered above.
    const lost = rows.filter((i) => i.kind !== "action").flatMap((i) => (i.keywords ?? []).filter((k) => k.length > 1 && !rankItems(rows, k).includes(i)).map((k) => `${i.id}: ${k}`));
    expect(lost).toEqual([]);
  });
});
