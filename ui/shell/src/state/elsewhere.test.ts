// @vitest-environment happy-dom
// An app's own room in the person's other places: who is answered, which places and in which order, and what of a room is passed on.
import { describe, expect, it } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import { PLACE_ENTRIES_MAX } from "@mini/types/places";
import { liveEntries, mayAsk, otherPlaces, roomPath, rowsOf } from "./elsewhere";

const CREATIVE = "dev.mini.creative";
const prj = (id: string) => ({ id, name: `Project ${id}`, role: "member" });
const ws = (id: string, ...projects: string[]) => ({ id: `acc/${id}`, name: `Space ${id}`, role: "member", projects: projects.map(prj) });
const tree: ContextsTree = {
  local: [{ id: "local:home", name: "Home", folder: "/home/me/secret" }, { id: "local:side", name: "Side" }],
  accounts: [{
    id: "acc", portalUrl: "https://portal.test", user: { id: "u", email: "me@portal.test", name: "Me" },
    orgs: [
      { id: "beta", name: "Beta", role: "member", workspaces: [ws("far")] },
      { id: "acme", name: "Acme", role: "member", workspaces: [ws("sales", "s1"), ws("design", "d1", "d2")] },
    ],
  }],
  active: { workspace: "local:home" },
};
const at = (workspace: string, project?: string): Context => ({ account: "acc", org: "acme", workspace: `acc/${workspace}`, ...(project ? { project } : {}) });
const names = (here: Context) => otherPlaces(tree, here).map((p) => p.label.project ?? p.label.workspace);

describe("mayAsk", () => {
  it("answers Creative about its sessions, and no other app or room", () => {
    expect(mayAsk(CREATIVE)).toBe(true);
    expect(mayAsk(CREATIVE, "sessions")).toBe(true);
    expect(mayAsk(CREATIVE, "s-abc")).toBe(false);
    for (const app of ["dev.mini.notes", "core", "constructor", ""]) { expect(mayAsk(app)).toBe(false); expect(mayAsk(app, "sessions")).toBe(false); }
  });
});

describe("otherPlaces", () => {
  it("in a project: its sister projects, its workspace, the organisation's other workspaces, personal ones, the rest", () => {
    expect(names(at("design", "d1"))).toEqual(["Project d2", "Space design", "Space sales", "Project s1", "Home", "Side", "Space far"]);
  });
  it("in a workspace: its projects first, and never the workspace itself", () => {
    expect(names(at("design"))).toEqual(["Project d1", "Project d2", "Space sales", "Project s1", "Home", "Side", "Space far"]);
  });
  it("in a personal workspace: the other personal ones first", () => {
    expect(names({ workspace: "local:home" })[0]).toBe("Side");
    expect(names({ workspace: "local:home" })).not.toContain("Home");
  });
  it("leaves out the place it is given, not the window's active one", () => {
    expect(tree.active.workspace).toBe("local:home");
    expect(names(at("design", "d1"))).toContain("Home");
  });
  it("names a place by what openView takes and its names, and nothing else of the tree", () => {
    const places = otherPlaces(tree, { workspace: "local:side" });
    expect(places[0]).toEqual({ context: { workspace: "local:home" }, kind: "personal", label: { workspace: "Home" } });
    expect(places.find((p) => p.label.project === "Project d1")).toEqual({ context: at("design", "d1"), kind: "project", label: { workspace: "Space design", project: "Project d1", org: "Acme" } });
    expect(JSON.stringify(places)).not.toMatch(/secret|portal\.test/);
  });
  it("is none while the workspaces are not known", () => { expect(otherPlaces(null, { workspace: "local:home" })).toEqual([]); });
});

describe("roomPath", () => {
  it("names the project or the workspace, the account, the organisation and the app", () => {
    const at = (name: string) => otherPlaces(tree, { workspace: "local:home" }).filter((p) => (p.label.project ?? p.label.workspace) === name).map((p) => roomPath(p, CREATIVE, "sessions"));
    expect(at("Project d1")).toEqual(["/api/v1/collab/project/d1/sessions?account=acc&org=acme&app_id=dev.mini.creative"]);
    expect(at("Space design")).toEqual(["/api/v1/collab/workspace/acc%2Fdesign/sessions?account=acc&org=acme&app_id=dev.mini.creative"]);
  });
});

describe("rowsOf", () => {
  it("reads a room, bare or inside doc, and nothing else", () => {
    expect(rowsOf({ v: 1, entries: { a: { value: 1 } } })).toEqual([["a", { value: 1 }]]);
    expect(rowsOf({ doc: { entries: { a: { value: 1 } } } })).toEqual([["a", { value: 1 }]]);
    for (const x of [null, "x", [], {}, { entries: [] }, { ops: [] }]) expect(rowsOf(x)).toBeNull();
  });
});

describe("liveEntries", () => {
  it("passes on id and value of the live rows, newest first, and not who wrote them or when", () => {
    expect(liveEntries([["old", { value: { t: 1 }, seq: 1, by: "u1", at: 5 }], ["gone", { tomb: true, seq: 2, by: "u1", at: 9 }], ["new", { value: { t: 2 }, seq: 3, by: "u2", at: 7 }]]))
      .toEqual([{ id: "new", value: { t: 2 } }, { id: "old", value: { t: 1 } }]);
  });
  it("drops long ids, rows without a value and values over 4 KB, counted in bytes", () => {
    const row = (value: unknown) => ({ value, seq: 1, at: 1 });
    expect(liveEntries([["i".repeat(65), row(1)], ["", row(1)], ["a", { seq: 1 }], ["b", null], ["c", row("x".repeat(4095))], ["d", row("த".repeat(1400))], ["e", row("x".repeat(4094))]]).map((e) => e.id)).toEqual(["e"]);
  });
  it("keeps the newest when there are too many", () => {
    const out = liveEntries(Array.from({ length: PLACE_ENTRIES_MAX + 5 }, (_, i) => [`e${i}`, { value: i, at: i }]));
    expect(out).toHaveLength(PLACE_ENTRIES_MAX);
    expect(out[0]?.id).toBe(`e${PLACE_ENTRIES_MAX + 4}`);
    expect(out.at(-1)?.id).toBe("e5");
  });
});
