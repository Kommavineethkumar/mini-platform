import { describe, expect, it } from "vitest";
import { backstageOf, isForMini, isWayBack } from "./backstage";
import { rankItems, type PaletteItem } from "./rank";

const act = (id: string, sideEffect = "none", required: string[] = []) => ({ id, sideEffect, input: { type: "object", required } }) as never;

describe("backstageOf", () => {
  it("knows what is made for a widget, another app or an agent", () => {
    for (const id of ["agent.widget.bots.v1", "notes.launcher.search.v1", "reader.kept.list.v1", "agent.bot.state.v1", "agent.delegate.parallel.v1", "browser.fill_form.v1", "recipes.note.runs.v1", "teamboard.portfolio.schedule.v1", "moldable.notebook.run.v1", "notes.about.v1", "notes.todos.dated.v1"]) expect(backstageOf(act(id))).toBe(2);
  });
  it("and links between items, which have their own list", () => {
    for (const id of ["bills.linked.items.v1", "platform.items.linked.v1", "platform.items.link.v1"]) expect(backstageOf(act(id))).toBe(2);
  });
  it("and what asks for an id", () => {
    expect(backstageOf(act("notes.delete.v1", "destructive", ["id"]))).toBe(1);
    expect(backstageOf(act("recipes.run.undo.v1", "local", ["runId"]))).toBe(1);
  });
  it("leaves what a person does alone, a widget they add included", () => {
    expect(backstageOf(act("dashboard.widget.add.v1", "local", ["title", "action"]))).toBe(0);
    expect(backstageOf(act("notes.create.v1", "local", ["text"]))).toBe(0);
    expect(backstageOf(act("notes.todos.open.v1"))).toBe(0);
    expect(backstageOf(act("grid.show.v1", "none", ["grid"]))).toBe(0);
    expect(backstageOf(undefined)).toBe(0);
  });
});

describe("an agent's action in the list", () => {
  const action = (id: string, title: string): PaletteItem => ({ id: `action:${id}`, kind: "action", title, keywords: ["Agent", id], data: act(id) });
  const rows = [action("agent.widget.bots.v1", "Bot fleet widget"), action("agent.bot.create.v1", "Create an agent bot")];
  const ids = (q: string) => rankItems(rows, q).map((i) => i.title);
  it("gives way to a person's for a word they share", () => { expect(ids("bot")).toEqual(["Create an agent bot"]); });
  it("is there for whoever types its name, a word only it has, or its id", () => {
    for (const q of ["bot fleet", "Bot fleet widget", "fleet", "agent.widget.bots.v1", "agent.widget"]) expect(ids(q)).toEqual(["Bot fleet widget"]);
  });
});

describe("isWayBack", () => {
  it("is an app's undo that asks which change, and not one that knows", () => {
    expect(isWayBack({ id: "recipes.run.undo.v1", input: { type: "object", required: ["runId"] } })).toBe(true);
    expect(isWayBack({ id: "files.undo.v1", input: { type: "object" } })).toBe(false);
    expect(isWayBack({ id: "recipes.run.v1", input: { type: "object", required: ["recipeId"] } })).toBe(false);
  });
});

describe("isForMini", () => {
  it("is what says of itself that only Mini uses it", () => {
    for (const d of ["For Mini's own window only, while the person copies a project to another workspace.", "For Mini's own timer: runs once a day.", "For Mini itself: what the Goals widget shows.", "For Mini's Agent only, when the person asks it about a file.", "For the app's own window: notes that an invoice was printed."]) expect(isForMini({ description: d })).toBe(true);
    for (const d of ["For Mini's command bar: the dashboards by name.", "Adds a task to the board.", "Shows a page. For Mini itself it does more.", ""]) expect(isForMini({ description: d })).toBe(false);
  });
});
