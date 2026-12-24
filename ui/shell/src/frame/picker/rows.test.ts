import { describe, expect, it } from "vitest";
import { NO_LAUNCHER_SETTINGS, type LauncherOwnCommand } from "@mini/types/launcherSettings";
import { schemaToFields } from "../../state/schema";
import { aliasMatch, appCommandRows, argumentFields, doubled, fillInput, leadRow, ownCommandRows, ownHasInput, ownSentence, screenActions, shownRows, withScreenUse } from "./rows";
import { needsNoHeading } from "./kind";
import { PAGE_ROWS, moveBy } from "./keys";
import { commandPlace, ownId } from "./customize";

const app = (extra: Record<string, unknown> = {}) => ({
  id: "dev.t.books", enabled: true,
  manifest: {
    name: "Books", views: [{ id: "main", title: "Books", slots: ["pane"] }],
    actions: [{ id: "books.find.v1", title: "Find", sideEffect: "none", handler: "worker" }, { id: "books.add.v1", title: "Add", sideEffect: "local", handler: "worker" }],
    launcher: { commands: [
      { id: "find", title: "Search books", mode: "screen", action: "books.find.v1", keywords: ["library"] },
      { id: "add", title: "Add a book", mode: "run", action: "books.add.v1", arguments: [{ name: "title", title: "Title", required: true }, { name: "kind", title: "Kind", options: [{ value: "p", title: "Paper" }] }] },
      { id: "odd", title: "Count books", mode: "open", view: "main", default: false },
    ] },
    ...extra,
  },
});
const own = (o: Partial<LauncherOwnCommand> & { do: string }) => ({ id: "x", title: "X", ...o }) as LauncherOwnCommand;

describe("command rows", () => {
  it("lists what apps declare, under the app's name, and nothing of an app that is off or whose block is bad", () => {
    expect(appCommandRows([app()]).map((r) => [r.id, r.kind, r.title, r.sub])).toEqual([
      ["launch:dev.t.books/find", "launch", "Search books", "Books"], ["launch:dev.t.books/add", "launch", "Add a book", "Books"], ["launch:dev.t.books/odd", "launch", "Count books", "Books"],
    ]);
    expect(appCommandRows([{ ...app(), enabled: false }])).toEqual([]);
    expect(appCommandRows([app({ launcher: { commands: [{ id: "x", title: "X", mode: "run", action: "notes.delete.v1" }] } })])).toEqual([]);
  });

  it("a screen's action is not also listed as a bare action", () => {
    expect([...screenActions([app()])]).toEqual(["action:books.find.v1"]);
  });

  it("an action a command already is, by the same name, is listed once, and its use counts for the command", () => {
    const bare = (title: string) => ({ id: "action:books.add.v1", kind: "action" as const, title });
    const rows = appCommandRows([app()]);
    const twice = doubled([...rows, bare("Add a  Book")], []);
    expect([...twice]).toEqual([["action:books.add.v1", "launch:dev.t.books/add"]]);
    expect(withScreenUse(new Map([["action:books.add.v1", 3]]), rows, twice).get("launch:dev.t.books/add")).toBe(3);
    // Another name says something else; one with an alias, a pin or a key is the person's; and one with something filled in does less.
    expect(doubled([...rows, bare("Add")], []).size).toBe(0);
    expect(doubled([...rows, bare("Add a book")], ["action:books.add.v1"]).size).toBe(0);
    const filled = appCommandRows([app({ launcher: { commands: [{ id: "add", title: "Add a book", mode: "run", action: "books.add.v1", input: { kind: "p" } }] } })]);
    expect(filled).toHaveLength(1);
    expect(doubled([...filled, bare("Add a book")], []).size).toBe(0);
    expect(doubled([bare("Add a book")], []).size).toBe(0);
  });

  it("a short group of one kind has no heading while something is typed", () => {
    const g = (n: number, extra = {}) => ({ kind: "note" as const, title: "Notes", items: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, kind: "note" as const, title: "x" })), ...extra });
    expect([needsNoHeading(g(2), true), needsNoHeading(g(3), true), needsNoHeading(g(2), false), needsNoHeading(g(1, { key: "k" }), true), needsNoHeading(g(1, { key: "note:named" }), true), needsNoHeading(g(1, { title: "Found by words" }), true)]).toEqual([true, false, false, false, true, false]);
  });

  it("counts a screen's use as its command's, and leaves a run command's to the action", () => {
    const usage = withScreenUse(new Map([["action:books.find.v1", 7], ["action:books.add.v1", 3]]), appCommandRows([app()]));
    expect([usage.get("launch:dev.t.books/find"), usage.get("launch:dev.t.books/add"), usage.get("action:books.add.v1")]).toEqual([7, undefined, 3]);
  });

  it("hides what the person hid and what starts hidden, and shows the latter once asked", () => {
    const rows = appCommandRows([app()]);
    const ids = (s: Partial<typeof NO_LAUNCHER_SETTINGS>) => shownRows(rows, { ...NO_LAUNCHER_SETTINGS, ...s }).map((r) => r.id.split("/")[1]);
    expect(ids({})).toEqual(["find", "add"]);
    expect(ids({ hidden: ["launch:dev.t.books/find"], shown: ["launch:dev.t.books/odd"] })).toEqual(["add", "odd"]);
  });

  it("says who made a command that is not the person's yet", () => {
    expect(ownCommandRows([{ ...own({ do: "ask", prompt: "p" }), madeBy: { kind: "agent", name: "Agent" } }])[0]!.sub).toBe("Made by Agent · Asks the agent");
  });
});

