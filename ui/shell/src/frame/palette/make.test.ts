import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { MAKE_MORE_ID, MAKE_SHOWN, makeItems, makeOf, newPath, placeMake, readAdd, readNew, wantsPlaces, type MakeHere } from "./make";
import { quickOf } from "./quickAdd";

const act = (id: string, appName: string, sideEffect = "local"): ActionInfo => ({ id, appId: `dev.mini.${appName.toLowerCase()}`, appName, title: id, sideEffect, input: { type: "object", properties: { at: {} } } }) as unknown as ActionInfo;
const ACTIONS = [act("notes.create.v1", "Notes"), act("teamboard.task.create.v1", "Board", "external"), act("schedule.event.create.v1", "Schedule"), act("files.create.v1", "Files"), act("files.folder.create.v1", "Files"), act("platform.reminder.set.v1", "Platform")];
const APPS: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.agent": "Agent", "dev.mini.terminal": "Terminal", "dev.mini.browser": "Browser", "dev.mini.files": "Files", "dev.mini.canvas": "Canvas", "dev.mini.teamboard": "Board", "dev.mini.schedule": "Schedule" };
const COMMAND: PaletteItem = { id: "command:launcher.newCommand", kind: "view", title: "New command…", data: { command: "launcher.newCommand" } };
const here = (more: Partial<MakeHere> = {}): MakeHere => ({ actions: ACTIONS, app: (id) => APPS[id] ?? null, others: [{ appId: "dev.mini.recipes", app: "Recipes", label: "New recipe" }, { appId: "dev.mini.reader", app: "Reader", label: "Open a PDF" }], row: (id) => (id === COMMAND.id ? COMMAND : undefined), folder: true, workspace: true, usage: new Map(), now: Date.UTC(2026, 11, 24, 10, 20), ...more });
const rows = (typed: string, h = here(), quick: string[] = [], all = false) => makeItems(typed, h, quick, all).items;
const titles = (typed: string, h = here()) => rows(typed, h, [], true).map((i) => i.title);

describe("what can be made", () => {
  it("lists a few for new and says what the rest are", () => {
    const list = rows("new");
    expect(list).toHaveLength(MAKE_SHOWN + 1);
    expect(list.slice(0, 4).map((i) => i.title)).toEqual(["New note", "New board task", "New event", "New chat"]);
    expect(list.at(-1)).toMatchObject({ id: MAKE_MORE_ID, title: "More to make" });
    expect(list.at(-1)?.sub).toMatch(/^File, folder, reminder and \d+ more$/);
    expect(titles("new")).toEqual(expect.arrayContaining(["New terminal", "New browser tab", "New private tab", "New file", "New folder", "New canvas board", "New workspace", "New snippet", "New command…", "New recipe"]));
    expect(titles("new")).not.toContain("Open a PDF");
  });
  it("puts what is made most first", () => {
    expect(rows("new", here({ usage: new Map([["action:terminal.start.v1", 9], ["action:files.create.v1", 3]]) })).slice(0, 3).map((i) => i.title)).toEqual(["New terminal", "New file", "New note"]);
  });
  it("offers nothing an app that is not here would make", () => {
    const t = titles("new", here({ app: () => null, actions: [], others: [], row: () => undefined, workspace: false }));
    expect(t).toEqual(["New snippet"]);
  });
  it("begins no empty note where the person may only look, and still saves a named one", () => {
    const h = here({ newNote: false });
    expect(titles("new", h)).not.toContain("New note");
    expect(titles("new note Groceries", h)).toContain("New note: Groceries");
  });
  it("narrows as the kind is typed, and a full name is first", () => {
    expect(titles("new f")).toEqual(["New file", "New folder"]);
    expect(titles("new board")[0]).toBe("New canvas board");
    expect(titles("new tab")).toEqual(["New browser tab", "New private tab"]);
    expect(titles("new board task")).toEqual(["New board task"]);
    expect(titles("create a note")).toEqual([]);
  });
  it("is only for lines that begin with new and a thing that can be made", () => {
    for (const t of ["", "news", "renew", "new york weather", "note", "new private tab example.com"]) expect(rows(t)).toEqual([]);
    expect(readNew("newest")).toBeNull();
  });
});

