import { describe, expect, it } from "vitest";
import { byProject, canMove, isIn, moved, moveOps, NO_PLACES, placeEntry, placesOf, projectsWith, realMoves } from "./projectAppsModel";

const put = (id: string, value: unknown = { v: 1 }) => ({ id, value });
const app = (id: string, o: { scopeKind?: string; forPeople?: boolean } = {}) => ({ id, entry: { scopeKind: "workspace", ...o } });
const PROJECTS = [{ id: "acc/prj_2", name: "Launch" }, { id: "acc/prj_1", name: "Autumn fair" }];

describe("the entries of the room", () => {
  it("are one app in one project each, and what does not read as that is left out", () => {
    const places = placesOf([put("in~prj_1~com.a.lunch"), put("in~prj_1~com.a.rota"), put("in~prj_2~com.a.lunch"),
      put("in~prj_1~com.a.old", { v: 2 }), put("in~prj_1~com.a.none", null), put("in~prj_1~a~b"), put("in~~com.a.x"), put("out~prj_1~com.a.x"), put("in~prj 1~com.a.x"), put("in~prj_1~<b>"), put(`in~prj_1~${"a".repeat(121)}`)]);
    expect([...places].map(([k, v]) => [k, ...v])).toEqual([["prj_1", "com.a.lunch", "com.a.rota"], ["prj_2", "com.a.lunch"]]);
    expect(isIn(places, "acc/prj_1", "com.a.rota")).toBe(true);
    expect(isIn(places, "prj_2", "com.a.rota")).toBe(false);
  });
  it("carry the project's own id, however an account's list spells it, and nothing that would split", () => {
    expect(placeEntry("acc/prj_1", "com.a.lunch")).toBe("in~prj_1~com.a.lunch");
    expect(placeEntry("prj~1", "com.a.lunch")).toBeNull();
    expect(placeEntry("prj_1", "")).toBeNull();
  });
});

describe("moves", () => {
  const places = placesOf([put("in~prj_1~com.a.lunch")]);
  it("are only those that change something, and turn back to what was there", () => {
    const moves = realMoves(places, [{ project: "prj_1", app: "com.a.lunch", on: true }, { project: "prj_1", app: "com.a.rota", on: true }, { project: "prj_2", app: "com.a.lunch", on: false }]);
    expect(moveOps(moves)).toEqual([{ op: "set", id: "in~prj_1~com.a.rota", value: { v: 1 } }]);
    const after = moved(places, moves);
    expect(isIn(after, "prj_1", "com.a.rota")).toBe(true);
    expect(isIn(places, "prj_1", "com.a.rota")).toBe(false);
    expect(moved(after, moves.map((m) => ({ ...m, on: !m.on })))).toEqual(places);
    expect(moveOps([{ project: "prj_1", app: "com.a.lunch", on: false }])).toEqual([{ op: "del", id: "in~prj_1~com.a.lunch" }]);
  });
});

describe("the apps by project", () => {
  const apps = [app("com.a.lunch"), app("com.a.rota"), app("com.a.stock")];
  const places = placesOf([put("in~prj_1~com.a.lunch"), put("in~prj_2~com.a.lunch"), put("in~prj_2~com.a.rota"), put("in~prj_9~com.a.stock"), put("in~prj_1~com.gone.app")]);
  const say = (r: ReturnType<typeof byProject<ReturnType<typeof app>>>) => [...r.groups.map((g) => [g.project.name, ...g.apps.map((a) => a.id)]), r.rest.map((a) => a.id)];
  it("are under each project by name, an app in two is in both, and one in a project that is not listed stays with the rest", () => {
    expect(say(byProject(apps, places, PROJECTS))).toEqual([["Autumn fair", "com.a.lunch"], ["Launch", "com.a.lunch", "com.a.rota"], ["com.a.stock"]]);
    expect(projectsWith("com.a.lunch", places, PROJECTS).map((p) => p.name)).toEqual(["Autumn fair", "Launch"]);
    expect(projectsWith("com.a.stock", places, PROJECTS)).toEqual([]);
  });
  it("with a project in front, only that one is set apart, with what is shared with it alone", () => {
    expect(say(byProject([...apps, app("com.a.plan", { scopeKind: "project" })], places, PROJECTS, "prj_1"))).toEqual([["Autumn fair", "com.a.lunch", "com.a.plan"], ["com.a.rota", "com.a.stock"]]);
  });
  it("are one list while nothing is in a project", () => { expect(say(byProject(apps, NO_PLACES, PROJECTS))).toEqual([["com.a.lunch", "com.a.rota", "com.a.stock"]]); });
  it("one for chosen people, or for a project alone, is not put into one", () => {
    expect([app("a"), app("b", { forPeople: true }), app("c", { scopeKind: "project" })].map(canMove)).toEqual([true, false, false]);
  });
});
