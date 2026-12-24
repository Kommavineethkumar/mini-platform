import { describe, expect, it } from "vitest";
import { titleMatch, type PaletteItem, type PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "../palette/bar";
import { liftNamed, understoodFirst } from "./named";

const g = (kind: PaletteKind, ...titles: string[]): PaletteGroup => ({ kind, title: kind, items: titles.map((title): PaletteItem => ({ id: `${kind}:${title}`, kind, title })) });
const list = (gs: PaletteGroup[]) => gs.map((x) => `${x.kind}: ${x.items.map((i) => i.title).join(", ")}`);

describe("titleMatch", () => {
  it.each([
    ["lunch menu", "Lunch  Menu ", 3], ["LUNCH", "Lunch menu", 2], ["menu lun", "The lunch menu", 2], ["café", "Cafe", 3],
    ["unch", "Lunch", 1], ["lunch bill", "Lunch menu", 0], ["lch", "Lunch", 0], ["", "Lunch", 0], ["lunch", "", 0],
  ] as const)("%j in %j is %i", (q, t, n) => { expect(titleMatch(q, t)).toBe(n); });
});

describe("understoodFirst", () => {
  const add: PaletteGroup = { kind: "thing", key: "thing:books", title: "Books", items: [{ id: "t", kind: "thing", title: "Add to Books: Lunch", data: { changes: true } }] };
  const out = (...gs: PaletteGroup[]) => list(understoodFirst(gs));
  it("goes before rows that take any words, and never before something that was found", () => {
    expect(out(g("calc", "4"), g("typed", "Save a quick note"), add, g("web", "Search"))).toEqual(["calc: 4", "thing: Add to Books: Lunch", "typed: Save a quick note", "web: Search"]);
    expect(out(g("note", "Lunch"), g("typed", "Save a quick note"), add)[0]).toBe("note: Lunch");
    expect(out(g("typed", "Save a quick note"), g("thing", "Lunch at noon"))[0]).toBe("typed: Save a quick note");
    expect(liftNamed([g("note", "Shopping"), add], "lunch")).toEqual([g("note", "Shopping"), add]);
  });
});

describe("liftNamed", () => {
  it("leads after the calculation and quicklinks, and leaves the other tabs where they were", () => {
    expect(list(liftNamed([g("calc", "4"), g("quicklink", "Docs"), g("action", "Launch"), g("tab", "Cafe", "Lunch menu"), g("note", "Shopping")], "lunch")))
      .toEqual(["calc: 4", "quicklink: Docs", "tab: Lunch menu", "action: Launch", "tab: Cafe", "note: Shopping"]);
  });
  it("follows a first row that is named as well, and the rest of that group comes after", () => {
    const out = liftNamed([g("app", "Notes", "Keynotes"), g("tab", "Notes on tea")], "note");
    expect(list(out)).toEqual(["app: Notes", "tab: Notes on tea", "app: Keynotes"]);
    expect(new Set(out.map((x) => x.key ?? x.kind)).size).toBe(3);
  });
  it("follows a command picked by its keywords", () => {
    expect(list(liftNamed([g("view", "Record a moment"), g("tab", "Slow cooking")], "slow", true))).toEqual(["view: Record a moment", "tab: Slow cooking"]);
  });
  it("follows the first row when the words are only inside the title", () => {
    expect(list(liftNamed([g("action", "Run it", "Undo"), g("tab", "Lunch")], "un"))).toEqual(["action: Run it", "tab: Lunch", "action: Undo"]);
  });
  it("changes nothing without such a tab, and stands alone when nothing else is found", () => {
    const gs = [g("action", "Launch"), g("tab", "Cafe")];
    expect(liftNamed(gs, "lunch")).toBe(gs);
    expect(list(liftNamed([g("tab", "Lunch")], "lunch"))).toEqual(["tab: Lunch"]);
  });
  it("moves notes, files and chats as it does tabs, an exact name first whatever its kind", () => {
    expect(list(liftNamed([g("action", "Launch"), g("tab", "Lunch menu"), g("chat", "Lunch"), g("note", "Lunch ideas", "Shopping"), g("file", "team-lunch.md")], "lunch")))
      .toEqual(["chat: Lunch", "tab: Lunch menu", "note: Lunch ideas", "file: team-lunch.md", "action: Launch", "note: Shopping"]);
  });
  it("takes a file's name without its ending as its name", () => {
    expect(list(liftNamed([g("action", "Lunch order"), g("file", "lunch.md")], "lunch"))).toEqual(["file: lunch.md", "action: Lunch order"]);
    expect(list(liftNamed([g("action", "Env"), g("file", ".env")], "env"))[0]).toBe("action: Env");
  });
  it("moves three of a kind; the others stay", () => {
    expect(list(liftNamed([g("action", "Launch"), g("note", "Lunch 1", "Lunch 2", "Lunch 3", "Lunch 4")], "lunch")))
      .toEqual(["note: Lunch 1, Lunch 2, Lunch 3", "action: Launch", "note: Lunch 4"]);
  });
  it("does not list a file beside itself when it is open in the Editor", () => {
    const at = (kind: PaletteKind): PaletteGroup => ({ kind, title: kind, items: [{ id: `${kind}:x`, kind, title: "lunch.md", data: { ref: "docs/lunch.md" } }] });
    expect(list(liftNamed([g("action", "Launch"), at("recent"), at("file")], "lunch"))).toEqual(["recent: lunch.md", "action: Launch", "file: lunch.md"]);
  });
  it("moves an app's own things, three of each app, under that app's name", () => {
    const of = (app: string, ...titles: string[]): PaletteGroup => ({ ...g("thing", ...titles), key: `thing:${app}`, title: app });
    const out = liftNamed([g("action", "Launch"), of("Books", "Lunch 1", "Lunch 2", "Lunch 3", "Lunch 4"), of("Films", "Lunch", "Emma")], "lunch");
    expect(out.map((x) => [x.key, x.title, x.items.length])).toEqual([["thing:Films:named", "Films", 1], ["thing:Books:named", "Books", 3], [undefined, "action", 1], ["thing:Books", "Books", 1], ["thing:Films", "Films", 1]]);
  });
});
