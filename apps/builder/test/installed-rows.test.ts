import { expect, it } from "vitest";
import { installedRows } from "../src/core/installedRows";

it("reads the name of each app from the short list that an app gets, and from the whole one", () => {
  expect(installedRows([
    { id: "com.acme.desk", name: "Request desk", version: "0.1.1", icon: "/i", kind: "app", enabled: true, required: false },
    { id: "com.acme.leave", version: "1.0.0", manifest: { name: "Team leave" } },
    { id: "com.acme.odd", name: 3, manifest: [] },
    { name: "No id" }, null, "x",
  ])).toEqual([
    { id: "com.acme.desk", version: "0.1.1", name: "Request desk" },
    { id: "com.acme.leave", version: "1.0.0", name: "Team leave" },
    { id: "com.acme.odd", version: "" },
  ]);
  expect(installedRows(null)).toEqual([]);
});
