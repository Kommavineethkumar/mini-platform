import { expect, it } from "vitest";
import { projectOfKey, sharedProject } from "./sharedProject";

const s = { account: "acct", org: { id: "o1" } };
const row = { kind: "project" as const, projectId: "p1", workspaceId: "eng", name: "Payments" };
const at = { account: "acct", org: "o1", workspace: "acct/eng" };

it("names a project in its own workspace, and in itself", () => {
  const item = { key: "project:p1", title: "Payments" };
  expect(sharedProject(row, s, at)).toEqual(item);
  expect(sharedProject(row, s, { ...at, project: "p1" })).toEqual(item);
});

it("names nothing where others could learn of a project they cannot see", () => {
  expect(sharedProject(row, s, undefined)).toBeNull();
  expect(sharedProject(row, s, { ...at, workspace: "acct/ops" })).toBeNull();
  expect(sharedProject(row, s, { ...at, project: "p2" })).toBeNull();
  expect(sharedProject(row, s, { ...at, org: "o2" })).toBeNull();
  expect(sharedProject(row, s, { ...at, account: "other" })).toBeNull();
  expect(sharedProject(row, s, { workspace: "acct/eng" })).toBeNull();
  expect(sharedProject({ ...row, kind: "workspace", projectId: null }, s, at)).toBeNull();
});

it("reads only a plain project id from a teammate's key", () => {
  expect(projectOfKey("project:p1")).toBe("p1");
  for (const bad of ["p1", "project:", "project:../p1", "project:p1/tasks", "project:p 1", `project:${"x".repeat(65)}`, "page:p1"]) expect(projectOfKey(bad), bad).toBeNull();
});
