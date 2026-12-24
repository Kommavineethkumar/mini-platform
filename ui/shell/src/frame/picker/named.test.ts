import { describe, expect, it } from "vitest";
import { titleMatch, type PaletteItem, type PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "../palette/bar";
import { liftNamed } from "./named";

const g = (kind: PaletteKind, ...titles: string[]): PaletteGroup => ({ kind, title: kind, items: titles.map((title): PaletteItem => ({ id: `${kind}:${title}`, kind, title })) });
const list = (gs: PaletteGroup[]) => gs.map((x) => `${x.kind}: ${x.items.map((i) => i.title).join(", ")}`);

describe("titleMatch", () => {
  it.each([
    ["lunch menu", "Lunch  Menu ", 3], ["LUNCH", "Lunch menu", 2], ["menu lun", "The lunch menu", 2], ["café", "Cafe", 3],
    ["unch", "Lunch", 1], ["lunch bill", "Lunch menu", 0], ["lch", "Lunch", 0], ["", "Lunch", 0], ["lunch", "", 0],
  ] as const)("%j in %j is %i", (q, t, n) => { expect(titleMatch(q, t)).toBe(n); });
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
  it("keeps things in the apps under one heading beside a named note, not split in two", () => {
    expect(list(liftNamed([g("note", "Spring launch"), g("thing", "Spring water", "Box spring")], "spring"))).toEqual(["note: Spring launch", "thing: Spring water, Box spring"]);
    expect(list(liftNamed([g("action", "Undo"), g("thing", "Rent", "Car rental")], "rent"))).toEqual(["thing: Rent, Car rental", "action: Undo"]);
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
});
