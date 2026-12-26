import { expect, it } from "vitest";
import { groupTabRows } from "./tabMenuGroups";

const rows = (...ids: string[]) => ids.map((id) => ({ id, label: id }));
const shape = (r: ReturnType<typeof groupTabRows<{ id: string; label: string }>>) => ({ single: r.single.map((x) => x.id), groups: r.groups.map((g) => [g.label, ...g.rows.map((x) => x.id)]) });

it("keeps single rows in their usual order and puts the rest in named groups, losing none", () => {
  const all = rows("rename", "ungroup", "spot", "addPlace", "snooze:tonight", "snooze:tomorrow", "group:new", "group:g2", "copyMarkdownLink", "copyLinks:window", "bookmarkTabs:window", "splitTab", "windowTab", "mute", "closeGroup");
  const out = groupTabRows(all);
  expect(shape(out)).toEqual({
    single: ["rename", "copyMarkdownLink", "splitTab", "windowTab", "mute", "closeGroup"],
    groups: [["Tab group", "ungroup", "group:new", "group:g2"], ["Snooze this tab", "snooze:tonight", "snooze:tomorrow"], ["Places on this page", "spot", "addPlace"], ["All your tabs", "copyLinks:window", "bookmarkTabs:window"]],
  });
  expect(out.single.length + out.groups.reduce((n, g) => n + g.rows.length, 0)).toBe(all.length);
});

it("a row that would be alone in its group stands by itself, where it always stood", () => {
  expect(shape(groupTabRows(rows("rename", "group:new", "splitTab", "tidyInactive")))).toEqual({ single: ["rename", "group:new", "splitTab", "tidyInactive"], groups: [] });
});

it("a row nobody sorted yet is never lost", () => {
  expect(groupTabRows(rows("somethingNew")).single.map((r) => r.id)).toEqual(["somethingNew"]);
});
