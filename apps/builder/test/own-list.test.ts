// @vitest-environment happy-dom
// "Start with your own list" (core/ownList.ts, ui/OwnStart.tsx): what is typed becomes an app whose fields can be changed by hand.
import { describe, expect, it } from "vitest";
import { applyFields, readFields } from "../src/core/fieldsEdit";
import { newRow } from "../src/core/fieldRows";
import { firstRows, ownList } from "../src/core/ownList";
import { composeApp } from "../src/core/ready/compose";
import { ownApp } from "../src/core/ready/own";

describe("what it is a list of", () => {
  it.each([
    ["Plants I water", "Plants I water", "plant", "plants"], ["members", "Members", "member", "members"], ["Berries", "Berries", "berry", "berries"], ["Spare parts", "Spare parts", "spare part", "spare parts"],
    ["Equipment", "Equipment", "equipment", "equipment"], ["VIPs", "VIPs", "VIP", "VIPs"], ["People", "People", "person", "people"], ["Boxes", "Boxes", "box", "boxes"], ["Dresses", "Dresses", "dress", "dresses"], ["植物", "植物", "植物", "植物"],
  ])("%s", (said, name, one, many) => {
    expect(ownList(said, firstRows())).toMatchObject({ name, one, many, fields: [{ label: "Name", type: "text" }] });
  });
});

it("makes an app whose fields can be changed by hand", () => {
  const rows = [newRow("Name"), newRow("Last watered", "date"), newRow("Status", "choice", ["New", "Growing", "Done"]), newRow("Cost", "number"), newRow("Photo", "file"), newRow("Shop", "url"), newRow("Notes", "long"), newRow()];
  const html = composeApp(ownApp(ownList("Plants I water", rows))).html;
  const read = readFields(html);
  expect(read?.byHand).toBe(true);
  const t = read?.tables[0];
  expect(t?.rows.map((r) => `${r.label} ${r.type}`)).toEqual(["Name text", "Last watered date", "Status choice", "Cost number", "Photo file", "Shop url", "Notes long"]);
  expect(t?.rows.find((r) => r.label === "Status")?.stays).toBe("A screen goes by it");
  const got = applyFields(html, [{ ...(t as NonNullable<typeof t>), rows: (t?.rows ?? []).map((r) => (r.label === "Status" ? { ...r, options: r.options?.map((o) => (o.word === "Done" ? { ...o, word: "Gone" } : o)) } : r)) }]);
  expect("html" in got && got.html).toContain('["Gone"].includes(r.status)');
});

it("makes a list whose name is more than one word", () => {
  for (const said of ["House plants", "Shopping list", "Books to read", "Our spare parts"]) {
    const read = readFields(composeApp(ownApp(ownList(said, [newRow("Name"), newRow("Kept in"), newRow("Status", "choice", ["New", "Done"]), newRow("Bought on", "date"), newRow("Cost", "number")]))).html);
    expect(read?.tables[0]?.rows.map((r) => r.label)).toEqual(["Name", "Kept in", "Status", "Bought on", "Cost"]);
  }
});
