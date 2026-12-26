// Ready-made sets of widgets: what a set adds, what it leaves alone and what it says (state/widgetSets.ts).
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { andList, missingNote, setAddLabel, setMatches, setNote, setOrder, setForApps, setsFound, SETS_FIRST, setState, WIDGET_SETS, type SetState, type WidgetSet } from "./widgetSets";
import type { Availability, GalleryWidget, SidebarWidget } from "./widgetsModel";
import { must } from "../testSupport";

const w = (key: string, o: Partial<GalleryWidget> = {}): GalleryWidget => {
  const [appId = "", widget = ""] = key.split("/");
  return { key, appId, appName: appId.toUpperCase(), widget, title: `${widget} title`, description: "", sizes: ["s", "m"], defaultSize: "m", placements: ["sidebar", "dashboard"], availability: "installed" as Availability, needsInput: false, ...o };
};
const SET: WidgetSet = { id: "x", title: "Plan my day", sub: "", widgets: ["a/one", "b/two", "c/three", "d/four"] };
const side = (...keys: string[]): SidebarWidget[] => keys.map((k, i) => { const [app = "", widget = ""] = k.split("/"); return { id: `s${i}`, app, widget }; });
const ALL = SET.widgets.map((k) => w(k));
const state = (all: GalleryWidget[], s: SidebarWidget[] = []): SetState => must(setState(SET, all, s));

describe("a ready-made set", () => {
  it("adds what is not there yet, in the set's order", () => {
    const s = state(ALL, side("b/two"));
    expect(s.add.map((x) => x.key)).toEqual(["a/one", "c/three", "d/four"]);
    expect(s.there.map((x) => x.key)).toEqual(["b/two"]);
    expect(setAddLabel(s)).toBe("Add 3 widgets");
    expect(setNote(s)).toBe("1 of 4 is in your sidebar already.");
  });
  it("keeps to the sidebar's maximum and says what will not fit", () => {
    const s = state(ALL, side("z/1", "z/2", "z/3", "z/4"));
    expect(s.add.map((x) => x.key)).toEqual(["a/one", "b/two"]);
    expect(setNote(s)).toBe("Goes to your sidebar. There is room for 2 more, so three title and four title will not fit.");
    const full = state(ALL, side("z/1", "z/2", "z/3", "z/4", "z/5", "z/6"));
    expect(full.add).toEqual([]);
    expect(setNote(full)).toBe("Your sidebar is full. Remove a widget from it to make room.");
  });
  it("names the apps that are missing and adds nothing of theirs", () => {
    const s = state([w("a/one"), w("b/two", { availability: "catalog" }), w("c/three", { availability: "catalog" }), w("d/four", { availability: "disabled" })]);
    expect(s.add.map((x) => x.key)).toEqual(["a/one"]);
    expect(missingNote(s)).toBe("B and C are not installed. D is turned off.");
    expect(setAddLabel(s)).toBe("Add 1 widget");
  });
  it("is done only when all of it is there", () => {
    const s = state(ALL, side(...SET.widgets));
    expect([s.done, s.add.length, setNote(s), missingNote(s)]).toEqual([true, 0, "All 4 are in your sidebar.", ""]);
  });
  it("leaves out what Mini does not know, what cannot go in the sidebar and what needs settings, and is no set with one left", () => {
    expect(state([w("a/one"), w("b/two"), w("c/three", { placements: ["dashboard"] }), w("d/four", { needsInput: true })]).widgets.map((x) => x.key)).toEqual(["a/one", "b/two"]);
    expect(setState(SET, [w("a/one")], [])).toBeNull();
  });
  it("is found by its name, not by the words of its widgets", () => {
    const day = must(WIDGET_SETS.find((s) => s.id === "day"));
    expect([setMatches(day, "plan"), setMatches(day, "my day"), setMatches(day, "calendar"), setMatches(day, "")]).toEqual([true, true, false, false]);
    expect(setsFound([], "plan")).toBe(0);
    expect(setsFound(day.widgets.map((k) => w(k)), "plan")).toBe(1);
  });
  it("writes a list the way a person would", () => {
    expect([andList([]), andList(["A"]), andList(["A", "B"]), andList(["A", "B", "C"])]).toEqual(["", "A", "A and B", "A, B and C"]);
  });
});

describe("the sets Mini ships", () => {
  const root = fileURLToPath(new URL("../../../../apps/", import.meta.url));
  const known = [...new Set(WIDGET_SETS.flatMap((s) => s.widgets))].map((key) => {
    const [appId = "", id = ""] = key.split("/");
    const file = `${root}${appId.replace("dev.mini.", "")}/manifest.json`;
    const m = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { widgets?: { id: string; placements?: string[]; sizes?: string[]; preview?: unknown }[] }) : {};
    return { key, def: m.widgets?.find((x) => x.id === id) };
  });
  it("hold only widgets that exist, go in the sidebar and have a preview", () => {
    for (const k of known) {
      expect(k.def, k.key).toBeDefined();
      expect(k.def?.placements, k.key).toContain("sidebar");
      expect(k.def?.preview, k.key).toBeTruthy();
    }
  });
  it("are small enough that one never fills a sidebar, and more than the first few are a press away", () => {
    for (const s of WIDGET_SETS) { expect(s.widgets.length).toBeGreaterThanOrEqual(2); expect(s.widgets.length).toBeLessThanOrEqual(4); }
    expect(WIDGET_SETS.length).toBeGreaterThan(SETS_FIRST);
  });
  it("come in an order that puts something to add first, then what needs an app, then what is there", () => {
    const all = known.map((k) => w(k.key, { availability: ["dev.mini.spending", "dev.mini.bills", "dev.mini.sharedcosts"].includes(k.key.split("/")[0] ?? "") ? "catalog" : "installed" }));
    expect(setOrder(all, [])).toEqual(["day", "team", "home", "reading", "coding", "people", "money"]);
    expect(setOrder(all, side(...must(WIDGET_SETS.find((s) => s.id === "day")).widgets))).toEqual(["team", "home", "reading", "coding", "people", "money", "day"]);
  });
});

describe("the one set for somebody with no widgets", () => {
  const has = new Map(WIDGET_SETS.flatMap((s) => s.widgets).map((k) => [k, { id: k.split("/")[1] ?? "", title: k, defaultSize: "m" }]));
  it("fits the apps they open, else is the first; fewer than two of its widgets here is no set", () => {
    expect(setForApps(has, new Map())?.id).toBe("day");
    expect(setForApps(has, new Map([["dev.mini.terminal", 9], ["dev.mini.editor", 4]]))?.id).toBe("coding");
    // Two apps of a set count for more than one opened often.
    expect(setForApps(has, new Map([["dev.mini.habits", 1], ["dev.mini.chores", 1], ["dev.mini.terminal", 50]]))?.id).toBe("home");
    expect(setForApps(new Map([...has].slice(0, 1)), new Map())).toBeNull();
    expect(setForApps(has, new Map())?.widgets[0]).toEqual({ app: "dev.mini.schedule", widget: "next", title: "dev.mini.schedule/next", size: "m" });
  });
});
