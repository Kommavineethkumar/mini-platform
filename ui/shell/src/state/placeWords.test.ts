import { expect, it } from "vitest";
import { placeOf } from "./placeWords";

const tree = {
  active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }, { id: "local:blank", name: " " }],
  accounts: [{ id: "acc", orgs: [{ id: "org", name: "Northwind", workspaces: [{ id: "acc/design", name: "Design team", projects: [{ id: "acc/site", name: "Website" }] }] }] }],
} as never;
const TEAM = { account: "acc", org: "org", workspace: "acc/design" };

it("names a project by its own name, with where it is in the whole address", () => {
  expect(placeOf(tree, { ...TEAM, project: "site" })).toEqual({ kind: "project", name: "Website", full: "Website in Design team, Northwind" });
  expect(placeOf(tree, TEAM)).toEqual({ kind: "workspace", name: "Design team", full: "Design team, Northwind" });
  expect(placeOf(tree, { workspace: "local:me" })).toEqual({ kind: "workspace", name: "Mine", full: "Mine" });
});

it("never shows an id, and knows only the person's own places", () => {
  expect(placeOf(tree, { workspace: "local:blank" })?.name).toBe("Workspace");
  for (const c of [{ workspace: "local:other" }, { ...TEAM, org: "else" }, { workspace: "" }, null]) expect(placeOf(tree, c)).toBeNull();
  expect(placeOf(null, TEAM)).toBeNull();
});
