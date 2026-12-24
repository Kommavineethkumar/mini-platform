// Which apps a project offers under "Open in", and in what order (projectApps.ts); and which view the list of apps names.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appsIn } from "./itemDiscussions";
import { PROJECT_APPS, appLabel, firstApps, projectApps } from "./projectApps";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas", FILES = "dev.mini.files", BOARD = "dev.mini.teamboard";
const listed = (...apps: unknown[]) => appsIn(apps) ?? new Map();
const on = (id: string, o: object = {}) => ({ id, name: id.slice(9), enabled: true, ...o });
const of = (...apps: string[]) => apps.map((app) => ({ app }));
const ids = (l: readonly { id: string }[]) => l.map((a) => a.id);

describe("the apps of a project", () => {
  it("are Mini's own that work in one and are on there, in a fixed order, without the Board", () => {
    expect(ids(projectApps(listed(on(FILES), on(CANVAS, { enabled: false }), on(BOARD), on("dev.mini.vault"), on("com.acme.crm"), on(NOTES)), []))).toEqual([NOTES, FILES]);
    expect(projectApps(listed(), of(NOTES))).toEqual([]);
  });
  it("puts those with the most of the team's things first, and keeps the order between equals", () => {
    const apps = listed(...PROJECT_APPS.map((id) => on(id)));
    const got = projectApps(apps, of(FILES, CANVAS, FILES, "com.acme.crm", BOARD));
    expect(got.slice(0, 3).map((a) => [a.id, a.count])).toEqual([[FILES, 2], [CANVAS, 1], [NOTES, 0]]);
    expect(ids(got).slice(2)).toEqual(PROJECT_APPS.filter((id) => id !== FILES && id !== CANVAS));
  });
  it("are the same for a workspace, but for Check-ins, which has the team's own only in a project", () => {
    const apps = listed(...PROJECT_APPS.map((id) => on(id)));
    expect(ids(projectApps(apps, [], "workspace"))).toEqual(PROJECT_APPS.filter((id) => id !== "dev.mini.checkin"));
    expect(ids(projectApps(apps, []))).toEqual(PROJECT_APPS);
  });
  it("shows five before More, and fewer when their names would not fit on one line", () => {
    const first = (...names: string[]) => firstApps(names.map((name) => ({ id: name, name, view: "main", count: 0 }))).length;
    expect(first("Notes", "Canvas", "Schedule", "Files", "Agent", "Creative")).toBe(5);
    expect(first("Check-ins", "Schedule", "Creative", "Recipes", "Canvas")).toBe(4);
    expect(first("Notes", "Canvas")).toBe(2);
    expect(first("x".repeat(60), "Canvas")).toBe(1);
    expect(first()).toBe(0);
  });
  it("opens the view the list names, main where it has one or says nothing", () => {
    const view = (manifest: unknown) => projectApps(listed(on(NOTES, { manifest })), [])[0]?.view;
    expect(view({ views: [{ id: "capture" }, { id: "main" }] })).toBe("main");
    expect(view({ views: [{ id: "week" }, { id: "day" }] })).toBe("week");
    for (const m of [undefined, null, { views: "x" }, { views: [] }, { views: [null, { id: 4 }, { id: "../up" }] }]) expect(view(m)).toBe("main");
  });
  it("says the app and how many things are in it, and never an id", () => {
    expect([0, 1, 3].map((count) => appLabel({ name: "Notes", count }))).toEqual(["Open Notes", "Open Notes, 1 item", "Open Notes, 3 items"]);
    expect(projectApps(listed(on(NOTES, { name: "" })), [])[0]?.name).toBe("Notes");
  });
  it("names only apps that exist, for a team as well as one person, with a main view", () => {
    for (const id of PROJECT_APPS) {
      const file = new URL(`../../${id.slice(9)}/manifest.json`, import.meta.url);
      expect(existsSync(file), id).toBe(true);
      const m = JSON.parse(readFileSync(file, "utf8"));
      expect([m.id, m.audience, m.views[0].id]).toEqual([id, undefined, "main"]);
    }
  });
});