describe("with a name", () => {
  const data = (typed: string) => makeOf(rows(typed)[0]);
  it("takes the name from what follows", () => {
    expect(rows("new note Groceries")[0]?.title).toBe("New note: Groceries");
    expect(rows("note: buy milk")[0]?.title).toBe("New note: buy milk");
    for (const t of ["note:", "notes: buy milk", "file: todo", "note buy milk"]) expect(rows(t), t).toEqual([]);
    expect(data("new note Groceries")).toEqual({ make: "note", name: "Groceries" });
    expect(data("new file notes/todo.md")).toEqual({ make: "file", name: "notes/todo.md" });
    expect(data("new folder called Plans")).toEqual({ make: "folder", name: "Plans" });
    expect(data("new workspace: Garden")).toEqual({ make: "workspace", name: "Garden" });
    expect(data("new tab example.com/a")).toEqual({ make: "tab", name: "https://example.com/a" });
  });
  it("makes a named task without a form, and asks when and what for the rest", () => {
    expect(quickOf(rows("new task Groceries")[0])).toMatchObject({ ask: false, input: { title: "Groceries" } });
    expect(quickOf(rows("new task")[0])).toMatchObject({ ask: true });
    expect(quickOf(rows("new event Standup")[0])).toMatchObject({ ask: true, quick: { title: "Standup", needsTime: true } });
  });
  it("leaves it to the sentence row where that says the same", () => {
    expect(rows("new task Pay rent", here(), ["task"])).toEqual([]);
    expect(rows("new", here(), ["event"]).map((i) => i.title)).not.toContain("New event");
  });
  it("asks for a file's name when it is missing or cannot be used", () => {
    expect(data("new file")).toMatchObject({ make: "file", ask: true });
    expect(data("new file ../secrets.txt")).toMatchObject({ make: "file", ask: true, name: "../secrets.txt" });
    expect(data("new file notes/")).toMatchObject({ ask: true });
  });
});

describe("a session in Creative", () => {
  const CREATIVE = "dev.mini.creative";
  const on = here({ app: (id) => (id === CREATIVE ? "Creative" : APPS[id] ?? null), others: [{ appId: CREATIVE, app: "Creative", label: "New session" }] });
  const first = (typed: string) => { const r = rows(typed, on)[0]; return [r?.title, makeOf(r)]; };
  it("is one row for new, which does what Creative's own plus does", () => {
    expect(rows("new", on, [], true).filter((i) => i.sub === "In Creative").map((i) => [i.title, makeOf(i)])).toEqual([["New session", { make: "in-app", appId: CREATIVE }]]);
    expect(first("new session")).toEqual(["New session", { make: "in-app", appId: CREATIVE }]);
    expect(rows("new session", on).filter((i) => i.title === "New session")).toHaveLength(1);
  });
  it("takes a name, and a kind from its word", () => {
    expect(first("new session Pricing ideas")).toEqual(["New session: Pricing ideas", { make: "session", name: "Pricing ideas" }]);
    expect(first("new brainstorm Pricing ideas")).toEqual(["New brainstorm: Pricing ideas", { make: "session", name: "Pricing ideas", session: "brainstorm" }]);
    expect(first("new workshop: Onboarding")).toEqual(["New brainstorm: Onboarding", { make: "session", name: "Onboarding", session: "brainstorm" }]);
    expect(first("new review Checkout")).toEqual(["New review: Checkout", { make: "session", name: "Checkout", session: "review" }]);
    expect(first("new retro Week 52")).toEqual(["New review: Retro Week 52", { make: "session", name: "Retro Week 52", session: "review" }]);
    expect(first("new build session Sign-in")).toEqual(["New build session: Sign-in", { make: "session", name: "Sign-in", session: "build" }]);
    expect(rows("new brainstorm Pricing ideas", on)).toHaveLength(1);
    expect(rows("new brainstorm Pricing ideas", on)[0]?.sub).toBe("In Creative");
  });
  it("needs no name, and hands on no more of one than Creative takes", () => {
    expect(first("new brainstorm")).toEqual(["New brainstorm", { make: "session", session: "brainstorm" }]);
    expect(first("new retro")).toEqual(["New review: Retro", { make: "session", name: "Retro", session: "review" }]);
    expect(makeOf(rows(`new session ${"x".repeat(500)}`, on)[0])?.name).toHaveLength(120);
  });
  it("leaves a meeting to Schedule, and is not offered without Creative", () => {
    expect(rows("new meeting Standup", on).map((i) => i.title)).toEqual(["New event: Standup"]);
    for (const t of ["new session Pricing", "new brainstorm Pricing", "new retro", "new workshop"]) expect(rows(t).filter((i) => makeOf(i)?.make === "session")).toEqual([]);
    expect(titles("new")).not.toContain("New session");
  });
});

describe("a workspace without a folder", () => {
  it("offers to choose one instead of a file that could not be made", () => {
    expect(rows("new file todo.md", here({ folder: false }))[0]).toMatchObject({ title: "New file: todo.md", sub: "Asks for a folder to keep it in first", data: { make: { make: "choose-folder", next: "file", name: "todo.md" } } });
  });
});

