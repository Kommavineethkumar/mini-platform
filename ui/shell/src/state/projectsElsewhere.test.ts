// @vitest-environment happy-dom
// A project of another workspace, found by its name: which workspaces are looked in, and what is said of one in front of a team.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { elsewhereWords } from "./projectFind";
import { addProject, emptyProjects, serializeProjects, type Project } from "./projects";
import { projectsKey } from "./projectsStore";
import { findElsewhere, readElsewhere } from "./projectsElsewhere";

const project = (id: string, name: string, titles: string[]): Project => ({ id: `pj_${id.padStart(8, "0")}`, name, color: "blue", apps: [], openedAt: 0, createdAt: 0, items: titles.map((title, i) => ({ appId: "dev.mini.notes", id: `n${i}`, kind: "item", title, addedAt: i })) });
const keep = (ws: string, ...list: Project[]) => localStorage.setItem(projectsKey(ws), serializeProjects(list.reduce(addProject, emptyProjects())));
const org = (id: string, ...ws: string[]) => ({ id, name: id, role: "member", workspaces: ws.map((w) => ({ id: w, name: w.split("/").pop(), role: "member", projects: [] })) });
const tree = (active: object, status = "ok") => ({ active, local: [{ id: "home", name: "Home" }, { id: "work", name: "Work" }], accounts: [{ id: "acc", portalUrl: "", user: { id: "u", name: "V", email: "v@x.test" }, status, orgs: [org("acme", "acc/a1", "acc/a2"), org("other", "acc/b1")] }] }) as unknown as ContextsTree;
const said = (t: ContextsTree, q: string) => { const e = findElsewhere(readElsewhere(t), q, t.active); return e && Object.values(elsewhereWords(e)).join(": "); };
const TEAM = { account: "acc", org: "acme", workspace: "acc/a1" };

beforeEach(() => { localStorage.clear(); keep("home", project("1", "Kitchen", ["Quote", "Second quote", "Tiles"])); keep("acc/a2", project("2", "Launch", ["Plan"])); });
afterEach(() => localStorage.clear());

describe("a project in another workspace", () => {
  it("is named with its workspace and how much matches", () => {
    const t = tree({ workspace: "work" });
    expect(said(t, "kitchen quote")).toBe("Kitchen is in Home: 2 things match");
    expect(said(t, "kitchen tiles")).toBe("Kitchen is in Home: 1 thing matches");
    expect(said(t, "kitchen")).toBe("Kitchen is in Home: A project with 3 things");
    expect(said(t, "launch plan")).toBe("Launch is in a2: 1 thing matches");
    for (const q of ["kitchen passport", "quote", "kitchn quote"]) expect(said(t, q), q).toBeNull();
  });
  it("is not looked for in the workspace in front, one the person has left, or one saved by a newer Mini", () => {
    expect(said(tree({ workspace: "home" }), "kitchen quote")).toBeNull();
    keep("gone", project("3", "Secret", ["Plan"]));
    expect(said(tree({ workspace: "work" }), "secret plan")).toBeNull();
    localStorage.setItem(projectsKey("home"), JSON.stringify({ v: 9, projects: [project("1", "Kitchen", ["Quote"])] }));
    expect(said(tree({ workspace: "work" }), "kitchen quote")).toBeNull();
  });
  it("of an organisation is found only while its account answers", () => {
    expect(said(tree({ workspace: "work" }, "signed_out"), "launch plan")).toBeNull();
    expect(said(tree({ workspace: "work" }, "signed_out"), "kitchen quote")).not.toBeNull();
  });
  it("is not named in a team's workspace, but for one of the same organisation", () => {
    expect(said(tree(TEAM), "kitchen quote")).toBe("In your workspace Home: A project there matches");
    expect(said(tree(TEAM), "launch plan")).toBe("Launch is in a2: 1 thing matches");
    expect(said(tree({ account: "acc", org: "other", workspace: "acc/b1" }), "launch plan")).toBe("In your workspace a2: A project there matches");
  });
});