describe("aliases", () => {
  const rows = [...appCommandRows([app()]), ...ownCommandRows([own({ do: "ask", prompt: "Sum up {input}" }), own({ id: "y", do: "link", url: "https://a.b" })])];
  const aliases = { "launch:dev.t.books/find": "b", "launch:dev.t.books/add": "ab", "own:x": "s", "own:y": "y" };
  it("matches the first word exactly, and keeps what follows for a row that takes words", () => {
    expect(aliasMatch(rows, aliases, " B ")?.item.title).toBe("Search books");
    expect(aliasMatch(rows, aliases, "ab Dune part two")).toMatchObject({ item: { title: "Add a book" }, rest: "Dune part two" });
    expect(aliasMatch(rows, aliases, "s the news")).toMatchObject({ item: { id: "own:x" }, rest: "the news" });
  });
  it("is no match for a part of it, for words a row does not take, or for a row that is gone", () => {
    expect(aliasMatch(rows, aliases, "a")).toBeNull();
    expect(aliasMatch(rows, aliases, "b dune")).toBeNull();
    expect(aliasMatch(rows, aliases, "y more")).toBeNull();
    expect(aliasMatch([], aliases, "b")).toBeNull();
    expect(aliasMatch(rows, aliases, "")).toBeNull();
  });
  it("leads, listed once", () => {
    const g = leadRow([{ kind: "launch", title: "Commands", items: rows }], rows[1]!, "k", "Alias");
    expect(g.map((x) => [x.title, x.items.length])).toEqual([["Alias", 1], ["Commands", rows.length - 1]]);
    expect(leadRow([{ kind: "launch", title: "Commands", items: [rows[0]!] }], rows[0]!, "k", "Alias")).toHaveLength(1);
  });
});

describe("arguments", () => {
  it("take their words and choices from the command and their type from the action", () => {
    const schema = schemaToFields({ type: "object", properties: { n: { type: "integer", minimum: 1 }, at: { type: "object" } } });
    expect(argumentFields([{ name: "n", title: "How many", required: true }, { name: "kind", title: "Kind", options: [{ value: "p", title: "Paper" }] }, { name: "at", title: "Where" }], schema).map((f) => [f.label, f.type, f.required, f.options?.[0]?.label])).toEqual([
      ["How many", "integer", true, undefined], ["Kind", "enum", false, "Paper"], ["Where", "string", false, undefined],
    ]);
  });
  it("fill {input}, whole in a prompt and escaped in an address", () => {
    expect(fillInput(own({ do: "ask", prompt: "Say {input} and {input}" }), "$& hi")).toMatchObject({ prompt: "Say $& hi and $& hi" });
    expect(fillInput(own({ do: "link", url: "https://a.b/?q={input}" }), "x&y=1#z")).toMatchObject({ url: "https://a.b/?q=x%26y%3D1%23z" });
    expect(ownHasInput(own({ do: "run", action: "a.b" }))).toBe(false);
  });
});