describe("a path in the workspace", () => {
  it("is tidied, or refused with a reason", () => {
    expect(newPath(' "./notes\\todo.md" ')).toEqual({ path: "notes/todo.md" });
    expect(newPath("a / b.md")).toEqual({ path: "a/b.md" });
    for (const bad of ["", "/etc/passwd", "~/x", "C:\\x", "a/../../b", "a//b", "a/./b", "x".repeat(300)]) expect(newPath(bad)).toHaveProperty("problem");
  });
});

describe("its place in the list", () => {
  const g = (items: PaletteItem[], key?: string): PaletteGroup => ({ kind: items[0]?.kind ?? "view", title: "x", items, ...(key ? { key } : {}) });
  const twin: PaletteItem = { id: "action:notes.create.v1", kind: "action", title: "Create a note" }, other: PaletteItem = { id: "app:x", kind: "app", title: "Newsreader" };
  it("leads for new, and takes out the rows that do the same", () => {
    const out = placeMake([g([twin, COMMAND, other])], makeItems("new", here(), [], true), "new");
    expect(out[0]?.title).toBe("New");
    expect(out.flatMap((x) => x.items).filter((i) => i.id === COMMAND.id)).toHaveLength(1);
    expect(out[1]?.items).toEqual([other]);
  });
  it("keeps a pinned row where the person put it", () => {
    const out = placeMake([g([twin], "bar:pinned")], makeItems("new note", here(), [], false), "new note");
    expect(out.flatMap((x) => x.items.map((i) => i.id))).toContain(twin.id);
  });
  it("stands before the rows that only say the typed words again, so Return makes it and does not ask about it", () => {
    const ask: PaletteItem = { id: "agent:ask", kind: "agent", title: 'Ask the agent: “new file notes/ideas.md”' };
    const out = placeMake([g([ask])], makeItems("new file notes/ideas.md", here(), [], false), "new file notes/ideas.md");
    expect(out.flatMap((x) => x.items.map((i) => i.title))).toEqual(["New file: notes/ideas.md", ask.title]);
    expect(rows("new folder plans").map((i) => i.title)).toEqual(["New folder: plans"]);
  });
  it("does not outrank a row that the whole line names", () => {
    const row: PaletteItem = { id: "note:1", kind: "note", title: "New note rules for guests" };
    expect(placeMake([g([row])], makeItems("new note rules", here(), [], false), "new note rules")[0]?.items).toEqual([row]);
  });
});

describe("something for the list of an app made in Builder", () => {
  const place = (app: string, one: string, table = `${one}s`) => ({ appId: `local.${app.toLowerCase()}`, app, table, one, where: `In ${app}, shared with Studio` });
  const h = here({ places: [place("Equipment", "loan"), place("Books", "book")] });
  it("opens its form with the name, after new and after add, and says where it goes", () => {
    for (const typed of ["new loan Projector", "add a loan Projector", "add loan Projector", "Add Equipment loan Projector"])
      expect(rows(typed, h)[0]).toMatchObject({ title: "Add loan: Projector", sub: "In Equipment, shared with Studio", data: { make: { make: "record", appId: "local.equipment", table: "loans", name: "Projector" } } });
    expect(rows("add book", h).map((i) => i.title)).toEqual(["Add book"]);
  });
  it("offers both where two apps keep a thing of one name", () => {
    const two = here({ places: [place("Equipment", "loan"), place("Library", "loan")] });
    expect(titles("add loan Projector", two)).toEqual(["Add loan: Projector", "Add loan: Projector"]);
    expect(rows("add loan Projector", two).map((i) => i.sub)).toEqual(["In Equipment, shared with Studio", "In Library, shared with Studio"]);
    expect(titles("add library loan Projector", two)).toEqual(["Add loan: Projector"]);
  });
  it("leaves the other things to make, and every other line that begins with add, as they were", () => {
    expect(titles("new note Groceries", h)[0]).toBe("New note: Groceries");
    expect(titles("add note Groceries", h)).toEqual([]); expect(titles("add", h)).toEqual([]); expect(titles("add loan Projector")).toEqual([]);
    expect(rows("new", h).map((i) => i.title)).toEqual(rows("new").map((i) => i.title));
  });
  it("puts the command for all of them first for its own words, where it is there", () => {
    const any: PaletteItem = { id: "command:made.add", kind: "view", title: "Add to an app…", data: {} }, has = { ...h, row: (id: string) => (id === any.id ? any : undefined) };
    expect(titles("add to an app", has)).toEqual(["Add to an app…"]); expect(titles("add to app", has)).toEqual(["Add to an app…"]);
    expect(titles("add to an app", h)).toEqual([]); expect(titles("add to an apple list", has)).toEqual([]);
  });
  it("asks about places only for such a line", () => {
    expect([readAdd("add a loan X "), readAdd("address book"), readAdd("add")]).toEqual(["loan X", null, null]);
    expect(["new loan", "add loan", "loan", "added"].map(wantsPlaces)).toEqual([true, true, false, false]);
  });
});
