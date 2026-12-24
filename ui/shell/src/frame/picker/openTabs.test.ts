import { describe, expect, it } from "vitest";
import { titleMatch, type PaletteItem, type PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "../palette/bar";
import { liftOpenTabs } from "./openTabs";

const g = (kind: PaletteKind, ...titles: string[]): PaletteGroup => ({ kind, title: kind, items: titles.map((title): PaletteItem => ({ id: `${kind}:${title}`, kind, title })) });
const list = (gs: PaletteGroup[]) => gs.map((x) => `${x.kind}: ${x.items.map((i) => i.title).join(", ")}`);

describe("titleMatch", () => {
  it.each([
    ["lunch menu", "Lunch  Menu ", 3], ["LUNCH", "Lunch menu", 2], ["menu lun", "The lunch menu", 2], ["café", "Cafe", 3],
    ["unch", "Lunch", 1], ["lunch bill", "Lunch menu", 0], ["lch", "Lunch", 0], ["", "Lunch", 0], ["lunch", "", 0],
  ] as const)("%j in %j is %i", (q, t, n) => { expect(titleMatch(q, t)).toBe(n); });
});

describe("liftOpenTabs", () => {
  it("leads after the calculation and quicklinks, and leaves the other tabs where they were", () => {
    expect(list(liftOpenTabs([g("calc", "4"), g("quicklink", "Docs"), g("action", "Launch"), g("tab", "Cafe", "Lunch menu"), g("note", "Lunch")], "lunch")))
      .toEqual(["calc: 4", "quicklink: Docs", "tab: Lunch menu", "action: Launch", "tab: Cafe", "note: Lunch"]);
  });
  it("follows a first row that is named as well, and the rest of that group comes after", () => {
    const out = liftOpenTabs([g("app", "Notes", "Keynotes"), g("tab", "Notes on tea")], "note");
    expect(list(out)).toEqual(["app: Notes", "tab: Notes on tea", "app: Keynotes"]);
    expect(new Set(out.map((x) => x.key ?? x.kind)).size).toBe(3);
  });
  it("follows a command picked by its keywords", () => {
    expect(list(liftOpenTabs([g("view", "Record a moment"), g("tab", "Slow cooking")], "slow", true))).toEqual(["view: Record a moment", "tab: Slow cooking"]);
  });
  it("follows the first row when the words are only inside the title", () => {
    expect(list(liftOpenTabs([g("action", "Run it", "Undo"), g("tab", "Lunch")], "un"))).toEqual(["action: Run it", "tab: Lunch", "action: Undo"]);
  });
  it("changes nothing without such a tab, and stands alone when nothing else is found", () => {
    const gs = [g("action", "Launch"), g("tab", "Cafe")];
    expect(liftOpenTabs(gs, "lunch")).toBe(gs);
    expect(list(liftOpenTabs([g("tab", "Lunch")], "lunch"))).toEqual(["tab: Lunch"]);
  });
});
