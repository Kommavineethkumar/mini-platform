import { describe, expect, it } from "vitest";
import { findWorkspaces, projectNames } from "./workspaceFind";
import type { Workspace } from "./types";

const list: Workspace[] = [
  { id: "acct/ws_1", slug: "design", name: "Design", description: "Brand and product design" },
  { id: "acct/ws_2", slug: "eng", name: "Engineering" },
  { id: "acct/ws_3", slug: "support", name: "Customer care" },
];
const projects = projectNames([{ id: "acct/ws_2", projects: [{ name: "Payments" }, { name: "Search" }] }, { id: "ws_3" }]);
const find = (q: string) => findWorkspaces(list, q, projects).map((h) => [h.ws.name, h.project]);

describe("finding a workspace", () => {
  it("shows every workspace in the list's own order without a search", () => {
    expect(find("  ").map(([name]) => name)).toEqual(["Design", "Engineering", "Customer care"]);
  });
  it("matches the name, the short name and what it is for", () => {
    expect(find("ENGIN")).toEqual([["Engineering", undefined]]);
    expect(find("support")).toEqual([["Customer care", undefined]]);
    expect(find("brand design")).toEqual([["Design", undefined]]);
  });
  it("finds the workspace a project is in, and says which project it was", () => {
    expect(find("pay")).toEqual([["Engineering", "Payments"]]);
    expect(find("engineering search")).toEqual([["Engineering", "Search"]]);
    expect(find("nothing like it")).toEqual([]);
  });
});