describe("a command made for the person says what it does", () => {
  it.each([
    [own({ do: "ask", prompt: "Delete it all" }), "Delete it all"],
    [own({ do: "run", action: "books.add.v1", input: { title: "Dune" } }), '“Add” in Books with {"title":"Dune"}'],
    [own({ do: "run", action: "gone.v1" }), "no app in Mini offers"],
    [own({ do: "link", url: "https://evil.example/x" }), "https://evil.example/x"],
  ])("%j", (o, says) => {
    expect(ownSentence(o, [{ id: "books.add.v1", appId: "dev.t.books", appName: "Books", title: "Add", sideEffect: "local" } as never])).toContain(says);
  });
});

describe("small parts", () => {
  it("moves in a list and in a grid", () => {
    expect([moveBy("ArrowDown", 0, 3), moveBy("ArrowDown", 2, 3), moveBy("ArrowRight", 0, 3), moveBy("ArrowDown", 1, 9, 3), moveBy("ArrowRight", 1, 9, 3), moveBy("ArrowDown", 0, 0)]).toEqual([1, 2, null, 4, 2, null]);
    expect([moveBy("PageDown", 0, 30), moveBy("PageDown", 27, 30), moveBy("PageUp", 12, 30), moveBy("PageUp", 3, 30)], "a page, and no further than either end").toEqual([PAGE_ROWS, 29, 12 - PAGE_ROWS, 0]);
  });
  it("names a new command from its title", () => {
    expect(ownId("Résumé de la journée !", new Set())).toBe("resume-de-la-journee");
    expect(ownId("Résumé", new Set(["resume", "resume-2"]))).toBe("resume-3");
    expect(ownId("日本", new Set())).toBe("command");
  });
  it("editing a command that runs something keeps what it runs", async () => {
    const asked: unknown[] = [];
    const p = commandPlace(own({ do: "run", action: "books.add.v1", input: { title: "Dune" } }), [], async (...c) => { asked.push(...c); return null; }, () => {}, { aliases: {}, found: [], name: () => "" });
    expect(p.kind === "form" && p.fields.map((f) => f.key)).toEqual(["title"]);
    if (p.kind === "form") await p.done({ title: "Dune again" });
    expect(asked).toEqual([{ do: "command", command: { id: "x", title: "Dune again", do: "run", action: "books.add.v1", input: { title: "Dune" } } }]);
  });
});

describe("a command made for the person hides nothing", () => {
  const says = (o: Partial<LauncherOwnCommand> & { do: string }) => ownSentence(own(o), [{ id: "books.add.v1", appId: "dev.t.books", appName: "Books", title: "Add", sideEffect: "local" } as never]);
  it("says all of a prompt, an input and an app's params", () => {
    expect(says({ do: "ask", prompt: `${"a".repeat(3000)} END` })).toContain(" END");
    expect(says({ do: "run", action: "books.add.v1", input: { a: "x".repeat(1000), z: "END" } })).toContain('"z":"END"');
    expect(says({ do: "open", app: "dev.t.books", view: "main", params: { wipe: true } })).toBe('It opens dev.t.books (main) with {"wipe":true}.');
  });
  it("spells out characters that turn text around or cannot be seen, and counts empty lines", () => {
    expect(says({ do: "link", url: "https://a.b/\u202egnp.exe" })).toBe("It opens https://a.b/⟨U+202E⟩gnp.exe");
    expect(says({ do: "ask", prompt: "Hi\u200b\u{e0041}" })).toContain("Hi⟨U+200B⟩⟨U+E0041⟩");
    expect(says({ do: "ask", prompt: `Hi${"\n".repeat(41)}delete it all` })).toContain("Hi\n⟨40 empty lines⟩\ndelete it all");
    expect(says({ do: "ask", prompt: "Two\n\nparts 👩‍💻" })).toContain("Two\n\nparts 👩‍💻");
  });
});
