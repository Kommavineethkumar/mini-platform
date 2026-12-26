// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { snippetLine, splitViews, verbItems } from "../Palette";

const v = (id: string, data: unknown = {}, sub?: string): PaletteItem => ({ id, kind: "view", title: id, sub, data });

it("gives snippets and symbols headings of their own, after the views", () => {
  const gs = splitViews([{ kind: "view", title: "Views", items: [v("symbol:Smile", { symbol: "😄" }, "Emoji"), v("view:a/main"), v("snippet:date")] }]);
  expect(gs.map((g) => [g.title, g.items.length])).toEqual([["Views", 1], ["Snippets", 1], ["Emoji and symbols", 1]]);
});
it("says what a built-in snippet fills in, and shows the person's own text", () => {
  expect(snippetLine("{date}")).toBe("Fills in today's date");
  expect(snippetLine("Hi {name},\nthanks")).toBe("Hi {name}, thanks");
});
it("names the app on a quick action, never the action's id", () => {
  const a = (id: string, appName: string) => ({ id, appName, appId: "x", title: id, sideEffect: "local" }) as never;
  expect(verbItems("milk", [a("notes.create.v1", "Notes"), a("teamboard.task.create.v1", "Board")]).map((r) => r.sub)).toEqual(["In Notes", "In Board"]);
});
