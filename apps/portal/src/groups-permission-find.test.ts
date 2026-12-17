import { expect, it } from "vitest";
import { permissionGroups } from "./perms";
import { filterPermissions } from "./sections/Groups";

it("keeps every permission group for an empty query", () => {
  expect(filterPermissions(permissionGroups(), "  ").map((g) => g.group)).toEqual(permissionGroups().map((g) => g.group));
});

it("narrows permission rows by label or note, and keeps a whole group named by the query", () => {
  const listing = filterPermissions(permissionGroups(), "LISTING");
  expect(listing.map((g) => g.group)).toEqual(["Catalog"]);
  expect(listing[0].items.every((p) => /listing/i.test(p.label))).toBe(true);
  const byNote = filterPermissions(permissionGroups(), "portal operator");
  expect(byNote.flatMap((g) => g.items.map((p) => p.id))).toContain("listing.public");
  const whole = filterPermissions(permissionGroups(), "workspaces");
  const ws = whole.find((g) => g.group === "Workspaces");
  expect(ws?.items.length).toBe(permissionGroups().find((g) => g.group === "Workspaces")?.items.length);
  expect(filterPermissions(permissionGroups(), "no such thing")).toEqual([]);
});
