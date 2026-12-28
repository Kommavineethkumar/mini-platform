import { expect, it } from "vitest";
import { effect } from "@preact/signals";
import { iconVersion, noteAppIcons } from "./iconFresh";

it("an app's icon gets a new address when its package changes, and only then", () => {
  const drawn: string[] = [];
  const stop = effect(() => { drawn.push(`a${iconVersion("a")}`); });
  noteAppIcons([{ id: "a", sha256: "1".repeat(64) }, { id: "b", sha256: "2".repeat(64) }, { id: "dev" }]);
  noteAppIcons([{ id: "a", sha256: "1".repeat(64) }]);
  expect(iconVersion("a")).toBe("");
  noteAppIcons([{ id: "a", sha256: "3".repeat(64) }, { id: "b", sha256: "2".repeat(64) }, { id: "dev" }]);
  expect(iconVersion("a")).toBe(`?v=${"3".repeat(12)}`);
  expect(iconVersion("b")).toBe("");
  // Removed and added again with another icon is a change too; what shows the icon was told.
  noteAppIcons([{ id: "b", sha256: "2".repeat(64) }]);
  noteAppIcons([{ id: "a", sha256: "4".repeat(64) }]);
  expect(drawn).toEqual(["a", `a?v=${"3".repeat(12)}`, `a?v=${"4".repeat(12)}`]);
  stop();
});

it("a new icon that comes before its new version is drawn at once; without it the old one is back", () => {
  const was = "5".repeat(64), mark = "6".repeat(12);
  noteAppIcons([{ id: "leads", sha256: was }]);
  noteAppIcons([{ id: "leads", sha256: was, iconMark: mark }]);
  expect(iconVersion("leads")).toBe(`?v=${mark}`);
  noteAppIcons([{ id: "leads", sha256: was }]);
  expect(iconVersion("leads")).toBe(`?v=${"5".repeat(12)}`);
});
