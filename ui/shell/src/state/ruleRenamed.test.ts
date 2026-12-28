import { describe, expect, it } from "vitest";
import { fieldFirst, fieldNow, renamed } from "@mini/types/ruleRenamed";
import type { TableHere } from "@mini/types/ruleRecords";
import { missingIn, withNames, type RuleWords } from "@mini/types/teamRules";

const SHOP = { app: { id: "local.shop", name: "Shop" }, table: "sales", one: "sale" }, STOCK = { app: { id: "local.stock", name: "Stockroom" }, table: "products", one: "product" };
const tables: TableHere[] = [
  { appId: "local.shop", app: "Shop", table: "sales", one: "sale", many: "sales", title: "name", fields: [{ name: "name", words: "name", type: "text" }, { name: "pieces", words: "pieces", type: "number" }, { name: "sent", words: "sent", type: "yesno" }], moved: { pieces: ["count", "quantity"], sent: ["posted"] } },
  { appId: "local.stock", app: "Stockroom", table: "products", one: "product", many: "products", title: "name", fields: [{ name: "name", words: "name", type: "text" }, { name: "onHand", words: "on hand", type: "number" }], moved: { onHand: ["stock"] } },
];
const place = { columns: [], people: [], made: tables };

describe("a rule from before a field got another name", () => {
  it("names each field as the app does now, in what starts it and in what it does", () => {
    const old: RuleWords = {
      when: { on: "record", ...SHOP, is: "becomes", field: "posted", words: "posted", value: true },
      does: [
        { do: "other", ...STOCK, match: { field: "name", words: "name", from: "name", fromWords: "name" }, field: "stock", words: "stock", how: "down", by: { from: "quantity", words: "quantity" } },
        { do: "record", ...STOCK, fields: [{ field: "stock", words: "stock", value: { from: "count", words: "count" } }] },
        { do: "set", ...SHOP, field: "quantity", words: "quantity", value: "1" },
      ],
    };
    expect(missingIn(old, place)).toBe("Shop no longer has “posted” in its sales.");
    const now = renamed(old, tables);
    expect(missingIn(now, place)).toBeNull();
    expect(withNames(now, place)).toMatchObject({ when: { field: "sent", words: "sent" }, does: [{ field: "onHand", words: "on hand", by: { from: "pieces", words: "pieces" } }, { fields: [{ field: "onHand", value: { from: "pieces" } }] }, { field: "pieces" }] });
    expect(renamed(now, tables)).toEqual(now);
  });
  it("leaves a field alone that is there, or that was taken out", () => {
    expect(fieldNow(tables[0], "name")).toBe("name");
    expect(fieldNow(tables[0], "gone")).toBe("gone");
    // Another field has the old name now: that one is meant.
    expect(fieldNow({ fields: [{ name: "a", words: "a", type: "text" }, { name: "b", words: "b", type: "text" }], moved: { b: ["a"] } }, "a")).toBe("a");
  });
  it("has one name for a field at any time", () => {
    expect(["pieces", "quantity"].map((f) => fieldFirst(tables[0], f))).toEqual(["quantity", "quantity"]);
  });
});
