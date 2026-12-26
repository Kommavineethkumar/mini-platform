// The widgets kept on Home, the pure part: read leniently, three at most, one of each, moved among the ones that are here, and gone
// with their account. And where the Widget Gallery offers it.
import type { ContextsTree } from "@mini/types";
import { expect, it } from "vitest";
import { addHomeWidget, dropGone, homeSize, parseHomeWidgets, putWidgetBack, serializeHomeWidgets } from "./homeWidgets";
import { moveShownWidget, targetsFor, type GalleryWidget, type SidebarWidget } from "./widgetsModel";

const w = (id: string, app = "a"): SidebarWidget => ({ id, app, widget: id });
const all = () => true;
const ids = (l: readonly SidebarWidget[]) => l.map((x) => x.id);

it("reads what was saved, a list for each workspace, without what does not read, a size, a look or a fourth", () => {
  const lists = parseHomeWidgets({
    "local:me": { items: [{ ...w("x"), size: "m", style: { mode: "dark" }, input: { n: 1 } }, { app: 3 }, w("y"), w("z"), w("q")] },
    "acc/ws": { account: "acc", items: [w("p")] }, empty: { items: [] }, odd: 7,
  });
  expect([...lists.keys()]).toEqual(["local:me", "acc/ws"]);
  expect(lists.get("local:me")).toEqual({ items: [{ ...w("x"), input: { n: 1 } }, w("y"), w("z")] });
  expect(parseHomeWidgets(JSON.parse(JSON.stringify(serializeHomeWidgets(lists))))).toEqual(lists);
  expect([parseHomeWidgets(null).size, parseHomeWidgets([w("x")]).size, parseHomeWidgets("x").size]).toEqual([0, 0, 0]);
});

it("adds at the end, once each and three at most; one whose app is gone makes room", () => {
  const two = [w("x"), w("y", "gone")];
  expect(addHomeWidget(two, { app: "a", widget: "x" }, all)).toBe(two);
  const three = addHomeWidget(two, { app: "a", widget: "x", input: { n: 1 } }, all);
  expect(three).toHaveLength(3);
  expect(addHomeWidget(three, { app: "a", widget: "z" }, all)).toBe(three);
  expect(addHomeWidget(three, { app: "a", widget: "z" }, (x) => x.app !== "gone").map((x) => x.widget)).toEqual(["x", "x", "z"]);
});

it("puts one back where it was, unless it is there again or there is no room", () => {
  expect(ids(putWidgetBack([w("x"), w("z")], w("y"), 1))).toEqual(["x", "y", "z"]);
  const again = [w("y")], full = [w("a"), w("b"), w("c")];
  expect([putWidgetBack(again, w("y"), 0), putWidgetBack(full, w("y"), 0)]).toEqual([again, full]);
});

it("moves among the ones that are here", () => {
  const list = [w("x"), w("y", "gone"), w("z")], here = (x: SidebarWidget) => x.app !== "gone";
  expect(ids(moveShownWidget(list, "z", -1, here))).toEqual(["z", "y", "x"]);
  expect(moveShownWidget(list, "x", -1, here)).toBe(list);
});

it("drops the list of an account that left, and keeps this computer's", () => {
  const lists = parseHomeWidgets({ "local:me": { items: [w("x")] }, "acc/ws": { account: "acc", items: [w("y")] } });
  const acc = (status: string) => [{ id: "acc", status, orgs: [] }] as unknown as ContextsTree["accounts"];
  expect([...dropGone(lists, acc("signed_out")).keys()]).toEqual(["local:me"]);
  expect(dropGone(lists, acc("offline"))).toBe(lists);
});

it("draws small what fits in small, and rows for what is pressed", () => {
  const act = { id: "a", label: "Stop" };
  expect(homeSize({ kind: "metric" }, ["s", "m"])).toBe("s");
  expect(homeSize({ kind: "progress", actions: [act] }, undefined)).toBe("s");
  expect(homeSize({ kind: "metric" }, ["m"])).toBeUndefined();
  expect(homeSize({ kind: "list" }, ["s"])).toBeUndefined();
  expect(homeSize({ kind: "progress", actions: [act, act] }, ["s"])).toBeUndefined();
});

it("the gallery offers Home with the lab on, for a widget with a card of its own, and says when it is full", () => {
  const g = (placements: string[], needsInput = false) => ({ title: "W", placements, needsInput }) as unknown as GalleryWidget;
  const home = { already: false, full: false }, o = { teamLayout: false, canEditTeam: false };
  const to = (x: GalleryWidget, h: typeof home | undefined = home) => targetsFor(x, { ...o, home: h }).map((t) => t.target);
  expect(to(g(["sidebar", "dashboard"]))).toEqual(["sidebar", "home", "dashboard"]);
  expect(targetsFor(g(["sidebar"]), o).map((t) => t.target)).toEqual(["sidebar"]);
  expect([to(g(["dashboard"])), to(g(["topbar"])), to(g(["dashboard"], true))]).toEqual([["home", "dashboard"], ["topbar"], ["dashboard"]]);
  expect(targetsFor(g(["sidebar"]), { ...o, home: { already: false, full: true } })[1]).toEqual({ target: "home", label: "Keep on Home", enabled: false, why: "Home holds at most 3 widgets." });
});
