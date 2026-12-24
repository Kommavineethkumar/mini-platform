import { describe, expect, it } from "vitest";
import { must } from "../../testSupport";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import type { PaletteItem, PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { goWords, ledRows, placeLed, readLead } from "./leadWords";

const read = (q: string) => { const l = readLead(q); return l && [l.words, l.kindWord ?? ""].filter(Boolean).join(" | "); };

describe("readLead", () => {
  it("leaves what is looked for, without the verb, an article and the word for its kind", () => {
    const want: Record<string, string> = {
      "open budget": "budget", "go to library": "library", "switch to the terminal": "terminal", "launch notes": "notes", "show me the budget": "budget", "search for lunch plan": "lunch plan",
      "look for my passport scan": "passport scan", "where is the budget?": "budget", "where's budget": "budget", "where did I put the budget note": "budget | note",
      "find budget note": "budget | note", "Open Budget File": "Budget | File", "find budget in notes": "budget | notes", "open the note called budget": "budget | note", "find me the budget task": "budget | task", "budget note": "budget | note", "open appearance settings": "appearance | settings",
    };
    expect(Object.fromEntries(Object.keys(want).map((q) => [q, read(q)]))).toEqual(want);
  });
  it("leaves a question, a request, something to make and plain words alone", () => {
    for (const q of ["", "budget", "open", "go to", "find", "find me a good hotel in Paris", "find a hotel", "find the best hotel in Paris", "find out why the build fails", "show me how to bake bread?", "where can I park", "where is",
      "open a new tab", "open new terminal", "new note", "create budget note", "add budget task", "search the web for bread", "look for something nice", "find me good food", "what is a budget note?", "opener", "finder", "showcase", "note", "find in tabs"]) expect(read(q), q).toBeNull();
  });
  it("takes a long sentence only at its word", () => {
    expect(readLead("open budget")?.strict).toBe(false);
    for (const q of ["find good hotel Paris", "find flights to Tokyo", "open one two three four"]) expect(readLead(q)?.strict, q).toBe(true);
  });
  it("says it to what is open the way that reads there", () => {
    expect(["go to the budget", "find budget", "where is budget", "open budget note"].map((q) => goWords(must(readLead(q))))).toEqual(["go to budget", "open budget", "go to budget", "open budget note"]);
  });
});

const row = (id: string, kind: PaletteKind, title: string, keywords?: string[]): PaletteItem => ({ id, kind, title, keywords });
const ALL = [
  row("app:notes", "app", "Notes"), { ...row("app:term", "app", "Terminal"), sub: "Real shells for each workspace" }, row("page:library", "view", "Library", ["apps", "install"]), row("page:settings/appearance", "setting", "Settings · Appearance"),
  row("action:notes.create", "action", "Create a note"), row("action:plan", "action", "Plan an hour", ["Puts an hour on the day, with a budget for each part of it."]), row("app:sysmon", "app", "Task Manager"),
];
const hit = (kind: CrossKind, title: string, more: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:${title}`, kind, title, appId: "x", ref: title, ...more });
const rows = (hits: readonly CrossHit[]): PaletteItem[] => hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, data: h }));
const led = (q: string, found: CrossHit[] = []) => { const l = must(readLead(q)); return ledRows(l, { all: ALL, scope: "all", found, rows }); };
const titles = (gs: readonly PaletteGroup[]) => gs.flatMap((g) => g.items.map((i) => i.title));

describe("ledRows", () => {
  it("lists what has the name, under the heading of its kind", () => {
    expect(led("go to library").groups.map((g) => [g.title, g.items[0]?.title])).toEqual([["Views", "Library"]]);
    expect(led("open budget", [hit("note", "Budget"), hit("file", "budget.md")]).groups.map((g) => g.title)).toEqual(["Notes", "Files"]);
  });
  it("narrows to the kind that was said, and keeps the others when there is none of it", () => {
    const found = [hit("note", "Budget"), hit("file", "budget.md")];
    expect(titles(led("find budget file", found).groups)).toEqual(["budget.md"]);
    expect(titles(led("find budget event", found).groups)).toEqual(["Budget", "budget.md"]);
  });
  it("keeps a name that ends or begins with the word for a kind", () => {
    expect(titles(led("open task manager").groups)[0]).toBe("Task Manager");
    expect(titles(led("open meeting notes", [hit("note", "Meeting with Sam"), hit("note", "Meeting notes")]).groups)[0]).toBe("Meeting notes");
  });
  it("opens nothing for a thing that only mentions the words, and runs nothing for open", () => {
    expect(led("open budget", [hit("note", "Lunch", { hay: "budget" })]).groups).toEqual([]);
    expect(titles(led("find budget", [hit("note", "Lunch", { hay: "budget" })]).groups)).toEqual(["Lunch"]);
    expect(titles(led("open notes").groups)).toEqual(["Notes"]);
    expect(led("go to workspace").groups).toEqual([]);
  });
  it("takes a long sentence only for a thing that is called all of it", () => {
    expect(led("find good hotel in Paris", [hit("note", "Trip", { hay: "a good hotel in paris" })]).groups).toEqual([]);
    expect(titles(led("find good hotel in Paris", [hit("note", "Good hotel in Paris")]).groups)).toEqual(["Good hotel in Paris"]);
  });
  it("says what it looked for when a slip was forgiven", () => {
    expect(led("open libary")).toMatchObject({ instead: "library", groups: [{ items: [{ id: "page:library" }] }] });
    expect(led("find calender note", [hit("note", "Calendar", { close: "calendar" })])).toMatchObject({ instead: "calendar" });
  });
});

describe("placeLed", () => {
  const group = (kind: PaletteKind, ...items: PaletteItem[]): PaletteGroup => ({ kind, title: kind, items });
  const ask = group("agent", row("agent:ask", "agent", "Ask the agent")), verb = group("verb", row("verb:note", "verb", "Save as a note"));
  const put = (q: string, groups: PaletteGroup[], found: CrossHit[] = []) => { const l = must(readLead(q)); return titles(placeLed(groups, led(q, found), l, q)); };
  it("leads above the ask and the quick actions, after a sum", () => {
    expect(put("open budget", [group("calc", row("calc", "calc", "4")), verb, ask], [hit("note", "Budget")])).toEqual(["4", "Budget", "Save as a note", "Ask the agent"]);
  });
  it("follows a row that has the words as typed", () => {
    expect(put("open budget", [group("note", row("n", "note", "Open budget")), ask], [hit("note", "Budget")])).toEqual(["Open budget", "Budget", "Ask the agent"]);
    expect(put("search notes", [group("action", row("a", "action", "Search notes")), ask])).toEqual(["Search notes", "Notes", "Create a note", "Ask the agent"]);
  });
  it("goes before a row whose name only begins that way when the thing is called just that, and lists a row once", () => {
    const beside = row("c", "view", "Open Terminal beside this"), app = must(ALL[1]);
    expect(put("open terminal", [group("view", beside), group("app", app), ask])).toEqual(["Terminal", "Open Terminal beside this", "Ask the agent"]);
  });
});
